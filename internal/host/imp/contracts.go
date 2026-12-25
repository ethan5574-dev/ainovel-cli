package imp

import (
	"github.com/voocel/agentcore/schema"
	"github.com/voocel/ainovel-cli/internal/domain"
	"github.com/voocel/ainovel-cli/internal/llmcontract"
)

func nullableString(description string) map[string]any {
	return llmcontract.Nullable(schema.String(description))
}

func stringList(description string) map[string]any {
	return schema.Array(description, schema.String(description))
}

var segmentContract = llmcontract.Contract{
	Name:        "import_segment",
	Description: "Identify chapter, volume/part, and front/back matter boundaries in imported text",
	Schema: schema.Object(
		schema.Property("boundaries", schema.Array("Boundaries ordered as they appear in the source text", schema.Object(
			schema.Property("unit_id", schema.String("unit id within the owned range")).Required(),
			schema.Property("anchor", nullableString("Exact source snippet when one unit has multiple boundaries; otherwise null")).Required(),
			schema.Property("kind", schema.Enum("Boundary kind", kindChapter, kindGroup, kindFrontMatter, kindBackMatter)).Required(),
			schema.Property("title", nullableString("Exact title text; null if absent")).Required(),
			schema.Property("uncertain", schema.Bool("Whether user confirmation is required")).Required(),
			schema.Property("reason", nullableString("Reason for uncertainty; null if not needed")).Required(),
		))).Required(),
	),
}

var analysisContract = llmcontract.Contract{
	Name:        "import_chapter_analysis",
	Description: "Extract traceable story facts for consecutive chapters",
	Schema: schema.Object(
		schema.Property("chapters", schema.Array("Per-chapter facts matching the input chapter order", chapterFactsSchema())).Required(),
	),
}

func chapterFactsSchema() map[string]any {
	characterEvidence := schema.Object(
		schema.Property("chapter", schema.Int("Chapter where evidence appears")).Required(),
		schema.Property("name", schema.String("Character name")).Required(),
		schema.Property("note", nullableString("Character fact; null if none")).Required(),
	)
	worldEvidence := schema.Object(
		schema.Property("chapter", schema.Int("Chapter where evidence appears")).Required(),
		schema.Property("category", nullableString("World fact category; null if uncategorized")).Required(),
		schema.Property("fact", schema.String("World fact explicitly revealed in the prose")).Required(),
	)
	timelineEvent := schema.Object(
		schema.Property("chapter", schema.Int("Chapter number")).Required(),
		schema.Property("time", schema.String("In-story time")).Required(),
		schema.Property("event", schema.String("Event")).Required(),
		schema.Property("characters", stringList("Involved characters")).Required(),
	)
	foreshadow := schema.Object(
		schema.Property("id", schema.String("Reuse foreshadowing ID from the ledger")).Required(),
		schema.Property("action", schema.Enum("Foreshadowing action", "plant", "advance", "resolve")).Required(),
		schema.Property("description", nullableString("Description required for plant; null otherwise")).Required(),
	)
	relationship := schema.Object(
		schema.Property("character_a", schema.String("Character A")).Required(),
		schema.Property("character_b", schema.String("Character B")).Required(),
		schema.Property("label", schema.String("Who they are to each other in 1-4 words, in the story language; not an event")).Required(),
		schema.Property("relation", schema.String("Relationship change")).Required(),
		schema.Property("chapter", schema.Int("Chapter number")).Required(),
	)
	stateChange := schema.Object(
		schema.Property("chapter", schema.Int("Chapter number")).Required(),
		schema.Property("entity", schema.String("Character or entity")).Required(),
		schema.Property("field", schema.String("Changed attribute")).Required(),
		schema.Property("old_value", nullableString("Previous value; null on first appearance")).Required(),
		schema.Property("new_value", schema.String("New value")).Required(),
		schema.Property("reason", nullableString("Reason for change; null if unstated")).Required(),
	)
	return schema.Object(
		schema.Property("chapter", schema.Int("Chapter number")).Required(),
		schema.Property("title", schema.String("Chapter title")).Required(),
		schema.Property("summary", schema.String("Chapter summary")).Required(),
		schema.Property("key_events", stringList("Key events")).Required(),
		schema.Property("core_event", schema.String("Most important event in this chapter")).Required(),
		schema.Property("hook", nullableString("End-of-chapter hook; null if none")).Required(),
		schema.Property("scenes", stringList("Scene sequence")).Required(),
		schema.Property("characters", stringList("Appearing characters")).Required(),
		schema.Property("character_evidence", schema.Array("Character evidence", characterEvidence)).Required(),
		schema.Property("world_evidence", schema.Array("World fact evidence", worldEvidence)).Required(),
		schema.Property("timeline_events", schema.Array("Timeline events", timelineEvent)).Required(),
		schema.Property("foreshadow_updates", schema.Array("Foreshadowing updates", foreshadow)).Required(),
		schema.Property("relationship_changes", schema.Array("Relationship changes", relationship)).Required(),
		schema.Property("state_changes", schema.Array("State changes", stateChange)).Required(),
		schema.Property("hook_type", schema.Enum("End-of-chapter hook type", domain.HookTypes()...)).Required(),
		schema.Property("dominant_strand", schema.Enum("Dominant narrative strand", domain.DominantStrands()...)).Required(),
	)
}

