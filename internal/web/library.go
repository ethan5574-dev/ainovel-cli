package web

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/store"
)

// The library is simply the sibling directories of the open book (output/novel, output/truyen-2, ...).
// One book is open at a time: opening another builds its Host, swaps it in, then closes the old one.
const (
	bookIDHeader    = "X-Book-Id"
	currentBookFile = ".current-book" // remembers the last opened book across restarts
	trashDir        = ".trash"
	newBookPrefix   = "truyen-"
)

type libraryBook struct {
	ID              string    `json:"id"`
	Title           string    `json:"title"`
	Synopsis        string    `json:"synopsis"`
	Phase           string    `json:"phase"`
	Completed       int       `json:"completed"`
	Total           int       `json:"total"`
	Words           int       `json:"words"`
	PendingRewrites int       `json:"pendingRewrites"`
	UpdatedAt       time.Time `json:"updatedAt"`
	Current         bool      `json:"current"`
	Running         bool      `json:"running"`
}

type libraryResponse struct {
	Books []libraryBook `json:"books"`
	Trash []libraryBook `json:"trash"`
}

type libraryRequest struct {
	ID    string `json:"id"`
	Pause bool   `json:"pause"` // the user agreed to pause the AI in the book being left
}

// LastBookDir returns the novel directory opened last time, or defaultDir when unknown or gone.
func LastBookDir(defaultDir string) string {
	root := filepath.Dir(defaultDir)
	data, err := os.ReadFile(filepath.Join(root, currentBookFile))
	if err != nil {
		return defaultDir
	}
	dir, err := bookDir(root, strings.TrimSpace(string(data)))
	if err != nil {
		return defaultDir
	}
	return dir
}

// bookDir resolves a client-supplied book ID to an existing directory directly under root.
func bookDir(root, id string) (string, error) {
	if id == "" || strings.HasPrefix(id, ".") || strings.ContainsAny(id, `/\:`) {
		return "", fmt.Errorf("invalid book %q: %w", id, fs.ErrNotExist)
	}
	dir := filepath.Join(root, id)
	info, err := os.Lstat(dir) // Lstat: never follow a symlink out of the library
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%q is not a book: %w", id, fs.ErrNotExist)
	}
	return dir, nil
}

func currentBookID(rt *host.Host) string { return filepath.Base(rt.Dir()) }

func listBooks(root string) ([]libraryBook, error) {
	books := []libraryBook{}
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return books, nil
	}
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		dir, err := bookDir(root, entry.Name())
		if err != nil || host.BookIsBlank(dir) {
			continue
		}
		books = append(books, readBook(dir))
	}
	sort.SliceStable(books, func(i, j int) bool { return books[i].UpdatedAt.After(books[j].UpdatedAt) })
	return books, nil
}

// readBook summarizes a book from its files; unreadable parts are left empty so that one
// damaged book never hides the others.
func readBook(dir string) libraryBook {
	book := libraryBook{ID: filepath.Base(dir)}
	st := store.NewStore(dir)
	if meta, err := st.Book.Load(); err == nil && meta != nil {
		book.Title, book.Synopsis = meta.Title, meta.Synopsis
	}
	if progress, err := st.Progress.Load(); err == nil && progress != nil {
		book.Phase = string(progress.Phase)
		book.Completed = len(progress.CompletedChapters)
		book.Total = progress.TotalChapters
		book.Words = progress.TotalWordCount
		book.PendingRewrites = len(progress.PendingRewrites)
	}
	for _, path := range []string{filepath.Join(dir, "meta", "progress.json"), dir} {
		if info, err := os.Stat(path); err == nil {
			book.UpdatedAt = info.ModTime()
			break
		}
	}
	return book
}

// newBookDir reuses an untouched truyen-N directory, or picks the next free number.
// Numbers still used in the trash are skipped so a restored book keeps its own ID.
func newBookDir(root string) string {
	for n := 2; ; n++ {
		id := newBookPrefix + strconv.Itoa(n)
		if _, err := os.Lstat(filepath.Join(root, trashDir, id)); err == nil {
			continue
		}
		dir := filepath.Join(root, id)
		if _, err := os.Lstat(dir); os.IsNotExist(err) || (err == nil && host.BookIsBlank(dir)) {
			return dir
		}
	}
}

