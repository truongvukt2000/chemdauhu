import { Matrix4, Quaternion, Vector3, type Object3D } from 'three'
import { HZ, type Attack, type Cue } from './attacks'
import type { Line } from './cut'
import { ENDING, smooth } from './director'
import type { Frame } from './frame'
import { CHEF_Z, frontAt } from './layout'

// How the chef moves. Everything here is arithmetic on bones, so the tests can play whole runs
// without a browser. Motion lives on tracks: keys in time with smooth curves between them. An attack
// cuts the tracks at the moment it is raised and lays down new keys, so the body always continues
// from wherever it was, and the same tick always gives the same pose.

export type Side = 0 | 1 // 0 is his right hand, on the left of the screen.
export const SIDES: readonly Side[] = [0, 1]
const sign = (s: Side) => (s ? 1 : -1)
const DEG = Math.PI / 180
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ticks = (seconds: number) => seconds * HZ

// ---------------------------------------------------------------- tracks

type Key = { at: number; v: number[]; d?: number[] }
export class Track {
  private keys: { at: number; v: number[]; d: number[] }[] = []
  constructor(readonly size: number) {}
  hold(at: number, v: number[]) {
    this.keys = [{ at, v: [...v], d: v.map(() => 0) }]
  }
  // Value, and optionally speed per tick.
  sample(t: number, out: number[], speed?: number[]) {
    const { keys } = this
    let i = keys.length - 1
    while (i > 0 && keys[i].at > t) i--
    const a = keys[i],
      b = keys[i + 1]
    if (!b || t <= a.at) {
      for (let k = 0; k < this.size; k++) {
        out[k] = a.v[k]
        if (speed) speed[k] = b ? a.d[k] : 0
      }
      return
    }
    const h = b.at - a.at,
      u = (t - a.at) / h,
      u2 = u * u,
      u3 = u2 * u
    const p = 2 * u3 - 3 * u2 + 1,
      q = u3 - 2 * u2 + u,
      r = u3 - u2
    for (let k = 0; k < this.size; k++) {
      out[k] = p * a.v[k] + q * h * a.d[k] + (1 - p) * b.v[k] + r * h * b.d[k]
      if (speed)
        speed[k] =
          ((6 * u2 - 6 * u) * (a.v[k] - b.v[k])) / h +
          (3 * u2 - 4 * u + 1) * a.d[k] +
          (3 * u2 - 2 * u) * b.d[k]
    }
  }
  // Leave the current motion at `from` and run through these keys instead.
  plan(from: number, list: Key[]) {
    const v: number[] = [],
      d: number[] = []
    this.sample(from, v, d)
    const first = list[0]
    const next: { at: number; v: number[]; d?: number[] }[] = [{ at: from, v, d }]
    // A fast limb needs room to brake, or the curve would swing far past the next key.
    if (first.at - from > 16) {
      let fast = false
      for (let k = 0; k < this.size; k++) if (Math.abs(d[k]) > 0.02) fast = true
      if (fast) next.push({ at: from + 9, v: v.map((n, k) => n + d[k] * 3.4) })
    }
    for (const key of list) if (key.at > next[next.length - 1].at + 0.5) next.push({ ...key })
    for (let i = 1; i < next.length; i++) {
      const b = next[i]
      if (b.d) continue
      const a = next[i - 1],
        c = next[i + 1]
      b.d = b.v.map((n, k) => {
        if (!c) return 0
        // Harmonic mean: eases into every turning point and never overshoots it.
        const s0 = (n - a.v[k]) / (b.at - a.at),
          s1 = (c.v[k] - n) / (c.at - b.at)
        return s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1)
      })
    }
    this.keys = [
      ...this.keys.filter((k) => k.at < from && k.at > from - 120),
      ...(next as Required<Key>[]),
    ]
  }
}

// ---------------------------------------------------------------- skeleton

const LIMB = ['Clavicle', 'UpperArm', 'ForeArm', 'Hand', 'Knife', 'Heel', 'Tip'] as const
export class Rig {
  bones = new Map<string, Object3D>()
  rest = new Map<string, Vector3>()
  constructor(readonly root: Object3D) {
    root.traverse((o) => {
      this.bones.set(o.name, o)
      this.rest.set(o.name, o.position.clone())
    })
    for (const name of [
      'Root',
      'Hips',
      'Spine',
      'Chest',
      'Neck',
      'Head',
      'EyeR',
      'EyeL',
      ...LIMB.flatMap((n) => [n + 'R', n + 'L']),
    ])
      if (!this.bones.has(name)) throw new Error(`The chef has no ${name}`)
  }
  bone(name: string) {
    return this.bones.get(name)!
  }
  offset(name: string) {
    return this.rest.get(name)!
  }
}
type Arm = {
  clavicle: Object3D
  upper: Object3D
  fore: Object3D
  hand: Object3D
  sleeve?: Object3D
  a: number
  b: number
  // Rest directions: upper arm, forearm, hinge of the elbow, the blade's length.
  u0: Vector3
  f0: Vector3
  h0: Vector3
  t0: Vector3
  // Where the grip sits in the hand, and the tip from the grip along the blade and its edge.
  grip: Vector3
  long: number
  keen: number
  knife: Object3D
  lag: Vector3
}

// ---------------------------------------------------------------- scratch

const X = new Vector3(1, 0, 0),
  Y = new Vector3(0, 1, 0),
  Z = new Vector3(0, 0, 1)
const v1 = new Vector3(),
  v2 = new Vector3(),
  v3 = new Vector3(),
  v4 = new Vector3()
const m1 = new Matrix4(),
  m2 = new Matrix4()
const q1 = new Quaternion(),
  q2 = new Quaternion()
// The turn that carries the directions (a0, b0) onto (a1, b1). Each pair must be square.
function carry(out: Quaternion, a0: Vector3, b0: Vector3, a1: Vector3, b1: Vector3) {
  m1.makeBasis(a0, b0, v1.crossVectors(a0, b0)).transpose()
  m2.makeBasis(a1, b1, v1.crossVectors(a1, b1)).multiply(m1)
  return out.setFromRotationMatrix(m2)
}
const square = (out: Vector3, to: Vector3) => out.addScaledVector(to, -out.dot(to)).normalize()

// ---------------------------------------------------------------- poses

// Arm keys: grip x y z, blade direction x y z, edge direction x y z, how far the edge follows the
// forearm, how high the elbow is carried, how far the knife is turned in the fist. z is measured from
// the shoulders, which travel as he leans in.
const ARM = 12
// Body keys: sideways step, crouch, pitch, lean to +x, turn of the hips, turn of the ribs, step
// back, sink.
const BODY = 8
// Face keys: Shock, Daze, Glare, how hard he looks at the tofu, head pitch, head tilt, head turn.
const FACE = 7

// The player's own eye: how far behind the tofu it is, how high, and how much it follows it sideways.
const PLAYER = { back: 11.6, y: 4.2, follow: 0.22 }

