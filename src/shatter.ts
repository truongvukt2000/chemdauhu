import * as T from 'three'
import { HZ, type Attack } from './attacks'
import { ENDING, smooth } from './director'
import type { Frame } from './frame'
import { FLOOR } from './layout'

// In the last ten seconds the chef cuts the kitchen itself. A few fixed planes divide the room into
// chunks; splitChunks() cuts the model along them once at load time, and the vertex shader then moves
// every chunk as a rigid piece.
//
// How the kitchen uses it: the planes are in world space, so a mesh that carries a transform hands it
// over and is then left at the origin.
//   mesh.geometry = splitChunks(mesh.geometry, mesh.matrixWorld); mesh.matrix…identity()
//   shatter.inject(mesh.material); scene.add(shatter.glow)

// x·a + y·b + z·c = w. Like the blades, most of them contain the z axis.
type Cut = [a: number, b: number, c: number, w: number]
const CUTS = {
  // On either side of the chef.
  left: [1, -0.14, 0, -2.55],
  right: [1, -0.23, 0, 2.6],
  // Left: one long stroke through shelves, tiles and hood; the worktop; the lower shelves.
  slant: [-0.41, 1, -0.038, 4.7],
  stove: [-0.35, 1, 0, 0.9],
  low: [-0.095, 1, -0.186, 1.41],
  foot: [-0.06, 1, 0.02, -0.85],
  // Just behind the tiled cheek of the niche, which goes with the shelves.
  shelf: [1, 0, 0, -7.41],
  // Right: under the hood, and a triangle of back wall.
  hood: [-0.345, 1, 0, 4.45],
  wedge: [1, 0.5, 0, 5.6],
  // The fridge, seen from the front: its steel, a strip along the top, big doors, a band, and the rest.
  fridge: [1, 0, 0.035, 5.84],
  strip: [0, 1, 0.03, 6.85],
  tip: [0, 0.5, 1, 1.5],
  doors: [0, 1, 0, 3.4],
  band: [0, 1, -0.178, 2.53],
  // The lip of the hood behind the chef's hat.
  lip: [0.28, 1, 0, 8.3],
  // Just in front of the hood, to leave the ceiling where it is.
  ceiling: [0, 1, 0, 7.5],
  front: [0.02, 0.01, 1, -7.05],
  // What the player has passed by then, and its upper shelf.
  near: [-0.11, 0, 1, 7.82],
  upper: [-0.06, 1, 0.3, 7.6],
  // Tiled walls behind everything.
  corner: [0, 0, 1, -10.5],
  rear: [1, 0, 0, 11],
} satisfies Record<string, Cut>
type Name = keyof typeof CUTS
const NAMES = Object.keys(CUTS) as Name[],
  PLANES: Cut[] = Object.values(CUTS) as Cut[]
// The counter and the board never break, nor does anything inside this box.
const STILL = { x: 4.2, y: 0.55, z: -0.5 }

