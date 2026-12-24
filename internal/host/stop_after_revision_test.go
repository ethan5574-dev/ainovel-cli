package host

import (
	"encoding/json"
	"testing"

	"github.com/voocel/agentcore"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
	storepkg "github.com/voocel/ainovel-cli/internal/store"
)

func newStopAfterRevisionFixture(
	t *testing.T,
	mode domain.ChapterAdvanceMode,
	existingHold *domain.AdvanceHold,
	decision map[string]any,
) (*Host, *storepkg.Store) {
	return newStopAfterRevisionFixtureAtPhase(t, domain.PhaseWriting, mode, existingHold, decision)
}

func newStopAfterRevisionFixtureAtPhase(
	t *testing.T,
	phase domain.Phase,
	mode domain.ChapterAdvanceMode,
	existingHold *domain.AdvanceHold,
	decision map[string]any,
) (*Host, *storepkg.Store) {
	t.Helper()
	st := storepkg.NewStore(t.TempDir())
	if err := st.Init(); err != nil {
		t.Fatal(err)
	}
	if err := st.Progress.Init(5); err != nil {
		t.Fatal(err)
	}
	if phase != "" {
		if err := st.Progress.UpdatePhase(phase); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.RunMeta.Init("default", "test", "test-model"); err != nil {
		t.Fatal(err)
	}
	if err := st.RunMeta.SetAdvanceMode(mode); err != nil {
		t.Fatal(err)
	}
	if existingHold != nil {
		if err := st.RunMeta.SetAdvanceHold(*existingHold); err != nil {
			t.Fatal(err)
		}
	}
	payload, err := json.Marshal(decision)
	if err != nil {
		t.Fatal(err)
	}
	model := &scriptedChatModel{fn: func([]agentcore.Message) agentcore.Message {
		return testTextMsg(string(payload))
	}}
	eng := &engine{
		store:     st,
		emitEvent: func(Event) {},
		running:   true,
	}
	h := &Host{
		store:  st,
		engine: eng,
		runCtx: t.Context(),
		events: make(chan Event, 16),
		models: &bootstrap.ModelSet{
			Default: bootstrap.NewSwappableModel("test", "test-model", model, nil),
		},
	}
	return h, st
}

func TestStopAfterRevision_SetsHoldOnAutoDispatch(t *testing.T) {
	h, st := newStopAfterRevisionFixture(t, domain.ChapterAdvanceAuto, nil, map[string]any{
		"answer": "", "reason": "dispatch edit",
		"rules": nil, "hold": nil, "reopen": nil,
		"dispatch": map[string]any{"agent": "editor", "task": "revise chapter 1"},
	})
	if err := h.doInterventionWithOptions("Sửa chương 1", false, SteerOptions{StopAfterRevision: true}); err != nil {
		t.Fatal(err)
	}
	if len(h.engine.pending) != 1 {
		t.Fatalf("expected 1 pendingOp, got %d", len(h.engine.pending))
	}
	op := h.engine.pending[0]
	if op.hold == nil || op.hold.After != domain.AdvanceHoldAfterRewritesDrained {
		t.Fatalf("expected rewrites_drained hold, got %+v", op.hold)
	}
	if op.hold.Reason != "sau khi AI sửa xong chương" {
		t.Fatalf("unexpected hold reason: %q", op.hold.Reason)
	}
	if !op.stopAfterRevision {
		t.Fatal("expected stopAfterRevision=true on controlOp")
	}
	if err := h.engine.applyControlOp(t.Context(), op); err != nil {
		t.Fatal(err)
	}
	meta, err := st.RunMeta.Load()
	if err != nil || meta.AdvanceHold == nil || meta.AdvanceHold.After != domain.AdvanceHoldAfterRewritesDrained {
		t.Fatalf("expected persisted rewrites_drained hold, got %+v, err=%v", meta, err)
	}
}

func TestStopAfterRevision_SetsHoldOnAutoReopen(t *testing.T) {
	h, st := newStopAfterRevisionFixture(t, domain.ChapterAdvanceAuto, nil, map[string]any{
		"answer": "", "reason": "reopen ch 1",
		"rules": nil, "hold": nil, "dispatch": nil,
		"reopen": map[string]any{"chapters": []int{1}, "reason": "fix typo"},
	})
	if err := st.Progress.MarkChapterComplete(1, 100, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := st.Progress.UpdatePhase(domain.PhaseComplete); err != nil {
		t.Fatal(err)
	}
	if err := h.doInterventionWithOptions("Sửa lỗi chương 1", false, SteerOptions{StopAfterRevision: true}); err != nil {
		t.Fatal(err)
	}
	if len(h.engine.pending) != 1 {
		t.Fatalf("expected 1 pendingOp, got %d", len(h.engine.pending))
	}
	op := h.engine.pending[0]
	if op.hold == nil || op.hold.After != domain.AdvanceHoldAfterRewritesDrained {
		t.Fatalf("expected rewrites_drained hold on reopen, got %+v", op.hold)
	}
	if op.hold.Reason != "sau khi AI sửa xong chương" {
		t.Fatalf("unexpected hold reason on reopen: %q", op.hold.Reason)
	}
	if err := h.engine.applyControlOp(t.Context(), op); err != nil {
		t.Fatal(err)
	}
	meta, err := st.RunMeta.Load()
	if err != nil || meta.AdvanceHold == nil || meta.AdvanceHold.After != domain.AdvanceHoldAfterRewritesDrained {
		t.Fatalf("expected persisted rewrites_drained hold, got %+v, err=%v", meta, err)
	}
}

func TestStopAfterRevision_NoHoldWhenFlagOff(t *testing.T) {
	h, st := newStopAfterRevisionFixture(t, domain.ChapterAdvanceAuto, nil, map[string]any{
		"answer": "", "reason": "dispatch edit",
		"rules": nil, "hold": nil, "reopen": nil,
		"dispatch": map[string]any{"agent": "editor", "task": "revise chapter 1"},
	})
	if err := h.doInterventionWithOptions("Sửa chương 1", false, SteerOptions{StopAfterRevision: false}); err != nil {
		t.Fatal(err)
	}
	if len(h.engine.pending) != 1 {
		t.Fatalf("expected 1 pendingOp, got %d", len(h.engine.pending))
	}
	if h.engine.pending[0].hold != nil {
		t.Fatalf("expected no hold when flag is off, got %+v", h.engine.pending[0].hold)
	}
	if meta, _ := st.RunMeta.Load(); meta.AdvanceHold != nil {
		t.Fatalf("expected RunMeta.AdvanceHold nil, got %+v", meta.AdvanceHold)
	}
}

func TestStopAfterRevision_NoHoldOnAnswerOnly(t *testing.T) {
	h, st := newStopAfterRevisionFixture(t, domain.ChapterAdvanceAuto, nil, map[string]any{
		"answer": "Cô ấy 34 tuổi.", "reason": "question only",
		"rules": nil, "hold": nil, "reopen": nil, "dispatch": nil,
	})
	if err := h.doInterventionWithOptions("Nhật Lệ bao nhiêu tuổi?", false, SteerOptions{StopAfterRevision: true}); err != nil {
		t.Fatal(err)
	}
	if len(h.engine.pending) != 0 {
		t.Fatalf("expected 0 pending for answer-only, got %d", len(h.engine.pending))
	}
	if meta, _ := st.RunMeta.Load(); meta.AdvanceHold != nil {
		t.Fatalf("expected RunMeta.AdvanceHold nil, got %+v", meta.AdvanceHold)
	}
}

func TestStopAfterRevision_DoesNotOverwriteExistingHold(t *testing.T) {
	existing := domain.AdvanceHold{After: domain.AdvanceHoldAtChapter, TargetChapter: 5, Reason: "existing"}
	h, st := newStopAfterRevisionFixture(t, domain.ChapterAdvanceAuto, &existing, map[string]any{
		"answer": "", "reason": "dispatch edit",
		"rules": nil, "hold": nil, "reopen": nil,
		"dispatch": map[string]any{"agent": "editor", "task": "revise chapter 1"},
	})
	if err := h.doInterventionWithOptions("Sửa chương 1", false, SteerOptions{StopAfterRevision: true}); err != nil {
		t.Fatal(err)
	}
	if len(h.engine.pending) != 1 || h.engine.pending[0].hold != nil {
		t.Fatalf("expected op.hold=nil when RunMeta already has a hold, got %+v", h.engine.pending)
	}
	meta, _ := st.RunMeta.Load()
	if meta.AdvanceHold == nil || meta.AdvanceHold.After != domain.AdvanceHoldAtChapter || meta.AdvanceHold.TargetChapter != 5 {
		t.Fatalf("existing hold should stay untouched, got %+v", meta.AdvanceHold)
	}

	// Also verify decision.Hold from Arbiter is not overwritten
	h2, _ := newStopAfterRevisionFixture(t, domain.ChapterAdvanceAuto, nil, map[string]any{
		"answer": "", "reason": "dispatch with explicit hold",
		"rules": nil, "reopen": nil,
		"hold":     map[string]any{"cancel": false, "after": domain.AdvanceHoldAtChapter, "target_chapter": 3, "reason": "arbiter hold"},
		"dispatch": map[string]any{"agent": "editor", "task": "revise chapter 1"},
	})
	if err := h2.doInterventionWithOptions("Sửa chương 1", false, SteerOptions{StopAfterRevision: true}); err != nil {
		t.Fatal(err)
	}
	if len(h2.engine.pending) != 1 || h2.engine.pending[0].hold == nil ||
		h2.engine.pending[0].hold.After != domain.AdvanceHoldAtChapter ||
		h2.engine.pending[0].hold.TargetChapter != 3 {
		t.Fatalf("expected arbiter hold preserved, got %+v", h2.engine.pending[0].hold)
	}
}

func TestStopAfterRevision_NoHoldInReviewMode(t *testing.T) {
	h, st := newStopAfterRevisionFixture(t, domain.ChapterAdvanceReview, nil, map[string]any{
		"answer": "", "reason": "dispatch edit",
		"rules": nil, "hold": nil, "reopen": nil,
		"dispatch": map[string]any{"agent": "editor", "task": "revise chapter 1"},
	})
	if err := h.doInterventionWithOptions("Sửa chương 1", false, SteerOptions{StopAfterRevision: true}); err != nil {
		t.Fatal(err)
	}
	if len(h.engine.pending) != 1 || h.engine.pending[0].hold != nil {
		t.Fatalf("expected no hold in review mode, got %+v", h.engine.pending)
	}
	if meta, _ := st.RunMeta.Load(); meta.AdvanceHold != nil {
		t.Fatalf("expected RunMeta.AdvanceHold nil, got %+v", meta.AdvanceHold)
	}
}

func TestStopAfterRevision_NoHoldDuringOutliningPhases(t *testing.T) {
	for _, phase := range []domain.Phase{domain.PhaseInit, domain.PhasePremise, domain.PhaseOutline} {
		t.Run(string(phase), func(t *testing.T) {
			h, st := newStopAfterRevisionFixtureAtPhase(t, phase, domain.ChapterAdvanceAuto, nil, map[string]any{
				"answer": "", "reason": "update outline",
				"rules": nil, "hold": nil, "reopen": nil,
				"dispatch": map[string]any{"agent": "architect_long", "task": "đổi bối cảnh sang Huế"},
			})
			if err := h.doInterventionWithOptions("đổi bối cảnh sang Huế", false, SteerOptions{StopAfterRevision: true}); err != nil {
				t.Fatal(err)
			}
			if len(h.engine.pending) != 1 || h.engine.pending[0].hold != nil {
				t.Fatalf("expected no hold in phase %s, got %+v", phase, h.engine.pending)
			}
			if meta, _ := st.RunMeta.Load(); meta.AdvanceHold != nil {
				t.Fatalf("expected RunMeta.AdvanceHold nil in phase %s, got %+v", phase, meta.AdvanceHold)
			}
		})
	}
}
