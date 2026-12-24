// Package stylestat computes whole-book deterministic style statistics as pure facts.
// Compute serves offline evaluation; Tracker maintains the exact same stats incrementally.
package stylestat

import (
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"

	"github.com/voocel/ainovel-cli/internal/utils"
)

// minChapters skips stats when sample size is too small to be meaningful.
const minChapters = 5

// phraseWindow limits repeated phrase mining to the most recent N chapters.
const phraseWindow = 20

// shortEndingWords treats a closing line with at most this many words as a short ending.
const shortEndingWords = 12

// Input supplies chapter texts in ascending chapter order.
type Input struct {
	Chapters  []string
	Titles    []string // First non-empty line of completed chapters; falls back to summary title.
	Stopwords []string // Character names and aliases skipped during phrase mining.
}

// Stats holds deterministic style statistics across the book.
type Stats struct {
	Chapters          int            `json:"chapters"`
	Patterns          []PatternStat  `json:"patterns,omitempty"`
	TopPhrases        []PhraseStat   `json:"top_phrases,omitempty"`
	RepeatedSentences []SentenceStat `json:"repeated_sentences,omitempty"`
	Ending            EndingStat     `json:"ending"`
	OpeningTimeRate   float64        `json:"opening_time_rate"`
	TitleFormats      *TitleStat     `json:"title_formats,omitempty"`
}

// PatternStat counts occurrences of a sentence-level style pattern across the book.
type PatternStat struct {
	Name       string  `json:"name"`
	Total      int     `json:"total"`
	PerChapter float64 `json:"per_chapter"`
}

// PhraseStat holds a recurring 3–5 word phrase in the recent phraseWindow chapters.
type PhraseStat struct {
	Text     string `json:"text"`
	Count    int    `json:"count"`
	Chapters int    `json:"chapters"`
}

// SentenceStat holds a sentence (>= 6 words) repeated across >= 3 chapters.
type SentenceStat struct {
	Text     string `json:"text"`
	Chapters int    `json:"chapters"`
	Count    int    `json:"count"`
}

// EndingStat summarizes closing line length in words.
type EndingStat struct {
	ShortRatio  float64 `json:"short_ratio"`
	MedianWords int     `json:"median_words"`
}

// TitleStat counts mixed chapter-number prefix usage across chapter titles.
type TitleStat struct {
	WithPrefix    int `json:"with_prefix"`
	WithoutPrefix int `json:"without_prefix"`
}

// patternDef defines a single style tic matcher. countFn overrides re when custom boundary scanning is needed.
type patternDef struct {
	name    string
	re      *regexp.Regexp
	countFn func(string) int
}

// patternDefs defines combined Vietnamese and English sentence-level style tics.
var patternDefs = []patternDef{
	{name: "not_x_but_y", countFn: countNotXButY},
	{name: "beat_pause", re: regexp.MustCompile(`một (?:nhịp|lúc|lát|hồi|thoáng)|for a (?:moment|beat|second)`)},
	{name: "silence_beat", re: regexp.MustCompile(`im lặng|không nói gì|không trả lời|không đáp|không ai nói|fell silent|said nothing|in silence|didn't answer`)},
	{name: "simile_hedge", re: regexp.MustCompile(`như thể|tựa như|giống như|hệt như|như một|as if|as though|seemed like|like a`)},
	{name: "thought_filter", re: regexp.MustCompile(`cảm thấy|nhận ra|thầm nghĩ|nghĩ thầm|felt like|realized that|thought to (?:himself|herself|themselves)`)},
	{name: "gesture_tic", re: regexp.MustCompile(`gật đầu|lắc đầu|cúi xuống|ngẩng lên|quay lại|nhìn xuống|nodded|shook (?:his|her|their) head|looked down|looked up|turned around`)},
}

var apostropheReplacer = strings.NewReplacer(
	"\u2019", "'", // right single quotation mark (curly apostrophe)
	"\u2018", "'", // left single quotation mark
	"\u02bc", "'", // modifier letter apostrophe
)

func normalizeForMatch(s string) string {
	return apostropheReplacer.Replace(strings.ToLower(norm.NFC.String(s)))
}

