import { area, center, cut, danger, FULL, HALF_H, original, type Line, type Polygon } from './cut'

// The whole run is 60 seconds and 300 cm. Times below are seconds of play, read off the reference
// run frame by frame; what changes between runs is where each blade falls and how it leans.
export const HZ = 120,
  RUN = 60,
  GOAL = 300,
  LIMIT = 1.62,
  KEY_SPEED = 6.4,
  POINTER_SPEED = 17
// A dodge is only promised if it can be made at this pace, after this long spent noticing it.
const PACE = 3.4,
  NOTICE = 0.25
export type Kind = 'slash' | 'pair' | 'cross' | 'net' | 'ghost' | 'volley' | 'final'
export type Hand = 'R' | 'L' | 'B'
export type Cue = {
  id: number
  stage: number
  kind: Kind
  // Ticks. The chef lifts the knife at `raise`, the blade leaves it at `launch` and reaches the
  // tofu at `impact`.
  raise: number
  launch: number
  impact: number
  seed: number
}
export type Attack = Cue & {
  lines: Line[]
  net?: { x0: number; x1: number; step: number; top: number }
  hand: Hand
  red: boolean
  // Ghost blades are never drawn in flight. Only the knife gives them away.
  hidden: boolean
}
export type Span = [number, number]

type Beat = [at: number, kind: Kind]
const s = (kind: Kind, ...at: number[]): Beat[] => at.map((t) => [t, kind])
export const SCORE: { beats: Beat[]; raise: number; flight: number }[] = [
  { raise: 0.25, flight: 1.22, beats: s('slash', 2.8, 4.2, 5.6, 7, 8.4, 9.8) },
  {
    raise: 0.14,
    flight: 0.7,
    beats: [
      ...s('slash', 11, 11.8, 12.6),
      ...s('pair', 13.4),
      ...s('slash', 14.2, 15, 15.8),
      ...s('pair', 16.6),
      ...s('slash', 17.4, 18.2, 19),
      ...s('cross', 19.8),
    ],
  },
  {
    raise: 0.14,
    flight: 0.68,
    beats: [
      ...s('slash', 21.83),
      ...s('cross', 22.53, 23.2),
      ...s('slash', 23.9),
      ...s('cross', 24.6),
      ...s('pair', 25.3),
      ...s('slash', 26),
      ...s('net', 27.43, 28.63, 29.8),
    ],
  },
  {
    raise: 0.36,
    flight: 0.6,
    beats: s('ghost', 31.47, 32.5, 33.5, 34.27, 35.07, 35.75, 36.57, 37.33, 38, 38.72, 39.37),
  },
  {
    raise: 0.16,
    flight: 0.5,
    beats: [
      ...s('slash', 40.7, 41.2),
      ...s('cross', 41.73),
      ...s('slash', 42.25, 42.97),
      ...s('pair', 43.5),
      ...s('slash', 44, 44.6, 45.27, 45.83, 46.4, 47.07, 47.63, 48.13),
      ...s('pair', 48.63),
      ...s('slash', 49.33, 49.95),
    ],
  },
  {
    raise: 0.12,
    flight: 0.72,
    beats: [
      ...s('volley', 51.1, 51.3, 51.5, 51.7, 52),
      ...s('volley', 52.8, 52.95, 53.15, 53.4),
      ...s('volley', 54.3, 54.45, 54.6, 54.8, 55, 55.2),
      ...s('volley', 55.95, 56.1, 56.35, 56.55),
      ...s('volley', 57.55, 57.75, 57.95, 58.15, 58.4),
      ...s('final', 59.45),
    ],
  },
]

export function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function schedule(seed: number): Cue[] {
  const rand = random(seed)
  const cues: Cue[] = []
  SCORE.forEach(({ beats, raise, flight }, stage) => {
    for (const [at, kind] of beats) {
      const fly = kind === 'net' ? 1.08 : kind === 'final' ? 0.95 : flight
      const impact = Math.round(at * HZ),
        launch = impact - Math.round(fly * HZ)
      cues.push({
        id: cues.length,
        stage,
        kind,
        impact,
        launch,
        raise: launch - Math.round(raise * HZ),
        seed: Math.floor(rand() * 4294967296),
      })
    }
  })
  return cues
}

