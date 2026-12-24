package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/voocel/agentcore/schema"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/errs"
	"github.com/voocel/ainovel-cli/internal/flow"
	"github.com/voocel/ainovel-cli/internal/llmcontract"
	"github.com/voocel/ainovel-cli/internal/store"
)

// SaveReviewTool 保存 Editor 的审阅结果。
type SaveReviewTool struct {
	store *store.Store
}

func NewSaveReviewTool(store *store.Store) *SaveReviewTool {
	return &SaveReviewTool{store: store}
}

func (t *SaveReviewTool) Name() string { return "save_review" }
func (t *SaveReviewTool) Description() string {
	return "Save the review result and update workflow state. verdict must be one of accept/polish/rewrite. " +
		"Editor chooses the verdict from full context; the tool validates facts and updates Progress atomically. " +
		"Returns structured facts: verdict / affected_chapters / next_flow / next_chapter."
}
func (t *SaveReviewTool) Label() string { return "Save review" }

// 写工具（同时更新 reviews/ 与 Progress 的 PendingRewrites/Flow），禁止并发。
func (t *SaveReviewTool) ReadOnly(_ json.RawMessage) bool        { return false }
func (t *SaveReviewTool) ConcurrencySafe(_ json.RawMessage) bool { return false }
func (t *SaveReviewTool) StrictSchema() bool                     { return true }

func (t *SaveReviewTool) Schema() map[string]any {
	issueSchema := schema.Object(
		schema.Property("type", schema.String("Issue dimension; use a base dimension from the review prompt or a more specific dimension")).Required(),
		schema.Property("severity", schema.Enum("Severity", "critical", "error", "warning")).Required(),
		schema.Property("description", schema.String("Issue description")).Required(),
		schema.Property("evidence", schema.String("Evidence: verbatim excerpt, concrete plot event, or state data")).Required(),
		schema.Property("suggestion", llmcontract.Nullable(schema.String("Suggested fix; null if no suggestion is needed"))).Required(),
		schema.Property("chapters", schema.Array("Chapters containing evidence of this issue; arc reviews must stay within the assigned range", schema.Int("Chapter number"))).Required(),
		schema.Property("requires_change", schema.Bool("Whether this issue should immediately trigger rework of the listed chapters, judged by Editor against overall reading experience")).Required(),
	)
	dimensionSchema := schema.Object(
		schema.Property("dimension", schema.String("Evaluation dimension determined by the current review task and rubric")).Required(),
		schema.Property("score", schema.Int("Score (0-100)")).Required(),
		schema.Property("comment", schema.String("Brief conclusion and evidence for this dimension; required for every dimension")).Required(),
	)
	return schema.Object(
		schema.Property("chapter", schema.Int("Reviewed chapter number (latest chapter number for a global review)")).Required(),
		schema.Property("scope", schema.Enum("Review scope", "chapter", "global", "arc")).Required(),
		schema.Property("dimensions", schema.Array("Per-dimension scores; base rubric comes from the Editor prompt, and task-specific dimensions may be added", dimensionSchema)).Required(),
		schema.Property("issues", schema.Array("Issues found", issueSchema)).Required(),
		schema.Property("contract_status", llmcontract.Nullable(schema.Enum("Chapter contract fulfillment; null if not applicable", "met", "partial", "missed"))).Required(),
		schema.Property("contract_misses", schema.Array("Incomplete or violated contract items; empty array if none", schema.String(""))).Required(),
		schema.Property("contract_notes", llmcontract.Nullable(schema.String("Brief note on contract fulfillment; null if none"))).Required(),
		schema.Property("verdict", schema.Enum("Review verdict; accept allows only warnings or no issues and may not declare critical/error issues", "accept", "polish", "rewrite")).Required(),
		schema.Property("summary", schema.String("Review summary")).Required(),
	)
}

