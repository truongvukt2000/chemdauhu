import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import {
  aim,
  HZ,
  KEY_SPEED,
  LIMIT,
  random,
  route,
  RUN,
  schedule,
  SCORE,
  strike,
  threat,
  type Attack,
  type Cue,
  type Kind,
} from '../src/attacks'
import { area, center, cut, danger, FULL, HALF_H, original, type Polygon } from '../src/cut'
import { Game } from '../src/game'

// The pace and the thinking time that aim() promises its gaps for.
const PACE = 3.4,
  NOTICE = 0.25
const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
const inside = (a: Pick<Attack, 'lines' | 'net'>, p: Polygon, x: number) =>
  threat(a, p).some(([lo, hi]) => x > lo && x < hi)

// Total width still open to somebody at `x`, counted on a grid and without the helpers in
// attacks.ts: wait `notice` after each raise, walk at `pace`, be clear of every blade as it lands.
const STEP = 0.01,
  CELLS = Math.round((2 * LIMIT) / STEP) + 1
function reachable(now: number, x: number, list: Attack[], p: Polygon, pace: number, notice: number) {
  const at = (i: number) => i * STEP - LIMIT
  let open = new Uint8Array(CELLS)
  open[Math.round((x + LIMIT) / STEP)] = 1
  let free = now
  for (const a of [...list].sort((m, n) => m.impact - n.impact)) {
    const ready = Math.max(free, a.raise + notice * HZ)
    const reach = Math.floor((pace * Math.max(0, a.impact - ready)) / HZ / STEP + 1e-9)
    const next = new Uint8Array(CELLS)
    for (let i = 0; i < CELLS; i++)
      if (open[i]) next.fill(1, Math.max(0, i - reach), Math.min(CELLS, i + reach + 1))
    const spans = threat(a, p)
    for (let i = 0; i < CELLS; i++) if (spans.some(([lo, hi]) => at(i) > lo && at(i) < hi)) next[i] = 0
    open = next
    free = Math.max(free, a.impact)
  }
  return open.reduce((n, v) => n + v, 0) * STEP
}

// Somebody who reacts after 0.16 s and moves with the arrow keys plays through many runs.
type Raised = { attack: Attack; x: number; poly: Polygon; tick: number; pending: Attack[] }
function raisedInPlay(seeds: number) {
  const out: Raised[] = []
  for (let seed = 1; seed <= seeds; seed++) {
    const g = new Game()
    g.reset(seed * 7919)
    g.event = (e) => {
      if (e.type === 'raise')
        out.push({ attack: e.attack, x: g.x, poly: g.poly, tick: g.tick, pending: [...g.attacks] })
    }
    while (g.mode === 'playing') {
      const known = g.attacks.filter((a) => a.raise + 0.16 * HZ <= g.tick)
      const gap = route(g.tick, g.x, known, g.poly) - g.x
      g.step({ axis: Math.abs(gap) < 0.03 ? 0 : Math.sign(gap) })
    }
  }
  return out
}
const played = raisedInPlay(200)
const ofKind = (...kinds: Kind[]) => played.filter((r) => kinds.includes(r.attack.kind))

test('SCORE keeps the times written in docs/REFERENCE.md', () => {
  const rows = readFileSync(new URL('../docs/REFERENCE.md', import.meta.url), 'utf8')
    .split('\n')
    .filter((row) => /^\| [1-6] \|/.test(row))
    .map((row) => row.split('|').map((cell) => cell.trim()))
  assert.equal(rows.length, 6)
  const numbers = (cell: string) =>
    (cell.match(/\d+,\d+/g) ?? []).map((n) => Number(n.replace(',', '.')))
  rows.forEach(([, , span, , hits, flights], stage) => {
    const { beats, flight } = SCORE[stage]
    const at = beats.map(([t]) => t)
    assert.deepEqual(span.split('–').map(Number), [stage * 10, stage * 10 + 10])
    // The table spells out the ends of a long stage only, so every time in it must be a real one.
    for (const t of numbers(hits.replace('mỗi 0,8 giây', '')))
      assert.ok(at.includes(t), `stage ${stage + 1}: ${t} is in the document but not in SCORE`)
    assert.equal(numbers(flights)[0], flight)
  })
  assert.equal(numbers(rows[2][5])[1], 1.08)
  assert.equal(numbers(rows[5][5])[1], 0.95)
})