// Tofu positions this attack would cut, merged and in order.
export function threat(a: Pick<Attack, 'lines' | 'net'>, p: Polygon): Span[] {
  const spans: Span[] = a.net
    ? [[a.net.x0 - Math.max(...p.map((v) => v.x)), a.net.x1 - Math.min(...p.map((v) => v.x))]]
    : a.lines.filter((l) => !l.flat).map((l) => danger(p, l))
  spans.sort((m, n) => m[0] - n[0])
  const merged: Span[] = []
  for (const [lo, hi] of spans) {
    const last = merged[merged.length - 1]
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi)
    else merged.push([lo, hi])
  }
  return merged
}
// What is left of `free` once the threats, each widened by `pad`, are taken out.
export function without(free: Span[], threats: Span[], pad = 0): Span[] {
  let out = free
  for (const [lo, hi] of threats) {
    out = out.flatMap(([a, b]): Span[] => {
      const parts: Span[] = []
      if (lo - pad > a) parts.push([a, Math.min(b, lo - pad)])
      if (hi + pad < b) parts.push([Math.max(a, hi + pad), b])
      return parts
    })
  }
  return out.filter(([a, b]) => b - a > 1e-6)
}
const grow = (spans: Span[], by: number): Span[] => {
  const out: Span[] = []
  for (const [a, b] of spans) {
    const lo = Math.max(-LIMIT, a - by),
      hi = Math.min(LIMIT, b + by),
      last = out[out.length - 1]
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi)
    else out.push([lo, hi])
  }
  return out
}

// Where the tofu can stand once every pending blade has passed without touching it.
function survivors(now: number, x: number, pending: Attack[], p: Polygon, pace: number) {
  let spans: Span[] = [[x, x + 1e-4]],
    at = now
  for (const a of pending) {
    const ready = Math.max(at, a.raise + NOTICE * HZ)
    spans = without(grow(spans, (pace * Math.max(0, a.impact - ready)) / HZ), threat(a, p), 0.07)
    at = Math.max(at, a.impact)
  }
  return { spans, at }
}

// The nearest position that leaves a way through every blade already on its way.
export function route(now: number, x: number, pending: Attack[], p: Polygon, pace = 4.6) {
  const list = [...pending].sort((a, b) => a.impact - b.impact)
  let spans: Span[] = [[-LIMIT, LIMIT]]
  for (let i = list.length - 1; i >= 0; i--) {
    const safe = without([[-LIMIT, LIMIT]], threat(list[i], p), 0.05)
    const later = spans
    spans = safe.flatMap(([a, b]) =>
      later.flatMap(([c, d]): Span[] =>
        Math.min(b, d) > Math.max(a, c) ? [[Math.max(a, c), Math.min(b, d)]] : [],
      ),
    )
    // No single plan survives them all, so look after the nearest blades first.
    if (!spans.length) spans = safe
    if (i) spans = grow(spans, (pace * (list[i].impact - list[i - 1].impact)) / HZ)
  }
  let best = x,
    gap = Infinity
  for (const [a, b] of spans) {
    const inset = Math.min(0.06, (b - a) / 2)
    const to = Math.max(a + inset, Math.min(b - inset, x))
    if (Math.abs(to - x) < gap) {
      gap = Math.abs(to - x)
      best = to
    }
  }
  return best
}

