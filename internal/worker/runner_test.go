package worker

import (
	"fmt"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/store"
)

func TestBuildJobConfig_PaidTierOverridesWriterRole(t *testing.T) {
	base := bootstrap.Config{
		Roles: map[string]bootstrap.RoleConfig{
			"writer":    {Provider: "cheap", Model: "cheap-model"},
			"architect": {Provider: "cheap", Model: "cheap-model"},
		},
	}
	override := &bootstrap.RoleConfig{Provider: "premium", Model: "premium-model"}

	cfg := BuildJobConfig(base, &Job{Tier: "paid", WorkspaceDir: "/tmp/x"}, override)

	if got := cfg.Roles["writer"]; got.Provider != "premium" || got.Model != "premium-model" {
		t.Fatalf("writer role = %+v, want premium override", got)
	}
	if got := cfg.Roles["architect"]; got.Provider != "cheap" {
		t.Fatalf("architect role changed unexpectedly: %+v", got)
	}
	// base.Roles must be untouched — every other job built from the same base config
	// would otherwise silently inherit this job's override.
	if got := base.Roles["writer"]; got.Provider != "cheap" {
		t.Fatalf("base config mutated: writer role = %+v, want unchanged cheap-model", got)
	}
}

func TestBuildJobConfig_NonPaidTierIgnoresOverride(t *testing.T) {
	base := bootstrap.Config{
		Roles: map[string]bootstrap.RoleConfig{"writer": {Provider: "cheap", Model: "cheap-model"}},
	}
	override := &bootstrap.RoleConfig{Provider: "premium", Model: "premium-model"}

	cfg := BuildJobConfig(base, &Job{Tier: "free", WorkspaceDir: "/tmp/x"}, override)

	if got := cfg.Roles["writer"]; got.Provider != "cheap" {
		t.Fatalf("free tier got the paid override: writer role = %+v", got)
	}
}

func TestBuildJobConfig_NilOverrideIsNoOp(t *testing.T) {
	base := bootstrap.Config{
		Roles: map[string]bootstrap.RoleConfig{"writer": {Provider: "cheap", Model: "cheap-model"}},
	}

	cfg := BuildJobConfig(base, &Job{Tier: "paid", WorkspaceDir: "/tmp/x"}, nil)

	if got := cfg.Roles["writer"]; got.Provider != "cheap" {
		t.Fatalf("paid tier with nil override changed writer role: %+v", got)
	}
}

// jobHarness runs jobs for one book against the real engine and a scripted model.
type jobHarness struct {
	t    *testing.T
	llm  *fakeLLM
	jobs *memStore
	text *memChapterStore
	base bootstrap.Config
	dir  string
	n    int
}

func newJobHarness(t *testing.T) *jobHarness {
	t.Helper()
	t.Setenv("AINOVEL_HOME", t.TempDir())
	llm := &fakeLLM{}
	srv := httptest.NewServer(llm)
	t.Cleanup(srv.Close)
	return &jobHarness{
		t: t, llm: llm, jobs: newMemStore(), text: newMemChapterStore(), dir: filepath.Join(t.TempDir(), "book"),
		base: bootstrap.Config{
			Provider: "fake", ModelName: "fake-model", Style: "default",
			Providers: map[string]bootstrap.ProviderConfig{"fake": {Type: "openai", APIKey: "fake", BaseURL: srv.URL}},
		},
	}
}

// run executes one job and returns it with its final status.
func (h *jobHarness) run(maxChapters int, instruction string) *Job {
	h.t.Helper()
	h.n++
	job := &Job{ID: fmt.Sprintf("job-%d", h.n), NovelID: "novel-1", Prompt: "Truyện trinh thám ngắn.", WorkspaceDir: h.dir,
		Status: JobRunning, BudgetUSD: 1000, MaxChapters: maxChapters, Instruction: instruction}
	h.jobs.jobs[job.ID] = job
	cp := *job
	if err := RunJob(&cp, h.base, h.jobs, h.text, nil); err != nil {
		h.t.Logf("job %d: %v", h.n, err)
		_ = h.jobs.FailJob(job.ID, err.Error())
	}
	return job
}

func (h *jobHarness) want(job *Job, status JobStatus, chapters, charged int) {
	h.t.Helper()
	progress, err := store.NewStore(h.dir).Progress.Load()
	if err != nil {
		h.t.Fatal(err)
	}
	got := 0
	if progress != nil {
		got = len(progress.CompletedChapters)
	}
	if job.Status != status || got != chapters || h.jobs.charged[job.ID] != charged {
		h.t.Fatalf("%s: status=%s chapters=%d charged=%d, want %s/%d/%d (reason %q)",
			job.ID, job.Status, got, h.jobs.charged[job.ID], status, chapters, charged, h.jobs.failed[job.ID])
	}
}

