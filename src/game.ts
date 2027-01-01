import { cut, area, FULL, original, type Polygon } from './cut'
import { aim, HZ, LIMIT, schedule, SPEED, type Attack, type Cue, type Difficulty } from './attacks'

export type Mode = 'menu' | 'playing' | 'paused' | 'won' | 'lost'
export type Event = 'warn' | 'hit' | 'dodge' | 'won' | 'lost'
export type Movement = { axis: number; target?: number }
export class Game {
  mode: Mode = 'menu'
  tick = 0
  x = 0
  poly = original()
  combo = 0
  longest = 0
  seed = 0
  level: Difficulty = 'normal'
  cues: Cue[] = []
  index = 0
  attack?: Attack
  event: (e: Event) => void = () => {}
  chip: (p: Polygon, x: number, side: number) => void = () => {}
  get percent() {
    const value = (area(this.poly) / FULL) * 100
    // Keep an exact 10% on the surviving side despite floating-point roundoff.
    return Math.abs(value - 10) < 1e-10 ? 10 : value
  }
  get elapsed() {
    return this.tick / HZ
  }
  get distance() {
    return Math.floor((this.tick * 5) / HZ)
  }
  get stage() {
    return Math.min(5, Math.floor(this.elapsed / 10))
  }
  reset(seed: number, level: Difficulty, menu = false) {
    this.mode = menu ? 'menu' : 'playing'
    this.tick = this.x = this.index = this.combo = this.longest = 0
    this.poly = original()
    this.attack = undefined
    this.seed = seed >>> 0
    this.level = level
    this.cues = schedule(this.seed, level)
  }
  pause() {
    if (this.mode === 'playing') this.mode = 'paused'
  }
  resume() {
    if (this.mode === 'paused') this.mode = 'playing'
  }
  step({ axis, target }: Movement) {
    if (this.mode !== 'playing') return
    this.tick++
    const v = SPEED / HZ
    const dx = target === undefined ? axis * v : target - this.x
    this.x = Math.max(-LIMIT, Math.min(LIMIT, this.x + Math.max(-v, Math.min(v, dx))))
    const cue = this.cues[this.index]
    if (cue && cue.start === this.tick) {
      this.attack = aim(cue, this.x, this.poly)
      this.event('warn')
    }
    if (this.attack && this.tick === this.attack.impact) {
      const { lines } = this.attack
      this.index++
      this.attack = undefined
      let hit = false
      for (const line of lines) {
        const split = cut(this.poly, line, { x: this.x, y: 0 })
        if (!split) continue
        this.poly = split.kept
        this.chip(split.chip, this.x, split.side)
        hit = true
      }
      this.combo = hit ? 0 : this.combo + 1
      this.longest = Math.max(this.combo, this.longest)
      this.event(hit ? 'hit' : 'dodge')
      if (this.percent < 10) {
        this.mode = 'lost'
        this.event('lost')
        return
      }
    }
    if (this.tick >= 60 * HZ) {
      this.mode = 'won'
      this.event('won')
    }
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
