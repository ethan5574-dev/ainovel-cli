package web

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/voocel/ainovel-cli/assets"
	"github.com/voocel/ainovel-cli/internal/bootstrap"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/rules"
	"github.com/voocel/ainovel-cli/internal/speech"
)

//go:embed webui/*
var webUI embed.FS

const defaultAddr = "127.0.0.1:5173"

// Server can start before a runtime exists: on a machine with no saved config,
// bootstrap.NeedsSetup() is true and there's nothing to build a *host.Host from yet.
// runtime attaches when first-run setup completes and is swapped when another book is opened
// (see AttachRuntime and library.go).
// Every handler that needs it must go through rt(), not a direct field read.
type Server struct {
	runtime atomic.Pointer[host.Host]
	ui      fs.FS

	mu      sync.Mutex
	clients map[chan message]struct{}
	recent  []message

	speech *speech.Engine

	libraryMu sync.Mutex // serializes opening, creating, trashing and restoring books
}

type message struct {
	Event string
	ID    string // SSE `id:` line; empty = omitted. Only durable-queue replay sets this.
	Data  any
}

// eventReplayLimit caps how much durable history a fresh (non-resuming) connection backfills.
const eventReplayLimit = 80

type textRequest struct {
	Text      string `json:"text"`
	Prompt    string `json:"prompt"`
	Direction string `json:"direction"`
}

type reviewRequest struct {
	Mode string `json:"mode"`
}

// NewServer builds a Server. runtime may be nil (fresh machine, setup not done yet);
// call AttachRuntime once setup completes to bring it live without restarting the process.
func NewServer(runtime *host.Host) (*Server, error) {
	ui, err := fs.Sub(webUI, "webui")
	if err != nil {
		return nil, fmt.Errorf("load web UI: %w", err)
	}
	s := &Server{
		ui:      ui,
		clients: make(map[chan message]struct{}),
		speech:  speech.New(filepath.Join(bootstrap.DefaultConfigDir(), "speech")),
	}
	if runtime != nil {
		s.AttachRuntime(runtime)
	}
	return s, nil
}

// AttachRuntime makes runtime the open book. The fanout of a replaced runtime goes silent at
// once and ends when that runtime is closed.
func (s *Server) AttachRuntime(runtime *host.Host) {
	s.runtime.Store(runtime)
	go s.fanout(runtime)
}

// rt returns the attached runtime, or ok=false if setup hasn't completed yet.
func (s *Server) rt() (*host.Host, bool) {
	rt := s.runtime.Load()
	return rt, rt != nil
}

func writeSetupRequired(w http.ResponseWriter) {
	writeErrorCode(w, http.StatusServiceUnavailable, "setup_required", fmt.Errorf("setup required: complete first-run configuration before using this endpoint"))
}

func Run(runtime *host.Host, addr string) error {
	server, err := NewServer(runtime)
	if err != nil {
		return err
	}
	defer func() {
		if rt, ok := server.rt(); ok {
			rt.Close()
		}
	}()
	if strings.TrimSpace(addr) == "" {
		addr = defaultAddr
	}
	return server.Serve(addr)
}

