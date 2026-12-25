package worker

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/store"
)

// heartbeatInterval also paces how often we poll meta/progress.json for newly
// committed chapters — a book with a 90-minute run should never look stalled for
// more than this long from the platform's side.
var heartbeatInterval = 20 * time.Second

// startLimit bounds the model calls made before the engine's own loop runs (feedback, plan
// start, edited chapters). The engine repeats those without end while the model keeps
// returning malformed output, and its budget stop does not reach them.
var startLimit = 15 * time.Minute

// BuildJobConfig layers one job's isolated output directory and hard budget cap onto
// the platform's shared provider credentials. base carries Provider/Model/Providers/
// Roles/Style — everything that's the same for every job on this worker; only
// OutputDir, Budget, and (for tier=paid) the Writer role model vary per job.
//
// paidWriterOverride is Phase 5's "model tốt hơn cho vai Writer" — nil means the worker
// wasn't configured with one (PAID_WRITER_MODEL unset), so paid jobs fall back to the
// same Writer model as everyone else rather than erroring.
func BuildJobConfig(base bootstrap.Config, job *Job, paidWriterOverride *bootstrap.RoleConfig) bootstrap.Config {
	cfg := base
	cfg.OutputDir = job.WorkspaceDir
	cfg.Budget = bootstrap.BudgetConfig{
		BookUSD:   job.BudgetUSD,
		WarnRatio: 0.8,
		HardStop:  true,
	}
	if job.Tier == "paid" && paidWriterOverride != nil {
		// Roles is a map (reference type): copy it before writing, so this job's
		// override doesn't leak into base.Roles and every other job sharing it.
		roles := make(map[string]bootstrap.RoleConfig, len(base.Roles)+1)
		for k, v := range base.Roles {
			roles[k] = v
		}
		roles["writer"] = *paidWriterOverride
		cfg.Roles = roles
	}
	return cfg
}

// RunJob writes the chapters a job asks for (or acts on the author's feedback) and reports the
// outcome through jobs. It reuses the engine as headless/run.go does — same host.New / Resume /
// StartPrepared calls — but harvests chapters and usage into Postgres instead of writing prose to
// stdout, since there's no terminal to write to.
//
// The engine always runs in its chapter-review mode, where it stops before every new chapter
// until that one is approved. The worker approves them one by one up to job.MaxChapters, so a run
// ends between chapters with all reviews done, whether it writes one chapter or several.
//
// The prompt is prepared up front; upstream no longer pauses runs for AskUser input.
func RunJob(job *Job, base bootstrap.Config, jobs JobStore, chapters ChapterStore, paidWriterOverride *bootstrap.RoleConfig) (err error) {
	cfg := BuildJobConfig(base, job, paidWriterOverride)
	if err := os.MkdirAll(cfg.OutputDir, 0o755); err != nil {
		return fmt.Errorf("create workspace dir: %w", err)
	}
	r := &jobRun{job: job, jobs: jobs, chapters: chapters, st: store.NewStore(cfg.OutputDir), pushed: chapterVersions{}}
	progress, err := r.st.Progress.Load()
	if err != nil {
		return fmt.Errorf("load progress: %w", err)
	}
	finished := false
	if progress != nil {
		r.startCount = len(progress.CompletedChapters)
		finished = progress.Phase == domain.PhaseComplete
	}
	// Runs after eng.Close has saved the totals. The next job's budget is what the ledger says
	// plus an allowance, so spending missing from it would make every retry stop at once.
	defer func() {
		if err != nil {
			err = errors.Join(err, harvestUsage(r.st, jobs, job.ID, job.NovelID), r.charge(false))
		}
	}()

	if err := r.takeEdits(); err != nil {
		return err
	}
	if finished && job.Instruction == "" { // a retry of feedback that had in fact been acted on
		return r.finish(true, "")
	}

	// Deliberately not assets.DefaultLoadOptions: that also layers in the worker
	// process's own ~/.ainovel/style, which on a multi-tenant platform is nobody's
	// book — it would leak whatever style file happens to sit on this host into every
	// user's novel. Only the per-job book directory's style override applies here.
	bundle := assets.Load(cfg.Style, assets.LoadOptions{BookStyleDir: filepath.Join(cfg.OutputDir, "style")})

	r.eng, err = host.New(cfg, bundle)
	if err != nil {
		return fmt.Errorf("start engine: %w", err)
	}
	defer r.eng.Close()

	r.starting.Store(true)
	stopHeartbeat := r.heartbeat()
	defer stopHeartbeat()

	if err := r.start(); err != nil {
		return err
	}
	r.starting.Store(false)
	return r.consume()
}

// jobRun is the state of one RunJob call.
type jobRun struct {
	job        *Job
	jobs       JobStore
	chapters   ChapterStore
	st         *store.Store
	eng        *host.Host
	pushed     chapterVersions
	startCount int // chapters the book had before this run
	starting   atomic.Bool
	deleted    atomic.Bool
}

