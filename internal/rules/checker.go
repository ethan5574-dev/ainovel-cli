package rules

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// Check runs deterministic mechanical checks on chapter text against structured user rules.
// Returns facts only (never blocks flow).
func Check(text string, s Structured) []Violation {
	if s.IsEmpty() {
		return nil
	}

	var violations []Violation
	violations = appendForbiddenChars(violations, text, s.ForbiddenChars)
	normLower := normalizeForMatch(text)
	violations = appendForbiddenPhrases(violations, normLower, s.ForbiddenPhrases)
	violations = appendFatigueWords(violations, normLower, s.FatigueWords)
	return violations
}

var apostropheReplacer = strings.NewReplacer(
	"\u2019", "'", // right single quotation mark (curly apostrophe)
	"\u2018", "'", // left single quotation mark
	"\u02bc", "'", // modifier letter apostrophe
)

func normalizeForMatch(s string) string {
	return apostropheReplacer.Replace(strings.ToLower(norm.NFC.String(s)))
}

func isWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.Is(unicode.Mn, r)
}

func containsHan(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

// countRuleMatches counts matches in pre-normalized lowercased NFC text.
// Targets containing Han characters use literal substring matching; all other targets
// require Unicode word boundaries (letters, digits, and combining marks).
func countRuleMatches(normLowerText, rawTarget string) int {
	target := normalizeForMatch(strings.TrimSpace(rawTarget))
	if target == "" {
		return 0
	}
	if containsHan(target) {
		return strings.Count(normLowerText, target)
	}

	firstRune, _ := utf8.DecodeRuneInString(target)
	lastRune, _ := utf8.DecodeLastRuneInString(target)
	checkLeft := isWordRune(firstRune)
	checkRight := isWordRune(lastRune)

	count := 0
	offset := 0
	for offset <= len(normLowerText)-len(target) {
		rel := strings.Index(normLowerText[offset:], target)
		if rel < 0 {
			break
		}
		start := offset + rel
		end := start + len(target)

		leftOK := !checkLeft || start == 0
		if !leftOK {
			prev, _ := utf8.DecodeLastRuneInString(normLowerText[:start])
			leftOK = !isWordRune(prev)
		}
		rightOK := !checkRight || end == len(normLowerText)
		if !rightOK {
			next, _ := utf8.DecodeRuneInString(normLowerText[end:])
			rightOK = !isWordRune(next)
		}

		if leftOK && rightOK {
			count++
			offset = end
			continue
		}
		_, size := utf8.DecodeRuneInString(normLowerText[start:])
		offset = start + size
	}
	return count
}

// forbidden_chars: literal occurrence >= 1 reports an error.
func appendForbiddenChars(vs []Violation, text string, list []string) []Violation {
	for _, ch := range list {
		if ch == "" {
			continue
		}
		n := strings.Count(text, ch)
		if n == 0 {
			continue
		}
		vs = append(vs, Violation{
			Rule:     "forbidden_chars",
			Target:   ch,
			Actual:   n,
			Severity: SeverityError,
		})
	}
	return vs
}

// forbidden_phrases: occurrence >= 1 reports an error.
func appendForbiddenPhrases(vs []Violation, normLowerText string, list []string) []Violation {
	for _, ph := range list {
		if strings.TrimSpace(ph) == "" {
			continue
		}
		n := countRuleMatches(normLowerText, ph)
		if n == 0 {
			continue
		}
		vs = append(vs, Violation{
			Rule:     "forbidden_phrases",
			Target:   ph,
			Actual:   n,
			Severity: SeverityError,
		})
	}
	return vs
}

// fatigue_words: occurrence strictly greater than limit reports a warning.
func appendFatigueWords(vs []Violation, normLowerText string, m map[string]int) []Violation {
	for word, limit := range m {
		if strings.TrimSpace(word) == "" || limit <= 0 {
			continue
		}
		n := countRuleMatches(normLowerText, word)
		if n <= limit {
			continue
		}
		vs = append(vs, Violation{
			Rule:     "fatigue_words",
			Target:   word,
			Limit:    limit,
			Actual:   n,
			Severity: SeverityWarning,
		})
	}
	return vs
}
