package domain

// RelationshipMap holds short labels written by a separate AI pass over the whole book. It is
// only for display: the writing agents never read it. Links up to ThroughChapter are covered.
type RelationshipMap struct {
	ThroughChapter int                 `json:"through_chapter"`
	Links          []RelationshipEntry `json:"links"`
}

// Merge combines the map with the recorded relationships. A recorded entry always supplies the
// text and chapter; its label wins only when it is newer than the map.
func (m *RelationshipMap) Merge(recorded []RelationshipEntry) []RelationshipEntry {
	out := append([]RelationshipEntry{}, recorded...)
	if m == nil {
		return out
	}
	index := make(map[[2]string]int, len(out))
	for i, r := range out {
		index[relationshipPair(r)] = i
	}
	for _, link := range m.Links {
		i, ok := index[relationshipPair(link)]
		if !ok {
			index[relationshipPair(link)] = len(out)
			out = append(out, link)
			continue
		}
		if out[i].Label == "" || out[i].Chapter <= m.ThroughChapter {
			out[i].Label = link.Label
		}
	}
	return out
}

func relationshipPair(r RelationshipEntry) [2]string {
	if r.CharacterA > r.CharacterB {
		return [2]string{r.CharacterB, r.CharacterA}
	}
	return [2]string{r.CharacterA, r.CharacterB}
}
