package exp

import (
	"fmt"
	"strings"

	"github.com/voocel/ainovel-cli/internal/domain"
)

// chapterTitleIndex maps chapter number to title, returns empty if missing.
type chapterTitleIndex map[int]string

func buildTitleIndex(outline []domain.OutlineEntry) chapterTitleIndex {
	idx := make(chapterTitleIndex, len(outline))
	for _, e := range outline {
		if e.Title != "" {
			idx[e.Chapter] = e.Title
		}
	}
	return idx
}

// chapterLocation is the location of a chapter in the layered outline. It only retains volume info required for export layout --
// arcs are not exported (arcs are too detailed for the reader's perspective).
type chapterLocation struct {
	VolumeIdx       int
	VolumeTitle     string
	IsFirstOfVolume bool
}

// buildLocations constructs {chapter -> location} in the order of the layered outline's global chapters.
// Chapter numbers are reconstructed using the same rules as FlattenOutline (cumulative volume/arc order),
// to maintain consistency with chapter numbers in Progress.CompletedChapters. Arcs are still traversed (necessary for calculating global chapter numbers),
// but not included in location -- exports only insert dividers at the start of a volume.
func buildLocations(volumes []domain.VolumeOutline) map[int]chapterLocation {
	if len(volumes) == 0 {
		return nil
	}
	locs := make(map[int]chapterLocation)
	ch := 0
	for _, v := range volumes {
		firstOfVol := true
		for _, a := range v.Arcs {
			for range a.Chapters {
				ch++
				locs[ch] = chapterLocation{
					VolumeIdx:       v.Index,
					VolumeTitle:     v.Title,
					IsFirstOfVolume: firstOfVol,
				}
				firstOfVol = false
			}
		}
	}
	return locs
}

// exportLanguage classifies the whole book from its chapter prose (deterministic, no AI).
func exportLanguage(chapters []int, bodies map[int]string) string {
	var b strings.Builder
	for i, ch := range chapters {
		if i >= 20 {
			break
		}
		b.WriteString(bodies[ch])
		b.WriteByte('\n')
	}
	return domain.DetectContentLanguage(b.String())
}

// renderTXT joins the final text.
//
// Chapter order is determined by chapters (already sorted and deduplicated by chapter number). bodies/titleIdx/locations
// are handled with a fallback-on-missing strategy: if the title is missing, it only outputs "Chapter N"; if the layered location is missing, it is treated as a flat outline.
func renderTXT(
	novelName string,
	chapters []int,
	titleIdx chapterTitleIndex,
	locations map[int]chapterLocation,
	bodies map[int]string,
) string {
	var b strings.Builder
	lang := exportLanguage(chapters, bodies)

	if name := strings.TrimSpace(novelName); name != "" {
		if lang == domain.LangChinese {
			b.WriteString("《" + name + "》\n\n") // han-whitelist: Chinese book-title marks for Chinese novels
		} else {
			b.WriteString(name + "\n\n")
		}
	}

	useLayered := len(locations) > 0

	for i, ch := range chapters {
		if useLayered {
			if loc, ok := locations[ch]; ok && loc.IsFirstOfVolume {
				b.WriteString("\n═══════════════════════════════════════════\n")
				fmt.Fprintf(&b, "           %s\n", domain.VolumeLabel(lang, loc.VolumeIdx, loc.VolumeTitle))
				b.WriteString("═══════════════════════════════════════════\n\n")
			}
		}

		title := strings.TrimSpace(titleIdx[ch])
		fmt.Fprintf(&b, "%s\n\n", domain.ChapterLabel(lang, ch, title))

		body := domain.ChapterBody(strings.TrimSpace(bodies[ch]), title)
		b.WriteString(body)
		b.WriteString("\n")
		if i < len(chapters)-1 {
			b.WriteString("\n\n")
		}
	}
	return b.String()
}
