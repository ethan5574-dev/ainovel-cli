package stylestat

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"unicode"

	"github.com/voocel/ainovel-cli/internal/rules"
)

func chapterWith(body string) string {
	return "# Chương 1\n" + body
}

func TestComputeBelowMinChapters(t *testing.T) {
	in := Input{Chapters: []string{"a", "b", "c", "d"}}
	if Compute(in) != nil {
		t.Fatal("below minChapters should return nil")
	}
}

func TestComputePatterns(t *testing.T) {
	body := "Cô không phải tức giận mà thất vọng. Cả phòng im lặng. Một nhịp trôi qua. Như thể anh đã biết trước. Cô cảm thấy lạnh. Anh gật đầu.\nNội dung.\n"
	chapters := make([]string, 6)
	for i := range chapters {
		chapters[i] = chapterWith(body)
	}
	s := Compute(Input{Chapters: chapters})
	if s == nil {
		t.Fatal("expected stats")
	}
	want := map[string]int{
		"not_x_but_y":    6,
		"beat_pause":     6,
		"silence_beat":   6,
		"simile_hedge":   6,
		"thought_filter": 6,
		"gesture_tic":    6,
	}
	for _, p := range s.Patterns {
		if w, ok := want[p.Name]; !ok || p.Total != w {
			t.Errorf("%s total: got %d want %d", p.Name, p.Total, w)
		}
		if p.PerChapter != 1.0 {
			t.Errorf("%s per_chapter: got %v want 1.0", p.Name, p.PerChapter)
		}
	}
	if len(s.Patterns) != len(want) {
		t.Errorf("want %d pattern classes, got %d: %+v", len(want), len(s.Patterns), s.Patterns)
	}
}

func TestCountNotXButYBoundaryRetry(t *testing.T) {
	cases := []struct {
		name string
		text string
		want int
	}{
		{"vi ma inside mau before real ma", "không phải màu đỏ mà là màu xanh", 1},
		{"en but inside butter before real but", "not butter but oil", 1},
		{"en but inside button with comma before real but", "not a button, but a switch", 1},
		{"vi does not cross period", "không phải là mơ. mà thật", 0},
		{"en does not cross period", "not a dream. but real", 0},
		{"vi ma inside mau only", "không phải màu đỏ", 0},
		{"multiple matches in sequence", "không phải màu đỏ mà xanh; not butter but oil.", 2},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := countNotXButY(normalizeForMatch(tc.text))
			if got != tc.want {
				t.Fatalf("countNotXButY(%q) = %d, want %d", tc.text, got, tc.want)
			}
		})
	}
}

func TestComputeAndTrackerCurlyApostrophe(t *testing.T) {
	chapters := make([]string, 5)
	for i := range chapters {
		chapters[i] = chapterWith("He didn\u2019t answer.")
	}
	got := Compute(Input{Chapters: chapters})
	if got == nil {
		t.Fatal("expected stats")
	}
	found := false
	for _, p := range got.Patterns {
		if p.Name == "silence_beat" {
			found = true
			if p.Total != 5 {
				t.Fatalf("silence_beat total = %d, want 5", p.Total)
			}
		}
	}
	if !found {
		t.Fatalf("expected silence_beat pattern for curly apostrophe, got %+v", got.Patterns)
	}
	tr := NewTracker()
	for i, ch := range chapters {
		tr.Upsert(i+1, ch)
	}
	fromTr := tr.Snapshot(nil, nil)
	if !reflect.DeepEqual(fromTr, got) {
		t.Fatalf("tracker mismatch: tracker=%+v compute=%+v", fromTr, got)
	}
}

func TestComputeTopPhrasesFilteringAndOrder(t *testing.T) {
	chapters := make([]string, 10)
	for i := range chapters {
		body := "Cô mở sổ tay ghi chép. Nhật Lệ nhìn qua bàn.\n"
		if i < 6 {
			body += "Cô ngồi thẳng lên rất nhanh.\n"
		}
		if i < 4 {
			body += strings.Repeat("Cô cầm chiếc đèn pin cũ. ", 5) + "\n"
		}
		body += "Cô ghi số 123 và hai ba mét.\n"
		chapters[i] = chapterWith(body)
	}
	s := Compute(Input{Chapters: chapters, Stopwords: []string{"Nguyễn Nhật Lệ", "Nhật Lệ"}})
	if s == nil {
		t.Fatal("expected stats")
	}
	foundNotebook := false
	for _, p := range s.TopPhrases {
		if strings.Contains(p.Text, "mở sổ tay") {
			foundNotebook = true
			if p.Chapters != 10 {
				t.Errorf("mở sổ tay chapters=%d, want 10", p.Chapters)
			}
		}
		if strings.Contains(p.Text, "nhật lệ") {
			t.Errorf("character name leaked into top phrases: %+v", p)
		}
		for _, r := range p.Text {
			if unicode.IsDigit(r) {
				t.Errorf("digit leaked into top phrases: %+v", p)
			}
		}
	}
	if !foundNotebook {
		t.Fatalf("expected mở sổ tay in top phrases, got %+v", s.TopPhrases)
	}
	// Verify descending sort by Chapters then Count.
	for i := 1; i < len(s.TopPhrases); i++ {
		prev, cur := s.TopPhrases[i-1], s.TopPhrases[i]
		if cur.Chapters > prev.Chapters || (cur.Chapters == prev.Chapters && cur.Count > prev.Count) {
			t.Fatalf("top phrases not sorted by chapters desc then count desc: %+v", s.TopPhrases)
		}
	}
}

