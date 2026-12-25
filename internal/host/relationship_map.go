package host

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/voocel/agentcore"
	"github.com/voocel/agentcore/schema"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/llmcontract"
)

const (
	relationshipLabelMax     = 40 // runes; longer text is a description, not a label
	relationshipSummaryCount = 30 // keeps the request bounded for very long books
)

var relationshipMapContract = llmcontract.Contract{
	Name:        "relationship_map",
	Description: "Short labels for the relationships between characters",
	Schema: schema.Object(
		schema.Property("links", schema.Array("Relationships", schema.Object(
			schema.Property("character_a", schema.String("Character A")).Required(),
			schema.Property("character_b", schema.String("Character B")).Required(),
			schema.Property("label", schema.String("Who they are to each other in 1-4 words")).Required(),
			schema.Property("relation", schema.String("Current state in one short sentence")).Required(),
		))).Required(),
	),
}

// BuildRelationshipMap asks the AI once to label the relationships of the written chapters.
// The result is display-only and never enters the context used for writing.
func (h *Host) BuildRelationshipMap(ctx context.Context) error {
	if err := h.acquireExclusive("Build relationship map"); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	h.mu.Lock()
	h.exclusiveCancel = cancel
	h.mu.Unlock()
	defer h.releaseExclusive()

	if err := h.budget.Refuse(); err != nil {
		return err
	}
	characters, err := h.store.Characters.Load()
	if err != nil {
		return fmt.Errorf("read characters: %w", err)
	}
	recorded, err := h.store.World.LoadRelationships()
	if err != nil {
		return fmt.Errorf("read relationships: %w", err)
	}
	progress, err := h.store.Progress.Load()
	if err != nil {
		return fmt.Errorf("read progress: %w", err)
	}
	through := 0
	if progress != nil {
		through = progress.LatestCompleted()
	}
	summaries, err := h.store.Summaries.LoadRecentSummaries(through+1, relationshipSummaryCount)
	if err != nil {
		return fmt.Errorf("read chapter summaries: %w", err)
	}
	model := newUsageTrackedModel(h.models.ForRole("editor"), "editor", h.usage.Record)
	links, err := labelRelationships(ctx, model, h.bundle.Prompts.RelationshipMap, characters, recorded, summaries)
	if err != nil {
		return err
	}
	return h.store.World.SaveRelationshipMap(domain.RelationshipMap{ThroughChapter: through, Links: links})
}

type relationshipMapOutput struct {
	Links []domain.RelationshipEntry `json:"links"`
}

func labelRelationships(ctx context.Context, model agentcore.ChatModel, prompt string, characters []domain.Character, recorded []domain.RelationshipEntry, summaries []domain.ChapterSummary) ([]domain.RelationshipEntry, error) {
	type profile struct {
		Name        string   `json:"name"`
		Aliases     []string `json:"aliases,omitempty"`
		Role        string   `json:"role"`
		Description string   `json:"description"`
	}
	type chapter struct {
		Chapter int    `json:"chapter"`
		Summary string `json:"summary"`
	}
	// Only what the labels need: full records would make the request several times larger.
	names := make(map[string]bool)
	profiles := make([]profile, 0, len(characters))
	for _, c := range characters {
		names[c.Name] = true
		profiles = append(profiles, profile{c.Name, c.Aliases, c.Role, c.Description})
	}
	chapters := make([]chapter, 0, len(summaries))
	for _, s := range summaries {
		chapters = append(chapters, chapter{s.Chapter, s.Summary})
	}
	for _, r := range recorded {
		names[r.CharacterA], names[r.CharacterB] = true, true
	}
	payload, err := json.Marshal(map[string]any{
		"characters": profiles, "recorded_relationships": recorded, "chapter_summaries": chapters,
	})
	if err != nil {
		return nil, err
	}
	out, err := llmcontract.Execute(ctx, model, llmcontract.Request[relationshipMapOutput]{
		Contract: relationshipMapContract, SystemPrompt: prompt, Payload: string(payload), Agent: "relationship_map",
		Validate: func(o *relationshipMapOutput) error {
			for i := range o.Links {
				link := &o.Links[i]
				link.Label = strings.TrimSpace(link.Label)
				switch {
				case !names[link.CharacterA] || !names[link.CharacterB]:
					return fmt.Errorf("links[%d] uses a name that is not in the input: %q, %q", i, link.CharacterA, link.CharacterB)
				case link.CharacterA == link.CharacterB:
					return fmt.Errorf("links[%d] relates a character to itself", i)
				case link.Label == "" || utf8.RuneCountInString(link.Label) > relationshipLabelMax:
					return fmt.Errorf("links[%d].label must be 1-4 words", i)
				}
			}
			return nil
		},
	})
	if err != nil {
		return nil, fmt.Errorf("label relationships: %w", err)
	}
	return out.Links, nil
}
