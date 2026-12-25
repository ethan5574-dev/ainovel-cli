package worker

import (
	"crypto/sha256"
	"fmt"
	"strings"

	"github.com/voocel/ainovel-cli/internal/diag"
	"github.com/voocel/ainovel-cli/internal/store"
)

// chapterVersions remembers what was last pushed for each chapter. The Editor sends finished
// chapters back for a rewrite, so "completed" alone does not mean the published text is current.
type chapterVersions map[int]string

// harvestChapters pushes every completed chapter that is new or has changed since the last call.
func harvestChapters(st *store.Store, chapters ChapterStore, jobs JobStore, novelID string, pushed chapterVersions) error {
	progress, err := st.Progress.Load()
	if err != nil {
		return fmt.Errorf("load progress: %w", err)
	}
	if progress == nil {
		return nil
	}
	places, err := chapterPlaces(st)
	if err != nil {
		return err
	}
	for _, chapter := range progress.CompletedChapters {
		text, err := st.Drafts.LoadChapterText(chapter)
		if err != nil {
			return fmt.Errorf("load chapter %d text: %w", chapter, err)
		}
		if text == "" {
			return fmt.Errorf("chapter %d marked complete but chapters/%02d.md is empty", chapter, chapter)
		}
		rec := ChapterRecord{
			NovelID: novelID, Number: chapter, WordCount: progress.ChapterWordCounts[chapter], Place: places[chapter],
		}
		if entry, err := st.Outline.GetChapterOutline(chapter); err == nil && entry != nil {
			rec.Title = entry.Title
		}
		// The title the writer settled on wins over the planned one, as in the web studio.
		if summary, err := st.Summaries.LoadSummary(chapter); err == nil && summary != nil && strings.TrimSpace(summary.Title) != "" {
			rec.Title = summary.Title
		}
		version := fmt.Sprintf("%x %+v", sha256.Sum256([]byte(text)), rec)
		if pushed[chapter] == version {
			continue
		}
		if rec.StorageKey, err = chapters.Save(novelID, chapter, text); err != nil {
			return fmt.Errorf("save chapter %d to storage: %w", chapter, err)
		}
		if err := jobs.SaveChapter(rec); err != nil {
			return err
		}
		pushed[chapter] = version
	}
	return nil
}

// chapterPlaces maps global chapter numbers to their volume and arc; empty for flat outlines.
func chapterPlaces(st *store.Store) (map[int]ChapterPlace, error) {
	volumes, err := st.Outline.LoadLayeredOutline()
	if err != nil {
		return nil, fmt.Errorf("load layered outline: %w", err)
	}
	places := make(map[int]ChapterPlace)
	number := 0
	for _, v := range volumes {
		for _, a := range v.Arcs {
			for range a.Chapters {
				number++
				places[number] = ChapterPlace{Volume: v.Index, VolumeTitle: v.Title, Arc: a.Index, ArcTitle: a.Title}
			}
		}
	}
	return places, nil
}

// harvestStory pushes the title, writing progress and story profile.
func harvestStory(st *store.Store, jobs JobStore, novelID string) error {
	rec := StoryRecord{NovelID: novelID}
	progress, err := st.Progress.Load()
	if err != nil {
		return fmt.Errorf("load progress: %w", err)
	}
	if progress != nil {
		rec.Phase, rec.WritingChapter = string(progress.Phase), progress.InProgressChapter
	}
	book, err := st.Book.Load()
	if err != nil {
		return fmt.Errorf("load book metadata: %w", err)
	}
	if book != nil {
		rec.Title, rec.Synopsis = book.Title, book.Synopsis
	}
	if rec.Characters, err = st.Characters.Load(); err != nil {
		return fmt.Errorf("load characters: %w", err)
	}
	if rec.Relationships, err = st.World.LoadRelationships(); err != nil {
		return fmt.Errorf("load relationships: %w", err)
	}
	if err := jobs.SaveStory(rec); err != nil {
		return fmt.Errorf("save story: %w", err)
	}
	return nil
}