var (
	// Whitelisted CJK punctuation: retained to split legacy Chinese chapters cleanly.
	sentenceSplit = regexp.MustCompile(`[.!?…\n。！？]+`)
	openingTimeRe = regexp.MustCompile(`(?:sáng sớm|buổi sáng|bình minh|rạng sáng|đêm qua|nửa đêm|cả đêm|tối hôm|chiều muộn|trời sáng|tỉnh dậy|thức dậy|ánh nắng|mưa sáng|hôm sau|sáng hôm sau|morning|dawn|midnight|night|woke up|sunrise|the next day|sunlight)`)
	// han-whitelist: detect legacy Chinese chapter headings
	titlePrefixRe = regexp.MustCompile(`(?i)^#{0,6}\s*(?:chương\s+\d+|chapter\s+\d+|第\s*[零〇一二三四五六七八九十百千万两\d]+\s*章)`)
)

// numberWords filters Vietnamese and English spelled-out numbers out of repeated phrases.
var numberWords = map[string]struct{}{
	// Vietnamese
	"không": {}, "một": {}, "hai": {}, "ba": {}, "bốn": {}, "năm": {}, "sáu": {}, "bảy": {}, "tám": {}, "chín": {},
	"mười": {}, "mươi": {}, "mốt": {}, "lăm": {}, "trăm": {}, "ngàn": {}, "nghìn": {}, "lẻ": {}, "linh": {},
	"phần": {}, "phân": {}, "mét": {},
	// English
	"zero": {}, "one": {}, "two": {}, "three": {}, "four": {}, "five": {}, "six": {}, "seven": {}, "eight": {}, "nine": {},
	"ten": {}, "hundred": {}, "thousand": {},
}

// edgeStopwords skips n-grams starting or ending on common function words.
// Directional particles (lên, xuống, ra, vào, lại) are intentionally excluded so
// physical gesture tics like "ngón tay lên" and "ngồi thẳng lên" are surfaced.
var edgeStopwords = map[string]struct{}{
	// Vietnamese
	"và": {}, "của": {}, "là": {}, "có": {}, "thì": {}, "mà": {}, "ở": {}, "tại": {}, "trong": {}, "ngoài": {},
	"trên": {}, "dưới": {}, "với": {}, "cho": {}, "để": {}, "từ": {}, "tới": {}, "đến": {}, "đi": {}, "rồi": {},
	"đã": {}, "đang": {}, "sẽ": {}, "cũng": {}, "còn": {}, "nữa": {}, "này": {}, "đó": {}, "kia": {}, "ấy": {},
	"những": {}, "các": {}, "cái": {}, "chiếc": {}, "con": {}, "người": {}, "cô": {}, "anh": {}, "chị": {}, "ông": {},
	"bà": {}, "em": {}, "tôi": {}, "nó": {}, "hắn": {}, "họ": {}, "mình": {}, "không": {}, "chưa": {}, "một": {},
	"như": {}, "bằng": {}, "theo": {}, "khi": {}, "nhưng": {}, "hay": {}, "hoặc": {}, "nên": {}, "vì": {}, "bị": {},
	"được": {},
	// English
	"the": {}, "a": {}, "an": {}, "and": {}, "or": {}, "but": {}, "of": {}, "to": {}, "in": {}, "on": {}, "at": {},
	"for": {}, "with": {}, "by": {}, "from": {}, "as": {}, "is": {}, "was": {}, "were": {}, "be": {}, "it": {},
	"this": {}, "that": {}, "he": {}, "she": {}, "they": {}, "his": {}, "her": {}, "their": {}, "i": {}, "you": {},
	"we": {}, "my": {}, "your": {},
}

// honorificTokens are ignored when collecting single-token proper-noun stopwords from character names/aliases.
var honorificTokens = map[string]struct{}{
	"ông": {}, "bà": {}, "anh": {}, "chị": {}, "cô": {}, "chú": {}, "bác": {}, "em": {},
	"đại": {}, "uý": {}, "úy": {}, "thượng": {}, "tá": {}, "sĩ": {}, "giáo": {}, "thầy": {},
	"mr": {}, "mrs": {}, "ms": {}, "dr": {}, "captain": {}, "officer": {},
}

