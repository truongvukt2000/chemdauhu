import * as T from 'three'
import type { Line } from './cut'
import { BOARD, COUNTER } from './layout'

// Props on the counter, cut for real. A prop is a triangle soup; a blade splits it exactly in two and
// each half becomes a small rigid body that slides, tips and comes to rest on the counter.

// One flat array of vertices, three per triangle. Position first, then normal, then whatever else the
// mesh carries, so a new vertex on a cut edge is one loop over `stride` numbers.
export type Soup = {
  data: Float32Array
  stride: number
  count: number
  layout: [name: string, size: number, offset: number][]
  groups: [start: number, count: number, material: number][]
}
// n·p = w, n of unit length. "Behind" is where n·p < w.
export type Plane = [nx: number, ny: number, nz: number, w: number]

const v = new T.Vector3(),
  turn = new T.Matrix3()

// Expand a geometry into a soup, moved by `matrix`.
export function soup(geometry: T.BufferGeometry, matrix?: T.Matrix4): Soup {
  const names = [
    'position',
    'normal',
    ...Object.keys(geometry.attributes).filter((n) => n !== 'position' && n !== 'normal'),
  ]
  if (!geometry.attributes.normal) geometry.computeVertexNormals()
  const layout: Soup['layout'] = []
  let stride = 0
  for (const name of names) {
    const size = geometry.attributes[name].itemSize
    layout.push([name, size, stride])
    stride += size
  }
  const { index } = geometry,
    count = index ? index.count : geometry.attributes.position.count,
    data = new Float32Array(count * stride)
  for (const [name, size, offset] of layout) {
    const a = geometry.attributes[name]
    for (let i = 0; i < count; i++) {
      const from = index ? index.getX(i) : i
      for (let k = 0; k < size; k++) data[i * stride + offset + k] = a.getComponent(from, k)
    }
  }
  if (matrix) {
    turn.getNormalMatrix(matrix)
    for (let i = 0; i < count * stride; i += stride) {
      v.fromArray(data, i).applyMatrix4(matrix).toArray(data, i)
      v.fromArray(data, i + 3)
        .applyMatrix3(turn)
        .normalize()
        .toArray(data, i + 3)
    }
    // A mirrored mesh turns its triangles inside out.
    if (matrix.determinant() < 0) {
      for (let i = 0; i < count * stride; i += stride * 3) {
        for (let k = 0; k < stride; k++) {
          const a = data[i + k]
          data[i + k] = data[i + stride + k]
          data[i + stride + k] = a
        }
      }
    }
  }
  const groups: Soup['groups'] = geometry.groups.length
    ? geometry.groups.map((g) => [g.start, Math.min(g.count, count - g.start), g.materialIndex ?? 0])
    : [[0, count, 0]]
  return { data, stride, count, layout, groups }
}

// Output grows in place and is copied out once at the end.
class Half {
  data = new Float32Array(1 << 16)
  size = 0
  groups: Soup['groups'] = []
  room(extra: number) {
    if (this.size + extra <= this.data.length) return
    const bigger = new Float32Array(Math.max(this.data.length * 2, this.size + extra))
    bigger.set(this.data.subarray(0, this.size))
    this.data = bigger
  }
  take(from: Float32Array, start: number, length: number) {
    const { data } = this
    for (let i = 0, j = this.size; i < length; i++, j++) data[j] = from[start + i]
    this.size += length
  }
  soup(like: Soup): Soup {
    return {
      data: this.data.slice(0, this.size),
      stride: like.stride,
      count: this.size / like.stride,
      layout: like.layout,
      groups: this.groups.filter((g) => g[1] > 0),
    }
  }
}
const halves = [new Half(), new Half()]
let corner = new Float32Array(0)