func (h *jobHarness) chapter(n int) string { return h.text.saved[fmt.Sprintf("novel-1/%02d.md", n)] }

func TestRunJob_ChapterByChapter(t *testing.T) {
	h := newJobHarness(t)
	h.want(h.run(1, ""), JobDone, 1, 1) // plans the book, then writes one chapter
	h.want(h.run(2, ""), JobDone, 2, 1)

	// Feedback on a finished chapter rewrites it and nothing else.
	first, second := h.chapter(1), h.chapter(2)
	h.want(h.run(2, "Sửa chương 1: cho Lệ bớt sợ."), JobDone, 2, 1)
	if h.chapter(1) == first || h.chapter(2) != second {
		t.Fatal("only chapter 1 should have been rewritten")
	}
	if h.jobs.jobs["job-3"].Instruction != "" {
		t.Fatal("feedback the engine has taken must not be sent again on a retry")
	}

	// A question back reaches the author.
	h.want(h.run(2, "Sửa chương 1: không rõ chỗ nào."), JobDone, 2, 1)
	if h.jobs.replies["job-4"] != "Bạn muốn sửa đoạn nào?" {
		t.Fatalf("reply = %q", h.jobs.replies["job-4"])
	}

	// Feedback cannot be used to write past the limit of the run.
	h.want(h.run(3, "Cứ viết tới chương 4 luôn đi."), JobDone, 3, 1)

	// The author's own text is what readers get and what the engine goes on from.
	h.jobs.edits = []ChapterEdit{{Chapter: 3, Title: "Tên tôi đặt", Body: "Đoạn văn tôi tự viết."}}
	h.want(h.run(4, ""), JobDone, 4, 1)
	if got := h.chapter(3); got != "# Chương 3: Tên tôi đặt\n\nĐoạn văn tôi tự viết." {
		t.Fatalf("edited chapter = %q", got)
	}
	if len(h.jobs.edits) != 0 {
		t.Fatal("the edit should have been taken over")
	}
	titles := map[int]string{}
	for _, c := range h.jobs.chapters {
		titles[c.Number] = c.Title
	}
	if titles[3] != "Tên tôi đặt" {
		t.Fatalf("title = %q", titles[3])
	}
	if h.jobs.story.Phase != "complete" {
		t.Fatalf("the outline has four chapters, phase = %q", h.jobs.story.Phase)
	}

	// A finished book can still be corrected, and is finished again afterwards.
	last := h.chapter(4)
	h.want(h.run(4, "Sửa chương 4: kết nhẹ hơn."), JobDone, 4, 1)
	if h.chapter(4) == last || h.jobs.story.Phase != "complete" {
		t.Fatalf("chapter 4 should be rewritten and the book complete, phase = %q", h.jobs.story.Phase)
	}
}

func TestRunJob_SeveralChapters(t *testing.T) {
	h := newJobHarness(t)
	h.want(h.run(3, ""), JobDone, 3, 3)
	h.want(h.run(8, ""), JobDone, 4, 1) // the book ends before the limit
}

func TestRunJob_OutageIsNotChargedAndCanBeRetried(t *testing.T) {
	h := newJobHarness(t)
	h.want(h.run(1, ""), JobDone, 1, 1)
	h.llm.down.Store(true)
	h.want(h.run(2, ""), JobFailed, 1, 0)
	h.want(h.run(1, "Sửa chương 1: ngắn lại."), JobFailed, 1, 0)
	if h.jobs.jobs["job-3"].Instruction == "" {
		t.Fatal("feedback the engine never took must survive for the retry")
	}
	h.llm.down.Store(false)
	h.want(h.run(2, ""), JobDone, 2, 1)
}

// The engine asks again for as long as the model returns malformed decisions.
func TestRunJob_EndlessRepairIsCutOff(t *testing.T) {
	h := newJobHarness(t)
	h.want(h.run(1, ""), JobDone, 1, 1)
	beat, limit := heartbeatInterval, startLimit
	heartbeatInterval, startLimit = 50*time.Millisecond, 300*time.Millisecond
	defer func() { heartbeatInterval, startLimit = beat, limit }()
	h.llm.broken.Store(true)
	h.want(h.run(1, "Sửa chương 1: ngắn lại."), JobFailed, 1, 0)
	h.llm.broken.Store(false)
	h.want(h.run(1, "Sửa chương 1: ngắn lại."), JobDone, 1, 1)
}