func (t *SaveReviewTool) Execute(_ context.Context, args json.RawMessage) (json.RawMessage, error) {
	var r domain.ReviewEntry
	if err := json.Unmarshal(args, &r); err != nil {
		return nil, fmt.Errorf("invalid args: %w", err)
	}
	if r.Chapter <= 0 {
		return nil, fmt.Errorf("chapter must be > 0")
	}
	boundary, err := t.normalizeReviewEntry(&r)
	if err != nil {
		return nil, err
	}
	reviewOutcome, err := reviewFlow(r.Verdict)
	if err != nil {
		return nil, err
	}

	affected := r.AffectedChapters

	progress, err := t.store.Progress.Load()
	if err != nil {
		return nil, fmt.Errorf("load progress: %w", err)
	}
	if progress == nil || !slices.Contains(progress.CompletedChapters, r.Chapter) {
		return nil, fmt.Errorf("review chapter %d must be completed", r.Chapter)
	}
	scope := domain.ChapterScope(r.Chapter)
	artifact := fmt.Sprintf("reviews/%02d.json", r.Chapter)
	var existing *domain.ReviewEntry
	switch r.Scope {
	case "chapter":
		// 识别已保存单章评审的重放；写入目标尚不是文件时，仍须先持久化
		// 新的返工意图，再由 SaveReview 显式报告工件写入失败。
		reviews, err := t.store.World.LoadReviews()
		if err != nil {
			return nil, fmt.Errorf("load chapter review: %w", err)
		}
		for i := range reviews {
			if reviews[i].Chapter == r.Chapter && reviews[i].Scope == "chapter" {
				existing = &reviews[i]
				break
			}
		}
	case "arc":
		scope = domain.ArcScope(boundary.Volume, boundary.Arc)
		existing, err = t.store.World.LoadReview(r.Chapter)
		if err != nil {
			return nil, fmt.Errorf("load arc review: %w", err)
		}
		if existing != nil && existing.Scope != "arc" {
			existing = nil
		}
	case "global":
		artifact = fmt.Sprintf("reviews/%02d-global.json", r.Chapter)
		existing, err = t.store.World.LoadGlobalReview(r.Chapter)
		if err != nil {
			return nil, fmt.Errorf("load global review: %w", err)
		}
	}
	if existing != nil {
		original := *existing
		original.Recheck = nil // System-registered rework recheck does not alter the original review's idempotency identity.
		original.Basis = nil   // Retries keep the saved version snapshot without rebinding to current prose.
		original.RevisedChapters = nil
		if reflect.DeepEqual(original, r) {
			return t.finishReview(r, progress, scope, artifact)
		}
		if r.Scope != "chapter" {
			return nil, fmt.Errorf("chapter %d aggregate review already exists with different content; refusing overwrite: %w", r.Chapter, errs.ErrToolConflict)
		}
	}
	check, err := t.store.World.LoadPendingReviewRecheck()
	if err != nil {
		return nil, fmt.Errorf("load review recheck: %w", err)
	}
	if check != nil && len(progress.PendingRewrites) == 0 {
		return nil, fmt.Errorf("must complete the current targeted recheck with save_review_check before starting another rework round: %w", errs.ErrToolPrecondition)
	}
	switch r.Scope {
	case "arc":
		if err := requireAggregateTarget(t.store, flow.AggregateArcReview, boundary.Volume, boundary.Arc, r.Chapter); err != nil {
			return nil, err
		}
	case "global":
		if err := requireAggregateTarget(t.store, flow.AggregateGlobalReview, 0, 0, r.Chapter); err != nil {
			return nil, err
		}
	}
	start := r.Chapter
	if r.Scope == "arc" {
		start = boundary.StartChapter
	} else if r.Scope == "global" {
		start = 1
	}
	var chapters []int
	for _, chapter := range progress.CompletedChapters {
		if chapter >= start && chapter <= r.Chapter {
			chapters = append(chapters, chapter)
		}
	}
	r.Basis, err = t.store.ChapterRecords.LoadVersions(chapters)
	if err != nil {
		return nil, fmt.Errorf("capture review basis: %w: %w", errs.ErrStoreRead, err)
	}

	// 先原子应用控制状态，再保存审阅工件。若第二步失败，返工意图仍然存在；
	// Writer 排空队列后，路由会因审阅工件缺失而重新派发 Editor，不会跳过审阅。
	latest, err := t.store.Progress.ApplyReviewOutcome(reviewOutcome, affected, r.Summary)
	if err != nil {
		return nil, fmt.Errorf("apply review outcome: %w", err)
	}
	if err := t.store.World.SaveReview(r); err != nil {
		return nil, fmt.Errorf("save review: %w", err)
	}

	return t.finishReview(r, latest, scope, artifact)
}

