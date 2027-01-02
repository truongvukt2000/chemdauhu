import type { Prefs } from './storage'

export type Tier = 'low' | 'medium' | 'high'
const ladder: Tier[] = ['low', 'medium', 'high']
let ceiling = 2
export function resolveTier(pref: Prefs['graphics']): Tier {
  if (pref !== 'auto') return pref
  // Safari reports 4 cores on every iPhone, so the core count says nothing about a touch device.
  const touch = matchMedia('(pointer: coarse)').matches
  const guess = touch || innerWidth < 800 ? 1 : navigator.hardwareConcurrency <= 4 ? 0 : 2
  return ladder[Math.min(guess, ceiling)]
}

const WINDOW = 90,
  SLOW = 25
// Automatic quality steps down when the device cannot hold the frame rate. If that gains nothing and
// frames keep coming at exactly 30 a second, the display itself is slow, as on a phone saving power:
// then the better picture comes back for good.
export class Governor {
  private times: number[] = []
  private wait = 40
  private trial?: { from: number; ms: number }
  private settled = false
  sample(ms: number, pref: Prefs['graphics'], playing = false) {
    if (pref !== 'auto' || ms > 250) {
      this.times.length = 0
      return
    }
    if (this.wait-- > 0) return
    this.times.push(ms)
    if (this.times.length < WINDOW) return
    const median = this.times.sort((a, b) => a - b)[WINDOW / 2]
    // Every fifth frame missed is as annoying as all of them being a little late.
    const missed = this.times.filter((t) => t > SLOW && t > median * 1.4).length / WINDOW
    this.times.length = 0
    // Changing levels costs a frame or two itself, so mid-run only when it is clearly needed.
    if (playing && median < 30 && missed < 0.3) return
    if (this.trial && median > 32 && median < 35 && Math.abs(median - this.trial.ms) < 1.5) {
      ceiling = this.trial.from
      this.settled = true
    } else if (!this.settled && (median > SLOW || missed > 0.18)) {
      const index = ladder.indexOf(resolveTier('auto'))
      if (!index) return
      this.trial = { from: index, ms: median }
      ceiling = index - 1
      this.wait = 40
      return
    }
    this.trial = undefined
  }
}
