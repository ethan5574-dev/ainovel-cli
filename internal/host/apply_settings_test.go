package host

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
)

// seedFreshModelsCache prevents StartPricingRefresh from hitting the network and
// writing models-cache.json into t.TempDir() during cleanup.
func seedFreshModelsCache(t *testing.T, root string) {
	t.Helper()
	cache := map[string]any{
		"fetched_at": time.Now().Format(time.RFC3339),
		"models":     []any{},
	}
	data, err := json.Marshal(cache)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "models-cache.json"), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func newApplySettingsTestHost(t *testing.T, globalLang string) (*Host, string) {
	t.Helper()
	root := t.TempDir()
	seedFreshModelsCache(t, root)
	t.Setenv("AINOVEL_HOME", root)
	cfg := bootstrap.Config{
		Provider:  "deepseek",
		ModelName: "deepseek-v4-flash",
		Language:  globalLang,
		Style:     "default",
		OutputDir: filepath.Join(root, "novel"),
		Providers: map[string]bootstrap.ProviderConfig{
			"deepseek": {
				Type:    "openai",
				APIKey:  "sk-fake-secret-key-123456",
				BaseURL: "https://example.invalid/v1",
				Models: []bootstrap.ModelConfig{
					{Name: "deepseek-v4-flash", ContextWindow: 128000},
					{Name: "model-b", ContextWindow: 64000},
				},
			},
			"backup": {
				Type:    "openai",
				APIKey:  "sk-backup-key-123456",
				BaseURL: "https://backup.invalid/v1",
				Models:  []bootstrap.ModelConfig{{Name: "backup-1"}},
			},
		},
		Roles: map[string]bootstrap.RoleConfig{
			"writer": {
				Provider: "deepseek",
				Model:    "deepseek-v4-flash",
			},
			"editor": {
				Provider:  "deepseek",
				Model:     "model-b",
				Fallbacks: []bootstrap.ModelRef{{Provider: "deepseek", Model: "deepseek-v4-flash"}},
			},
		},
	}
	cfgPath := filepath.Join(root, "config.json")
	if err := bootstrap.SaveConfig(cfgPath, cfg); err != nil {
		t.Fatal(err)
	}
	h, err := New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	h.configPath = cfgPath
	t.Cleanup(h.Close)
	return h, cfgPath
}

func TestApplySettingsRenameMigratesAllReferencesAndPreservesKey(t *testing.T) {
	h, cfgPath := newApplySettingsTestHost(t, "vi")

	_, err := h.ApplySettings(ApplySettingsRequest{
		Providers: []ModelConfigurationDraft{
			{
				Provider: "deepseek",
				Type:     "openai",
				BaseURL:  "https://example.invalid/v1",
				Models: []bootstrap.ModelConfig{
					{Name: "deepseek-flash", ContextWindow: 128000},
					{Name: "model-b", ContextWindow: 64000},
				},
				Renames:      []ModelRename{{From: "deepseek-v4-flash", To: "deepseek-flash"}},
				APIKeyAction: APIKeyKeep,
			},
		},
	})
	if err != nil {
		t.Fatalf("ApplySettings rename: %v", err)
	}

	saved, err := bootstrap.LoadConfigFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if saved.ModelName != "deepseek-flash" {
		t.Fatalf("default model = %q, want deepseek-flash", saved.ModelName)
	}
	if saved.Roles["writer"].Model != "deepseek-flash" {
		t.Fatalf("writer model = %q, want deepseek-flash", saved.Roles["writer"].Model)
	}
	if saved.Roles["editor"].Fallbacks[0].Model != "deepseek-flash" {
		t.Fatalf("editor fallback = %q, want deepseek-flash", saved.Roles["editor"].Fallbacks[0].Model)
	}
	if saved.Providers["deepseek"].APIKey != "sk-fake-secret-key-123456" {
		t.Fatalf("API key was modified")
	}
	if saved.Language != "vi" {
		t.Fatalf("global language = %q, want vi", saved.Language)
	}
}

