import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as T from 'three'
import { random } from '../src/attacks'
import { area, center, cut, DEPTH, HALF_H, HALF_W, original, type Line, type Polygon } from '../src/cut'
import { ENDING } from '../src/director'
import type { Frame } from '../src/frame'
import { Game } from '../src/game'
import { EXTRA, support, Tofu } from '../src/tofu'

// The pieces scatter at random; the same way on every run of these tests.
Math.random = random(5)
const stage = () => {
  const g = new Game()
  g.reset(1)
  const tofu = new Tofu(new T.Scene())
  let time = 0
  const show = (dt = 1 / 60, front = 20, end = -1) => {
    time += dt
    const f: Frame = {
      g,
      dt,
      time,
      tick: g.tick,
      x: g.x,
      hold: 0,
      front,
      end,
      tier: 'high',
      reduced: false,
    }
    tofu.update(f)
  }
  return { g, tofu, show }
}
const someLine = (rand: () => number): Line => ({ offset: rand() * 2.4 - 1.2, slope: rand() * 2 - 1 })

// The picture adds EXTRA on top of the block and nothing else. So the outline drawn has to be exactly
// what the same blades leave of a block that much taller.
const tall = (): Polygon => [
  { x: -HALF_W, y: -HALF_H },
  { x: HALF_W, y: -HALF_H },
  { x: HALF_W, y: HALF_H + EXTRA },
  { x: -HALF_W, y: HALF_H + EXTRA },
]
// How far a point lies outside a convex outline.
const beyond = (p: Polygon, x: number, y: number) =>
  Math.max(
    ...p.map((a, n) => {
      const b = p[(n + 1) % p.length]
      return ((x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y)
    }),
  )

test('the block drawn is the block the blades test, after any cuts, but for the extra height on top', () => {
  assert.ok(EXTRA > 0 && EXTRA <= 0.05 * 2 * HALF_H + 1e-9)
  const { g, tofu, show } = stage()
  const rand = random(7)
  let lifted = 0
  for (let run = 0; run < 60; run++) {
    g.poly = original()
    let whole = tall()
    tofu.reset()
    show()
    for (let i = 0; i < 6; i++) {
      const line = someLine(rand)
      const split = cut(g.poly, line)
      if (!split || area(split.kept) < 0.08) continue
      // The same side of the same blade, whichever half of the taller block is larger.
      const halves = cut(whole, line)!
      whole = halves.side === split.side ? halves.kept : halves.chip
      tofu.chip(split.chip, 0, split.side, line)
      g.poly = split.kept
      show()
      const at = tofu.body.geometry.getAttribute('position')
      const has = (x: number, y: number) => {
        for (let k = 0; k < at.count; k++)
          if (Math.hypot(at.getX(k) - x, at.getY(k) - y) < 1e-6) return true
        return false
      }
      const topped = g.poly.filter((v) => v.y === HALF_H).length > 1
      if (topped) lifted++
      const drawn = topped ? whole : g.poly
      for (const v of drawn) assert.ok(has(v.x, v.y), `corner ${v.x}, ${v.y} is missing`)
      // Every corner the rules know is there too, and only the top side has moved.
      for (const v of g.poly)
        assert.ok((topped && v.y === HALF_H) || has(v.x, v.y), `corner ${v.x}, ${v.y} moved`)
      // And nothing of the mesh sticks out of it.
      for (let k = 0; k < at.count; k++) {
        const x = at.getX(k),
          y = at.getY(k)
        assert.ok(at.getZ(k) <= 1e-6 && at.getZ(k) >= -DEPTH - 1e-6)
        assert.ok(beyond(drawn, x, y) <= 1e-6, `vertex ${k} is ${beyond(drawn, x, y)} outside`)
        if (y <= HALF_H)
          assert.ok(beyond(g.poly, x, y) <= 1e-6, `vertex ${k} is outside what the blades test`)
      }
      assert.ok([...at.array].every(Number.isFinite))
    }
  }
  assert.ok(lifted > 40, `only ${lifted} blocks still had their top`)
})

test('a piece cut off and the block left behind make up the whole, extra height included', () => {
  const rand = random(3)
  const size = (p: { n: number; px: Float64Array; py: Float64Array }) =>
    area(Array.from({ length: p.n }, (_, i) => ({ x: p.px[i], y: p.py[i] })))
  for (let run = 0; run < 200; run++) {
    const { g, tofu, show } = stage()
    show()
    const line = someLine(rand),
      split = cut(g.poly, line)
    if (!split) continue
    tofu.chip(split.chip, 0, split.side, line)
    const piece = tofu.debris.pieces.find((p) => p.on)!
    const halves = cut(tall(), line)!,
      [kept, chip] = halves.side === split.side ? [halves.kept, halves.chip] : [halves.chip, halves.kept]
    assert.ok(Math.abs(size(piece) - area(chip)) < 1e-9)
    // Until it moves it lies exactly against the cut.
    for (const v of chip)
      assert.ok(
        [...Array(piece.n).keys()].some(
          (i) => Math.hypot(piece.wx[i] - v.x, piece.wy[i] - HALF_H - v.y) < 1e-9,
        ),
      )
    assert.ok(Math.abs(size(piece) + area(kept) - area(tall())) < 1e-9)
  }
})

test('cut-off pieces come to rest on the board or the counter, never in them', () => {
  const rand = random(11)
  for (let run = 0; run < 40; run++) {
    const { g, tofu, show } = stage()
    g.x = rand() * 3.2 - 1.6
    show()
    for (let i = 0; i < 3; i++) {
      const net = run % 4 === 0
      const line = net ? { offset: g.x + rand() * 0.6 - 0.3, slope: 0 } : someLine(rand)
      if (!net) line.offset += g.x
      const split = cut(g.poly, line, { x: g.x, y: HALF_H })
      if (!split) continue
      g.poly = split.kept
      tofu.chip(split.chip, g.x, split.side, line)
      for (let k = 0; k < 20; k++) show()
    }
    const step = run % 2 ? 1 / 30 : 1 / 60
    for (let t = 0; t < 6; t += step) show(step)
    for (const p of tofu.debris.pieces) {
      if (!p.on) continue
      assert.ok(p.still, `run ${run}: a piece is still moving`)
      for (let i = 0; i < p.n; i++)
        assert.ok(p.wy[i] >= support(p.wx[i], p.z) - 1e-3, `run ${run}: ${p.wy[i]} at x ${p.wx[i]}`)
    }
  }
})

test('a piece cut off underneath lets the rest fall back to the board', () => {
  const { g, tofu, show } = stage()
  show()
  const line = { offset: 0.425, slope: 0, flat: true }
  const split = cut(g.poly, line)!
  tofu.chip(split.chip, g.x, split.side, line)
  g.poly = split.kept.map((v) => ({ x: v.x, y: v.y - 0.425 }))
  show(0)
  assert.ok(Math.abs(tofu.root.position.y - HALF_H - 0.425) < 1e-6, 'it starts where it was')
  for (let i = 0; i < 60; i++) show()
  assert.equal(tofu.root.position.y, HALF_H)
})

test('reset clears pieces, leans and the broken block', () => {
  const { g, tofu, show } = stage()
  show()
  const line = { offset: 0.1, slope: 0.4 }
  const split = cut(g.poly, line)!
  tofu.chip(split.chip, 0, split.side, line)
  g.poly = split.kept
  g.hits = 1
  g.speed = 6
  show()
  g.mode = 'lost'
  for (let i = 0; i < 10; i++) show(1 / 60, 20, i / 60)
  assert.equal(tofu.body.visible, false)
  assert.ok(tofu.debris.pieces.filter((p) => p.on).length > 15)
  g.reset(2)
  tofu.reset()
  show(0)
  assert.equal(tofu.body.visible, true)
  assert.equal(
    tofu.debris.pieces.some((p) => p.on),
    false,
  )
  assert.deepEqual(tofu.root.position.toArray(), [0, HALF_H, 20])
  assert.ok(tofu.body.matrix.equals(new T.Matrix4()))
})

test('the first hit of a run shakes the block hard, also right after a run with a single hit', () => {
  const { g, tofu, show } = stage()
  const shake = () => {
    g.reset(1)
    tofu.reset()
    show()
    g.hits = 1
    let low = 1
    for (let i = 0; i < 12; i++) {
      show()
      low = Math.min(low, tofu.body.matrix.elements[5])
    }
    return low
  }
  const first = shake(),
    second = shake()
  assert.ok(first < 0.94 && Math.abs(first - second) < 1e-9, `squashed to ${first}, then to ${second}`)
})

test('a corner meets the brow and the piece lands on the hat, whatever is left of it', () => {
  const sliver: Polygon = [
    { x: 0.3, y: -0.6 },
    { x: 0.38, y: -0.6 },
    { x: 0.5, y: 0.6 },
    { x: 0.44, y: 0.6 },
  ]
  const point: Polygon = [
    { x: -0.1, y: -0.6 },
    { x: 0.3, y: 0.2 },
    { x: -0.3, y: 0.5 },
  ]
  for (const poly of [original(), sliver, point]) {
    const { g, tofu, show } = stage()
    tofu.target = { brow: () => [0.1, 5.5, -1.4], crown: () => [0.2, 3.3, -1.9] }
    g.poly = poly
    g.x = 0.6
    show(1 / 60, 1.5)
    g.mode = 'won'
    const at = tofu.body.geometry.getAttribute('position')
    const v = new T.Vector3()
    const nearest = (to: number[]) => {
      tofu.root.updateMatrixWorld(true)
      let best = Infinity
      for (let i = 0; i < at.count; i++)
        best = Math.min(
          best,
          v
            .fromBufferAttribute(at, i)
            .applyMatrix4(tofu.root.matrixWorld)
            .distanceTo(new T.Vector3(...to)),
        )
      return best
    }
    for (let t = 0; t < ENDING.bonk; t += 1 / 60) show(1 / 60, 1.5, t)
    show(1 / 60, 1.5, ENDING.bonk)
    // The corner is rounded off by a hair.
    assert.ok(nearest([0.1, 5.5, -1.4]) < 0.06, `missed the brow by ${nearest([0.1, 5.5, -1.4])}`)
    // Beside his head it is drawn smaller, as in the original.
    assert.ok(tofu.root.scale.x >= 0.7 && tofu.root.scale.x <= 0.75, `drawn at ${tofu.root.scale.x}`)
    for (let t = ENDING.bonk; t < ENDING.perch + 2; t += 1 / 60) show(1 / 60, 1.5, t)
    tofu.root.updateMatrixWorld(true)
    const low = Math.min(...poly.map((p) => p.y))
    assert.ok(Math.abs(tofu.root.position.y + low - 3.3) < 1e-6)
    assert.deepEqual(tofu.root.scale.toArray(), [1, 1, 1])
    const middle = v.set(center(poly).x, center(poly).y, -DEPTH / 2).applyMatrix4(tofu.root.matrixWorld)
    assert.ok(Math.abs(middle.x - 0.2) < 0.2 && Math.abs(middle.z + 1.9) < 1e-6)
  }
})

test('between the brow and the hat it hangs upright, high above the head, then only falls', () => {
  const { g, tofu, show } = stage()
  tofu.target = { brow: () => [0, 5.5, -1.4], crown: () => [0, 3.3, -1.9] }
  show(1 / 60, 1.5)
  g.mode = 'won'
  for (let t = 0; t < 1.8; t += 1 / 60) show(1 / 60, 1.5, t)
  let last = Infinity
  for (let t = 1.85; t < ENDING.perch; t += 1 / 60) {
    show(1 / 60, 1.5, t)
    assert.ok(Math.abs(tofu.root.quaternion.w) > 0.9999, `it is still turning at ${t}`)
    assert.equal(tofu.root.scale.y, 1, `it is still growing at ${t}`)
    const foot = tofu.root.position.y - HALF_H
    if (t < 2.05) assert.ok(foot > 3.3 + 2.2, `only ${foot - 3.3} above the hat at ${t}`)
    assert.ok(foot < last && foot > 3.3)
    last = foot
  }
  show(1 / 60, 1.5, ENDING.perch + 0.01)
  assert.ok(Math.abs(tofu.root.position.y - HALF_H - 3.3) < 1e-6)
})

test('on its way to the brow and back it changes size smoothly, and a new run starts at full size', () => {
  const { g, tofu, show } = stage()
  tofu.target = { brow: () => [0, 5.5, -1.4], crown: () => [0, 3.3, -1.9] }
  show(1 / 60, 1.5)
  g.mode = 'won'
  let last = 1
  for (let t = 0; t < ENDING.perch + 0.1; t += 1 / 60) {
    show(1 / 60, 1.5, t)
    const size = tofu.root.scale.x
    assert.ok(Math.abs(size - last) < 0.03, `from ${last} to ${size} at ${t}`)
    last = size
  }
  for (let t = 0; t < 1; t += 1 / 60) show(1 / 60, 1.5, t)
  assert.ok(tofu.root.scale.x < 1)
  g.reset(2)
  tofu.reset()
  show(0)
  assert.equal(tofu.root.scale.x, 1)
})
