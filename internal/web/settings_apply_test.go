package web

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/host"
)

func TestWebApplySettingsAndTestDraftModel(t *testing.T) {
	root := newTestRuntimeDir(t)

	var seenModel string
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req map[string]any
		_ = json.Unmarshal(body, &req)
		if m, ok := req["model"].(string); ok {
			seenModel = m
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"x","object":"chat.completion","created":1,"model":"model-b","choices":[{"index":0,"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}`))
	}))
	defer fakeAI.Close()

	cfg := bootstrap.Config{
		Provider:  "proxy",
		ModelName: "deepseek-v4-flash",
		Language:  "vi",
		Style:     "default",
		OutputDir: filepath.Join(root, "novel"),
		Providers: map[string]bootstrap.ProviderConfig{
			"proxy": {
				Type:    "openai",
				APIKey:  "sk-test-secret-00000000",
				BaseURL: "https://unchanged.invalid/v1",
				Models: []bootstrap.ModelConfig{
					{Name: "deepseek-v4-flash"},
					{Name: "model-b"},
				},
			},
		},
		Roles: map[string]bootstrap.RoleConfig{
			"writer": {Provider: "proxy", Model: "deepseek-v4-flash"},
		},
	}
	cfgPath := filepath.Join(root, "config.json")
	if err := bootstrap.SaveConfig(cfgPath, cfg); err != nil {
		t.Fatal(err)
	}
	rt, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()

	server, err := NewServer(rt)
	if err != nil {
		t.Fatal(err)
	}
	mux := server.routes()

	// L5: test connection probes the explicit testModel (model-b) using draft baseURL without saving.
	rec := httptest.NewRecorder()
	testBody := `{"provider":"proxy","type":"openai","baseURL":"` + fakeAI.URL + `/v1","models":[{"name":"deepseek-v4-flash"},{"name":"model-b"}],"apiKeyAction":"keep","testModel":"model-b"}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/config/test", strings.NewReader(testBody)))
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/config/test = %d: %s", rec.Code, rec.Body.String())
	}
	if seenModel != "model-b" {
		t.Fatalf("L5 regression: test probed %q, want model-b", seenModel)
	}

	// L1 / S5: rename deepseek-v4-flash -> deepseek-flash via /api/settings/apply.
	rec = httptest.NewRecorder()
	applyBody := `{"providers":[{"provider":"proxy","type":"openai","baseURL":"https://unchanged.invalid/v1","models":[{"name":"deepseek-flash"},{"name":"model-b"}],"renames":[{"from":"deepseek-v4-flash","to":"deepseek-flash"}],"apiKeyAction":"keep"}]}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/settings/apply", strings.NewReader(applyBody)))
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/settings/apply = %d: %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Config host.ModelConfigurationSnapshot `json:"config"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.Config.DefaultModel != "deepseek-flash" {
		t.Fatalf("DefaultModel = %q, want deepseek-flash", resp.Config.DefaultModel)
	}

	// Invalid field returns structured section & field without writing.
	rec = httptest.NewRecorder()
	badBody := `{"defaultSelection":{"provider":"proxy","model":""}}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/settings/apply", strings.NewReader(badBody)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d: %s", rec.Code, rec.Body.String())
	}
	var errResp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &errResp); err != nil {
		t.Fatal(err)
	}
	if errResp["section"] != "models" || errResp["field"] != "activeModel" || errResp["code"] != "model_required" {
		t.Fatalf("unexpected error payload: %#v", errResp)
	}

	// L1 via legacy /api/config/provider with renames.
	rec = httptest.NewRecorder()
	legacyRename := `{"provider":"proxy","type":"openai","baseURL":"https://unchanged.invalid/v1","models":[{"name":"deepseek-flash-2"},{"name":"model-b"}],"renames":[{"from":"deepseek-flash","to":"deepseek-flash-2"}],"apiKeyAction":"keep"}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/config/provider", strings.NewReader(legacyRename)))
	if rec.Code != http.StatusOK {
		t.Fatalf("legacy /api/config/provider rename = %d: %s", rec.Code, rec.Body.String())
	}
	saved, err := bootstrap.LoadConfigFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if saved.ModelName != "deepseek-flash-2" || saved.Roles["writer"].Model != "deepseek-flash-2" {
		t.Fatalf("legacy rename did not migrate refs: default=%q writer=%q", saved.ModelName, saved.Roles["writer"].Model)
	}
}
