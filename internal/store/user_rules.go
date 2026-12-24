package store

import (
	"os"

	"github.com/voocel/ainovel-cli/internal/rules"
)

// UserRulesStore manages the normalized per-book user rules snapshot (meta/user_rules.json).
type UserRulesStore struct{ io *IO }

func NewUserRulesStore(io *IO) *UserRulesStore { return &UserRulesStore{io: io} }

// Load reads meta/user_rules.json, returning nil if it does not exist.
// Snapshots older than rules.SnapshotVersion are migrated in-place once and persisted.
func (s *UserRulesStore) Load() (*rules.Snapshot, error) {
	s.io.mu.RLock()
	var snap rules.Snapshot
	err := s.io.ReadJSONUnlocked("meta/user_rules.json", &snap)
	s.io.mu.RUnlock()
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	if snap.Version >= rules.SnapshotVersion {
		return &snap, nil
	}

	s.io.mu.Lock()
	defer s.io.mu.Unlock()
	var current rules.Snapshot
	if err := s.io.ReadJSONUnlocked("meta/user_rules.json", &current); err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	if rules.MigrateSnapshot(&current) {
		if err := s.io.WriteJSONUnlocked("meta/user_rules.json", &current); err != nil {
			return nil, err
		}
	}
	return &current, nil
}

// Save writes the snapshot to meta/user_rules.json.
func (s *UserRulesStore) Save(snap *rules.Snapshot) error {
	s.io.mu.Lock()
	defer s.io.mu.Unlock()
	return s.io.WriteJSONUnlocked("meta/user_rules.json", snap)
}