// Split a soup along a plane: [behind, in front]. Along the cut each half also gets a thin band of
// width `rim` facing the blade, the thickness of the glaze or glass. Where the prop has an inner wall
// closer than that, the bands of both walls meet halfway instead of lying on top of each other.
export function split(s: Soup, [nx, ny, nz, w]: Plane, rim = 0): [Soup, Soup] {
  const { data, stride } = s
  const pale = s.layout.find((l) => l[0] === '_albedo')?.[2] ?? -1
  edges.length = 0
  if (corner.length < stride * 8) corner = new Float32Array(stride * 8)
  for (const h of halves) {
    h.size = 0
    h.groups = []
  }
  const d = [0, 0, 0]
  for (const [start, count, material] of s.groups) {
    const began = halves.map((h) => h.size / stride)
    // Whole triangles on the same side are copied in one go.
    let side = 0,
      run = 0
    const flush = (until: number) => {
      if (until > run) {
        const h = halves[side]
        h.room(until - run)
        h.data.set(data.subarray(run, until), h.size)
        h.size += until - run
      }
    }
    run = start * stride
    for (let t = start; t < start + count; t += 3) {
      const at = t * stride
      let lo = 0,
        hi = 0
      for (let k = 0; k < 3; k++) {
        const i = at + k * stride,
          n = data[i] * nx + data[i + 1] * ny + data[i + 2] * nz - w
        d[k] = n > 1e-5 || n < -1e-5 ? n : 0
        lo = Math.min(lo, d[k])
        hi = Math.max(hi, d[k])
      }
      if (lo === 0 || hi === 0) {
        // Whole, on one side. A face lying in the plane belongs to the half it closes.
        const front =
          lo === 0 && (hi > 0 || data[at + 3] * nx + data[at + 4] * ny + data[at + 5] * nz < 0)
        if (front !== (side === 1)) {
          flush(at)
          run = at
          side = front ? 1 : 0
        }
        continue
      }
      flush(at)
      run = at + stride * 3
      // corner[0…1] are the two points on the cut, [2…] the polygon of the side being written.
      let cuts = 0
      for (const sign of [-1, 1]) {
        let n = 2
        cuts = 0
        for (let k = 0; k < 3; k++) {
          const j = (k + 1) % 3,
            a = at + k * stride,
            b = at + j * stride
          if (d[k] * sign >= 0) {
            for (let c = 0; c < stride; c++) corner[n * stride + c] = data[a + c]
            n++
            if (d[k] === 0) for (let c = 0; c < stride; c++) corner[cuts * stride + c] = data[a + c]
            if (d[k] === 0) cuts++
          }
          if (d[k] * d[j] < 0) {
            // Always measured from behind to in front, so neighbours agree on the same point.
            const [p, q, f] = d[k] < 0 ? [a, b, d[k] / (d[k] - d[j])] : [b, a, d[j] / (d[j] - d[k])]
            for (let c = 0; c < stride; c++) {
              const value = data[p + c] + (data[q + c] - data[p + c]) * f
              corner[n * stride + c] = corner[cuts * stride + c] = value
            }
            cuts++
            n++
          }
        }
        const h = halves[sign > 0 ? 1 : 0]
        h.room(stride * 12)
        for (let k = 3; k < n - 1; k++) {
          h.take(corner, 2 * stride, stride)
          h.take(corner, k * stride, stride * 2)
        }
      }
      if (rim > 0 && cuts === 2) edges.push(corner.slice(0, stride * 2))
    }
    flush((start + count) * stride)
    for (const e of edges) band(e, nx, ny, nz, rim, stride, pale)
    edges.length = 0
    halves.forEach((h, i) => h.groups.push([began[i], h.size / stride - began[i], material]))
  }
  return [halves[0].soup(s), halves[1].soup(s)]
}
// Two vertices per piece of the cut.
const edges: Float32Array[] = []
const inward = [0, 0, 0, 0, 0, 0],
  along = [0, 0, 0, 0, 0, 0],
  depths = [0, 0],
  INSET = 0.004,
  // The pale line on the outside along a cut: how wide, and how far it stands off the wall.
  LINE = 0.022,
  OUT = 0.003,
  EDGE = 0.34