type Stance = {
  z: number
  y: number
  pitch: number
  sz: number
  sy: number
  storm: number
  hang: number
}
// How much lower he stands while the camera looks him in the face in the last ten seconds.
const STOOP = 0.17
// He closes in on the board as the tofu comes nearer.
export function stance(
  tick: number,
  out: Stance = { z: 0, y: 0, pitch: 0, sz: 0, sy: 0, storm: 0, hang: 0 },
) {
  const front = frontAt(tick)
  // The last ten seconds, when he goes wild.
  out.storm = smooth(6.64, 6.36, front)
  // The first ten, when one arm is enough.
  out.hang = smooth(24, 27, front)
  // He walks up to the board standing straight, and bends over it only at the very end.
  out.z = CHEF_Z - 0.9 + 1.5 * smooth(27, 11, front) + 0.9 * smooth(11, 2.5, front)
  out.y = 0.4 * smooth(17, 10, front) - STOOP * smooth(7.6, 6, front)
  out.pitch = (2 + 3 * smooth(20, 8, front) + 13 * smooth(7.5, 3, front)) * DEG
  out.sz = out.z + 3.3 * Math.sin(out.pitch)
  out.sy = 0.7 + out.y + 3.15 * Math.cos(out.pitch)
  return out
}
const arm = (
  s: Side,
  bx: number,
  p: [number, number, number],
  d: [number, number, number],
  e?: [number, number, number],
  free = 0.9,
  elbow = 0,
  turn = 0,
) => {
  const n = Math.hypot(...d),
    k = e ?? [0, -d[2], d[1]],
    m = Math.hypot(...k) || 1
  return [
    bx + sign(s) * p[0],
    p[1],
    p[2],
    (sign(s) * d[0]) / n,
    d[1] / n,
    d[2] / n,
    (sign(s) * k[0]) / m,
    k[1] / m,
    k[2] / m,
    free,
    elbow,
    sign(s) * turn * DEG,
  ]
}
type Trio = [number, number, number]
const blend = (a: Trio, b: Trio, t: number): Trio => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
]
// x counts outwards from the middle of his body.
// At rest both arms reach down and forward with the elbows close to the ribs, fists at the height of
// the belt, and the knives lean in towards the player, turned in the fist so that the flat of the
// blade shows. In the storm they open to the sides. The left hand hangs a little lower: two mirrored
// arms look like a doll's.
// As long as the tofu is far away he has not even raised that one: it hangs beside him, almost straight.
const rest = (s: Side, bx: number, { storm, hang }: Stance) =>
  arm(
    s,
    bx,
    blend(blend([2.1, 1.2 - 0.15 * s, 4.6], [3.35, 0.08, 3.9], s * hang), [3.05, 1.45, 3.4], storm),
    blend(
      blend([-0.32 + 0.08 * s, 0.62 - 0.1 * s, 0.72], [0.3, 0.3, 0.9], s * hang),
      [0.82, 0.42, 0.4],
      storm,
    ),
    [0, -0.6, 0.6],
    0.9,
    0.1 * s * hang,
    -60 * (1 - storm),
  )
// Both fists beside his face, elbows under them, blades standing.
const upright = (s: Side, bx: number) => arm(s, bx, [2.4, 4.3, 3], [0.02, 1, 0.1], [0, 0, 1], 0.8)
// A knife held high over the side, ready to fall.
const high = (s: Side, bx: number) => arm(s, bx, [2.7, 5.6, 2.1], [0.04, 0.93, 0.36])
// The end of his last blow: both arms swept open, blades out.
const spread = (s: Side) => arm(s, 0, [2.6, 2.15, 3.3], [0.72, 0.58, 0.38])
// Two blades standing beside him, flat side to the player.
const stand = (s: Side) => arm(s, 0, [2.48, 1.98, 2.9], [-0.3, 0.8, 0.5], [0, -0.5, 0.8], 0.9, 0, -75)
// Forearms crossed on the chest, blades up beside the other shoulder.
const crossed = (s: Side) =>
  arm(s, 0, [-0.75, 3.35 - 0.3 * s, 2.7 + 0.7 * s], [-0.5, 0.82, 0.28], [0.3, 0, 1], 0.9, 0.75)

// ---------------------------------------------------------------- strokes

export const STROKE = ticks(0.09)
const EARLY = ticks(0.1)
export type Stroke = {
  id: number
  kind: Attack['kind']
  launch: number
  // When the arm comes down. A hidden blade leaves from the board, so there the knife is already at
  // the bottom of its stroke at launch.
  fall: number
  side: Side
  line: Line
  power: number
}
type Cut = {
  side: Side
  line: Line
  from: number
  to: number
  z0: number
  z1: number
  // Blade angle in the cutting plane: 0 along the line, 90° straight at the player.
  a0: number
  a1: number
  // How long the wrist waits for the arm.
  lag: number
  // How far the elbow is out at the start and at the end.
  lead: number
  elbow: number
  // How freely the edge follows the forearm instead of staying in the plane.
  free: number
}
const swingArm = (u: number) => (1 - Math.cos(0.8 * Math.PI * u)) / (1 - Math.cos(0.8 * Math.PI))
const swingWrist = (u: number, lag: number) =>
  Math.pow((1 - Math.cos(0.78 * Math.PI * u)) / (1 - Math.cos(0.78 * Math.PI)), lag)
// Every point of a stroke lies in the plane of the blade that leaves it.
function onCut(c: Cut, u: number) {
  const g = swingArm(u),
    w = swingWrist(u, c.lag),
    y = mix(c.from, c.to, g),
    z = mix(c.z0, c.z1, Math.sin((Math.min(g, 1.2) * Math.PI) / 2)),
    a = mix(c.a0, c.a1, w),
    n = Math.hypot(1, c.line.slope),
    sx = c.line.slope / n,
    sy = 1 / n,
    cos = Math.cos(a),
    sin = Math.sin(a)
  return [
    c.line.offset + c.line.slope * y,
    y,
    z,
    sx * cos,
    sy * cos,
    sin,
    -sx * sin,
    -sy * sin,
    cos,
    c.free,
    mix(c.lead, c.elbow, clamp(g)),
    0,
  ]
}
function cutKeys(c: Cut, launch: number, span: number): Key[] {
  const e = 1e-3,
    parts = 5
  return Array.from({ length: parts + 1 }, (_, i) => {
    const u = i / parts,
      v = onCut(c, u),
      b = onCut(c, u + e)
    return { at: launch + span * u, v, d: i ? b.map((n, k) => (n - v[k]) / (e * span)) : v.map(() => 0) }
  })
}