var rangeContract = llmcontract.Contract{
	Name:        "import_range_digest",
	Description: "Summarize plot and facts across a contiguous range of chapters",
	Schema: schema.Object(
		schema.Property("start_chapter", schema.Int("First chapter in range")).Required(),
		schema.Property("end_chapter", schema.Int("Last chapter in range")).Required(),
		schema.Property("plot", schema.String("Main plot progression across chapters")).Required(),
		schema.Property("characters", stringList("Characters with meaningful progression")).Required(),
		schema.Property("world_facts", stringList("Established world facts")).Required(),
		schema.Property("opened_threads", stringList("Long-running threads opened in this range")).Required(),
		schema.Property("resolved_threads", stringList("Long-running threads resolved in this range")).Required(),
	),
}

var synthesisContract = llmcontract.Contract{
	Name:        "import_book_synthesis",
	Description: "Synthesize whole-book facts and produce contiguous volume/arc ranges",
	Schema: schema.Object(
		schema.Property("title", nullableString("Official title established by the prose; null if uncertain")).Required(),
		schema.Property("synopsis", schema.String("Spoiler-free reader-facing synopsis")).Required(),
		schema.Property("premise", schema.String("Markdown description of the story premise")).Required(),
		schema.Property("characters", schema.Array("Main characters", schema.Object(
			schema.Property("name", schema.String("Character name")).Required(),
			schema.Property("aliases", stringList("Aliases and titles")).Required(),
			schema.Property("role", schema.String("Narrative role")).Required(),
			schema.Property("description", schema.String("Character description")).Required(),
			schema.Property("arc", schema.String("Character arc")).Required(),
			schema.Property("traits", stringList("Character traits")).Required(),
			schema.Property("tier", nullableString("Character tier; null if indeterminate")).Required(),
		))).Required(),
		schema.Property("world_rules", schema.Array("World rules established by the prose", schema.Object(
			schema.Property("category", schema.String("Rule category")).Required(),
			schema.Property("rule", schema.String("Rule description")).Required(),
			schema.Property("boundary", schema.String("Inviolable boundary")).Required(),
		))).Required(),
		schema.Property("structure", schema.Array("Contiguous chapter ranges for volumes and arcs", schema.Object(
			schema.Property("title", schema.String("Volume title")).Required(),
			schema.Property("theme", schema.String("Volume core conflict or theme")).Required(),
			schema.Property("arcs", schema.Array("Story arcs within the volume", schema.Object(
				schema.Property("title", schema.String("Arc title")).Required(),
				schema.Property("goal", schema.String("Arc goal")).Required(),
				schema.Property("start_chapter", schema.Int("Start chapter")).Required(),
				schema.Property("end_chapter", schema.Int("End chapter")).Required(),
			))).Required(),
		))).Required(),
		schema.Property("compass", schema.Object(
			schema.Property("ending_direction", schema.String("Ending direction")).Required(),
			schema.Property("open_threads", stringList("Long-running threads still open")).Required(),
			schema.Property("estimated_scale", nullableString("Approximate scale; null if indeterminate")).Required(),
			schema.Property("last_updated", llmcontract.Nullable(schema.Int("Latest chapter referenced; null if unnecessary"))).Required(),
		)).Required(),
		schema.Property("planning_tier", schema.Enum("Planning tier", "short", "mid", "long")).Required(),
		schema.Property("story_status", schema.Enum("Whether the story is concluded", storyOpen, storyClosed, storyUncertain)).Required(),
		schema.Property("status_reason", nullableString("Reason for status determination")).Required(),
	),
}
