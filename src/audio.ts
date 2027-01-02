import { HZ, type Attack } from './attacks'
import { ENDING } from './director'
import type { Frame } from './frame'
import type { Event } from './game'
import type { Prefs } from './storage'

// Every sound is built here from noise, a few oscillators and some hand-made buffers. Levels are in
// dB as they leave the speakers at the default volume, measured against the reference run.
const db = (n: number) => 10 ** (n / 20)
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
const between = (a: number, b: number) => a + (b - a) * Math.random()

const DEFAULT_VOLUME = 0.6,
  // Starting a hair into the future keeps the first samples of an envelope from being skipped.
  LEAD = 0.004,
  // The limiter fades in over its first moments, which would swallow the click that started it.
  WARM = 0.08,
  // A blade in flight, from leaving the knife to reaching the tofu.
  FAR = -65,
  CLOSE = -29,
  // What a panner takes from each side of a sound in the middle.
  PANNED = 3,
  // Game and sound clocks may drift this far apart before a flying blade is started over.
  DRIFT = 0.08
// What the kitchen sounds like: deep hum, its murmur above that, and how fast it gets there.
const MOODS = {
  menu: [-34, -44, 0.5],
  play: [-30, -40, 0.35],
  // Only the knife is left to hear.
  ghost: [-54, -96, 0.05],
  breaking: [-28, -37, 0.5],
  hush: [-96, -96, 0.02],
  after: [-40, -50, 0.5],
  soup: [-42, -50, 0.4],
  low: [-46, -58, 0.08],
} as const
type Mood = keyof typeof MOODS

type Band = { type: BiquadFilterType; hz: number; to?: number; q?: number; db: number }
// Something that sounds until it is told to stop.
type Voice = { id: number; end: number; gate: GainNode; sources: AudioScheduledSourceNode[] }
type Kit = {
  ctx: AudioContext
  volume: GainNode
  hum: GainNode
  murmur: GainNode
  mix: GainNode
  hall: GainNode
  // Interface sounds outlive the run they start.
  desk: GainNode
  noise: AudioBuffer
  debris: AudioBuffer[]
}

export class AudioFX {
  private kit?: Kit
  // Everything that belongs to the current run: blades in the air are dry, the rest gets some room.
  private air?: GainNode
  private shots?: GainNode
  private flying: Voice[] = []
  private tension?: Voice
  private simmer?: Voice
  private pluck?: AudioBuffer
  private mood?: Mood
  private loudness = -1
  private mode = ''
  private tick = 0
  private end = -1
  constructor(private prefs: Prefs) {}