func (t *SaveReviewTool) finishReview(
	r domain.ReviewEntry,
	progress *domain.Progress,
	scope domain.Scope,
	artifact string,
) (json.RawMessage, error) {
	if _, err := t.store.Checkpoints.AppendArtifact(scope, "review", artifact); err != nil {
		return nil, fmt.Errorf("checkpoint review: %w", err)
	}

	// Use the Progress snapshot returned by atomic update, avoiding a second-read failure window.
	nextFlow := string(domain.FlowWriting)
	nextChapter := 0
	if progress != nil {
		nextFlow = string(progress.Flow)
		nextChapter = progress.NextChapter()
	}
	affected := r.AffectedChapters
	if affected == nil {
		affected = []int{}
	}

	return json.Marshal(map[string]any{
		"saved":             true,
		"chapter":           r.Chapter,
		"scope":             r.Scope,
		"verdict":           r.Verdict,
		"affected_chapters": affected,
		"issues":            len(r.Issues),
		"next_flow":         nextFlow,
		"next_chapter":      nextChapter,
	})
}

func (t *SaveReviewTool) normalizeReviewEntry(r *domain.ReviewEntry) (*store.ArcBoundary, error) {
	if r.Basis != nil {
		return nil, fmt.Errorf("basis is captured by the system; do not submit it: %w", errs.ErrToolArgs)
	}
	if r.RevisedChapters != nil {
		return nil, fmt.Errorf("revised_chapters is maintained by the system; do not submit it: %w", errs.ErrToolArgs)
	}
	if r.Recheck != nil {
		return nil, fmt.Errorf("recheck is maintained by the system; use save_review_check for its result")
	}
	switch r.Scope {
	case "chapter", "global", "arc":
	default:
		return nil, fmt.Errorf("invalid review scope: %q", r.Scope)
	}
	if len(r.AffectedChapters) > 0 {
		return nil, fmt.Errorf("affected_chapters is derived from issues[].chapters; do not submit it")
	}
	if strings.TrimSpace(r.Summary) == "" {
		return nil, fmt.Errorf("summary is required")
	}
	if r.ContractStatus != "" && r.ContractStatus != "met" && r.ContractStatus != "partial" && r.ContractStatus != "missed" {
		return nil, fmt.Errorf("invalid contract_status: %q", r.ContractStatus)
	}
	for _, miss := range r.ContractMisses {
		if strings.TrimSpace(miss) == "" {
			return nil, fmt.Errorf("contract_misses cannot contain empty entries")
		}
	}
	if len(r.ContractMisses) == 0 {
		r.ContractMisses = nil // omitempty 的空数组往返后为 nil，保持保存重试的身份稳定。
	}
	var boundary *store.ArcBoundary
	if r.Scope == "arc" {
		var err error
		boundary, err = t.store.Outline.CheckArcBoundary(r.Chapter)
		if err != nil {
			return nil, fmt.Errorf("check arc scope: %w", err)
		}
		if boundary == nil || !boundary.IsArcEnd || boundary.EndChapter != r.Chapter {
			return nil, fmt.Errorf("arc review chapter must be an arc endpoint")
		}
	}

	affectedSet := make(map[int]struct{})
	for i := range r.Issues {
		issue := &r.Issues[i]
		if strings.TrimSpace(issue.Description) == "" {
			return nil, fmt.Errorf("issue description is required")
		}
		if strings.TrimSpace(issue.Evidence) == "" {
			return nil, fmt.Errorf("issue evidence is required")
		}
		switch issue.Severity {
		case "critical", "error", "warning":
		default:
			return nil, fmt.Errorf("invalid issue severity: %q", issue.Severity)
		}
		if len(issue.Chapters) == 0 && r.Scope == "chapter" {
			issue.Chapters = []int{r.Chapter}
		}
		if len(issue.Chapters) == 0 {
			return nil, fmt.Errorf("issue chapters are required when scope=%s", r.Scope)
		}
		issue.Chapters = uniqueSortedChapters(issue.Chapters)
		for _, chapter := range issue.Chapters {
			switch r.Scope {
			case "chapter":
				if chapter != r.Chapter {
					return nil, fmt.Errorf("chapter review issue must reference chapter %d, got %d", r.Chapter, chapter)
				}
			case "global":
				if chapter <= 0 || chapter > r.Chapter {
					return nil, fmt.Errorf("global review issue chapter %d outside 1-%d", chapter, r.Chapter)
				}
			case "arc":
				if chapter < boundary.StartChapter || chapter > boundary.EndChapter {
					return nil, fmt.Errorf("arc review issue chapter %d outside %d-%d", chapter, boundary.StartChapter, boundary.EndChapter)
				}
			}
			if issue.RequiresChange {
				affectedSet[chapter] = struct{}{}
			}
		}
	}
	if err := validateDimensions(r.Dimensions); err != nil {
		return nil, err
	}
	var derived []int
	for chapter := range affectedSet {
		derived = append(derived, chapter)
	}
	slices.Sort(derived)
	if r.Verdict == "accept" && (r.CriticalCount() > 0 || r.ErrorCount() > 0) {
		return nil, fmt.Errorf("verdict=accept cannot contain critical/error issues; correct the severity or verdict: %w", errs.ErrToolArgs)
	}
	if r.Verdict == "accept" && len(derived) > 0 {
		return nil, fmt.Errorf("accept review cannot contain issues with requires_change=true")
	}
	if (r.Verdict == "rewrite" || r.Verdict == "polish") && len(derived) == 0 {
		return nil, fmt.Errorf("verdict=%s requires at least one issue with requires_change=true", r.Verdict)
	}
	r.AffectedChapters = derived
	return boundary, nil
}

