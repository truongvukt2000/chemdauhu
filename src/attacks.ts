import { original, type Polygon, type Line } from './cut'
export type Difficulty = 'easy' | 'normal'
export const HZ = 120,
  SPEED = 8,
  LIMIT = 3.35
export type Cue = { id: number; stage: number; start: number; impact: number; roll: number[] }
export type Attack = Cue & { lines: Line[]; safe: number }

export function schedule(seed: number, level: Difficulty) {
  let state = seed >>> 0
  function rand() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
  const cues: Cue[] = []
  const easy = level === 'easy'
  const counts = easy ? [3, 4, 4, 5, 6, 6] : [4, 5, 5, 6, 8, 8]
  counts.forEach((count, stage) => {
    const span = (10 * HZ) / count
    for (let i = 0; i < count; i++) {
      const start = stage * 10 * HZ + Math.round(span * i) + Math.round(span * 0.14)
      const duration = [1.68, 1.44, 1.48, 1.25, 0.91, 1][stage] + (easy ? 0.39 : 0)
      cues.push({
        id: cues.length,
        stage,
        start,
        impact: start + Math.round(duration * HZ),
        roll: Array.from({ length: 6 }, rand),
      })
    }
  })
  return cues
}

// Project the *surviving* polygon onto the normal of each blade.
// At the chosen refuge the complete projection is clear by at least PAD.
// The first blade always intersects the current shape if the player idles.
export function aim(cue: Cue, x: number, p: Polygon = original()): Attack {
  const { stage, roll: r } = cue
  const dir = x > 0.45 ? -1 : x < -0.45 ? 1 : r[0] < 0.5 ? -1 : 1
  const slope = (r[1] < 0.5 ? -1 : 1) * (0.36 + 0.42 * r[2])
  const s = stage === 0 || (stage === 4 && r[4] < 0.5) ? 0 : slope
  const range = (m: number) => {
    const projections = p.map((v) => v.x - m * v.y)
    return [Math.min(...projections), Math.max(...projections)]
  }
  const [lo, hi] = range(s)
  const offset = x + (lo + hi) / 2 + (r[3] - 0.5) * Math.min(0.94, 0.59 * (hi - lo))
  const pad = stage < 3 ? 0.4 : 0.32
  const safe = offset - (dir > 0 ? lo : hi) + dir * pad
  const lines = [{ offset, slope: s }]
  function extra(m: number, far: boolean, space: number) {
    const side = far ? dir : -dir
    const [min, max] = range(m)
    const offset = safe + (side > 0 ? max : min) + side * (pad + space)
    lines.push({ offset, slope: m })
  }
  if (stage === 2 || stage === 5) extra(-slope, true, 0.2 * r[5])
  if (stage === 3 || stage === 5) {
    extra(-slope, false, 0.15 + r[4] * 0.45)
    extra(slope, true, 0.1)
    if (stage === 3) extra(-slope, true, 0.5)
  }
  if (stage === 4 && r[5] < 0.5) extra(0, true, 0.15)
  return { ...cue, lines, safe }
}