// Where each chunk has gone by the end of the run: how far, turned by how many degrees about x, y
// and z. The room opens like a flower: left falls to the left, right to the right.
type Chunk = {
  move: number[]
  turn: number[]
  // How readily it goes on falling through the ending.
  sink: number
  // The point it turns about; the middle of what it holds if left out.
  at?: number[]
  // Powers of the progress. Below one: early on; above one: late. Sideways, downwards, turning.
  slide: number
  fall: number
  spin: number
  // Hops up first, or drops a little at once so that its crack reads as a clean line.
  lift: number
}
const chunk = (move: number[], turn: number[], more: Partial<Chunk> = {}): Chunk => ({
  move,
  turn,
  sink: 1,
  slide: 0.7,
  fall: 2.1,
  spin: 1,
  lift: 0,
  ...more,
})
const ROOM = {
  still: chunk([0, 0, 0], [0, 0, 0], { sink: 0 }),
  // Behind the chef, hood to stove, and the lip above it.
  middle: chunk([0.9, -2.8, -0.8], [-4, -5, -8]),
  lip: chunk([-0.4, 0.5, 0.4], [6, 4, -8], { sink: 0.15 }),
  // Tiles and hood on the left swing up to the right as one slab, the shelves beside them likewise.
  slab: chunk([-0.6, -5.2, 0.6], [-3, 9, 39], {
    at: [-7.4, 7.62, -7.5],
    slide: 0.25,
    fall: 1.85,
    sink: 0.3,
  }),
  shelfTop: chunk([-4.8, -3.7, 0], [-2, 3, 30], {
    at: [-7.5, 6.5, -9],
    slide: 0.95,
    fall: 1.5,
    spin: 0.8,
    lift: 0.3,
    sink: 0.3,
  }),
  stove: chunk([-2.1, -2.8, 0.3], [4, 6, 35], { at: [-4.5, 1.5, -9.6], slide: 1.1 }),
  cabinets: chunk([-2.2, -5, 0], [0, -4, 25]),
  // These drop with the very first blow, which opens the long black rift above them.
  shelfLow: chunk([-7.6, -3.2, 0], [1, 2, 20], {
    at: [-7.5, 0.2, -9],
    slide: 2.3,
    fall: 0.8,
    spin: 1.1,
    sink: 0.6,
  }),
  shelfFloor: chunk([0.5, -0.9, 0], [1, 0, 4], { at: [-7.5, -3, -9], slide: 0.2, fall: 0.3, sink: 0.8 }),
  nearTop: chunk([-2.4, 0.8, 0], [-5, 0, 6], { sink: 0.03 }),
  nearMiddle: chunk([-2.9, -3.8, 0.4], [-7, 2, 9], { sink: 0.3 }),
  nearLow: chunk([-0.6, -0.6, 0], [-1, 0, 2], { sink: 0.015 }),
  // To the right of the chef.
  hood: chunk([1.8, -5.2, 0.3], [-14, -6, -13.5], {
    at: [5.85, 7.45, -7.7],
    slide: 0.55,
    spin: 0.3,
    sink: 0.8,
  }),
  wedge: chunk([1.7, -3, -0.5], [0, -8, -30]),
  wall: chunk([2.95, -5.5, 0], [2, -5, -13.5], { at: [4.95, 1.5, -9.6], slide: 0.6, spin: 0.6 }),
  cupboards: chunk([2.4, -6, -0.3], [2, 4, -17]),
  // The fridge.
  strip: chunk([4.6, -7.2, 0], [-16, 0, -12], {
    at: [6.2, 7, -9],
    slide: 0.5,
    fall: 2.2,
    lift: 0.9,
    sink: 2,
  }),
  tip: chunk([1.9, -3.2, 0], [-10, 0, -16], { at: [6.2, 7, -2], slide: 0.5, sink: 0.3 }),
  doors: chunk([3.3, -6, 0], [-6.5, 2, -14.5], {
    at: [6.2, 3.4, -9],
    slide: 0.45,
    fall: 2.3,
    spin: 0.75,
    sink: 1.4,
  }),
  band: chunk([7.8, -17, 0], [-12, 0, -10], { at: [6.2, 3.4, -9], slide: 0.6, fall: 3.2, lift: -0.13 }),
  freezer: chunk([4.2, -6.4, 0], [-4, 0, -19], {
    at: [6.2, 0.93, -9],
    slide: 0.6,
    fall: 1.7,
    spin: 0.8,
    lift: -0.2,
  }),
  rear: chunk([0.15, -0.3, 0], [0.3, 0, -1], { sink: 0.1 }),
  rightTop: chunk([2.6, 0.8, 0], [5, 0, -5], { sink: 0.06 }),
  rightMiddle: chunk([3.1, -2.2, 0.4], [4, -2, -9], { sink: 0.35 }),
  rightLow: chunk([1.9, -3, 0], [2, 0, -6], { sink: 0.7 }),
  ceiling: chunk([0, 1.6, 0], [1.5, 0, -3], { sink: -0.05 }),
}
type Part = keyof typeof ROOM
export const PART_NAMES = Object.keys(ROOM) as Part[]
const PARTS = PART_NAMES,
  POSES: Chunk[] = Object.values(ROOM)
export const CHUNKS = PARTS.length

