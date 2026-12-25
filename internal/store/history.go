package store

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/voocel/ainovel-cli/internal/domain"
)

// Replaced chapter prose is kept as history/{ch}/{time it was saved}.md, so neither a
// manual edit nor an AI rewrite made through the app destroys earlier work. The engine never reads it.

const versionIDLayout = "20060102T150405.000000000Z"

// ChapterVersion is one earlier text of a chapter.
type ChapterVersion struct {
	ID        string    `json:"id"`
	SavedAt   time.Time `json:"savedAt"`
	WordCount int       `json:"wordCount"`
}

func versionPath(chapter int, id string) string {
	return fmt.Sprintf("history/%02d/%s.md", chapter, id)
}

// keepReplacedUnlocked copies the prose at rel into the history before next overwrites it.
func (s *DraftStore) keepReplacedUnlocked(chapter int, rel, next string) error {
	current, err := s.io.ReadFileUnlocked(rel)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if text := bytes.TrimSpace(current); len(text) == 0 || string(text) == strings.TrimSpace(next) {
		return nil
	}
	info, err := os.Stat(s.io.path(rel))
	if err != nil {
		return err
	}
	return s.io.WriteFileUnlocked(versionPath(chapter, info.ModTime().UTC().Format(versionIDLayout)), current)
}

// ChapterVersions lists the earlier texts of a chapter, newest first.
func (s *DraftStore) ChapterVersions(chapter int) ([]ChapterVersion, error) {
	s.io.mu.RLock()
	defer s.io.mu.RUnlock()
	entries, err := os.ReadDir(s.io.path(fmt.Sprintf("history/%02d", chapter)))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	versions := make([]ChapterVersion, 0, len(entries))
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".md")
		savedAt, err := time.Parse(versionIDLayout, id)
		if err != nil || filepath.Ext(entry.Name()) != ".md" {
			continue
		}
		data, err := s.io.ReadFileUnlocked(versionPath(chapter, id))
		if err != nil {
			return nil, err
		}
		versions = append(versions, ChapterVersion{ID: id, SavedAt: savedAt, WordCount: domain.WordCount(string(data))})
	}
	slices.Reverse(versions) // ReadDir sorts by name, which is the time
	return versions, nil
}

// LoadChapterVersion returns one earlier text; os.ErrNotExist when there is none.
func (s *DraftStore) LoadChapterVersion(chapter int, id string) (string, error) {
	if _, err := time.Parse(versionIDLayout, id); err != nil {
		return "", os.ErrNotExist // also keeps path separators out of the file name
	}
	data, err := s.io.ReadFile(versionPath(chapter, id))
	return string(data), err
}
