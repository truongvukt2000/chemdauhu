import { afterEach, beforeEach, test } from 'node:test'
import { strict as assert } from 'node:assert'
import { HZ, type Attack } from '../src/attacks'
import { AudioFX } from '../src/audio'
import { ENDING, warp } from '../src/director'
import type { Frame } from '../src/frame'
import { Clock, Game } from '../src/game'
import { frontAt } from '../src/layout'
import type { Prefs } from '../src/storage'

// A sound card made of paper: it keeps the graph and every scheduled change, and plays nothing.
type Change = { how: string; value: number; at: number }
class Param {
  value = 0
  changes: Change[] = []
  private add(how: string, value: number, at: number) {
    assert.ok(Number.isFinite(value) && Number.isFinite(at), `${how}(${value}, ${at})`)
    if (how === 'exponential') assert.ok(value > 0)
    this.changes.push({ how, value, at })
    return this
  }
  setValueAtTime = (v: number, t: number) => this.add('set', v, t)
  linearRampToValueAtTime = (v: number, t: number) => this.add('linear', v, t)
  exponentialRampToValueAtTime = (v: number, t: number) => this.add('exponential', v, t)
  setTargetAtTime = (v: number, t: number) => this.add('target', v, t)
  cancelScheduledValues = (t: number) => {
    this.changes = this.changes.filter((c) => c.at < t)
    return this
  }
}
class Sound {
  inputs: Sound[] = []
  outputs: Sound[] = []
  gain = new Param()
  frequency = new Param()
  Q = new Param()
  pan = new Param()
  playbackRate = new Param()
  threshold = new Param()
  knee = new Param()
  ratio = new Param()
  attack = new Param()
  release = new Param()
  type = ''
  loop = false
  buffer?: { duration: number }
  started = NaN
  stopped = Infinity
  constructor(public kind: string) {}
  connect(to: Sound | Param) {
    if (to instanceof Sound) {
      this.outputs.push(to)
      to.inputs.push(this)
    }
    return to
  }
  start(at = 0) {
    assert.ok(Number.isNaN(this.started), 'a source starts once')
    this.started = at
  }
  stop(at = 0) {
    assert.ok(!Number.isNaN(this.started), 'a source is stopped before it starts')
    this.stopped = at
  }
}
class Paper {
  static made: Paper[] = []
  currentTime = 0
  sampleRate = 8000
  state = 'suspended'
  destination = new Sound('destination')
  nodes: Sound[] = []
  constructor() {
    Paper.made.push(this)
  }
  private node(kind: string) {
    const n = new Sound(kind)
    this.nodes.push(n)
    return n
  }
  createGain = () => this.node('gain')
  createBiquadFilter = () => this.node('filter')
  createOscillator = () => this.node('source')
  createBufferSource = () => this.node('source')
  createStereoPanner = () => this.node('panner')
  createDynamicsCompressor = () => this.node('limiter')
  createWaveShaper = () => this.node('shaper')
  createConvolver = () => this.node('echo')
  createBuffer(channels: number, length: number, rate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length))
    return { duration: length / rate, getChannelData: (c: number) => data[c] }
  }
  resume = async () => void (this.state = 'running')
  suspend = async () => void (this.state = 'suspended')
}

const page = {
  hidden: false,
  listeners: [] as (() => void)[],
  addEventListener: (_: string, f: () => void) => page.listeners.push(f),
}
const world = globalThis as Record<string, unknown>
beforeEach(() => {
  Paper.made = []
  page.hidden = false
  page.listeners = []
  world.document = page
  world.AudioContext = Paper
})
afterEach(() => {
  delete world.document
  delete world.AudioContext
})