// How far behind end `k` of a cut edge the opposite wall is, looking along its inward direction.
function wall(
  e: Float32Array,
  k: number,
  nx: number,
  ny: number,
  nz: number,
  stride: number,
  rim: number,
) {
  const x = e[k * stride],
    y = e[k * stride + 1],
    z = e[k * stride + 2],
    dx = inward[k * 3],
    dy = inward[k * 3 + 1],
    dz = inward[k * 3 + 2]
  // Across the looking direction, within the cut.
  const ax = ny * dz - nz * dy,
    ay = nz * dx - nx * dz,
    az = nx * dy - ny * dx
  let near = rim
  for (const o of edges) {
    if (o === e) continue
    const px = o[0] - x,
      py = o[1] - y,
      pz = o[2] - z,
      qx = o[stride] - x,
      qy = o[stride + 1] - y,
      qz = o[stride + 2] - z
    const a = px * ax + py * ay + pz * az,
      b = qx * ax + qy * ay + qz * az
    if (a * b > 0 || a === b) continue
    const f = a / (a - b),
      deep = (px + (qx - px) * f) * dx + (py + (qy - py) * f) * dy + (pz + (qz - pz) * f) * dz
    if (deep > 1e-4 && deep < near * 2) near = deep / 2
  }
  return near
}
function band(
  corner: Float32Array,
  nx: number,
  ny: number,
  nz: number,
  rim: number,
  stride: number,
  pale: number,
) {
  for (let k = 0; k < 2; k++) {
    const i = k * stride + 3,
      across = corner[i] * nx + corner[i + 1] * ny + corner[i + 2] * nz
    const x = corner[i] - across * nx,
      y = corner[i + 1] - across * ny,
      z = corner[i + 2] - across * nz
    const l = Math.hypot(x, y, z)
    if (l < 1e-4) return
    inward[k * 3] = -x / l
    inward[k * 3 + 1] = -y / l
    inward[k * 3 + 2] = -z / l
  }
  // Each end by itself, so that neighbours agree where they meet.
  for (let k = 0; k < 2; k++) {
    const i = k * 3,
      wide = Math.max(INSET * 2, wall(corner, k, nx, ny, nz, stride, rim))
    // The wall itself, next to the cut and away from it, for the outline seen from outside.
    const n = k * stride + 3,
      across = corner[n] * nx + corner[n + 1] * ny + corner[n + 2] * nz,
      l = Math.sqrt(Math.max(0.01, 1 - across * across))
    along[i] = ((nx - across * corner[n]) / l) * LINE
    along[i + 1] = ((ny - across * corner[n + 1]) / l) * LINE
    along[i + 2] = ((nz - across * corner[n + 2]) / l) * LINE
    depths[k] = Math.min(0.5, INSET / wide)
    for (let c = 0; c < 3; c++) inward[i + c] *= wide
  }
  const ex = corner[stride] - corner[0],
    ey = corner[stride + 1] - corner[1],
    ez = corner[stride + 2] - corner[2]
  // Does first → second → second-inward wind around +n?
  const wind =
    (ey * inward[5] - ez * inward[4]) * nx +
    (ez * inward[3] - ex * inward[5]) * ny +
    (ex * inward[4] - ey * inward[3]) * nz
  const put = (h: Half, k: number, deep: boolean, sign: number) => {
    const j = h.size
    h.take(corner, k * stride, stride)
    // Set back a hair from the cut and the wall, or their shared edge flickers.
    const depth = deep ? 1 : depths[k]
    h.data[j] += inward[k * 3] * depth - nx * sign * INSET
    h.data[j + 1] += inward[k * 3 + 1] * depth - ny * sign * INSET
    h.data[j + 2] += inward[k * 3 + 2] * depth - nz * sign * INSET
    h.data[j + 3] = nx * sign
    h.data[j + 4] = ny * sign
    h.data[j + 5] = nz * sign
    bleach(h.data, j)
  }
  // Broken edges are paler than the glaze and catch the light.
  const bleach = (data: Float32Array, j: number) => {
    if (pale >= 0) for (let c = pale; c < pale + 3; c++) data[j + c] = data[j + c] * 0.6 + EDGE
  }
  const line = (h: Half, k: number, far: boolean, sign: number) => {
    const j = h.size
    h.take(corner, k * stride, stride)
    for (let c = 0; c < 3; c++)
      h.data[j + c] += h.data[j + 3 + c] * OUT - (far ? along[k * 3 + c] * sign : 0)
    bleach(h.data, j)
  }
  for (const sign of [1, -1]) {
    // The half behind the plane shows its cut towards +n, the other one towards -n.
    const h = halves[sign > 0 ? 0 : 1],
      [a, b] = wind * sign > 0 ? [0, 1] : [1, 0]
    put(h, a, false, sign)
    put(h, b, false, sign)
    put(h, b, true, sign)
    put(h, a, false, sign)
    put(h, b, true, sign)
    put(h, a, true, sign)
    if (pale < 0) continue
    line(h, b, false, sign)
    line(h, a, false, sign)
    line(h, a, true, sign)
    line(h, b, false, sign)
    line(h, a, true, sign)
    line(h, b, true, sign)
  }
}