// Which chunk the cell with these sides belongs to. Not every plane cuts all the way through.
const owner = (mask: number): Part => {
  const on = (name: Name) => (mask >> NAMES.indexOf(name)) & 1
  if (on('right')) {
    if (on('rear')) return 'rear'
    if (on('fridge')) {
      if (!on('corner')) return 'rear'
      if (on('near')) return on('hood') ? 'rightTop' : on('low') ? 'rightMiddle' : 'rightLow'
      if (!on('band')) return 'freezer'
      if (on('strip')) return on('tip') ? 'tip' : 'strip'
      return on('doors') ? 'doors' : 'band'
    }
    if (on('front')) return on('ceiling') ? 'ceiling' : 'still'
    if (on('hood')) return 'hood'
    if (on('stove')) return on('wedge') ? 'wall' : 'wedge'
    return on('low') ? 'wall' : 'cupboards'
  }
  if (on('left'))
    return on('front') ? (on('ceiling') ? 'ceiling' : 'still') : on('lip') ? 'lip' : 'middle'
  if (on('shelf')) {
    if (on('front')) return on('ceiling') ? 'ceiling' : 'still'
    return on('slant') ? 'slab' : on('stove') ? 'stove' : 'cabinets'
  }
  if (on('near')) return on('upper') ? 'nearTop' : on('low') ? 'nearMiddle' : 'nearLow'
  return on('slant') ? 'shelfTop' : on('foot') ? 'shelfLow' : 'shelfFloor'
}
const known = new Map<number, number>()
const ownerOf = (mask: number) => {
  let id = known.get(mask)
  if (id === undefined) known.set(mask, (id = PARTS.indexOf(owner(mask))))
  return id
}

const distance = (p: (typeof PLANES)[number], x: number, y: number, z: number) =>
  p[0] * x + p[1] * y + p[2] * z - p[3]
const maskAt = (x: number, y: number, z: number) => {
  let m = 0
  for (let i = 0; i < PLANES.length; i++) if (distance(PLANES[i], x, y, z) > 0) m |= 1 << i
  return m
}
// The middle of what a chunk holds: walk over the walls and average.
const PIVOTS = (() => {
  const sum = PARTS.map(() => [0, 0, 0, 0])
  const sheet = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
    const n = (a: number, b: number) => Math.max(1, Math.round((b - a) / 0.6)),
      nx = n(x0, x1),
      ny = n(y0, y1),
      nz = n(z0, z1)
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++)
        for (let k = 0; k < nz; k++) {
          const x = x0 + ((i + 0.5) * (x1 - x0)) / nx,
            y = y0 + ((j + 0.5) * (y1 - y0)) / ny,
            z = z0 + ((k + 0.5) * (z1 - z0)) / nz,
            s = sum[ownerOf(maskAt(x, y, z))]
          s[0] += x
          s[1] += y
          s[2] += z
          s[3]++
        }
  }
  // Only the upper part, down to where the counter hides the rest.
  const low = -5
  sheet(-9.5, -7.5, low, 8.6, -12, 14)
  sheet(6.2, 8.5, low, 8.6, -9, 14)
  sheet(-9, 8, low, 8.6, -12.5, -11.5)
  sheet(-7.5, 6.2, low, 0.2, -11.5, -7.5)
  sheet(-7.5, 6.2, 7.4, 8.6, -11.5, -7.5)
  return sum.map(([x, y, z, n], i) => POSES[i].at ?? (n ? [x / n, y / n, z / n] : [0, 0, 0]))
})()

// applyMatrix4() alone would clamp compressed positions, so those become floats first.
function moved(geometry: T.BufferGeometry, matrix: T.Matrix4) {
  const out = new T.BufferGeometry().copy(geometry)
  for (const name of ['position', 'normal', 'tangent']) {
    const a = geometry.attributes[name]
    if (!a) continue
    const size = a.itemSize,
      plain = new Float32Array(a.count * size)
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < size; k++) plain[i * size + k] = a.getComponent(i, k)
    out.setAttribute(name, new T.BufferAttribute(plain, size))
  }
  return out.applyMatrix4(matrix)
}