// Compute calculates book-wide style stats; returns nil if fewer than minChapters chapters.
func Compute(in Input) *Stats {
	n := len(in.Chapters)
	if n < minChapters {
		return nil
	}

	s := &Stats{Chapters: n}
	totals := make([]int, len(patternDefs))
	for _, ch := range in.Chapters {
		lower := normalizeForMatch(ch)
		for i, def := range patternDefs {
			totals[i] += countPattern(lower, def)
		}
	}
	for i, total := range totals {
		if total == 0 {
			continue
		}
		s.Patterns = append(s.Patterns, PatternStat{
			Name:       patternDefs[i].name,
			Total:      total,
			PerChapter: round1(float64(total) / float64(n)),
		})
	}
	s.TopPhrases = minePhrases(recentWindow(in.Chapters), in.Stopwords)
	s.RepeatedSentences = repeatedSentences(in.Chapters)
	s.Ending = endingShape(in.Chapters)
	s.OpeningTimeRate = openingTimeRate(in.Chapters)
	s.TitleFormats = titleFormats(in.Titles)
	return s
}

func recentWindow(chapters []string) []string {
	if len(chapters) <= phraseWindow {
		return chapters
	}
	return chapters[len(chapters)-phraseWindow:]
}

func isWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.Is(unicode.Mn, r)
}

func hasWordBoundaries(s string, start, end int) bool {
	if start > 0 {
		prev, _ := utf8.DecodeLastRuneInString(s[:start])
		if isWordRune(prev) {
			return false
		}
	}
	if end < len(s) {
		next, _ := utf8.DecodeRuneInString(s[end:])
		if isWordRune(next) {
			return false
		}
	}
	return true
}

func countPattern(lowerNFC string, def patternDef) int {
	if def.countFn != nil {
		return def.countFn(lowerNFC)
	}
	return countPatternMatches(lowerNFC, def.re)
}

func countPatternMatches(lowerNFC string, re *regexp.Regexp) int {
	count := 0
	offset := 0
	for offset < len(lowerNFC) {
		loc := re.FindStringIndex(lowerNFC[offset:])
		if loc == nil {
			break
		}
		start := offset + loc[0]
		end := offset + loc[1]
		if hasWordBoundaries(lowerNFC, start, end) {
			count++
			offset = end
			continue
		}
		_, size := utf8.DecodeRuneInString(lowerNFC[start:])
		offset = start + size
	}
	return count
}

func isClauseBreak(r rune) bool {
	return r == '.' || r == '!' || r == '?' || r == '\n' || r == '…'
}

// sliceWithinClause returns the substring starting at from up to maxRunes runes,
// stopping immediately at any clause-breaking punctuation.
func sliceWithinClause(s string, from, maxRunes int) string {
	idx := from
	runes := 0
	for idx < len(s) && runes < maxRunes {
		r, size := utf8.DecodeRuneInString(s[idx:])
		if isClauseBreak(r) {
			break
		}
		idx += size
		runes++
	}
	return s[from:idx]
}

