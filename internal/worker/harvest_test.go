package worker

import (
	"fmt"
	"testing"

	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/store"
)

func seedChapter(t *testing.T, st *store.Store, chapter int, text string) {
	t.Helper()
	if err := st.Drafts.SaveFinalChapter(chapter, text); err != nil {
		t.Fatalf("seed chapter text: %v", err)
	}
}

func TestHarvestChapters_PushesNewAndRewrittenOnly(t *testing.T) {
	st := store.NewStore(t.TempDir())
	if err := st.Outline.SaveLayeredOutline([]domain.VolumeOutline{{Index: 1, Title: "Quyển một", Arcs: []domain.ArcOutline{
		{Index: 1, Title: "Hồi đầu", Chapters: []domain.OutlineEntry{{Chapter: 1, Title: "Mở màn"}}},
		{Index: 2, Title: "Hồi hai", Chapters: []domain.OutlineEntry{{Chapter: 2, Title: "Ngã rẽ"}}},
	}}}); err != nil {
		t.Fatalf("seed outline: %v", err)
	}
	if err := st.Progress.Save(&domain.Progress{
		Phase: domain.PhaseWriting, CompletedChapters: []int{1, 2}, ChapterWordCounts: map[int]int{1: 500, 2: 600},
	}); err != nil {
		t.Fatalf("seed progress: %v", err)
	}
	seedChapter(t, st, 1, "Bản đầu.")
	seedChapter(t, st, 2, "Chương hai.")
	if err := st.Summaries.SaveSummary(domain.ChapterSummary{Chapter: 2, Title: "Tên khi viết xong"}); err != nil {
		t.Fatalf("seed summary: %v", err)
	}

	chapters, jobs, pushed := newMemChapterStore(), newMemStore(), chapterVersions{}
	harvest := func() {
		t.Helper()
		if err := harvestChapters(st, chapters, jobs, "novel-1", pushed); err != nil {
			t.Fatalf("harvestChapters: %v", err)
		}
	}
	harvest()
	harvest()
	if len(jobs.chapters) != 2 {
		t.Fatalf("unchanged chapters must be pushed once, got %d pushes", len(jobs.chapters))
	}
	if rec := jobs.chapters[1]; rec.WordCount != 600 || rec.Title != "Tên khi viết xong" || rec.Place != (ChapterPlace{1, "Quyển một", 2, "Hồi hai"}) {
		t.Fatalf("unexpected chapter record: %+v", rec)
	}

	seedChapter(t, st, 1, "Bản viết lại.")
	harvest()
	if len(jobs.chapters) != 3 || jobs.chapters[2].Number != 1 {
		t.Fatalf("a rewritten chapter must be pushed again: %+v", jobs.chapters)
	}
	if got := chapters.saved[jobs.chapters[2].StorageKey]; got != "Bản viết lại." {
		t.Fatalf("readers still get the old text: %q", got)
	}
}

func TestHarvestChapters_EmptyTextFails(t *testing.T) {
	st := store.NewStore(t.TempDir())
	if err := st.Progress.Save(&domain.Progress{Phase: domain.PhaseWriting, CompletedChapters: []int{1}}); err != nil {
		t.Fatalf("seed progress: %v", err)
	}
	// No chapters/01.md written — simulates a progress/draft race.
	if err := harvestChapters(st, newMemChapterStore(), newMemStore(), "novel-1", chapterVersions{}); err == nil {
		t.Fatal("expected error when chapter text is missing, got nil")
	}
}

func TestHarvestStory(t *testing.T) {
	st := store.NewStore(t.TempDir())
	jobs := newMemStore()
	if err := harvestStory(st, jobs, "novel-1"); err != nil {
		t.Fatalf("a book that has not started yet: %v", err)
	}
	if err := st.Book.Save(domain.BookMetadata{Title: "Thửa đất", Synopsis: "Một căn nhà không số."}); err != nil {
		t.Fatalf("seed book: %v", err)
	}
	if err := st.Progress.Save(&domain.Progress{Phase: domain.PhaseWriting, InProgressChapter: 3}); err != nil {
		t.Fatalf("seed progress: %v", err)
	}
	if err := st.World.SaveRelationships([]domain.RelationshipEntry{{CharacterA: "Lệ", CharacterB: "Huy", Label: "đồng đội"}}); err != nil {
		t.Fatalf("seed relationships: %v", err)
	}
	if err := harvestStory(st, jobs, "novel-1"); err != nil {
		t.Fatalf("harvestStory: %v", err)
	}
	got := jobs.story
	if got.Title != "Thửa đất" || got.Phase != "writing" || got.WritingChapter != 3 || len(got.Relationships) != 1 {
		t.Fatalf("unexpected story: %+v", got)
	}
}