// takeEdits hands the chapters the author corrected to the engine's workspace. They are pushed
// back before the web app is told to stop showing its own copy.
func (r *jobRun) takeEdits() error {
	edits, err := r.jobs.ChapterEdits(r.job.NovelID)
	if err != nil {
		return fmt.Errorf("load chapter edits: %w", err)
	}
	if len(edits) == 0 {
		return nil
	}
	for _, e := range edits {
		text := domain.ChapterText(e.Chapter, e.Title, e.Body)
		if err := r.st.Drafts.SaveFinalChapter(e.Chapter, text); err != nil {
			return fmt.Errorf("save edited chapter %d: %w", e.Chapter, err)
		}
		if err := r.st.Progress.UpdateWordCount(e.Chapter, domain.WordCount(text)); err != nil {
			return fmt.Errorf("update word count of chapter %d: %w", e.Chapter, err)
		}
		summary, err := r.st.Summaries.LoadSummary(e.Chapter)
		if err != nil {
			return fmt.Errorf("load summary of chapter %d: %w", e.Chapter, err)
		}
		if summary != nil && summary.Title != e.Title {
			summary.Title = e.Title
			if err := r.st.Summaries.SaveSummary(*summary); err != nil {
				return fmt.Errorf("save title of chapter %d: %w", e.Chapter, err)
			}
		}
	}
	if err := harvestBook(r.st, r.jobs, r.chapters, r.job.NovelID, r.pushed); err != nil {
		return err
	}
	return r.jobs.ClearChapterEdits(r.job.NovelID)
}

// heartbeat keeps the job claimed, also during the long calls start makes, and stops the engine
// once the author has deleted the novel or start has used up its money or time.
func (r *jobRun) heartbeat() (stop func()) {
	began := time.Now()
	done := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() {
		ticker := time.NewTicker(heartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				deleted, err := r.jobs.Heartbeat(r.job.ID)
				if err != nil {
					slog.Warn("heartbeat failed", "job_id", r.job.ID, "err", err)
				}
				if deleted {
					r.deleted.Store(true)
					r.eng.Abort()
				}
				if r.starting.Load() && (deleted || time.Since(began) > startLimit || r.overBudget()) {
					r.eng.Close() // the only thing that cancels these calls
				}
			}
		}
	})
	return func() { close(done); wg.Wait() }
}

func (r *jobRun) overBudget() bool {
	return r.job.BudgetUSD > 0 && r.eng.Snapshot().TotalCostUSD >= r.job.BudgetUSD
}

// start puts the engine to work on the next thing the book needs.
func (r *jobRun) start() error {
	if err := r.eng.SetAdvanceMode(domain.ChapterAdvanceReview); err != nil {
		return fmt.Errorf("set review mode: %w", err)
	}
	if err := r.clearHold(); err != nil {
		return err
	}
	// The engine refuses to go on until it knows what the author's corrections changed.
	changed, err := r.eng.CheckChapterRevisions()
	if err != nil {
		return fmt.Errorf("check chapter edits: %w", err)
	}
	if len(changed) > 0 {
		if _, err := r.eng.SyncChapterRevisions(context.Background()); err != nil {
			return fmt.Errorf("sync chapter edits: %w", err)
		}
	}
	if r.job.Instruction != "" {
		if err := r.eng.Continue(r.job.Instruction); err != nil {
			return fmt.Errorf("apply feedback: %w", err)
		}
		return r.jobs.InstructionTaken(r.job.ID)
	}
	label, err := r.eng.Resume()
	if err != nil {
		return fmt.Errorf("resume: %w", err)
	}
	if label != "" {
		return nil
	}
	if err := r.eng.PrepareUserRules(r.job.Prompt); err != nil {
		return fmt.Errorf("prepare user rules: %w", err)
	}
	if err := r.eng.StartPrepared(r.job.Prompt); err != nil {
		return fmt.Errorf("start: %w", err)
	}
	return nil
}

// clearHold drops a pause or a chapter range the author's feedback may have set ("stop here",
// "write up to chapter 30"). How far a run goes is the job's business; only call it while the
// engine is stopped.
func (r *jobRun) clearHold() error {
	meta, err := r.st.RunMeta.Load()
	if err != nil {
		return fmt.Errorf("load run meta: %w", err)
	}
	if meta == nil || meta.AdvanceHold == nil {
		return nil
	}
	return r.st.RunMeta.ClearAdvanceHold(*meta.AdvanceHold)
}