func (s *Server) Serve(addr string) error {
	server := &http.Server{
		Addr:              addr,
		Handler:           s.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	return server.ListenAndServe()
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	// "GET /" is a subtree pattern (Go 1.22+ ServeMux): it matches every path not claimed by
	// a more specific pattern below, including /assets/*.js and /favicon.svg — handleStatic
	// serves whichever embedded file matches the request path, falling back to index.html.
	mux.HandleFunc("GET /", s.handleStatic)
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/setup/status", s.handleSetupStatus)
	mux.HandleFunc("GET /api/setup/providers", s.handleSetupProviders)
	mux.HandleFunc("POST /api/setup/complete", s.handleSetupComplete)
	mux.HandleFunc("GET /api/snapshot", s.handleSnapshot)
	mux.HandleFunc("GET /api/config", s.handleConfig)
	mux.HandleFunc("GET /api/settings", s.handleWritingSettings)
	mux.HandleFunc("POST /api/settings", s.handleWritingSettings)
	mux.HandleFunc("POST /api/settings/apply", s.handleApplySettings)
	mux.HandleFunc("POST /api/simulation", s.handleSimulation)
	mux.HandleFunc("GET /api/diagnostics", s.handleDiagnostics)
	mux.HandleFunc("POST /api/revisions/sync", s.handleSyncRevisions)
	mux.HandleFunc("POST /api/config/provider", s.handleConfigureProvider)
	mux.HandleFunc("POST /api/config/test", s.handleTestProvider)
	mux.HandleFunc("POST /api/config/check", s.handleCheckCurrentModel)
	mux.HandleFunc("POST /api/config/model", s.handleSwitchModel)
	mux.HandleFunc("GET /api/library", s.handleLibrary)
	mux.HandleFunc("POST /api/library/{action}", s.handleLibraryAction)
	mux.HandleFunc("GET /api/book", s.handleBook)
	mux.HandleFunc("GET /api/bible", s.handleBible)
	mux.HandleFunc("POST /api/relationships/map", s.handleRelationshipMap)
	mux.HandleFunc("GET /api/speech", s.handleSpeechStatus)
	mux.HandleFunc("POST /api/speech/install", s.handleSpeechInstall)
	mux.HandleFunc("POST /api/speech", s.handleSpeak)
	mux.HandleFunc("GET /api/speech/{file}", s.handleSpeechFile)
	mux.HandleFunc("GET /api/chapters/", s.handleChapter)
	mux.HandleFunc("GET /api/chapters/{chapter}/versions", s.handleChapterVersions)
	mux.HandleFunc("GET /api/chapters/{chapter}/versions/{id}", s.handleChapterVersion)
	mux.HandleFunc("PUT /api/chapters/", s.handleUpdateChapter)
	mux.HandleFunc("POST /api/chapters/", s.handleUpdateChapter)
	mux.HandleFunc("POST /api/import", s.handleImport)
	mux.HandleFunc("POST /api/import/resume", s.handleImportResume)
	mux.HandleFunc("POST /api/export", s.handleExport)
	mux.HandleFunc("POST /api/cocreate/round", s.handleCoCreateRound)
	mux.HandleFunc("POST /api/cocreate/pause", s.handleCoCreatePause)
	mux.HandleFunc("POST /api/cocreate/resume", s.handleCoCreateResume)
	mux.HandleFunc("POST /api/cocreate/cancel", s.handleCoCreateCancel)
	mux.HandleFunc("GET /api/events", s.handleEvents)
	mux.HandleFunc("POST /api/start", s.handleStart)
	mux.HandleFunc("POST /api/resume", s.handleResume)
	mux.HandleFunc("POST /api/continue", s.handleContinue)
	mux.HandleFunc("POST /api/steer", s.handleSteer)
	mux.HandleFunc("POST /api/abort", s.handleAbort)
	mux.HandleFunc("POST /api/next", s.handleNext)
	mux.HandleFunc("POST /api/reopen", s.handleReopen)
	mux.HandleFunc("POST /api/review", s.handleReview)
	return withLocalHeaders(s.guardBook(mux))
}

func withLocalHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !sameOrigin(r) {
			writeError(w, http.StatusForbidden, fmt.Errorf("cross-origin requests are not allowed"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func sameOrigin(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	return err == nil && strings.EqualFold(parsed.Host, r.Host)
}

// handleStatic serves the embedded Vite build. It first tries the exact requested path
// (covers /assets/index-*.js, /favicon.svg, ...); anything that doesn't match a real file
// falls back to index.html, so client-side routes added in later phases (e.g. /chapters/5)
// resolve to the SPA shell on a full page load instead of 404ing.
func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	reqPath := strings.TrimPrefix(r.URL.Path, "/")
	if reqPath != "" {
		if data, err := fs.ReadFile(s.ui, reqPath); err == nil {
			http.ServeContent(w, r, reqPath, time.Time{}, bytes.NewReader(data))
			return
		}
	}
	data, err := fs.ReadFile(s.ui, "index.html")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(data)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	dir := ""
	if rt, ok := s.rt(); ok {
		dir = rt.Dir()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "dir": dir})
}

// handleSetupStatus reports whether first-run configuration is still needed, so the
// frontend can route between the onboarding wizard and the dashboard before an SSE
// connection to a (possibly still-unattached) runtime is worth attempting.
func (s *Server) handleSetupStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"needsSetup": bootstrap.NeedsSetup()})
}

