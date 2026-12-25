import assert from 'node:assert/strict'
import { diffChapters } from './textDiff.ts'

const side = (rows, skip) => rows
  .map((parts) => parts.filter((p) => p.kind !== skip).map((p) => p.text).join(''))
  .filter(Boolean)

assert.deepEqual(diffChapters('Một.\n\nHai.', 'Một.\n\nHai.'), [
  [{ kind: 'same', text: 'Một.' }],
  [{ kind: 'same', text: 'Hai.' }],
])
assert.deepEqual(diffChapters('Lệ đi về phía sông.', 'Lệ chạy về phía sông.'), [[
  { kind: 'same', text: 'Lệ ' },
  { kind: 'removed', text: 'đi' },
  { kind: 'added', text: 'chạy' },
  { kind: 'same', text: ' về phía sông.' },
]])

// An edited paragraph next to a deleted one still shows only the edited word.
assert.deepEqual(diffChapters('Lệ lật lại, chậm hơn.\n\nMột tờ giấy mất.', 'Lệ lật lại, nhanh hơn.'), [
  [
    { kind: 'same', text: 'Lệ lật lại, ' },
    { kind: 'removed', text: 'chậm' },
    { kind: 'added', text: 'nhanh' },
    { kind: 'same', text: ' hơn.' },
  ],
  [{ kind: 'removed', text: 'Một tờ giấy mất.' }],
])

// Whatever changed, both texts can be read back in full and in order.
const before = Array.from({ length: 60 }, (_, i) => `Đoạn ${i} cũ, có vài chữ.`)
const after = before.filter((_, i) => i % 7).map((p, i) => (i % 5 ? p : `${p} Thêm.`)).concat('Kết mới.')
const rows = diffChapters(before.join('\n\n'), after.join('\n\n'))
assert.deepEqual(side(rows, 'added'), before)
assert.deepEqual(side(rows, 'removed'), after)

// A chapter rewritten from scratch stays fast.
const big = (word) => Array.from({ length: 9000 }, (_, i) => `${word}${i}`).join(' ')
const started = Date.now()
assert.equal(diffChapters(big('a'), big('b')).length, 2)
assert.ok(Date.now() - started < 1000)
console.log('textDiff ok')
