import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import {
  GOAL,
  HZ,
  KEY_SPEED,
  LIMIT,
  POINTER_SPEED,
  route,
  RUN,
  schedule,
  threat,
  type Attack,
} from '../src/attacks'
import { area, FULL, HALF_H, original } from '../src/cut'
import { Clock, CRUMBS, Game, type Event, type Movement } from '../src/game'

const STILL: Movement = { axis: 0 }
const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
const started = (seed = 1, from = 0) => {
  const g = new Game()
  g.reset(seed, from)
  return g
}
// A run without blades, for looking at movement and distance alone.
const empty = () => {
  const g = started()
  g.cues = []
  return g
}
const upright = (offset: number, impact: number, launch = impact - 1): Attack => ({
  ...schedule(1)[0],
  launch,
  impact,
  lines: [{ offset, slope: 0 }],
  hand: 'R',
  red: false,
  hidden: false,
})
// Somebody with a keyboard who needs `delay` seconds to notice a raised knife.
function keyboard(g: Game, delay = 0.16): Movement {
  const known = g.attacks.filter((a) => g.tick - a.raise >= delay * HZ)
  const gap = route(g.tick, g.x, known, g.poly) - g.x
  return { axis: Math.abs(gap) < 0.03 ? 0 : Math.sign(gap) }
}

test('the run is 300 cm in exactly 7200 ticks', () => {
  const g = empty()
  assert.equal(GOAL, 300)
  assert.equal(RUN * HZ, 7200)
  assert.equal(g.left, 300)
  for (let i = 1; i <= 7200; i++) {
    assert.equal(g.mode, 'playing')
    g.step(STILL)
    near(g.left, 300 - i / 24)
    assert.equal(g.distance, Math.floor(i / 24 + 1e-9))
    assert.equal(g.stage, Math.min(5, Math.floor(i / 1200)))
  }
  assert.equal(g.mode, 'won')
  assert.equal(g.left, 0)
  assert.equal(g.distance, 300)
  assert.equal(g.elapsed, 60)
  // Nothing moves after the finish.
  g.step({ axis: 1 })
  assert.equal(g.tick, 7200)
  assert.equal(g.x, 0)
})

test('keys: full speed within about 50 ms, never faster, and a quick stop', () => {
  const g = empty()
  let last = 0
  for (let i = 1; i <= 30; i++) {
    g.step({ axis: 1 })
    assert.ok(g.speed <= KEY_SPEED + 1e-9)
    assert.ok(g.x - last <= KEY_SPEED / HZ + 1e-9)
    if (i === 6) assert.ok(g.speed > KEY_SPEED * 0.95)
    last = g.x
  }
  for (let i = 0; i < 6; i++) g.step(STILL)
  near(g.speed, 0)
  assert.ok(g.x - last < 0.2, 'slides on after the key is released')
  const rest = g.x
  g.step(STILL)
  assert.equal(g.x, rest)
})

test('the tofu stops at both ends of its lane and leaves them at once', () => {
  const g = empty()
  for (const dir of [1, -1]) {
    for (let i = 0; i < 200; i++) g.step({ axis: dir })
    assert.equal(g.x, dir * LIMIT)
    assert.equal(g.speed, 0)
    g.step({ axis: -dir })
    assert.ok(Math.abs(g.x) < LIMIT)
  }
  for (let i = 0; i < 200; i++) g.step({ axis: 0, target: 50 })
  near(g.x, LIMIT, 1e-3)
})

test('pointer: quick, never past its top speed, and settles on the spot without overshooting', () => {
  for (const target of [-1.5, -0.2, 0.01, 0.7, 1.6]) {
    const g = empty()
    for (let i = 0; i < 120; i++) {
      const last = g.x
      g.step({ axis: 0, target })
      assert.ok(Math.abs(g.speed) <= POINTER_SPEED + 1e-9)
      assert.ok(Math.abs(g.x - last) <= POINTER_SPEED / HZ + 1e-9)
      assert.ok(Math.abs(g.x) <= Math.abs(target) + 0.05, `overshoots ${target}: ${g.x}`)
      if (i === 36)
        assert.ok(Math.abs(g.x - target) < 0.02, `${g.x} after 0.3 s on the way to ${target}`)
    }
    near(g.x, target, 1e-3)
  }
  // A pointer wins over a key that is still held.
  const g = empty()
  for (let i = 0; i < 120; i++) g.step({ axis: 1, target: -1 })
  near(g.x, -1, 1e-3)
})