test('SCORE: stages in order, each with its own blades, all inside the run', () => {
  const times = (stage: number, ...kinds: Kind[]) =>
    SCORE[stage].beats.filter(([, k]) => !kinds.length || kinds.includes(k)).map(([t]) => t)
  assert.deepEqual(times(0), [2.8, 4.2, 5.6, 7, 8.4, 9.8])
  assert.deepEqual(times(0), times(0, 'slash'))
  times(1).forEach((t, i) => near(t, 11 + 0.8 * i))
  assert.equal(times(1).length, 12)
  assert.equal(times(1, 'pair').length, 2)
  assert.deepEqual(times(1, 'cross'), [19.8])
  assert.deepEqual(times(2, 'net'), [27.43, 28.63, 29.8])
  const crossing = times(2, 'slash', 'pair', 'cross')
  assert.equal(crossing[0], 21.83)
  assert.equal(crossing.at(-1), 26)
  for (let i = 1; i < crossing.length; i++) near(crossing[i] - crossing[i - 1], 0.7, 0.031)
  assert.deepEqual(times(3, 'ghost'), times(3))
  assert.equal(times(3)[0], 31.47)
  assert.equal(times(3).at(-1), 39.37)
  assert.equal(times(4)[0], 40.7)
  assert.equal(times(4).at(-1), 49.95)
  assert.ok(times(4).length > times(1).length)
  assert.deepEqual(times(5, 'final'), [59.45])
  const volleys = times(5, 'volley')
  const bursts = volleys.filter((t, i) => !i || t - volleys[i - 1] > 0.5)
  assert.equal(bursts.length, 5)

  const all = SCORE.flatMap(({ beats }) => beats.map(([t]) => t))
  for (let i = 1; i < all.length; i++) assert.ok(all[i] > all[i - 1])
  SCORE.forEach(({ beats }, stage) => {
    for (const [t] of beats) assert.ok(t > stage * 10 && t < stage * 10 + 10)
  })
})

test('schedule() is the score in ticks, the same for the same seed', () => {
  const cues = schedule(42)
  assert.deepEqual(schedule(42), cues)
  assert.notDeepEqual(schedule(43), cues)
  assert.equal(
    cues.length,
    SCORE.reduce((n, s) => n + s.beats.length, 0),
  )
  assert.deepEqual(
    cues.map((c) => [c.stage, c.kind, c.impact]),
    SCORE.flatMap(({ beats }, stage) => beats.map(([t, kind]) => [stage, kind, Math.round(t * HZ)])),
  )
  cues.forEach((c, i) => {
    const { raise, flight } = SCORE[c.stage]
    const fly = c.kind === 'net' ? 1.08 : c.kind === 'final' ? 0.95 : flight
    assert.equal(c.id, i)
    assert.equal(c.impact - c.launch, Math.round(fly * HZ))
    assert.equal(c.launch - c.raise, Math.round(raise * HZ))
    // Practice starts at a stage, so nothing may begin before its own stage does.
    assert.ok(c.raise > c.stage * 10 * HZ && c.impact < RUN * HZ)
    // step() takes cues off the front of the list as their time comes.
    if (i) assert.ok(c.raise >= cues[i - 1].raise && c.impact > cues[i - 1].impact)
    assert.ok(Number.isInteger(c.seed) && c.seed >= 0 && c.seed < 2 ** 32)
  })
  // The blades of two runs differ, their times do not.
  const other = schedule(43)
  assert.deepEqual(
    other.map((c) => c.impact),
    cues.map((c) => c.impact),
  )
  assert.ok(other.filter((c, i) => c.seed === cues[i].seed).length < 2)
})

test('aim() answers the same for the same question and leaves its arguments alone', () => {
  for (const { attack, x, poly, pending } of played.slice(0, 2000)) {
    const cue: Cue = {
      id: attack.id,
      stage: attack.stage,
      kind: attack.kind,
      raise: attack.raise,
      launch: attack.launch,
      impact: attack.impact,
      seed: attack.seed,
    }
    const others = Object.freeze(pending.filter((a) => a !== attack)) as Attack[]
    assert.deepEqual(aim(cue, x, poly, others), attack)
  }
})

test('every blade goes for a whole tofu that stands still', () => {
  const rand = random(3)
  for (let seed = 0; seed < 300; seed++)
    for (const cue of schedule(seed * 31 + 5)) {
      const x = (rand() * 2 - 1) * LIMIT
      assert.ok(inside(aim(cue, x), original(), x), `seed ${seed}: ${cue.kind} misses ${x}`)
    }
})

