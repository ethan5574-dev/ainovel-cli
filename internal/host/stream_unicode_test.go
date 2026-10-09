package host

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestStreamingUnicodeAcrossEveryByteBoundary(t *testing.T) {
	input := `{"content":"Tiếng Việt 日本語 \ud83d\ude80\n**đẹp**"}`
	want := "Tiếng Việt 日本語 🚀\n**đẹp**"
	for split := 1; split < len(input); split++ {
		extractor := newToolExtractor("draft_chapter")
		first := extractor.Feed(input[:split])
		second := extractor.Feed(input[split:])
		if !utf8.ValidString(first) || !utf8.ValidString(second) {
			t.Fatalf("invalid UTF-8 at split %d", split)
		}
		if got := strings.TrimSuffix(first+second, "\n"); got != want {
			t.Fatalf("split %d: got %q, want %q", split, got, want)
		}
	}
}
