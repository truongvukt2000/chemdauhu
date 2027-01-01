// CCW convex outlines. A world line satisfies x - slope * y = offset.
export type Point = { x: number; y: number }
export type Polygon = readonly Point[]
export type Line = { offset: number; slope: number }
export const HALF_W = 0.9,
  HALF_H = 0.8,
  DEPTH = 1.45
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

export function cut(p: Polygon, line: Line, origin: Point = { x: 0, y: 0 }) {
  const local = line.offset - origin.x + line.slope * origin.y
  const d = p.map((v) => v.x - line.slope * v.y - local)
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
  // Stable tie goes to the negative half-plane.
  return l >= r - 1e-12 ? { kept: left, chip: right, side: 1 } : { kept: right, chip: left, side: -1 }
}
