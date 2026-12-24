package host

import "errors"

// Sentinel errors exposed for structured API error codes (e.g. internal/web).
var (
	ErrBudgetExceeded         = errors.New("budget exceeded")
	ErrUnsyncedChapters       = errors.New("unsynced external chapter edits")
	ErrRevisionCheckFailed    = errors.New("failed to check external chapter revisions")
	ErrEngineRunning          = errors.New("writing engine is running")
	ErrAdvanceHoldActive      = errors.New("one-time pause hold is active")
	ErrNotReviewMode          = errors.New("chapter review mode is not enabled")
	ErrBookAlreadyExists      = errors.New("book already has progress in output directory")
	ErrCoCreateInProgress     = errors.New("co-creation is in progress")
	ErrExclusiveJobInProgress = errors.New("exclusive background job is in progress")
	ErrImportPending          = errors.New("external novel import is pending")
	ErrProviderNotConfigured  = errors.New("provider or model is not configured")
	ErrNotInWritingPhase      = errors.New("not in writing phase")
	ErrHostClosing            = errors.New("host is closing")
)