test('pause freezes everything and resume goes on from the same tick', () => {
  const g = started(111),
    straight = started(111)
  const at = schedule(111)[0].launch + 7
  while (g.tick < at) g.step({ axis: 0.3 })
  g.pause()
  const before = JSON.stringify(g)
  for (let i = 0; i < 500; i++) g.step({ axis: 1 })
  assert.equal(JSON.stringify(g), before.replace('"playing"', '"paused"'))
  g.pause()
  g.resume()
  while (g.mode === 'playing') g.step({ axis: 0.3 })
  while (straight.mode === 'playing') straight.step({ axis: 0.3 })
  assert.equal(JSON.stringify(g), JSON.stringify(straight))
  // Pausing does nothing once a run is over, and resuming does not bring it back.
  g.pause()
  g.resume()
  assert.equal(g.mode, straight.mode)
})

test('practice starts at a later stage with a whole tofu and only the blades from there on', () => {
  for (let from = 0; from < 6; from++) {
    const g = started(9, from),
      stages: number[] = []
    g.event = (e) => {
      if (e.type === 'stage') stages.push(e.stage)
      if (e.type === 'raise') assert.ok(e.attack.stage >= from)
    }
    assert.equal(g.tick, from * 1200)
    assert.equal(g.stage, from)
    near(g.left, 300 - from * 50)
    assert.equal(g.percent, 100)
    assert.deepEqual(
      g.cues,
      schedule(9).filter((c) => c.stage >= from),
    )
    while (g.mode === 'playing') g.step({ axis: 0, target: g.route() })
    assert.equal(g.mode, 'won')
    assert.deepEqual(stages, [0, 1, 2, 3, 4, 5].slice(from))
    assert.equal(g.hits + g.dodged, schedule(9).filter((c) => c.stage >= from).length)
  }
})

test('reset() clears the run before it', () => {
  const g = started(4)
  while (g.mode === 'playing') g.step({ axis: 1 })
  const fresh = started(5)
  g.reset(5)
  assert.equal(JSON.stringify(g), JSON.stringify(fresh))
  g.reset(0, 0, true)
  assert.equal(g.mode, 'menu')
  g.step({ axis: 1 })
  assert.equal(g.tick, 0)
  assert.equal(g.x, 0)
})

test('each blade is raised, launched and lands once, on its own tick', () => {
  const g = started(21),
    log: [string, number, number][] = []
  g.event = (e) => {
    if ('attack' in e) log.push([e.type, e.attack.id, g.tick])
  }
  while (g.mode === 'playing') g.step({ axis: 0, target: g.route() })
  assert.equal(g.mode, 'won')
  const of = (type: string, id: number) =>
    log.filter(([t, i]) => t === type && i === id).map(([, , tick]) => tick)
  for (const c of schedule(21)) {
    assert.deepEqual(of('raise', c.id), [c.raise])
    assert.deepEqual(of('launch', c.id), [c.launch])
    assert.deepEqual([...of('hit', c.id), ...of('dodge', c.id)], [c.impact])
  }
  assert.equal(log.length, schedule(21).length * 3)
})

test('blades land in order of impact, and lines of one attack cut one after another', () => {
  const g = empty(),
    log: string[] = []
  g.event = (e) => {
    if (e.type === 'hit' || e.type === 'dodge')
      log.push(`${e.type} ${e.attack.impact} ${g.percent.toFixed(1)}`)
  }
  const chips: number[] = []
  g.chip = (p) => chips.push((area(p) / FULL) * 100)
  const first = upright(0, 10)
  // The same line twice only cuts once; the next lines work on what is left.
  first.lines = [0, 0, -0.25, 0.45].map((offset) => ({ offset, slope: 0 }))
  // The last one passes through the part that is already gone.
  g.attacks = [first, upright(1.5, 12), upright(-0.4, 12), upright(-0.45, 14)]
  for (let i = 0; i < 20; i++) g.step(STILL)
  assert.deepEqual(log, ['hit 10 25.0', 'dodge 12 25.0', 'hit 12 15.0', 'dodge 14 15.0'])
  assert.deepEqual(
    chips.map((c) => Math.round(c)),
    [50, 25, 10],
  )
  assert.equal(g.hits, 2)
  assert.equal(g.dodged, 2)
  assert.deepEqual(g.attacks, [])
})