// setupProtocolType is the custom-proxy protocol picker. Duplicated from the 3-item literal
// in internal/bootstrap/setup.go's unexported apiTypeOptions rather than exporting it there —
// small enough not to be worth widening bootstrap's surface for.
type setupProtocolType struct {
	Name  string `json:"name"`
	Label string `json:"label"`
}

var setupProtocolTypes = []setupProtocolType{
	{Name: "openai", Label: "OpenAI-compatible"},
	{Name: "anthropic", Label: "Anthropic-compatible"},
	{Name: "gemini", Label: "Gemini-compatible"},
}

func (s *Server) handleSetupProviders(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"providers": bootstrap.ProviderPresets(),
		"types":     setupProtocolTypes,
	})
}

type setupCompleteRequest struct {
	Provider string `json:"provider"` // preset key (e.g. "openrouter"), or a user-chosen name for a custom proxy
	Type     string `json:"type"`     // protocol type, only meaningful for custom proxies: openai/anthropic/gemini
	APIKey   string `json:"apiKey"`
	BaseURL  string `json:"baseURL"`
	Model    string `json:"model"`
}

// handleSetupComplete mirrors bootstrap.RunSetup()'s TUI wizard (internal/bootstrap/setup.go),
// minus the terminal prompts: same four fields, same Config shape, same save path. Validates
// before writing to disk so a bad submission never leaves a broken config.json behind for the
// next `ainovel-cli` (TUI) launch to trip over.
func (s *Server) handleSetupComplete(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.rt(); ok {
		writeErrorCode(w, http.StatusConflict, "setup_already_completed", fmt.Errorf("setup already completed"))
		return
	}
	var req setupCompleteRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	provider := strings.TrimSpace(req.Provider)
	model := strings.TrimSpace(req.Model)
	if provider == "" || model == "" {
		writeErrorCode(w, http.StatusBadRequest, "provider_not_configured", fmt.Errorf("provider and model are required"))
		return
	}
	cfg := bootstrap.Config{
		Provider:  provider,
		ModelName: model,
		Providers: map[string]bootstrap.ProviderConfig{
			provider: {
				Type:    strings.TrimSpace(req.Type),
				APIKey:  strings.TrimSpace(req.APIKey),
				BaseURL: strings.TrimSpace(req.BaseURL),
				Models:  []bootstrap.ModelConfig{{Name: model}},
			},
		},
		Roles: map[string]bootstrap.RoleConfig{},
		Style: "default",
	}
	cfg.FillDefaults()
	if err := cfg.ValidateBase(); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if err := bootstrap.SaveConfig(bootstrap.DefaultConfigPath(), cfg); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	rules.EnsureHomeRulesDir()
	bundle := assets.Load(cfg.Style, assets.DefaultLoadOptions(cfg.OutputDir))
	rt, err := host.New(cfg, bundle)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	s.AttachRuntime(rt)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleSnapshot(w http.ResponseWriter, _ *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	writeJSON(w, http.StatusOK, rt.Snapshot())
}

func (s *Server) handleConfig(w http.ResponseWriter, _ *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	writeJSON(w, http.StatusOK, rt.ModelConfiguration())
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	flusher, okFlush := w.(http.Flusher)
	if !okFlush {
		writeError(w, http.StatusInternalServerError, fmt.Errorf("streaming is not supported by this server"))
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	client, recent := s.addClient()
	defer s.removeClient(client)

	// First message: lets a page that reconnects after a switch notice it shows another book.
	_ = writeSSE(w, message{Event: "book", Data: currentBookID(rt)})
	_ = writeSSE(w, message{Event: "snapshot", Data: rt.Snapshot()})

	// Durable catch-up. On a fresh connection (afterSeq==0) this backfills the last
	// eventReplayLimit items so a newly opened tab isn't staring at an empty log; on a
	// reconnect it resumes exactly where the client left off — either the browser's own
	// automatic retry (Last-Event-ID header, updated natively on every id-bearing message)
	// or an explicit ?after= the frontend persisted itself before a full page reload
	// (EventSource has no way to set request headers on initial construction, so a hard
	// refresh can't rely on Last-Event-ID alone). Only finished-state DISPATCH/TOOL/DECISION
	// rows and non-call events (SYSTEM/ERROR/...) live in this queue — in-progress "still
	// running" rows are deliberately never persisted (see observer.emitAndLog's comment),
	// so a reconnect mid-call won't show a stale "in progress" row, only the eventual
	// finished one, which is correct.
	afterSeq := replayAfterSeq(r)
	if items, err := rt.ReplayQueue(afterSeq); err == nil {
		if afterSeq <= 0 && len(items) > eventReplayLimit {
			items = items[len(items)-eventReplayLimit:]
		}
		for _, item := range items {
			if !writeSSE(w, message{Event: "event", ID: strconv.FormatInt(item.Seq, 10), Data: item.Payload}) {
				return
			}
		}
	}

	for _, msg := range recent {
		if !writeSSE(w, msg) {
			return
		}
	}
	flusher.Flush()

	for {
		select {
		case <-r.Context().Done():
			return
		case msg, ok := <-client:
			if !ok || !writeSSE(w, msg) {
				return
			}
			flusher.Flush()
		}
	}
}

func replayAfterSeq(r *http.Request) int64 {
	if v := r.Header.Get("Last-Event-ID"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			return n
		}
	}
	if v := r.URL.Query().Get("after"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			return n
		}
	}
	return 0
}