export class Acting {
  arms: [Arm, Arm]
  strokes: Stroke[] = []
  // World positions, for the glow on the steel and for the tests.
  tip = [new Vector3(), new Vector3()] as const
  heel = [new Vector3(), new Vector3()] as const
  wrist = [new Vector3(), new Vector3()] as const
  elbow = [new Vector3(), new Vector3()] as const
  shoulder = [new Vector3(), new Vector3()] as const
  blade = [new Vector3(), new Vector3()] as const
  // How far a hand had to be pulled back because the arm is too short.
  short = [0, 0]
  // Angles for the tests, in degrees: elbow opening and bend of the wrist.
  angles = [
    { elbow: 0, wrist: 0 },
    { elbow: 0, wrist: 0 },
  ]
  // 0 for most of the run, 1 in its last part.
  get storm() {
    return this.st.storm
  }
  // rings: how far each lump on his brow has come up. swell: how big they get.
  face = { shock: 0, daze: 0, glare: 1, blink: 0, bump: 0, rings: [0, 0, 0], swell: 1 }
  now = 0
  private hands = [new Track(ARM), new Track(ARM)] as const
  private body = new Track(BODY)
  private look = new Track(FACE)
  private seen = -1
  private ready = -1
  // The arm already up for the first blow of a volley.
  private up?: Side
  private fresh = true
  private ended = false
  private busy = [-999, -999]
  private st = stance(0)
  private tmp: number[] = []
  private q: Record<'Hips' | 'Spine' | 'Chest' | 'Neck' | 'Head', Quaternion> = {
    Hips: new Quaternion(),
    Spine: new Quaternion(),
    Chest: new Quaternion(),
    Neck: new Quaternion(),
    Head: new Quaternion(),
  }
  private p = {
    Hips: new Vector3(),
    Spine: new Vector3(),
    Chest: new Vector3(),
    Neck: new Vector3(),
    Head: new Vector3(),
  }
  private headRest = new Vector3()
  constructor(readonly rig: Rig) {
    for (const n of ['Hips', 'Spine', 'Chest', 'Neck', 'Head']) this.headRest.add(rig.offset(n))
    this.arms = ['R', 'L'].map((s): Arm => {
      const rest = (n: string) => rig.offset(n + s)
      const u0 = rest('ForeArm').clone().normalize(),
        f0 = rest('Hand').clone().normalize()
      const tip = rest('Tip')
      const t0 = square(tip.clone(), f0)
      return {
        clavicle: rig.bone('Clavicle' + s),
        upper: rig.bone('UpperArm' + s),
        fore: rig.bone('ForeArm' + s),
        hand: rig.bone('Hand' + s),
        knife: rig.bone('Knife' + s),
        sleeve: rig.bones.get('Sleeve' + s),
        a: rest('ForeArm').length(),
        b: rest('Hand').length(),
        u0,
        f0,
        h0: new Vector3().crossVectors(u0, f0).normalize(),
        t0,
        grip: rest('Knife').clone(),
        long: tip.dot(t0),
        keen: tip.dot(f0),
        lag: u0.clone(),
      }
    }) as [Arm, Arm]
  }
  reset() {
    this.fresh = true
  }
  private start(now: number) {
    this.fresh = this.ended = false
    this.strokes = []
    this.busy = [-999, -999]
    this.seen = this.ready = -1
    this.up = undefined
    const st = stance(now)
    for (const s of SIDES) {
      this.hands[s].hold(now, rest(s, 0, st))
      this.arms[s].lag.copy(this.arms[s].u0)
    }
    this.body.hold(now, [0, 0, 0, 0, 0, 0, 0, 0])
    this.look.hold(now, [0, 0, 0.85, 1, 0, 0, 0])
  }

  // ------------------------------------------------ deciding what to do

