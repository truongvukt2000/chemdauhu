import test from 'node:test'
import assert from 'node:assert/strict'
import { Clock, Game } from '../src/game'
import { aim, HZ, LIMIT, schedule, SPEED } from '../src/attacks'
import { HALF_H, HALF_W, original, cut, area, FULL } from '../src/cut'
for (const level of ['normal', 'easy'] as const) {
  test(level + ' • feasible from any lane after reaction delay and slow frame', () => {
    for (let seed = 0; seed < 250; seed++) {
      const cues = schedule(seed, level)
      let prev = 0
      for (const c of cues) {
        assert.ok(c.start > prev && c.impact < 60 * HZ)
        prev = c.impact
        for (let i = -20; i <= 20; i++) {
          const x = (i * LIMIT) / 20,
            a = aim(c, x)
          assert.ok(Math.abs(a.safe) <= LIMIT)
          assert.ok(Math.abs(a.safe - x) < SPEED * ((c.impact - c.start) / HZ - 0.25 - 0.25))
          for (const line of a.lines) {
            assert.ok(Math.abs(a.safe - line.offset) > HALF_W + Math.abs(line.slope) * HALF_H + 0.23)
          }
        }
      }
    }
  })
  test(level + ' • full 60s runs including 4 FPS', () => {
    for (const dt of [1 / 60, 0.1, 0.25]) {
      const g = new Game(),
        clock = new Clock()
      g.reset(8172, level)
      while (g.mode === 'playing') {
        const target = g.attack && g.tick - g.attack.start >= 30 ? g.attack.safe : undefined
        clock.advance(dt, () => g.step({ axis: 0, target }))
      }
      assert.equal(g.mode, 'won')
      assert.equal(g.percent, 100)
      assert.equal(g.distance, 300)
      assert.equal(g.combo, g.cues.length)
    }
  })
}
test('pause freezes aim, loss and replay', () => {
  const g = new Game()
  g.reset(111, 'normal')
  while (!g.attack) g.step({ axis: 0 })
  const tick = g.tick
  g.pause()
  for (let i = 0; i < 500; i++) g.step({ axis: 1 })
  assert.equal(g.tick, tick)
  assert.equal(g.x, 0)
  g.resume()
  while (g.mode === 'playing') g.step({ axis: 0 })
  assert.equal(g.mode, 'lost')
  assert.ok(g.percent < 10)
  const cues = g.cues
  g.reset(111, 'normal')
  assert.deepEqual(g.cues, cues)
  assert.equal(g.percent, 100)
  assert.equal(g.tick, 0)
  assert.equal(g.attack, undefined)
})
test('stable ordered impacts, simultaneous duplicates count only once', () => {
  const g = new Game()
  g.reset(1, 'normal')
  let chips = 0
  g.chip = () => chips++
  g.cues[0].start = 1
  g.cues[0].impact = 2
  g.step({ axis: 0 })
  g.attack!.lines = [0, 0, -0.45, 0.45].map((offset) => ({ slope: 0, offset }))
  for (let i = 0; i < 120; i++) g.step({ axis: 0 })
  assert.equal(g.percent, 25)
  assert.equal(chips, 2)
  assert.equal(g.index, 1)
})
test('all stages lock to remaining polygon and retain a reachable exit', () => {
  for (let seed = 0; seed < 1000; seed++) {
    let p = original()
    const cues = schedule(seed, seed % 2 ? 'normal' : 'easy')
    for (const cue of cues) {
      const x = Math.sin(seed + cue.id) * LIMIT
      const a = aim(cue, x, p)
      assert.ok(Math.abs(a.safe) <= LIMIT)
      assert.ok(Math.abs(a.safe - x) < SPEED * ((a.impact - a.start) / HZ - 0.5))
      for (const l of a.lines)
        for (const delta of [-0.31, 0, 0.31]) {
          assert.equal(cut(p, l, { x: a.safe + delta, y: 0 }), null)
        }
      const hit = cut(p, a.lines[0], { x, y: 0 })
      assert.ok(hit)
      p = area(hit.kept) < FULL * 0.1 ? original() : hit.kept
    }
    const g = new Game()
    g.reset(seed, 'normal')
    while (g.mode === 'playing') g.step({ axis: 0 })
    assert.equal(g.mode, 'lost')
  }
})

test('clamping a stall never skips an impact or spawns a second one', () => {
  const g = new Game(),
    clock = new Clock()
  g.reset(9, 'normal')
  const seen: string[] = []
  g.event = (ev) => seen.push(ev)
  while (g.tick < g.cues[0].impact - 2) g.step({ axis: 0 })
  const start = g.tick
  clock.advance(5, () => g.step({ axis: 0 }))
  assert.equal(g.tick, start + 30)
  assert.deepEqual(seen, ['warn', 'hit'])
  assert.equal(g.index, 1)
})
test('exactly ten percent survives and idle only cuts after the warning', () => {
  const g = new Game()
  g.reset(0, 'normal')
  g.poly = [
    { x: 0, y: -0.8 },
    { x: 0.36, y: -0.8 },
    { x: 0.36, y: 0.8 },
    { x: 0, y: 0.8 },
  ]
  g.cues[0].start = 1
  g.cues[0].impact = 4
  g.step({ axis: 0 })
  g.attack!.lines = [{ offset: 0.18, slope: 0 }]
  g.step({ axis: 0 })
  g.step({ axis: 0 })
  assert.ok(Math.abs(g.percent - 20) < 1e-9)
  g.step({ axis: 0 })
  assert.ok(Math.abs(g.percent - 10) < 1e-9)
  assert.equal(g.mode, 'playing')
})
