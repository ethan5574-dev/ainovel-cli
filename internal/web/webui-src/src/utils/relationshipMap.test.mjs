import assert from 'node:assert/strict'
import { defaultCenter, flowerLayout, relationsOf } from './relationshipMap.ts'

const people = [
  { name: 'Khiêm', role: 'mentor', tier: 'core' },
  { name: 'Lệ', role: 'protagonist', tier: 'core' },
  { name: 'Huy', role: 'supporting', tier: 'important' },
]
const links = [
  { character_a: 'Lệ', character_b: 'Thọ', relation: 'x', chapter: 18 },
  { character_a: 'Huy', character_b: 'Lệ', label: 'đồng đội', relation: 'y', chapter: 3 },
  { character_a: 'Lệ', character_b: 'Khiêm', label: 'cấp trên', relation: 'z', chapter: 1 },
  { character_a: 'Huy', character_b: 'Khiêm', relation: 'w', chapter: 2 },
]
assert.equal(defaultCenter(links, people), 'Lệ')
assert.equal(defaultCenter(links.slice(3), [people[1]]), 'Huy', 'a lead without relations is not a useful centre')
assert.equal(defaultCenter([], people), '')
assert.deepEqual(relationsOf('Lệ', links, people).map((r) => r.name), ['Khiêm', 'Huy', 'Thọ'], 'unknown people come last')
assert.deepEqual(relationsOf('Khiêm', links, people).map((r) => r.name), ['Lệ', 'Huy'])

// A person takes about 128 x 76 including the circle: no two may collide, at any cast size.
for (let n = 1; n <= 80; n++) {
  const { width, height, points } = flowerLayout(n)
  assert.equal(points.length, n)
  const all = [...points, { x: width / 2, y: height / 2 }]
  all.forEach((a, i) => {
    assert.ok(a.x >= 60 && a.x <= width - 60 && a.y >= 30 && a.y <= height - 60, `n=${n}: point ${i} leaves the canvas`)
    all.slice(i + 1).forEach((b) => {
      assert.ok(Math.abs(a.x - b.x) >= 128 || Math.abs(a.y - b.y) >= 76, `n=${n}: overlap ${JSON.stringify([a, b])}`)
    })
  })
}
console.log('relationshipMap.test.mjs: all assertions passed')
