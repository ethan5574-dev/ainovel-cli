package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/store"
)

// newTestRuntimeDir isolates AINOVEL_HOME and pre-populates a fresh models-cache.json
// so Host's background pricing refresh never writes into t.TempDir() during cleanup.
func newTestRuntimeDir(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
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
	t.Setenv("AINOVEL_HOME", root)
	return root
}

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
	root := newTestRuntimeDir(t)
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

	// Test POST commit=true on uncompleted draft chapter is rejected (B1)
	if err := st.Drafts.SaveDraft(3, "# Chapter 3 Draft\n\nDraft content"); err != nil {
		t.Fatal(err)
	}
	commitRec := httptest.NewRecorder()
	server.routes().ServeHTTP(commitRec, httptest.NewRequest(http.MethodPost, "/api/chapters/3", strings.NewReader(`{"content":"# Chapter 3 Final\n\nCommitted content","commit":true}`)))
	if commitRec.Code != http.StatusBadRequest {
		t.Fatalf("POST /api/chapters/3 commit=true on uncompleted chapter: %d, want 400: %s", commitRec.Code, commitRec.Body.String())
	}
	if content3, _ := st.Drafts.LoadChapterText(3); content3 != "" {
		t.Fatalf("expected no final file for uncompleted chapter 3, got %q", content3)
	}
	if isCompleted3, _ := st.Progress.IsChapterCompleted(3); isCompleted3 {
		t.Fatal("expected chapter 3 to remain uncompleted")
	}

	// Test POST commit=false on draft chapter still saves draft without completing
	draftRec := httptest.NewRecorder()
	server.routes().ServeHTTP(draftRec, httptest.NewRequest(http.MethodPost, "/api/chapters/3", strings.NewReader(`{"content":"# Chapter 3 Draft\n\nUpdated draft","commit":false}`)))
	if draftRec.Code != http.StatusOK {
		t.Fatalf("POST /api/chapters/3 commit=false: %d: %s", draftRec.Code, draftRec.Body.String())
	}
	if draft3, err := st.Drafts.LoadDraft(3); err != nil || !strings.Contains(draft3, "Updated draft") {
		t.Fatalf("expected updated draft 3, got %q, err=%v", draft3, err)
	}
	if isCompleted3, _ := st.Progress.IsChapterCompleted(3); isCompleted3 {
		t.Fatal("expected chapter 3 to remain uncompleted after draft save")
	}

	// B1 edge case: final file exists on disk but progress has not marked chapter completed
	if err := st.Drafts.SaveFinalChapter(4, "# Chapter 4 Unrecorded\n\nBody"); err != nil {
		t.Fatal(err)
	}
	edgeRec := httptest.NewRecorder()
	server.routes().ServeHTTP(edgeRec, httptest.NewRequest(http.MethodPut, "http://127.0.0.1:5173/api/chapters/4", strings.NewReader(`{"content":"# Chapter 4 Unrecorded\n\nEdited","commit":true}`)))
	if edgeRec.Code != http.StatusBadRequest {
		t.Fatalf("PUT /api/chapters/4 commit=true with uncompleted progress: %d, want 400: %s", edgeRec.Code, edgeRec.Body.String())
	}
	if isCompleted4, _ := st.Progress.IsChapterCompleted(4); isCompleted4 {
		t.Fatal("expected chapter 4 to remain uncompleted")
	}

	// commit=false on uncompleted chapter with final file must return status="draft" and NOT inflate word count
	edgeDraftRec := httptest.NewRecorder()
	server.routes().ServeHTTP(edgeDraftRec, httptest.NewRequest(http.MethodPut, "http://127.0.0.1:5173/api/chapters/4", strings.NewReader(`{"content":"# Chapter 4 Unrecorded\n\nEdited draft","commit":false}`)))
	if edgeDraftRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/chapters/4 commit=false: %d: %s", edgeDraftRec.Code, edgeDraftRec.Body.String())
	}
	var edgeDraftResp map[string]any
	if err := json.Unmarshal(edgeDraftRec.Body.Bytes(), &edgeDraftResp); err != nil {
		t.Fatal(err)
	}
	if edgeDraftResp["status"] != "draft" {
		t.Fatalf("expected status=draft for uncompleted chapter 4, got %v", edgeDraftResp["status"])
	}
	prog, err := st.Progress.Load()
	if err != nil {
		t.Fatal(err)
	}
	if prog.ChapterWordCounts[4] != 0 {
		t.Fatalf("expected chapter 4 word count 0 in progress, got %d", prog.ChapterWordCounts[4])
	}
}