  private plan(a: Attack, next: Cue | undefined) {
    const { launch } = a,
      now = Math.max(a.raise, this.now)
    const st = stance(launch)
    const at = stance(now)
    this.body.sample(now, this.tmp)
    const from = this.tmp[0]
    // Which hand takes which line. Both hands: the line that starts further left is the right hand's.
    const cuts: { side: Side; line: Line }[] = []
    // A hidden cut shows where it will land only by where the knife stands, so that is exact: straight
    // above the spot, without the line's slight lean.
    const lines = a.lines
      .filter((l) => !l.flat)
      .map((l) => (a.kind === 'ghost' ? { ...l, slope: 0 } : l))
    // In a volley one arm cuts while the other goes up. Both may fall together only if neither is
    // needed just before or after.
    const { up } = this
    this.up = undefined
    const spare =
      up === undefined &&
      launch - Math.max(...this.busy) > 29 &&
      !(next?.kind === 'volley' && next.launch - launch < 34)
    const top = (l: Line) => l.offset + l.slope * 4.2
    if (a.kind === 'net' || a.kind === 'final') {
      const middle = a.kind === 'net' ? 0.25 * from : 0
      const [o, k] = a.kind === 'net' ? [2.55, 1] : [1.9, 0.62]
      cuts.push(
        { side: 0, line: { offset: middle + o, slope: -k } },
        { side: 1, line: { offset: middle - o, slope: k } },
      )
    } else if (lines.length > 1 && (a.hand === 'B' || spare)) {
      const [l, r] = [lines[0], lines[1]].sort((m, n) => top(m) - top(n))
      cuts.push({ side: 0, line: l }, { side: 1, line: r })
    } else {
      let side: Side = up ?? (a.hand === 'L' ? 1 : 0)
      const other: Side = side ? 0 : 1
      // The arm that is still busy with the last blow hands over to the other.
      if (launch - this.busy[side] < 40 && this.busy[other] < this.busy[side]) side = other
      cuts.push({ side, line: lines[0] })
    }
    const ghost = a.kind === 'ghost',
      down = ghost ? launch - EARLY : launch,
      wide = a.kind === 'net' || a.kind === 'final'
    const low = a.stage === 5 ? 2.1 : ghost ? 1.1 : 1.5,
      wild = a.stage === 5,
      high = ghost ? 4.6 : wild ? 5.6 : 4.5
    // Step so that the cut falls in front of the working shoulder.
    let want = 0
    for (const { side, line } of cuts)
      want +=
        (line.offset + line.slope * (ghost ? 4 : 2.9) - sign(side) * (ghost ? 2 : 1.25)) / cuts.length
    if (wide) want = 0
    const room = ((launch - now) / HZ + 0.06) * (wild ? 4.5 : 11)
    const bx = clamp(clamp(want, from - room, from + room), -1.45, 1.45)
    // Where the right hand starts.
    let right = -9

    for (const { side, line } of cuts) {
      const s = sign(side)
      const other = cuts.length > 1
      // Keep the raised hand within a comfortable reach: nearer lines are met lower down.
      let y0 = high
      const out = (y: number) => s * (line.offset + line.slope * y - bx)
      while (y0 > 3.1 && (out(y0) > 3.4 || out(y0) < 0.6)) y0 -= 0.1
      // A cut that starts far beyond the other shoulder, or in the storm too far out to the side, is
      // moved over, never turned.
      const shift = ghost ? 0 : Math.max(0, -1.1 - out(y0)) - (wild ? Math.max(0, out(y0) - 2.9) : 0)
      const x0 = out(y0) + shift,
        // Backhand: the line leans in over his own body, so the forearm already points along it. The
        // blade then starts tipped towards the player, or the wrist would have to fold flat.
        across = Math.max(smooth(1.6, 0, x0), smooth(0.1, 0.55, -s * line.slope)),
        // The further in it ends, the more the palm turns up and the lower the blade can point.
        palm = smooth(1.3, 0, out(low) + shift)
      // No elbow folds tighter than this.
      const open = (x: number, y: number) => Math.sqrt(Math.max(0, 2.8 ** 2 - x * x - y * y))
      const c: Cut = {
        side,
        line: shift ? { ...line, offset: line.offset + s * shift } : line,
        from: y0,
        to: low,
        // Across the body the hand must pass in front of the face.
        z0: mix(1.3, 2.9, across),
        z1: wild ? 2.9 : 4.6,
        a0: (ghost ? 3 : mix(4, 56, across)) * DEG,
        a1: (ghost ? 82 : a.stage === 5 ? mix(58, 84, palm) : mix(68, 106, palm)) * DEG,
        lag: ghost ? 2.1 : 1.35,
        // A backhand starts with the elbow out, then the arm straightens towards the board.
        lead: 0.3 * across,
        elbow: 0,
        free: ghost ? 0.4 : wild ? 0.72 : 0.75,
      }
      if (wide) {
        c.from = a.kind === 'final' ? 6 : 4.3
        c.to = 2.3
        c.z0 = a.kind === 'final' ? 2.4 : 2.2
        c.z1 = 2.5
        c.a1 = 62 * DEG
        c.elbow = a.kind === 'final' ? 0.75 : 0
      }
      // Two arms at once: the right one goes low and in front, the left one over it with the blade up,
      // or the knives would pass through the arms as they cross. Hidden cuts fall side by side.
      const apart = ghost ? 0 : other ? 1 : a.stage === 5 ? 0.75 : 0
      c.z0 += (side ? -0.15 : 0.45) * apart
      c.z1 += (side ? -0.55 : 0.45) * apart
      c.to += (side ? 0.75 : -0.1) * apart
      if (side && apart) c.a1 = Math.min(c.a1, 62 * DEG)
      c.z0 = Math.max(
        c.z0,
        open(s * (c.line.offset + c.line.slope * c.from - bx) - 1.85, c.from - st.sy),
      )
      // The tip stops short of the wood.
      c.a1 = Math.min(c.a1, Math.acos(clamp((0.75 - c.to) / this.arms[side].long, -1, 1)))
      // A blow has to fall: a short one starts higher.
      const { long } = this.arms[side],
        steep = long / Math.hypot(1, c.line.slope)
      const fall = () => c.from - c.to + steep * (Math.cos(c.a0) - Math.cos(c.a1))
      while (fall() < 2.7 && c.a0 > 42 * DEG) c.a0 -= DEG
      while (fall() < 2.7 && c.from < 4.9) c.from += 0.1
      // The fridge and the shelves stand close: start lower there, and only then move the cut.
      const far = () => c.line.offset + c.line.slope * (c.from + steep * Math.cos(c.a0))
      while (!ghost && !wide && (far() > 6 || far() < -7.2) && c.from > 3.1 && fall() > 2.5)
        c.from -= 0.1
      const edge = far() > 6 ? 6 - far() : far() < -7.2 ? -7.2 - far() : 0
      let aside = ghost ? 0 : edge
      if (!ghost && !wide) {
        // Starting higher on a leaning line may have taken the hand too far across again, or onto the
        // other hand.
        const x = c.line.offset + c.line.slope * c.from + aside
        aside += s * Math.max(0, -1.35 - s * (x - bx))
        if (other && side)
          aside += Math.max(0, right + 1.5 - c.line.offset - c.line.slope * c.from - aside)
      }
      if (aside) c.line = { ...c.line, offset: c.line.offset + aside }
      if (!side) right = c.line.offset + c.line.slope * c.from

      const span = a.kind === 'final' ? ticks(0.14) : STROKE
      const keys: Key[] = this.lift(side, now, down, bx, onCut(c, 0), ghost)
      keys.push(...cutKeys(c, down, span))
      const end = down + span
      const st2 = stance(end + 30)
      if (wide) {
        // Arms stay crossed for a breath, then sweep open.
        const v = onCut(c, 1)
        v[1] -= 0.45
        v[0] -= s * 0.25
        if (a.kind === 'net') keys.push({ at: end + ticks(0.13), v }, { at: end + ticks(0.3), v })
        else
          keys.push(
            { at: end + ticks(0.07), v: crossed(side) },
            { at: end + ticks(0.1), v: crossed(side) },
            {
              at: end + ticks(0.24),
              v: arm(side, 0, [0.9, 1.5 + 0.25 * side, 3.9], [0.6, 0.4, 0.7], undefined, 0.9, 0.5),
            },
          )
      } else {
        const v = onCut(c, 1.06)
        v[0] -= s * 0.16
        v[1] = Math.max(v[1], c.to - 0.16)
        keys.push({ at: end + ticks(a.stage === 5 ? 0.04 : 0.07), v })
        // The knife stays down for a moment before it goes home.
        const w = rest(side, bx * 0.8, st2).map((n, k) => mix(v[k], n, 0.3))
        if (apart && side) w[1] += 0.45
        if (ghost) keys.push({ at: end + ticks(0.18), v })
        keys.push({ at: end + ticks(wild ? 0.1 : ghost ? 0.28 : 0.19), v: w })
      }
      const calm = bx * (a.stage === 0 ? 0.1 : 0.45)
      keys.push({
        at: end + ticks(a.kind === 'final' ? 0.38 : a.kind === 'net' ? 0.62 : wild ? 0.34 : 0.5),
        v: a.kind === 'final' ? spread(side) : rest(side, calm, st2),
      })
      this.hands[side].plan(now, keys)
      this.busy[side] = launch
      this.strokes.push({
        id: a.id,
        kind: a.kind,
        launch,
        fall: down,
        side,
        line: c.line,
        power: ghost ? 0.5 : 0.7,
      })
    }
    while (this.strokes.length > 8) this.strokes.shift()

    // The free hand pulls back against the blow.
    if (cuts.length === 1) {
      const side: Side = cuts[0].side ? 0 : 1
      if (this.busy[side] < launch - 40) {
        const v = rest(side, bx, st),
          w = rest(side, bx, at)
        v[1] += 0.1
        v[2] -= 0.35
        const calm = bx * (a.stage === 0 ? 0.1 : 0.45)
        this.hands[side].plan(now, [
          { at: down - 1, v: w },
          { at: down + 13, v },
          { at: down + 50, v: rest(side, bx * 0.8, st) },
          { at: down + 105, v: rest(side, calm, st) },
        ])
      }
    }

    // Hips, then ribs, then the arm.
    let turn = 0,
      fall = 0
    for (const { side, line } of cuts) {
      const x0 = sign(side) * (line.offset + line.slope * 4.2 - bx)
      turn += sign(side) * clamp((x0 - 0.2) / 1.5, -0.8, 1)
      fall += (line.offset - bx) / cuts.length
    }
    turn = clamp(turn, -1, 1)
    // Between two blows of a volley there is no time to throw the body about.
    const pressed = a.kind === 'volley' && up === undefined
    const more = pressed ? 0.6 : 1 + 0.4 * st.storm
    const lean = (clamp(fall * 0.055, -0.15, 0.15) + clamp((want - bx) * 0.1, -0.12, 0.12)) * more
    // In the storm he throws himself away from the raised arm and after the falling one.
    const away = cuts.length === 1 ? sign(cuts[0].side) * (pressed ? 0.06 : 0.22) * st.storm : 0
    const force = ghost ? 0.55 : a.stage === 0 ? 0.85 : 1
    const held = ghost ? down - 5 : pressed ? launch : Math.max(now + 6, launch - 5)
    const back = calmStep(a.stage)
    const easy = wide ? 0 : -sign(cuts[0].side) * (a.stage === 3 || a.stage === 4 ? 1 : 0.35)
    const keys: Key[] = []
    if (ghost)
      keys.push({
        at: now + 21,
        v: [bx, 0.02, -1.5 * DEG, lean * 0.7, turn * 5 * DEG, turn * 12 * DEG, 0, 0],
      })
    keys.push(
      {
        at: held,
        v: [
          bx,
          0.02,
          -3 * DEG * force,
          lean * 0.4 - turn * 0.045 - away,
          turn * 11 * DEG * force,
          turn * 21 * DEG * force,
          0,
          0,
        ],
      },
      { at: down + 4, v: [bx, 0.1, 4 * DEG, lean * 0.8, -turn * 8 * DEG * force, turn * 2 * DEG, 0, 0] },
      {
        at: down + 11,
        v: [
          bx,
          (wild ? 0.3 : 0.16) * force,
          8.5 * DEG * force,
          lean,
          -turn * 11 * DEG * force,
          -turn * 23 * DEG * force,
          0,
          0,
        ],
      },
      { at: down + 40, v: [bx * 0.8, 0.1, 3 * DEG, lean * 0.4, -turn * 4 * DEG, -turn * 7 * DEG, 0, 0] },
      // Afterwards he stands at ease: one shoulder low, turned a little after the knife.
      { at: down + 80, v: [bx * back, 0, 0, easy * 0.05, easy * 2 * DEG, easy * 6 * DEG, 0, 0] },
    )
    this.body.plan(now, keys)

    // His eyes flare as the knife falls.
    this.look.plan(now, [
      { at: held, v: [0, 0, 1, 1, -2 * DEG, lean * 0.3 - away * 1.1, 0] },
      { at: down + 12, v: [0, 0, 1, 1, 3 * DEG, lean * 0.5, 0] },
      { at: down + 70, v: [0, 0, 0.85, 1, 0, easy * 0.07, 0] },
    ])
    if (next) this.anticipate(next, bx, launch)
  }
  // From wherever the hand is up to the start of the cut, round the outside and with the blade
  // turning through the player's direction rather than through his own body.
  private lift(s: Side, now: number, launch: number, bx: number, to: number[], hold: boolean): Key[] {
    const at = this.tmp
    this.hands[s].sample(now, at)
    const arrive = hold ? now + ticks(0.17) : launch - Math.min(2, (launch - now) * 0.12)
    const facing = at[3] * to[3] + at[4] * to[4] + at[5] * to[5]
    const keys: Key[] = []
    const far = Math.hypot(at[0] - to[0], at[1] - to[1], at[2] - to[2])
    if (far > 1.1 || facing < 0.4) {
      const v = to.map((n, k) => mix(at[k], n, 0.52))
      const open = smooth(0.8, 3, far)
      v[0] += sign(s) * 0.45 * open * (sign(s) * (v[0] - bx) < 2.6 ? 1 : 0.3)
      v[2] += 0.35 * open
      // Point the blade up and forward on the way.
      v[3] = mix(at[3], to[3], 0.5) + sign(s) * 0.12
      v[4] = Math.max(mix(at[4], to[4], 0.5), 0.35)
      v[5] = Math.max(mix(at[5], to[5], 0.5), 0.45)
      const n = Math.hypot(v[3], v[4], v[5])
      for (let k = 3; k < 6; k++) v[k] /= n
      v[6] = 0
      v[7] = -v[5]
      v[8] = v[4]
      keys.push({ at: mix(now, arrive, 0.5), v })
    }
    keys.push({ at: arrive, v: to })
    return keys
  }
  // He knows what comes next. Two-handed blows are gathered early, and in a storm the free arm is
  // already on its way up.
  private anticipate(next: Cue, bx: number, launch: number) {
    const gap = next.launch - launch
    if (next.kind === 'volley' && gap < 50) {
      const s: Side = this.busy[0] > this.busy[1] ? 1 : 0
      const from = Math.max(this.busy[s] + STROKE + 9, launch - 8, this.now)
      if (next.launch - from < 14) return
      this.hands[s].plan(from, [{ at: next.launch - 3, v: high(s, bx) }])
    }
  }
  private gather(next: Cue, now: number) {
    const { launch, kind } = next
    this.body.sample(now, this.tmp)
    const bx = this.tmp[0] * 0.5
    if (kind === 'net' || kind === 'final') {
      for (const s of SIDES) {
        const v =
          kind === 'net'
            ? upright(s, bx)
            : arm(s, bx, [1.75, 5.9, 2.4], [0.3, 0.94, 0.1], [0, 0, 1], 0.8)
        const mid = arm(s, bx, [2.7, 2.7, 3.2], [0, 0.6, 0.78])
        this.hands[s].plan(now, [
          { at: mix(now, launch - 17, 0.5), v: mid },
          { at: launch - 14, v },
        ])
      }
      this.body.plan(now, [{ at: launch - 12, v: [bx, 0, -4 * DEG, 0, 0, 0, 0, 0] }])
    } else if (kind === 'volley') {
      // One knife high, the other low and wide, the whole body leaning away from the coming blow.
      const s: Side = this.busy[0] > this.busy[1] ? 1 : 0
      this.up = s
      this.hands[s].plan(now, [{ at: next.raise + 2, v: high(s, bx) }])
      this.body.plan(now, [
        {
          at: next.raise + 2,
          v: [bx, 0, 0, -sign(s) * 0.2, sign(s) * 6 * DEG, sign(s) * 14 * DEG, 0, 0],
        },
      ])
      this.look.plan(now, [{ at: next.raise + 2, v: [0, 0, 1, 1, 0, -sign(s) * 0.24, 0] }])
    } else {
      this.body.plan(now, [{ at: next.raise, v: [bx, 0.1, 1.5 * DEG, 0, 0, 0, 0, 0] }])
    }
  }
  private won(now: number) {
    const { bonk, side, shock, perch } = ENDING
    const at = (e: number) => now + ticks(e)
    for (const s of SIDES) {
      const up = stand(s)
      // Seen from the side: both arms stretched out over the board, almost straight, knives low.
      const ahead = arm(s, 0, [2.1, 1.5, 4.7], [-0.1, 0.38, 0.92], undefined, 0.9, 0.5)
      this.hands[s].plan(now, [
        { at: at(shock), v: spread(s) },
        { at: at(0.22), v: up },
        { at: at(side - 0.01), v: up },
        { at: at(side), v: ahead },
        { at: at(bonk), v: ahead },
        { at: at(bonk + 0.1), v: arm(s, 0, [2.3, 1.5, 4.2], [0, 0.42, 0.9]) },
        { at: at(bonk + 0.26), v: arm(s, 0, [2.5, 0.9, 2.8], [0.1, 0.2, 0.97]) },
        { at: at(bonk + 0.5), v: arm(s, 0, [2.4, 0.5, 2], [0.1, 0.2, 0.97]) },
        { at: at(bonk + 0.8), v: arm(s, 0, [2.4, -3.9, 1.6], [0.15, 0.3, 0.94]) },
      ])
    }
    // The pitch he had at the finish line is still underneath, so these count from standing straight.
    const lean = (deg: number) => deg * DEG - stance(now).pitch
    // step, crouch, pitch, lean, hips, ribs, back, sink
    const body = (
      e: number,
      pitch: number,
      back: number,
      sink: number,
      crouch = 0,
      tilt = 0,
      turn = 0,
    ): Key => ({
      at: at(e),
      v: [0, crouch, lean(pitch), tilt, turn * 0.6 * DEG, turn * DEG, back, sink],
    })
    this.body.plan(now, [
      { at: at(shock), v: [0, 0, 0, 0, 0, 0, 0, 0] },
      // He jerks upright.
      body(0.2, -3, 0, 0, -0.35),
      body(0.32, -1, 0.05, 0, -0.25),
      body(side - 0.01, 0, 0.15, 0, -0.2),
      // Cut to the side: he bends towards the tofu that flies at him.
      body(side, 17, 2.75, 0),
      body(bonk, 13, 2.55, 0),
      body(bonk + 0.1, 1, 2.5, 0, 0, 0, 3),
      body(bonk + 0.23, -9, 2.35, 0, 0.1, 0, 4),
      body(bonk + 0.5, -1, 1.9, 0.1, 0.1, 0.04, 2),
      // His legs give way, and the chin ends at the edge of the board.
      body(bonk + 0.66, 5, 1.3, 2.7),
      body(bonk + 0.81, 6, 0.9, 4.55),
      body(perch, 5, 0.75, 4.6),
      body(perch + 0.08, 5, 0.75, 4.78),
      body(perch + 0.3, 5, 0.75, 4.6),
    ])
    // shock, daze, glare, look, pitch, tilt, turn. While he still looks at the tofu his eyes go down
    // to it and the head stays up.
    const head = (
      e: number,
      shock: number,
      daze: number,
      look: number,
      pitch: number,
      tilt = 0,
    ): Key => ({ at: at(e), v: [shock, daze, 0, look, pitch * DEG, tilt, 0] })
    this.look.plan(now, [
      { at: at(shock), v: [0.1, 0, 0.8, 1, 0, 0, 0] },
      head(0.2, 1, 0, 1, -10),
      head(side - 0.01, 1, 0, 1, -8),
      head(side, 1, 0, 0.5, 2.5),
      head(bonk - 0.25, 1, 0, 0.25, -8.5),
      head(bonk, 1, 0, 0.1, -13),
      head(bonk + 0.1, 1, 0.25, 0, -28, 0.03),
      head(bonk + 0.22, 0.4, 0.8, 0, -34, 0.06),
      head(bonk + 0.34, 0.1, 1, 0, -22, 0.08),
      head(bonk + 0.52, 0, 1, 0, 3, 0.1),
      head(bonk + 0.81, 0, 1, 0, 2, -0.04),
      head(perch + 0.08, 0, 1, 0, 3),
      head(perch + 0.3, 0, 1, 0, 0),
    ])
  }
  private lost(now: number) {
    const { pitch } = stance(now)
    // A blow already raised still falls, as its blade still flies.
    let free = now
    for (const s of SIDES) {
      let from = now
      for (const c of this.strokes) if (c.side === s) from = Math.max(from, c.fall + STROKE + 8)
      free = Math.max(free, from)
      this.hands[s].plan(from, [
        { at: from + ticks(0.34), v: stand(s) },
        {
          at: from + ticks(0.8),
          v: arm(s, 0, [2.2, 1.15 - 0.1 * s, 3.3], [-0.42, 0.75, 0.5], [0, -0.5, 0.8], 0.9, 0, -65),
        },
      ])
    }
    this.body.plan(free, [
      // He straightens up and is done with it.
      { at: free + ticks(0.4), v: [0, -0.3, -pitch, 0, 0, 0, 0.1, 0] },
      { at: free + ticks(1), v: [0, -0.25, -pitch, 0.02, 0, 2 * DEG, 0.1, 0] },
    ])
    this.look.plan(now, [
      { at: now + ticks(0.5), v: [0, 0, 0.7, 1, 0, 0, 0] },
      { at: now + ticks(1.3), v: [0, 0, 0.25, 1, -5 * DEG, 0.05, 0] },
    ])
  }