  // Creating the sounds takes a noticeable moment, so the loading screen does it.
  prepare() {
    if (this.kit) return
    const Context = globalThis.AudioContext as typeof AudioContext | undefined
    if (!Context) return
    try {
      this.kit = build(new Context({ latencyHint: 'interactive' }))
    } catch {
      return
    }
    this.fresh()
    this.level()
    document.addEventListener('visibilitychange', () => this.visibility())
  }
  // Browsers only allow sound after a click or a key.
  unlock() {
    this.prepare()
    if (!document.hidden) this.wake()
  }
  private wake() {
    const ctx = this.kit?.ctx
    // iOS adds a state of its own, 'interrupted', after a phone call.
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {})
  }
  private visibility() {
    if (!this.kit) return
    if (!document.hidden) return this.wake()
    const { ctx, volume } = this.kit
    // No frame will come to do this while the page is hidden.
    this.land()
    volume.gain.cancelScheduledValues(ctx.currentTime)
    volume.gain.setTargetAtTime(0, ctx.currentTime, 0.008)
    this.loudness = -1
    setTimeout(() => document.hidden && void ctx.suspend().catch(() => {}), 60)
  }
  // Follow the volume slider and the mute button.
  private level() {
    const { ctx, volume } = this.kit!
    const loudness = this.muted ? 0 : (this.prefs.volume / DEFAULT_VOLUME) ** 1.6
    if (loudness === this.loudness) return
    // The very first click should already be heard in full.
    if (ctx.currentTime === 0) volume.gain.value = loudness
    else volume.gain.setTargetAtTime(loudness, ctx.currentTime, 0.015)
    this.loudness = loudness
  }
  private get muted() {
    return !this.kit || this.prefs.muted || this.prefs.volume <= 0 || document.hidden
  }
  // While the sound clock stands still, everything played would pile up at one moment.
  private get silent() {
    return this.muted || this.kit!.ctx.state !== 'running'
  }
  private get now() {
    return Math.max(WARM, this.kit!.ctx.currentTime + LEAD)
  }

  tap() {
    this.unlock()
    if (this.muted) return
    const t = this.now,
      { desk } = this.kit!
    this.burst(t, 0.022, 0.001, [{ type: 'bandpass', hz: 3600, q: 1.1, db: -30 }], 0, desk)
    this.tone(t, 1250, 900, 0.03, -40, 0, desk)
  }
  // The click of the start button: a bright tick, then the board taking a thump.
  start() {
    this.unlock()
    if (this.muted) return
    const t = this.now,
      { desk } = this.kit!
    this.burst(t, 0.045, 0.001, [{ type: 'highpass', hz: 2600, db: -20 }], 0, desk)
    this.tone(t, 2300, 1700, 0.05, -30, 0, desk)
    this.tone(t + 0.035, 145, 62, 0.34, -17, 0, desk, 0.006)
    this.burst(t + 0.035, 0.09, 0.002, [{ type: 'lowpass', hz: 420, db: -30 }], 0, desk)
  }

  event(e: Event) {
    // A run restarted between two frames must not inherit the tails of the last one.
    if (e.type === 'stage' && this.mode !== 'playing') {
      this.fresh()
      this.mode = 'playing'
      this.tick = 0
    }
    if (e.type === 'hit' || e.type === 'dodge') this.land(e.attack.id)
    if (this.silent) return
    if (e.type === 'launch') this.swish(e.attack)
    else if (e.type === 'hit' || e.type === 'dodge') this.impact(e.attack, e.type === 'hit')
    else if (e.type === 'lost') this.crumble()
  }

  update(f: Frame) {
    const { g } = f
    if (!this.kit) return
    const { hum, murmur } = this.kit,
      t = this.kit.ctx.currentTime
    if ((g.mode === 'menu' && this.mode !== 'menu') || (g.mode === 'playing' && f.tick < this.tick - 1))
      this.fresh()
    this.mode = g.mode
    this.tick = f.tick
    this.level()
    const mood = moodOf(f)
    if (mood !== this.mood) {
      this.mood = mood
      const [low, mid, pace] = MOODS[mood]
      hum.gain.setTargetAtTime(db(low), t, pace)
      murmur.gain.setTargetAtTime(db(mid), t, pace)
      this.tension = this.stop(this.tension, mood === 'hush' ? 0.01 : 0.12)
      this.simmer = this.stop(this.simmer, 0.2)
      if (mood === 'breaking') this.tension = this.dread(g.elapsed)
      if (mood === 'soup') this.simmer = this.bubbles()
    }
    this.fly(f)
    if (f.end >= 0) this.ending(f)
    this.end = f.end
  }

  // --- A run ---

  // New outputs for a new run; whatever still rings in the old ones fades with them.
  private fresh() {
    if (!this.kit) return
    const { ctx, mix, hall } = this.kit,
      t = ctx.currentTime
    this.land()
    for (const old of [this.air, this.shots]) {
      old?.gain.cancelScheduledValues(t)
      old?.gain.setValueAtTime(1, t)
      old?.gain.linearRampToValueAtTime(0, t + 0.04)
    }
    this.air = ctx.createGain()
    this.shots = ctx.createGain()
    this.air.connect(mix)
    this.shots.connect(mix)
    this.shots.connect(hall)
    this.end = -1
  }
  // Keep one hiss per blade in the air, each timed to end as its blade arrives. Comparing instead of
  // only starting them at launch also covers pausing, resuming, unmuting and dropped frames.
  private fly(f: Frame) {
    const t = this.kit!.ctx.currentTime
    if (f.g.mode !== 'playing' || this.silent) return this.land()
    for (const a of f.g.attacks) {
      if (a.hidden || a.launch > f.tick || a.impact <= f.tick) continue
      // After a pause the run waits for a breath while the sound clock already runs.
      const left = (a.impact - f.tick) / HZ + f.hold
      let voice: Voice | undefined
      for (const v of this.flying) if (v.id === a.id) voice = v
      if (voice && Math.abs(voice.end - t - left) < DRIFT) continue
      if (voice) this.land(a.id)
      this.flying.push(this.hiss(a, left))
    }
  }
  // Cut off one blade, or all of them.
  private land(id = -1) {
    for (let i = this.flying.length - 1; i >= 0; i--) {
      if (id >= 0 && this.flying[i].id !== id) continue
      this.stop(this.flying[i], id < 0 ? 0.015 : 0.003)
      this.flying.splice(i, 1)
    }
  }
  private stop(v: Voice | undefined, fade: number): undefined {
    if (!v || !this.kit) return
    const t = this.kit.ctx.currentTime
    if (t >= v.end) return
    v.gate.gain.cancelScheduledValues(t)
    v.gate.gain.setValueAtTime(1, t)
    v.gate.gain.linearRampToValueAtTime(0, t + fade)
    for (const s of v.sources) s.stop(t + fade + 0.01)
  }
  private voice(id: number, end: number, to: AudioNode): Voice {
    const { ctx } = this.kit!,
      gate = ctx.createGain()
    gate.connect(to)
    gate.gain.setValueAtTime(0, ctx.currentTime)
    gate.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.012)
    if (end < Infinity) {
      gate.gain.setValueAtTime(1, end)
      gate.gain.linearRampToValueAtTime(0, end + 0.003)
    }
    return { id, end, gate, sources: [] }
  }

  private hiss(a: Attack, left: number): Voice {
    const { ctx } = this.kit!
    const t = ctx.currentTime,
      end = t + left,
      whole = (a.impact - a.launch) / HZ,
      flown = clamp(1 - left / whole, 0, 1)
    const v = this.voice(a.id, end, this.air!)
    const places = a.net ? [middle(a)] : a.kind === 'final' ? [-1.7, 0.2, 1.7] : a.lines.map(spot)
    const close =
        CLOSE - 10 * Math.log10(places.length) + (a.kind === 'net' ? 1.5 : a.kind === 'final' ? 3 : 0),
      // Fast blades are pitched a little higher.
      rush = clamp(0.9 / whole, 0.85, 1.5)
    for (const x of places) {
      const src = this.grain(t, v),
        floor = ctx.createBiquadFilter(),
        edge = ctx.createBiquadFilter(),
        roof = ctx.createBiquadFilter(),
        level = ctx.createGain()
      floor.type = 'highpass'
      floor.frequency.value = 2700
      edge.type = 'peaking'
      edge.Q.value = 1.4
      edge.gain.value = 7
      edge.frequency.setValueAtTime(3100 * rush * (1 + flown), t)
      edge.frequency.exponentialRampToValueAtTime(6200 * rush, end)
      roof.type = 'lowpass'
      roof.frequency.value = 13500
      // Equal steps in dB, like the real thing coming closer.
      level.gain.setValueAtTime(db(FAR + (close - FAR) * flown + 4 + PANNED), t)
      level.gain.exponentialRampToValueAtTime(db(close + 4 + PANNED), end)
      src.connect(floor).connect(edge).connect(roof).connect(level)
      this.place(level, clamp(x / 2.2, -0.8, 0.8), v.gate)
    }
    if (a.kind === 'final') this.choir(v, left, flown)
    return v
  }
  // The last attack swells like a room full of held breath: noise tuned to a chord.
  private choir(v: Voice, left: number, flown: number) {
    const { ctx } = this.kit!,
      t = ctx.currentTime
    const swell = ctx.createGain()
    swell.gain.setValueAtTime(db(-46 + 41 * flown), t)
    swell.gain.exponentialRampToValueAtTime(db(-5), t + left)
    swell.connect(v.gate)
    const notes = [146.8, 220, 293.7, 349.2, 440, 523.3, 698.5, 880, 1174.7]
    notes.forEach((hz, i) => {
      const src = this.grain(t, v),
        pipe = ctx.createBiquadFilter(),
        trim = ctx.createGain()
      pipe.type = 'bandpass'
      pipe.Q.value = 34
      pipe.frequency.setValueAtTime(hz * (1 + 0.06 * flown), t)
      pipe.frequency.exponentialRampToValueAtTime(hz * 1.06, t + left)
      trim.gain.value = db(17 - Math.abs(i - 4) * 1.5 - 10 * Math.log10(hz / 440))
      src.connect(pipe).connect(trim)
      this.place(trim, ((i % 3) - 1) * 0.6, swell)
    })
  }
  // A blade leaving the knife.
  private swish(a: Attack) {
    const t = this.now,
      pan = clamp(middle(a) / 4.4, -0.45, 0.45)
    const big = a.kind === 'net' || a.kind === 'final',
      power = a.hidden ? 1.5 : big ? 3 : a.red ? -2 : 0
    this.burst(
      t,
      big ? 0.3 : 0.17,
      big ? 0.03 : 0.018,
      [
        { type: 'bandpass', hz: 2300, to: 1000, q: 0.9, db: -21 + power },
        { type: 'highpass', hz: 6500, db: -28 + power },
      ],
      pan,
    )
    if (a.kind === 'cross' || a.kind === 'pair')
      this.burst(
        t + 0.05,
        0.15,
        0.016,
        [{ type: 'bandpass', hz: 2700, to: 1300, q: 0.9, db: -25 }],
        -pan,
      )
  }

  private impact(a: Attack, hit: boolean) {
    const t = this.now,
      pan = clamp(middle(a) / 2.2, -0.7, 0.7)
    if (a.kind === 'final') this.finale(t)
    else {
      // The edge passing: everything at once, over before you can place it.
      const power = a.hidden ? 7 : a.net ? 3 : 0
      this.burst(
        t,
        a.hidden ? 0.24 : 0.11,
        0.0015,
        [
          { type: 'highpass', hz: 3200, db: -24 + power },
          { type: 'bandpass', hz: 1300, q: 0.7, db: -27 + power },
          { type: 'lowpass', hz: 380, db: -33 + power },
        ],
        pan,
      )
      this.ring(t, a.hidden ? -43 : a.net ? -41 : -49, a.hidden ? 0.3 : 0.18, pan)
      // Then the wood answers.
      this.thunk(t + 0.126, a.red ? -3 : a.hidden ? 1 : 0, pan)
      if (a.red) this.wreck(t + between(0.015, 0.05), -8 + between(-5, 0))
    }
    if (hit) this.wet(t, pan)
  }
  private thunk(t: number, power: number, pan: number) {
    this.tone(t, 265, 160, 0.24, -25 + power, pan, this.shots, 0.006)
    this.burst(t, 0.16, 0.006, [{ type: 'bandpass', hz: 420, q: 0.8, db: -27 + power }], pan)
  }
  private ring(t: number, level: number, length: number, pan: number) {
    const hz = between(2500, 2900)
    for (const [ratio, drop] of [
      [1, 0],
      [1.53, 3],
      [2.31, 6],
    ])
      this.tone(t, hz * ratio, hz * ratio * 0.995, length / ratio ** 0.5, level - drop, pan)
  }
  // Steel through something soft, then the loose piece slapping onto the board.
  private wet(t: number, pan: number) {
    this.burst(t, 0.26, 0.004, [{ type: 'bandpass', hz: 1500, to: 300, q: 1.3, db: -17 }], pan)
    this.tone(t + 0.01, 240, 85, 0.22, -19, pan, this.shots, 0.005)
    const land = t + 0.36
    this.burst(land, 0.12, 0.002, [{ type: 'lowpass', hz: 900, db: -25 }], pan)
    this.tone(land, 190, 95, 0.16, -25, pan)
  }
  private wreck(t: number, level: number) {
    const { ctx, debris } = this.kit!,
      src = ctx.createBufferSource(),
      trim = ctx.createGain()
    src.buffer = debris[Math.floor(Math.random() * debris.length)]
    src.playbackRate.value = between(0.75, 1.25)
    trim.gain.value = db(level)
    this.place(src.connect(trim), between(-0.8, 0.8), this.shots!)
    src.start(t)
  }
  private finale(t: number) {
    const bands: Band[] = [
      { type: 'highpass', hz: 3000, db: -15 },
      { type: 'bandpass', hz: 1400, q: 0.6, db: -16 },
      { type: 'lowpass', hz: 420, db: -19 },
    ]
    this.burst(t, 0.6, 0.0015, bands, -0.35)
    this.burst(t + 0.018, 0.6, 0.0015, bands, 0.35)
    this.tone(t, 120, 38, 0.5, -13, 0)
    this.ring(t, -33, 0.3, 0)
    // The room holds its breath afterwards: whatever still rings is cut short.
    const { gain } = this.shots!
    gain.setValueAtTime(1, t + 0.24)
    gain.linearRampToValueAtTime(0, t + 0.32)
    gain.setValueAtTime(1, t + 0.72)
  }
  // Losing: the block gives way in soft wet lumps.
  private crumble() {
    const t = this.now
    // The last attack may be the fatal one; then there is no silence after it.
    this.shots!.gain.cancelScheduledValues(t)
    this.tone(t, 130, 48, 0.3, -18, 0)
    for (let i = 0; i < 16; i++) {
      const at = t + 0.02 + 0.75 * (i / 16) ** 1.5 + between(0, 0.03),
        fade = -i * 0.8,
        hz = between(420, 1100)
      const lump: Band = { type: 'bandpass', hz, to: hz * 0.45, q: 2.2, db: -22 + fade }
      this.burst(at, between(0.04, 0.09), 0.004, [lump], between(-0.5, 0.5))
      if (i % 3 === 0) this.tone(at, between(170, 230), 80, 0.07, -25 + fade, between(-0.3, 0.3))
    }
  }

  // Under the last ten seconds lies something low that grows until the end.
  private dread(elapsed: number): Voice {
    const { ctx } = this.kit!,
      t = ctx.currentTime,
      v = this.voice(-1, Infinity, this.air!)
    const level = ctx.createGain(),
      dark = ctx.createBiquadFilter(),
      beat = ctx.createOscillator(),
      depth = ctx.createGain(),
      pulse = ctx.createGain()
    const done = clamp((elapsed - 50) / 9, 0, 1),
      full = t + 0.5 + 9 * (1 - done)
    level.gain.setValueAtTime(0.0001, t)
    level.gain.exponentialRampToValueAtTime(db(-38 + 12 * done), t + 0.4)
    level.gain.exponentialRampToValueAtTime(db(-26), full)
    dark.type = 'lowpass'
    dark.frequency.setValueAtTime(180 + 420 * done, t)
    dark.frequency.linearRampToValueAtTime(600, full)
    // Two low notes a semitone apart grind against each other.
    for (const [hz, pan] of [
      [55, -0.3],
      [58.3, 0.3],
      [110.4, 0],
    ]) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = hz
      this.place(osc, pan, dark)
      osc.start(t)
      v.sources.push(osc)
    }
    beat.frequency.value = 3.4
    depth.gain.value = 0.35
    pulse.gain.value = 0.65
    beat.connect(depth).connect(pulse.gain)
    beat.start(t)
    v.sources.push(beat)
    dark.connect(pulse).connect(level).connect(v.gate)
    return v
  }

  // --- The ending ---

  private ending(f: Frame) {
    if (this.silent) return
    // When to play what belongs to `at`: once, in the last frame before it. Otherwise undefined.
    const ahead = 0.018
    const due = (at: number) => {
      if (at <= this.end + ahead || at > f.end + ahead || f.end - at > 0.2) return
      return this.now + Math.max(0, at - f.end)
    }
    let t: number | undefined
    if (f.g.mode === 'won') {
      if ((t = due(ENDING.leap))) this.leap(t, ENDING.bonk - ENDING.leap)
      if ((t = due(ENDING.bonk))) this.bonk(t)
      if ((t = due(ENDING.perch))) this.plop(t)
      if ((t = due(ENDING.perch + 0.4))) this.close(t)
      if ((t = due(ENDING.panel))) this.count(t)
    } else {
      if ((t = due(ENDING.soup + 0.45))) this.clink(t)
      if ((t = due(ENDING.served))) this.count(t)
    }
  }
  private leap(t: number, length: number) {
    const { ctx } = this.kit!,
      v = this.voice(-1, t + length, this.shots!),
      src = this.grain(t, v),
      band = ctx.createBiquadFilter(),
      level = ctx.createGain()
    band.type = 'bandpass'
    band.Q.value = 1.6
    band.frequency.setValueAtTime(500, t)
    band.frequency.exponentialRampToValueAtTime(1900, t + length)
    level.gain.setValueAtTime(db(-58), t)
    level.gain.exponentialRampToValueAtTime(db(-24), t + length)
    src.connect(band).connect(level).connect(v.gate)
  }
  // A forehead is a hollow wooden thing. What answers it is very small.
  private bonk(t: number) {
    this.tone(t, 318, 236, 0.3, -15, 0, this.shots, 0.0015)
    this.tone(t, 176, 150, 0.2, -18, 0, this.shots, 0.002)
    this.tone(t, 655, 610, 0.1, -25, 0, this.shots, 0.001)
    this.burst(t, 0.03, 0.001, [{ type: 'bandpass', hz: 900, q: 0.8, db: -23 }], 0)
    this.squeak(t + 0.17)
  }
  private squeak(t: number) {
    const { ctx } = this.kit!
    const osc = ctx.createOscillator(),
      level = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(980, t)
    osc.frequency.exponentialRampToValueAtTime(1950, t + 0.055)
    osc.frequency.exponentialRampToValueAtTime(1380, t + 0.13)
    this.envelope(level.gain, t, 0.02, 0.14, db(-24))
    this.place(osc.connect(level), 0.1, this.shots!)
    osc.start(t)
    osc.stop(t + 0.15)
  }
  private plop(t: number) {
    // It lands, and wobbles once.
    for (const [at, drop] of [
      [0, 0],
      [0.15, -9],
      [0.26, -15],
    ]) {
      this.tone(t + at, 300 - at * 300, 128, 0.1, -22 + drop, 0, this.shots, 0.006)
      this.burst(t + at, 0.06, 0.004, [{ type: 'lowpass', hz: 700, db: -30 + drop }], 0)
    }
  }
  // A warm open chord under a short falling tune on five notes.
  private close(t: number) {
    for (const [hz, pan, level] of [
      [98, 0, -33],
      [146.8, -0.3, -35],
      [220, 0.3, -38],
      [246.9, -0.15, -40],
      [329.6, 0.2, -43],
    ])
      this.tone(t, hz, hz, 4.2, level, pan, this.shots, 0.45)
    for (const [beat, hz, level] of [
      [0, 587.3, -24],
      [1, 493.9, -26],
      [1.5, 440, -27],
      [2, 493.9, -26],
      [3.5, 392, -25],
      [5, 293.7, -28],
      [5.06, 784, -32],
    ])
      this.string(t + 0.15 + beat * 0.27, hz, level, (hz - 450) / 900)
  }
  private string(t: number, hz: number, level: number, pan: number) {
    const { ctx } = this.kit!,
      src = ctx.createBufferSource(),
      trim = ctx.createGain()
    src.buffer = this.pluck ??= plucked(ctx)
    src.playbackRate.value = hz / PLUCK_HZ
    trim.gain.value = db(level)
    this.place(src.connect(trim), clamp(pan, -0.4, 0.4), this.shots!)
    src.start(t)
  }
  // Ticks for the number running up on the panel, at the same fading pace (see ending() in ui.ts).
  private count(t: number) {
    for (let i = 0; i < 9; i++) {
      const at = t + 0.5 * (1 - Math.cbrt(1 - i / 9))
      this.burst(at, 0.012, 0.001, [{ type: 'bandpass', hz: 2400 + i * 90, q: 2, db: -40 }], 0.35)
    }
  }
  // A bowl set down somewhere in a quiet room.
  private clink(t: number) {
    for (const [hz, length, level] of [
      [1864, 0.5, -36],
      [3130, 0.32, -40],
      [4985, 0.2, -44],
      [7340, 0.1, -50],
    ])
      this.tone(t, hz, hz * 0.999, length, level, -0.2, this.shots, 0.001)
    this.tone(t, 210, 140, 0.08, -34, -0.2)
  }
  private bubbles(): Voice {
    const { ctx } = this.kit!,
      t = ctx.currentTime,
      v = this.voice(-1, Infinity, this.air!),
      src = ctx.createBufferSource(),
      level = ctx.createGain()
    src.buffer = simmering(ctx)
    src.loop = true
    level.gain.setValueAtTime(0, t)
    level.gain.linearRampToValueAtTime(db(-36), t + 1)
    src.connect(level).connect(v.gate)
    src.start(t)
    v.sources.push(src)
    return v
  }

  // --- Building blocks ---

  private place(from: AudioNode, pan: number, to: AudioNode) {
    const { ctx } = this.kit!
    // Safari before 14.1 has no stereo panner.
    if (!ctx.createStereoPanner) return void from.connect(to)
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    from.connect(panner).connect(to)
  }
  // Noise that runs until its voice ends, from a random place in the shared buffer.
  private grain(t: number, v: Voice) {
    const { ctx, noise } = this.kit!,
      src = ctx.createBufferSource()
    src.buffer = noise
    src.loop = true
    src.start(t, Math.random() * noise.duration)
    if (v.end < Infinity) src.stop(v.end + 0.01)
    v.sources.push(src)
    return src
  }
  private burst(
    t: number,
    length: number,
    attack: number,
    bands: Band[],
    pan: number,
    out = this.shots!,
  ) {
    const { ctx, noise } = this.kit!,
      src = ctx.createBufferSource(),
      shape = ctx.createGain()
    src.buffer = noise
    src.loop = true
    for (const b of bands) {
      const filter = ctx.createBiquadFilter(),
        trim = ctx.createGain()
      filter.type = b.type
      filter.Q.value = b.q ?? 0.7
      filter.frequency.setValueAtTime(b.hz, t)
      if (b.to) filter.frequency.exponentialRampToValueAtTime(b.to, t + length)
      trim.gain.value = db(b.db + lost(b))
      src.connect(filter).connect(trim).connect(shape)
    }
    this.envelope(shape.gain, t, attack, length, 1)
    this.place(shape, pan, out)
    src.start(t, Math.random() * noise.duration)
    src.stop(t + length + 0.01)
  }
  private tone(
    t: number,
    from: number,
    to: number,
    length: number,
    level: number,
    pan: number,
    out = this.shots!,
    attack = 0.002,
  ) {
    const { ctx } = this.kit!,
      osc = ctx.createOscillator(),
      shape = ctx.createGain()
    osc.frequency.setValueAtTime(from, t)
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, t + length)
    this.envelope(shape.gain, t, attack, length, db(level + 3 + PANNED))
    osc.connect(shape)
    this.place(shape, pan, out)
    osc.start(t)
    osc.stop(t + length + 0.01)
  }
  private envelope(gain: AudioParam, t: number, attack: number, length: number, peak: number) {
    gain.setValueAtTime(0, t)
    gain.linearRampToValueAtTime(peak, t + attack)
    gain.exponentialRampToValueAtTime(peak * 0.001, t + length)
    gain.linearRampToValueAtTime(0, t + length + 0.005)
  }
}