func TestHandleBibleAndEnrichedBook(t *testing.T) {
	serverNil, err := NewServer(nil)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	serverNil.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bible", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("GET /api/bible without runtime: %d, want 503", rec.Code)
	}

	root := newTestRuntimeDir(t)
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
	if err := st.Progress.Init(2); err != nil {
		t.Fatal(err)
	}
	if err := st.Outline.SavePremise("A test premise"); err != nil {
		t.Fatal(err)
	}
	if err := st.Outline.SaveLayeredOutline([]domain.VolumeOutline{
		{
			Index: 1, Title: "Volume One", Theme: "Awakening",
			Arcs: []domain.ArcOutline{
				{
					Index: 1, Title: "Arc One", Goal: "Leave town",
					Chapters: []domain.OutlineEntry{{Chapter: 1, Title: "Ch 1", CoreEvent: "Departure"}},
				},
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.Summaries.SaveSummary(domain.ChapterSummary{Chapter: 1, Title: "Old Title", Summary: "Left town"}); err != nil {
		t.Fatal(err)
	}
	if err := st.Characters.Save([]domain.Character{{Name: "Lin", Role: "Protagonist", Description: "Traveler"}}); err != nil {
		t.Fatal(err)
	}
	if err := st.World.SaveWorldRules([]domain.WorldRule{{Category: "magic", Rule: "Costly mana", Boundary: "No resurrection"}}); err != nil {
		t.Fatal(err)
	}
	if err := st.World.SaveForeshadowLedger([]domain.ForeshadowEntry{{ID: "f1", Description: "Broken blade", PlantedAt: 1, Status: "planted"}}); err != nil {
		t.Fatal(err)
	}
	if err := st.World.SaveTimeline([]domain.TimelineEvent{{Chapter: 1, Time: "Dawn", Event: "Departure"}}); err != nil {
		t.Fatal(err)
	}
	if err := st.World.SaveReview(domain.ReviewEntry{Chapter: 1, Scope: "chapter", Verdict: "accept", Summary: "Good start"}); err != nil {
		t.Fatal(err)
	}

	server, err := NewServer(h)
	if err != nil {
		t.Fatal(err)
	}

	bibleRec := httptest.NewRecorder()
	server.routes().ServeHTTP(bibleRec, httptest.NewRequest(http.MethodGet, "/api/bible", nil))
	if bibleRec.Code != http.StatusOK {
		t.Fatalf("GET /api/bible: %d: %s", bibleRec.Code, bibleRec.Body.String())
	}
	var bible bibleResponse
	if err := json.Unmarshal(bibleRec.Body.Bytes(), &bible); err != nil {
		t.Fatal(err)
	}
	if bible.Premise != "A test premise" || len(bible.Characters) != 1 || len(bible.WorldRules) != 1 || len(bible.Foreshadow) != 1 || len(bible.Timeline) != 1 || len(bible.Reviews) != 1 {
		t.Fatalf("unexpected bible payload: %+v", bible)
	}

	bookRec := httptest.NewRecorder()
	server.routes().ServeHTTP(bookRec, httptest.NewRequest(http.MethodGet, "/api/book", nil))
	if bookRec.Code != http.StatusOK {
		t.Fatalf("GET /api/book: %d: %s", bookRec.Code, bookRec.Body.String())
	}
	var book bookResponse
	if err := json.Unmarshal(bookRec.Body.Bytes(), &book); err != nil {
		t.Fatal(err)
	}
	if len(book.Volumes) != 1 || len(book.Volumes[0].Arcs) != 1 || book.Volumes[0].Arcs[0].StartChapter != 1 {
		t.Fatalf("unexpected enriched book payload: %+v", book)
	}

	// Update completed chapter with title
	if err := st.Progress.MarkChapterComplete(1, domain.WordCount("Body"), "", ""); err != nil {
		t.Fatal(err)
	}
	putRec := httptest.NewRecorder()
	server.routes().ServeHTTP(putRec, httptest.NewRequest(http.MethodPut, "http://127.0.0.1:5173/api/chapters/1", strings.NewReader(`{"title":"Renamed Title","content":"Updated body","commit":true}`)))
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/chapters/1 with title: %d: %s", putRec.Code, putRec.Body.String())
	}
	sum, err := st.Summaries.LoadSummary(1)
	if err != nil || sum == nil || sum.Title != "Renamed Title" {
		t.Fatalf("expected updated summary title, got %+v, err=%v", sum, err)
	}
}

func TestUnsyncedChaptersInBookAndSteerGuard(t *testing.T) {
	root := newTestRuntimeDir(t)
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
	if err := st.Progress.Init(5); err != nil {
		t.Fatal(err)
	}
	original := "# 第 1 章 Ch1\n\nOriginal prose"
	if err := st.Drafts.SaveFinalChapter(1, original); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ChapterRecords.Accept(1, domain.ChapterOriginGenerated, original, domain.ChapterFacts{}, domain.StyleDelta{}); err != nil {
		t.Fatal(err)
	}
	if err := st.Progress.MarkChapterComplete(1, domain.WordCount(original), "", ""); err != nil {
		t.Fatal(err)
	}

	server, err := NewServer(h)
	if err != nil {
		t.Fatal(err)
	}

	// Clean state: unsyncedChapters must serialize as [] (not omitted/null)
	bookRec := httptest.NewRecorder()
	server.routes().ServeHTTP(bookRec, httptest.NewRequest(http.MethodGet, "/api/book", nil))
	if bookRec.Code != http.StatusOK {
		t.Fatalf("GET /api/book clean: %d: %s", bookRec.Code, bookRec.Body.String())
	}
	if !strings.Contains(bookRec.Body.String(), `"unsyncedChapters":[]`) {
		t.Fatalf("expected empty unsyncedChapters array in JSON, got %s", bookRec.Body.String())
	}
	var cleanBook bookResponse
	if err := json.Unmarshal(bookRec.Body.Bytes(), &cleanBook); err != nil {
		t.Fatal(err)
	}
	if len(cleanBook.UnsyncedChapters) != 0 {
		t.Fatalf("expected 0 unsynced chapters, got %v", cleanBook.UnsyncedChapters)
	}

	// Edit chapter 1 without syncing
	putRec := httptest.NewRecorder()
	server.routes().ServeHTTP(putRec, httptest.NewRequest(http.MethodPut, "http://127.0.0.1:5173/api/chapters/1", strings.NewReader(`{"content":"# 第 1 章 Ch1\n\nEdited prose","commit":true,"sync":false}`)))
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/chapters/1 edit without sync: %d: %s", putRec.Code, putRec.Body.String())
	}

	// B2: /api/book reports chapter 1 as unsynced
	bookRec2 := httptest.NewRecorder()
	server.routes().ServeHTTP(bookRec2, httptest.NewRequest(http.MethodGet, "/api/book", nil))
	if bookRec2.Code != http.StatusOK {
		t.Fatalf("GET /api/book dirty: %d: %s", bookRec2.Code, bookRec2.Body.String())
	}
	var dirtyBook bookResponse
	if err := json.Unmarshal(bookRec2.Body.Bytes(), &dirtyBook); err != nil {
		t.Fatal(err)
	}
	if len(dirtyBook.UnsyncedChapters) != 1 || dirtyBook.UnsyncedChapters[0] != 1 {
		t.Fatalf("expected unsyncedChapters=[1], got %v", dirtyBook.UnsyncedChapters)
	}

	// B3: /api/steer returns 409 while stopped with unsynced edits
	steerRec := httptest.NewRecorder()
	server.routes().ServeHTTP(steerRec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/steer", strings.NewReader(`{"text":"Sửa chương 1"}`)))
	if steerRec.Code != http.StatusConflict {
		t.Fatalf("POST /api/steer with unsynced edits: %d, want 409: %s", steerRec.Code, steerRec.Body.String())
	}
	if !strings.Contains(steerRec.Body.String(), "run /sync first") {
		t.Fatalf("expected steer error to mention 'run /sync first', got %s", steerRec.Body.String())
	}
}

func TestBookRevisionErrorWhenRecordMissing(t *testing.T) {
	root := newTestRuntimeDir(t)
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
	if err := st.Progress.Init(5); err != nil {
		t.Fatal(err)
	}
	// Mark chapter 2 completed WITHOUT saving an accepted record
	if err := st.Progress.MarkChapterComplete(2, 10, "", ""); err != nil {
		t.Fatal(err)
	}

	server, err := NewServer(h)
	if err != nil {
		t.Fatal(err)
	}

	rec := httptest.NewRecorder()
	server.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/book", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/book: %d: %s", rec.Code, rec.Body.String())
	}
	var book bookResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &book); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(book.RevisionError, "lacks an accepted record") {
		t.Fatalf("expected revisionError to mention 'lacks an accepted record', got %q", book.RevisionError)
	}
	if len(book.UnsyncedChapters) != 0 {
		t.Fatalf("expected empty unsyncedChapters on revision error, got %v", book.UnsyncedChapters)
	}
}

