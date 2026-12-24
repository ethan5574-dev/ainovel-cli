package host

import (
	"fmt"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/voocel/agentcore"
	"github.com/voocel/agentcore/subagent"
	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/agents"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/notify"
	"github.com/voocel/ainovel-cli/internal/rules"
	"github.com/voocel/ainovel-cli/internal/userrules"
)

// SettingsValidationError describes a field-scoped settings validation failure so the web UI
// can open the right section and highlight the offending input without writing any file.
type SettingsValidationError struct {
	Code    string
	Section string
	Field   string
	Message string
	Err     error
}

func (e *SettingsValidationError) Error() string {
	return e.Message
}

func (e *SettingsValidationError) Unwrap() error {
	return e.Err
}

// ModelSelection identifies a provider/model pair.
type ModelSelection struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
}

// ModelReassignment migrates references from a deleted model to a replacement model atomically.
type ModelReassignment struct {
	FromProvider string `json:"fromProvider"`
	FromModel    string `json:"fromModel"`
	ToProvider   string `json:"toProvider"`
	ToModel      string `json:"toModel"`
}

// ApplySettingsRequest is a sparse atomic patch across the Settings Studio modal.
// Omitted (nil) fields are left untouched so saving one section never overwrites another.
type ApplySettingsRequest struct {
	AdvanceMode        *string                          `json:"advanceMode,omitempty"`
	BookLanguage       *string                          `json:"bookLanguage,omitempty"`
	Style              *string                          `json:"style,omitempty"`
	ReasoningEffort    *string                          `json:"reasoningEffort,omitempty"`
	ContextWindow      *int                             `json:"contextWindow,omitempty"`
	DefaultSelection   *ModelSelection                  `json:"defaultSelection,omitempty"`
	Roles              *map[string]bootstrap.RoleConfig `json:"roles,omitempty"`
	Budget             *bootstrap.BudgetConfig          `json:"budget,omitempty"`
	Notify             *bootstrap.NotifyConfig          `json:"notify,omitempty"`
	DisableUpdateCheck *bool                            `json:"disableUpdateCheck,omitempty"`
	Providers          []ModelConfigurationDraft        `json:"providers,omitempty"`
	Reassignments      []ModelReassignment              `json:"reassignments,omitempty"`
}

// ApplySettingsResult returns the refreshed state after an atomic apply.
type ApplySettingsResult struct {
	Settings       WritingSettings            `json:"settings"`
	Config         ModelConfigurationSnapshot `json:"config"`
	AdvanceMode    string                     `json:"advanceMode"`
	BookLanguage   string                     `json:"bookLanguage"`
	GlobalLanguage string                     `json:"globalLanguage"`
}

