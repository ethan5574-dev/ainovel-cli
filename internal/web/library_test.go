package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/store"
)

func writeTestBook(t *testing.T, dir, title string) {
	t.Helper()
	st := store.NewStore(dir)
	if err := st.Init(); err != nil {
		t.Fatal(err)
	}
	if err := st.Book.Save(domain.BookMetadata{Title: title, Synopsis: "Tóm tắt " + title}); err != nil {
		t.Fatal(err)
	}
	if err := st.Progress.Save(&domain.Progress{Phase: domain.PhaseWriting, CurrentChapter: 2, TotalChapters: 10, CompletedChapters: []int{1}, TotalWordCount: 1234}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "chapters", "01.md"), []byte("# Chương 1: "+title), 0o644); err != nil {
		t.Fatal(err)
	}
}

func newLibraryServer(t *testing.T) (*Server, http.Handler, string) {
	t.Helper()
	newTestRuntimeDir(t)
	cfg := bootstrap.Config{
		Provider: "fake", ModelName: "m", Style: "default",
		Providers: map[string]bootstrap.ProviderConfig{"fake": {
			Type: "openai", APIKey: "sk-fake", BaseURL: "https://example.invalid/v1",
			Models: []bootstrap.ModelConfig{{Name: "m"}},
		}},
	}
	if err := bootstrap.SaveConfig(bootstrap.DefaultConfigPath(), cfg); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(t.TempDir(), "output")
	writeTestBook(t, filepath.Join(root, "novel"), "Truyện A")
	cfg.OutputDir = filepath.Join(root, "novel")
	rt, err := host.New(cfg, assets.Load("default", assets.LoadOptions{}))
	if err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(rt)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if rt, ok := server.rt(); ok {
			rt.Close()
		}
	})
	return server, server.routes(), root
}

func libraryCall(t *testing.T, h http.Handler, method, path, body, bookID string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, "http://127.0.0.1:5173"+path, strings.NewReader(body))
	if bookID != "" {
		req.Header.Set(bookIDHeader, bookID)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func mustOK(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
}

func loadLibrary(t *testing.T, h http.Handler) libraryResponse {
	t.Helper()
	rec := libraryCall(t, h, http.MethodGet, "/api/library", "", "")
	mustOK(t, rec)
	var lib libraryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &lib); err != nil {
		t.Fatal(err)
	}
	return lib
}

func TestLibraryNewBookSwitchesAndRemembers(t *testing.T) {
	server, h, root := newLibraryServer(t)
	before, _ := os.ReadFile(filepath.Join(root, "novel", "chapters", "01.md"))

	mustOK(t, libraryCall(t, h, http.MethodPost, "/api/library/new", `{}`, "novel"))
	rt, _ := server.rt()
	if got := currentBookID(rt); got != "truyen-2" {
		t.Fatalf("current book = %q, want truyen-2", got)
	}
	if got := LastBookDir(filepath.Join(root, "novel")); got != filepath.Join(root, "truyen-2") {
		t.Fatalf("LastBookDir = %q", got)
	}
	// Asking again must not pile up empty directories.
	mustOK(t, libraryCall(t, h, http.MethodPost, "/api/library/new", `{}`, "truyen-2"))
	if _, err := os.Stat(filepath.Join(root, "truyen-3")); !os.IsNotExist(err) {
		t.Fatalf("a blank current book must be reused, stat err = %v", err)
	}
	lib := loadLibrary(t, h)
	if len(lib.Books) != 1 || lib.Books[0].Title != "Truyện A" || lib.Books[0].Completed != 1 || lib.Books[0].Current {
		t.Fatalf("library = %+v", lib.Books)
	}

	mustOK(t, libraryCall(t, h, http.MethodPost, "/api/library/open", `{"id":"novel"}`, "truyen-2"))
	if lib := loadLibrary(t, h); !lib.Books[0].Current {
		t.Fatalf("reopened book must be current: %+v", lib.Books)
	}
	if after, _ := os.ReadFile(filepath.Join(root, "novel", "chapters", "01.md")); string(after) != string(before) {
		t.Fatal("switching books changed a chapter")
	}
}

func TestLibraryRejectsRequestsFromPageOfAnotherBook(t *testing.T) {
	_, h, root := newLibraryServer(t)
	writeTestBook(t, filepath.Join(root, "truyen-2"), "Truyện B")
	mustOK(t, libraryCall(t, h, http.MethodPost, "/api/library/open", `{"id":"truyen-2"}`, "novel"))

	rec := libraryCall(t, h, http.MethodPut, "/api/chapters/1", `{"content":"# Chương 1: lạc chỗ"}`, "novel")
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "book_changed") {
		t.Fatalf("stale page save = %d: %s", rec.Code, rec.Body.String())
	}
	if data, _ := os.ReadFile(filepath.Join(root, "truyen-2", "chapters", "01.md")); !strings.Contains(string(data), "Truyện B") {
		t.Fatalf("chapter of the other book was overwritten: %s", data)
	}
}

func TestLibraryTrashAndRestore(t *testing.T) {
	_, h, root := newLibraryServer(t)
	writeTestBook(t, filepath.Join(root, "truyen-2"), "Truyện B")

	if rec := libraryCall(t, h, http.MethodPost, "/api/library/trash", `{"id":"novel"}`, ""); !strings.Contains(rec.Body.String(), "book_is_open") {
		t.Fatalf("trashing the open book = %d: %s", rec.Code, rec.Body.String())
	}
	mustOK(t, libraryCall(t, h, http.MethodPost, "/api/library/trash", `{"id":"truyen-2"}`, ""))
	lib := loadLibrary(t, h)
	if len(lib.Books) != 1 || len(lib.Trash) != 1 || lib.Trash[0].Title != "Truyện B" {
		t.Fatalf("after trash: %+v", lib)
	}
	if got := newBookDir(root); filepath.Base(got) != "truyen-3" {
		t.Fatalf("new book reused a trashed ID: %s", got)
	}
	mustOK(t, libraryCall(t, h, http.MethodPost, "/api/library/restore", `{"id":"truyen-2"}`, ""))
	if lib := loadLibrary(t, h); len(lib.Books) != 2 || len(lib.Trash) != 0 {
		t.Fatalf("after restore: %+v", lib)
	}
}

func TestLibraryRefusesPathsOutsideAndMissingBooks(t *testing.T) {
	_, h, root := newLibraryServer(t)
	outside := filepath.Join(filepath.Dir(root), "outside")
	writeTestBook(t, outside, "Ngoài")
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Skip("symlinks unavailable")
	}
	for _, id := range []string{"", "..", "../outside", `..\\outside`, ".trash", "link", "khong-co"} {
		for _, action := range []string{"open", "trash", "restore"} {
			body, _ := json.Marshal(libraryRequest{ID: id})
			if rec := libraryCall(t, h, http.MethodPost, "/api/library/"+action, string(body), ""); rec.Code != http.StatusNotFound {
				t.Errorf("%s %q = %d: %s", action, id, rec.Code, rec.Body.String())
			}
		}
	}
	if _, err := os.Stat(filepath.Join(outside, "chapters", "01.md")); err != nil {
		t.Fatal(err)
	}
}