// moveBook moves a book between the library and its trash without ever overwriting another one.
func moveBook(from, toRoot string) error {
	if err := os.MkdirAll(toRoot, 0o755); err != nil {
		return err
	}
	base := filepath.Base(from)
	to := filepath.Join(toRoot, base)
	for n := 2; ; n++ {
		if _, err := os.Lstat(to); os.IsNotExist(err) {
			return os.Rename(from, to)
		} else if err != nil {
			return err
		}
		to = filepath.Join(toRoot, fmt.Sprintf("%s-%d", base, n))
	}
}

// openBook makes dir the current book. The new Host is built first, so a failure leaves the
// book the user is in untouched.
func (s *Server) openBook(dir string, pause bool) error {
	old, ok := s.rt()
	if !ok {
		return fmt.Errorf("no book is open: %w", host.ErrHostClosing)
	}
	if filepath.Clean(dir) == filepath.Clean(old.Dir()) {
		return nil
	}
	if err := old.SwitchBlocker(); err != nil && !(pause && errors.Is(err, host.ErrEngineRunning)) {
		return err
	}
	cfg, err := bootstrap.LoadConfig()
	if err != nil {
		return err
	}
	cfg.OutputDir = dir
	cfg.FillDefaults()
	next, err := host.New(cfg, assets.Load(cfg.Style, assets.DefaultLoadOptions(dir)))
	if err != nil {
		return err
	}
	old.Abort()
	s.AttachRuntime(next)
	s.dropClients()
	old.Close()
	// Only a convenience for the next launch; the switch itself already succeeded.
	_ = os.WriteFile(filepath.Join(filepath.Dir(dir), currentBookFile), []byte(filepath.Base(dir)+"\n"), 0o644)
	return nil
}

// dropClients ends every event stream so browsers reconnect and learn which book is open now.
func (s *Server) dropClients() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.recent = nil
	for client := range s.clients {
		delete(s.clients, client)
		close(client)
	}
}

// guardBook rejects requests from a page that still shows another book. Without it, a second
// tab left on book A could save its chapter 5 over chapter 5 of book B.
func (s *Server) guardBook(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if rt, ok := s.rt(); ok && strings.HasPrefix(r.URL.Path, "/api/") {
			current := currentBookID(rt)
			w.Header().Set(bookIDHeader, current)
			seen := r.Header.Get(bookIDHeader)
			if seen != "" && seen != current && !strings.HasPrefix(r.URL.Path, "/api/library") {
				writeErrorCode(w, http.StatusConflict, "book_changed", fmt.Errorf("another book is open now; reload the page"))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleLibrary(w http.ResponseWriter, _ *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	root := filepath.Dir(rt.Dir())
	books, err := listBooks(root)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	trash, err := listBooks(filepath.Join(root, trashDir))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	for i := range books {
		if books[i].ID == currentBookID(rt) {
			books[i].Current = true
			books[i].Running = rt.Snapshot().IsRunning
		}
	}
	sort.SliceStable(books, func(i, j int) bool { return books[i].Current && !books[j].Current })
	writeJSON(w, http.StatusOK, libraryResponse{Books: books, Trash: trash})
}

func (s *Server) handleLibraryAction(w http.ResponseWriter, r *http.Request) {
	var req libraryRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	root := filepath.Dir(rt.Dir())
	trash := filepath.Join(root, trashDir)

	var err error
	switch r.PathValue("action") {
	case "open":
		var dir string
		if dir, err = bookDir(root, req.ID); err == nil {
			err = s.openBook(dir, req.Pause)
		}
	case "new":
		if !host.BookIsBlank(rt.Dir()) {
			err = s.openBook(newBookDir(root), req.Pause)
		}
	case "trash":
		var dir string
		if req.ID == currentBookID(rt) {
			writeErrorCode(w, http.StatusConflict, "book_is_open", fmt.Errorf("open another book before moving this one to the trash"))
			return
		}
		if dir, err = bookDir(root, req.ID); err == nil {
			if err = host.CheckBookFree(dir); err == nil {
				err = moveBook(dir, trash)
			}
		}
	case "restore":
		var dir string
		if dir, err = bookDir(trash, req.ID); err == nil {
			err = moveBook(dir, root)
		}
	default:
		http.NotFound(w, r)
		return
	}
	if errors.Is(err, fs.ErrNotExist) {
		writeErrorCode(w, http.StatusNotFound, "book_not_found", err)
		return
	}
	if err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