test('a quick blade raised after a slow one still lands first', () => {
  const g = empty(),
    landed: number[] = []
  const cue = schedule(1)[0]
  g.cues = [
    { ...cue, id: 0, raise: 1, launch: 40, impact: 200 },
    { ...cue, id: 1, raise: 5, launch: 30, impact: 100 },
  ]
  g.event = (e) => {
    if (e.type === 'hit' || e.type === 'dodge') landed.push(e.attack.id, g.tick)
  }
  for (let i = 0; i < 220; i++) g.step(STILL)
  assert.deepEqual(landed, [1, 100, 0, 200])
})

test('exactly 10% lives on, anything below is the end of the run', () => {
  const strip = (width: number) => [
    { x: 0, y: -0.6 },
    { x: width, y: -0.6 },
    { x: width, y: 0.6 },
    { x: 0, y: 0.6 },
  ]
  const g = empty(),
    events: Event[] = []
  g.event = (e) => events.push(e)
  g.poly = strip(0.2)
  g.attacks = [upright(0.1, 3)]
  for (let i = 0; i < 5; i++) g.step(STILL)
  assert.equal(g.percent, CRUMBS)
  assert.equal(g.mode, 'playing')

  g.poly = strip(0.19)
  g.attacks = [upright(0.095, 8), upright(0.02, 8)]
  while (g.mode === 'playing') g.step(STILL)
  assert.equal(g.mode, 'lost')
  assert.equal(g.tick, 8)
  assert.ok(g.percent < CRUMBS)
  assert.deepEqual(
    events.slice(-2).map((e) => e.type),
    ['hit', 'lost'],
  )
  // The blade behind the fatal one finds no run to land in.
  for (let i = 0; i < 50; i++) g.step(STILL)
  assert.equal(events.filter((e) => e.type === 'lost').length, 1)
  assert.equal(g.tick, 8)
})

test('a shaving nobody could see is a miss, the next thicker one a hit', () => {
  for (const [share, hits] of [
    [0.001, 0],
    [0.0029, 0],
    [0.0031, 1],
    [0.2, 1],
  ] as const) {
    const g = empty(),
      heard: string[] = []
    let chips = 0
    g.chip = () => chips++
    g.event = (e) => heard.push(e.type)
    g.attacks = [upright(0.5 - share, 2)]
    for (let i = 0; i < 3; i++) g.step(STILL)
    assert.equal(g.hits, hits)
    assert.equal(g.dodged, 1 - hits)
    assert.equal(chips, hits)
    assert.equal(heard.includes('hit'), !!hits)
    near(g.percent, hits ? 100 * (1 - share) : 100, 1e-6)
  }
})

test('the finish is announced once, after the last blade, and never together with a loss', () => {
  for (let seed = 0; seed < 60; seed++) {
    const g = started(seed),
      ends: string[] = []
    g.event = (e) => {
      if (e.type === 'won' || e.type === 'lost') {
        ends.push(e.type)
        assert.equal(g.mode, e.type)
      }
    }
    const sleepy = seed % 2 === 1
    for (let i = 0; i < 8000; i++) g.step(sleepy ? STILL : { axis: 0, target: g.route() })
    assert.deepEqual(ends, [sleepy ? 'lost' : 'won'])
  }
})

test('Clock: whole ticks only, nothing lost between frames, a stall is cut to a quarter second', () => {
  for (const dt of [1 / 24, 1 / 60, 1 / 90, 1 / 144]) {
    const clock = new Clock()
    let ticks = 0
    for (let i = 0; i < Math.round(10 / dt); i++) clock.advance(dt, () => ticks++)
    assert.ok(Math.abs(ticks - 1200) <= 1, `${ticks} ticks in 10 s at ${dt}`)
    assert.ok(clock.remainder >= 0 && clock.remainder < 1)
  }
  const clock = new Clock()
  let ticks = 0
  clock.advance(60, () => ticks++)
  assert.equal(ticks, HZ / 4)
  clock.advance(-5, () => ticks++)
  assert.equal(ticks, HZ / 4)
})