  // ------------------------------------------------ one frame

  update(f: Frame) {
    const now = f.tick + Math.max(0, f.end) * HZ
    if (this.fresh || now < this.now - 1e-6) this.start(now)
    const { g } = f
    for (const a of g.attacks) {
      if (a.id <= this.seen) continue
      this.seen = this.ready = a.id
      this.plan(a, g.cues[g.index])
    }
    const next = g.mode === 'playing' ? g.cues[g.index] : undefined
    if (next && next.id > this.ready) {
      const early =
        next.kind === 'net' || next.kind === 'final'
          ? 48
          : next.stage === 0 || next.kind === 'ghost'
            ? 0
            : 34
      // Within a volley there is no time to gather, only before its first blow.
      const pressed = next.kind === 'volley' && next.launch - Math.max(...this.busy) < 62
      if (!pressed && next.launch - now < early) {
        this.ready = next.id
        this.gather(next, Math.max(next.launch - early, this.now))
      }
    }
    this.now = now
    if (f.end >= 0 && !this.ended) {
      this.ended = true
      if (g.mode === 'won') this.won(now - f.end * HZ)
      else this.lost(now - f.end * HZ)
    }
    this.pose(f, now)
  }

  private pose(f: Frame, now: number) {
    const { rig, q, p } = this
    const st = stance(Math.min(now, f.g.mode === 'menu' ? 0 : now), this.st)
    // The side camera and the last one see him at his full height again; the cut hides the change.
    if (f.g.mode === 'won' && f.end >= ENDING.side) st.y += STOOP
    const b = this.tmp
    this.body.sample(now, b)
    const [bx, crouch, pitch, lean, hipTurn, ribTurn, back, sink] = b
    // Breath and shifting weight, never quite the same twice.
    const time = f.time,
      alive = f.g.mode === 'won' && f.end > 0 ? 0.25 : 1
    const breath = Math.sin(time * 1.55) * alive,
      drift = (Math.sin(time * 0.47) * 0.6 + Math.sin(time * 0.83 + 1.3) * 0.4) * alive
    const root = rig.bone('Root')
    const rx = bx + drift * 0.07,
      rz = st.z - back
    root.position.set(rx, 0, rz - CHEF_Z)
    const bend = st.pitch + pitch - breath * 0.35 * DEG,
      side = -(lean + drift * 0.012),
      hips = hipTurn + drift * 1.2 * DEG,
      ribs = ribTurn - drift * 1.5 * DEG
    euler(q.Hips, bend * 0.22, hips, side * 0.25 + drift * 0.01)
    euler(q.Spine, bend * 0.62, mix(hips, ribs, 0.5), side * 0.65)
    euler(q.Chest, bend, ribs, side)
    p.Hips.copy(rig.offset('Hips'))
    p.Hips.x += rx
    p.Hips.y += st.y - crouch - sink
    p.Hips.z += rz
    this.chain('Spine', 'Hips')
    this.chain('Chest', 'Spine')
    this.chain('Neck', 'Chest')
    this.head(f, now, bend, ribs, side, time)
    this.chain('Head', 'Neck')
    rig.bone('Hips').position.copy(rig.offset('Hips'))
    rig.bone('Hips').position.y += st.y - crouch - sink
    local(rig.bone('Hips'), IDENTITY, q.Hips)
    local(rig.bone('Spine'), q.Hips, q.Spine)
    local(rig.bone('Chest'), q.Spine, q.Chest)
    local(rig.bone('Neck'), q.Chest, q.Neck)
    local(rig.bone('Head'), q.Neck, q.Head)
    const sz = rz + st.sz - st.z
    for (const s of SIDES) this.arm(s, now, sz, breath, drift, f.dt)
  }
  private chain(
    child: 'Spine' | 'Chest' | 'Neck' | 'Head',
    parent: 'Hips' | 'Spine' | 'Chest' | 'Neck',
  ) {
    this.p[child].copy(this.rig.offset(child)).applyQuaternion(this.q[parent]).add(this.p[parent])
  }