func TestApplySettingsBookLanguageDoesNotLeakIntoGlobalConfig(t *testing.T) {
	h, cfgPath := newApplySettingsTestHost(t, "vi")

	// Set per-book language to "en" — must ONLY touch meta/run.json.
	res, err := h.ApplySettings(ApplySettingsRequest{
		BookLanguage: ptrString("en"),
	})
	if err != nil {
		t.Fatalf("set bookLanguage: %v", err)
	}
	if res.BookLanguage != "en" || res.GlobalLanguage != "vi" {
		t.Fatalf("langs = book:%q global:%q, want en / vi", res.BookLanguage, res.GlobalLanguage)
	}
	saved, err := bootstrap.LoadConfigFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Language != "vi" {
		t.Fatalf("global config language leaked: got %q, want vi", saved.Language)
	}
	meta, err := h.store.RunMeta.Load()
	if err != nil || meta == nil || meta.Language != "en" {
		t.Fatalf("meta.Language = %#v, want en", meta)
	}

	// Switch active model — must NOT leak book language "en" into global config.json (L8).
	if _, err := h.ApplySettings(ApplySettingsRequest{
		DefaultSelection: &ModelSelection{Provider: "deepseek", Model: "model-b"},
	}); err != nil {
		t.Fatalf("switch model: %v", err)
	}
	saved, err = bootstrap.LoadConfigFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Language != "vi" {
		t.Fatalf("L8 regression: ApplySettings model switch leaked book language %q into config.json", saved.Language)
	}

	// Legacy SwitchModel must also keep global language isolated (L8).
	if err := h.SwitchModel("default", "deepseek", "deepseek-v4-flash"); err != nil {
		t.Fatalf("legacy SwitchModel: %v", err)
	}
	saved, err = bootstrap.LoadConfigFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Language != "vi" {
		t.Fatalf("L8 regression: SwitchModel leaked book language %q into config.json", saved.Language)
	}
}

func TestApplySettingsAtomicRollbackOnInvalidField(t *testing.T) {
	h, cfgPath := newApplySettingsTestHost(t, "vi")

	// Valid advanceMode + invalid empty activeModel (L6) -> nothing written (S3).
	_, err := h.ApplySettings(ApplySettingsRequest{
		AdvanceMode:      ptrString("review"),
		BookLanguage:     ptrString("ja"),
		DefaultSelection: &ModelSelection{Provider: "backup", Model: ""},
	})
	if err == nil {
		t.Fatal("expected error for empty activeModel")
	}
	var verr *SettingsValidationError
	if !strings.Contains(err.Error(), "select a model") {
		t.Fatalf("unexpected error: %v", err)
	}
	_ = verr
	meta, _ := h.store.RunMeta.Load()
	if meta != nil && meta.AdvanceMode == domain.ChapterAdvanceReview {
		t.Fatal("S3 regression: advanceMode was written despite invalid model selection")
	}
	if meta != nil && meta.Language == "ja" {
		t.Fatal("S3 regression: bookLanguage was written despite invalid model selection")
	}
	saved, _ := bootstrap.LoadConfigFile(cfgPath)
	if saved.Provider != "deepseek" {
		t.Fatalf("provider mutated to %q", saved.Provider)
	}
}

