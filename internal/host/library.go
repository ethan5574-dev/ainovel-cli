package host

import (
	"fmt"

	"github.com/voocel/ainovel-cli/internal/host/imp"
	"github.com/voocel/ainovel-cli/internal/store"
)

// SwitchBlocker reports why this book cannot be closed right now to open another one.
// Writing can be paused by the caller (ErrEngineRunning); co-creation and exclusive jobs
// (import, style analysis, revision sync) must finish or be cancelled by the user first.
func (h *Host) SwitchBlocker() error {
	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case h.cocreating:
		return fmt.Errorf("co-creation in progress: %w", ErrCoCreateInProgress)
	case h.exclusive != "":
		return fmt.Errorf("%s in progress: %w", h.exclusive, ErrExclusiveJobInProgress)
	case h.lifecycle == lifecycleRunning:
		return fmt.Errorf("the AI is writing: %w", ErrEngineRunning)
	}
	return nil
}

// CheckBookFree returns ErrBookInUse when another process (or this one) holds the novel directory.
func CheckBookFree(dir string) error {
	lease, err := acquireBookLease(dir)
	if err != nil {
		return err
	}
	return lease.Close()
}

// BookIsBlank reports whether a novel directory holds nothing the user would miss:
// no planning phase, no chapters and no unfinished import.
func BookIsBlank(dir string) bool {
	st := store.NewStore(dir)
	if progress, err := st.Progress.Load(); err != nil || (progress != nil && progress.Phase != "") {
		return false
	}
	return !bookHasExistingChapters(st, dir) && !imp.OpenWorkspace(dir).Active()
}