// Where a blade passes, half way up the tofu.
const spot = (l: { offset: number; slope: number }) => l.offset + l.slope * 0.6
const middle = (a: Attack) =>
  a.net ? (a.net.x0 + a.net.x1) / 2 : a.lines.reduce((sum, l) => sum + spot(l), 0) / a.lines.length

function moodOf({ g, end }: Frame): Mood {
  if (g.mode === 'menu') return 'menu'
  if (g.mode === 'paused') return 'low'
  if (g.mode === 'won') return end < ENDING.perch ? 'hush' : 'after'
  if (g.mode === 'lost') return end < ENDING.soup ? 'low' : 'soup'
  if (g.stage === 3) return 'ghost'
  if (g.stage < 5) return 'play'
  // Nothing is left to come once the last attack has landed.
  return g.index === g.cues.length && !g.attacks.length ? 'hush' : 'breaking'
}

// How many dB white noise loses in a filter, so that a band's level is what comes out of it.
function lost({ type, hz, to, q = 0.7 }: Band) {
  const mid = to ? Math.sqrt(hz * to) : hz
  const width = type === 'highpass' ? 24000 - mid : type === 'lowpass' ? mid * 1.1 : (mid / q) * 1.5
  return 4.8 + PANNED + 10 * Math.log10(24000 / Math.min(24000, width))
}