  private gaze = { yaw: 0, pitch: 0 }
  private fright = 0
  private head(f: Frame, now: number, bend: number, turn: number, side: number, time: number) {
    const { q, p } = this
    const k = this.tmp
    this.look.sample(now, k)
    const [shock, daze, glare, look, nod, tilt, yaw] = k
    // The head bows a little after the tofu, but the eyes look past it, straight at the player.
    const ex = p.Neck.x,
      ey = p.Neck.y + 1.3,
      ez = p.Neck.z + 0.6
    // Seen from the side he has eyes only for the tofu that flies at him.
    const flies = f.g.mode === 'won' && f.end >= ENDING.side
    const ty = flies ? ey - 1.5 : 0.9,
      tz = Math.max(f.front - 0.4, ez + 0.8)
    const tofuYaw = Math.atan2(f.x - ex, tz - ez),
      tofuPitch = Math.atan2(ey - ty, Math.hypot(f.x - ex, tz - ez))
    const vx = PLAYER.follow * f.x - ex,
      vz = f.front + PLAYER.back - ez
    const aimYaw = flies ? tofuYaw : Math.atan2(vx, vz),
      aimPitch = flies ? tofuPitch : Math.atan2(ey - PLAYER.y, Math.hypot(vx, vz))
    // Once the run is over he faces the player squarely.
    const turned = flies
      ? 0.62 * tofuYaw
      : 0.62 * aimYaw + 0.22 * clamp(tofuYaw, -0.5, 0.5) * (f.end < 0 ? 1 : 1 - smooth(0, 0.2, f.end))
    const sway = daze * (f.reduced ? 0.08 : 0.2)
    const hy = clamp(turned, -0.42, 0.42) * look + yaw + Math.sin(time * 1.3) * 0.2 * sway,
      hp =
        mix(bend, clamp(tofuPitch * 0.46, 0, 0.37), look * 0.9) +
        nod +
        Math.sin(time * 1.9) * 0.08 * sway,
      hr = side * 0.35 - tilt + Math.sin(time * 1.1 + 0.6) * 0.18 * sway
    euler(q.Head, hp, hy, hr)
    euler(q.Neck, mix(bend, hp, 0.45), mix(turn, hy, 0.45), mix(side, hr, 0.5))
    this.gaze.yaw = clamp(aimYaw - hy, -0.35, 0.35) * look
    // Rolled up any further the irises would go under the upper lids.
    this.gaze.pitch = clamp(aimPitch - hp, -0.14, 0.3) * look
    euler(q1, this.gaze.pitch, this.gaze.yaw, 0)
    this.rig.bone('EyeR').quaternion.copy(q1)
    this.rig.bone('EyeL').quaternion.copy(q1)
    const { face } = this
    face.shock = clamp(shock)
    face.daze = clamp(daze)
    this.fright = f.end < ENDING.side ? face.shock : 0
    // Narrowed all the way the lids would hide the irises.
    face.glare = 0.2 * clamp(glare)
    // A blink every few seconds, but never while a knife is coming down.
    const beat = (time + 0.9 * Math.sin(time * 0.31)) % 3.7
    let quiet = 1
    for (const s of this.strokes) if (now > s.launch - 30 && now < s.launch + 24) quiet = 0
    face.blink =
      f.end >= 0 && f.g.mode === 'won' ? 0 : quiet * Math.max(0, 1 - Math.abs(beat - 0.09) / 0.09)
    // Rings of bump, one on top of the other. A tofu that arrives in pieces raises fewer and smaller ones.
    const e = f.end - ENDING.bonk - 0.1,
      count = f.g.percent >= 90 ? 3 : f.g.percent >= 50 ? 2 : 1
    face.swell = [0.58, 0.84, 1][count - 1]
    face.bump = 0
    for (let i = 0; i < 3; i++) {
      face.rings[i] = f.g.mode === 'won' && i < count ? pop((e - i * 0.17) / 0.3) : 0
      face.bump += face.rings[i] * [0.42, 0.3, 0.28][i]
    }
  }