// countNotXButY scans Vietnamese "không phải ... mà" and English "not ... but"
// while continuing to search within the same clause when a candidate terminator
// fails word-boundary checks (e.g. "mà" inside "màu", or "but" inside "butter").
func countNotXButY(lowerNFC string) int {
	const (
		viStart    = "không phải"
		viTerm     = "mà"
		viMaxRunes = 40
		enStart    = "not"
		enTerm     = "but"
		enMaxRunes = 30
	)
	count := 0
	pos := 0
	for pos < len(lowerNFC) {
		viIdx := strings.Index(lowerNFC[pos:], viStart)
		enIdx := strings.Index(lowerNFC[pos:], enStart)
		if viIdx < 0 && enIdx < 0 {
			break
		}
		useVI := false
		start := 0
		if viIdx >= 0 && (enIdx < 0 || viIdx <= enIdx) {
			useVI = true
			start = pos + viIdx
		} else {
			start = pos + enIdx
		}

		if useVI {
			starterEnd := start + len(viStart)
			if !hasWordBoundaries(lowerNFC, start, starterEnd) {
				_, size := utf8.DecodeRuneInString(lowerNFC[start:])
				pos = start + size
				continue
			}
			window := sliceWithinClause(lowerNFC, starterEnd, viMaxRunes)
			search := 0
			matchedEnd := -1
			for search < len(window) {
				rel := strings.Index(window[search:], viTerm)
				if rel < 0 {
					break
				}
				candStart := starterEnd + search + rel
				candEnd := candStart + len(viTerm)
				if candStart > starterEnd && hasWordBoundaries(lowerNFC, candStart, candEnd) {
					matchedEnd = candEnd
					break
				}
				_, size := utf8.DecodeRuneInString(window[search+rel:])
				search += rel + size
			}
			if matchedEnd >= 0 {
				count++
				pos = matchedEnd
			} else {
				pos = starterEnd
			}
			continue
		}

		// English "not\s+...?\s+but"
		starterEnd := start + len(enStart)
		if !hasWordBoundaries(lowerNFC, start, starterEnd) || starterEnd >= len(lowerNFC) {
			_, size := utf8.DecodeRuneInString(lowerNFC[start:])
			pos = start + size
			continue
		}
		nextAfterNot, _ := utf8.DecodeRuneInString(lowerNFC[starterEnd:])
		if !unicode.IsSpace(nextAfterNot) || nextAfterNot == '\n' {
			pos = starterEnd
			continue
		}
		// Skip whitespace immediately after "not" and require at least 1 non-break rune before whitespace+"but".
		afterWS := starterEnd
		for afterWS < len(lowerNFC) {
			r, size := utf8.DecodeRuneInString(lowerNFC[afterWS:])
			if !unicode.IsSpace(r) || r == '\n' {
				break
			}
			afterWS += size
		}
		window := sliceWithinClause(lowerNFC, afterWS, enMaxRunes)
		search := 0
		matchedEnd := -1
		for search < len(window) {
			rel := strings.Index(window[search:], enTerm)
			if rel < 0 {
				break
			}
			candStart := afterWS + search + rel
			candEnd := candStart + len(enTerm)
			if candStart > afterWS {
				prev, _ := utf8.DecodeLastRuneInString(lowerNFC[:candStart])
				if unicode.IsSpace(prev) && hasWordBoundaries(lowerNFC, candStart, candEnd) {
					matchedEnd = candEnd
					break
				}
			}
			_, size := utf8.DecodeRuneInString(window[search+rel:])
			search += rel + size
		}
		if matchedEnd >= 0 {
			count++
			pos = matchedEnd
		} else {
			pos = starterEnd
		}
	}
	return count
}

func hasOpeningTime(text string) bool {
	fp := normalizeForMatch(firstParagraph(text))
	if fp == "" {
		return false
	}
	for _, loc := range openingTimeRe.FindAllStringIndex(fp, -1) {
		if hasWordBoundaries(fp, loc[0], loc[1]) {
			return true
		}
	}
	return false
}

func stripHeadingLines(text string) string {
	var b strings.Builder
	for line := range strings.SplitSeq(text, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "#") {
			b.WriteByte('\n')
			continue
		}
		b.WriteString(line)
		b.WriteByte('\n')
	}
	return b.String()
}

func splitWordSegments(text string) [][]string {
	var segments [][]string
	var cur []string
	var tok strings.Builder

	flushTok := func() {
		if tok.Len() > 0 {
			cur = append(cur, tok.String())
			tok.Reset()
		}
	}
	flushSeg := func() {
		flushTok()
		if len(cur) > 0 {
			segments = append(segments, cur)
			cur = nil
		}
	}

	for _, r := range text {
		if isWordRune(r) {
			tok.WriteRune(r)
			continue
		}
		if r == ' ' || r == '\t' {
			flushTok()
			continue
		}
		flushSeg()
	}
	flushSeg()
	return segments
}

func startsWithUpper(word string) bool {
	r, _ := utf8.DecodeRuneInString(word)
	return unicode.IsUpper(r)
}

func hasDigit(word string) bool {
	for _, r := range word {
		if unicode.IsDigit(r) {
			return true
		}
	}
	return false
}

