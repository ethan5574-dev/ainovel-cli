package stylestat

import (
	"reflect"
	"sort"
	"sync"
	"testing"
)

func TestTrackerMatchesComputeAcrossUpdates(t *testing.T) {
	allChapters := map[int]string{
		1: chapterWith("Sáng sớm, cô không phải do dự mà sợ hãi. Cô mở sổ tay.\nTấm bản đồ gốc không bao giờ nói dối về ranh giới.\nCô bước đi."),
		2: chapterWith("Buổi sáng, phòng im lặng một nhịp. Cô mở sổ tay.\nTấm bản đồ gốc không bao giờ nói dối về ranh giới.\nTrời sáng."),
		3: chapterWith("Nhật Lệ mở sổ tay. Cô gật đầu.\nTấm bản đồ gốc không bao giờ nói dối về ranh giới.\nKhông ai trả lời."),
		4: chapterWith("Mọi người cảm thấy cơn bão sắp đến. Cô mở sổ tay.\nTiếng chuông vang dài cuối con phố vắng.\nCánh cửa mở."),
		5: chapterWith("Như thể một giấc mơ cũ đè lên vai. Cô mở sổ tay.\nCô mở sổ tay thêm lần nữa.\nNgọn đèn tắt."),
		6: chapterWith("Cô mở sổ tay và ngồi thẳng lên. Cô mở sổ tay.\nCâu chuyện vẫn tiếp tục trôi về phía trước dài hơn mười hai từ rất nhiều."),
	}
	titles := []string{"Chương 1 Gió nổi", "Mây tụ", "Chapter 3 Storm", "Thủy triều", "Trở về", "Cổng núi"}
	stopwords := []string{"Nguyễn Nhật Lệ", "Nhật Lệ"}

	tracker := NewTracker()
	chapters := make(map[int]string)
	for chapter := 1; chapter <= 6; chapter++ {
		chapters[chapter] = allChapters[chapter]
		tracker.Upsert(chapter, allChapters[chapter])
		assertTrackerMatchesCompute(t, tracker, chapters, titles, stopwords)
	}

	chapters[2] = chapterWith("Bình minh lên, cô cúi xuống im lặng.\nCâu mới chỉ xuất hiện ở chương này nên không lặp.\nGió dừng.")
	tracker.Upsert(2, chapters[2])
	assertTrackerMatchesCompute(t, tracker, chapters, titles, stopwords)

	delete(chapters, 4)
	tracker.Remove(4)
	assertTrackerMatchesCompute(t, tracker, chapters, titles, stopwords)
}

func TestTrackerSnapshotReturnsIndependentCopy(t *testing.T) {
	tracker := NewTracker()
	for chapter := 1; chapter <= 5; chapter++ {
		tracker.Upsert(chapter, chapterWith("Cô không phải sợ hãi mà đang chờ đợi."))
	}

	first := tracker.Snapshot(nil, nil)
	if first == nil || len(first.Patterns) == 0 {
		t.Fatalf("unexpected first snapshot: %+v", first)
	}
	first.Patterns[0].Total = 999

	second := tracker.Snapshot(nil, nil)
	if second.Patterns[0].Total == 999 {
		t.Fatal("cached snapshot was mutated through caller result")
	}
}

func TestTrackerConcurrentSnapshotAndUpdate(t *testing.T) {
	tracker := NewTracker()
	for chapter := 1; chapter <= 8; chapter++ {
		tracker.Upsert(chapter, chapterWith("Cô không phải sợ hãi mà đang chờ đợi."))
	}

	var wg sync.WaitGroup
	for worker := 0; worker < 8; worker++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 50; i++ {
				if worker%2 == 0 {
					tracker.Upsert(8, chapterWith("Cô không phải sợ hãi mà đang chờ đợi."))
				} else {
					_ = tracker.Snapshot([]string{"Chương 1"}, []string{"Nhật Lệ"})
				}
			}
		}(worker)
	}
	wg.Wait()
}

func assertTrackerMatchesCompute(
	t *testing.T,
	tracker *Tracker,
	chapters map[int]string,
	titles, stopwords []string,
) {
	t.Helper()
	ids := make([]int, 0, len(chapters))
	for chapter := range chapters {
		ids = append(ids, chapter)
	}
	sort.Ints(ids)
	texts := make([]string, 0, len(ids))
	for _, chapter := range ids {
		texts = append(texts, chapters[chapter])
	}

	want := Compute(Input{Chapters: texts, Titles: titles, Stopwords: stopwords})
	got := tracker.Snapshot(titles, stopwords)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("tracker mismatch\n got: %+v\nwant: %+v", got, want)
	}
}
