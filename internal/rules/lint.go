package rules

import (
	"strings"
	"unicode"
)

// Lint performs built-in mechanical residue checks independent of user rules.
// Returns facts only (never blocks flow):
//   - markdown_residue: bold "**" in body, or "#" heading lines after the first non-empty line
//   - han_fragments: stray Han character runs mixed into non-CJK prose (< 30% of letters)
func Lint(text string) []Violation {
	var vs []Violation
	vs = appendMarkdownResidue(vs, text)
	vs = appendHanFragments(vs, text)
	return vs
}

func appendMarkdownResidue(vs []Violation, text string) []Violation {
	if n := strings.Count(text, "**"); n > 0 {
		vs = append(vs, Violation{
			Rule:     "markdown_residue",
			Target:   "**",
			Actual:   n,
			Severity: SeverityWarning,
		})
	}
	headings := 0
	seenContent := false
	for line := range strings.SplitSeq(text, "\n") {
		t := strings.TrimSpace(line)
		if t == "" {
			continue
		}
		// The first non-empty line's # heading is valid for chapter files.
		first := !seenContent
		seenContent = true
		if !first && strings.HasPrefix(t, "#") {
			headings++
		}
	}
	if headings > 0 {
		vs = append(vs, Violation{
			Rule:     "markdown_residue",
			Target:   "#",
			Actual:   headings,
			Severity: SeverityWarning,
		})
	}
	return vs
}

const hanLeakRatioThreshold = 0.30

// appendHanFragments flags contiguous Han runs when Han letters make up strictly less
// than 30% of total letters, avoiding false positives on Chinese or Japanese books.
func appendHanFragments(vs []Violation, text string) []Violation {
	totalLetters := 0
	hanLetters := 0
	var fragments []string
	var cur strings.Builder

	flush := func() {
		if cur.Len() > 0 {
			fragments = append(fragments, cur.String())
			cur.Reset()
		}
	}

	for _, r := range text {
		if unicode.IsLetter(r) {
			totalLetters++
			if unicode.Is(unicode.Han, r) {
				hanLetters++
				cur.WriteRune(r)
				continue
			}
		}
		flush()
	}
	flush()

	if hanLetters == 0 || totalLetters == 0 || float64(hanLetters)/float64(totalLetters) >= hanLeakRatioThreshold {
		return vs
	}

	seen := make(map[string]struct{}, len(fragments))
	var examples []string
	for _, f := range fragments {
		if _, ok := seen[f]; ok {
			continue
		}
		seen[f] = struct{}{}
		if len(examples) < 3 {
			examples = append(examples, f)
		}
	}
	return append(vs, Violation{
		Rule:     "han_fragments",
		Target:   strings.Join(examples, ", "),
		Actual:   len(fragments),
		Severity: SeverityWarning,
	})
}
