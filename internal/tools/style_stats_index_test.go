package tools

import (
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/voocel/ainovel-cli/internal/store"
	"github.com/voocel/ainovel-cli/internal/stylestat"
)

func TestStyleStatsIndexAppendRewriteAndRemove(t *testing.T) {
	st := store.NewStore(t.TempDir())
	if err := st.Init(); err != nil {
		t.Fatal(err)
	}

	chapters := map[int]string{
		1: "# Gió nổi\nSáng sớm, cô không phải do dự mà sợ hãi. Cô mở sổ tay.\nTấm bản đồ gốc không bao giờ nói dối về ranh giới.\nCô bước đi.",
		2: "# Mây tụ\nBuổi sáng, phòng im lặng một nhịp. Cô mở sổ tay.\nTấm bản đồ gốc không bao giờ nói dối về ranh giới.\nTrời sáng.",
		3: "# Sấm động\nNhật Lệ mở sổ tay. Cô gật đầu.\nTấm bản đồ gốc không bao giờ nói dối về ranh giới.\nKhông ai trả lời.",
		4: "# Thủy triều\nMọi người cảm thấy cơn bão sắp đến.\nTiếng chuông vang dài cuối con phố vắng.\nCánh cửa mở.",
		5: "# Trở về\nNhư thể một giấc mơ cũ đè lên vai.\nNgọn đèn tắt.",
		6: "# Cổng núi\nCô mở sổ tay và ngồi thẳng lên.\nCâu chuyện vẫn tiếp tục trôi về phía trước dài hơn mười hai từ.",
	}
	for chapter, text := range chapters {
		if err := st.Drafts.SaveFinalChapter(chapter, text); err != nil {
			t.Fatal(err)
		}
	}

	titles := []string{"Chương 1 Gió nổi", "Mây tụ", "Chapter 3 Sấm động", "Thủy triều", "Trở về", "Cổng núi"}
	stopwords := []string{"Nhật Lệ"}
	index := NewStyleStatsIndex(st)
	completed := []int{1, 2, 3, 4, 5, 6}
	assertStyleStatsIndexMatchesCompute(t, index, chapters, completed, titles, stopwords)

	chapters[7] = "# Sương tan\nCô cúi xuống im lặng.\nGió dừng."
	if err := st.Drafts.SaveFinalChapter(7, chapters[7]); err != nil {
		t.Fatal(err)
	}
	index.ChapterCommitted(7, chapters[7])
	completed = append(completed, 7)
	assertStyleStatsIndexMatchesCompute(t, index, chapters, completed, titles, stopwords)

	chapters[2] = "# Mây tụ\nBình minh lên, cô không nói gì.\nCâu mới chỉ xuất hiện ở chương này nên không lặp.\nGió dừng."
	if err := st.Drafts.SaveFinalChapter(2, chapters[2]); err != nil {
		t.Fatal(err)
	}
	index.ChapterCommitted(2, chapters[2])
	assertStyleStatsIndexMatchesCompute(t, index, chapters, completed, titles, stopwords)

	delete(chapters, 4)
	completed = []int{1, 2, 3, 5, 6, 7}
	assertStyleStatsIndexMatchesCompute(t, index, chapters, completed, titles, stopwords)
}

func TestStyleStatsIndexSurfacesMissingCompletedChapter(t *testing.T) {
	st := store.NewStore(t.TempDir())
	if err := st.Init(); err != nil {
		t.Fatal(err)
	}
	_, err := NewStyleStatsIndex(st).Snapshot([]int{1}, nil, nil)
	if err == nil || !strings.Contains(err.Error(), "chapter 1 is marked complete but final text does not exist") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestStyleStatsDependencyIsRequired(t *testing.T) {
	st := store.NewStore(t.TempDir())
	tests := []struct {
		name string
		new  func()
	}{
		{
			name: "context",
			new: func() {
				NewContextTool(st, References{}, "default", nil)
			},
		},
		{
			name: "commit",
			new: func() {
				NewCommitChapterTool(st, nil)
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Fatal("nil StyleStatsIndex must fail immediately")
				}
			}()
			tt.new()
		})
	}
}

func assertStyleStatsIndexMatchesCompute(
	t *testing.T,
	index *StyleStatsIndex,
	chapters map[int]string,
	completed []int,
	titles, stopwords []string,
) {
	t.Helper()
	ids := append([]int(nil), completed...)
	sort.Ints(ids)
	texts := make([]string, 0, len(ids))
	for _, chapter := range ids {
		texts = append(texts, chapters[chapter])
	}
	want := stylestat.Compute(stylestat.Input{
		Chapters:  texts,
		Titles:    titles,
		Stopwords: stopwords,
	})
	got, err := index.Snapshot(completed, titles, stopwords)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("index mismatch\n got: %+v\nwant: %+v", got, want)
	}
}