// ApplySettings validates every supplied change before touching disk or runtime state.
// While the engine is running, only AdvanceMode may be changed.
// BookLanguage is persisted strictly in the book's meta/run.json and never written to config.json.
func (h *Host) ApplySettings(req ApplySettingsRequest) (ApplySettingsResult, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	needsConfigWrite := req.Style != nil ||
		req.ReasoningEffort != nil ||
		req.ContextWindow != nil ||
		req.DefaultSelection != nil ||
		req.Roles != nil ||
		req.Budget != nil ||
		req.Notify != nil ||
		req.DisableUpdateCheck != nil ||
		len(req.Providers) > 0 ||
		len(req.Reassignments) > 0

	needsPause := needsConfigWrite || req.BookLanguage != nil
	if needsPause && (h.closing || h.lifecycle == lifecycleRunning || (h.engine != nil && h.engine.isRunning()) || h.exclusive != "" || h.cocreating) {
		return ApplySettingsResult{}, fmt.Errorf("pause writing and wait for active work to finish before changing settings: %w", ErrEngineRunning)
	}

	var advanceMode domain.ChapterAdvanceMode
	if req.AdvanceMode != nil {
		switch strings.ToLower(strings.TrimSpace(*req.AdvanceMode)) {
		case "auto":
			advanceMode = domain.ChapterAdvanceAuto
		case "review":
			advanceMode = domain.ChapterAdvanceReview
		default:
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_mode",
				Section: "story",
				Field:   "advanceMode",
				Message: "mode must be auto or review",
			}
		}
	}

	var bookLang string
	if req.BookLanguage != nil {
		bookLang = strings.TrimSpace(*req.BookLanguage)
		if bookLang == "auto" {
			bookLang = ""
		}
		if err := bootstrap.ValidateLanguage(bookLang); err != nil {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_language",
				Section: "story",
				Field:   "bookLanguage",
				Message: err.Error(),
			}
		}
	}

	candidate := bootstrap.CloneConfig(h.cfg)
	// Always keep global config.json's language isolated from per-book RunMeta.Language.
	configLanguage := h.globalLanguage
	candidate.Language = configLanguage

	type deletedModelCheck struct {
		provider string
		oldName  string
	}
	var deletedModels []deletedModelCheck
	removedOrRenamed := make(map[string]bool)

	if len(req.Providers) > 0 {
		for _, rawDraft := range req.Providers {
			draft := rawDraft
			draft.Provider = strings.TrimSpace(draft.Provider)
			draft.Type = strings.ToLower(strings.TrimSpace(draft.Type))
			draft.API = strings.ToLower(strings.TrimSpace(draft.API))
			draft.BaseURL = strings.TrimSpace(draft.BaseURL)
			draft.APIKey = strings.TrimSpace(draft.APIKey)

			if draft.Provider == "" {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "provider_required",
					Section: "providers",
					Field:   "provider",
					Message: "provider cannot be empty",
					Err:     ErrProviderNotConfigured,
				}
			}
			if len(draft.Models) == 0 {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "models_required",
					Section: "providers",
					Field:   "provider:" + draft.Provider + ":models",
					Message: fmt.Sprintf("provider %q must configure at least one model", draft.Provider),
					Err:     ErrProviderNotConfigured,
				}
			}
			if candidate.Providers == nil {
				candidate.Providers = make(map[string]bootstrap.ProviderConfig)
			}
			pc := candidate.Providers[draft.Provider]
			oldModels := modelConfigurations(candidate, draft.Provider, pc)
			pc.Type = draft.Type
			pc.API = draft.API
			pc.BaseURL = draft.BaseURL

			configuredModels := make([]bootstrap.ModelConfig, 0, len(draft.Models))
			seen := make(map[string]bool, len(draft.Models))
			for idx, model := range draft.Models {
				model.Name = strings.TrimSpace(model.Name)
				if model.Name == "" {
					return ApplySettingsResult{}, &SettingsValidationError{
						Code:    "model_name_required",
						Section: "providers",
						Field:   fmt.Sprintf("provider:%s:modelIndex:%d", draft.Provider, idx),
						Message: "model name cannot be empty",
						Err:     ErrProviderNotConfigured,
					}
				}
				if model.ContextWindow < 0 {
					return ApplySettingsResult{}, &SettingsValidationError{
						Code:    "invalid_context_window",
						Section: "providers",
						Field:   "provider:" + draft.Provider + ":model:" + model.Name,
						Message: fmt.Sprintf("model %q context window cannot be negative", model.Name),
					}
				}
				if seen[model.Name] {
					return ApplySettingsResult{}, &SettingsValidationError{
						Code:    "duplicate_model",
						Section: "providers",
						Field:   "provider:" + draft.Provider + ":model:" + model.Name,
						Message: fmt.Sprintf("duplicate model %q", model.Name),
					}
				}
				seen[model.Name] = true
				configuredModels = append(configuredModels, model)
			}
			pc.Models = configuredModels

			switch draft.APIKeyAction {
			case "", APIKeyKeep:
			case APIKeyReplace:
				pc.APIKey = draft.APIKey
			case APIKeyClear:
				pc.APIKey = ""
			default:
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "invalid_api_key_action",
					Section: "providers",
					Field:   "provider:" + draft.Provider + ":apiKey",
					Message: fmt.Sprintf("unknown API key action %q", draft.APIKeyAction),
				}
			}
			if pc.RequiresAPIKey(draft.Provider) && pc.APIKey == "" {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "api_key_required",
					Section: "providers",
					Field:   "provider:" + draft.Provider + ":apiKey",
					Message: fmt.Sprintf("provider %q requires an API key", draft.Provider),
					Err:     ErrProviderNotConfigured,
				}
			}

			renames, err := validateModelRenames(draft.Renames, oldModels, pc.Models)
			if err != nil {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "invalid_rename",
					Section: "providers",
					Field:   "provider:" + draft.Provider + ":models",
					Message: err.Error(),
				}
			}

			candidate.Providers[draft.Provider] = pc
			renameModelReferences(&candidate, draft.Provider, renames)

			for _, old := range oldModels {
				if seen[old.Name] {
					continue
				}
				removedOrRenamed[modelReferenceKey(draft.Provider, old.Name)] = true
				if _, renamed := renames[old.Name]; renamed {
					continue
				}
				deletedModels = append(deletedModels, deletedModelCheck{provider: draft.Provider, oldName: old.Name})
			}
		}
	}

	if req.DefaultSelection != nil {
		prov := strings.TrimSpace(req.DefaultSelection.Provider)
		mod := strings.TrimSpace(req.DefaultSelection.Model)
		if prov == "" {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "provider_required",
				Section: "models",
				Field:   "activeProvider",
				Message: "provider is required",
				Err:     ErrProviderNotConfigured,
			}
		}
		if mod == "" {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "model_required",
				Section: "models",
				Field:   "activeModel",
				Message: "select a model for the active provider",
				Err:     ErrProviderNotConfigured,
			}
		}
		targetPC, ok := candidate.Providers[prov]
		if !ok {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "provider_not_found",
				Section: "models",
				Field:   "activeProvider",
				Message: fmt.Sprintf("provider %q is not configured", prov),
				Err:     ErrProviderNotConfigured,
			}
		}
		if _, ok := targetPC.ModelConfig(mod); !ok {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "model_not_found",
				Section: "models",
				Field:   "activeModel",
				Message: fmt.Sprintf("model %q is not listed in provider %q", mod, prov),
			}
		}
		candidate.Provider = prov
		candidate.ModelName = mod
	}

	if req.Roles != nil {
		rolesCopy := make(map[string]bootstrap.RoleConfig, len(*req.Roles))
		for role, rc := range *req.Roles {
			rc.Provider = strings.TrimSpace(rc.Provider)
			rc.Model = strings.TrimSpace(rc.Model)
			if rc.Provider == "" || rc.Model == "" {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "role_model_required",
					Section: "models",
					Field:   "role:" + role,
					Message: fmt.Sprintf("role %q requires both provider and model", role),
				}
			}
			prevRole, hadPrevRole := h.cfg.Roles[role]
			sameAsLegacyRole := hadPrevRole && prevRole.Provider == rc.Provider && prevRole.Model == rc.Model &&
				!removedOrRenamed[modelReferenceKey(rc.Provider, rc.Model)]
			if targetPC, ok := candidate.Providers[rc.Provider]; !ok {
				if !sameAsLegacyRole {
					return ApplySettingsResult{}, &SettingsValidationError{
						Code:    "provider_not_found",
						Section: "models",
						Field:   "role:" + role,
						Message: fmt.Sprintf("provider %q for role %q is not configured", rc.Provider, role),
					}
				}
			} else if _, ok := targetPC.ModelConfig(rc.Model); !ok && !sameAsLegacyRole {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "model_not_found",
					Section: "models",
					Field:   "role:" + role,
					Message: fmt.Sprintf("model %q for role %q is not listed in provider %q", rc.Model, role, rc.Provider),
				}
			}
			if _, err := agents.ParseThinkingLevel(rc.ReasoningEffort); err != nil {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "invalid_reasoning_effort",
					Section: "models",
					Field:   "role:" + role,
					Message: err.Error(),
				}
			}
			for i, fb := range rc.Fallbacks {
				fb.Provider = strings.TrimSpace(fb.Provider)
				fb.Model = strings.TrimSpace(fb.Model)
				if fb.Provider == "" || fb.Model == "" {
					return ApplySettingsResult{}, &SettingsValidationError{
						Code:    "fallback_model_required",
						Section: "models",
						Field:   fmt.Sprintf("role:%s:fallback:%d", role, i),
						Message: fmt.Sprintf("fallback %d for role %q requires both provider and model", i+1, role),
					}
				}
				sameAsLegacyFB := hadPrevRole && i < len(prevRole.Fallbacks) &&
					prevRole.Fallbacks[i].Provider == fb.Provider && prevRole.Fallbacks[i].Model == fb.Model &&
					!removedOrRenamed[modelReferenceKey(fb.Provider, fb.Model)]
				if fbPC, ok := candidate.Providers[fb.Provider]; !ok {
					if !sameAsLegacyFB {
						return ApplySettingsResult{}, &SettingsValidationError{
							Code:    "provider_not_found",
							Section: "models",
							Field:   fmt.Sprintf("role:%s:fallback:%d", role, i),
							Message: fmt.Sprintf("fallback provider %q for role %q is not configured", fb.Provider, role),
						}
					}
				} else if _, ok := fbPC.ModelConfig(fb.Model); !ok && !sameAsLegacyFB {
					return ApplySettingsResult{}, &SettingsValidationError{
						Code:    "model_not_found",
						Section: "models",
						Field:   fmt.Sprintf("role:%s:fallback:%d", role, i),
						Message: fmt.Sprintf("fallback model %q for role %q is not listed in provider %q", fb.Model, role, fb.Provider),
					}
				}
				rc.Fallbacks[i] = fb
			}
			rolesCopy[role] = rc
		}
		candidate.Roles = rolesCopy
	}

	for _, ra := range req.Reassignments {
		fromProv := strings.TrimSpace(ra.FromProvider)
		fromMod := strings.TrimSpace(ra.FromModel)
		toProv := strings.TrimSpace(ra.ToProvider)
		toMod := strings.TrimSpace(ra.ToModel)
		if fromProv == "" || fromMod == "" || toProv == "" || toMod == "" {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_reassignment",
				Section: "providers",
				Field:   "provider:" + fromProv + ":model:" + fromMod,
				Message: "model replacement requires source and target provider/model",
			}
		}
		targetPC, ok := candidate.Providers[toProv]
		if !ok {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "provider_not_found",
				Section: "providers",
				Field:   "provider:" + fromProv + ":model:" + fromMod,
				Message: fmt.Sprintf("replacement provider %q does not exist", toProv),
			}
		}
		if _, ok := targetPC.ModelConfig(toMod); !ok {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "model_not_found",
				Section: "providers",
				Field:   "provider:" + fromProv + ":model:" + fromMod,
				Message: fmt.Sprintf("replacement model %q is not listed in provider %q", toMod, toProv),
			}
		}
		reassignModelReferences(&candidate, fromProv, fromMod, toProv, toMod)
	}

	for _, dm := range deletedModels {
		if refs := modelReferencesInConfig(candidate, dm.provider, dm.oldName); len(refs) > 0 {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "model_in_use",
				Section: "providers",
				Field:   "provider:" + dm.provider + ":model:" + dm.oldName,
				Message: fmt.Sprintf("model %q is still referenced by %s", dm.oldName, strings.Join(refs, ", ")),
			}
		}
	}

	if req.Style != nil {
		style := strings.TrimSpace(*req.Style)
		if style == "" {
			style = "default"
		}
		if style != "default" {
			if _, ok := h.bundle.Styles[style]; !ok {
				return ApplySettingsResult{}, &SettingsValidationError{
					Code:    "unknown_style",
					Section: "story",
					Field:   "style",
					Message: fmt.Sprintf("unknown style %q", style),
				}
			}
		}
		candidate.Style = style
	}

	if req.ReasoningEffort != nil {
		effort := strings.TrimSpace(*req.ReasoningEffort)
		if _, err := agents.ParseThinkingLevel(effort); err != nil {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_reasoning_effort",
				Section: "models",
				Field:   "reasoningEffort",
				Message: err.Error(),
			}
		}
		candidate.ReasoningEffort = effort
	}

	if req.ContextWindow != nil {
		if *req.ContextWindow < 0 {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_context_window",
				Section: "providers",
				Field:   "contextWindow",
				Message: "context window must be nonnegative",
			}
		}
		candidate.ContextWindow = *req.ContextWindow
	}

	if req.Budget != nil {
		if req.Budget.BookUSD < 0 {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_budget",
				Section: "budget",
				Field:   "budget.book_usd",
				Message: "budget limit cannot be negative",
			}
		}
		if req.Budget.BookUSD > 0 && req.Budget.WarnRatio != 0 && (req.Budget.WarnRatio < 0.01 || req.Budget.WarnRatio > 0.99) {
			return ApplySettingsResult{}, &SettingsValidationError{
				Code:    "invalid_warn_ratio",
				Section: "budget",
				Field:   "budget.warn_ratio",
				Message: "warning threshold must be between 1% and 99%",
			}
		}
		candidate.Budget = *req.Budget
	}

	if req.Notify != nil {
		n := *req.Notify
		n.Events = append([]string(nil), req.Notify.Events...)
		candidate.Notify = n
	}

	if req.DisableUpdateCheck != nil {
		candidate.DisableUpdateCheck = *req.DisableUpdateCheck
	}

	if needsConfigWrite {
		candidate.FillDefaults()
		// Keep config.json's language untouched even after FillDefaults.
		candidate.Language = configLanguage
		if err := candidate.ValidateBase(); err != nil {
			return ApplySettingsResult{}, err
		}
		if h.configPath == "" {
			return ApplySettingsResult{}, fmt.Errorf("cannot locate config file path")
		}
	}

	// Build runtime model set before writing anything to disk.
	var preparedModels *bootstrap.ModelSet
	if needsConfigWrite {
		var err error
		preparedModels, err = bootstrap.NewModelSet(candidate)
		if err != nil {
			return ApplySettingsResult{}, fmt.Errorf("failed to create model client: %w", err)
		}
	}

	// Snapshot original config bytes so we can roll back if a subsequent write fails.
	var origConfigBytes []byte
	var hadOrigConfig bool
	if needsConfigWrite {
		if data, err := os.ReadFile(h.configPath); err == nil {
			origConfigBytes = data
			hadOrigConfig = true
		}
		if err := bootstrap.SaveConfig(h.configPath, candidate); err != nil {
			return ApplySettingsResult{}, fmt.Errorf("failed to save config: %w", err)
		}
	}

	if req.BookLanguage != nil && h.store != nil {
		if err := h.store.RunMeta.SetLanguage(bookLang); err != nil {
			if needsConfigWrite && hadOrigConfig {
				_ = os.WriteFile(h.configPath, origConfigBytes, 0o600)
			}
			return ApplySettingsResult{}, fmt.Errorf("failed to save book language: %w", err)
		}
	}

	if req.AdvanceMode != nil && h.store != nil {
		if err := h.store.RunMeta.SetAdvanceMode(advanceMode); err != nil {
			if needsConfigWrite && hadOrigConfig {
				_ = os.WriteFile(h.configPath, origConfigBytes, 0o600)
			}
			return ApplySettingsResult{}, err
		}
	}

	// Commit to runtime memory only after all disk writes succeeded.
	if req.BookLanguage != nil {
		candidate.Language = bookLang
	} else {
		candidate.Language = h.cfg.Language
	}

	if needsConfigWrite {
		bundle := assets.Load(candidate.Style, assets.DefaultLoadOptions(candidate.OutputDir))
		workers, restore, thinking := agents.BuildWorkers(candidate, h.store, h.styleStats, preparedModels, bundle, h.usage.Record,
			func(agent, reason string, count int32) {
				h.emitEvent(Event{Time: time.Now(), Category: "SYSTEM", Agent: agent, Level: "warn", Summary: fmt.Sprintf("StopGuard: %s (%s, attempt %d)", agent, reason, count)})
			})
		workers.SetEventObserver(func(meta subagent.RunMeta, ev agentcore.Event) { h.observer.handleWorkerEvent(meta.Agent, ev) })
		h.cfg, h.bundle, h.models = candidate, bundle, preparedModels
		h.userRules = userrules.NewService(h.store, preparedModels.Default, rules.DefaultOptions())
		if h.usage != nil {
			h.usage.modelSet = preparedModels
		}
		h.writerRestore, h.thinkingApplier = restore, thinking
		if h.engine != nil {
			h.engine.workers, h.engine.style = workers, candidate.Style
			h.engine.arbiterModel = newUsageTrackedModel(preparedModels.Default, "arbiter", h.usage.Record)
		}
		h.notifier = nil
		if candidate.Notify.IsEnabled() {
			h.notifier = notify.New(candidate.Notify.Command, candidate.Notify.Events)
		}
		h.budget = NewBudgetSentinel(candidate.Budget,
			func() float64 {
				if h.usage == nil {
					return 0
				}
				cost, _, _, _, _ := h.usage.Totals()
				return cost
			},
			func(reason string) { h.abortWithEvent(reason, "error") },
			func(level, summary string) {
				h.emitEvent(Event{Time: time.Now(), Category: "SYSTEM", Summary: summary, Level: level})
			})
		if h.engine != nil {
			h.engine.budget = h.budget
		}
		if h.usage != nil {
			h.usage.SetOnCost(h.budget.OnCost)
		}
		h.applyThinkingLocked("default")
	} else if req.BookLanguage != nil {
		h.cfg.Language = bookLang
	}

	h.globalLanguage = configLanguage

	// Build refreshed result without re-locking.
	styles := []string{"default"}
	for name := range h.bundle.Styles {
		if name != "default" {
			styles = append(styles, name)
		}
	}
	sort.Strings(styles)
	if h.cfg.Roles == nil {
		h.cfg.Roles = make(map[string]bootstrap.RoleConfig)
	}
	effectiveAdvMode := string(domain.ChapterAdvanceAuto)
	effectiveBookLang := h.cfg.Language
	if h.store != nil {
		if meta, err := h.store.RunMeta.Load(); err == nil && meta != nil {
			if meta.AdvanceMode != "" {
				effectiveAdvMode = string(meta.AdvanceMode)
			}
			if meta.Language != "" {
				effectiveBookLang = meta.Language
			}
		}
	}

	snap := h.modelConfigurationUnlocked()
	ws := WritingSettings{
		Language:           h.cfg.Language,
		Style:              h.cfg.Style,
		ContextWindow:      h.cfg.ContextWindow,
		ReasoningEffort:    h.cfg.ReasoningEffort,
		Roles:              bootstrap.CloneConfig(h.cfg).Roles,
		Budget:             h.cfg.Budget,
		Notify:             h.cfg.Notify,
		DisableUpdateCheck: h.cfg.DisableUpdateCheck,
		Styles:             styles,
		BookLanguage:       effectiveBookLang,
		GlobalLanguage:     h.globalLanguage,
		StyleIsGlobal:      true,
	}
	return ApplySettingsResult{
		Settings:       ws,
		Config:         snap,
		AdvanceMode:    effectiveAdvMode,
		BookLanguage:   effectiveBookLang,
		GlobalLanguage: h.globalLanguage,
	}, nil
}

func reassignModelReferences(cfg *bootstrap.Config, fromProvider, fromModel, toProvider, toModel string) {
	if cfg.Provider == fromProvider && cfg.ModelName == fromModel {
		cfg.Provider = toProvider
		cfg.ModelName = toModel
	}
	for role, rc := range cfg.Roles {
		changed := false
		if rc.Provider == fromProvider && rc.Model == fromModel {
			rc.Provider = toProvider
			rc.Model = toModel
			changed = true
		}
		for i := range rc.Fallbacks {
			fb := &rc.Fallbacks[i]
			if fb.Provider == fromProvider && fb.Model == fromModel {
				fb.Provider = toProvider
				fb.Model = toModel
				changed = true
			}
		}
		if changed {
			cfg.Roles[role] = rc
		}
	}
}