func buildStopwordSets(stopwords []string) (phrases []string, properTokens map[string]struct{}) {
	properTokens = make(map[string]struct{})
	seenPhrase := make(map[string]struct{})
	for _, raw := range stopwords {
		cleaned := strings.TrimSpace(norm.NFC.String(raw))
		if cleaned == "" {
			continue
		}
		parts := strings.Fields(cleaned)
		if len(parts) == 0 {
			continue
		}
		lowerParts := make([]string, len(parts))
		for i, p := range parts {
			lp := strings.ToLower(p)
			lowerParts[i] = lp
			// Only collect single-word stopwords or capitalized tokens (excluding honorifics)
			// so lowercase descriptors like "người giữ bản đồ" do not suppress "tờ bản đồ".
			if len(parts) == 1 || startsWithUpper(p) {
				if _, isHon := honorificTokens[lp]; !isHon && len([]rune(lp)) >= 2 {
					properTokens[lp] = struct{}{}
				}
			}
		}
		if len(parts) >= 2 {
			phrase := strings.Join(lowerParts, " ")
			if _, ok := seenPhrase[phrase]; !ok {
				seenPhrase[phrase] = struct{}{}
				phrases = append(phrases, phrase)
			}
		}
	}
	return phrases, properTokens
}

func hitsStopword(phrase string, lowerTokens []string, stopPhrases []string, stopTokens map[string]struct{}) bool {
	for _, tok := range lowerTokens {
		if _, ok := stopTokens[tok]; ok {
			return true
		}
	}
	for _, sp := range stopPhrases {
		if idx := strings.Index(phrase, sp); idx >= 0 && hasWordBoundaries(phrase, idx, idx+len(sp)) {
			return true
		}
	}
	return false
}

// minePhrases extracts recurring 3–5 word phrases in the recent window.
func minePhrases(chapters []string, stopwords []string) []PhraseStat {
	n := len(chapters)
	if n == 0 {
		return nil
	}
	minCount := max(8, n/2)
	minChaptersHit := max(3, n/4)

	bodies := make([]string, n)
	capCount := make(map[string]int)
	lowCount := make(map[string]int)
	for i, ch := range chapters {
		body := stripHeadingLines(norm.NFC.String(ch))
		bodies[i] = body
		for _, seg := range splitWordSegments(body) {
			// Skip index 0 of each segment so sentence-initial capitalization does not skew counts.
			for j := 1; j < len(seg); j++ {
				w := seg[j]
				lw := strings.ToLower(w)
				if startsWithUpper(w) {
					capCount[lw]++
				} else {
					lowCount[lw]++
				}
			}
		}
	}

	stopPhrases, stopTokens := buildStopwordSets(stopwords)
	counts := make(map[string]int)
	chapSets := make(map[string]map[int]struct{})

	for ci, body := range bodies {
		for _, seg := range splitWordSegments(body) {
			for size := 3; size <= 5; size++ {
				for j := 0; j+size <= len(seg); j++ {
					gram := seg[j : j+size]
					// Skip n-grams containing any capitalized word after position 0.
					hasMidUpper := false
					for _, w := range gram[1:] {
						if startsWithUpper(w) {
							hasMidUpper = true
							break
						}
					}
					if hasMidUpper {
						continue
					}
					lower := make([]string, size)
					skip := false
					for k, w := range gram {
						lw := strings.ToLower(w)
						if hasDigit(lw) {
							skip = true
							break
						}
						if _, isNum := numberWords[lw]; isNum {
							skip = true
							break
						}
						lower[k] = lw
					}
					if skip {
						continue
					}
					if _, isEdge := edgeStopwords[lower[0]]; isEdge {
						continue
					}
					if _, isEdge := edgeStopwords[lower[size-1]]; isEdge {
						continue
					}
					if startsWithUpper(gram[0]) && capCount[lower[0]] > lowCount[lower[0]] {
						continue
					}
					phrase := strings.Join(lower, " ")
					if hitsStopword(phrase, lower, stopPhrases, stopTokens) {
						continue
					}
					counts[phrase]++
					cs := chapSets[phrase]
					if cs == nil {
						cs = make(map[int]struct{})
						chapSets[phrase] = cs
					}
					cs[ci] = struct{}{}
				}
			}
		}
	}

	type cand struct {
		text     string
		count    int
		chapters int
	}
	var cands []cand
	for text, count := range counts {
		chHit := len(chapSets[text])
		if count < minCount || chHit < minChaptersHit {
			continue
		}
		cands = append(cands, cand{text: text, count: count, chapters: chHit})
	}
	sort.Slice(cands, func(i, j int) bool {
		if cands[i].chapters != cands[j].chapters {
			return cands[i].chapters > cands[j].chapters
		}
		if cands[i].count != cands[j].count {
			return cands[i].count > cands[j].count
		}
		if len(cands[i].text) != len(cands[j].text) {
			return len(cands[i].text) > len(cands[j].text)
		}
		return cands[i].text < cands[j].text
	})

	var out []PhraseStat
	for _, c := range cands {
		if len(out) >= 12 {
			break
		}
		dup := false
		for _, picked := range out {
			if strings.Contains(picked.Text, c.text) || strings.Contains(c.text, picked.Text) {
				dup = true
				break
			}
		}
		if !dup {
			out = append(out, PhraseStat{Text: c.text, Count: c.count, Chapters: c.chapters})
		}
	}
	return out
}

