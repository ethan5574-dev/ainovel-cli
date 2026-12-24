package host

import (
	"fmt"
	"sort"
	"time"

	"github.com/voocel/agentcore"
	"github.com/voocel/agentcore/subagent"
	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/agents"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/notify"
	"github.com/voocel/ainovel-cli/internal/rules"
	"github.com/voocel/ainovel-cli/internal/userrules"
)

// WritingSettings contains no provider credentials. Review mode is book state, not global config.
type WritingSettings struct {
	Language           string                          `json:"language"`
	Style              string                          `json:"style"`
	ContextWindow      int                             `json:"contextWindow"`
	ReasoningEffort    string                          `json:"reasoningEffort"`
	Roles              map[string]bootstrap.RoleConfig `json:"roles"`
	Budget             bootstrap.BudgetConfig          `json:"budget"`
	Notify             bootstrap.NotifyConfig          `json:"notify"`
	DisableUpdateCheck bool                            `json:"disableUpdateCheck"`
	Styles             []string                        `json:"styles,omitempty"`
	BookLanguage       string                          `json:"bookLanguage,omitempty"`
	GlobalLanguage     string                          `json:"globalLanguage,omitempty"`
	StyleIsGlobal      bool                            `json:"styleIsGlobal,omitempty"`
}

func (h *Host) WritingSettings() WritingSettings {
	h.mu.Lock()
	defer h.mu.Unlock()
	cfg := bootstrap.CloneConfig(h.cfg)
	styles := []string{"default"}
	for name := range h.bundle.Styles {
		if name != "default" {
			styles = append(styles, name)
		}
	}
	sort.Strings(styles)
	if cfg.Roles == nil {
		cfg.Roles = make(map[string]bootstrap.RoleConfig)
	}
	bookLang := cfg.Language
	if h.store != nil {
		if meta, err := h.store.RunMeta.Load(); err == nil && meta != nil && meta.Language != "" {
			bookLang = meta.Language
		}
	}
	return WritingSettings{
		Language:           cfg.Language,
		Style:              cfg.Style,
		ContextWindow:      cfg.ContextWindow,
		ReasoningEffort:    cfg.ReasoningEffort,
		Roles:              cfg.Roles,
		Budget:             cfg.Budget,
		Notify:             cfg.Notify,
		DisableUpdateCheck: cfg.DisableUpdateCheck,
		Styles:             styles,
		BookLanguage:       bookLang,
		GlobalLanguage:     h.globalLanguage,
		StyleIsGlobal:      true,
	}
}

// ConfigureWriting only replaces workers while no model call or background job is active.
func (h *Host) ConfigureWriting(settings WritingSettings) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closing || h.lifecycle == lifecycleRunning || h.engine.isRunning() || h.exclusive != "" || h.cocreating {
		return fmt.Errorf("pause writing and wait for active work to finish before changing writing settings: %w", ErrEngineRunning)
	}
	candidate := bootstrap.CloneConfig(h.cfg)
	candidate.Language, candidate.Style = settings.Language, settings.Style
	candidate.ContextWindow, candidate.ReasoningEffort = settings.ContextWindow, settings.ReasoningEffort
	candidate.Roles, candidate.Budget, candidate.Notify = settings.Roles, settings.Budget, settings.Notify
	candidate.DisableUpdateCheck = settings.DisableUpdateCheck
	candidate.FillDefaults()
	if candidate.ContextWindow < 0 {
		return fmt.Errorf("context window must be nonnegative")
	}
	if candidate.Style != "default" {
		if _, ok := h.bundle.Styles[candidate.Style]; !ok {
			return fmt.Errorf("unknown style %q", candidate.Style)
		}
	}
	if _, err := agents.ParseThinkingLevel(candidate.ReasoningEffort); err != nil {
		return err
	}
	for _, role := range candidate.Roles {
		if _, err := agents.ParseThinkingLevel(role.ReasoningEffort); err != nil {
			return err
		}
	}
	if err := candidate.ValidateBase(); err != nil {
		return err
	}
	models, err := bootstrap.NewModelSet(candidate)
	if err != nil {
		return err
	}
	if err := bootstrap.SaveConfig(h.configPath, candidate); err != nil {
		return err
	}
	if candidate.Language != "" {
		_ = h.store.RunMeta.SetLanguage(candidate.Language)
	}
	bundle := assets.Load(candidate.Style, assets.DefaultLoadOptions(candidate.OutputDir))
	workers, restore, thinking := agents.BuildWorkers(candidate, h.store, h.styleStats, models, bundle, h.usage.Record,
		func(agent, reason string, count int32) {
			h.emitEvent(Event{Time: time.Now(), Category: "SYSTEM", Agent: agent, Level: "warn", Summary: fmt.Sprintf("StopGuard: %s (%s, attempt %d)", agent, reason, count)})
		})
	workers.SetEventObserver(func(meta subagent.RunMeta, ev agentcore.Event) { h.observer.handleWorkerEvent(meta.Agent, ev) })
	h.cfg, h.bundle, h.models = candidate, bundle, models
	h.globalLanguage = candidate.Language
	h.userRules = userrules.NewService(h.store, models.Default, rules.DefaultOptions())
	h.usage.modelSet = models
	h.writerRestore, h.thinkingApplier = restore, thinking
	h.engine.workers, h.engine.style = workers, candidate.Style
	h.engine.arbiterModel = newUsageTrackedModel(models.Default, "arbiter", h.usage.Record)
	h.notifier = nil
	if candidate.Notify.IsEnabled() {
		h.notifier = notify.New(candidate.Notify.Command, candidate.Notify.Events)
	}
	h.budget = NewBudgetSentinel(candidate.Budget,
		func() float64 { cost, _, _, _, _ := h.usage.Totals(); return cost },
		func(reason string) { h.abortWithEvent(reason, "error") },
		func(level, summary string) {
			h.emitEvent(Event{Time: time.Now(), Category: "SYSTEM", Summary: summary, Level: level})
		})
	h.engine.budget = h.budget
	h.usage.SetOnCost(h.budget.OnCost)
	return nil
}

func (h *Host) languageInstruction() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return bootstrap.LanguageInstruction(h.cfg.Language)
}
