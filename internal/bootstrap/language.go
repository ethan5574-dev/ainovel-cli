package bootstrap

import (
	"fmt"
	"strings"
)

// LanguageInstruction is independent of the language used by internal tools and prompts.
func LanguageInstruction(language string) string {
	if language == "" || language == "auto" {
		return "Output language: Follow the language explicitly requested in the user's original creative brief; otherwise use the language of that brief. Apply it consistently to prose, dialogue, book/chapter titles, synopsis, planning and summaries. Internal instructions, tool messages and examples in another language are NOT a request to change the story's language. Preserve JSON keys, tool names and protocol tags unchanged."
	}
	names := map[string]string{"vi": "Vietnamese", "en": "English", "zh": "Chinese", "ja": "Japanese", "ko": "Korean", "fr": "French", "de": "German", "es": "Spanish"}
	name := names[language]
	if name == "" {
		name = language
	}
	return fmt.Sprintf("Output language: Write all reader-facing prose, dialogue, book/chapter titles, synopsis, planning, summaries and conversational replies in %s. This explicit setting takes priority over the language of internal instructions, tool messages and examples. Do not switch languages or copy untranslated examples. Preserve JSON keys, enum values, tool names and protocol tags unchanged.", name)
}

func ValidateLanguage(language string) error {
	switch strings.TrimSpace(language) {
	case "", "auto", "vi", "en", "zh", "ja", "ko", "fr", "de", "es":
		return nil
	default:
		return fmt.Errorf("unsupported output language %q", language)
	}
}
