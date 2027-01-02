import { area, FULL, original, settle, type Line, type Polygon } from './cut'
import {
  aim,
  GOAL,
  HZ,
  KEY_SPEED,
  LIMIT,
  POINTER_SPEED,
  route,
  RUN,
  schedule,
  strike,
  type Attack,
  type Cue,
} from './attacks'

export type Mode = 'menu' | 'playing' | 'paused' | 'won' | 'lost'
export type Event =
  | { type: 'raise' | 'launch' | 'dodge' | 'hit'; attack: Attack }
  | { type: 'stage'; stage: number }
  | { type: 'won' | 'lost' }
export type Movement = { axis: number; target?: number }
// Below this much tofu there is nothing left to run with.
export const CRUMBS = 10
// A blade that shaves off less than this share of the block has missed: nobody could see the cut.
export const GRAZE = 0.003
export class Game {
  mode: Mode = 'menu'
  tick = 0
  x = 0
  // Sideways speed, in units per second.
  speed = 0
  poly: Polygon = original()
  seed = 0
  from = 0
  cues: Cue[] = []
  index = 0
  // Attacks between the chef lifting the knife and the blade landing, soonest first.
  attacks: Attack[] = []
  hits = 0
  dodged = 0
  event: (e: Event) => void = () => {}
  chip: (p: Polygon, x: number, side: number, line: Line) => void = () => {}
  get percent() {
    const value = (area(this.poly) / FULL) * 100
    // Keep an exact 10% alive despite floating-point roundoff.
    return Math.abs(value - CRUMBS) < 1e-10 ? CRUMBS : value
  }
  get elapsed() {
    return this.tick / HZ
  }
  // Centimetres left to the chef, and covered so far.
  get left() {
    return Math.max(0, GOAL - (this.elapsed * GOAL) / RUN)
  }
  get distance() {
    return Math.floor(GOAL - this.left + 1e-9)
  }
  get stage() {
    return Math.min(5, Math.floor(this.elapsed / 10))
  }
  // `from` starts at a later part for practice.
  reset(seed: number, from = 0, menu = false) {
    this.mode = menu ? 'menu' : 'playing'
    this.from = from
    this.tick = from * 10 * HZ
    this.x = this.speed = this.index = this.hits = this.dodged = 0
    this.poly = original()
    this.attacks = []
    this.seed = seed >>> 0
    this.cues = schedule(this.seed).filter((c) => c.stage >= from)
  }
  pause() {
    if (this.mode === 'playing') this.mode = 'paused'
  }
  resume() {
    if (this.mode === 'paused') this.mode = 'playing'
  }
  // Where a perfect player would stand right now.
  route() {
    return route(this.tick, this.x, this.attacks, this.poly)
  }
  step({ axis, target }: Movement) {
    if (this.mode !== 'playing') return
    const stage = this.stage
    this.tick++
    this.move(axis, target)
    if (this.tick === this.from * 10 * HZ + 1 || (this.stage !== stage && this.elapsed < RUN))
      this.event({ type: 'stage', stage: this.stage })
    while (this.cues[this.index]?.raise <= this.tick) {
      const attack = aim(this.cues[this.index++], this.x, this.poly, this.attacks)
      this.attacks.push(attack)
      this.attacks.sort((a, b) => a.impact - b.impact)
      this.event({ type: 'raise', attack })
    }
    for (const attack of this.attacks)
      if (attack.launch === this.tick) this.event({ type: 'launch', attack })
    while (this.attacks[0]?.impact <= this.tick) {
      const attack = this.attacks.shift()!
      const { poly, chips } = strike(this.poly, attack, this.x)
      const hit = area(this.poly) - area(poly) > GRAZE * FULL
      if (hit) {
        this.hits++
        this.poly = settle(poly)
        for (const c of chips) this.chip(c.polygon, this.x, c.side, c.line)
      } else this.dodged++
      this.event({ type: hit ? 'hit' : 'dodge', attack })
      if (this.percent < CRUMBS) {
        this.mode = 'lost'
        this.event({ type: 'lost' })
        return
      }
    }
    if (this.tick >= RUN * HZ) {
      this.mode = 'won'
      this.event({ type: 'won' })
    }
  }
  private move(axis: number, target?: number) {
    const dt = 1 / HZ
    let want = axis * KEY_SPEED
    if (target !== undefined) {
      // Ease in over the last stretch so the block settles instead of stopping dead.
      const gap = Math.max(-LIMIT, Math.min(LIMIT, target)) - this.x
      want = Math.max(-POINTER_SPEED, Math.min(POINTER_SPEED, gap * 26))
    }
    // About 50 ms from standing still to full speed.
    const rate = (target === undefined ? 130 : 420) * dt
    this.speed += Math.max(-rate, Math.min(rate, want - this.speed))
    const x = Math.max(-LIMIT, Math.min(LIMIT, this.x + this.speed * dt))
    if (x === -LIMIT || x === LIMIT) this.speed = 0
    this.x = x
  }
}

export class Clock {
  remainder = 0
  advance(delta: number, step: () => void) {
    this.remainder += Math.min(0.25, Math.max(0, delta)) * HZ
    while (this.remainder >= 1) {
      step()
      this.remainder--
    }
  }
}
