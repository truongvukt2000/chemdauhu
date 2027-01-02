// The tofu is a convex CCW outline around its own centre. One unit is 10 cm.
// A blade satisfies x - slope * y = offset, with y measured up from the board, so `offset` is where
// it meets the wood. A flat blade is level instead: y = offset.
export type Point = { x: number; y: number }
export type Polygon = readonly Point[]
export type Line = { offset: number; slope: number; flat?: boolean }
export const HALF_W = 0.5,
  HALF_H = 0.6,
  DEPTH = 0.85
export const original = (): Polygon => [
  { x: -HALF_W, y: -HALF_H },
  { x: HALF_W, y: -HALF_H },
  { x: HALF_W, y: HALF_H },
  { x: -HALF_W, y: HALF_H },
]
const EPS = 1e-9

export function area(p: Polygon) {
  let sum = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = p[(i + 1) % p.length]
    sum += a.x * b.y - a.y * b.x
  }
  return Math.abs(sum) / 2
}
export const FULL = area(original())

export function center(p: Polygon): Point {
  let x = 0,
    y = 0,
    sum = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = p[(i + 1) % p.length],
      w = a.x * b.y - a.y * b.x
    x += (a.x + b.x) * w
    y += (a.y + b.y) * w
    sum += w
  }
  return { x: x / (3 * sum), y: y / (3 * sum) }
}

// What is left stands on the board again, whatever was cut away underneath.
export function settle(p: Polygon): Polygon {
  const drop = Math.min(...p.map((v) => v.y)) + HALF_H
  return drop > EPS ? p.map((v) => ({ x: v.x, y: v.y - drop })) : p
}

// Signed distance of a tofu-space point from the blade, when the tofu's centre stands at `origin`.
const side = (v: Point, line: Line, origin: Point) =>
  line.flat ? origin.y + v.y - line.offset : origin.x + v.x - line.slope * (origin.y + v.y) - line.offset

export function cut(p: Polygon, line: Line, origin: Point = { x: 0, y: HALF_H }) {
  const d = p.map((v) => side(v, line, origin))
  if (!d.some((n) => n > EPS) || !d.some((n) => n < -EPS)) return null
  const left: Point[] = [],
    right: Point[] = []
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length,
      a = p[i],
      b = p[j],
      u = d[i],
      v = d[j]
    if (u <= EPS) left.push(a)
    if (u >= -EPS) right.push(a)
    if ((u > EPS && v < -EPS) || (u < -EPS && v > EPS)) {
      const t = u / (u - v)
      const mid = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      left.push(mid)
      right.push(mid)
    }
  }
  const l = area(left),
    r = area(right)
  if (Math.min(l, r) <= EPS) return null
  // You keep the larger half. A tie goes to the negative side.
  return l >= r - 1e-12 ? { kept: left, chip: right, side: 1 } : { kept: right, chip: left, side: -1 }
}

// Every centre position where this blade would cut the tofu.
export function danger(p: Polygon, line: Line): [number, number] {
  let lo = Infinity,
    hi = -Infinity
  for (const v of p) {
    const n = v.x - line.slope * v.y
    lo = Math.min(lo, n)
    hi = Math.max(hi, n)
  }
  const at = line.offset + line.slope * HALF_H
  return [at - hi, at - lo]
}