// repeatedSentences finds normalized sentences (>= 6 words) appearing in >= 3 chapters.
func repeatedSentences(chapters []string) []SentenceStat {
	type rec struct {
		count    int
		chapters map[int]struct{}
	}
	seen := make(map[string]*rec)
	for ci, text := range chapters {
		for sent, count := range chapterSentenceCounts(text) {
			r := seen[sent]
			if r == nil {
				r = &rec{chapters: make(map[int]struct{})}
				seen[sent] = r
			}
			r.count += count
			r.chapters[ci] = struct{}{}
		}
	}
	var out []SentenceStat
	for sent, r := range seen {
		if len(r.chapters) < 3 {
			continue
		}
		out = append(out, SentenceStat{
			Text:     utils.TruncateRunes(sent, 80),
			Chapters: len(r.chapters),
			Count:    r.count,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Text < out[j].Text
	})
	if len(out) > 5 {
		out = out[:5]
	}
	return out
}

func normalizeSentence(sentence string) string {
	// Whitelisted CJK quote marks retained for legacy Chinese chapters.
	s := strings.Trim(strings.TrimSpace(sentence), `"“”‘’'—-「」『』`)
	s = apostropheReplacer.Replace(strings.ToLower(s))
	return strings.Join(strings.Fields(s), " ")
}

func countWords(s string) int {
	return len(strings.Fields(norm.NFC.String(s)))
}

func endingShape(chapters []string) EndingStat {
	var lengths []int
	short := 0
	for _, text := range chapters {
		line := lastNonEmptyLine(text)
		if line == "" {
			continue
		}
		n := countWords(line)
		lengths = append(lengths, n)
		if n <= shortEndingWords {
			short++
		}
	}
	if len(lengths) == 0 {
		return EndingStat{}
	}
	sort.Ints(lengths)
	return EndingStat{
		ShortRatio:  round2(float64(short) / float64(len(lengths))),
		MedianWords: lengths[len(lengths)/2],
	}
}

func openingTimeRate(chapters []string) float64 {
	hit := 0
	for _, text := range chapters {
		if hasOpeningTime(text) {
			hit++
		}
	}
	return round2(float64(hit) / float64(len(chapters)))
}

func titleFormats(titles []string) *TitleStat {
	if len(titles) == 0 {
		return nil
	}
	t := &TitleStat{}
	for _, title := range titles {
		title = strings.TrimSpace(norm.NFC.String(title))
		if title == "" {
			continue
		}
		if titlePrefixRe.MatchString(title) {
			t.WithPrefix++
		} else {
			t.WithoutPrefix++
		}
	}
	if t.WithPrefix == 0 || t.WithoutPrefix == 0 {
		return nil
	}
	return t
}

func lastNonEmptyLine(text string) string {
	lines := strings.Split(text, "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return line
		}
	}
	return ""
}

func firstParagraph(text string) string {
	for line := range strings.SplitSeq(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		return line
	}
	return ""
}

func round1(f float64) float64 { return float64(int(f*10+0.5)) / 10 }
func round2(f float64) float64 { return float64(int(f*100+0.5)) / 100 }
