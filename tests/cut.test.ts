import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { random } from '../src/attacks'
import {
  area,
  center,
  cut,
  danger,
  FULL,
  HALF_H,
  HALF_W,
  original,
  type Line,
  type Point,
  type Polygon,
} from '../src/cut'

const home: Point = { x: 0, y: HALF_H }
const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
// Written out again from the definition of a blade, so the tests do not lean on the code they check.
const beyond = (v: Point, l: Line, o = home) =>
  l.flat ? o.y + v.y - l.offset : o.x + v.x - l.slope * (o.y + v.y) - l.offset

// Strictly counter-clockwise turns only, give or take rounding on points that share an edge.
function convex(p: Polygon) {
  assert.ok(p.length >= 3)
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = p[(i + 1) % p.length],
      c = p[(i + 2) % p.length]
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    assert.ok(turn >= -1e-9, `corner ${i} turns inwards by ${turn}`)
  }
}
// What is left of a tofu after a few random blades, never less than a losing crumb.
function leftover(rand: () => number, blades: number) {
  let p = original()
  for (let i = 0; i < blades; i++) {
    const c = center(p),
      slope = rand() * 2 - 1
    const at = { x: c.x + (rand() - 0.5) * 0.5, y: c.y + HALF_H }
    const split = cut(p, { offset: at.x - slope * at.y, slope })
    if (split && area(split.kept) > FULL * 0.1) p = split.kept
  }
  return p
}

test('the tofu is 1.0 wide, 1.2 high and stands on the board', () => {
  near(FULL, 1.2)
  near(HALF_W * 2, 1)
  near(HALF_H * 2, 1.2)
  convex(original())
  near(center(original()).x, 0)
  near(center(original()).y, 0)
})

test('a cut loses nothing, keeps the larger part and puts each part on its own side', () => {
  const rand = random(11)
  let cuts = 0
  for (let i = 0; i < 20000; i++) {
    const p = leftover(rand, i % 5),
      flat = rand() < 0.2
    const line: Line = flat
      ? { offset: rand() * 1.3 - 0.05, slope: 0, flat }
      : { offset: rand() * 3 - 1.5, slope: rand() * 2 - 1 }
    const origin = { x: rand() - 0.5, y: HALF_H }
    const split = cut(p, line, origin)
    if (!split) continue
    cuts++
    near(area(split.kept) + area(split.chip), area(p))
    assert.ok(area(split.kept) >= area(split.chip) - 1e-9)
    assert.ok(area(split.chip) > 0)
    assert.equal(Math.abs(split.side), 1)
    for (const v of split.chip) assert.ok(beyond(v, line, origin) * split.side >= -2e-9)
    for (const v of split.kept) assert.ok(beyond(v, line, origin) * split.side <= 2e-9)
  }
  assert.ok(cuts > 8000, `only ${cuts} blades touched anything`)
})

test('long series of random cuts stay convex and inside the piece they came from', () => {
  const rand = random(5)
  for (let run = 0; run < 400; run++) {
    let p = original()
    for (let i = 0; i < 40; i++) {
      const c = center(p),
        slope = rand() * 2 - 1
      const split = cut(p, { offset: c.x + (rand() - 0.5) * 0.3 - slope * (c.y + HALF_H), slope })
      if (!split) continue
      for (const part of [split.kept, split.chip]) {
        convex(part)
        for (const v of part) assert.ok(Math.abs(v.x) <= HALF_W + 1e-9 && Math.abs(v.y) <= HALF_H + 1e-9)
      }
      p = split.kept
      if (area(p) < 1e-4) break
    }
  }
})

test('a tie keeps the left part, or the lower one under a level blade', () => {
  const upright = cut(original(), { offset: 0, slope: 0 })!
  near(area(upright.kept), FULL / 2)
  assert.equal(upright.side, 1)
  near(Math.max(...upright.kept.map((v) => v.x)), 0)
  const level = cut(original(), { offset: HALF_H, slope: 0, flat: true })!
  near(area(level.kept), FULL / 2)
  assert.equal(level.side, 1)
  near(Math.max(...level.kept.map((v) => v.y)), 0)
  // Corner to corner: two equal triangles.
  const slope = HALF_W / HALF_H
  const corners = cut(original(), { offset: -slope * HALF_H, slope })!
  assert.equal(corners.kept.length, 3)
  near(area(corners.kept), FULL / 2)
  assert.equal(corners.side, 1)
})

test('slanted blades: offset is where they meet the wood, slope is how far they lean right', () => {
  // Meets the board at the left corner and leans out to the middle of the top.
  const line = { offset: -HALF_W, slope: HALF_W / (2 * HALF_H) }
  const split = cut(original(), line)!
  assert.equal(split.side, -1)
  near(area(split.chip), FULL / 4)
  assert.equal(split.chip.length, 3)
  // The same blade against a tofu that has moved along with it.
  const moved = cut(original(), { ...line, offset: line.offset + 1.3 }, { x: 1.3, y: HALF_H })!
  near(area(moved.chip), FULL / 4)
})

test('level blades are measured up from the board and ignore where the tofu stands', () => {
  for (const x of [-1.6, 0, 1.2]) {
    const split = cut(original(), { offset: 0.3, slope: 0, flat: true }, { x, y: HALF_H })!
    near(area(split.chip), 0.3)
    assert.equal(split.side, -1)
    near(Math.min(...split.kept.map((v) => v.y)), 0.3 - HALF_H)
  }
  assert.equal(cut(original(), { offset: 1.2, slope: 0, flat: true }), null)
  assert.equal(cut(original(), { offset: 0, slope: 0, flat: true }), null)
})

test('blades that only touch an edge or a corner leave the tofu whole', () => {
  for (const offset of [HALF_W, -HALF_W, HALF_W + 1, HALF_W - 1e-11])
    assert.equal(cut(original(), { offset, slope: 0 }), null)
  assert.equal(cut(original(), { offset: HALF_W, slope: 0.5 }), null)
  // The second pass of the same blade finds nothing to cut.
  const once = cut(original(), { offset: 0.1, slope: 0.4 })!.kept
  assert.equal(cut(once, { offset: 0.1, slope: 0.4 }), null)
})

test('danger() marks exactly the positions where cut() cuts', () => {
  const rand = random(23)
  for (let i = 0; i < 300; i++) {
    const p = leftover(rand, i % 6)
    const line = { offset: rand() * 4 - 2, slope: rand() * 2 - 1 }
    const [lo, hi] = danger(p, line)
    assert.ok(hi > lo)
    for (let x = lo - 0.3; x <= hi + 0.3; x += 0.002) {
      // A sliver thinner than this is below what cut() calls a piece.
      if (Math.abs(x - lo) < 1e-3 || Math.abs(x - hi) < 1e-3) continue
      const split = cut(p, line, { x, y: HALF_H })
      assert.equal(
        !!split,
        x > lo && x < hi,
        `blade ${JSON.stringify(line)} at ${x}, danger ${lo}..${hi}`,
      )
    }
  }
})
