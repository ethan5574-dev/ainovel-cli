package store

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestSaveFinalChapterKeepsReplacedText(t *testing.T) {
	st := NewStore(t.TempDir())
	save := func(text string, at time.Time) {
		t.Helper()
		if err := st.Drafts.SaveFinalChapter(3, text); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(filepath.Join(st.Dir(), "chapters", "03.md"), at, at); err != nil {
			t.Fatal(err)
		}
	}
	start := time.Date(2026, 12, 25, 8, 0, 0, 0, time.UTC)
	save("bản một", start)
	save("bản một\n", start) // same prose (crash replay): not a new version
	save("bản hai", start.Add(time.Hour))
	save("bản ba", start.Add(2*time.Hour))

	versions, err := st.Drafts.ChapterVersions(3)
	if err != nil {
		t.Fatal(err)
	}
	if len(versions) != 2 || !versions[0].SavedAt.Equal(start.Add(time.Hour)) || !versions[1].SavedAt.Equal(start) {
		t.Fatalf("versions = %+v", versions)
	}
	if text, err := st.Drafts.LoadChapterVersion(3, versions[0].ID); err != nil || text != "bản hai" {
		t.Fatalf("newest version = %q, %v", text, err)
	}
	if text, _ := st.Drafts.LoadChapterText(3); text != "bản ba" {
		t.Fatalf("current text = %q", text)
	}
	if none, err := st.Drafts.ChapterVersions(4); err != nil || len(none) != 0 {
		t.Fatalf("chapter without history = %+v, %v", none, err)
	}
	for _, id := range []string{"../../chapters/03", "missing", "20200101T000000.000000000Z"} {
		if _, err := st.Drafts.LoadChapterVersion(3, id); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("LoadChapterVersion(%q) error = %v", id, err)
		}
	}
}
