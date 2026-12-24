package tools

import (
	"fmt"

	"github.com/voocel/ainovel-cli/internal/errs"
	"github.com/voocel/ainovel-cli/internal/flow"
	"github.com/voocel/ainovel-cli/internal/store"
)

// requireAggregateTarget binds Editor aggregate writes to the one artifact currently missing according to Router.
// The target derives entirely from saved facts, not task wording or model-supplied chapter/volume/arc numbers.
// Individual tools identify identical-content idempotent finishing before calling this function.
func requireAggregateTarget(st *store.Store, kind flow.AggregateKind, volume, arc, endChapter int) error {
	state, err := flow.LoadState(st)
	if err != nil {
		return fmt.Errorf("load aggregate state: %w: %w", errs.ErrStoreRead, err)
	}
	if state.ReviewRecheck != nil {
		return fmt.Errorf("must complete the current prose rework recheck first: %w", errs.ErrToolPrecondition)
	}
	due := state.AggregateRefresh
	if due == nil {
		return fmt.Errorf("no pending %s artifact: %w", kind, errs.ErrToolPrecondition)
	}
	targetMismatch := due.Kind != kind
	switch kind {
	case flow.AggregateArcReview, flow.AggregateArcSummary:
		targetMismatch = targetMismatch || due.Volume != volume || due.Arc != arc
	case flow.AggregateVolumeSummary:
		targetMismatch = targetMismatch || due.Volume != volume
	case flow.AggregateGlobalReview:
		// Global reviews have no volume/arc coordinates; kind and end chapter identify them.
	}
	endMismatch := endChapter > 0 && due.EndChapter != endChapter
	if targetMismatch || endMismatch {
		return fmt.Errorf(
			"aggregate write target mismatch: expected kind=%s volume=%d arc=%d end_chapter=%d, received kind=%s volume=%d arc=%d end_chapter=%d: %w",
			due.Kind, due.Volume, due.Arc, due.EndChapter,
			kind, volume, arc, endChapter, errs.ErrToolConflict,
		)
	}
	return nil
}
