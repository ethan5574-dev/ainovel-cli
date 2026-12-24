package web

import (
	"errors"
	"net/http"

	"github.com/voocel/ainovel-cli/internal/host"
)

func classifyErrorCode(err error) string {
	switch {
	case errors.Is(err, host.ErrBudgetExceeded):
		return "budget_exceeded"
	case errors.Is(err, host.ErrUnsyncedChapters):
		return "unsynced_chapters"
	case errors.Is(err, host.ErrRevisionCheckFailed):
		return "revision_check_failed"
	case errors.Is(err, host.ErrEngineRunning):
		return "engine_running"
	case errors.Is(err, host.ErrAdvanceHoldActive):
		return "advance_hold_active"
	case errors.Is(err, host.ErrNotReviewMode):
		return "not_review_mode"
	case errors.Is(err, host.ErrBookAlreadyExists):
		return "book_already_exists"
	case errors.Is(err, host.ErrCoCreateInProgress):
		return "cocreate_in_progress"
	case errors.Is(err, host.ErrExclusiveJobInProgress):
		return "exclusive_job_in_progress"
	case errors.Is(err, host.ErrImportPending):
		return "import_pending"
	case errors.Is(err, host.ErrProviderNotConfigured):
		return "provider_not_configured"
	case errors.Is(err, host.ErrNotInWritingPhase):
		return "not_in_writing_phase"
	case errors.Is(err, host.ErrBookInUse):
		return "book_in_use"
	case errors.Is(err, host.ErrHostClosing):
		return "host_closing"
	default:
		return ""
	}
}

func writeErrorCode(w http.ResponseWriter, status int, code string, err error) {
	payload := map[string]any{"ok": false, "error": err.Error()}
	if code != "" {
		payload["code"] = code
	}
	writeJSON(w, status, payload)
}

func writeError(w http.ResponseWriter, status int, err error) {
	var settingsErr *host.SettingsValidationError
	if errors.As(err, &settingsErr) {
		code := settingsErr.Code
		if code == "" {
			code = classifyErrorCode(err)
		}
		payload := map[string]any{"ok": false, "error": settingsErr.Message}
		if code != "" {
			payload["code"] = code
		}
		if settingsErr.Section != "" {
			payload["section"] = settingsErr.Section
		}
		if settingsErr.Field != "" {
			payload["field"] = settingsErr.Field
		}
		writeJSON(w, status, payload)
		return
	}
	writeErrorCode(w, status, classifyErrorCode(err), err)
}