test('in play only the chasing blades of a volley look past where the tofu is', () => {
  const rate = (list: Raised[]) => list.filter((r) => inside(r.attack, r.poly, r.x)).length / list.length
  const whole = (r: Raised) => area(r.poly) === FULL
  assert.equal(rate(ofKind('slash', 'pair', 'cross', 'net', 'ghost', 'final').filter(whole)), 1)
  // These are aimed at where the earlier blades of the burst will have pushed the player.
  const volley = rate(ofKind('volley'))
  assert.ok(volley > 0.7, `only ${volley} of the volley blades are aimed at the tofu`)
  const first = ofKind('volley').filter((r) => r.pending.length === 1)
  assert.ok(first.length > 200)
  assert.equal(rate(first.filter(whole)), 1)
})

test('a damaged tofu is still a target', () => {
  const rand = random(8)
  let count = 0,
    struck = 0
  for (let seed = 0; seed < 200; seed++)
    for (const cue of schedule(seed)) {
      let p = original()
      for (let i = 0; i < 6; i++) {
        const c = center(p),
          slope = rand() * 2 - 1
        const split = cut(p, { offset: c.x + (rand() - 0.5) * 0.5 - slope * (c.y + HALF_H), slope })
        if (split && area(split.kept) > FULL * 0.3) p = split.kept
      }
      const x = (rand() * 2 - 1) * LIMIT
      count++
      if (inside(aim(cue, x, p), p, x)) struck++
    }
  assert.ok(struck / count > 0.9, `${struck} of ${count}`)
})

test('every attack leaves a gap the player can still reach', () => {
  const closed = (list: Raised[], pace: number, notice: number) =>
    list.filter((r) => reachable(r.tick, r.x, r.pending, r.poly, pace, notice) <= 0).length / list.length
  assert.equal(closed(ofKind('slash', 'pair', 'cross', 'net', 'ghost', 'final'), PACE, NOTICE), 0)
  // A burst can corner somebody who already dodged late. Fast fingers still get out of nearly all.
  const volley = ofKind('volley')
  assert.ok(closed(volley, PACE, NOTICE) < 0.06, `${closed(volley, PACE, NOTICE)} at a relaxed pace`)
  assert.ok(closed(volley, KEY_SPEED, 0.16) < 0.003, `${closed(volley, KEY_SPEED, 0.16)} at full speed`)
})

test('from any spot a lone attack leaves room at a relaxed pace, whatever is left of the tofu', () => {
  const rand = random(17)
  for (let seed = 0; seed < 120; seed++)
    for (const cue of schedule(seed * 101)) {
      const x = (rand() * 2 - 1) * LIMIT
      const p =
        rand() < 0.5
          ? original()
          : (cut(original(), { offset: rand() - 0.5, slope: 0 })?.kept ?? original())
      const attack = aim(cue, x, p)
      assert.ok(
        reachable(cue.raise, x, [attack], p, PACE, NOTICE) > 0.05,
        `seed ${seed}: ${cue.kind} at ${x}`,
      )
    }
})

test('each kind of attack has its own shape', () => {
  const seen = new Set<Kind>()
  for (const { attack: a } of played) {
    seen.add(a.kind)
    const slopes = a.lines.map((l) => l.slope),
      upright = a.lines.filter((l) => !l.flat)
    assert.equal(a.hidden, a.kind === 'ghost')
    assert.equal(a.red, a.stage === 5)
    assert.equal(!!a.net, a.kind === 'net')
    for (const l of upright) {
      assert.ok(Math.abs(l.slope) <= 1, `slope ${l.slope}`)
      assert.ok(Math.abs(l.offset) <= 2.4, `${a.kind} foot at ${l.offset}`)
    }
    if (a.kind !== 'net') assert.equal(upright.length, a.lines.length)
    switch (a.kind) {
      case 'slash':
        assert.equal(a.lines.length, 1)
        assert.ok(Math.abs(slopes[0]) >= (a.stage === 0 ? 0.34 : 0.3))
        if (a.stage === 0) assert.ok(Math.abs(slopes[0]) <= 0.74)
        break
      case 'pair':
        assert.equal(a.lines.length, 2)
        assert.ok(slopes[0] * slopes[1] > 0)
        break
      case 'cross':
        assert.equal(a.lines.length, 2)
        assert.ok(slopes[0] * slopes[1] < 0)
        break
      case 'ghost':
        assert.equal(a.lines.length, a.impact === Math.round(36.57 * HZ) ? 2 : 1)
        for (const s of slopes) assert.ok(Math.abs(s) <= 0.07)
        break
      case 'volley':
        assert.ok(a.lines.length === 1 || a.lines.length === 2)
        break
    }
    // The chef faces the player: the right hand works the left of the screen.
    if (['pair', 'cross', 'net', 'final'].includes(a.kind)) assert.equal(a.hand, 'B')
    else if (a.lines.length === 1)
      assert.equal(a.hand, a.lines[0].offset + a.lines[0].slope * 2 < 0 ? 'R' : 'L')
  }
  assert.equal(seen.size, 7)
})

