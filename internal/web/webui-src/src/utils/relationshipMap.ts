// Pure layout for the relationship map: one person in the middle, everyone they know around them.
// Kept free of React/DOM imports so Node can test it directly.

interface Person { name: string; role?: string; tier?: string }
interface Link { character_a: string; character_b: string; label?: string; relation: string; chapter: number }

export interface Relation { name: string; label: string; relation: string; chapter: number }

const TIER_RANK: Record<string, number> = { core: 0, important: 1, secondary: 2, decorative: 3 }

export function relationsOf(center: string, links: Link[], people: Person[]): Relation[] {
  const rank = new Map(people.map((p) => [p.name, TIER_RANK[p.tier ?? ''] ?? 1]))
  return links
    .filter((l) => l.character_a === center || l.character_b === center)
    .map((l) => ({
      name: l.character_a === center ? l.character_b : l.character_a,
      label: l.label ?? '',
      relation: l.relation,
      chapter: l.chapter,
    }))
    .sort((a, b) => (rank.get(a.name) ?? 4) - (rank.get(b.name) ?? 4) || b.chapter - a.chapter)
}

export function defaultCenter(links: Link[], people: Person[]): string {
  const count = (name: string) => links.filter((l) => l.character_a === name || l.character_b === name).length
  const lead = people.find((p) => /protagonist|nhân vật chính|主角/i.test(p.role ?? '') && count(p.name) > 0)
  if (lead) return lead.name
  const names = [...new Set(links.flatMap((l) => [l.character_a, l.character_b]))]
  return names.sort((a, b) => count(b) - count(a))[0] ?? ''
}

// Rings grow outwards, so a large cast makes the canvas bigger instead of packing names together.
export function flowerLayout(count: number): { width: number; height: number; points: { x: number; y: number }[] } {
  const rings: number[] = []
  if (count <= 10) {
    rings.push(count)
  } else {
    let left = count
    for (let capacity = 8; left > 0; capacity += 7) {
      const size = Math.min(left, capacity)
      rings.push(size)
      left -= size
    }
  }
  const single = rings.length === 1
  const rx = (ring: number) => (single ? 340 : 235 + ring * 190)
  const ry = (ring: number) => (single ? 240 : 165 + ring * 140)
  const width = 2 * (rx(rings.length - 1) + 75)
  const height = 2 * (ry(rings.length - 1) + 62)
  const points = rings.flatMap((size, ring) =>
    Array.from({ length: size }, (_, i) => {
      const angle = -Math.PI / 2 + ((i + (ring % 2 ? 0.5 : 0)) * 2 * Math.PI) / size
      return { x: width / 2 + rx(ring) * Math.cos(angle), y: height / 2 + ry(ring) * Math.sin(angle) }
    }),
  )
  return { width, height, points }
}