// Cut every triangle along the planes and write which chunk each one belongs to. Uncut vertices keep
// their exact values; the result is indexed. With `matrix` the geometry is moved by it first.
export function splitChunks(geometry: T.BufferGeometry, matrix?: T.Matrix4): T.BufferGeometry {
  if (matrix) geometry = moved(geometry, matrix)
  const names = Object.keys(geometry.attributes),
    source = names.map((n) => geometry.attributes[n] as T.BufferAttribute),
    position = geometry.attributes.position,
    vertices = position.count,
    { index } = geometry,
    corners = index ? index.count : vertices
  const mask = new Uint32Array(vertices),
    xyz = new Float32Array(vertices * 3),
    still = new Uint8Array(vertices)
  for (let i = 0; i < vertices; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    xyz[i * 3] = x
    xyz[i * 3 + 1] = y
    xyz[i * 3 + 2] = z
    mask[i] = maskAt(x, y, z)
    still[i] = Math.abs(x) < STILL.x && y < STILL.y && z > STILL.z ? 1 : 0
  }
  // Every output vertex is a blend of three source vertices. Kept in flat arrays until the end.
  let room = corners + 1024,
    made = 0,
    from = new Uint32Array(room * 3),
    part = new Float32Array(room * 3),
    chunk = new Uint8Array(room),
    out = new Uint32Array(corners * 2 + 1024),
    outs = 0
  const first = new Int32Array(vertices).fill(-1),
    again = new Map<number, number>()
  const emit = (a: number, b: number, c: number, wa: number, wb: number, wc: number, id: number) => {
    if (made === room) {
      room *= 2
      const f = new Uint32Array(room * 3),
        p = new Float32Array(room * 3),
        k = new Uint8Array(room)
      f.set(from)
      p.set(part)
      k.set(chunk)
      from = f
      part = p
      chunk = k
    }
    const j = made * 3
    from[j] = a
    from[j + 1] = b
    from[j + 2] = c
    part[j] = wa
    part[j + 1] = wb
    part[j + 2] = wc
    chunk[made] = id
    return made++
  }
  const keep = (i: number, id: number) => {
    const known = first[i]
    if (known < 0) return (first[i] = emit(i, i, i, 1, 0, 0, id))
    if (chunk[known] === id) return known
    const key = i * 256 + id,
      other = again.get(key)
    if (other !== undefined) return other
    const made = emit(i, i, i, 1, 0, 0, id)
    again.set(key, made)
    return made
  }
  const push = (a: number, b: number, c: number) => {
    if (outs + 3 > out.length) {
      const bigger = new Uint32Array(out.length * 2)
      bigger.set(out)
      out = bigger
    }
    out[outs++] = a
    out[outs++] = b
    out[outs++] = c
  }
  const groups: [number, number, number][] = []
  const ranges = geometry.groups.length
    ? geometry.groups.map((g) => [g.start, Math.min(corners, g.start + g.count), g.materialIndex ?? 0])
    : [[0, corners, 0]]
  // A cut triangle becomes convex polygons of barycentric corners, split by one plane after another.
  type Poly = number[]
  for (const [start, end, material] of ranges) {
    const began = outs
    for (let t = start; t < end; t += 3) {
      const a = index ? index.getX(t) : t,
        b = index ? index.getX(t + 1) : t + 1,
        c = index ? index.getX(t + 2) : t + 2
      if (still[a] & still[b] & still[c]) {
        push(keep(a, 0), keep(b, 0), keep(c, 0))
        continue
      }
      if (mask[a] === mask[b] && mask[b] === mask[c]) {
        const id = ownerOf(mask[a])
        push(keep(a, id), keep(b, id), keep(c, id))
        continue
      }
      let polys: Poly[] = [[1, 0, 0, 0, 1, 0, 0, 0, 1]],
        masks = [0]
      for (let i = 0; i < PLANES.length; i++) {
        const plane = PLANES[i],
          at = (v: number) => distance(plane, xyz[v * 3], xyz[v * 3 + 1], xyz[v * 3 + 2])
        const da = at(a),
          db = at(b),
          dc = at(c)
        const next: Poly[] = [],
          nextMasks: number[] = []
        polys.forEach((p, k) => {
          const low: Poly = [],
            high: Poly = []
          const n = p.length / 3
          for (let j = 0; j < n; j++) {
            const u = j * 3,
              w = ((j + 1) % n) * 3
            let du = p[u] * da + p[u + 1] * db + p[u + 2] * dc,
              dw = p[w] * da + p[w + 1] * db + p[w + 2] * dc
            if (Math.abs(du) < 1e-6) du = 0
            if (Math.abs(dw) < 1e-6) dw = 0
            if (du <= 0) low.push(p[u], p[u + 1], p[u + 2])
            if (du >= 0) high.push(p[u], p[u + 1], p[u + 2])
            if (du * dw < 0) {
              // From below to above, so that neighbours sharing this edge find the same point.
              const [l, h, f] = du < 0 ? [u, w, du / (du - dw)] : [w, u, dw / (dw - du)]
              for (const side of [low, high])
                for (let e = 0; e < 3; e++) side.push(p[l + e] + (p[h + e] - p[l + e]) * f)
            }
          }
          const wide = (q: Poly) => {
            for (let j = 0; j < q.length; j += 3) {
              const d = q[j] * da + q[j + 1] * db + q[j + 2] * dc
              if (Math.abs(d) >= 1e-6) return true
            }
            return false
          }
          const isHigh = high.length >= 9 && wide(high),
            isLow = low.length >= 9 && (wide(low) || !isHigh)
          if (isLow) {
            next.push(low)
            nextMasks.push(masks[k])
          }
          if (isHigh) {
            next.push(high)
            nextMasks.push(masks[k] | (1 << i))
          }
        })
        polys = next
        masks = nextMasks
      }
      // All of it belongs together after all.
      const ids = masks.map(ownerOf)
      if (ids.every((id) => id === ids[0])) {
        push(keep(a, ids[0]), keep(b, ids[0]), keep(c, ids[0]))
        continue
      }
      polys.forEach((p, k) => {
        const id = ids[k],
          at: number[] = []
        for (let j = 0; j < p.length; j += 3) {
          const whole = p[j] === 1 ? a : p[j + 1] === 1 ? b : p[j + 2] === 1 ? c : -1
          at.push(whole >= 0 ? keep(whole, id) : emit(a, b, c, p[j], p[j + 1], p[j + 2], id))
        }
        for (let j = 1; j < at.length - 1; j++) push(at[0], at[j], at[j + 1])
      })
    }
    groups.push([began, outs - began, material])
  }

  const result = new T.BufferGeometry()
  names.forEach((name, k) => {
    const s = source[k],
      size = s.itemSize,
      packed = (s as unknown as T.InterleavedBufferAttribute).data as T.InterleavedBuffer | undefined,
      stride = packed?.stride ?? size,
      offset = packed ? (s as unknown as T.InterleavedBufferAttribute).offset : 0,
      old = s.array,
      // Compressed positions would round the new corners apart.
      exact = name === 'position' && !(old instanceof Float32Array)
    const Kind = (exact ? Float32Array : old.constructor) as Float32ArrayConstructor
    const array = new Kind(made * size),
      target = new T.BufferAttribute(array, size, s.normalized && !exact)
    for (let i = 0; i < made; i++) {
      const j = i * 3,
        a = from[j],
        b = from[j + 1],
        c = from[j + 2]
      if (b === a && !exact)
        for (let e = 0; e < size; e++) array[i * size + e] = old[a * stride + offset + e]
      else if (b === a) for (let e = 0; e < size; e++) array[i * size + e] = s.getComponent(a, e)
      else
        for (let e = 0; e < size; e++)
          target.setComponent(
            i,
            e,
            s.getComponent(a, e) * part[j] +
              s.getComponent(b, e) * part[j + 1] +
              s.getComponent(c, e) * part[j + 2],
          )
    }
    result.setAttribute(name, target)
  })
  result.setAttribute('chunk', new T.BufferAttribute(Float32Array.from(chunk.subarray(0, made)), 1))
  result.setIndex(
    new T.BufferAttribute(
      made > 65535 ? out.slice(0, outs) : Uint16Array.from(out.subarray(0, outs)),
      1,
    ),
  )
  if (geometry.groups.length) for (const g of groups) result.addGroup(...g)
  result.name = geometry.name
  result.userData = geometry.userData
  // Chunks travel, so culling must allow for where they may end up.
  result.computeBoundingSphere()
  result.boundingSphere!.radius += 16
  return result
}