test('a cross is an X in front of the chef, not two lines that never meet', () => {
  const crosses = ofKind('cross')
  const met = crosses.filter(({ attack: { lines } }) => {
    if (lines.length !== 2) return false
    const y = (lines[1].offset - lines[0].offset) / (lines[0].slope - lines[1].slope)
    return y > 1.2 && y < 5.1
  })
  assert.ok(met.length / crosses.length > 0.93, `${met.length} of ${crosses.length}`)
})

test('a net is a cage of four by four on the side where the tofu stands', () => {
  for (const { attack: a, x } of ofKind('net')) {
    const { x0, x1, step, top } = a.net!
    near(x1 - x0, 1.7)
    near(step, 1.7 / 4)
    assert.equal(top, 1.86)
    assert.ok(x0 >= -2 && x1 <= 2, 'hangs over the edge of the board')
    const posts = a.lines.filter((l) => !l.flat),
      rails = a.lines.filter((l) => l.flat)
    assert.equal(posts.length, 5)
    assert.equal(rails.length, 4)
    posts.forEach((l, i) => near(l.offset, x0 + i * step))
    rails.forEach((l, i) => near(l.offset, (i + 1) * step))
    assert.ok(a.lines.every((l) => l.slope === 0))
    if (Math.abs(x) > 0.3) assert.equal(Math.sign(x0 + x1), Math.sign(x))
  }
})

test('the last attack covers the whole board except for one narrow way through', () => {
  for (const { attack: a, x, poly } of ofKind('final')) {
    assert.ok(a.lines.length >= 14, `${a.lines.length} blades`)
    assert.ok(a.lines.some((l) => l.slope > 0) && a.lines.some((l) => l.slope < 0))
    assert.ok(inside(a, poly, x))
    const free: number[] = []
    let last = -LIMIT
    for (const [lo, hi] of [...threat(a, poly), [LIMIT, LIMIT]]) {
      if (lo > last) free.push(lo - last)
      last = Math.max(last, hi)
    }
    const wide = free.filter((w) => w > 0.14)
    assert.ok(wide.length >= 1)
    assert.ok(free.reduce((sum, w) => sum + w, 0) < 1, `${free} left open`)
  }
})

test('threat() covers the whole attack, in order and without overlaps', () => {
  for (const { attack: a, poly } of played.slice(0, 4000)) {
    const spans = threat(a, poly)
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i][0] > spans[i - 1][1])
    if (a.net) continue
    for (const l of a.lines) {
      const [lo, hi] = danger(poly, l)
      assert.ok(spans.some(([from, to]) => from <= lo && to >= hi))
    }
  }
})

test('strike() cuts exactly the tofu that threat() warns about', () => {
  for (const { attack: a, poly } of played.filter((_, i) => i % 7 === 0))
    for (let x = -LIMIT; x <= LIMIT; x += 0.03) {
      const close = threat(a, poly).some(
        ([lo, hi]) => Math.min(Math.abs(x - lo), Math.abs(x - hi)) < 2e-3,
      )
      if (close) continue
      const { poly: left, chips } = strike(poly, a, x)
      assert.equal(chips.length > 0, inside(a, poly, x), `${a.kind} at ${x}`)
      near(area(left) + chips.reduce((sum, c) => sum + area(c.polygon), 0), area(poly))
    }
})

test('the level blades of a net only reach what stands inside it', () => {
  const net = { x0: 0.15, x1: 1.85, step: 0.425, top: 1.86 }
  const a = { net, lines: [{ offset: 0.425, slope: 0, flat: true }] }
  assert.equal(strike(original(), a, -0.2).chips.length, 0)
  assert.equal(strike(original(), a, 1).chips.length, 1)
})

test('route() stays put without a reason to move, and otherwise takes the nearest way out', () => {
  assert.equal(route(0, 0.4, [], original()), 0.4)
  const cue = schedule(1)[0]
  const wall = (offset: number): Attack => ({
    ...cue,
    lines: [{ offset, slope: 0 }],
    hand: 'R',
    red: false,
    hidden: false,
  })
  assert.equal(route(cue.raise, 1, [wall(0)], original()), 1)
  const right = route(cue.raise, 0.1, [wall(0)], original()),
    left = route(cue.raise, -0.1, [wall(0)], original())
  assert.ok(right > 0.5 && right < 0.65)
  near(right, -left)
  // The nearest edge is closed off when there is no room between the blade and the end of the board.
  assert.ok(route(cue.raise, 1.5, [wall(1.4)], original()) < 0.9)
})
