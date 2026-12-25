// Pure text helpers for reading a chapter aloud, importable from Node tests.

const PIECE_CHARS = 200

// Cuts a paragraph into short pieces at sentence ends, so the first sound comes quickly.
// Text with nothing to say, such as a "***" scene break, gives no pieces.
export function splitForSpeech(text: string, max = PIECE_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  const sentences = clean.split(/(?<=[.!?…]["'”’»)\]]*) /u)
  const pieces: string[] = []
  let current = ''
  const add = (part: string) => {
    if (current && current.length + 1 + part.length > max) {
      pieces.push(current)
      current = ''
    }
    current = current ? `${current} ${part}` : part
  }
  for (const sentence of sentences) {
    if (sentence.length <= max) {
      add(sentence)
      continue
    }
    // A very long sentence: break at commas, then at words.
    for (const clause of sentence.split(/(?<=[,;:–—]) /u)) {
      if (clause.length <= max) add(clause)
      else clause.split(' ').forEach(add)
    }
  }
  if (current) pieces.push(current)
  return pieces.filter((piece) => /[\p{L}\p{N}]/u.test(piece))
}
