package host

import (
	"context"
	"strings"
	"testing"

	"github.com/voocel/agentcore"
	"github.com/voocel/ainovel-cli/internal/domain"
)

func TestLabelRelationshipsCorrectsUnknownNames(t *testing.T) {
	replies := []string{
		`{"links":[{"character_a":"Lệ","character_b":"Người lạ","label":"bạn","relation":"x"}]}`,
		`{"links":[{"character_a":"Lệ","character_b":"Chước","label":" người nhờ giúp ","relation":"x"}]}`,
	}
	calls := 0
	model := &scriptedChatModel{fn: func([]agentcore.Message) agentcore.Message {
		reply := replies[min(calls, len(replies)-1)]
		calls++
		return agentcore.Message{Role: agentcore.RoleAssistant, StopReason: agentcore.StopReasonStop,
			Content: []agentcore.ContentBlock{agentcore.TextBlock(reply)}}
	}}
	links, err := labelRelationships(context.Background(), model, "prompt",
		[]domain.Character{{Name: "Lệ"}},
		[]domain.RelationshipEntry{{CharacterA: "Lệ", CharacterB: "Chước", Relation: "r", Chapter: 5}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if calls != 2 || len(links) != 1 || links[0].Label != "người nhờ giúp" || strings.Contains(links[0].CharacterB, "lạ") {
		t.Fatalf("calls=%d links=%+v", calls, links)
	}
}