const settings = (): Prefs => ({
  graphics: 'auto',
  lang: 'vi',
  volume: 0.6,
  muted: false,
  reduced: false,
  best: 0,
  far: 0,
  runs: 0,
  arrived: 0,
})
// The same order of calls as in main.ts: rules first, then one update per frame.
class Stage {
  prefs = settings()
  fx = new AudioFX(this.prefs)
  g = new Game()
  clock = new Clock()
  over = -1
  landed: { attack: Attack; at: number }[] = []
  launched: { attack: Attack; at: number }[] = []
  constructor() {
    this.g.reset(0, 0, true)
    this.g.event = (e) => {
      if (e.type === 'launch') this.launched.push({ attack: e.attack, at: this.ctx?.currentTime ?? 0 })
      if (e.type === 'hit' || e.type === 'dodge')
        this.landed.push({ attack: e.attack, at: this.ctx?.currentTime ?? 0 })
      this.fx.event(e)
    }
  }
  get ctx() {
    return Paper.made[0]
  }
  async open() {
    this.fx.unlock()
    await Promise.resolve()
    this.frame()
    return this
  }
  run(seed: number, from = 0) {
    this.g.reset(seed, from)
    this.clock.remainder = 0
  }
  frame(dt = 1 / 60, still = false) {
    const { g } = this
    if (this.ctx?.state === 'running') this.ctx.currentTime += dt
    if (g.mode === 'playing')
      this.clock.advance(dt, () => g.step(still ? { axis: 0 } : { axis: 0, target: g.route() }))
    const ended = g.mode === 'won' || g.mode === 'lost'
    this.over = ended ? (this.over < 0 ? 0 : this.over + dt) : -1
    const tick = g.tick + (ended ? 0 : this.clock.remainder)
    const f: Frame = {
      g,
      dt,
      time: 0,
      tick,
      x: g.x,
      hold: 0,
      front: frontAt(tick),
      end: ended ? (g.mode === 'won' ? warp(this.over) : this.over) : -1,
      tier: 'high',
      reduced: false,
    }
    this.fx.update(f)
  }
  until(done: () => boolean, still = false) {
    for (let i = 0; i < 20000 && !done(); i++) this.frame(1 / 60, still)
    assert.ok(done(), 'never gets there')
  }
}
const trace = (from: Sound, kind: string, way: 'inputs' | 'outputs') => {
  let n: Sound | undefined = from
  while (n && n.kind !== kind) n = n[way][0]
  return n
}
// A flying blade is the only thing that goes through a peaking filter.
const hisses = (ctx: Paper) =>
  ctx.nodes
    .filter((n) => n.type === 'peaking')
    .map((n) => {
      const source = trace(n, 'source', 'inputs')!,
        pan = trace(n, 'panner', 'outputs')!,
        level = pan.inputs[0].gain.changes
      return {
        source,
        pan: pan.pan.value,
        level,
        gate: pan.outputs[0].gain,
        from: level[0].at,
        until: level.at(-1)!.at,
      }
    })
// A recording that does not loop ends by itself.
const ends = (n: Sound) =>
  n.buffer && !n.loop
    ? Math.min(n.stopped, n.started + n.buffer.duration / n.playbackRate.value)
    : n.stopped
const alive = (ctx: Paper) =>
  ctx.nodes.filter(
    (n) => n.kind === 'source' && n.started <= ctx.currentTime && ends(n) > ctx.currentTime,
  )
// The last thing before the limiter.
const master = (ctx: Paper) => ctx.nodes.find((n) => n.kind === 'limiter')!.inputs[0]

test('a browser without Web Audio, or one that refuses, stays silent without an error', () => {
  const play = () => {
    const s = new Stage()
    s.fx.unlock()
    s.fx.tap()
    s.fx.start()
    s.run(1)
    s.until(() => s.g.mode === 'won')
    for (let i = 0; i < 300; i++) s.frame()
  }
  world.AudioContext = undefined
  play()
  world.AudioContext = class {
    constructor() {
      throw new Error('too many')
    }
  }
  play()
})

test('nothing is created before the first click, and one context serves them all', async () => {
  const s = new Stage()
  s.frame()
  assert.equal(Paper.made.length, 0)
  s.fx.tap()
  s.fx.start()
  s.fx.unlock()
  await Promise.resolve()
  assert.equal(Paper.made.length, 1)
  assert.equal(s.ctx.state, 'running')
  // The first click is already played at the player's own volume.
  assert.equal(master(s.ctx).gain.value, 1)
})

