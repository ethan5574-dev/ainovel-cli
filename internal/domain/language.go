package domain

import (
	"fmt"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Content languages recognised for chapter headings and exports.
const (
	LangVietnamese = "vi"
	LangChinese    = "zh"
	LangOther      = "en"
)

// vietnameseOnly reports letters that are (practically) exclusive to Vietnamese:
// đ ă ơ ư and the tone-marked Latin Extended Additional block (ạ … ỹ).
func vietnameseOnly(r rune) bool {
	switch r {
	case 'đ', 'Đ', 'ă', 'Ă', 'ơ', 'Ơ', 'ư', 'Ư':
		return true
	}
	return r >= 0x1EA0 && r <= 0x1EF9
}

// DetectContentLanguage deterministically classifies prose as Vietnamese, Chinese or other.
// Text is NFC-normalized first; a few Vietnamese names inside English prose stay below the
// threshold. Han-dominant text is Chinese.
func DetectContentLanguage(text string) string {
	text = norm.NFC.String(text)
	letters, vi, han := 0, 0, 0
	for _, r := range text {
		if !unicode.IsLetter(r) {
			continue
		}
		letters++
		switch {
		case unicode.Is(unicode.Han, r):
			han++
		case vietnameseOnly(r):
			vi++
		}
	}
	if letters == 0 {
		return LangOther
	}
	if han*10 >= letters*3 {
		return LangChinese
	}
	if vi*100 >= letters*8 {
		return LangVietnamese
	}
	return LangOther
}

// ChapterLabel formats "Chương N: Title" for Vietnamese and "Chapter N: Title" otherwise.
func ChapterLabel(lang string, chapter int, title string) string {
	word := "Chapter"
	if lang == LangVietnamese {
		word = "Chương"
	}
	title = strings.TrimSpace(title)
	if title == "" {
		return fmt.Sprintf("%s %d", word, chapter)
	}
	return fmt.Sprintf("%s %d: %s", word, chapter, title)
}

// VolumeLabel formats "Quyển N: Title" for Vietnamese and "Volume N: Title" otherwise.
func VolumeLabel(lang string, index int, title string) string {
	word := "Volume"
	if lang == LangVietnamese {
		word = "Quyển"
	}
	title = strings.TrimSpace(title)
	if title == "" {
		return fmt.Sprintf("%s %d", word, index)
	}
	return fmt.Sprintf("%s %d: %s", word, index, title)
}