const GRAVITY = 62,
  MAX_PIECES = 6,
  MAX_CUTS = 3,
  RIM = 0.045,
  INNER = BOARD.half + 0.07,
  OUTER = COUNTER.half - 0.25
// Evenly spread directions; the farthest vertex along each stands in for the whole shape on impact.
const FEELERS = 64,
  DIRECTIONS = new Float32Array(FEELERS * 3)
for (let i = 0; i < FEELERS; i++) {
  const y = 1 - (2 * i) / (FEELERS - 1),
    r = Math.sqrt(1 - y * y),
    a = i * 2.399963
  DIRECTIONS.set([r * Math.cos(a), y, r * Math.sin(a)], i * 3)
}
// The inside of anything cut open: its own colour in its own shade. Glass, the darkest and smoothest
// of them, glows a deep maroon and keeps one streak of light.
export const hollow = new T.ShaderMaterial({
  side: T.BackSide,
  uniforms: { lightMax: { value: 10 } },
  vertexShader: `uniform float lightMax;attribute vec4 _albedo,_light;varying vec4 vAlbedo;varying vec3 vLight,vNormal,vEye;
void main(){
 vec4 p=modelMatrix*vec4(position,1.);
 vAlbedo=vec4(_albedo.rgb*_albedo.rgb,_albedo.a);vLight=_light.rgb*_light.rgb*lightMax;
 vNormal=mat3(modelMatrix)*normal;vEye=cameraPosition-p.xyz;
 gl_Position=projectionMatrix*viewMatrix*p;
}`,
  fragmentShader: `varying vec4 vAlbedo;varying vec3 vLight,vNormal,vEye;
void main(){
 vec3 n=-normalize(vNormal),v=normalize(vEye),h=normalize(v+vec3(-.15,.9,.25));
 float lit=max(.42,dot(vLight,vec3(.3,.5,.2)));
 float glass=smoothstep(.05,.02,dot(vAlbedo.rgb,vec3(.33)))*smoothstep(.2,.13,vAlbedo.a);
 // Little gets in, more of it on what faces the opening and the lamps.
 float in_=.46*(.8+.2*n.y)*(.8+.2*abs(dot(n,v)));
 vec3 c=vAlbedo.rgb*lit*in_*vec3(1.1,1.,.9);
 c=mix(c,(.4+lit)*vec3(.05,.011,.006)*(.75+.35*n.y),glass);
 c+=lit*vec3(1.,.8,.6)*pow(max(dot(n,h),0.),mix(40.,90.,glass))*mix(.12,.7,glass);
 gl_FragColor=vec4(c,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`,
})

const arm = new T.Vector3(),
  lever = new T.Vector3(),
  push = new T.Vector3(),
  slip = new T.Vector3(),
  normal = new T.Vector3(),
  base = new T.Vector3(),
  spin = new T.Quaternion(),
  back = new T.Quaternion()

// How a half comes to rest when that is decided beforehand: its turn about z and then y in degrees,
// and how far it travels along x and z.
export type Lay = [tilt: number, yaw: number, dx: number, dz: number]
const FALL = 0.4,
  ROCK = 0.35