func TestApplySettingsDeleteModelRequiresReplacement(t *testing.T) {
	h, cfgPath := newApplySettingsTestHost(t, "vi")

	// Delete model-b without replacement -> blocked with model_in_use.
	_, err := h.ApplySettings(ApplySettingsRequest{
		Providers: []ModelConfigurationDraft{
			{
				Provider:     "deepseek",
				Type:         "openai",
				BaseURL:      "https://example.invalid/v1",
				Models:       []bootstrap.ModelConfig{{Name: "deepseek-v4-flash", ContextWindow: 128000}},
				APIKeyAction: APIKeyKeep,
			},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "editor") {
		t.Fatalf("expected editor reference error, got %v", err)
	}

	// Delete model-b WITH replacement -> succeeds and migrates editor.
	_, err = h.ApplySettings(ApplySettingsRequest{
		Providers: []ModelConfigurationDraft{
			{
				Provider:     "deepseek",
				Type:         "openai",
				BaseURL:      "https://example.invalid/v1",
				Models:       []bootstrap.ModelConfig{{Name: "deepseek-v4-flash", ContextWindow: 128000}},
				APIKeyAction: APIKeyKeep,
			},
		},
		Reassignments: []ModelReassignment{
			{FromProvider: "deepseek", FromModel: "model-b", ToProvider: "deepseek", ToModel: "deepseek-v4-flash"},
		},
	})
	if err != nil {
		t.Fatalf("delete with replacement: %v", err)
	}
	saved, _ := bootstrap.LoadConfigFile(cfgPath)
	if saved.Roles["editor"].Model != "deepseek-v4-flash" {
		t.Fatalf("editor model = %q, want deepseek-v4-flash", saved.Roles["editor"].Model)
	}
}

func TestApplySettingsRunningAllowsOnlyAdvanceMode(t *testing.T) {
	h, _ := newApplySettingsTestHost(t, "vi")
	h.lifecycle = lifecycleRunning
	defer func() { h.lifecycle = lifecycleIdle }()

	// Changing only advanceMode is allowed while running (Rule 7).
	res, err := h.ApplySettings(ApplySettingsRequest{AdvanceMode: ptrString("review")})
	if err != nil {
		t.Fatalf("advanceMode-only while running failed: %v", err)
	}
	if res.AdvanceMode != "review" {
		t.Fatalf("advanceMode = %q, want review", res.AdvanceMode)
	}

	// Changing style or bookLanguage while running must fail with ErrEngineRunning.
	_, err = h.ApplySettings(ApplySettingsRequest{
		AdvanceMode:  ptrString("auto"),
		BookLanguage: ptrString("en"),
	})
	if err == nil || !strings.Contains(err.Error(), "pause writing") {
		t.Fatalf("expected ErrEngineRunning, got %v", err)
	}
	meta, _ := h.store.RunMeta.Load()
	if meta.AdvanceMode != domain.ChapterAdvanceReview {
		t.Fatalf("rejected running patch mutated advanceMode to %q", meta.AdvanceMode)
	}
}

func TestApplySettingsR1RejectsUnknownAndStaleReferences(t *testing.T) {
	h, cfgPath := newApplySettingsTestHost(t, "vi")

	// Unknown defaultSelection model rejected.
	_, err := h.ApplySettings(ApplySettingsRequest{
		DefaultSelection: &ModelSelection{Provider: "deepseek", Model: "khong-co"},
	})
	var verr *SettingsValidationError
	if err == nil || !strings.Contains(err.Error(), "khong-co") {
		t.Fatalf("expected model_not_found for defaultSelection, got %v", err)
	}
	if !asSettingsValidationError(err, &verr) || verr.Code != "model_not_found" || verr.Field != "activeModel" {
		t.Fatalf("unexpected error meta: %#v", verr)
	}

	// Unknown role model rejected.
	badRoles := map[string]bootstrap.RoleConfig{
		"writer": {Provider: "deepseek", Model: "khong-co"},
	}
	_, err = h.ApplySettings(ApplySettingsRequest{Roles: &badRoles})
	if err == nil || !asSettingsValidationError(err, &verr) || verr.Code != "model_not_found" || verr.Field != "role:writer" {
		t.Fatalf("expected model_not_found for role:writer, got %v", err)
	}

	// Unknown fallback model rejected.
	badFallbackRoles := map[string]bootstrap.RoleConfig{
		"writer": {
			Provider:  "deepseek",
			Model:     "deepseek-v4-flash",
			Fallbacks: []bootstrap.ModelRef{{Provider: "deepseek", Model: "khong-co"}},
		},
	}
	_, err = h.ApplySettings(ApplySettingsRequest{Roles: &badFallbackRoles})
	if err == nil || !asSettingsValidationError(err, &verr) || verr.Code != "model_not_found" || verr.Field != "role:writer:fallback:0" {
		t.Fatalf("expected model_not_found for fallback, got %v", err)
	}

	// Rename model-b -> model-b2 + stale defaultSelection ("model-b") must be rejected, nothing written.
	_, err = h.ApplySettings(ApplySettingsRequest{
		Providers: []ModelConfigurationDraft{{
			Provider:     "deepseek",
			Type:         "openai",
			BaseURL:      "https://example.invalid/v1",
			Models:       []bootstrap.ModelConfig{{Name: "deepseek-v4-flash"}, {Name: "model-b2"}},
			Renames:      []ModelRename{{From: "model-b", To: "model-b2"}},
			APIKeyAction: APIKeyKeep,
		}},
		DefaultSelection: &ModelSelection{Provider: "deepseek", Model: "model-b"},
	})
	if err == nil || !asSettingsValidationError(err, &verr) || verr.Code != "model_not_found" {
		t.Fatalf("expected stale rename defaultSelection to fail, got %v", err)
	}

	// Rename model-b -> model-b2 + stale role ref ("model-b") must also be rejected.
	staleRole := map[string]bootstrap.RoleConfig{
		"editor": {Provider: "deepseek", Model: "model-b"},
	}
	_, err = h.ApplySettings(ApplySettingsRequest{
		Providers: []ModelConfigurationDraft{{
			Provider:     "deepseek",
			Type:         "openai",
			BaseURL:      "https://example.invalid/v1",
			Models:       []bootstrap.ModelConfig{{Name: "deepseek-v4-flash"}, {Name: "model-b2"}},
			Renames:      []ModelRename{{From: "model-b", To: "model-b2"}},
			APIKeyAction: APIKeyKeep,
		}},
		Roles: &staleRole,
	})
	if err == nil || !asSettingsValidationError(err, &verr) || verr.Code != "model_not_found" {
		t.Fatalf("expected stale rename role ref to fail, got %v", err)
	}

	// Nothing mutated after all rejected calls.
	saved, _ := bootstrap.LoadConfigFile(cfgPath)
	if saved.ModelName != "deepseek-v4-flash" || saved.Roles["editor"].Model != "model-b" {
		t.Fatalf("config mutated after rejected calls: %#v", saved)
	}
}

func TestApplySettingsR1SwapModelNamesAndLegacyUnlistedRef(t *testing.T) {
	h, cfgPath := newApplySettingsTestHost(t, "vi")

	// Swap deepseek-v4-flash <-> model-b atomically.
	_, err := h.ApplySettings(ApplySettingsRequest{
		Providers: []ModelConfigurationDraft{{
			Provider: "deepseek",
			Type:     "openai",
			BaseURL:  "https://example.invalid/v1",
			Models:   []bootstrap.ModelConfig{{Name: "model-b"}, {Name: "deepseek-v4-flash"}},
			Renames: []ModelRename{
				{From: "deepseek-v4-flash", To: "model-b"},
				{From: "model-b", To: "deepseek-v4-flash"},
			},
			APIKeyAction: APIKeyKeep,
		}},
	})
	if err != nil {
		t.Fatalf("swap names failed: %v", err)
	}
	saved, _ := bootstrap.LoadConfigFile(cfgPath)
	if saved.ModelName != "model-b" || saved.Roles["writer"].Model != "model-b" || saved.Roles["editor"].Model != "deepseek-v4-flash" || saved.Roles["editor"].Fallbacks[0].Model != "model-b" {
		t.Fatalf("swap did not migrate references symmetrically: default=%q writer=%q editor=%q fb=%q",
			saved.ModelName, saved.Roles["writer"].Model, saved.Roles["editor"].Model, saved.Roles["editor"].Fallbacks[0].Model)
	}

	// Legacy unlisted role ref: saving another section (budget) must still succeed.
	h.cfg.Roles["architect"] = bootstrap.RoleConfig{Provider: "deepseek", Model: "legacy-missing"}
	_, err = h.ApplySettings(ApplySettingsRequest{
		Budget: &bootstrap.BudgetConfig{BookUSD: 15, WarnRatio: 0.8},
	})
	if err != nil {
		t.Fatalf("saving budget with legacy unlisted ref failed: %v", err)
	}
}

func TestHostNewDoesNotOverwriteExistingBookLanguage(t *testing.T) {
	root := t.TempDir()
	seedFreshModelsCache(t, root)
	t.Setenv("AINOVEL_HOME", root)
	outDir := filepath.Join(root, "novel-existing")
	cfg := bootstrap.Config{
		Provider:  "deepseek",
		ModelName: "deepseek-v4-flash",
		Language:  "fr",
		Style:     "default",
		OutputDir: outDir,
		Providers: map[string]bootstrap.ProviderConfig{
			"deepseek": {Type: "openai", APIKey: "sk-test-123456", BaseURL: "https://example.invalid/v1"},
		},
	}

	// Seed an existing book with 1 completed chapter and NO meta.Language.
	h1, err := New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	// Empty book inherits global default "fr".
	meta1, _ := h1.store.RunMeta.Load()
	if meta1 == nil || meta1.Language != "fr" {
		t.Fatalf("new empty book should inherit global fr, got %#v", meta1)
	}
	// Now clear language and mark chapter 1 completed to simulate an existing book with no meta.Language.
	_ = h1.store.RunMeta.SetLanguage("")
	if err := h1.store.Progress.Save(&domain.Progress{CompletedChapters: []int{1}}); err != nil {
		t.Fatal(err)
	}
	h1.Close()

	// Re-open with global config "fr" -> must stay "" (auto), NOT overwritten with "fr"!
	h2, err := New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	defer h2.Close()
	meta2, _ := h2.store.RunMeta.Load()
	if meta2 != nil && meta2.Language != "" {
		t.Fatalf("R2 regression: existing book with chapters got overwritten with global language %q", meta2.Language)
	}
	if h2.cfg.Language != "" {
		t.Fatalf("R2 regression: runtime book language = %q, want empty (auto)", h2.cfg.Language)
	}
}

func asSettingsValidationError(err error, target **SettingsValidationError) bool {
	ve, ok := err.(*SettingsValidationError)
	if ok {
		*target = ve
	}
	return ok
}

func ptrString(v string) *string { return &v }
