package web

import (
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/voocel/ainovel-cli/internal/host"
	"github.com/voocel/ainovel-cli/internal/speech"
)

const maxSpeechRunes = 2000 // the page sends a chapter in short pieces

var speechFileName = regexp.MustCompile(`^[0-9a-f]{32}\.mp3$`)

func speechDir(rt *host.Host) string { return filepath.Join(rt.Dir(), "audio") }

func (s *Server) handleSpeechStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.speech.Status())
}

func (s *Server) handleSpeechInstall(w http.ResponseWriter, _ *http.Request) {
	s.speech.Install()
	writeJSON(w, http.StatusOK, s.speech.Status())
}

func (s *Server) handleSpeak(w http.ResponseWriter, r *http.Request) {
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
	text := strings.TrimSpace(req.Text)
	if text == "" {
		writeErrorCode(w, http.StatusBadRequest, "text_required", fmt.Errorf("text is required"))
		return
	}
	if utf8.RuneCountInString(text) > maxSpeechRunes {
		writeError(w, http.StatusBadRequest, fmt.Errorf("text is longer than %d characters", maxSpeechRunes))
		return
	}
	path, err := s.speech.Speak(r.Context(), speechDir(rt), text)
	if errors.Is(err, speech.ErrNotInstalled) {
		writeErrorCode(w, http.StatusConflict, "speech_not_installed", err)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": "/api/speech/" + filepath.Base(path)})
}

func (s *Server) handleSpeechFile(w http.ResponseWriter, r *http.Request) {
	rt, ok := s.rt()
	name := r.PathValue("file")
	if !ok || !speechFileName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, filepath.Join(speechDir(rt), name))
}