// Decide where a blade falls, at the moment the chef lifts the knife. It is always aimed at the
// tofu: standing still gets you cut. And it always leaves a gap you can still reach.
export function aim(cue: Cue, x: number, p: Polygon = original(), pending: Attack[] = []): Attack {
  const rand = random(cue.seed)
  const queue = pending.filter((a) => a.impact <= cue.impact).sort((a, b) => a.impact - b.impact)
  const before = survivors(cue.raise, x, queue, p, PACE)
  const ready = Math.max(before.at, cue.raise + NOTICE * HZ)
  const open = grow(
    before.spans.length ? before.spans : [[x, x + 1e-4]],
    (PACE * Math.max(0, cue.impact - ready)) / HZ,
  )
  const leaves = (a: Pick<Attack, 'lines' | 'net'>, room: number) =>
    without(open, threat(a, p), 0.07).some(([lo, hi]) => hi - lo > room)
  const between = (lo: number, hi: number) => lo + (hi - lo) * rand()
  // After a few cuts what is left no longer sits around the block's own centre.
  const body = center(p),
    size = Math.sqrt(area(p) / FULL)
  const sign = () => (rand() < 0.5 ? -1 : 1)
  const lean = () =>
    cue.stage === 0 ? between(0.34, 0.74) : cue.stage < 5 ? between(0.3, 1) : between(0.24, 0.9)
  const through = (at: number, slope: number): Line => {
    const y = HALF_H + body.y + HALF_H * between(-0.5, 0.5) * size
    return { offset: at - slope * y, slope }
  }
  // A blade that only just misses a tofu standing at `at`.
  const graze = (at: number, slope: number, dir: number, gap: number): Line => {
    const [lo, hi] = danger(p, { offset: 0, slope })
    return { offset: at + dir * gap - (dir > 0 ? lo : hi), slope }
  }
  // Somewhere to stand, drawn from what the player can still reach.
  const refuge = (taken: Span[]) => {
    const spans = without(open, taken, 0.1)
    if (!spans.length) return
    const total = spans.reduce((sum, [a, b]) => sum + b - a, 0)
    let r = rand() * total
    for (const [a, b] of spans) {
      if (r <= b - a) return a + Math.max(0.05 * (b - a), Math.min(0.95 * (b - a), r))
      r -= b - a
    }
    return spans[0][0]
  }

  const plain = { ...cue, hand: 'R' as Hand, red: cue.stage === 5, hidden: cue.kind === 'ghost' }
  const finish = (lines: Line[], net?: Attack['net']): Attack => {
    const mean = lines.reduce((sum, l) => sum + l.offset + l.slope * 2, 0) / lines.length
    // The chef faces us, so the knife in the right hand works the left of the board.
    const hand: Hand =
      cue.kind === 'cross' || cue.kind === 'net' || cue.kind === 'final' || cue.kind === 'pair'
        ? 'B'
        : mean < 0
          ? 'R'
          : 'L'
    return { ...plain, lines, net, hand }
  }

  if (cue.kind === 'net') {
    const width = 1.7,
      step = width / 4
    for (let i = 0; i < 12; i++) {
      const dir = i % 2 ? -Math.sign(x || 1) : Math.sign(x) || sign()
      const mid = dir * between(0.95, 1.12)
      const net = { x0: mid - width / 2, x1: mid + width / 2, step, top: 1.86 }
      const lines: Line[] = []
      for (let k = 0; k <= 4; k++) lines.push({ offset: net.x0 + k * step, slope: 0 })
      for (let k = 1; k <= 4; k++) lines.push({ offset: k * step, slope: 0, flat: true })
      if (leaves({ lines, net }, 0.08) || i > 9) return finish(lines, net)
    }
  }

  if (cue.kind === 'final') {
    // Everything at once. One gap, a step away from where the tofu is standing.
    const wide = without(open, [[x - 0.7, x + 0.7]])
    const pool = wide.length ? wide : open
    const pick = pool[Math.floor(rand() * pool.length)]
    // Hard against the end of the lane half the gap would be lost.
    const lo = Math.max(pick[0], 0.08 - LIMIT),
      hi = Math.min(pick[1], LIMIT - 0.08),
      share = between(0.2, 0.8)
    const home = lo < hi ? lo + (hi - lo) * share : (pick[0] + pick[1]) / 2
    const lines: Line[] = [
      graze(home, -between(0.1, 0.3), -1, between(0.09, 0.15)),
      graze(home, between(0.1, 0.35), 1, between(0.09, 0.15)),
      through(x + body.x, sign() * lean()),
    ].filter((l) =>
      without([[home - 0.07, home + 0.07]], [danger(p, l)]).some(([a, b]) => b - a > 0.139),
    )
    for (let i = 0; i < 400 && lines.length < 17; i++) {
      const slope = sign() * between(0.14, 0.86),
        line = { offset: between(-2.1, 2.1), slope }
      const [lo, hi] = danger(p, line)
      if (hi < home - 0.1 || lo > home + 0.1) {
        if (lines.every((l) => Math.abs(l.offset - line.offset) > 0.1 || l.slope * slope < 0))
          lines.push(line)
      }
    }
    return finish(lines)
  }

  let fallback: Line[] | undefined
  for (let i = 0; i < 60; i++) {
    // Inside a volley the next blade often goes for the spot you just ran to.
    const last = before.spans[Math.floor(rand() * before.spans.length)]
    const chase = cue.kind === 'volley' && last && rand() < 0.6
    const at = (chase ? between(last[0], last[1]) : x) + body.x + between(-0.22, 0.22) * size
    const ghost = cue.kind === 'ghost'
    const slope = ghost ? between(-0.07, 0.07) : sign() * lean()
    const first = through(at, slope)
    if (Math.abs(first.offset) > 2.35 && i < 40) continue
    const double =
      cue.kind === 'pair' ||
      cue.kind === 'cross' ||
      (cue.kind === 'volley' && rand() < 0.85) ||
      (ghost && cue.impact === Math.round(36.57 * HZ))
    const lines = [first]
    if (!leaves({ lines }, 0.16)) continue
    fallback ??= lines
    if (double) {
      const home = refuge([danger(p, first)])
      if (home === undefined) continue
      const dir = Math.sign(home - (danger(p, first)[0] + danger(p, first)[1]) / 2) || 1
      const tilt = ghost
        ? between(-0.07, 0.07)
        : (cue.kind === 'pair' ? Math.sign(slope) : cue.kind === 'cross' ? -Math.sign(slope) : sign()) *
          lean()
      const second = graze(home, tilt, dir, between(0.1, 0.42))
      if (cue.kind === 'cross' && i < 50) {
        // An X in front of the chef: the blades meet above the tofu, not somewhere under the board.
        const meet = (second.offset - first.offset) / (first.slope - second.slope)
        if (!(meet > 1.3 && meet < 5) || Math.abs(second.offset) > 2.3) continue
      }
      // Two parallel blades may also fall side by side and leave the far edge open.
      if (Math.abs(second.offset) > 2.3) {
        const beside = { offset: first.offset - dir * between(0.5, 0.95), slope: tilt }
        if (Math.abs(beside.offset) > 2.4) continue
        lines.push(beside)
      } else lines.push(second)
      if (!leaves({ lines }, 0.12)) continue
    }
    return finish(lines)
  }
  // Cornered by the blades already in the air: fall back to one that grazes past.
  const [lo, hi] = open.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a))
  const spot = (lo + hi) / 2
  return finish(fallback ?? [graze(spot, sign() * lean(), spot > 0 ? -1 : 1, 0.12)])
}

// Run every blade of an attack through the tofu, one after another.
export function strike(p: Polygon, a: Pick<Attack, 'lines' | 'net'>, x: number) {
  const chips: { polygon: Polygon; side: number; line: Line }[] = []
  let poly = p
  for (const line of a.lines) {
    if (line.flat && a.net) {
      // Level blades only exist inside the net.
      const mid = poly.reduce((sum, v) => sum + v.x, 0) / poly.length + x
      if (mid < a.net.x0 || mid > a.net.x1) continue
    }
    const split = cut(poly, line, { x, y: HALF_H })
    if (!split) continue
    poly = split.kept
    chips.push({ polygon: split.chip, side: split.side, line })
  }
  return { poly, chips }
}
