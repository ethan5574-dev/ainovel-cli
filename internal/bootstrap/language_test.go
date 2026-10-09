package bootstrap

import (
	"strings"
	"testing"
)

func TestLanguageConfigRoundTripAndOverride(t *testing.T) {
	base := Config{Language: "en"}
	merged := mergeConfig(base, Config{Language: "vi"})
	if merged.Language != "vi" {
		t.Fatal("project language must override global language")
	}
	if err := ValidateLanguage("vi"); err != nil {
		t.Fatal(err)
	}
	if err := ValidateLanguage("invalid"); err == nil {
		t.Fatal("unknown language accepted")
	}
	if !strings.Contains(LanguageInstruction(merged.Language), "Vietnamese") {
		t.Fatal("missing explicit Vietnamese instruction")
	}
	if !strings.Contains(LanguageInstruction("auto"), "original creative brief") {
		t.Fatal("auto must follow original brief, not internal tools")
	}
}