func (s *Server) addClient() (chan message, []message) {
	client := make(chan message, 128)
	s.mu.Lock()
	s.clients[client] = struct{}{}
	recent := append([]message(nil), s.recent...)
	s.mu.Unlock()
	return client, recent
}

func (s *Server) removeClient(client chan message) {
	s.mu.Lock()
	if _, ok := s.clients[client]; ok {
		delete(s.clients, client)
		close(client)
	}
	s.mu.Unlock()
}

func (s *Server) publish(event string, data any, retain bool) {
	msg := message{Event: event, Data: data}
	s.mu.Lock()
	if retain {
		s.recent = append(s.recent, msg)
		if len(s.recent) > 80 {
			s.recent = s.recent[len(s.recent)-80:]
		}
	}
	for client := range s.clients {
		select {
		case client <- msg:
		default:
			// A slow browser should not block the engine's event projection.
		}
	}
	s.mu.Unlock()
}

func (s *Server) fanout(rt *host.Host) {
	// Once another book is open, keep draining this one but show nothing of it.
	publish := func(event string, data any, retain bool) {
		if s.runtime.Load() == rt {
			s.publish(event, data, retain)
		}
	}
	events := rt.Events()
	stream := rt.Stream()
	ticker := time.NewTicker(1500 * time.Millisecond)
	defer ticker.Stop()
	for events != nil || stream != nil {
		select {
		case event, ok := <-events:
			if !ok {
				events = nil
				continue
			}
			// retain=false: durable-queue replay (handleEvents) now covers reconnect
			// catch-up for this category, so the in-memory ring buffer no longer needs
			// to hold it (see eventReplayLimit / replayAfterSeq).
			publish("event", event, false)
			publish("snapshot", rt.Snapshot(), false)
		case delta, ok := <-stream:
			if !ok {
				stream = nil
				continue
			}
			if delta == host.StreamClearSentinel {
				publish("clear", true, false)
			} else {
				publish("delta", delta, false)
			}
		case <-ticker.C:
			publish("snapshot", rt.Snapshot(), false)
		}
	}
}