function build(ctx: AudioContext): Kit {
  const gain = (value: number) => {
    const node = ctx.createGain()
    node.gain.value = value
    return node
  }
  const filter = (type: BiquadFilterType, hz: number, q = 0.7) => {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = hz
    node.Q.value = q
    return node
  }
  const rate = ctx.sampleRate
  const mix = gain(1),
    desk = gain(1),
    volume = gain(0)
  // A fast limiter, and behind it a curve that no peak can get past. The compressor adds make-up gain
  // of its own accord; `even` takes that back.
  const limiter = ctx.createDynamicsCompressor(),
    even = gain(0.5 * db(-2.34)),
    wall = ctx.createWaveShaper()
  limiter.threshold.value = -5
  limiter.knee.value = 3
  limiter.ratio.value = 20
  limiter.attack.value = 0.002
  limiter.release.value = 0.14
  const curve = new Float32Array(1025)
  for (let i = 0; i < curve.length; i++) {
    const x = (i / 512 - 1) * 2,
      size = Math.abs(x)
    curve[i] = Math.sign(x) * (size < 0.68 ? size : 0.68 + 0.14 * Math.tanh((size - 0.68) / 0.14))
  }
  wall.curve = curve
  wall.oversample = '2x'
  desk.connect(mix)
  mix.connect(volume).connect(limiter).connect(even).connect(wall).connect(ctx.destination)

  const noise = ctx.createBuffer(1, rate * 4, rate),
    data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

  // A small tiled kitchen.
  const room = ctx.createBuffer(2, Math.round(rate * 0.42), rate)
  for (let c = 0; c < 2; c++) {
    const d = room.getChannelData(c)
    let soft = 0
    for (let i = 0; i < d.length; i++) {
      const t = i / d.length
      soft += (Math.random() * 2 - 1 - soft) * (0.75 - 0.6 * t)
      d[i] = soft * Math.exp(-6.5 * t) * Math.min(1, i / (rate * 0.004)) * (1 - t)
    }
  }
  const hall = gain(db(-9)),
    echo = ctx.createConvolver()
  echo.buffer = room
  hall.connect(echo).connect(mix)

  const hum = gain(0),
    murmur = gain(0),
    swell = gain(0.9)
  hum.connect(mix)
  murmur.connect(mix)
  // Slow waves that never line up bring the kitchen nearer and take it away again.
  for (const [hz, depth] of [
    [0.071, 0.27],
    [0.19, 0.2],
    [0.317, 0.14],
    [5.3, 0.06],
  ]) {
    const wave = ctx.createOscillator(),
      amount = gain(depth)
    wave.frequency.value = hz
    wave.connect(amount).connect(swell.gain)
    wave.start()
  }
  const air = ctx.createBufferSource()
  air.buffer = noise
  air.loop = true
  air.start()
  air.connect(swell)
  swell
    .connect(filter('lowpass', 125, 0.9))
    .connect(filter('highpass', 62))
    .connect(gain(db(27)))
    .connect(hum)
  swell
    .connect(filter('highpass', 170))
    .connect(filter('lowpass', 520, 0.5))
    .connect(gain(db(19)))
    .connect(murmur)

  return { ctx, volume, hum, murmur, mix, hall, desk, noise, debris: [0, 1, 2].map(() => rubble(ctx)) }
}

