package exp

import (
	"archive/zip"
	"bytes"
	"io"
	"strings"
	"testing"

	"github.com/voocel/ainovel-cli/internal/domain"
)

const viBody = "Cô mở sổ tay và ngồi thẳng lên. Trời đã sáng, mưa đã tạnh từ lâu."

func TestRenderTXT_VietnameseLabels(t *testing.T) {
	got := renderTXT("Ánh sáng", []int{1}, chapterTitleIndex{1: "Gió nổi"},
		map[int]chapterLocation{1: {VolumeIdx: 1, VolumeTitle: "Khởi đầu", IsFirstOfVolume: true}},
		map[int]string{1: viBody})
	for _, want := range []string{"Chương 1: Gió nổi", "Quyển 1: Khởi đầu"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	if !strings.HasPrefix(got, "Ánh sáng\n\n") || strings.Contains(got, "《") {
		t.Errorf("book title marks should be dropped for Vietnamese:\n%s", got)
	}
}

func TestRenderEPUB_VietnameseLabels(t *testing.T) {
	data, err := renderEPUB(domain.BookMetadata{Title: "Ánh sáng"}, []int{1}, chapterTitleIndex{1: "Gió nổi"},
		map[int]chapterLocation{1: {VolumeIdx: 1, VolumeTitle: "Khởi đầu", IsFirstOfVolume: true}},
		map[int]string{1: viBody})
	if err != nil {
		t.Fatal(err)
	}
	files := unzipAll(t, data)
	if !strings.Contains(files["OEBPS/chapter001.xhtml"], "Chương 1: Gió nổi") || !strings.Contains(files["OEBPS/chapter001.xhtml"], "Quyển 1: Khởi đầu") {
		t.Errorf("chapter xhtml: %s", files["OEBPS/chapter001.xhtml"])
	}
	if !strings.Contains(files["OEBPS/nav.xhtml"], "Chương 1: Gió nổi") || !strings.Contains(files["OEBPS/nav.xhtml"], "Mục lục") {
		t.Errorf("nav: %s", files["OEBPS/nav.xhtml"])
	}
	if !strings.Contains(files["OEBPS/content.opf"], "<dc:language>vi</dc:language>") {
		t.Errorf("opf language: %s", files["OEBPS/content.opf"])
	}
	if !strings.Contains(files["OEBPS/content.opf"], `xml:lang="vi"`) || !strings.Contains(files["OEBPS/nav.xhtml"], `xml:lang="vi"`) {
		t.Errorf("expected xml:lang=vi in opf and nav")
	}
}

func TestRenderTXTAndEPUB_EnglishWithVietnameseNames(t *testing.T) {
	enBody := "Nguyễn walked to the harbor with Đạt and watched the ships leave one by one at dawn."
	txt := renderTXT("Harbor Lights", []int{1}, chapterTitleIndex{1: "Departure"},
		map[int]chapterLocation{1: {VolumeIdx: 1, VolumeTitle: "Opening", IsFirstOfVolume: true}},
		map[int]string{1: enBody})
	if !strings.HasPrefix(txt, "Harbor Lights\n\n") || strings.Contains(txt, "《") {
		t.Errorf("unexpected English book title formatting:\n%s", txt)
	}
	for _, want := range []string{"Volume 1: Opening", "Chapter 1: Departure"} {
		if !strings.Contains(txt, want) {
			t.Errorf("missing %q in:\n%s", want, txt)
		}
	}
	data, err := renderEPUB(domain.BookMetadata{Title: "Harbor Lights"}, []int{1}, chapterTitleIndex{1: "Departure"},
		map[int]chapterLocation{1: {VolumeIdx: 1, VolumeTitle: "Opening", IsFirstOfVolume: true}},
		map[int]string{1: enBody})
	if err != nil {
		t.Fatal(err)
	}
	files := unzipAll(t, data)
	if !strings.Contains(files["OEBPS/nav.xhtml"], "Table of Contents") || !strings.Contains(files["OEBPS/nav.xhtml"], "Chapter 1: Departure") {
		t.Errorf("unexpected English nav.xhtml: %s", files["OEBPS/nav.xhtml"])
	}
	if !strings.Contains(files["OEBPS/content.opf"], "<dc:language>en</dc:language>") {
		t.Errorf("unexpected English opf: %s", files["OEBPS/content.opf"])
	}
}

func unzipAll(t *testing.T, data []byte) map[string]string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(rc)
		rc.Close()
		out[f.Name] = string(b)
	}
	return out
}
