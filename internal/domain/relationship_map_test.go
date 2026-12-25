package domain

import (
	"reflect"
	"testing"
)

func TestRelationshipMapMerge(t *testing.T) {
	recorded := []RelationshipEntry{
		{CharacterA: "Lệ", CharacterB: "Khiêm", Relation: "old text", Chapter: 3},
		{CharacterA: "Ân", CharacterB: "Lệ", Label: "đối thủ", Relation: "newer", Chapter: 9},
		{CharacterA: "Lệ", CharacterB: "Huy", Relation: "newer, no label", Chapter: 9},
	}
	m := &RelationshipMap{ThroughChapter: 5, Links: []RelationshipEntry{
		{CharacterA: "Khiêm", CharacterB: "Lệ", Label: "cấp trên", Relation: "ai text"},
		{CharacterA: "Lệ", CharacterB: "Ân", Label: "người quen", Relation: "ai text"},
		{CharacterA: "Huy", CharacterB: "Lệ", Label: "đồng đội", Relation: "ai text"},
		{CharacterA: "Khôi", CharacterB: "Ân", Label: "học trò cũ", Relation: "only on the map"},
	}}
	want := []RelationshipEntry{
		{CharacterA: "Lệ", CharacterB: "Khiêm", Label: "cấp trên", Relation: "old text", Chapter: 3},
		{CharacterA: "Ân", CharacterB: "Lệ", Label: "đối thủ", Relation: "newer", Chapter: 9},
		{CharacterA: "Lệ", CharacterB: "Huy", Label: "đồng đội", Relation: "newer, no label", Chapter: 9},
		{CharacterA: "Khôi", CharacterB: "Ân", Label: "học trò cũ", Relation: "only on the map"},
	}
	if got := m.Merge(recorded); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v", got)
	}
	if recorded[0].Label != "" {
		t.Fatal("Merge must not modify the recorded entries")
	}
	if got := (*RelationshipMap)(nil).Merge(nil); got == nil || len(got) != 0 {
		t.Fatalf("no map, no entries: got %#v, want an empty list", got)
	}
}