test('every blade that can be seen hisses from launch to impact, on its own side', async () => {
  const s = await new Stage().open()
  s.run(7)
  s.until(() => s.g.mode === 'won')
  const all = hisses(s.ctx)
  const seen = s.launched.filter(({ attack }) => !attack.hidden)
  assert.ok(seen.length > 60)
  let count = 0
  for (const { attack: a, at } of seen) {
    const spots = a.net
      ? [(a.net.x0 + a.net.x1) / 2]
      : a.kind === 'final'
        ? [-1, 0, 1]
        : a.lines.map((l) => l.offset + l.slope * 0.6)
    const mine = all.filter((h) => h.from === at)
    assert.equal(mine.length, spots.length, `${a.kind} at ${a.impact / HZ}`)
    count += mine.length
    const landed = s.landed.find((l) => l.attack === a)!.at
    mine.forEach((h, i) => {
      // Exact to the rule step, heard at most a frame before the picture shows it.
      assert.ok(Math.abs(h.until - landed) < 0.018, `ends ${h.until - landed} s off`)
      assert.ok(h.source.stopped <= h.until + 0.02)
      if (Math.abs(spots[i]) > 0.05) assert.equal(Math.sign(h.pan), Math.sign(spots[i]))
      assert.ok(Math.abs(h.pan) <= 0.8)
      // Equal steps in dB from -65 to -29.
      assert.equal(h.level.at(-1)!.how, 'exponential')
      const rise = 20 * Math.log10(h.level.at(-1)!.value / h.level[0].value)
      assert.ok(rise > 30 && rise < 40, `rises by ${rise} dB`)
      assert.equal(h.gate.changes.at(-1)!.value, 0)
    })
  }
  // Nothing started over, and nothing for the blades nobody sees.
  assert.equal(all.length, count)
  const ghosts = s.launched.filter(({ attack }) => attack.hidden)
  assert.equal(ghosts.length, 11)
})

test('a steady frame creates nothing', async () => {
  const s = await new Stage().open()
  s.run(1)
  s.until(() => s.g.elapsed > 2)
  const before = s.ctx.nodes.length
  const changes = s.ctx.nodes.reduce((n, v) => n + v.gain.changes.length, 0)
  for (let i = 0; i < 30; i++) s.frame()
  assert.equal(s.ctx.nodes.length, before)
  assert.equal(
    s.ctx.nodes.reduce((n, v) => n + v.gain.changes.length, 0),
    changes,
  )
})

test('pause cuts the blades in the air, resume picks them up with the time that is left', async () => {
  const s = await new Stage().open()
  s.run(1)
  s.until(() => s.g.elapsed > 2.2)
  const [first] = hisses(s.ctx)
  s.g.pause()
  s.frame()
  const now = s.ctx.currentTime
  assert.ok(first.source.stopped <= now + 0.05)
  assert.equal(first.gate.changes.at(-1)!.value, 0)
  for (let i = 0; i < 120; i++) s.frame()
  assert.equal(hisses(s.ctx).length, 1)
  s.g.resume()
  s.frame()
  const again = hisses(s.ctx).at(-1)!
  assert.equal(hisses(s.ctx).length, 2)
  const left = s.g.attacks[0].impact / HZ - s.g.elapsed
  assert.ok(Math.abs(again.until - s.ctx.currentTime - left) < 0.01)
  assert.ok(again.level[0].value > first.level[0].value * 3, 'starts over from far away')
})

test('a stalled frame starts the blade over instead of letting it arrive early', async () => {
  const s = await new Stage().open()
  s.run(1)
  s.until(() => s.g.elapsed > 2)
  // The game only takes a quarter of a second out of this one.
  s.ctx.currentTime += 0.4
  s.frame()
  const last = hisses(s.ctx).at(-1)!
  const left = s.g.attacks[0].impact / HZ - s.g.elapsed
  assert.ok(Math.abs(last.until - s.ctx.currentTime - left) < 0.01)
  assert.equal(hisses(s.ctx).filter((h) => h.source.stopped > s.ctx.currentTime + 0.1).length, 1)
})