  private arm(s: Side, now: number, sz: number, breath: number, drift: number, dt: number) {
    const { rig, q, p } = this,
      A = this.arms[s],
      o = sign(s),
      k = this.tmp,
      name = s ? 'L' : 'R'
    this.hands[s].sample(now, k)
    // Idle sway fades out around a stroke so the cut stays true.
    let calm = 1
    for (const c of this.strokes)
      if (c.side === s) calm = Math.min(calm, clamp(Math.max(c.fall - 20 - now, now - c.fall - 30) / 20))
    const grip = G.set(k[0] + drift * 0.07 * calm, k[1] + breath * 0.035 * calm, k[2] + sz)
    const D = BLADE.set(k[3], k[4], k[5]).normalize(),
      hint = EDGE.set(k[6], k[7], k[8]),
      free = clamp(k[9]),
      lead = clamp(k[10]),
      twist = k[11]
    // Shoulder girdle: lifts with a raised hand and in a fright, comes forward with a reaching one.
    const C = v4
      .copy(rig.offset('Clavicle' + name))
      .applyQuaternion(q.Chest)
      .add(p.Chest)
    const S = this.shoulder[s]
      .copy(rig.offset('UpperArm' + name))
      .applyQuaternion(q.Chest)
      .add(C)
    const dx = (grip.x - S.x) * o,
      dy = grip.y - S.y,
      dz = grip.z - S.z
    const shrug = (26 * smooth(-1.6, 2.6, dy) - 3 + 13 * this.fright) * DEG,
      reach = clamp(dz * 0.07 - dx * 0.05 - 0.12, -0.22, 0.34)
    q2.setFromAxisAngle(Z, o * shrug)
    qClav
      .setFromAxisAngle(Y, -o * reach)
      .multiply(q2)
      .premultiply(q.Chest)
    S.copy(rig.offset('UpperArm' + name))
      .applyQuaternion(qClav)
      .add(C)
    // Elbows hang by his sides, close to the ribs even when a low hand works near the middle, and drop
    // under a raised one.
    const up = smooth(-2.2, 1.4, dy),
      over = smooth(0.4, -2.6, dx),
      inner = smooth(0.1, -1.5, dx) * (1 - up)
    const pole = POLE.set(
      o * mix(mix(0.3, mix(0.55, 0.4, over), Math.max(up, over)), 0.3, inner),
      mix(mix(mix(-0.72, -0.85, up), -0.8, over), -0.8, inner),
      mix(mix(mix(-0.35, -0.15, up), -0.2, over), -0.3, inner),
    )
    // Above the shoulder the upper arm goes out level and the forearm stands on it.
    pole.lerp(v3.set(o * 0.95, 0.15, -0.25), Math.max(lead, 0.75 * smooth(0.7, 2, dy)))
    const E = square(v3.copy(hint), D)
    const W = this.wrist[s],
      L = this.elbow[s],
      plane = PLANE.copy(E)
    const F = FORE,
      U = UPPER,
      H = HINGE
    this.short[s] = 0
    // Where blade and forearm point the same way the knife lies aslant in the fist, as anyone holds
    // one, or the wrist would have to fold flat.
    let slant = 0
    // The hand's turn depends on the forearm and the forearm on the hand, so settle them together.
    for (let i = 0; i < 4; i++) {
      v4.copy(D).multiplyScalar(Math.cos(slant)).addScaledVector(E, -Math.sin(slant))
      v2.copy(E).multiplyScalar(Math.cos(slant)).addScaledVector(D, Math.sin(slant))
      carry(qHand, A.t0, A.f0, v4, v2)
      W.copy(A.grip).applyQuaternion(qHand).negate().add(grip)
      F.subVectors(W, S)
      let d = F.length()
      const most = (A.a + A.b) * 0.992
      if (d > most) {
        this.short[s] = d - most
        W.addScaledVector(F, most / d - 1)
        d = most
      }
      const dir = F.normalize()
      const near = Math.max(d, Math.abs(A.a - A.b) + 0.3)
      const along = (A.a * A.a - A.b * A.b + near * near) / (2 * near)
      const off = Math.sqrt(Math.max(0, A.a * A.a - along * along))
      H.crossVectors(pole, dir).normalize()
      const side = v2.crossVectors(dir, H)
      L.copy(S).addScaledVector(dir, along).addScaledVector(side, off)
      U.subVectors(L, S).normalize()
      F.subVectors(W, L).normalize()
      if (i < 3) {
        // The edge points where the forearm points. The hint only decides when the two line up.
        v2.copy(F).addScaledVector(D, -F.dot(D))
        square(E.copy(hint), D)
          .multiplyScalar(0.2 + (1 - free) * 0.7)
          .addScaledVector(v2, 1.3 * free)
        square(E, D)
        slant = clamp(0.6 * Math.asin(clamp(F.dot(D), -1, 1)), -SLANT, SLANT)
      }
    }
    // The point sits a little beside the middle of the blade. However the hand is turned, it has to
    // stay on the line of the cut.
    const stray = (A.keen * E.dot(v2.crossVectors(D, plane))) / A.long
    const angle = this.angles[s]
    angle.elbow = 180 - Math.acos(clamp(U.dot(F), -1, 1)) / DEG
    angle.wrist = Math.acos(clamp(F.dot(v2.copy(A.f0).applyQuaternion(qHand)), -1, 1)) / DEG
    carry(qUp, A.u0, A.h0, U, H)
    carry(qFore, A.f0, A.h0, F, H)
    // Half of the hand's roll happens along the forearm.
    v2.copy(A.t0).applyQuaternion(qFore)
    v1.copy(A.t0).applyQuaternion(qHand)
    square(v2, F)
    const firm = Math.sqrt(Math.max(0, 1 - v1.dot(F) ** 2))
    square(v1, F)
    const roll = Math.atan2(v3.crossVectors(v2, v1).dot(F), clamp(v2.dot(v1), -1, 1))
    qFore.premultiply(q1.setFromAxisAngle(F, roll * 0.5 * smooth(0.05, 0.5, firm)))
    local(A.clavicle, q.Chest, qClav)
    local(A.upper, qClav, qUp)
    local(A.fore, qUp, qFore)
    local(A.hand, qFore, qHand)
    if (A.sleeve) {
      // Loose cloth trails behind the arm and hangs a little.
      A.lag.lerp(U, 1 - Math.exp(-dt * 16)).normalize()
      v2.copy(A.lag).lerp(U, 0.35)
      v2.y -= 0.05
      q1.setFromUnitVectors(U, v2.normalize())
      q1.slerp(IDENTITY, clamp(1 - 0.38 / Math.max(0.38, q1.angleTo(IDENTITY))))
      q1.multiply(qUp)
      local(A.sleeve, qUp, q1)
    }
    this.blade[s].copy(D)
    v2.copy(A.grip).applyQuaternion(qHand).add(W)
    qKnife.setFromAxisAngle(v1.crossVectors(A.t0, A.f0), slant).premultiply(qHand)
    qKnife.multiply(q1.setFromAxisAngle(A.t0, twist)).premultiply(q1.setFromAxisAngle(plane, stray))
    local(A.knife, qHand, qKnife)
    this.tip[s]
      .copy(rig.offset('Tip' + name))
      .applyQuaternion(qKnife)
      .add(v2)
    this.heel[s]
      .copy(rig.offset('Heel' + name))
      .applyQuaternion(qKnife)
      .add(v2)
  }
  // A point of the head, given in the chef's rest pose, in the world.
  onHead(rest: Vector3, out: Vector3) {
    return out.copy(rest).sub(HEAD_AT.copy(this.headRest)).applyQuaternion(this.q.Head).add(this.p.Head)
  }

