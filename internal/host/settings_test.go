package host

import (
	"path/filepath"
	"testing"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
)

func TestWritingSettingsApplyAndPreserveCredentials(t *testing.T) {
	root := t.TempDir()
	t.Setenv("AINOVEL_HOME", root)
	cfg := bootstrap.Config{Provider: "proxy", ModelName: "model", OutputDir: filepath.Join(root, "novel"),
		Providers: map[string]bootstrap.ProviderConfig{"proxy": {Type: "openai", APIKey: "private-secret", BaseURL: "https://example.com/v1"}}}
	h, err := New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	settings := h.WritingSettings()
	settings.Language = "vi"
	settings.Budget = bootstrap.BudgetConfig{BookUSD: 12, WarnRatio: 0.8}
	settings.Roles["writer"] = bootstrap.RoleConfig{Provider: "proxy", Model: "model", ReasoningEffort: "high"}
	if err := h.ConfigureWriting(settings); err != nil {
		t.Fatal(err)
	}
	saved, err := bootstrap.LoadConfigFile(h.configPath)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Language != "vi" || saved.Providers["proxy"].APIKey != "private-secret" {
		t.Fatal("settings or credentials not preserved")
	}
	if h.budget == nil || h.engine.budget != h.budget {
		t.Fatal("budget was not applied to engine")
	}
	if h.models != h.usage.modelSet {
		t.Fatal("usage uses stale models")
	}
	settings.Language = "invalid"
	if err := h.ConfigureWriting(settings); err == nil {
		t.Fatal("invalid language accepted")
	}
	if h.WritingSettings().Language != "vi" {
		t.Fatal("failed save mutated runtime")
	}
	h.lifecycle = lifecycleRunning
	settings.Language = "en"
	if err := h.ConfigureWriting(settings); err == nil {
		t.Fatal("active runtime settings changed")
	}
	h.lifecycle = lifecycleIdle
}
