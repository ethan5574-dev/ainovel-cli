package domain

import (
	"strings"
	"testing"

	"golang.org/x/text/unicode/norm"
)

// 正文开头的章节标题行由系统统一生成：各种写法的标题行都剥掉，其他首行属正文。
func TestChapterBody(t *testing.T) {
	cases := []struct {
		name, in, title, want string
	}{
		{"plain body untouched", "他望着窗外。", "雨夜归人", "他望着窗外。"},
		{"strip h1 chinese title", "# 第 1 章  雨夜归人\n\n他望着窗外。", "雨夜归人", "他望着窗外。"},
		{"strip h2 with chapter token", "## 第二章\n\n他望着窗外。", "", "他望着窗外。"},
		{"strip plain chapter heading", "第200章 三丈线上\n\n回流的刻点。", "三丈线上", "回流的刻点。"},
		{"strip heading with book marks", "第 186 章《回流之前》\n\n回流的刻点。", "回流之前", "回流的刻点。"},
		{"strip heading with another title", "第 5 章 旧标题\n正文。", "新标题", "正文。"},
		{"strip bare title", "第一炉丹\n\n　　炉火起来了。", "第一炉丹", "　　炉火起来了。"},
		{"strip h1 matching chapter title", "# 边村浮生\n\n天还没亮。", "边村浮生", "天还没亮。"},
		{"keep body even if no header", "正文第一句。\n第二句。", "", "正文第一句。\n第二句。"},
		{"keep prose starting with an ordinal", "第二天清晨，他翻开第三章的账。\n正文。", "账", "第二天清晨，他翻开第三章的账。\n正文。"},
		{"keep non-chapter heading", "# 序章\n他望着窗外。", "边村浮生", "# 序章\n他望着窗外。"},
		{"keep h1 not matching title", "# 别的小标题\n正文。", "边村浮生", "# 别的小标题\n正文。"},
		{"single line header only", "# 第 1 章", "", ""},
		{"strip english h1 chapter title", "# Chapter 1 Storm Rising\n\nRain fell.", "Storm Rising", "Rain fell."},
		{"strip vietnamese h1 chapter title", "# Chương 1 Gió Nổi\n\nMưa rơi.", "Gió Nổi", "Mưa rơi."},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ChapterBody(c.in, c.title); got != c.want {
				t.Fatalf("ChapterBody(%q, %q) = %q, want %q", c.in, c.title, got, c.want)
			}
		})
	}
}

// Canonical final prose is formatted as "# Chapter N Title" followed by body, and is idempotent.
func TestChapterTextIsCanonical(t *testing.T) {
	got := ChapterText(186, "回流之前", "第 186 章《回流之前》\n\n回流的刻点。")
	if want := "# Chapter 186: 回流之前\n\n回流的刻点。"; got != want {
		t.Fatalf("ChapterText = %q, want %q", got, want)
	}
	if again := ChapterText(186, "回流之前", got); again != got {
		t.Fatalf("ChapterText is not idempotent: %q", again)
	}
}

func TestChapterTextLanguageHeadings(t *testing.T) {
	vi := "Cô mở sổ tay và ngồi thẳng lên. Trời đã sáng, mưa đã tạnh từ lâu."
	if got, want := ChapterText(19, "Gió nổi", vi), "# Chương 19: Gió nổi\n\n"+vi; got != want {
		t.Fatalf("vi = %q, want %q", got, want)
	}
	// NFD input is normalized before detection.
	nfd := norm.NFD.String(vi)
	if got := ChapterText(1, "T", nfd); !strings.HasPrefix(got, "# Chương 1: T") {
		t.Fatalf("NFD vi = %q", got)
	}
	// A few Vietnamese names in English prose do not flip the language.
	en := "Nguyễn walked to the harbor with Đạt and watched the ships leave one by one at dawn."
	if got := ChapterText(2, "Harbor", en); !strings.HasPrefix(got, "# Chapter 2: Harbor") {
		t.Fatalf("en = %q", got)
	}
	// Idempotent, and an old colon heading with unchanged prose has an equal body.
	once := ChapterText(19, "Gió nổi: phần 1", vi)
	if again := ChapterText(19, "Gió nổi: phần 1", once); again != once {
		t.Fatalf("not idempotent: %q", again)
	}
	old := "# Chương 19: Gió nổi: phần 1\n\n" + vi
	if ChapterBody(old, "Gió nổi: phần 1") != ChapterBody(vi, "Gió nổi: phần 1") {
		t.Fatal("body mismatch for old colon heading")
	}
	// Legacy Chinese heading still stripped.
	if got := ChapterBody("第 3 章 旧\n\n正文。", "新: 题"); got != "正文。" {
		t.Fatalf("legacy heading body = %q", got)
	}
	// Bare heading with punctuation/colon matching title is still stripped.
	if got := ChapterBody("# Gió nổi: phần 1\n\n"+vi, "Gió nổi: phần 1"); got != vi {
		t.Fatalf("bare colon heading not stripped: %q", got)
	}
}

func TestDetectContentLanguage(t *testing.T) {
	cases := map[string]string{
		"他望着窗外，雨还在下。":               LangChinese,
		"The rain kept falling.":    LangOther,
		"Mưa vẫn rơi ngoài cửa sổ.": LangVietnamese,
		"":                          LangOther,
	}
	for in, want := range cases {
		if got := DetectContentLanguage(in); got != want {
			t.Errorf("%q = %s, want %s", in, got, want)
		}
	}
}