func TestComputeRepeatedSentences(t *testing.T) {
	motto := "Tấm bản đồ gốc không bao giờ nói dối về ranh giới cũ."
	chapters := make([]string, 6)
	for i := range chapters {
		body := fmt.Sprintf("Ngày thứ %d bình thường ở văn phòng.\n", i)
		if i%2 == 0 {
			body += motto + "\n"
		}
		chapters[i] = chapterWith(body)
	}
	s := Compute(Input{Chapters: chapters})
	if s == nil || len(s.RepeatedSentences) == 0 {
		t.Fatalf("expected repeated sentence, got %+v", s)
	}
	got := s.RepeatedSentences[0]
	if got.Chapters != 3 || got.Count != 3 {
		t.Errorf("repeated sentence: %+v", got)
	}
	if !strings.HasPrefix(got.Text, "tấm bản đồ gốc") {
		t.Errorf("unexpected normalized sentence: %q", got.Text)
	}
}

func TestComputeEndingAndOpening(t *testing.T) {
	short := chapterWith("Sáng sớm trời đầy mây.\nNội dung giữa.\nCô đóng cửa lại.")
	long := chapterWith("Buổi chiều yên ắng.\nNội dung giữa.\nĐây là một câu kết thúc rất dài có nhiều hơn mười hai từ để kiểm tra ngưỡng trung vị.")
	chapters := []string{short, short, short, long, long}
	s := Compute(Input{Chapters: chapters})
	if s == nil {
		t.Fatal("expected stats")
	}
	if s.Ending.ShortRatio != 0.6 {
		t.Errorf("short_ratio: got %v want 0.6", s.Ending.ShortRatio)
	}
	if s.Ending.MedianWords != 4 {
		t.Errorf("median_words: got %d want 4", s.Ending.MedianWords)
	}
	if s.OpeningTimeRate != 0.6 {
		t.Errorf("opening_time_rate: got %v want 0.6", s.OpeningTimeRate)
	}
}

func TestComputeTitleFormats(t *testing.T) {
	chapters := make([]string, 5)
	for i := range chapters {
		chapters[i] = chapterWith("Nội dung.")
	}
	s := Compute(Input{Chapters: chapters, Titles: []string{"Chương 1: Gió nổi", "Mây tụ", "Chapter 3 Storm"}})
	if s.TitleFormats == nil || s.TitleFormats.WithPrefix != 2 || s.TitleFormats.WithoutPrefix != 1 {
		t.Errorf("title formats: %+v", s.TitleFormats)
	}
	s = Compute(Input{Chapters: chapters, Titles: []string{"Gió nổi", "Mây tụ"}})
	if s.TitleFormats != nil {
		t.Errorf("uniform titles should not report: %+v", s.TitleFormats)
	}
}

func TestComputeTitleFormatsAcceptsCanonicalHeading(t *testing.T) {
	titles := []string{"# 第 1 章 风起", "# 风起", "Chương 3 Gió", "Mây tụ", "### Chapter 5 Storm", "# 风起"}
	got := titleFormats(titles)
	if got == nil || got.WithPrefix != 3 || got.WithoutPrefix != 3 {
		t.Fatalf("expected 3 with prefix / 3 without prefix: %+v", got)
	}
	if got := titleFormats([]string{"# Chương 1 Gió", "Chapter 2 Mây", "## 第 三 章 雷动"}); got != nil {
		t.Fatalf("all prefixed titles should not report mixed: %+v", got)
	}
}

// TestSyntheticVietnameseNovelStats uses short self-written samples (no user prose) and checks
// that gesture tics surface, no Han fragments are reported, and Tracker equals Compute.
func TestSyntheticVietnameseNovelStats(t *testing.T) {
	samples := []string{
		"Mưa đã tạnh. Cô mở sổ tay, ngồi thẳng lên và đặt ngón tay lên mặt bàn.",
		"Sáng hôm sau, cô lại mở sổ tay rồi ngồi thẳng lên, ngón tay lên tờ giấy.",
		"Anh gật đầu. Cô mở sổ tay, ngồi thẳng lên, chỉ ngón tay lên bản vẽ.",
	}
	var chapters, titles []string
	for i := 0; i < 12; i++ {
		body := samples[i%len(samples)] + fmt.Sprintf(" Việc thứ %d kết thúc.", i)
		for _, line := range samples {
			body += "\n" + line
		}
		chapters = append(chapters, "# Chương "+fmt.Sprint(i+1)+": Gió\n\n"+body)
		titles = append(titles, "Chương "+fmt.Sprint(i+1)+": Gió")
	}
	for _, text := range chapters {
		for _, v := range rules.Lint(text) {
			if v.Rule == "non_cjk_fragments" || v.Rule == "han_fragments" {
				t.Fatalf("unexpected fragment lint: %+v", v)
			}
		}
	}
	got := Compute(Input{Chapters: chapters, Titles: titles})
	if got == nil {
		t.Fatal("expected stats")
	}
	tracker := NewTracker()
	for i, text := range chapters {
		tracker.Upsert(i+1, text)
	}
	if fromTracker := tracker.Snapshot(titles, nil); !reflect.DeepEqual(fromTracker, got) {
		t.Fatalf("tracker mismatch:\ntracker=%+v\ncompute=%+v", fromTracker, got)
	}
	for _, wanted := range []string{"mở sổ tay", "ngồi thẳng lên", "ngón tay lên"} {
		found := false
		for _, p := range got.TopPhrases {
			if strings.Contains(p.Text, wanted) {
				found = true
			}
			for _, r := range p.Text {
				if unicode.IsDigit(r) {
					t.Fatalf("digit leaked in phrase: %+v", p)
				}
			}
		}
		if !found {
			t.Errorf("expected phrase %q in %+v", wanted, got.TopPhrases)
		}
	}
}