test('a blade is cut off dead on impact even if the sound clock runs late', async () => {
  const s = await new Stage().open()
  s.run(1)
  s.until(() => s.g.elapsed > 2)
  s.ctx.currentTime -= 0.06
  s.until(() => s.landed.length === 1)
  const [h] = hisses(s.ctx)
  assert.equal(hisses(s.ctx).length, 1)
  assert.ok(h.until > s.ctx.currentTime + 0.03, 'not late at all')
  assert.ok(h.gate.changes.at(-1)!.value === 0 && h.gate.changes.at(-1)!.at < s.ctx.currentTime + 0.005)
  assert.ok(h.source.stopped < s.ctx.currentTime + 0.02)
})

test('going back to the menu or starting again leaves no sound of the old run behind', async () => {
  for (const from of [0, 5]) {
    Paper.made = []
    const s = await new Stage().open()
    const idle = alive(s.ctx).length
    s.run(3, from)
    s.until(() => s.g.elapsed > from * 10 + 3.1)
    s.g.reset(0, 0, true)
    s.frame()
    const quiet = s.ctx.currentTime + 0.5
    // What was already scheduled for later now leads into an output that has been closed.
    const outputs = s.ctx.nodes.filter((n) =>
      n.gain.changes.some((c) => c.how === 'linear' && c.value === 0 && c.at > s.ctx.currentTime),
    )
    assert.ok(outputs.length >= 2)
    for (let i = 0; i < 90; i++) s.frame()
    assert.ok(s.ctx.currentTime > quiet)
    assert.equal(alive(s.ctx).length, idle)

    const count = hisses(s.ctx).length
    s.run(3)
    s.frame()
    assert.equal(hisses(s.ctx).length, count)
  }
})

test('mute and volume work at once, in the middle of a flight too', async () => {
  const s = await new Stage().open()
  const loud = () => master(s.ctx).gain.changes.at(-1)?.value ?? master(s.ctx).gain.value
  s.run(1)
  s.until(() => s.g.elapsed > 2)
  s.prefs.volume = 1
  s.frame()
  assert.ok(loud() > 1.5)
  s.prefs.volume = 0.3
  s.frame()
  assert.ok(loud() < 0.5 && loud() > 0.1)
  s.prefs.muted = true
  s.frame()
  assert.equal(loud(), 0)
  const nodes = s.ctx.nodes.length
  for (let i = 0; i < 20; i++) s.frame()
  s.fx.tap()
  assert.equal(s.ctx.nodes.length, nodes, 'works although nobody hears it')
  s.prefs.muted = false
  s.frame()
  assert.ok(loud() > 0.1)
  assert.equal(hisses(s.ctx).length, 2)
  s.prefs.volume = 0
  s.frame()
  assert.equal(loud(), 0)
})

test('a hidden page fades out and then stops the sound clock; coming back starts it again', async () => {
  const s = await new Stage().open()
  s.run(1)
  s.until(() => s.g.elapsed > 2)
  page.hidden = true
  for (const f of page.listeners) f()
  assert.equal(master(s.ctx).gain.changes.at(-1)!.value, 0)
  assert.equal(s.ctx.state, 'running')
  assert.ok(hisses(s.ctx)[0].source.stopped < s.ctx.currentTime + 0.05)
  await new Promise((r) => setTimeout(r, 90))
  assert.equal(s.ctx.state, 'suspended')
  s.g.pause()
  page.hidden = false
  for (const f of page.listeners) f()
  await Promise.resolve()
  assert.equal(s.ctx.state, 'running')
  s.frame()
  assert.equal(master(s.ctx).gain.changes.at(-1)!.value, 1)
  assert.equal(hisses(s.ctx).length, 1)
})

test('while the sound clock stands still nothing piles up for later', async () => {
  const s = await new Stage().open()
  s.run(2)
  s.frame()
  s.ctx.state = 'interrupted'
  const before = s.ctx.nodes.length
  for (let i = 0; i < 1200; i++) s.frame()
  assert.ok(s.g.index > 8)
  assert.equal(s.ctx.nodes.length, before)
})

