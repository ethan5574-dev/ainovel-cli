package domain

import (
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// ReviewInterval is the global review interval (triggered every N chapters).
const ReviewInterval = 5

// ShouldReview determines whether a global review is needed based on the number of completed chapters (short/medium story mode).
func ShouldReview(completedCount int) (bool, string) {
	if completedCount > 0 && completedCount%ReviewInterval == 0 {
		return true, fmt.Sprintf("Completed %d chapters, triggering global review", completedCount)
	}
	return false, ""
}

// ShouldArcReview determines whether an arc-level/volume-level review is needed in long-form mode.
func ShouldArcReview(isArcEnd, isVolumeEnd bool, volume, arc int) (bool, string) {
	if isVolumeEnd {
		return true, fmt.Sprintf("Volume %d Arc %d ended (Volume end), triggering arc+volume review", volume, arc)
	}
	if isArcEnd {
		return true, fmt.Sprintf("Volume %d Arc %d ended, triggering arc review", volume, arc)
	}
	return false, ""
}

// WordCount counts the number of runes in a string.
func WordCount(content string) int {
	return utf8.RuneCountInString(content)
}

// chapterHeadingRe matches chapter heading lines starting with Chapter N, Chương N, or legacy 第 N 章 (optional Markdown hashes).
// han-whitelist: detect legacy Chinese chapter headings
var chapterHeadingRe = regexp.MustCompile(`(?i)^(#{1,6}\s*)?(?:chapter\s+\d+|chương\s+\d+|第\s*[0-9零〇一二三四五六七八九十百千两]+\s*章)`)

// ChapterBody strips a leading chapter heading line from content.
// Writers emit inconsistent heading formats ("Chapter N Title", "第N章《Title》", "# Title", or bare title);
// canonical chapter numbering and title are formatted by ChapterText.
func ChapterBody(content, title string) string {
	content = strings.TrimLeft(content, "\r\n")
	first, rest, _ := strings.Cut(content, "\n")
	first = strings.TrimSpace(first)
	bare := strings.Trim(strings.TrimSpace(strings.TrimLeft(first, "#")), "《》")
	if !chapterHeadingRe.MatchString(first) && (title == "" || bare != strings.TrimSpace(title)) {
		return content
	}
	return strings.TrimLeft(rest, "\r\n")
}

// ChapterText formats the canonical final chapter text: "# Chương N: Title" for Vietnamese prose,
// "# Chapter N: Title" otherwise, followed by the stripped body. Language comes from the body itself.
func ChapterText(chapter int, title, content string) string {
	body := ChapterBody(content, title)
	sample := body
	if strings.TrimSpace(sample) == "" {
		sample = title
	}
	lang := DetectContentLanguage(sample)
	return fmt.Sprintf("# %s\n\n%s", ChapterLabel(lang, chapter, title), body)
}
