package web

import (
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"

	"github.com/voocel/ainovel-cli/internal/store"
)

// handleChapterVersions lists the texts a chapter had before it was edited or rewritten.
func (s *Server) handleChapterVersions(w http.ResponseWriter, r *http.Request) {
	drafts, chapter, ok := s.versionRequest(w, r)
	if !ok {
		return
	}
	versions, err := drafts.ChapterVersions(chapter)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, versions)
}

func (s *Server) handleChapterVersion(w http.ResponseWriter, r *http.Request) {
	drafts, chapter, ok := s.versionRequest(w, r)
	if !ok {
		return
	}
	content, err := drafts.LoadChapterVersion(chapter, r.PathValue("id"))
	if errors.Is(err, os.ErrNotExist) {
		writeErrorCode(w, http.StatusNotFound, "version_not_found", fmt.Errorf("chapter version not found"))
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"content": content})
}

func (s *Server) versionRequest(w http.ResponseWriter, r *http.Request) (*store.DraftStore, int, bool) {
	rt, ok := s.rt()
	if !ok {
		writeSetupRequired(w)
		return nil, 0, false
	}
	chapter, err := strconv.Atoi(r.PathValue("chapter"))
	if err != nil || chapter <= 0 {
		writeErrorCode(w, http.StatusBadRequest, "invalid_chapter", fmt.Errorf("invalid chapter number"))
		return nil, 0, false
	}
	return store.NewStore(rt.Dir()).Drafts, chapter, true
}