class Piece {
  mesh: T.Mesh
  velocity = new T.Vector3()
  omega = new T.Vector3()
  asleep = false
  // Thrown off the counter.
  leaves = false
  reach = 0
  // Cuts it has been through.
  depth = 0
  area = 0
  // The half this one was cut from. It may slide along their common plane but not through it.
  rest?: { on: Piece; normal: T.Vector3; center: T.Vector3; radius: number }
  // Set when it follows a planned fall instead of finding its own.
  private path?: { from: T.Quaternion; to: T.Quaternion; start: T.Vector3; dx: number; dz: number }
  private feet: Float32Array
  private inertia = new T.Matrix3()
  private age = 0
  private calm = 0
  constructor(
    readonly soup: Soup,
    like: T.Mesh,
    position?: T.Vector3,
    quaternion?: T.Quaternion,
  ) {
    const { data, stride, count } = soup
    let cx = 0,
      cy = 0,
      cz = 0
    const faces = new Float32Array((count / 3) * 4)
    for (let t = 0, j = 0; t < count * stride; t += stride * 3, j += 4) {
      const b = t + stride,
        c = b + stride
      const ux = data[b] - data[t],
        uy = data[b + 1] - data[t + 1],
        uz = data[b + 2] - data[t + 2],
        wx = data[c] - data[t],
        wy = data[c + 1] - data[t + 1],
        wz = data[c + 2] - data[t + 2]
      const a = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2
      faces[j] = (data[t] + data[b] + data[c]) / 3
      faces[j + 1] = (data[t + 1] + data[b + 1] + data[c + 1]) / 3
      faces[j + 2] = (data[t + 2] + data[b + 2] + data[c + 2]) / 3
      faces[j + 3] = a
      this.area += a
      cx += faces[j] * a
      cy += faces[j + 1] * a
      cz += faces[j + 2] * a
    }
    const all = Math.max(this.area, 1e-9)
    cx /= all
    cy /= all
    cz /= all
    for (let i = 0; i < count * stride; i += stride) {
      data[i] -= cx
      data[i + 1] -= cy
      data[i + 2] -= cz
      this.reach = Math.max(this.reach, data[i] ** 2 + data[i + 1] ** 2 + data[i + 2] ** 2)
    }
    this.reach = Math.sqrt(this.reach)
    // Crockery is hollow, so its weight sits in its surface.
    let xx = 0,
      yy = 0,
      zz = 0,
      xy = 0,
      yz = 0,
      zx = 0
    for (let j = 0; j < faces.length; j += 4) {
      const x = faces[j] - cx,
        y = faces[j + 1] - cy,
        z = faces[j + 2] - cz,
        m = faces[j + 3] / all
      xx += m * (y * y + z * z)
      yy += m * (z * z + x * x)
      zz += m * (x * x + y * y)
      xy -= m * x * y
      yz -= m * y * z
      zx -= m * z * x
    }
    const least = 0.02
    this.inertia.set(xx + least, xy, zx, xy, yy + least, yz, zx, yz, zz + least).invert()
    const best = new Float32Array(FEELERS).fill(-Infinity),
      who = new Int32Array(FEELERS)
    // Neighbours share their corners, so one of each triangle is enough on a fine mesh.
    const skip = count > 900 ? stride * 3 : stride
    for (let i = 0; i < count * stride; i += skip) {
      const x = data[i],
        y = data[i + 1],
        z = data[i + 2]
      for (let f = 0; f < FEELERS; f++) {
        const far = x * DIRECTIONS[f * 3] + y * DIRECTIONS[f * 3 + 1] + z * DIRECTIONS[f * 3 + 2]
        if (far > best[f]) {
          best[f] = far
          who[f] = i
        }
      }
    }
    const unique = [...new Set(who)]
    this.feet = new Float32Array(unique.length * 3)
    unique.forEach((i, k) => this.feet.set(data.subarray(i, i + 3), k * 3))

    const geometry = new T.BufferGeometry(),
      buffer = new T.InterleavedBuffer(data, stride)
    for (const [name, size, offset] of soup.layout)
      geometry.setAttribute(name, new T.InterleavedBufferAttribute(buffer, size, offset))
    if (Array.isArray(like.material)) for (const g of soup.groups) geometry.addGroup(...g)
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), this.reach)
    this.mesh = new T.Mesh(geometry, like.material)
    this.mesh.castShadow = like.castShadow
    this.mesh.receiveShadow = like.receiveShadow
    this.mesh.renderOrder = like.renderOrder
    this.mesh.layers.mask = like.layers.mask
    const side = Array.isArray(like.material) ? like.material[0].side : like.material.side
    if (side !== T.DoubleSide) {
      const inside = new T.Mesh(geometry, hollow)
      inside.renderOrder = like.renderOrder
      this.mesh.add(inside)
    }
    const { mesh } = this
    if (quaternion) mesh.quaternion.copy(quaternion)
    mesh.position.set(cx, cy, cz).applyQuaternion(mesh.quaternion)
    if (position) mesh.position.add(position)
  }
  // How far it spreads sideways around its middle, as it stands now.
  girth() {
    const { feet, mesh } = this
    let most = 0
    for (let i = 0; i < feet.length; i += 3) {
      v.fromArray(feet, i).applyQuaternion(mesh.quaternion)
      most = Math.max(most, Math.hypot(v.x, v.z))
    }
    return most
  }
  lay([tilt, yaw, dx, dz]: Lay) {
    const { quaternion, position } = this.mesh,
      deg = Math.PI / 180
    const to = new T.Quaternion()
      .setFromEuler(new T.Euler(0, yaw * deg, tilt * deg, 'YXZ'))
      .multiply(quaternion)
    this.path = { from: quaternion.clone(), to, start: position.clone(), dx, dz }
  }
  // Topple over, land on the lower edge and rock there once or twice.
  private topple(floorY: number) {
    const { path, mesh, age, feet } = this,
      { from, to, start, dx, dz } = path!,
      t = Math.min(1, age / FALL),
      after = Math.max(0, age - FALL)
    const rock = after > 0 ? 0.07 * Math.sin(after * 30) * (1 - after / ROCK) : 0
    mesh.quaternion.slerpQuaternions(from, to, t * t * (1.6 - 0.6 * t) - rock)
    let low = 0
    for (let i = 0; i < feet.length; i += 3)
      low = Math.min(low, v.fromArray(feet, i).applyQuaternion(mesh.quaternion).y)
    const out = t * (2 - t)
    mesh.position.set(
      start.x + dx * out,
      Math.max(floorY - low, start.y + 1.2 * age - (GRAVITY / 2) * age * age),
      start.z + dz * out,
    )
    if (after >= ROCK) this.settle(floorY)
  }
  // Push back at one point against a surface with this normal. Returns the strength.
  private hit(n: T.Vector3, bounce: number, grip: number) {
    const { velocity, omega } = this
    slip.crossVectors(omega, arm).add(velocity)
    const into = slip.dot(n)
    if (into >= 0) return
    const mass = (d: T.Vector3) => {
      lever
        .crossVectors(arm, d)
        .applyQuaternion(back)
        .applyMatrix3(this.inertia)
        .applyQuaternion(this.mesh.quaternion)
      return 1 / (1 + v.crossVectors(lever, arm).dot(d))
    }
    const j = -(1 + (into < -3.5 ? bounce : 0)) * into * mass(n)
    velocity.addScaledVector(n, j)
    omega.addScaledVector(lever, j)
    if (grip <= 0) return
    push.copy(slip).addScaledVector(n, -into)
    const speed = push.length()
    if (speed < 1e-5) return
    push.multiplyScalar(-1 / speed)
    const f = Math.min(grip * j, speed * mass(push))
    velocity.addScaledVector(push, f)
    omega.addScaledVector(lever, f)
  }
  step(h: number, floorY: number, side: number) {
    const { mesh, velocity, omega, feet } = this,
      { position, quaternion } = mesh
    this.age += h
    if (this.path) return this.topple(floorY)
    velocity.y -= GRAVITY * h
    position.addScaledVector(velocity, h)
    spin.set(omega.x * h * 0.5, omega.y * h * 0.5, omega.z * h * 0.5, 0).multiply(quaternion)
    quaternion
      .set(quaternion.x + spin.x, quaternion.y + spin.y, quaternion.z + spin.z, quaternion.w + spin.w)
      .normalize()
    back.copy(quaternion).conjugate()
    if (this.leaves && position.x * side > COUNTER.half) {
      // Over the edge: nothing below but the dark floor.
      if (position.y < floorY - 9) {
        mesh.visible = false
        this.asleep = true
      }
      return
    }
    // Wedged between the board and its other half it would never come down, so the bond ends.
    if (this.age > 0.9) this.rest = undefined
    const { rest } = this
    if (rest) {
      normal.copy(rest.normal).applyQuaternion(rest.on.mesh.quaternion)
      base.copy(rest.center).applyQuaternion(rest.on.mesh.quaternion).add(rest.on.mesh.position)
    }
    let touching = false,
      deep = 0,
      wall = 0,
      slide = 0
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < feet.length; i += 3) {
        arm.fromArray(feet, i).applyQuaternion(quaternion)
        const over = (position.x + arm.x) * side - INNER
        if (over < 0) {
          wall = Math.max(wall, -over)
          this.hit(FENCE.set(side, 0, 0), 0, 0)
        }
        const below = floorY - (position.y + arm.y)
        if (below > 0) {
          touching = true
          deep = Math.max(deep, below)
          // Leaning on the board's edge it must be free to slide down.
          this.hit(UP, 0.22, wall ? 0.05 : 0.55)
        }
        if (rest) {
          const at = rest.on.mesh.position
          v.copy(position).add(arm)
          // Only above the other half's footprint; past its shoulder there is nothing to lean on.
          if (Math.hypot(v.x - at.x, v.z - at.z) < rest.radius) {
            const under = -v.sub(base).dot(normal)
            if (under > 0 && under < 0.9) {
              slide = Math.max(slide, under)
              this.hit(normal, 0, 0.12)
            }
          }
        }
      }
    }
    position.y += deep * 0.7
    position.x += side * Math.min(wall, 0.06) * 0.5
    if (slide) position.addScaledVector(normal, Math.min(slide, 0.1) * 0.5)
    // Keep the weight over the counter.
    const out = position.x * side - OUTER
    if (out > 0 && !this.leaves) {
      position.x -= side * Math.min(out, 6 * h)
      if (velocity.x * side > 0) velocity.x *= 0.5
    }
    // Dry friction, not syrup: it stops a slow roll dead but never slows a real fall to a creep.
    if (touching) {
      const late = Math.max(0, this.age - 0.7),
        w = omega.length()
      if (w > 0) omega.multiplyScalar(Math.max(0, 1 - ((7 + 45 * late) * h) / w) * Math.exp(-2.5 * h))
      const slow = Math.exp(-(1.5 + 10 * late) * h)
      velocity.x *= slow
      velocity.z *= slow
    }
    const still = touching && velocity.lengthSq() < 0.1 && omega.lengthSq() < 0.12
    this.calm = still ? this.calm + h : 0
    if (this.calm > 0.14 || (touching && this.age > 1.7)) this.settle(floorY)
  }
  // Set it down exactly: no vertex below the counter and none hovering above it.
  private settle(floorY: number) {
    const { data, stride, count } = this.soup
    let low = Infinity
    for (let i = 0; i < count * stride; i += stride)
      low = Math.min(low, v.fromArray(data, i).applyQuaternion(this.mesh.quaternion).y)
    this.mesh.position.y = floorY - low
    this.velocity.set(0, 0, 0)
    this.omega.set(0, 0, 0)
    this.asleep = true
  }
  wake() {
    this.asleep = false
    this.age = this.calm = 0
  }
  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
  }
}
const UP = new T.Vector3(0, 1, 0),
  FENCE = new T.Vector3()

