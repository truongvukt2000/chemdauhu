import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
export type Paint = number | T.Material
const paints = new Map<number, T.Material>(),
  shapes = new Map<string, T.BufferGeometry>()
export function paint(color: Paint) {
  if (typeof color !== 'number') return color
  if (!paints.has(color))
    paints.set(color, new T.MeshPhongMaterial({ color, shininess: 18, specular: 0x171310 }))
  return paints.get(color)!
}
export function flat(color: number) {
  return new T.MeshBasicMaterial({ color })
}
export function group(parent: T.Object3D, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
export function mesh(parent: T.Object3D, geometry: T.BufferGeometry, color: Paint, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geometry, paint(color))
  m.position.set(x, y, z)
  parent.add(m)
  return m
}
function shape(key: string, make: () => T.BufferGeometry) {
  if (!shapes.has(key)) shapes.set(key, make())
  return shapes.get(key)!
}
export function box(
  parent: T.Object3D,
  c: Paint,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  r = 0,
) {
  return mesh(
    parent,
    shape('b' + [w, h, d, r], () =>
      r ? new RoundedBoxGeometry(w, h, d, 3, r) : new T.BoxGeometry(w, h, d),
    ),
    c,
    x,
    y,
    z,
  )
}
const sphere = new T.SphereGeometry(1, 24, 16)
const smallSphere = new T.SphereGeometry(1, 12, 8)
export function ball(
  parent: T.Object3D,
  c: Paint,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
) {
  const m = mesh(parent, Math.max(w, h, d) < 0.24 ? smallSphere : sphere, c, x, y, z)
  m.scale.set(w, h, d)
  return m
}
export function ring(
  parent: T.Object3D,
  c: Paint,
  r: number,
  t: number,
  x: number,
  y: number,
  z: number,
) {
  const m = mesh(
    parent,
    shape('r' + [r, t], () => new T.TorusGeometry(r, t, 8, r < 0.2 ? 16 : 40)),
    c,
    x,
    y,
    z,
  )
  m.rotation.x = Math.PI / 2
  return m
}
export function tube(parent: T.Object3D, c: Paint, r: number, coords: number[][]) {
  return mesh(
    parent,
    new T.TubeGeometry(new T.CatmullRomCurve3(coords.map((a) => new T.Vector3(...a))), 16, r, 8),
    c,
  )
}
export function texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  return tex
}
const blob = texture(128, 128, (c) => {
  const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, '#fff')
  grad.addColorStop(0.36, '#ffffffac')
  grad.addColorStop(1, '#ffffff00')
  c.fillStyle = grad
  c.fillRect(0, 0, 128, 128)
})
const quad = new T.PlaneGeometry()
const shadows = new Map<number, T.MeshBasicMaterial>()
export function shadow(
  parent: T.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  opacity = 0.6,
) {
  if (!shadows.has(opacity))
    shadows.set(
      opacity,
      new T.MeshBasicMaterial({
        map: blob,
        color: 0x36111a,
        transparent: true,
        depthWrite: false,
        opacity,
      }),
    )
  const m = mesh(parent, quad, shadows.get(opacity)!, x, y, z)
  m.rotation.x = -Math.PI / 2
  m.scale.set(w, h, 1)
  return m
}
export function sparkle(parent: T.Object3D) {
  const mat = new T.SpriteMaterial({
    map: texture(128, 128, (c) => {
      const glow = c.createRadialGradient(64, 64, 0, 64, 64, 64)
      glow.addColorStop(0, '#ffdf59')
      glow.addColorStop(1, '#ff9e0900')
      c.fillStyle = glow
      c.fillRect(0, 0, 128, 128)
      c.beginPath()
      c.moveTo(64, 0)
      c.quadraticCurveTo(68, 59, 110, 64)
      c.quadraticCurveTo(68, 68, 64, 128)
      c.quadraticCurveTo(60, 68, 18, 64)
      c.quadraticCurveTo(60, 59, 64, 0)
      c.fillStyle = '#fff5a9'
      c.fill()
    }),
    transparent: true,
    depthWrite: false,
  })
  return Array.from({ length: 12 }, (_, i) => {
    const s = new T.Sprite(mat)
    s.position.set(
      (i % 2 ? 1 : -1) * (1.25 + ((i * 1.2) % 2.1)),
      Math.sin(i * 4) * 0.94 + 0.18,
      Math.cos(i * 6.9),
    )
    parent.add(s)
    return s
  })
}
export function grain(light: boolean) {
  let seed = 51
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const map = texture(1024, 1024, (c) => {
    c.fillStyle = light ? '#d69359' : '#702d21'
    c.fillRect(0, 0, 1024, 1024)
    for (let i = 0; i < 9; i++) {
      c.fillStyle = 'rgba(109,27,15,' + rnd() * 0.13 + ')'
      c.fillRect(114 * i, 0, 114, 1024)
      c.fillStyle = light ? '#a344221e' : '#481e227c'
      c.fillRect(i * 114, 0, light ? 1 : 3, 1024)
    }
    for (let i = 0; i < 2400; i++) {
      const x = rnd() * 1024,
        y = rnd() * 1300 - 300,
        len = 20 + rnd() * 390
      c.strokeStyle = rnd() < 0.5 ? '#742212' : '#ffe18e'
      c.lineWidth = rnd() * 4 + 0.2
      c.globalAlpha = 0.03 + rnd() * (light ? 0.105 : 0.25)
      c.beginPath()
      c.moveTo(x, y)
      c.bezierCurveTo(x + rnd() * 15 - 7, y + len * 0.36, x + rnd() * 10 - 5, y + len * 0.68, x, y + len)
      c.stroke()
    }
    for (let i = 0; i < 170; i++) {
      const x = rnd() * 1024,
        y = rnd() * 1024
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(x + rnd() * 120 - 60, y + rnd() * 130 - 65)
      c.lineWidth = rnd() * 2
      c.strokeStyle = '#823514'
      c.stroke()
    }
  })
  map.wrapT = T.RepeatWrapping
  map.anisotropy = 4
  return map
}
export function bowl(parent: T.Object3D, x: number, y: number, z: number, r: number, sauce = false) {
  const g = group(parent, x, y, z)
  g.scale.setScalar(r)
  const points = [
    [0, 0],
    [0.43, 0],
    [0.44, 0.1],
    [0.61, 0.16],
    [0.81, 0.32],
    [0.95, 0.54],
    [1, 0.72],
    [0.99, 0.76],
    [0.92, 0.75],
    [0.86, 0.56],
    [0.76, 0.39],
    [0.54, 0.25],
    [0, 0.21],
  ]
  const body = mesh(
    g,
    new T.LatheGeometry(
      points.map(([a, b]) => new T.Vector2(a, b)),
      48,
    ),
    0xfff6db,
  )
  body.material.side = T.DoubleSide
  ring(g, 0x254273, 0.97, 0.036, 0, 0.753, 0)
  ring(g, 0x254273, 0.94, 0.024, 0, 0.51, 0)
  ring(g, 0x254273, 0.89, 0.014, 0, 0.43, 0)
  if (sauce) {
    ball(g, 0x44121a, 0.895, 0.038, 0.895, 0, 0.6, 0)
    tube(g, 0xffb878, 0.014, [
      [-0.67, 0.637, -0.16],
      [-0.54, 0.644, -0.43],
      [-0.21, 0.634, -0.641],
    ])
    for (let i = 0; i < 5; i++)
      ball(
        g,
        0xffdd97,
        0.021,
        0.008,
        0.04,
        Math.sin(3.6 * i) * 0.52,
        0.641,
        Math.cos(i * 3.78) * 0.46,
      ).rotation.y = i * 2.1
  }
  for (let i = 0; i < 18; i++) {
    const a = (i * Math.PI) / 9
    const petal = ball(g, 0x254273, 0.042, 0.089, 0.021, Math.sin(a) * 0.805, 0.332, Math.cos(a) * 0.805)
    petal.rotation.order = 'YXZ'
    petal.rotation.y = a
    petal.rotation.x = 0.76
  }
  shadow(g, 0, 0.01, 0, 2.9, 2.6)
  return g
}
export function onion(g: T.Object3D, x: number, y: number, z: number, i: number) {
  const a = group(g, x, y, z)
  a.rotation.y = i * 4
  const c = i % 2 ? 0x64b520 : 0x399435
  ring(a, c, 0.109, 0.03, 0, 0, 0)
  ring(a, i % 2 ? 0xa3cf2e : 0x77c741, 0.109, 0.028, 0, 0.035, 0)
  a.scale.z = 0.73
  shadow(a, 0, -0.03, 0, 0.42, 0.42)
  return a
}

// Only freeze repeated static meshes. Animated parts stay independent.
export function batch(root: T.Group) {
  root.updateWorldMatrix(true, true)
  const inverse = root.matrixWorld.clone().invert()
  const buckets = new Map<string, T.Mesh[]>()
  root.traverse((obj) => {
    if (!(obj instanceof T.Mesh) || obj instanceof T.InstancedMesh || Array.isArray(obj.material)) return
    const key = obj.geometry.uuid + obj.material.uuid
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(obj)
  })
  for (const list of buckets.values()) {
    if (list.length < 2) continue
    const instances = new T.InstancedMesh(list[0].geometry, list[0].material, list.length)
    list.forEach((obj, i) => {
      instances.setMatrixAt(i, new T.Matrix4().multiplyMatrices(inverse, obj.matrixWorld))
      obj.removeFromParent()
    })
    root.add(instances)
  }
}
