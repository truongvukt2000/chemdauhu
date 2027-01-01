import test from 'node:test'
import assert from 'node:assert/strict'
import { area, original, FULL, cut, center, HALF_W, HALF_H } from '../src/cut'
import { extrude } from '../src/mesh'
import { Vector3 } from 'three'
test('world, tie, repeated and outside cuts', () => {
  const shape = original(),
    first = cut(shape, { offset: 2, slope: 0 }, { x: 2, y: 0 })!.kept
  assert.equal(area(first), FULL / 2)
  assert.equal(cut(first, { offset: 0, slope: 0 }), null)
  assert.equal(area(cut(first, { offset: -HALF_W / 2, slope: 0 })!.kept), FULL / 4)
  for (const offset of [HALF_W, HALF_W + 1, -HALF_W, HALF_W - 1e-11])
    assert.equal(cut(shape, { offset, slope: 0 }), null)
  assert.equal(cut(shape, { offset: HALF_W + HALF_H, slope: 1 }), null)
  assert.equal(cut(first, { offset: 0.2, slope: 0 }), null)
})
test('diagonal through corners, translated in XY', () => {
  const slope = HALF_W / HALF_H
  const hit = cut(original(), { offset: 3 - slope, slope }, { x: 3, y: 1 })!
  assert.equal(hit.kept.length, 3)
  assert.equal(area(hit.kept), FULL / 2)
})
test('conservation, closed manifold and outward normals', () => {
  let p = original()
  for (let i = 0; i < 1000; i++) {
    const c = center(p),
      slope = Math.sin(i) * 1.7
    const hit = cut(p, { offset: c.x - slope * c.y + 0.12 * Math.cos(i), slope })
    if (!hit) continue
    assert.ok(Math.abs(area(p) - area(hit.kept) - area(hit.chip)) < 1e-10)
    p = hit.kept
    const g = extrude(p),
      pos = g.getAttribute('position'),
      n = g.getAttribute('normal')
    const m = center(p),
      edges = new Map<string, number>()
    for (let k = 0; k < pos.count; k += 3) {
      for (let j = 0; j < 3; j++) {
        const a = new Vector3().fromBufferAttribute(pos, k + j),
          b = new Vector3().fromBufferAttribute(pos, k + ((j + 1) % 3))
        const key = a.toArray() + '>' + b.toArray()
        edges.set(key, (edges.get(key) ?? 0) + 1)
        assert.ok(a.sub(new Vector3(m.x, m.y, 0)).dot(new Vector3().fromBufferAttribute(n, k + j)) > 0)
      }
    }
    for (const [e, count] of edges) {
      assert.equal(count, 1)
      assert.equal(edges.get(e.split('>').reverse().join('>')), 1)
    }
    g.dispose()
    if (area(p) < FULL * 0.1) p = original()
  }
})