// Adds a struck note that dies away. A two-pole resonator is far cheaper than a sine per sample.
function chime(d: Float32Array, rate: number, at: number, hz: number, decay: number, size: number) {
  const r = Math.exp(-1 / (decay * rate)),
    w = (2 * Math.PI * hz) / rate,
    k = 2 * r * Math.cos(w)
  let a = 0,
    b = size * Math.sin(w)
  const from = Math.floor(at * rate),
    to = Math.min(d.length, from + Math.floor(decay * rate * 7))
  for (let i = from; i < to; i++) {
    d[i] += b
    const next = k * b - r * r * a
    a = b
    b = next
  }
}
// Scale a buffer so its loudest sample is 1.
function full(d: Float32Array) {
  let top = 0
  for (let i = 0; i < d.length; i++) top = Math.max(top, Math.abs(d[i]))
  for (let i = 0; i < d.length; i++) d[i] /= top || 1
}
// Tiles cracking and pans falling: a clatter that starts dense and thins out.
function rubble(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate,
    buffer = ctx.createBuffer(1, Math.round(rate * 1.1), rate),
    d = buffer.getChannelData(0)
  for (let i = 0; i < 46; i++) {
    const at = 0.8 * Math.random() ** 2.2,
      size = (1 - at) * between(0.25, 1),
      steel = i % 5 === 0,
      hz = steel ? between(1400, 3400) : between(260, 1500)
    for (const ratio of steel ? [1, 1.58, 2.24, 2.92] : [1, 1.37, 2.1, 3.6]) {
      const decay = steel ? between(0.02, 0.07) / ratio : between(0.003, 0.012)
      chime(d, rate, at, hz * ratio, decay, steel ? (size * 0.4) / ratio : size / ratio ** 0.5)
    }
  }
  full(d)
  return buffer
}
// A plucked string: a burst of noise going round a loop that softens it each time.
const PLUCK_HZ = 440
function plucked(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate,
    buffer = ctx.createBuffer(1, Math.round(rate * 1.8), rate),
    d = buffer.getChannelData(0)
  const size = Math.round(rate / PLUCK_HZ - 0.5),
    loop = new Float32Array(size)
  let soft = 0
  for (let i = 0; i < size; i++) loop[i] = soft += (Math.random() * 2 - 1 - soft) * 0.14
  const mean = loop.reduce((sum, v) => sum + v, 0) / size
  for (let i = 0; i < size; i++) loop[i] -= mean
  for (let i = 0; i < d.length; i++) {
    const j = i % size
    d[i] = loop[j] * Math.min(1, (d.length - i) / (rate * 0.1))
    loop[j] = 0.998 * 0.5 * (loop[j] + loop[(j + 1) % size])
  }
  full(d)
  return buffer
}
// Small bubbles, each a note that rises as it nears the surface. Wraps around without a seam.
function simmering(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate,
    buffer = ctx.createBuffer(1, rate * 5, rate),
    d = buffer.getChannelData(0)
  for (let n = 0; n < 75; n++) {
    const from = Math.floor(Math.random() * d.length),
      length = Math.floor(rate * between(0.025, 0.07)),
      hz = between(260, 760),
      size = Math.random() ** 2
    let phase = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      phase += (2 * Math.PI * hz * (1 + 0.7 * t)) / rate
      d[(from + i) % d.length] += size * Math.sin(phase) * Math.sin(Math.PI * t) ** 2
    }
  }
  full(d)
  return buffer
}