func (s *Server) handleStart(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	var req textRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	text := strings.TrimSpace(req.Prompt)
	if text == "" {
		writeErrorCode(w, http.StatusBadRequest, "prompt_required", fmt.Errorf("prompt is required"))
		return
	}
	if err := rt.PrepareUserRules(text); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	if err := rt.StartPrepared(text); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func (s *Server) handleResume(w http.ResponseWriter, _ *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	label, err := rt.Resume()
	if err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "label": label})
}

func (s *Server) handleContinue(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	text, err := readRequestText(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if err := rt.Continue(text); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

type steerRequest struct {
	Text              string `json:"text"`
	StopAfterRevision bool   `json:"stopAfterRevision,omitempty"`
}

func (s *Server) handleSteer(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	var req steerRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	text := strings.TrimSpace(req.Text)
	if text == "" {
		writeErrorCode(w, http.StatusBadRequest, "text_required", fmt.Errorf("text is required"))
		return
	}
	if !rt.Snapshot().IsRunning {
		changed, err := rt.CheckChapterRevisions()
		if err != nil {
			writeErrorCode(w, http.StatusConflict, "revision_check_failed", fmt.Errorf("check external chapter revisions: %w", err))
			return
		}
		if len(changed) > 0 {
			writeErrorCode(w, http.StatusConflict, "unsynced_chapters", fmt.Errorf("external chapter edits detected: %v; run /sync first", changed))
			return
		}
	}
	if err := rt.SteerWithOptions(text, host.SteerOptions{StopAfterRevision: req.StopAfterRevision}); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func (s *Server) handleAbort(w http.ResponseWriter, _ *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	if !rt.Abort() {
		writeErrorCode(w, http.StatusConflict, "nothing_running", fmt.Errorf("nothing is currently running"))
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func (s *Server) handleNext(w http.ResponseWriter, _ *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	if err := rt.AdvanceOneChapter(); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func (s *Server) handleReopen(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	var req textRequest
	if r.ContentLength != 0 {
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
	}
	if err := rt.Reopen(req.Direction); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func (s *Server) handleReview(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	var req reviewRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	var mode domain.ChapterAdvanceMode
	switch strings.ToLower(strings.TrimSpace(req.Mode)) {
	case "auto":
		mode = domain.ChapterAdvanceAuto
	case "review":
		mode = domain.ChapterAdvanceReview
	default:
		writeErrorCode(w, http.StatusBadRequest, "invalid_mode", fmt.Errorf("mode must be auto or review"))
		return
	}
	if err := rt.SetAdvanceMode(mode); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func readRequestText(r *http.Request) (string, error) {
	var req textRequest
	if err := decodeJSON(r, &req); err != nil {
		return "", err
	}
	text := strings.TrimSpace(req.Text)
	if text == "" {
		return "", fmt.Errorf("text is required")
	}
	return text, nil
}

func decodeJSON(r *http.Request, target any) error {
	if r.Body == nil {
		return fmt.Errorf("request body is required")
	}
	defer r.Body.Close()
	decoder := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	if err := decoder.Decode(target); err != nil {
		return fmt.Errorf("invalid JSON body: %w", err)
	}
	return nil
}

func writeSSE(w http.ResponseWriter, msg message) bool {
	data, err := json.Marshal(msg.Data)
	if err != nil {
		return false
	}
	idLine := ""
	if msg.ID != "" {
		idLine = "id: " + msg.ID + "\n"
	}
	if _, err := fmt.Fprintf(w, "%sevent: %s\ndata: %s\n\n", idLine, msg.Event, data); err != nil {
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
