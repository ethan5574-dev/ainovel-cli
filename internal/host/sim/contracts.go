package sim

import (
	"github.com/voocel/agentcore/schema"
	"github.com/voocel/ainovel-cli/internal/llmcontract"
)

func textList(description string) map[string]any {
	return schema.Array(description, schema.String(description))
}

var sourceReportContract = llmcontract.Contract{
	Name:        "simulation_source_report",
	Description: "Extract reusable writing techniques from a single corpus sample without copying prose",
	Schema: schema.Object(
		schema.Property("title", llmcontract.Nullable(schema.String("Optional title; null if indeterminate"))).Required(),
		schema.Property("summary", schema.String("Summary of the sample text's craft value")).Required(),
		schema.Property("style_observations", textList("Observations on narrative perspective, sentence structure, and prose texture")).Required(),
		schema.Property("common_words", textList("Categories of high-frequency words, imagery, and transitions")).Required(),
		schema.Property("plot_patterns", textList("Patterns of plot progression, twists, and conflict escalation")).Required(),
		schema.Property("hook_patterns", textList("Opening, chapter-end, and information-gap hook patterns")).Required(),
		schema.Property("pacing_notes", textList("Scene density and information-release pacing")).Required(),
		schema.Property("reader_appeal", textList("Methods that keep readers engaged")).Required(),
		schema.Property("reusable_techniques", textList("Structural techniques that can be adapted")).Required(),
		schema.Property("warnings", textList("Copying and imitation risks that must be avoided")).Required(),
	),
}

var synthesisContract = llmcontract.Contract{
	Name:        "simulation_synthesis",
	Description: "Synthesize existing profile and corpus reports into an actionable style imitation profile",
	Schema: schema.Object(
		schema.Property("style", schema.Object(
			schema.Property("narrative_voice", textList("Narrative person, distance, and information control")).Required(),
			schema.Property("sentence_rhythm", textList("Sentence rhythm")).Required(),
			schema.Property("prose_texture", textList("Prose texture")).Required(),
			schema.Property("perspective", textList("Perspective rules")).Required(),
			schema.Property("mood", textList("Emotional tone")).Required(),
			schema.Property("do_not_copy", textList("Content forbidden to copy")).Required(),
		)).Required(),
		schema.Property("lexicon", schema.Object(
			schema.Property("common_words", textList("Common word categories")).Required(),
			schema.Property("emotion_words", textList("Emotion word categories")).Required(),
			schema.Property("scene_words", textList("Scene word categories")).Required(),
			schema.Property("transition_words", textList("Transition word categories")).Required(),
			schema.Property("signature_phrases", textList("Abstracted voice traits without original sentences")).Required(),
		)).Required(),
		schema.Property("plot_design", schema.Object(
			schema.Property("opening_patterns", textList("Opening patterns")).Required(),
			schema.Property("escalation_patterns", textList("Conflict escalation patterns")).Required(),
			schema.Property("turning_point_patterns", textList("Turning point designs")).Required(),
			schema.Property("payoff_patterns", textList("Setup and payoff patterns")).Required(),
		)).Required(),
		schema.Property("hook_design", schema.Object(
			schema.Property("hook_types", textList("Hook types")).Required(),
			schema.Property("placement", textList("Hook placement")).Required(),
			schema.Property("cliffhanger_patterns", textList("Cliffhanger patterns")).Required(),
			schema.Property("payoff_rules", textList("Hook payoff rules")).Required(),
		)).Required(),
		schema.Property("pacing_density", schema.Object(
			schema.Property("scene_density", textList("Information density per scene")).Required(),
			schema.Property("information_release", textList("Information release pacing")).Required(),
			schema.Property("dialogue_action_ratio", textList("Dialogue, action, and interiority ratio")).Required(),
			schema.Property("compression_rules", textList("Expansion and compression rules")).Required(),
		)).Required(),
		schema.Property("reader_engagement", schema.Object(
			schema.Property("methods", textList("Reader engagement methods")).Required(),
			schema.Property("emotional_drivers", textList("Emotional drivers")).Required(),
			schema.Property("progression_rewards", textList("Milestone progression rewards")).Required(),
			schema.Property("anti_patterns", textList("Anti-patterns that weaken appeal")).Required(),
		)).Required(),
		schema.Property("role_guidance", schema.Object(
			schema.Property("architect", textList("Rules for Architect using the profile")).Required(),
			schema.Property("writer", textList("Rules for Writer adapting without copying")).Required(),
			schema.Property("editor", textList("Rules for Editor checking direction and plagiarism risk")).Required(),
		)).Required(),
	),
}
