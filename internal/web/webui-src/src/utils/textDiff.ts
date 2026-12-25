export type DiffPart = { kind: 'same' | 'removed' | 'added'; text: string }

// Largest comparison table (cells); beyond it a block is shown as fully replaced.
const MAX_CELLS = 16_000_000

/** Longest-common-subsequence diff of two token lists. */
function diffTokens(a: string[], b: string[]): DiffPart[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const parts: DiffPart[] = a.slice(0, start).map((text) => ({ kind: 'same', text }))
  const rows = endA - start
  const cols = endB - start
  let i = 0
  let j = 0
  if (rows && cols && rows * cols <= MAX_CELLS) {
    const width = cols + 1
    const lcs = new Uint16Array((rows + 1) * width)
    for (let r = rows - 1; r >= 0; r--) {
      for (let c = cols - 1; c >= 0; c--) {
        lcs[r * width + c] = a[start + r] === b[start + c]
          ? lcs[(r + 1) * width + c + 1] + 1
          : Math.max(lcs[(r + 1) * width + c], lcs[r * width + c + 1])
      }
    }
    while (i < rows && j < cols) {
      if (a[start + i] === b[start + j]) {
        parts.push({ kind: 'same', text: a[start + i] })
        i++
        j++
      } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
        parts.push({ kind: 'removed', text: a[start + i++] })
      } else {
        parts.push({ kind: 'added', text: b[start + j++] })
      }
    }
  }
  while (i < rows) parts.push({ kind: 'removed', text: a[start + i++] })
  while (j < cols) parts.push({ kind: 'added', text: b[start + j++] })
  for (const text of a.slice(endA)) parts.push({ kind: 'same', text })
  return parts
}

const paragraphs = (text: string) => text.trim().split(/\r?\n\s*\n/).map((p) => p.trim())
const words = (text: string) => text.match(/\s+|\S+/g) ?? []

/** Whether at least half of the words are shared, so a word-by-word comparison is readable. */
function similar(a: string, b: string): boolean {
  const left = new Set(a.split(/\s+/))
  const right = new Set(b.split(/\s+/))
  let shared = 0
  for (const word of left) if (right.has(word)) shared++
  return shared * 2 >= Math.max(left.size, right.size)
}

/**
 * Compares two chapter texts paragraph by paragraph, then word by word inside a paragraph
 * that was edited. Each inner list is one paragraph to show.
 */
export function diffChapters(before: string, after: string): DiffPart[][] {
  const rows: DiffPart[][] = []
  let removed: string[] = []
  let added: string[] = []

  function flush() {
    // Match every new paragraph with the next old one it resembles; the rest were cut or inserted.
    let next = 0
    for (const text of added) {
      const match = removed.findIndex((old, i) => i >= next && similar(old, text))
      if (match < 0) {
        rows.push([{ kind: 'added', text }])
        continue
      }
      for (; next < match; next++) rows.push([{ kind: 'removed', text: removed[next] }])
      rows.push(mergeParts(diffTokens(words(removed[next++]), words(text))))
    }
    for (; next < removed.length; next++) rows.push([{ kind: 'removed', text: removed[next] }])
    removed = []
    added = []
  }

  for (const part of diffTokens(paragraphs(before), paragraphs(after))) {
    if (part.kind === 'removed') removed.push(part.text)
    else if (part.kind === 'added') added.push(part.text)
    else {
      flush()
      rows.push([part])
    }
  }
  flush()
  return rows
}

function mergeParts(parts: DiffPart[]): DiffPart[] {
  const merged: DiffPart[] = []
  for (const part of parts) {
    const last = merged[merged.length - 1]
    if (last?.kind === part.kind) last.text += part.text
    else merged.push({ ...part })
  }
  return merged
}
