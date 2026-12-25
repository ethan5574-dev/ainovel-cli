import assert from 'node:assert/strict'
import { splitForSpeech } from './speechText.ts'

assert.deepEqual(splitForSpeech('  ***  '), [])
assert.deepEqual(splitForSpeech('—'), [])
assert.deepEqual(splitForSpeech('Lệ bấm máy.\n Rồi cô nghe.'), ['Lệ bấm máy. Rồi cô nghe.'])
assert.deepEqual(splitForSpeech('“Đi đâu?” Cô hỏi. Không ai đáp.', 20), ['“Đi đâu?” Cô hỏi.', 'Không ai đáp.'])
assert.deepEqual(splitForSpeech('Giá 1.996 đồng.', 5), ['Giá', '1.996', 'đồng.'])

const long = Array.from({ length: 120 }, (_, i) => `từ${i}${i % 9 === 8 ? ',' : ''}`).join(' ') + '. Hết.'
const pieces = splitForSpeech(long, 80)
assert.ok(pieces.every((piece) => piece.length <= 80))
assert.equal(pieces.join(' '), long, 'no word may be lost or moved')

console.log('speechText.test.mjs: all assertions passed')