const quarter = new T.Quaternion(),
  angles = new T.Euler(),
  real = new T.Quaternion(),
  spot = new T.Vector3(),
  here = new T.Vector3(),
  there = new T.Vector3()
// Where pieces of the back wall hang in the picture from the side: turned about x, y, z, then moved.
const BEHIND: [Part, number[], number[]][] = [
  ['slab', [0.517, 0.28, 0.232], [-0.42, -4.16, -5.1]],
  ['stove', [-2.827, -2.874, -2.96], [-6.0, -4.5, 2.8]],
  ['middle', [-0.076, 0.65, -0.057], [-4.75, -4.65, -5.1]],
]
// Shelves that would stand level and whole behind him sink into the dark for that picture: how far.
const SHADED: [Part, number][] = [
  ['shelfTop', 1],
  ['shelfLow', 1],
  ['shelfFloor', 1],
  ['nearMiddle', 0.2],
  ['nearLow', 1],
]
const START = 50.05,
  // With the last blow the pieces lose their hold and begin to fall.
  LAST = 59.45
// How far each blow opens the room, by the time it lands.
const blow = (at: number) => (at < 54 ? 0.021 : at < 57 ? 0.022 : at < 59 ? 0.05 : 0.14)
const ease = (t: number) => (t > 0 ? 1 - Math.exp(-t * 7) : 0)
const DEG = Math.PI / 180

