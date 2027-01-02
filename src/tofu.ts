import * as T from 'three'
import { THROUGH, through } from './blades'
import {
  area,
  center,
  cut,
  DEPTH,
  FULL,
  HALF_H,
  HALF_W,
  type Line,
  type Point,
  type Polygon,
} from './cut'
import { ENDING } from './director'
import type { Frame, TofuPart } from './frame'
import { BOARD, COUNTER, FLOOR } from './layout'
import { DROP_OF_WATER, specks, type Speck, type Specks } from './particles'
import type { Tier } from './quality'

type Spot = [number, number, number]
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n))
const smooth = (a: number, b: number, n: number) => {
  const t = clamp((n - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const lowest = (p: Polygon) => p.reduce((low, v) => Math.min(low, v.y), Infinity)

// The block is drawn a little taller than the rules have it, as tall as it looks in the original. The
// extra height is only on top, and the same blades cut it, so both halves of a cut end in one plane.
export const EXTRA = 0.06
const tall = (): Polygon => [
  { x: -HALF_W, y: -HALF_H },
  { x: HALF_W, y: -HALF_H },
  { x: HALF_W, y: HALF_H + EXTRA },
  { x: -HALF_W, y: HALF_H + EXTRA },
]

// A convex outline pushed back into a block with softly rounded edges. The ring just behind the
// front face runs exactly along the outline, because that is the shape the blades test against; the
// faces themselves are drawn in by a hair. `fresh` says which sides are newly cut.
export function slab(
  p: Polygon,
  depth: number,
  fresh: (i: number) => boolean,
  caps = false,
  origin: Point = { x: 0, y: 0 },
) {
  const c = center(p),
    n = p.length,
    pos: number[] = [],
    norm: number[] = [],
    inside: number[] = [],
    edge: number[] = [],
    index: number[] = []
  const edges = p.map((v, i) => {
    const w = p[(i + 1) % n],
      size = Math.hypot(w.x - v.x, w.y - v.y) || 1e-9
    return { nx: (w.y - v.y) / size, ny: -(w.x - v.x) / size, size }
  })
  // Draw the faces in towards the middle rather than by a fixed width: thin slivers stay sound.
  const reach = edges.reduce((sum, e, i) => sum + e.nx * (p[i].x - c.x) + e.ny * (p[i].y - c.y), 0) / n,
    round = Math.min(0.04, reach * 0.3, depth * 0.2),
    draw = Math.min(0.3, round / Math.max(1e-6, reach))
  const put = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    wet: number,
    bent = 0,
  ) => {
    const size = Math.hypot(nx, ny, nz) || 1
    pos.push(x - origin.x, y - origin.y, z)
    norm.push(nx / size, ny / size, nz / size)
    inside.push(wet)
    edge.push(bent)
  }
  const rows = [
    [0, 1, 3],
    [-round * 0.3, 0.3, 1],
    [-round, 0, 0],
    [round - depth, 0, 0],
    [round * 0.3 - depth, 0.3, -1],
    [-depth, 1, -3],
  ]
  edges.forEach((e, i) => {
    const a = p[i],
      b = p[(i + 1) % n],
      before = edges[(i + n - 1) % n],
      after = edges[(i + 1) % n],
      wet = fresh(i) ? 1 : 0,
      soft = Math.min(wet ? 0.014 : 0.04, e.size * 0.3) / e.size,
      start = pos.length / 3
    const columns = [
      [0, before.nx + e.nx, before.ny + e.ny],
      [soft, e.nx, e.ny],
      [1 - soft, e.nx, e.ny],
      [1, after.nx + e.nx, after.ny + e.ny],
    ]
    for (const [z, pull, nz] of rows)
      for (const [t, nx, ny] of columns) {
        const bent = nz || t === 0 || t === 1 ? 1 : 0
        const x = a.x + (b.x - a.x) * t,
          y = a.y + (b.y - a.y) * t,
          size = Math.hypot(nx, ny) || 1
        put(
          x + (c.x - x) * draw * pull,
          y + (c.y - y) * draw * pull,
          z,
          nx / size,
          ny / size,
          nz,
          wet,
          bent,
        )
      }
    for (let r = 0; r < rows.length - 1; r++)
      for (let k = 0; k < 3; k++) {
        const v = start + r * 4 + k
        index.push(v, v + 4, v + 1, v + 1, v + 4, v + 5)
      }
  })
  for (const back of [false, true]) {
    const start = pos.length / 3,
      z = back ? -depth : 0,
      nz = back ? -1 : 1
    put(c.x, c.y, z, 0, 0, nz, caps ? 1 : 0)
    for (const v of p) put(v.x + (c.x - v.x) * draw, v.y + (c.y - v.y) * draw, z, 0, 0, nz, caps ? 1 : 0)
    for (let i = 0; i < n; i++) {
      const v = start + 1 + i,
        w = start + 1 + ((i + 1) % n)
      index.push(start, back ? w : v, back ? v : w)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new T.Float32BufferAttribute(norm, 3))
  geo.setAttribute('inside', new T.Float32BufferAttribute(inside, 1))
  geo.setAttribute('edge', new T.Float32BufferAttribute(edge, 1))
  geo.setIndex(index)
  return geo
}

// Fresh tofu: satin skin with fine pores, a wetter and rougher inside, and light that soaks in and
// comes back out warm. The running block also shows the blades shining through it.
function bean(body: boolean, uniforms: Record<string, T.IUniform>) {
  const m = new T.MeshStandardMaterial({ color: 0xf1e3d2, roughness: 0.55, envMapIntensity: 0.9 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float inside,edge;uniform float bend,foot;varying vec3 vSpot;varying float vInside,vEdge;varying vec3 vWorld;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vSpot=position;vInside=inside;vEdge=edge;
${body ? 'float up=max(0.,position.y-foot);transformed.x+=bend*up*up;vWorld=(modelMatrix*vec4(transformed,1.)).xyz;' : ''}`,
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vSpot;varying float vInside,vEdge;varying vec3 vWorld;
uniform vec4 line[${THROUGH}];uniform vec3 tint[${THROUGH}];uniform float glow,shine,lean;
float beanHash(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float beanNoise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(mix(beanHash(i),beanHash(i+vec3(1,0,0)),f.x),mix(beanHash(i+vec3(0,1,0)),beanHash(i+vec3(1,1,0)),f.x),f.y),
  mix(mix(beanHash(i+vec3(0,0,1)),beanHash(i+vec3(1,0,1)),f.x),mix(beanHash(i+vec3(0,1,1)),beanHash(i+vec3(1,1,1)),f.x),f.y),f.z);}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float curd=beanNoise(vSpot*vec3(7.,4.,7.)+3.),grain=beanNoise(vSpot*vec3(23.,17.,23.)),pore=smoothstep(.85,.99,beanNoise(vSpot*31.+9.));
float steep=inverseTransformDirection(normalize(vNormal),viewMatrix).y,up=smoothstep(.5,1.,steep);
float skin=curd*.9+grain*.2-pore*.4+vInside*beanNoise(vSpot*15.);
diffuseColor.rgb*=.97+.04*curd-.05*pore*(.3+.7*vInside);
diffuseColor.rgb*=mix(vec3(1.),vec3(.985,.975,.945),vInside)*mix(vec3(1.),vec3(.89,.84,.81),up);
vec3 own=diffuseColor.rgb;diffuseColor.rgb*=1.-.62*shine;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor=mix(mix(roughnessFactor,.3,clamp(max(up,vEdge),0.,1.)),.34,clamp(vInside,0.,1.))+.14*(grain-.5);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);
vec3 rx=cross(sy,normal),ry=cross(normal,sx);float det=dot(sx,rx);
float away=clamp(1.-length(sx)*16.,0.,1.);
vec3 slope=sign(det)*(dFdx(skin)*rx+dFdy(skin)*ry)*(.0025+.0095*vInside)*away;
normal=normalize(abs(det)*normal-slope);}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float edge=clamp(vEdge,0.,1.);
{float rim=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
// Thin edges let more light through, and the wood lights the lower ones.
totalEmissiveRadiance+=own*(vec3(1.,.83,.6)*(glow+.1*rim*rim+.05*edge+.22*edge*max(0.,-steep))+vec3(1.,.86,.7)*.6*shine);}
${
  body
    ? `{vec3 ray=vWorld-cameraPosition;
// The lamp over the stove on the wet top: a spot in the corner, clearest from the left of the board,
// that slides about as the block sways.
vec3 off=normalize(reflect(ray,inverseTransformDirection(normalize(vNormal),viewMatrix)+vec3(lean,0.,0.)))-vec3(0.,.2,-.98);
totalEmissiveRadiance+=vec3(1.,.82,.6)*(.1+1.7*smoothstep(0.,.8,-vWorld.x))*exp(-dot(off,off)*${(1 / (2 * 0.036 ** 2)).toFixed(0)}.);
for(int i=0;i<${THROUGH};i++){
 vec4 l=line[i];
 if(tint[i].r<=0.)continue;
 // Follow the line of sight on through the block to where the blade is.
 vec3 at=cameraPosition+ray*(l.z-cameraPosition.z)/min(-1e-4,ray.z);
 float wide=max(l.w,.018),off=(at.x-l.y*at.y-l.x)/(wide*1.7*sqrt(1.+l.y*l.y));
 float deep=l.z>vWorld.z?0.:1.;
 totalEmissiveRadiance+=tint[i]*exp(-off*off)*.21*deep*smoothstep(-.02,.1,at.y);
}}`
    : ''
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        // Along its thin edges the smoothing of the picture reads the surface from just outside it. A
        // single impossible value there would grow into a coloured flash.
        `#include <opaque_fragment>
gl_FragColor.rgb=clamp(gl_FragColor.rgb,0.,4.);`,
      )
  }
  m.customProgramCacheKey = () => `bean-${body}`
  return m
}

// Cut-off pieces. They move as flat shapes in the plane of the screen, which is the plane they are
// cut in, and so slide down the cut, tip over its foot and come to rest on board or counter.
const SLOTS = 48,
  CORNERS = 10,
  GRAVITY = 15,
  STEP = 1 / 240
class Piece {
  on = false
  still = false
  n = 0
  // Corners around the middle of the piece, and where they are now.
  px = new Float64Array(CORNERS)
  py = new Float64Array(CORNERS)
  wx = new Float64Array(CORNERS)
  wy = new Float64Array(CORNERS)
  x = 0
  y = 0
  z = 0
  a = 0
  vx = 0
  vy = 0
  vz = 0
  w = 0
  yaw = 0
  depth = 0
  light = 1
  turn = 1
  age = 0
  calm = 0
  touching = 0
  // Counts down after lying on the board or on a piece that is itself at rest.
  held = 0
  left = 0
  right = 0
  low = 0
  high = 0
  place() {
    const c = Math.cos(this.a),
      s = Math.sin(this.a)
    this.left = this.low = Infinity
    this.right = this.high = -Infinity
    for (let i = 0; i < this.n; i++) {
      const x = (this.wx[i] = this.x + this.px[i] * c - this.py[i] * s),
        y = (this.wy[i] = this.y + this.px[i] * s + this.py[i] * c)
      this.left = Math.min(this.left, x)
      this.right = Math.max(this.right, x)
      this.low = Math.min(this.low, y)
      this.high = Math.max(this.high, y)
    }
  }
}
// What lies under a point: the board, the counter beside it, or the floor.
export const support = (x: number, z: number) =>
  z < 0 || Math.abs(x) > COUNTER.half ? FLOOR : Math.abs(x) < BOARD.half ? 0 : COUNTER.y

class Debris {
  pieces = Array.from({ length: SLOTS }, () => new Piece())
  readonly mesh: T.BatchedMesh
  readonly shade: T.InstancedMesh
  // The running tofu pushes pieces aside. It is moved by the player alone.
  readonly block = new Piece()
  private cursor = 0
  private pace = 0
  private matrix = new T.Matrix4()
  private turn = new T.Quaternion()
  private yaw = new T.Quaternion()
  private at = new T.Vector3()
  private size = new T.Vector3()
  private hit = { nx: 0, ny: 0, deep: 0, x: 0, y: 0 }
  constructor(scene: T.Scene, material: T.Material) {
    const vertices = (4 * 6 + 2) * CORNERS + 2,
      indices = (3 * 5 * 6 + 6) * CORNERS
    this.mesh = new T.BatchedMesh(SLOTS, SLOTS * vertices, SLOTS * indices, material)
    this.mesh.frustumCulled = this.mesh.perObjectFrustumCulled = this.mesh.sortObjects = false
    this.mesh.castShadow = true
    const blank = slab(
      [
        { x: 0, y: 0 },
        { x: 0.1, y: 0 },
        { x: 0, y: 0.1 },
      ],
      0.1,
      () => true,
    )
    for (let i = 0; i < SLOTS; i++) {
      this.mesh.addInstance(this.mesh.addGeometry(blank, vertices, indices))
      this.mesh.setVisibleAt(i, false)
    }
    blank.dispose()
    // Soft contact shadows, so that pieces sit on the wood instead of floating over it.
    const quad = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    this.shade = new T.InstancedMesh(
      quad,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `varying vec2 vAt;varying float vDark;
void main(){vAt=uv*2.-1.;vDark=instanceMatrix[3][3];mat4 m=instanceMatrix;m[3][3]=1.;gl_Position=projectionMatrix*viewMatrix*m*vec4(position,1.);}`,
        fragmentShader: `varying vec2 vAt;varying float vDark;
void main(){vec2 e=smoothstep(vec2(1.),vec2(.25),abs(vAt));gl_FragColor=vec4(.03,.015,.005,e.x*e.y*vDark);}`,
      }),
      SLOTS,
    )
    this.shade.frustumCulled = false
    this.shade.renderOrder = 1
    this.shade.count = 0
    scene.add(this.mesh, this.shade)
  }
  reset() {
    this.pieces.forEach((p, i) => {
      if (p.on) this.mesh.setVisibleAt(i, false)
      p.on = false
    })
    this.cursor = this.shade.count = 0
  }
  // `p` in the tofu's own space, `x`, `y` and `z` the middle of the tofu in the kitchen.
  add(
    p: Polygon,
    x: number,
    y: number,
    z: number,
    depth: number,
    fresh: (i: number) => boolean,
    caps: boolean,
  ) {
    let shape = p
    while (shape.length > CORNERS) {
      // Drop the corner that matters least.
      let worst = 0,
        least = Infinity
      shape.forEach((v, i) => {
        const size = area([
          shape[(i + shape.length - 1) % shape.length],
          v,
          shape[(i + 1) % shape.length],
        ])
        if (size < least) [worst, least] = [i, size]
      })
      shape = shape.filter((_, i) => i !== worst)
    }
    const slot = this.cursor++ % SLOTS,
      piece = this.pieces[slot],
      c = center(shape),
      size = area(shape)
    const geo = slab(shape, depth, fresh, caps, c)
    geo.translate(0, 0, depth / 2)
    this.mesh.setGeometryAt(slot, geo)
    geo.dispose()
    this.mesh.setVisibleAt(slot, true)
    let inertia = 0
    shape.forEach((v, i) => {
      const w = shape[(i + 1) % shape.length]
      const ax = v.x - c.x,
        ay = v.y - c.y,
        bx = w.x - c.x,
        by = w.y - c.y
      piece.px[i] = ax
      piece.py[i] = ay
      inertia +=
        (Math.abs(ax * by - ay * bx) * (ax * ax + ax * bx + bx * bx + ay * ay + ay * by + by * by)) / 12
    })
    const mass = Math.max(0.004, size * depth)
    Object.assign(piece, {
      on: true,
      still: false,
      n: shape.length,
      x: x + c.x,
      y: y + c.y,
      z,
      a: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      w: 0,
      yaw: 0,
      depth,
      light: 1 / mass,
      turn: 1 / Math.max(0.0002, inertia * depth),
      age: 0,
      calm: 0,
      touching: 0,
      held: 0,
    })
    piece.place()
    return piece
  }
  // An impulse at a point, with friction. `q` is the other piece; nothing else ever gives way.
  private push(
    p: Piece,
    x: number,
    y: number,
    nx: number,
    ny: number,
    deep: number,
    grip: number,
    q?: Piece,
    qx = 0,
  ) {
    const rx = x - p.x,
      ry = y - p.y,
      moving = q && q.light > 0 && !q.still,
      sx = q ? x - q.x : 0,
      sy = q ? y - q.y : 0
    const vx = p.vx - p.w * ry - (moving ? q.vx - q.w * sy : qx),
      vy = p.vy + p.w * rx - (moving ? q.vy + q.w * sx : 0),
      vn = vx * nx + vy * ny,
      rn = rx * ny - ry * nx,
      sn = sx * ny - sy * nx
    const give = p.light + rn * rn * p.turn + (moving ? q.light + sn * sn * q.turn : 0)
    if (vn < 0) {
      const j = (-(1 + (vn < -0.9 ? 0.16 : 0)) * vn) / give,
        vt = -vx * ny + vy * nx,
        rt = rx * nx + ry * ny,
        st = sx * nx + sy * ny,
        slow = p.light + rt * rt * p.turn + (moving ? q.light + st * st * q.turn : 0),
        f = clamp(-vt / slow, -grip * j, grip * j)
      const jx = nx * j - ny * f,
        jy = ny * j + nx * f
      p.vx += jx * p.light
      p.vy += jy * p.light
      p.w += (rx * jy - ry * jx) * p.turn
      if (moving) {
        q.vx -= jx * q.light
        q.vy -= jy * q.light
        q.w -= (sx * jy - sy * jx) * q.turn
      }
    }
    const share = moving ? p.light / (p.light + q.light) : 1,
      fix = Math.max(0, deep - 0.002) * 0.35
    p.x += nx * fix * share
    p.y += ny * fix * share
    if (moving) {
      q.x -= nx * fix * (1 - share)
      q.y -= ny * fix * (1 - share)
    }
    p.touching = 2
    if (!q || (q.still && q !== this.block)) p.held = 2
  }
  private ground(p: Piece) {
    for (let i = 0; i < p.n; i++) {
      const x = p.wx[i],
        y = p.wy[i],
        level = support(x, p.z),
        deep = level - y
      if (deep <= 0) continue
      // A corner that came in from the side goes back out sideways, not up through the top.
      const wall = level === FLOOR ? Infinity : (level ? COUNTER.half : BOARD.half) - Math.abs(x)
      if (wall < deep) this.push(p, x, y, Math.sign(x), 0, wall, 0.3)
      else this.push(p, x, y, 0, 1, deep, p.age < 0.5 ? 0.2 : 0.55)
    }
    if (p.z < 0) return
    for (const edge of [-BOARD.half, BOARD.half, -COUNTER.half, COUNTER.half]) {
      const top = Math.abs(edge) > BOARD.half ? COUNTER.y : 0
      if (edge <= p.left || edge >= p.right || top <= p.low || top >= p.high) continue
      let best = Infinity,
        nx = 0,
        ny = 0
      for (let i = 0; i < p.n && best > 0; i++) {
        const k = (i + 1) % p.n,
          ex = p.wx[k] - p.wx[i],
          ey = p.wy[k] - p.wy[i],
          size = Math.hypot(ex, ey) || 1e-9,
          inner = -((edge - p.wx[i]) * ey - (top - p.wy[i]) * ex) / size
        if (inner < best) {
          best = inner
          nx = -ey / size
          ny = ex / size
        }
      }
      if (best > 0) this.push(p, edge, top, nx, ny, best, 0.5)
    }
  }
  // Separating axis test for two convex outlines. Fills `hit` with the way out for `p`.
  private overlap(p: Piece, q: Piece) {
    const { hit } = this
    hit.deep = Infinity
    for (let turn = 0; turn < 2; turn++) {
      const m = turn ? q : p,
        o = turn ? p : q
      for (let i = 0; i < m.n; i++) {
        const k = (i + 1) % m.n,
          ex = m.wx[k] - m.wx[i],
          ey = m.wy[k] - m.wy[i],
          size = Math.hypot(ex, ey)
        if (size < 1e-6) continue
        const nx = ey / size,
          ny = -ex / size
        let near = Infinity,
          cx = 0,
          cy = 0,
          count = 0
        for (let v = 0; v < o.n; v++) {
          const d = (o.wx[v] - m.wx[i]) * nx + (o.wy[v] - m.wy[i]) * ny
          if (d < near - 1e-3) {
            near = d
            cx = o.wx[v]
            cy = o.wy[v]
            count = 1
          } else if (d < near + 1e-3) {
            cx += o.wx[v]
            cy += o.wy[v]
            count++
          }
        }
        if (near >= 0) return false
        if (-near < hit.deep) {
          hit.deep = -near
          hit.nx = turn ? nx : -nx
          hit.ny = turn ? ny : -ny
          hit.x = cx / count
          hit.y = cy / count
        }
      }
    }
    return hit.deep < Infinity
  }
  private touch(p: Piece, q: Piece, grip: number, qx = 0) {
    if (Math.abs(p.z - q.z) > (p.depth + q.depth) / 2 - 0.02) return
    if (p.right < q.left || p.left > q.right || p.high < q.low || p.low > q.high) return
    const { hit } = this
    if (this.overlap(p, q)) this.push(p, hit.x, hit.y, hit.nx, hit.ny, hit.deep, grip, q, qx)
  }
  // Move the running tofu's outline, then everything loose around it.
  step(dt: number, speed: number, behind: number) {
    const { pieces, block } = this
    this.pace = speed
    let busy = false
    for (const p of pieces) busy ||= p.on && (!p.still || (block.n > 0 && this.near(p)))
    if (!busy) return
    const count = Math.min(24, Math.ceil(dt / STEP - 1e-6)),
      h = Math.min(STEP, dt / Math.max(1, count)),
      end = block.x
    for (let s = 1; s <= count; s++) {
      if (block.n) {
        block.x = end - speed * h * (count - s)
        block.place()
      }
      for (const p of pieces) {
        if (!p.on) continue
        if (p.still) {
          if (!block.n || !this.near(p)) continue
          this.wake(p)
        }
        p.vy -= GRAVITY * h
        p.w *= 1 - 0.6 * h
        p.x += p.vx * h
        p.y += p.vy * h
        p.z += p.vz * h
        p.a += p.w * h
        p.age += h
        p.touching = Math.max(0, p.touching - 1)
        p.held = Math.max(0, p.held - 1)
        p.place()
        if (block.n) this.touch(p, block, 0.08, speed)
      }
      for (let i = 0; i < SLOTS; i++) {
        const p = pieces[i]
        if (!p.on || p.still) continue
        for (let k = 0; k < SLOTS; k++) {
          const q = pieces[k]
          if (k !== i && q.on && (q.still || k > i)) this.touch(p, q, 0.4)
        }
        p.place()
        this.ground(p)
        p.place()
        if (p.touching) p.vz *= 1 - 7 * h
        const quiet = p.held && Math.hypot(p.vx, p.vy) < 0.12 && Math.abs(p.w) < 0.25
        p.calm = quiet ? p.calm + 1 : 0
        if (p.calm > 24 || (p.age > 5 && p.touching)) this.rest(p)
        else if (p.low < FLOOR + 1 || p.z > behind) this.drop(i)
      }
    }
  }
  // Whatever was leaning on it starts moving too.
  private wake(p: Piece) {
    p.still = false
    p.calm = 0
    for (const q of this.pieces) {
      if (!q.on || !q.still || Math.abs(p.z - q.z) > (p.depth + q.depth) / 2) continue
      if (
        q.left < p.right + 0.02 &&
        q.right > p.left - 0.02 &&
        q.low < p.high + 0.02 &&
        q.high > p.low - 0.02
      )
        this.wake(q)
    }
  }
  // Is the running block pushing into this piece?
  private near(p: Piece) {
    const { block } = this
    return (
      Math.abs(this.pace) > 0.05 &&
      Math.abs(p.z - block.z) < (p.depth + block.depth) / 2 &&
      p.right > block.left &&
      p.left < block.right &&
      p.low < block.high &&
      this.overlap(p, block) &&
      this.hit.deep > 0.004
    )
  }
  private drop(i: number) {
    this.pieces[i].on = false
    this.mesh.setVisibleAt(i, false)
  }
  // Fall asleep, lying exactly on top of whatever holds it.
  private rest(p: Piece) {
    let sunk = 0
    for (let i = 0; i < p.n; i++) {
      const level = support(p.wx[i], p.z)
      if (level > FLOOR) sunk = Math.max(sunk, level - p.wy[i])
    }
    p.y += sunk
    p.vx = p.vy = p.vz = p.w = 0
    p.still = true
    p.place()
  }
  draw() {
    const { matrix, turn, yaw, at, size, mesh, shade } = this
    let shades = 0
    for (let i = 0; i < SLOTS; i++) {
      const p = this.pieces[i]
      if (!p.on) continue
      yaw.setFromAxisAngle(UP, p.yaw)
      turn.setFromAxisAngle(OUT, p.a).premultiply(yaw)
      mesh.setMatrixAt(i, matrix.compose(at.set(p.x, p.y, p.z), turn, size.setScalar(1)))
      const level = support(p.x, p.z),
        gap = p.low - level
      if (level === FLOOR || gap > 1.2) continue
      const spread = 0.1 + 0.3 * Math.max(0, gap)
      matrix.compose(
        at.set((p.left + p.right) / 2, level + 0.006, p.z + 0.03),
        yaw,
        size.set(p.right - p.left + spread * 2, 1, p.depth + spread * 2),
      )
      matrix.elements[15] = 0.62 * (1 - clamp(gap / 1.2)) ** 2
      shade.setMatrixAt(shades++, matrix)
    }
    shade.count = shades
    shade.instanceMatrix.needsUpdate = shades > 0
  }
}
const UP = new T.Vector3(0, 1, 0),
  OUT = new T.Vector3(0, 0, 1)

const crumb: Speck = {
  glow: 0,
  size: 0.075,
  life: 2.6,
  gravity: 8,
  drag: 0.9,
  color: new T.Color(0.78, 0.66, 0.5),
}
// What flies when the last piece bursts: bright drops of whey and curd.
const spray: Speck = {
  glow: 0,
  size: 0.12,
  life: 0.8,
  gravity: 17,
  drag: 2,
  color: new T.Color(0.8, 0.78, 0.74),
}
const droplet: Speck = {
  glow: DROP_OF_WATER,
  size: 0.17,
  life: 1.35,
  // Heavy enough that they fall more than they fly by the time the camera has come round.
  gravity: 24,
  drag: 0.9,
  color: new T.Color(0.37, 0.355, 0.34),
}
const drip: Speck = { ...droplet, drag: 0.3 }

// The jump at the end: crouch, leap into the chef's brow, bounce out of the frame, land on the hat.
const CROUCH = 0.05,
  LEAP_PULL = 24,
  // It is thrown up quickly, hangs, and drops onto the hat from this high.
  APEX = 1.8,
  DROP = 3.6,
  // Beside his head it is drawn this much smaller, and it is itself again before it comes down.
  SMALL = 0.72,
  GLOW = 0.1

export class Tofu implements TofuPart {
  loaded = Promise.resolve()
  root = new T.Group()
  body: T.Mesh<T.BufferGeometry, T.Material>
  // The chef, for the ending.
  target?: { brow(): Spot; crown(): Spot }
  readonly debris: Debris
  private uniforms = {
    bend: { value: 0 },
    foot: { value: -HALF_H },
    glow: { value: GLOW },
    // 1 while it flies through the dark at the end, when it all but shines by itself.
    shine: { value: 0 },
    lean: { value: 0 },
    line: { value: through.line },
    tint: { value: through.color },
  }
  private specks: Specks
  private shown?: Polygon
  // The outline drawn: what the blades have left of the taller block.
  private skin: Polygon = []
  // Cut since the last frame, and not yet dropped back onto the board by the rules.
  private fell = false
  private settled = 0
  private wasHit = 0
  private foot = -HALF_H
  private mid: Point = { x: 0, y: 0 }
  private x = 0
  private front = 31.5
  private seen = 0
  private speed = 0
  // Springs: sideways lean, height, and a quicker ripple through the middle.
  private lean = 0
  private leanSpeed = 0
  private tall = 0
  private tallSpeed = 0
  private bend = 0
  private bendSpeed = 0
  private sink = 0
  private sinkSpeed = 0
  private gone = false
  private bonked = false
  private landed = false
  private from = new T.Vector3()
  private hit = new T.Vector3()
  private at = new T.Vector3()
  private offset = new T.Vector3()
  private aim = new T.Quaternion()
  private spin = new T.Quaternion()
  private crown = new T.Vector3()
  private sway = 0
  constructor(private scene: T.Scene) {
    this.specks = specks(scene)
    this.body = new T.Mesh(new T.BufferGeometry(), bean(true, this.uniforms))
    this.body.castShadow = true
    this.body.matrixAutoUpdate = false
    this.body.frustumCulled = false
    this.root.add(this.body)
    scene.add(this.root)
    this.debris = new Debris(
      scene,
      bean(false, { ...this.uniforms, glow: { value: GLOW * 0.8 }, shine: { value: 0 } }),
    )
  }
  configure(tier: Tier) {
    this.debris.mesh.castShadow = this.body.castShadow = tier !== 'low'
  }
  reset() {
    this.debris.reset()
    this.shown = undefined
    this.fell = false
    this.settled = this.x = this.speed = this.seen = this.wasHit = this.sway = 0
    this.lean =
      this.leanSpeed =
      this.tall =
      this.tallSpeed =
      this.bend =
      this.bendSpeed =
      this.sink =
      this.sinkSpeed =
        0
    this.gone = this.bonked = this.landed = false
    this.uniforms.shine.value = 0
    this.body.visible = true
    this.root.quaternion.identity()
    this.root.scale.setScalar(1)
  }
  // Is this side of the outline still the block's own skin?
  private fresh(p: Polygon) {
    const shift = this.settled
    return (i: number) => {
      const a = p[i],
        b = p[(i + 1) % p.length]
      const on = (n: number, m: number, at: number) => Math.abs(n - at) < 1e-6 && Math.abs(m - at) < 1e-6
      return !(
        on(a.x, b.x, HALF_W) ||
        on(a.x, b.x, -HALF_W) ||
        on(a.y + shift, b.y + shift, HALF_H + EXTRA) ||
        on(a.y + shift, b.y + shift, -HALF_H)
      )
    }
  }
  chip(p: Polygon, x: number, side: number, line: Line) {
    const z = this.front - DEPTH / 2,
      tilt = Math.hypot(1, line.slope)
    const halves = cut(this.skin, line, { x, y: HALF_H })
    if (halves) {
      // The rules decide which half stays.
      const same = halves.side === side
      this.skin = same ? halves.kept : halves.chip
      p = same ? halves.chip : halves.kept
      this.fell = true
    }
    this.spray(p, x, side, line)
    // Only the net cuts dead straight, and it leaves dice.
    if (line.flat || line.slope === 0) return this.dice(p, x, z)
    const piece = this.debris.add(p, x, HALF_H, z, DEPTH, this.fresh(p), false)
    // The blade throws it clear of the cut and carries it a little way along.
    const under = side * line.slope > 0,
      kick = (under ? 2.5 : 1.5) * (0.85 + 0.3 * Math.random())
    piece.vx = (side * kick) / tilt + this.speed * 0.25
    piece.vy = (-side * line.slope * kick) / tilt + (under ? 1.5 : 0)
    piece.vz = 0.7 + 0.6 * Math.random()
    piece.w = -side * (under ? 2.6 : 1.1) * (0.8 + 0.4 * Math.random())
  }
  private dice(p: Polygon, x: number, z: number) {
    const cell = 0.425
    let strips: Polygon[] = [p]
    for (const flat of [false, true])
      for (let k = -4; k <= 4; k++) {
        const line = flat
          ? { offset: k * cell, slope: 0, flat }
          : { offset: x + this.mid.x + (k + 0.5) * cell, slope: 0 }
        strips = strips.flatMap((s) => {
          const halves = cut(s, line, { x, y: HALF_H })
          return halves ? [halves.kept, halves.chip] : [s]
        })
      }
    for (const s of strips) {
      if (area(s) < 0.004) continue
      const c = center(s)
      for (const layer of [-1, 1]) {
        const d = this.debris.add(s, x, HALF_H, z + (layer * DEPTH) / 4, DEPTH / 2, this.fresh(s), true)
        d.vx = (c.x - this.mid.x) * 2.4 + (Math.random() - 0.5) * 1.6
        d.vy = 0.6 + Math.random() * 2.2
        d.vz = layer * (0.25 + 0.5 * Math.random()) + 0.3
        d.w = (Math.random() - 0.5) * 7
        d.yaw = (Math.random() - 0.5) * 0.5
      }
    }
  }
  // Wet crumbs along the cut.
  private spray(p: Polygon, x: number, side: number, line: Line) {
    let low = Infinity,
      high = -Infinity
    for (const v of p) {
      const off = line.flat
        ? HALF_H + v.y - line.offset
        : x + v.x - line.slope * (HALF_H + v.y) - line.offset
      if (Math.abs(off) > 1e-5) continue
      const along = line.flat ? x + v.x : HALF_H + v.y
      low = Math.min(low, along)
      high = Math.max(high, along)
    }
    if (high < low) return
    const count = line.flat || line.slope === 0 ? 7 : 20
    for (let i = 0; i < count; i++) {
      const t = low + (high - low) * Math.random(),
        px = line.flat ? t : line.offset + line.slope * t,
        py = line.flat ? line.offset : t
      const out = (Math.random() * 1.5 - 0.35) * side
      this.specks.throw(
        crumb,
        px,
        Math.max(0.05, py),
        this.front - DEPTH * Math.random() + 0.1,
        out * 1.9,
        0.4 + Math.random() * 2.3,
        0.3 + Math.random() * 1.9,
        0.35 + 0.75 * Math.random() ** 2,
      )
    }
  }
  // The last piece goes to pieces: a tight heap of cubes, together about as much as was left, in a
  // cloud of drops.
  private burst(p: Polygon, x: number) {
    const c = center(p),
      z = this.front - DEPTH / 2,
      count = 22,
      half = Math.cbrt((area(p) * DEPTH * 1.25) / count) / 2
    for (let i = 0; i < count; i++) {
      const s = half * (0.7 + 0.6 * Math.random()),
        skew = 0.25 * s * Math.random()
      const cube = [
        { x: -s, y: -s },
        { x: s + skew, y: -s * 0.95 },
        { x: s, y: s },
        { x: -s * 0.95, y: s + skew },
      ]
      const layer = (i % 4) - 1.5,
        across = (Math.random() - 0.5) * half * 5.5,
        up = Math.max(s * 1.5, HALF_H + c.y + (Math.random() - 0.35) * half * 9)
      const d = this.debris.add(
        cube,
        x + c.x + across,
        up,
        z + layer * half * 2.1,
        s * 2,
        () => true,
        true,
      )
      d.vx = across * 0.6 + (Math.random() - 0.5) * (i % 8 ? 0.3 : 2.2)
      d.vy = 0.3 + Math.random() * 1.5
      d.vz = (Math.random() - 0.4) * 0.3
      d.w = (Math.random() - 0.5) * 7
      d.a = Math.random() * 3
      d.yaw = (Math.random() - 0.5) * 1.5
    }
    for (let i = 0; i < 120; i++) {
      const way = Math.random() * Math.PI * 2,
        power = 1 + 6 * Math.random()
      this.specks.throw(
        spray,
        x + c.x + Math.cos(way) * 0.2,
        HALF_H + c.y * 0.5,
        z + Math.sin(way) * 0.2,
        Math.cos(way) * power,
        0.5 + 5 * Math.random(),
        Math.sin(way) * power * 0.5,
        0.25 + 0.95 * Math.random() ** 3,
      )
    }
  }

  update(f: Frame) {
    const { g, dt } = f
    this.specks.update(f)
    this.front = f.front
    if (this.shown !== g.poly) this.reshape(g.poly)
    // Every blade that lands shakes it, a hit much harder than a near miss.
    const landed = g.hits + g.dodged
    if (landed > this.seen && g.mode !== 'won') {
      const hard = g.hits && this.sink === 0 && this.wasHit !== g.hits
      this.wasHit = g.hits
      this.leanSpeed += (Math.random() < 0.5 ? -1 : 1) * (hard ? 3.4 : 0.9)
      this.tallSpeed -= hard ? 2.6 : 0.7
      this.bendSpeed += (Math.random() - 0.5) * (hard ? 9 : 3)
    }
    this.seen = landed
    const speed = g.mode === 'playing' || g.mode === 'paused' ? g.speed : 0
    this.wobble(dt, speed)
    this.x = f.x
    this.root.position.set(f.x, HALF_H + this.sink, f.front)
    if (g.mode === 'lost' && !this.gone) {
      this.gone = true
      this.body.visible = false
      this.burst(g.poly, g.x)
    }
    const { debris } = this,
      { block } = debris
    block.z = f.front - DEPTH / 2
    block.y = HALF_H
    block.x = g.x
    if (this.gone || f.end >= ENDING.leap) block.n = 0
    else if (block.n) block.place()
    if (dt > 0) debris.step(dt, speed, f.front + 12)
    debris.draw()
    if (g.mode === 'won') this.ending(f)
    else {
      this.root.quaternion.identity()
      this.root.scale.setScalar(1)
    }
    this.deform()
  }
  private reshape(p: Polygon) {
    const low = lowest(p)
    if (this.fell) {
      // Once cut off underneath, what is left falls back down to the board.
      const fallen = lowest(this.skin) - low
      if (fallen > 1e-6) {
        this.sink = fallen
        this.sinkSpeed = 0
        this.settled += fallen
        this.skin = this.skin.map((v) => ({ x: v.x, y: v.y - fallen }))
      }
    } else {
      this.settled = 0
      this.skin = area(p) > FULL - 1e-9 ? tall() : p
    }
    this.shown = p
    this.fell = false
    this.foot = this.uniforms.foot.value = low
    this.mid = center(p)
    this.body.geometry.dispose()
    this.body.geometry = slab(this.skin, DEPTH, this.fresh(this.skin))
    const { block } = this.debris
    block.n = Math.min(CORNERS, p.length)
    for (let i = 0; i < block.n; i++) {
      block.px[i] = p[i].x
      block.py[i] = p[i].y
    }
    block.a = 0
    block.light = block.turn = 0
    block.depth = DEPTH
    block.still = true
  }
  private wobble(dt: number, speed: number) {
    const count = Math.ceil(dt * 240 - 1e-6),
      h = dt / Math.max(1, count)
    // Pulled along by its foot, the top stays behind.
    this.leanSpeed -= (speed - this.speed) * 0.26
    this.bendSpeed -= (speed - this.speed) * 0.5
    this.speed = speed
    for (let i = 0; i < count; i++) {
      this.leanSpeed += (-820 * (this.lean + speed * 0.006) - 8.5 * this.leanSpeed) * h
      this.lean = clamp(this.lean + this.leanSpeed * h, -0.15, 0.15)
      this.tallSpeed += (-1050 * this.tall - 9 * this.tallSpeed) * h
      this.tall = clamp(this.tall + this.tallSpeed * h, -0.4, 0.35)
      this.bendSpeed += (-2600 * this.bend - 11 * this.bendSpeed) * h
      this.bend = clamp(this.bend + this.bendSpeed * h, -0.06, 0.06)
      if (this.sink > 0) {
        this.sinkSpeed += GRAVITY * h
        this.sink -= this.sinkSpeed * h
        if (this.sink <= 0) {
          this.sink = 0
          this.tallSpeed -= this.sinkSpeed * 1.1
        }
      }
    }
  }
  // Shear and squash about the foot, so the foot never slips or lifts.
  private deform() {
    const y = 1 + this.tall,
      w = 1 - this.tall * 0.45
    this.uniforms.bend.value = this.bend
    this.uniforms.lean.value = this.lean
    this.body.matrix.set(
      w,
      this.lean,
      0,
      -this.lean * this.foot + this.mid.x * (1 - w),
      0,
      y,
      0,
      this.foot * (1 - y),
      0,
      0,
      w,
      (-DEPTH / 2) * (1 - w),
      0,
      0,
      0,
      1,
    )
    this.body.matrixWorldNeedsUpdate = true
  }

  // Put the middle of the block at `p`, turned by the root's rotation.
  private centre(p: T.Vector3) {
    const { root, offset, mid } = this
    offset
      .set(mid.x, mid.y, -DEPTH / 2)
      .multiply(root.scale)
      .applyQuaternion(root.quaternion)
    root.position.copy(p).sub(offset)
  }
  private ending(f: Frame) {
    const t = f.end,
      { root, at, hit, from, aim, spin, mid } = this
    const brow = this.target?.brow() ?? [0, 5.5, -1.5],
      crown = this.target?.crown() ?? [0, 3.6, -1.9]
    const off = ENDING.leap + CROUCH
    root.quaternion.identity()
    root.scale.setScalar(
      1 - (1 - SMALL) * smooth(off, off + 0.3, t) * (1 - smooth(ENDING.bonk + 0.2, APEX, t)),
    )
    if (t < ENDING.leap) return
    if (t < off) {
      this.tall = -0.34 * smooth(ENDING.leap, off, t)
      this.tallSpeed = 0
      return
    }
    from.set(f.x + mid.x, HALF_H + mid.y, f.front - DEPTH / 2)
    this.strike(brow)
    this.uniforms.shine.value =
      smooth(off, off + 0.2, t) * (1 - smooth(ENDING.bonk + 0.3, ENDING.perch, t))
    if (t <= ENDING.bonk) {
      if (t - f.dt < off) this.tallSpeed = 5
      const time = ENDING.bonk - off,
        s = (t - off) / time
      this.arc(from, hit, s, time, LEAP_PULL)
      root.quaternion.slerp(aim, smooth(0, 1, s))
      this.centre(at)
      if (t < ENDING.bonk) return
    }
    if (!this.bonked) {
      this.bonked = true
      this.splash(brow)
      this.tallSpeed = -3.4
      this.bendSpeed = 3
    }
    if (t <= ENDING.bonk) return
    // Its lowest edge comes down on the hat; a pointed piece stands on its point, over the middle.
    const perch = this.perch(crown)
    if (t < ENDING.perch) {
      const s = (t - ENDING.bonk) / (ENDING.perch - ENDING.bonk),
        rise = Math.min(1, (t - ENDING.bonk) / (APEX - ENDING.bonk)),
        fall = Math.max(0, (t - APEX) / (ENDING.perch - APEX)),
        top = perch.y + DROP
      at.lerpVectors(hit, perch, s)
      at.y = hit.y + (top - hit.y) * (1 - (1 - rise) ** 2) - DROP * fall * fall
      // By the time it hangs up there it has righted itself.
      root.quaternion.copy(aim).slerp(spin.identity(), smooth(0, 1, rise))
      this.centre(at)
      return
    }
    if (!this.landed) {
      this.landed = true
      this.tallSpeed = -5.2
      this.leanSpeed = 1.1
      this.crown.set(...crown)
    }
    // From here the head carries it, and it lags a little behind every sway.
    const moved = f.dt > 0 ? (crown[0] - this.crown.x) / f.dt : 0
    this.leanSpeed -= (moved - this.sway) * 0.5
    this.sway = moved
    this.crown.set(...crown)
    this.centre(perch)
  }
  // Ballistic flight from one point to another in `time` seconds; `s` runs 0…1.
  private arc(a: T.Vector3, b: T.Vector3, s: number, time: number, pull: number) {
    this.at.lerpVectors(a, b, s)
    this.at.y += 0.5 * pull * time * time * s * (1 - s)
  }
  private perched = new T.Vector3()
  private perch(crown: Spot) {
    const { mid, foot } = this
    let sum = 0,
      count = 0
    for (const v of this.shown!)
      if (v.y < foot + 0.02) {
        sum += v.x
        count++
      }
    const lean = mid.x - sum / count
    return this.perched.set(crown[0] + lean * 0.5, crown[1] + mid.y - foot, crown[2])
  }
  // How it meets the brow: which corner leads, the turn that brings it there, and where the middle is.
  private strike(brow: Spot) {
    const { mid, offset, hit, aim, spin } = this
    let best = -Infinity
    for (const v of this.skin) {
      const score = v.y - mid.y + 0.25 * Math.abs(v.x - mid.x)
      if (score > best) {
        best = score
        offset.set(v.x - mid.x, v.y - mid.y, -DEPTH / 2)
      }
    }
    const reach = offset.length()
    aim.setFromUnitVectors(offset.divideScalar(reach), TOWARDS)
    // Rolled over on its way up, so that the camera at the side looks onto three of its faces.
    aim.premultiply(spin.setFromAxisAngle(TOWARDS, ROLL))
    hit.set(...brow).addScaledVector(TOWARDS, -reach * SMALL)
  }
  private splash(brow: Spot) {
    // A few crumbs break off right where they touch, and hang there while time stands still.
    for (let i = 0; i < 16; i++)
      this.specks.throw(
        crumb,
        brow[0] + 0.1 + 0.35 * Math.random(),
        brow[1] + (Math.random() - 0.25) * 0.75,
        brow[2] - 0.05 + 0.5 * Math.random() ** 1.5,
        (Math.random() - 0.3) * 3,
        1 + 2.6 * Math.random(),
        0.6 + 2.4 * Math.random(),
        0.5 + 0.55 * Math.random() ** 2,
      )
    // Then the drops, mostly tiny. They burst out to both sides, as wide as the whole picture.
    const near = () => (Math.random() - 0.5) * 0.3
    for (let i = 0; i < 230; i++)
      this.specks.throw(
        droplet,
        brow[0] + near(),
        brow[1] + near(),
        brow[2] + 0.1 + near(),
        (i % 2 ? 1 : -1) * (1.5 + 11 * Math.random() ** 1.4),
        0.2 + 7 * Math.random(),
        8.5 * Math.random() - 3,
        i % 11 ? 0.25 + 0.3 * Math.random() ** 2 : 0.6 + 0.5 * Math.random(),
        0.005 + 0.02 * Math.random(),
      )
    // Some only run down and drip past his chin.
    for (let i = 0; i < 30; i++)
      this.specks.throw(
        drip,
        brow[0] + near() * 2,
        brow[1] - 0.2 + near(),
        brow[2] + 0.15,
        near() * 5,
        -3 * Math.random(),
        0.3 + 1.2 * Math.random(),
        0.2 + 0.3 * Math.random() ** 2,
        0.01 + 0.08 * Math.random(),
      )
  }
}
// From the middle of the block towards the brow as they meet.
const TOWARDS = new T.Vector3(-0.25, 0.25, -0.93).normalize(),
  ROLL = 0.3
