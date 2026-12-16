package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/store"
)

func TestSafeFilename(t *testing.T) {
	for input, want := range map[string]string{
		"My Novel":       "My Novel",
		"../draft:01":    "draft_01",
		"bad/name?.epub": "name_.epub",
		"":               "novel",
	} {
		if got := safeFilename(input); got != want {
			t.Errorf("safeFilename(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestEmbeddedStudioAndSecurityHeaders(t *testing.T) {
	server, err := NewServer(nil)
	if err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	server.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:5173/", nil))
	if recorder.Code != http.StatusOK {
		t.Fatalf("GET / = %d", recorder.Code)
	}
	if !strings.Contains(recorder.Body.String(), "AINOVEL Local Studio") {
		t.Fatal("embedded index is not the current studio build")
	}
	if recorder.Header().Get("Content-Security-Policy") == "" {
		t.Fatal("missing Content-Security-Policy")
	}

	recorder = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/start", strings.NewReader(`{"prompt":"test"}`))
	req.Header.Set("Origin", "https://example.com")
	server.routes().ServeHTTP(recorder, req)
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("cross-origin POST = %d, want 403", recorder.Code)
	}
}

func TestSameOrigin(t *testing.T) {
	req := httptest.NewRequest("POST", "http://127.0.0.1:5173/api/start", nil)
	if !sameOrigin(req) {
		t.Fatal("requests without Origin should be accepted for local CLI clients")
	}
	req.Header.Set("Origin", "http://127.0.0.1:5173")
	if !sameOrigin(req) {
		t.Fatal("same-origin browser request should be accepted")
	}
	req.Header.Set("Origin", "https://example.com")
	if sameOrigin(req) {
		t.Fatal("cross-origin browser request should be rejected")
	}
}

func TestSettingsRequireRuntime(t *testing.T) {
	server, err := NewServer(nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		recorder := httptest.NewRecorder()
		server.routes().ServeHTTP(recorder, httptest.NewRequest(method, "/api/settings", strings.NewReader(`{}`)))
		if recorder.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s settings: %d", method, recorder.Code)
		}
	}

	recorder := httptest.NewRecorder()
	server.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/chapters/1", nil))
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("GET /api/chapters/1: %d, want %d", recorder.Code, http.StatusServiceUnavailable)
	}

	recorder2 := httptest.NewRecorder()
	server.routes().ServeHTTP(recorder2, httptest.NewRequest(http.MethodGet, "/api/chapters/2", nil))
	if recorder2.Code != http.StatusServiceUnavailable {
		t.Fatalf("GET /api/chapters/2: %d, want %d", recorder2.Code, http.StatusServiceUnavailable)
	}
}

func TestHandleChapterWithRuntime(t *testing.T) {
	root := t.TempDir()
	t.Setenv("AINOVEL_HOME", root)
	cfg := bootstrap.Config{
		Provider: "proxy", ModelName: "model", OutputDir: root,
		Providers: map[string]bootstrap.ProviderConfig{"proxy": {Type: "openai", APIKey: "test", BaseURL: "https://example.com/v1"}},
	}
	h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()

	st := store.NewStore(root)
	if err := st.Progress.Init(10); err != nil {
		t.Fatal(err)
	}
	if err := st.Drafts.SaveFinalChapter(1, "# Chapter 1\n\nContent 1"); err != nil {
		t.Fatal(err)
	}
	if err := st.Drafts.SaveFinalChapter(2, "# Chapter 2\n\nContent 2"); err != nil {
		t.Fatal(err)
	}

	server, err := NewServer(h)
	if err != nil {
		t.Fatal(err)
	}

	for _, ch := range []int{1, 2} {
		recorder := httptest.NewRecorder()
		server.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/chapters/"+strconv.Itoa(ch), nil))
		if recorder.Code != http.StatusOK {
			t.Fatalf("GET /api/chapters/%d: %d: %s", ch, recorder.Code, recorder.Body.String())
		}
		var result map[string]any
		if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if int(result["chapter"].(float64)) != ch {
			t.Fatalf("expected chapter %d, got %v", ch, result["chapter"])
		}
		if result["status"] != "completed" {
			t.Fatalf("expected status completed, got %v", result["status"])
		}
		if !strings.Contains(result["content"].(string), strconv.Itoa(ch)) {
			t.Fatalf("expected content to contain %d, got %v", ch, result["content"])
		}
	}

	// Test PUT update completed chapter
	putRec := httptest.NewRecorder()
	server.routes().ServeHTTP(putRec, httptest.NewRequest(http.MethodPut, "http://127.0.0.1:5173/api/chapters/1", strings.NewReader(`{"content":"# Chapter 1 Edited\n\nNew text here"}`)))
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/chapters/1: %d: %s", putRec.Code, putRec.Body.String())
	}
	content1, err := st.Drafts.LoadChapterText(1)
	if err != nil || !strings.Contains(content1, "Edited") {
		t.Fatalf("expected updated content, got %q, err: %v", content1, err)
	}

	// Test POST commit draft chapter
	if err := st.Drafts.SaveDraft(3, "# Chapter 3 Draft\n\nDraft content"); err != nil {
		t.Fatal(err)
	}
	commitRec := httptest.NewRecorder()
	server.routes().ServeHTTP(commitRec, httptest.NewRequest(http.MethodPost, "/api/chapters/3", strings.NewReader(`{"content":"# Chapter 3 Final\n\nCommitted content","commit":true}`)))
	if commitRec.Code != http.StatusOK {
		t.Fatalf("POST /api/chapters/3 commit: %d: %s", commitRec.Code, commitRec.Body.String())
	}
	content3, err := st.Drafts.LoadChapterText(3)
	if err != nil || !strings.Contains(content3, "Final") {
		t.Fatalf("expected committed chapter 3, got %q, err: %v", content3, err)
	}
	isCompleted3, _ := st.Progress.IsChapterCompleted(3)
	if !isCompleted3 {
		t.Fatal("expected chapter 3 to be marked completed")
	}
}
