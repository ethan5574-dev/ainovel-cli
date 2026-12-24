package store

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/voocel/ainovel-cli/internal/rules"
)

func TestUserRulesStore_LoadMigratesV2Once(t *testing.T) {
	dir := t.TempDir()
	st := NewStore(dir)
	if err := st.Init(); err != nil {
		t.Fatal(err)
	}

	legacy := rules.Snapshot{
		Version: 2,
		Status:  rules.StatusReady,
		Structured: rules.Structured{
			Genre:            "trinh thám",
			ForbiddenPhrases: []string{"某种程度上", "值得注意的是", "từ cấm riêng"},
			FatigueWords: map[string]int{
				"不禁":     1,
				"竟然":     1,
				"riêng":  2,
			},
		},
		Preferences: "User preference kept",
		Sources:     []string{"system_defaults"},
	}
	raw, err := json.MarshalIndent(legacy, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "meta", "user_rules.json")
	if err := os.WriteFile(path, raw, 0o644); err != nil {
		t.Fatal(err)
	}

	first, err := st.UserRules.Load()
	if err != nil {
		t.Fatal(err)
	}
	if first == nil || first.Version != rules.SnapshotVersion {
		t.Fatalf("expected migrated v%d snapshot, got %+v", rules.SnapshotVersion, first)
	}
	if first.Structured.FatigueWords["riêng"] != 2 {
		t.Fatalf("expected custom fatigue word preserved, got %+v", first.Structured.FatigueWords)
	}
	if _, exists := first.Structured.FatigueWords["不禁"]; exists {
		t.Fatal("expected legacy default 不禁 to be removed")
	}
	if first.Structured.FatigueWords["bất giác"] != 1 {
		t.Fatal("expected new default bất giác added")
	}

	afterFirst, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	second, err := st.UserRules.Load()
	if err != nil {
		t.Fatal(err)
	}
	afterSecond, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if second.Version != rules.SnapshotVersion || !bytes.Equal(afterFirst, afterSecond) {
		t.Fatal("second Load should be idempotent and leave file untouched")
	}
}