func TestHarvestUsage(t *testing.T) {
	dir := t.TempDir()
	st := store.NewStore(dir)
	if err := st.Usage.Save(domain.UsageState{
		Schema: domain.UsageSchemaVersion,
		Overall: domain.AgentUsageTotals{
			Input:     10000,
			Output:    2000,
			CacheRead: 500,
			Cost:      0.42,
		},
	}); err != nil {
		t.Fatalf("seed usage: %v", err)
	}

	jobs := newMemStore(Job{ID: "job-1", NovelID: "novel-1"})
	if err := harvestUsage(st, jobs, "job-1", "novel-1"); err != nil {
		t.Fatalf("harvestUsage: %v", err)
	}

	if len(jobs.usage) != 1 {
		t.Fatalf("expected 1 usage record, got %d", len(jobs.usage))
	}
	got := jobs.usage[0]
	want := UsageRecord{JobID: "job-1", NovelID: "novel-1", InputTokens: 10000, OutputTokens: 2000, CacheReadTokens: 500, CostUSD: 0.42}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestHarvestReviews(t *testing.T) {
	dir := t.TempDir()
	st := store.NewStore(dir)

	if err := st.World.SaveReview(domain.ReviewEntry{
		Chapter: 1,
		Scope:   "chapter",
		Verdict: "accept",
		Summary: "Solid opening.",
		Dimensions: []domain.DimensionScore{
			{Dimension: "consistency", Score: 90, Comment: "clean"},
			{Dimension: "hook", Score: 80},
		},
	}); err != nil {
		t.Fatalf("seed review: %v", err)
	}
	if err := st.World.SaveReview(domain.ReviewEntry{
		Chapter: 5,
		Scope:   "arc",
		Verdict: "polish",
		Summary: "Arc needs pacing work.",
	}); err != nil {
		t.Fatalf("seed arc review: %v", err)
	}

	jobs := newMemStore()
	if err := harvestReviews(st, jobs, "novel-1"); err != nil {
		t.Fatalf("harvestReviews: %v", err)
	}
	if len(jobs.reviews) != 2 {
		t.Fatalf("expected 2 saved reviews, got %d", len(jobs.reviews))
	}
	rec := jobs.reviews[0]
	if rec.NovelID != "novel-1" || rec.Chapter != 1 || rec.Scope != "chapter" || len(rec.Dimensions) != 2 {
		t.Fatalf("unexpected review record: %+v", rec)
	}
}

func TestHarvestForeshadows(t *testing.T) {
	dir := t.TempDir()
	st := store.NewStore(dir)

	if err := st.World.SaveForeshadowLedger([]domain.ForeshadowEntry{
		{ID: "fs-1", Description: "The locket", PlantedAt: 1, Status: "planted"},
		{ID: "fs-2", Description: "The letter", PlantedAt: 2, Status: "resolved", ResolvedAt: 9},
	}); err != nil {
		t.Fatalf("seed foreshadow ledger: %v", err)
	}

	jobs := newMemStore()
	if err := harvestForeshadows(st, jobs, "novel-1"); err != nil {
		t.Fatalf("harvestForeshadows: %v", err)
	}
	if len(jobs.foreshadows) != 2 {
		t.Fatalf("expected 2 saved foreshadows, got %d", len(jobs.foreshadows))
	}
	if jobs.foreshadows[1].Status != "resolved" || jobs.foreshadows[1].ResolvedAt != 9 {
		t.Fatalf("unexpected foreshadow record: %+v", jobs.foreshadows[1])
	}
}

func TestHarvestQualityScore(t *testing.T) {
	st := store.NewStore(t.TempDir())
	jobs := newMemStore()
	if err := harvestQualityScore(st, jobs, "novel-1"); err != nil {
		t.Fatalf("no reviews: %v", err)
	}
	if score, ok := jobs.qualityScore["novel-1"]; !ok || score != 0 {
		t.Fatalf("a book without reviews must score 0, got %v", score)
	}

	// Arc reviews are the only ones the engine schedules for long books, so every scope counts.
	for _, r := range []domain.ReviewEntry{
		{Chapter: 1, Scope: "chapter", Verdict: "accept", Dimensions: []domain.DimensionScore{{Dimension: "consistency", Score: 90}, {Dimension: "hook", Score: 92}}},
		{Chapter: 12, Scope: "arc", Verdict: "polish", Dimensions: []domain.DimensionScore{{Dimension: "consistency", Score: 82}, {Dimension: "hook", Score: 84}}},
	} {
		if err := st.World.SaveReview(r); err != nil {
			t.Fatalf("seed review: %v", err)
		}
	}
	if err := harvestQualityScore(st, jobs, "novel-1"); err != nil {
		t.Fatalf("harvestQualityScore: %v", err)
	}
	if score := jobs.qualityScore["novel-1"]; score != 87 {
		t.Fatalf("expected the average 87, got %v", score)
	}
}

// meta/usage.json counts the whole book, so a second job must record only its own share.
func TestHarvestUsage_ContinuationRecordsOnlyTheDifference(t *testing.T) {
	st := store.NewStore(t.TempDir())
	jobs := newMemStore()
	for i, total := range []domain.AgentUsageTotals{
		{Input: 1000, Output: 200, CacheRead: 50, Cost: 0.5},
		{Input: 1600, Output: 300, CacheRead: 50, Cost: 0.75},
	} {
		if err := st.Usage.Save(domain.UsageState{Schema: domain.UsageSchemaVersion, Overall: total}); err != nil {
			t.Fatalf("seed usage: %v", err)
		}
		if err := harvestUsage(st, jobs, fmt.Sprintf("job-%d", i+1), "novel-1"); err != nil {
			t.Fatalf("harvestUsage: %v", err)
		}
	}
	want := UsageRecord{JobID: "job-2", NovelID: "novel-1", InputTokens: 600, OutputTokens: 100, CostUSD: 0.25}
	if got := jobs.usage[1]; got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestHarvestUsage_NoUsageFileIsNotAnError(t *testing.T) {
	dir := t.TempDir()
	st := store.NewStore(dir)
	jobs := newMemStore(Job{ID: "job-1", NovelID: "novel-1"})
	if err := harvestUsage(st, jobs, "job-1", "novel-1"); err != nil {
		t.Fatalf("harvestUsage with no usage.json: %v", err)
	}
	if len(jobs.usage) != 0 {
		t.Fatalf("expected no usage record, got %v", jobs.usage)
	}
}