// harvestReviews pushes every Editor review (chapter/arc/global scope) into
// chapter_reviews. Upserts, so it can run on every pass.
func harvestReviews(st *store.Store, jobs JobStore, novelID string) error {
	reviews, err := st.World.LoadAllReviews()
	if err != nil {
		return fmt.Errorf("load reviews: %w", err)
	}
	for _, r := range reviews {
		dims := make([]DimensionScoreRecord, 0, len(r.Dimensions))
		for _, d := range r.Dimensions {
			dims = append(dims, DimensionScoreRecord{
				Dimension: d.Dimension,
				Score:     d.Score,
				Comment:   d.Comment,
			})
		}
		if err := jobs.SaveChapterReview(ChapterReviewRecord{
			NovelID:    novelID,
			Chapter:    r.Chapter,
			Scope:      r.Scope,
			Verdict:    r.Verdict,
			Summary:    r.Summary,
			Dimensions: dims,
		}); err != nil {
			return fmt.Errorf("save review (chapter %d, scope %s): %w", r.Chapter, r.Scope, err)
		}
	}
	return nil
}

// harvestForeshadows pushes the full foreshadow ledger into foreshadows. Upserts,
// so it can run on every pass.
func harvestForeshadows(st *store.Store, jobs JobStore, novelID string) error {
	entries, err := st.World.LoadForeshadowLedger()
	if err != nil {
		return fmt.Errorf("load foreshadow ledger: %w", err)
	}
	for _, e := range entries {
		if err := jobs.SaveForeshadow(ForeshadowRecord{
			NovelID:      novelID,
			ForeshadowID: e.ID,
			Description:  e.Description,
			PlantedAt:    e.PlantedAt,
			Status:       e.Status,
			ResolvedAt:   e.ResolvedAt,
		}); err != nil {
			return fmt.Errorf("save foreshadow %s: %w", e.ID, err)
		}
	}
	return nil
}

// computeQualityGate averages the dimension scores of all Editor reviews and records it via
// jobs.SetQualityGate, publishing the novel when the average meets diag.ThresholdDimScoreLow —
// reusing the engine's own quality bar (ChronicLowDimension diagnostic) rather than inventing a
// new threshold. Every scope counts: the engine reviews by arc (long books) or globally (flat
// ones) and writes chapter reviews only on request. A book that stopped before its first review
// is left unpublished (score 0, publish false).
func computeQualityGate(st *store.Store, jobs JobStore, novelID string) error {
	reviews, err := st.World.LoadAllReviews()
	if err != nil {
		return fmt.Errorf("load reviews: %w", err)
	}
	var sum, count int
	for _, r := range reviews {
		for _, d := range r.Dimensions {
			sum += d.Score
			count++
		}
	}
	var avg float64
	if count > 0 {
		avg = float64(sum) / float64(count)
	}
	publish := count > 0 && avg >= float64(diag.ThresholdDimScoreLow)
	if err := jobs.SetQualityGate(novelID, avg, publish); err != nil {
		return fmt.Errorf("set quality gate: %w", err)
	}
	return nil
}

// harvestUsage pushes the book's final meta/usage.json totals into usage_ledger. Called
// once at the end of a run, not per chapter — usage.json already holds cumulative totals.
func harvestUsage(st *store.Store, jobs JobStore, jobID, novelID string) error {
	u, err := st.Usage.Load()
	if err != nil {
		return fmt.Errorf("load usage: %w", err)
	}
	if u == nil {
		return nil
	}
	return jobs.RecordUsage(UsageRecord{
		JobID:           jobID,
		NovelID:         novelID,
		InputTokens:     int64(u.Overall.Input),
		OutputTokens:    int64(u.Overall.Output),
		CacheReadTokens: int64(u.Overall.CacheRead),
		CostUSD:         u.Overall.Cost,
	})
}