const declare = `attribute float chunk;
uniform vec4 wreckTurn[${CHUNKS}];
uniform vec4 wreckMove[${CHUNKS}];
flat varying float wreckShade;
vec3 wreckSpin(vec3 p){vec4 q=wreckTurn[int(chunk+.5)];return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);}
`

export class Shatter {
  private turn = new Float32Array(CHUNKS * 4)
  private move = new Float32Array(CHUNKS * 4)
  uniforms = { wreckTurn: { value: this.turn }, wreckMove: { value: this.move } }
  // Red heat behind the back wall, only ever seen through the gaps next to the chef.
  glow = new T.Mesh(
    new T.PlaneGeometry(15, 15),
    new T.ShaderMaterial({
      uniforms: { time: { value: 0 }, power: { value: 0 } },
      vertexShader:
        'varying vec2 at;void main(){at=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform float time,power;varying vec2 at;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
void main(){
 vec2 p=at*vec2(.9,.34)+vec2(0.,-time*.8);
 float n=noise(p+noise(p*1.7+time*.3)*1.4)*.65+noise(p*2.9)*.35;
 float d=length(at*vec2(1.,.8));
 float a=smoothstep(6.6,1.2,d)*(.35+.9*smoothstep(.25,.8,n))*power;
 gl_FragColor=vec4(vec3(.16,.012,.005)*a,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`,
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  )
  // Only for the picture from the side: a ceiling lamp that hangs behind the chef, and a few splinters.
  lamp = new T.Group()
  private blows: { at: number; power: number; weight: number[] }[] = []
  constructor() {
    this.glow.position.set(0.3, 2.9, -14.5)
    const tube = new T.Mesh(
      new T.BoxGeometry(0.1, 0.08, 4.9),
      new T.MeshBasicMaterial({ color: new T.Color(5, 4.5, 3.9) }),
    )
    tube.position.set(-3, 8.84, 1.55)
    tube.rotation.x = 0.118
    const sliver = new T.BufferGeometry()
    sliver.setAttribute(
      'position',
      // y and z of their corners; all hang in one plane.
      new T.Float32BufferAttribute(
        [
          [8.2, -3.5],
          [9.8, -5.4],
          [9.5, -5.75],
          [9, -7.4],
          [9.45, -10.6],
          [8.45, -10.6],
          [3.9, -7.7],
          [3.4, -10.3],
          [2.9, -10.3],
        ].flatMap(([y, z]) => [-3, y, z]),
        3,
      ),
    )
    const lit = [0.5, 0.5, 0.5, 0.95, 0.6, 0.6, 0.8, 0.5, 0.5]
    sliver.setAttribute(
      'color',
      new T.Float32BufferAttribute(
        lit.flatMap((v) => [v, v * 0.86, v * 0.7]),
        3,
      ),
    )
    this.lamp.add(
      tube,
      new T.Mesh(sliver, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })),
    )
    this.lamp.visible = false
    this.reset()
  }
  // Patch a material so its mesh breaks apart with the room. The geometry needs splitChunks().
  inject(material: T.Material) {
    const before = material.onBeforeCompile,
      key = material.customProgramCacheKey
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer)
      Object.assign(shader.uniforms, this.uniforms)
      let s = shader.vertexShader
      const moving = `\ntransformed=wreckSpin(transformed)+wreckMove[int(chunk+.5)].xyz;\nwreckShade=wreckMove[int(chunk+.5)].w;\n`
      const at = s.includes('#include <begin_vertex>')
        ? '#include <begin_vertex>'
        : '#include <project_vertex>'
      s = at === '#include <begin_vertex>' ? s.replace(at, at + moving) : s.replace(at, moving + at)
      s = s.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
objectNormal=wreckSpin(objectNormal);
#ifdef USE_TANGENT
 objectTangent=wreckSpin(objectTangent);
#endif
`,
      )
      shader.vertexShader = declare + s
      shader.fragmentShader =
        'flat varying float wreckShade;\n' +
        shader.fragmentShader.replaceAll(
          '#include <tonemapping_fragment>',
          'gl_FragColor.rgb*=1.-wreckShade;\n#include <tonemapping_fragment>',
        )
    }
    material.customProgramCacheKey = () => key.call(material) + '|wreck'
    material.needsUpdate = true
  }
  impact(a: Attack) {
    const at = a.impact / HZ
    if (at < START) return
    // Chunks close to the blade take more of the blow.
    const weight = PIVOTS.map(([x, y]) => {
      let near = Infinity
      for (const l of a.lines)
        near = Math.min(near, Math.abs(x - l.slope * y - l.offset) / Math.hypot(1, l.slope))
      return 0.75 + 0.5 * Math.exp(-near * near * 0.12)
    })
    this.blows.push({ at, power: blow(at), weight })
  }
  update(f: Frame) {
    const time = f.tick / HZ
    this.pose(time < START ? 0 : time + Math.max(0, f.end))
    // A run lost in the storm stops the clock at its reddest: let the heat die down with it.
    if (f.g.mode === 'lost') this.glow.material.uniforms.power.value *= 1 - 0.88 * smooth(0, 0.4, f.end)
    const side = time >= START && f.end >= ENDING.side && f.end < ENDING.swing[1]
    const gone = smooth(ENDING.swing[0], ENDING.swing[0] + 0.3, f.end)
    this.lamp.visible = side && gone < 1
    this.lamp.position.y = 14 * gone
    if (side) this.backdrop(gone, smooth(...ENDING.swing, f.end))
    // After that cut everything that stood behind the fridge is gone.
    if (time >= START && f.end >= ENDING.side) this.move[PARTS.indexOf('rear') * 4 + 1] = -40
  }
  // For things that stand on a chunk: which one is at this point, and where it has gone.
  partAt(x: number, y: number, z: number) {
    return ownerOf(maskAt(x, y, z))
  }
  carry(part: number, out: T.Matrix4) {
    const j = part * 4
    return out
      .makeRotationFromQuaternion(quarter.fromArray(this.turn, j))
      .setPosition(spot.fromArray(this.move, j))
  }
  // Everything follows from the time and the blows so far.
  pose(time: number) {
    if (time < START) {
      this.close()
      return
    }
    const heat = this.glow.material.uniforms
    heat.time.value = time - START
    heat.power.value = ease((time - START) * 0.4) * Math.max(0, Math.min(1, (60.6 - time) / 0.9))
    this.glow.visible = heat.power.value > 0
    const { turn, move, blows } = this,
      since = time - START,
      late = Math.min(12, Math.max(0, time - LAST)),
      fall = -late * (0.5 + 0.1 * late)
    for (let i = 1; i < CHUNKS; i++) {
      const { move: m, turn: r, sink, slide, fall: drop, spin, lift } = POSES[i]
      let p = 0.13 * ease(since) + 0.006 * Math.min(since, 10)
      for (const b of blows) p += b.power * b.weight[i] * ease(time - b.at)
      const by = Math.pow(p, spin) + 0.045 * Math.min(late, 6) * sink,
        angle = Math.hypot(r[0], r[1], r[2]) || 1,
        s = Math.sin((angle * by * DEG) / 2) / angle
      const x = r[0] * s,
        y = r[1] * s,
        z = r[2] * s,
        w = Math.cos((angle * by * DEG) / 2),
        j = i * 4,
        far = Math.pow(p, slide)
      turn[j] = x
      turn[j + 1] = y
      turn[j + 2] = z
      turn[j + 3] = w
      // About the pivot: p' = R(p) + pivot - R(pivot) + move.
      const [px, py, pz] = PIVOTS[i]
      const cx = y * pz - z * py + w * px,
        cy = z * px - x * pz + w * py,
        cz = x * py - y * px + w * pz
      move[j] = m[0] * far - 2 * (y * cz - z * cy)
      move[j + 1] =
        (m[1] < 0 ? m[1] * Math.pow(p, drop) : m[1] * far) +
        lift * Math.pow(p, 0.3) -
        2 * (z * cx - x * cz) +
        fall * sink
      move[j + 2] = m[2] * far - 2 * (x * cy - y * cx)
      move[j + 3] = 0
    }
  }
  // The picture from the side gets its own background: the shelf the player passed last swings in
  // behind the chef, the ceiling clears out. Both leave upwards once the camera moves on. Pieces of
  // the hood and its tiles hang at the chef's back and fall into place during that move.
  private backdrop(gone: number, back: number) {
    const put = (part: Part, yaw: number, from: number[], to: number[], lean = 0, leave = 14) => {
      const j = PARTS.indexOf(part) * 4
      quarter.setFromEuler(angles.set(lean, yaw, 0, 'XYZ')).toArray(this.turn, j)
      spot.fromArray(from).applyQuaternion(quarter)
      this.move.set([to[0] - spot.x, to[1] - spot.y + leave * gone, to[2] - spot.z], j)
    }
    // The light comes back to them while the camera swings.
    for (const [part, shade] of SHADED) this.move[PARTS.indexOf(part) * 4 + 3] = shade * (1 - back)
    // Its near end at the left edge of the picture, from where both boards run down and away.
    put('nearTop', 0.45, [-7.5, 6.5, 18], [-6.3, 8.9, 11], -0.03)
    // What it was cut from lies far below it, with a black gap between.
    put('nearMiddle', 0.45, [-7.5, 6.5, 18], [-6.3, 4.1, 11], -0.03, -14)
    put('ceiling', 0, [0, 0, 0], [0, 9, 0])
    for (const [part, turn, move] of BEHIND) {
      const i = PARTS.indexOf(part),
        j = i * 4
      const pivot = spot.fromArray(PIVOTS[i])
      real.fromArray(this.turn, j)
      there.copy(pivot).applyQuaternion(real)
      for (let k = 0; k < 3; k++) there.setComponent(k, there.getComponent(k) + this.move[j + k])
      quarter.setFromEuler(angles.set(turn[0], turn[1], turn[2], 'XYZ'))
      here.copy(pivot).applyQuaternion(quarter)
      for (let k = 0; k < 3; k++) here.setComponent(k, here.getComponent(k) + move[k])
      here.lerp(there, gone)
      quarter.slerp(real, gone).toArray(this.turn, j)
      pivot.applyQuaternion(quarter)
      this.move.set([here.x - pivot.x, here.y - pivot.y, here.z - pivot.z], j)
    }
  }
  private close() {
    this.glow.visible = this.lamp.visible = false
    this.turn.fill(0)
    this.move.fill(0)
    for (let i = 3; i < this.turn.length; i += 4) this.turn[i] = 1
  }
  reset() {
    this.blows = []
    this.close()
  }
}