func TestStructuredErrorCodes(t *testing.T) {
	assertCode := func(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int, wantCode string) {
		t.Helper()
		if rec.Code != wantStatus {
			t.Fatalf("status = %d, want %d; body = %s", rec.Code, wantStatus, rec.Body.String())
		}
		var body struct {
			OK   bool   `json:"ok"`
			Code string `json:"code"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid json %s: %v", rec.Body.String(), err)
		}
		if body.OK {
			t.Fatalf("expected ok=false, body=%s", rec.Body.String())
		}
		if body.Code != wantCode {
			t.Fatalf("code = %q, want %q; body = %s", body.Code, wantCode, rec.Body.String())
		}
	}

	t.Run("setup_required", func(t *testing.T) {
		srv, err := NewServer(nil)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/start", strings.NewReader(`{"prompt":"hi"}`)))
		assertCode(t, rec, http.StatusServiceUnavailable, "setup_required")
	})

	t.Run("provider_not_configured_and_nothing_running", func(t *testing.T) {
		root := newTestRuntimeDir(t)
		cfg := bootstrap.Config{
			Provider: "proxy", ModelName: "model", OutputDir: root,
			Providers: map[string]bootstrap.ProviderConfig{"proxy": {Type: "openai", APIKey: "test", BaseURL: "https://example.com/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}

		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/config/provider", strings.NewReader(`{"provider":"proxy","type":"openai","models":[]}`)))
		assertCode(t, rec, http.StatusBadRequest, "provider_not_configured")

		abortRec := httptest.NewRecorder()
		srv.routes().ServeHTTP(abortRec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/abort", nil))
		assertCode(t, abortRec, http.StatusConflict, "nothing_running")
	})

	t.Run("advance_hold_active", func(t *testing.T) {
		root := newTestRuntimeDir(t)
		st := store.NewStore(root)
		if err := st.RunMeta.Init("default", "proxy", "model"); err != nil {
			t.Fatal(err)
		}
		if err := st.RunMeta.SetAdvanceMode(domain.ChapterAdvanceReview); err != nil {
			t.Fatal(err)
		}
		if err := st.RunMeta.SetAdvanceHold(domain.AdvanceHold{After: domain.AdvanceHoldAfterRewritesDrained, Reason: "stop"}); err != nil {
			t.Fatal(err)
		}
		cfg := bootstrap.Config{
			Provider: "proxy", ModelName: "model", OutputDir: root,
			Providers: map[string]bootstrap.ProviderConfig{"proxy": {Type: "openai", APIKey: "test", BaseURL: "https://example.com/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/next", nil))
		assertCode(t, rec, http.StatusConflict, "advance_hold_active")
	})

	t.Run("budget_exceeded", func(t *testing.T) {
		root := newTestRuntimeDir(t)
		st := store.NewStore(root)
		if err := st.Progress.Init(5); err != nil {
			t.Fatal(err)
		}
		if err := st.RunMeta.Init("default", "proxy", "model"); err != nil {
			t.Fatal(err)
		}
		if err := st.RunMeta.SetAdvanceMode(domain.ChapterAdvanceReview); err != nil {
			t.Fatal(err)
		}
		if err := st.Usage.Save(domain.UsageState{
			Schema:    domain.UsageSchemaVersion,
			UpdatedAt: time.Now(),
			Overall:   domain.AgentUsageTotals{Cost: 2.0},
		}); err != nil {
			t.Fatal(err)
		}
		cfg := bootstrap.Config{
			Provider: "proxy", ModelName: "model", OutputDir: root,
			Budget:    bootstrap.BudgetConfig{BookUSD: 1.0, WarnRatio: 0.8},
			Providers: map[string]bootstrap.ProviderConfig{"proxy": {Type: "openai", APIKey: "test", BaseURL: "https://example.com/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/next", nil))
		assertCode(t, rec, http.StatusConflict, "budget_exceeded")
	})

	t.Run("book_already_exists", func(t *testing.T) {
		root := newTestRuntimeDir(t)
		st := store.NewStore(root)
		if err := st.Progress.Init(5); err != nil {
			t.Fatal(err)
		}
		if err := st.Progress.MarkChapterComplete(1, 100, "", ""); err != nil {
			t.Fatal(err)
		}
		if err := st.Book.Save(domain.BookMetadata{Title: "Existing Novel", Synopsis: "Syn"}); err != nil {
			t.Fatal(err)
		}
		cfg := bootstrap.Config{
			Provider: "proxy", ModelName: "model", OutputDir: root,
			Providers: map[string]bootstrap.ProviderConfig{"proxy": {Type: "openai", APIKey: "test", BaseURL: "https://example.com/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/start", strings.NewReader(`{"prompt":"New book"}`)))
		assertCode(t, rec, http.StatusConflict, "book_already_exists")
	})

	t.Run("unsynced_chapters", func(t *testing.T) {
		root := newTestRuntimeDir(t)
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
		if err := st.Progress.Init(5); err != nil {
			t.Fatal(err)
		}
		orig := "# Chapter 1 Ch1\n\nOriginal"
		if err := st.Drafts.SaveFinalChapter(1, orig); err != nil {
			t.Fatal(err)
		}
		if _, err := st.ChapterRecords.Accept(1, domain.ChapterOriginGenerated, orig, domain.ChapterFacts{}, domain.StyleDelta{}); err != nil {
			t.Fatal(err)
		}
		if err := st.Progress.MarkChapterComplete(1, domain.WordCount(orig), "", ""); err != nil {
			t.Fatal(err)
		}
		if err := st.Drafts.SaveFinalChapter(1, "# Chapter 1 Ch1\n\nEdited"); err != nil {
			t.Fatal(err)
		}
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/steer", strings.NewReader(`{"text":"Revise"}`)))
		assertCode(t, rec, http.StatusConflict, "unsynced_chapters")
	})

	t.Run("engine_running_classification", func(t *testing.T) {
		if got := classifyErrorCode(host.ErrEngineRunning); got != "engine_running" {
			t.Fatalf("classifyErrorCode(ErrEngineRunning) = %q, want engine_running", got)
		}
	})
}

func TestCheckCurrentModel(t *testing.T) {
	newFakeServer := func(t *testing.T, status int, returnedModel, body string) *httptest.Server {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			if body != "" {
				_, _ = w.Write([]byte(body))
				return
			}
			_, _ = w.Write([]byte(`{"id":"x","object":"chat.completion","created":1,"model":"` + returnedModel + `","choices":[{"index":0,"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}`))
		}))
		t.Cleanup(srv.Close)
		return srv
	}

	t.Run("ok_matching_model", func(t *testing.T) {
		fake := newFakeServer(t, http.StatusOK, "deepseek-v4-pro", "")
		root := newTestRuntimeDir(t)
		cfg := bootstrap.Config{
			Provider: "fake", ModelName: "deepseek-v4-pro", OutputDir: root,
			Providers: map[string]bootstrap.ProviderConfig{"fake": {Type: "openai", APIKey: "sk-fake-test", BaseURL: fake.URL + "/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/config/check", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
		var res host.ModelCheckResult
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
		if !res.OK || res.Redirected || res.ActualModel != "deepseek-v4-pro" {
			t.Fatalf("unexpected result: %+v", res)
		}
		if strings.Contains(rec.Body.String(), "sk-fake-test") {
			t.Fatal("API key must never appear in response")
		}
	})

	t.Run("ok_redirected_model_estimated_pricing", func(t *testing.T) {
		fake := newFakeServer(t, http.StatusOK, "deepseek-flash", "")
		root := newTestRuntimeDir(t)
		cfg := bootstrap.Config{
			Provider: "fake", ModelName: "deepseek-v4-flash", OutputDir: root,
			Providers: map[string]bootstrap.ProviderConfig{"fake": {Type: "openai", APIKey: "sk-fake-test", BaseURL: fake.URL + "/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/config/check", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
		var res host.ModelCheckResult
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
		if !res.OK || !res.Redirected || res.ConfiguredModel != "deepseek-v4-flash" || res.ActualModel != "deepseek-flash" || !res.PricingEstimated {
			t.Fatalf("unexpected redirect result: %+v", res)
		}
	})

	t.Run("failure_insufficient_balance", func(t *testing.T) {
		fake := newFakeServer(t, http.StatusPaymentRequired, "", `{"error":{"message":"Insufficient Balance","type":"invalid_request_error"}}`)
		root := newTestRuntimeDir(t)
		cfg := bootstrap.Config{
			Provider: "fake", ModelName: "deepseek-flash", OutputDir: root,
			Providers: map[string]bootstrap.ProviderConfig{"fake": {Type: "openai", APIKey: "sk-fake-test", BaseURL: fake.URL + "/v1"}},
		}
		h, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
		if err != nil {
			t.Fatal(err)
		}
		defer h.Close()
		srv, err := NewServer(h)
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://127.0.0.1:5173/api/config/check", nil))
		if rec.Code != http.StatusBadGateway {
			t.Fatalf("status=%d want 502 body=%s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "Insufficient Balance") {
			t.Fatalf("expected error detail in body=%s", rec.Body.String())
		}
	})
}

func TestChapterVersions(t *testing.T) {
	newTestRuntimeDir(t)
	dir := t.TempDir()
	st := store.NewStore(dir)
	for _, text := range []string{"bản cũ", "bản mới"} {
		if err := st.Drafts.SaveFinalChapter(1, text); err != nil {
			t.Fatal(err)
		}
	}
	cfg := bootstrap.Config{OutputDir: dir, Provider: "ollama", ModelName: "test", Providers: map[string]bootstrap.ProviderConfig{"ollama": {BaseURL: "http://127.0.0.1:1"}}}
	rt, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(rt.Close)
	server, err := NewServer(rt)
	if err != nil {
		t.Fatal(err)
	}
	get := func(path string, code int, out any) {
		t.Helper()
		rec := httptest.NewRecorder()
		server.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:5173"+path, nil))
		if rec.Code != code {
			t.Fatalf("GET %s = %d %s", path, rec.Code, rec.Body)
		}
		if out != nil {
			if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
				t.Fatal(err)
			}
		}
	}
	var detail struct{ Versions int }
	get("/api/chapters/1", http.StatusOK, &detail)
	var versions []store.ChapterVersion
	get("/api/chapters/1/versions", http.StatusOK, &versions)
	if detail.Versions != 1 || len(versions) != 1 {
		t.Fatalf("versions = %d, list = %+v", detail.Versions, versions)
	}
	var version struct{ Content string }
	get("/api/chapters/1/versions/"+versions[0].ID, http.StatusOK, &version)
	if version.Content != "bản cũ" {
		t.Fatalf("content = %q", version.Content)
	}
	get("/api/chapters/1/versions/nope", http.StatusNotFound, nil)
	get("/api/chapters/0/versions", http.StatusBadRequest, nil)
}