let rehearsals = 10

export class Sliceable {
  pieces: Piece[] = []
  private whole?: Soup
  private holder?: T.Object3D
  constructor(
    readonly mesh: T.Mesh,
    readonly floorY: number,
  ) {
    // Never drawn. It only lets the renderer compile the dark inside before the first cut.
    const sample = new T.Mesh(new T.BufferGeometry(), hollow)
    sample.visible = false
    mesh.add(sample)
    // Likewise the first few props are cut, dropped and put back before anyone looks, so the browser
    // has this code compiled and the first real cut does not cost a frame.
    if (rehearsals > 0 && mesh.geometry.attributes.position) {
      rehearsals--
      this.prepare()
      const { x, y } = new T.Box3().setFromObject(mesh).getCenter(new T.Vector3())
      const slope = rehearsals % 2 ? -1 : 0.6
      this.cut(
        { slope, offset: x - slope * y },
        0,
        slope < 0 ? [-4, 1, -7] : undefined,
        rehearsals % 4 ? undefined : [6, 2, 1],
      )
      for (let i = 0; i < 40; i++) this.update(1 / 60)
      this.reset()
      this.whole = undefined
    }
  }
  // Unfold the model ahead of time, where it stands now. Otherwise the first cut has to.
  prepare() {
    this.mesh.updateWorldMatrix(true, false)
    this.whole = soup(this.mesh.geometry, this.mesh.matrixWorld)
  }
  // The blade's plane reaches through the whole prop. `z` is where the blade is right now. `spin`
  // is how the upper half turns as it goes, in radians per second about x, y and z; left out, it
  // differs by place. With `push` it is thrown off the counter at that speed, with `lay` it topples
  // into exactly that position.
  cut(line: Line, _z: number, spin?: number[], push?: number[], lay?: Lay) {
    const l = line.flat ? 1 : Math.hypot(1, line.slope)
    const plane: Plane = line.flat
      ? [0, 1, 0, line.offset]
      : [1 / l, -line.slope / l, 0, line.offset / l]
    if (!this.pieces.length) {
      if (!this.mesh.visible) return false
      if (!this.whole) this.prepare()
      const halves = this.divide(this.whole!, plane)
      if (!halves) return false
      // Pieces live in world space: hang them on the nearest ancestor that does too.
      let holder: T.Object3D = this.mesh
      while (holder.parent && !(holder !== this.mesh && plain(holder.matrixWorld)))
        holder = holder.parent
      this.holder = holder
      this.mesh.visible = false
      this.launch(halves, plane, 1, undefined, spin, push, lay)
      return true
    }
    let hit = false
    for (const p of [...this.pieces]) {
      if (this.pieces.length >= MAX_PIECES) break
      if (p.depth >= MAX_CUTS) continue
      const { position, quaternion } = p.mesh
      normal.set(plane[0], plane[1], plane[2])
      const w = plane[3] - normal.dot(position)
      if (Math.abs(w) > p.reach) continue
      normal.applyQuaternion(back.copy(quaternion).conjugate())
      const halves = this.divide(p.soup, [normal.x, normal.y, normal.z, w])
      if (!halves) continue
      hit = true
      this.pieces.splice(this.pieces.indexOf(p), 1)
      for (const other of this.pieces) if (other.rest?.on === p) other.rest = undefined
      this.launch(halves, plane, p.depth + 1, p)
      p.dispose()
    }
    return hit
  }
  // Undefined when the blade only shaves off a crumb.
  private divide(s: Soup, plane: Plane) {
    let lo = 0,
      hi = 0
    for (let i = 0; i < s.count * s.stride; i += s.stride) {
      const d = s.data[i] * plane[0] + s.data[i + 1] * plane[1] + s.data[i + 2] * plane[2] - plane[3]
      lo = Math.min(lo, d)
      hi = Math.max(hi, d)
    }
    if (lo > -0.07 || hi < 0.07) return
    return split(s, plane, RIM)
  }
  private launch(
    [behind, front]: [Soup, Soup],
    plane: Plane,
    depth: number,
    from?: Piece,
    spin?: number[],
    push?: number[],
    lay?: Lay,
  ) {
    const make = (s: Soup) => {
      const p = new Piece(s, this.mesh, from?.mesh.position, from?.mesh.quaternion)
      p.depth = depth
      if (from) {
        p.velocity.copy(from.velocity)
        p.omega.copy(from.omega)
      }
      this.holder!.add(p.mesh)
      this.pieces.push(p)
      return p
    }
    const a = make(behind),
      b = make(front)
    normal.set(plane[0], plane[1], plane[2])
    // The half the plane leans under lies on the other one and will slide off it.
    const up = plane[1] < 0 ? a : b,
      low = up === a ? b : a
    if (up === a) normal.negate()
    const center = new T.Vector3().addVectors(a.mesh.position, b.mesh.position).multiplyScalar(0.5)
    center.addScaledVector(normal, (plane[1] < 0 ? -plane[3] : plane[3]) - center.dot(normal))
    back.copy(low.mesh.quaternion).conjugate()
    up.rest = {
      on: low,
      normal: normal.clone().applyQuaternion(back),
      center: center.clone().sub(low.mesh.position).applyQuaternion(back),
      radius: low.girth(),
    }
    // Part them, and turn both open faces a little towards the player.
    const wild = Math.sin(plane[3] * 91.7 + center.z * 37.3),
      open = Math.sign(normal.x) * (2.6 + wild)
    up.velocity.addScaledVector(normal, 3.2)
    up.velocity.z += 1.5 * (spin ? 0 : wild)
    if (spin) up.omega.fromArray(spin)
    else {
      up.omega.x += 1.3 * wild
      up.omega.y += open
    }
    if (push) {
      up.velocity.fromArray(push)
      up.rest = undefined
      up.leaves = true
    }
    if (lay) {
      up.rest = undefined
      up.lay(lay)
    }
    low.velocity.x -= normal.x * 2.2
    low.omega.y -= open * 0.8
  }
  update(dt: number) {
    if (dt <= 0) return
    const steps = Math.min(8, Math.ceil(dt * 120)),
      h = Math.min(dt, 0.07) / steps
    const side = (this.pieces[0]?.mesh.position.x ?? 1) < 0 ? -1 : 1
    for (const p of this.pieces)
      for (let i = 0; i < steps && !p.asleep; i++) p.step(h, this.floorY, side)
  }
  reset() {
    if (!this.pieces.length) return
    for (const p of this.pieces) p.dispose()
    this.pieces = []
    this.mesh.visible = true
  }
}
const plain = (m: T.Matrix4) => m.elements.every((n, i) => Math.abs(n - (i % 5 ? 0 : 1)) < 1e-6)