test('the kitchen falls silent for the blades nobody sees, and comes back after them', async () => {
  const s = await new Stage().open()
  s.run(5)
  const beds = () =>
    // The two beds of room tone are the only gains that are only ever steered by targets.
    s.ctx.nodes.filter(
      (n) =>
        n.kind === 'gain' &&
        n !== master(s.ctx) &&
        n.gain.changes.length &&
        n.gain.changes.every((c) => c.how === 'target'),
    )
  const levels = () => beds().map((n) => 20 * Math.log10(n.gain.changes.at(-1)!.value))
  s.until(() => s.g.elapsed > 29.9)
  assert.deepEqual(levels().map(Math.round), [-30, -40])
  s.until(() => s.g.elapsed >= 30)
  assert.ok(levels()[0] < -50 && levels()[1] < -90)
  s.until(() => s.g.elapsed >= 40)
  assert.deepEqual(levels().map(Math.round), [-30, -40])
  s.until(() => s.g.mode === 'won')
  assert.ok(Math.max(...levels()) < -90, 'the finish should be met in silence')
})

test('winning: silence, then the bonk, the landing and the tune, once each and on time', async () => {
  const s = await new Stage().open()
  s.run(1)
  s.until(() => s.g.mode === 'won')
  const won = s.ctx.currentTime
  const starts = () =>
    s.ctx.nodes.filter((n) => n.kind === 'source' && n.started > won).map((n) => n.started - won)
  s.until(() => s.over > 7)
  const all = starts().sort((a, b) => a - b)
  const near = (t: number) => all.filter((v) => Math.abs(v - t) < 0.02).length
  assert.ok(all[0] > ENDING.leap - 0.02, `something sounds ${all[0]} s after the finish`)
  assert.ok(near(ENDING.bonk) >= 4)
  // Time stands still for a moment after the bonk, so the rest comes that much later.
  const late = ENDING.freeze
  assert.ok(near(ENDING.perch + late) >= 2)
  assert.equal(near(ENDING.perch + late + 0.08), 0)
  assert.ok(all.filter((v) => v > ENDING.perch + late + 0.3).length > 8)
  const count = s.ctx.nodes.length
  for (let i = 0; i < 300; i++) s.frame()
  assert.equal(s.ctx.nodes.length, count)
  assert.ok(
    alive(s.ctx).every((n) => ends(n) === Infinity),
    'something is still waiting to end',
  )
})

test('losing: the block crumbles, then a quiet room with one clink, until the next run', async () => {
  const s = await new Stage().open()
  const idle = alive(s.ctx).length
  s.run(3)
  s.until(() => s.g.mode === 'lost', true)
  const lost = s.ctx.currentTime
  const since = (from: number, to: number) =>
    s.ctx.nodes.filter((n) => n.kind === 'source' && n.started - lost >= from && n.started - lost < to)
      .length
  assert.ok(since(0, 1) > 10)
  s.until(() => s.over > 5)
  assert.ok(since(ENDING.soup - 0.02, ENDING.soup + 0.1) >= 1, 'no soup on the stove')
  assert.ok(since(ENDING.soup + 0.3, ENDING.soup + 0.6) >= 3, 'no clink')
  assert.equal(alive(s.ctx).length, idle + 1)
  s.run(4)
  for (let i = 0; i < 30; i++) s.frame()
  assert.equal(alive(s.ctx).length, idle, 'still simmering in the next run')
})

test('the breath held after the last attack does not swallow the sound of losing to it', async () => {
  for (const dies of [false, true]) {
    Paper.made = []
    const s = await new Stage().open()
    s.run(1, 5)
    s.until(() => s.g.tick >= 59.45 * HZ - 3)
    if (dies) {
      const last = s.g.attacks[0]
      s.g.x = 0
      s.g.poly = [
        [-0.05, -0.6],
        [0.05, -0.6],
        [0.05, 0.6],
        [-0.05, 0.6],
      ].map(([x, y]) => ({ x, y }))
      last.lines = [{ offset: 0, slope: 0 }]
    }
    s.until(() => s.g.attacks.length === 0, true)
    assert.equal(s.g.mode, dies ? 'lost' : 'playing')
    // The output that leads both straight on and into the echo.
    const shots = s.ctx.nodes.filter((n) => n.kind === 'gain' && n.outputs.length === 2).at(-1)!
    const silenced = shots.gain.changes.some((c) => c.value === 0 && c.at > s.ctx.currentTime)
    assert.equal(silenced, !dies)
  }
})