func uniqueSortedChapters(chapters []int) []int {
	seen := make(map[int]struct{}, len(chapters))
	for _, chapter := range chapters {
		seen[chapter] = struct{}{}
	}
	result := make([]int, 0, len(seen))
	for chapter := range seen {
		result = append(result, chapter)
	}
	slices.Sort(result)
	return result
}

// reviewFlow 是文学裁定与持久化协议之间唯一的映射点。verdict 由 Editor 决定；
// 这里只接受 Router 能恢复的三种控制结果。
func reviewFlow(verdict string) (domain.FlowState, error) {
	switch verdict {
	case "accept":
		return domain.FlowWriting, nil
	case "polish":
		return domain.FlowPolishing, nil
	case "rewrite":
		return domain.FlowRewriting, nil
	default:
		return "", fmt.Errorf("invalid review verdict: %q", verdict)
	}
}

func validateDimensions(dimensions []domain.DimensionScore) error {
	if len(dimensions) == 0 {
		return fmt.Errorf("dimensions must contain at least one evidence-based assessment")
	}

	seen := make(map[string]struct{}, len(dimensions))
	for _, dim := range dimensions {
		name := strings.TrimSpace(dim.Dimension)
		if name == "" {
			return fmt.Errorf("dimension name is required")
		}
		if _, ok := seen[name]; ok {
			return fmt.Errorf("duplicate dimension: %s", name)
		}
		seen[name] = struct{}{}
		if dim.Score < 0 || dim.Score > 100 {
			return fmt.Errorf("invalid score for %s: %d", dim.Dimension, dim.Score)
		}
		if strings.TrimSpace(dim.Comment) == "" {
			return fmt.Errorf("dimension comment is required: %s", dim.Dimension)
		}
	}
	return nil
}