test('the same seed and the same hands give the same run at every frame rate', () => {
  // Inputs belong to ticks here. Two hands: one with keys, one with a pointer, both far from perfect.
  const hands: ((g: Game) => Movement)[] = [
    (g) => ({ axis: Math.sign(Math.sin(g.tick / 97)) }),
    (g) => ({ axis: 0, target: 1.4 * Math.sin(g.tick / 211) }),
    (g) => keyboard(g, 0.3),
  ]
  for (const hand of hands)
    for (const seed of [3, 99, 4294967295]) {
      const digests = [1 / 30, 1 / 60, 1 / 144, 0.25, 0].map((dt) => {
        const g = started(seed),
          clock = new Clock(),
          log: unknown[] = []
        g.event = (e) => log.push([g.tick, e.type, 'attack' in e ? e.attack : 0, g.x, g.percent])
        let frame = 0
        // 0 stands for a machine whose frames are all over the place.
        while (g.mode === 'playing')
          clock.advance(dt || [0.004, 0.05, 0.3, 0.016][frame++ % 4], () => g.step(hand(g)))
        return JSON.stringify([log, g])
      })
      assert.equal(new Set(digests).size, 1)
    }
})

test('someone with a keyboard and 0.16 s of reaction gets through unhurt almost every time', () => {
  const runs = 400
  let unhurt = 0
  for (let seed = 0; seed < runs; seed++) {
    const g = started(seed * 7919 + 1)
    while (g.mode === 'playing') g.step(keyboard(g))
    assert.equal(g.mode, 'won', `seed ${seed * 7919 + 1} is lost`)
    if (!g.hits) {
      unhurt++
      assert.equal(g.percent, 100)
    }
  }
  assert.ok(unhurt / runs >= 0.93, `${unhurt} of ${runs}`)
})

test('standing still never arrives, wherever you stand', () => {
  for (let seed = 0; seed < 300; seed++) {
    const g = started(seed)
    g.x = ((seed % 7) / 3 - 1) * LIMIT
    while (g.mode === 'playing') g.step(STILL)
    assert.equal(g.mode, 'lost', `seed ${seed} arrives with ${g.percent}% at ${g.x}`)
    assert.ok(g.distance < GOAL)
  }
})

test('standing still never arrives in practice either, from any part', () => {
  for (let from = 1; from < 6; from++)
    for (let seed = 0; seed < 120; seed++) {
      const g = new Game()
      g.reset(seed, from)
      while (g.mode === 'playing') g.step(STILL)
      assert.equal(g.mode, 'lost', `seed ${seed} arrives from part ${from} with ${g.percent}%`)
    }
})

test('whatever was cut away, the rest stands on the board', () => {
  let low = 0
  for (let seed = 0; seed < 200; seed++) {
    const g = started(seed)
    while (g.mode === 'playing') {
      const hits = g.hits
      g.step(STILL)
      if (g.hits === hits) continue
      near(Math.min(...g.poly.map((v) => v.y)), -HALF_H, 1e-9)
      if (Math.max(...g.poly.map((v) => v.y)) < 0) low++
    }
  }
  // The sample must really hold pieces that lost their lower part or their top.
  assert.ok(low > 20, `${low}`)
})

test('the opening is gentle: nothing lands in the first two seconds and blades fly one at a time', () => {
  for (let seed = 0; seed < 100; seed++) {
    const g = started(seed)
    while (g.elapsed < 10) {
      g.step({ axis: 0, target: g.route() })
      // The chef may lift the knife again just before a blade lands, but not let go of it.
      assert.ok(g.attacks.filter((a) => a.launch <= g.tick).length <= 1)
      if (g.elapsed < 2) assert.equal(g.hits + g.dodged, 0)
      for (const a of g.attacks) assert.ok(threat(a, original()).length === 1)
    }
    assert.equal(g.hits, 0)
  }
})
