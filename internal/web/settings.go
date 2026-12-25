package web

import (
	"github.com/voocel/ainovel-cli/internal/diag"
	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/store"
	"net/http"
)

func (s *Server) handleDiagnostics(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	writeJSON(w, http.StatusOK, diag.Analyze(store.NewStore(rt.Dir())))
}

func (s *Server) handleSyncRevisions(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	result, err := rt.SyncChapterRevisions(r.Context())
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleRelationshipMap(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	if err := rt.BuildRelationshipMap(r.Context()); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleWritingSettings(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	if r.Method == http.MethodPost {
		var settings host.WritingSettings
		if err := decodeJSON(r, &settings); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		if err := rt.ConfigureWriting(settings); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, rt.WritingSettings())
}

// The existing host job supervises cancellation, exclusivity and persistent profile storage.
func (s *Server) handleSimulation(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return
	}
	events, err := rt.Simulate(r.Context())
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	// Keep the request alive until completion; stopping writing also cancels this job.
	for event := range events {
		if event.Err != nil {
			writeError(w, http.StatusBadRequest, event.Err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
