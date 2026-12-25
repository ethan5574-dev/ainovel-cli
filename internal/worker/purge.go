package worker

import (
	"fmt"
	"os"
	"path/filepath"
)

// PurgeDeleted erases the content of every novel its author has deleted: the files under
// each root (roots hold one directory per novel id) and the rows describing the story.
// Novels with a running job wait until that job has stopped.
func PurgeDeleted(s *PGStore, roots ...string) (int, error) {
	ids, err := s.deletedNovels()
	if err != nil {
		return 0, fmt.Errorf("list deleted novels: %w", err)
	}
	for i, id := range ids {
		for _, root := range roots {
			if err := os.RemoveAll(filepath.Join(root, id)); err != nil {
				return i, fmt.Errorf("remove files of novel %s: %w", id, err)
			}
		}
		if err := s.purgeNovel(id); err != nil {
			return i, fmt.Errorf("purge novel %s: %w", id, err)
		}
	}
	return len(ids), nil
}