// consume drains the engine's channels, harvesting newly completed chapters on a fixed cadence
// (not per-event: chapter commits aren't a distinct event Category, and polling
// meta/progress.json is the same source of truth the eval harness's checkpoint checks use), and
// approves the next chapter each time the engine stops to ask for one.
func (r *jobRun) consume() error {
	ticker := time.NewTicker(heartbeatInterval)
	defer ticker.Stop()

	var lastError string
	capped := false
	note := func(ev host.Event) {
		if ev.Level == "error" {
			lastError = ev.Summary
		}
		if ev.Category == "ANSWER" {
			if err := r.jobs.SaveReply(r.job.ID, ev.Detail); err != nil {
				slog.Warn("save reply failed", "job_id", r.job.ID, "err", err)
			}
		}
	}

	// Every exit waits for Done() first, whatever the trigger (normal completion, abort,
	// error). Returning early here would race eng.Close()'s channel close against the
	// engine's own background completion send — the same send-on-closed-channel hazard
	// internal/eval/runner.go documents.
	for {
		select {
		case ev, ok := <-r.eng.Events():
			if !ok {
				continue
			}
			note(ev)
			if !capped && r.pastLimit() {
				capped = true
				r.eng.Abort()
			}
		case _, ok := <-r.eng.Stream():
			if !ok {
				continue
			}
			// Streamed prose isn't persisted token-by-token; a whole chapter is
			// harvested once meta/progress.json marks it complete.
		case <-ticker.C:
			if err := harvestBook(r.st, r.jobs, r.chapters, r.job.NovelID, r.pushed); err != nil {
				return err
			}
		case <-r.eng.Done():
			for drained := false; !drained; { // events sent just before Done
				select {
				case ev := <-r.eng.Events():
					note(ev)
				default:
					drained = true
				}
			}
			if r.deleted.Load() {
				return r.finish(false, "deleted by the author")
			}
			progress, err := r.st.Progress.Load()
			if err != nil {
				return fmt.Errorf("load progress: %w", err)
			}
			if progress == nil {
				return r.finish(false, lastError)
			}
			count := len(progress.CompletedChapters)
			atGate := r.eng.StoppedAtGate() || capped
			switch {
			case progress.Phase == domain.PhaseComplete:
				return r.finish(true, "")
			case r.reached(count):
				// The chapters are there; whatever stopped the engine after them is picked up
				// by the next run. A run without new chapters was about feedback, though.
				return r.finish(atGate || count > r.startCount, lastError)
			case !atGate:
				return r.finish(false, lastError)
			}
			if err := r.clearHold(); err != nil {
				return err
			}
			if err := r.eng.AdvanceOneChapter(); err != nil {
				return fmt.Errorf("approve next chapter: %w", err)
			}
		}
	}
}

// pastLimit reports whether feedback such as "write up to chapter 30", which the engine takes as
// approval for that range, has it writing beyond what this job may write.
func (r *jobRun) pastLimit() bool {
	snap := r.eng.Snapshot()
	if !r.reached(snap.CompletedCount) || snap.InProgressChapter <= r.job.MaxChapters {
		return false
	}
	meta, err := r.st.RunMeta.Load()
	return err == nil && meta != nil && meta.AdvanceHold != nil && meta.AdvanceHold.After == domain.AdvanceHoldAtChapter
}

// reached reports whether the book has the chapters this job asked for. MaxChapters==0 means
// unset: the book runs to its own outline length.
func (r *jobRun) reached(completed int) bool {
	return r.job.MaxChapters > 0 && completed >= r.job.MaxChapters
}

// charge settles what the run counts against the author's daily chapters: what it wrote, and
// at least one if it did what was asked.
func (r *jobRun) charge(succeeded bool) error {
	progress, err := r.st.Progress.Load()
	if err != nil {
		return fmt.Errorf("load progress: %w", err)
	}
	written := 0
	if progress != nil {
		written = len(progress.CompletedChapters) - r.startCount
	}
	if succeeded {
		written = max(written, 1)
	}
	return r.jobs.ChargeChapters(r.job.ID, written)
}

// harvestBook pushes everything the web app shows. Safe to repeat: each part upserts.
func harvestBook(st *store.Store, jobs JobStore, chapters ChapterStore, novelID string, pushed chapterVersions) error {
	if err := harvestStory(st, jobs, novelID); err != nil {
		return err
	}
	if err := harvestChapters(st, chapters, jobs, novelID, pushed); err != nil {
		return err
	}
	if err := harvestReviews(st, jobs, novelID); err != nil {
		return err
	}
	return harvestForeshadows(st, jobs, novelID)
}

// finish runs one last harvest pass (the ticker may not have fired between the final chapter
// commit and Done()), records usage, and reports success or failure. An error event or a budget
// hard-stop is reported as failed with the last error event as reason.
func (r *jobRun) finish(succeeded bool, reason string) error {
	job, jobs := r.job, r.jobs
	if err := harvestBook(r.st, jobs, r.chapters, job.NovelID, r.pushed); err != nil {
		return err
	}
	if err := harvestUsage(r.st, jobs, job.ID, job.NovelID); err != nil {
		return fmt.Errorf("harvest usage: %w", err)
	}
	if err := r.charge(succeeded); err != nil {
		return err
	}

	if succeeded {
		// Only on success: a failed/budget-stopped run's partial reviews aren't a
		// meaningful signal for whether the book may go public.
		if err := harvestQualityScore(r.st, jobs, job.NovelID); err != nil {
			return err
		}
		if err := jobs.UpdateNovelStatus(job.NovelID, "complete"); err != nil {
			return err
		}
		return jobs.CompleteJob(job.ID)
	}

	if reason == "" {
		reason = "run ended before it wrote what was asked (likely a budget stop)"
	}
	if err := jobs.UpdateNovelStatus(job.NovelID, "failed"); err != nil {
		return err
	}
	return jobs.FailJob(job.ID, reason)
}