  // Where a point of the blade was at another moment, straight from the track: smooth streaks even at
  // a low frame rate. `along` is 1 at the tip.
  trail(s: Side, tick: number, along: number, out: Vector3) {
    const k = this.tmp
    this.hands[s].sample(tick, k)
    const n = Math.hypot(k[3], k[4], k[5]) || 1,
      l = (this.arms[s].long * along) / n,
      sz = this.st.sz - this.st.z + this.rig.bone('Root').position.z + CHEF_Z
    return out.set(k[0] + k[3] * l, k[1] + k[4] * l, k[2] + sz + k[5] * l)
  }
  // Light on the steel: 0 at rest, 1 at the height of a normal stroke.
  shine(s: Side) {
    let out = 0
    for (const c of this.strokes) {
      if (c.side !== s) continue
      const t = (this.now - c.fall) / HZ
      const slow = c.kind === 'ghost' ? 1.9 : c.kind === 'final' ? 1.5 : 1
      const on = smooth(-0.01, 0.02, t) * (1 - smooth(0.06 * slow, 0.17 * slow, t))
      // The steel catches the light as it stops at the top: the only warning before a hidden blade.
      const glint =
        smooth(-0.3, -0.16, t) * (1 - smooth(-0.1, 0.02, t)) * (c.kind === 'ghost' ? 0.16 : 0)
      out = Math.max(out, c.power * on, glint)
    }
    return out
  }
}

const calmStep = (stage: number) => (stage === 0 ? 0.1 : 0.45)
const pop = (u: number) => (u <= 0 ? 0 : u >= 3 ? 1 : 1 - Math.exp(-5 * u) * Math.cos(9 * u))
const SLANT = 28 * DEG
const IDENTITY = new Quaternion()
const qClav = new Quaternion(),
  qUp = new Quaternion(),
  qFore = new Quaternion(),
  qHand = new Quaternion(),
  qKnife = new Quaternion()
const G = new Vector3(),
  HEAD_AT = new Vector3(),
  BLADE = new Vector3(),
  EDGE = new Vector3(),
  POLE = new Vector3(),
  FORE = new Vector3(),
  UPPER = new Vector3(),
  HINGE = new Vector3(),
  PLANE = new Vector3()
// Pitch leans forward, then turn about the upright, then tilt: all in the room's axes.
const qx = new Quaternion(),
  qz = new Quaternion()
function euler(out: Quaternion, pitch: number, turn: number, tilt: number) {
  qx.setFromAxisAngle(X, pitch)
  qz.setFromAxisAngle(Z, tilt)
  return out.setFromAxisAngle(Y, turn).multiply(qx).premultiply(qz)
}
const inverse = new Quaternion()
function local(bone: Object3D, parent: Quaternion, world: Quaternion) {
  bone.quaternion.copy(inverse.copy(parent).invert().multiply(world))
}
