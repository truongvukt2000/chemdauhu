import * as T from 'three'
import { ball, box, flat, group, mesh, onion, shadow, tube } from './art'
import { center, DEPTH, FULL, area, type Polygon } from './cut'
import { extrude } from './mesh'
import type { Game } from './game'

const ink = flat(0x351b22),
  white = flat(0xffffff),
  blush = flat(0xff8e82)
const ivory = new T.MeshPhongMaterial({
  color: 0xfff9df,
  emissive: 0x352b20,
  specular: 0x383125,
  shininess: 28,
})
const red = 0xe82622

// Inscribe an axis-aligned copy of the face within all surviving half planes.
function faceScale(p: Polygon) {
  const c = center(p)
  let k = 1
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length],
      nx = b.y - a.y,
      ny = a.x - b.x
    k = Math.min(k, ((a.x - c.x) * nx + (a.y - c.y) * ny) / (0.7 * Math.abs(nx) + 0.39 * Math.abs(ny)))
  })
  return k
}
export class Tofu {
  root = new T.Group()
  hero = group(this.root)
  face = group(this.root, 0, 0, DEPTH / 2 + 0.003)
  body = mesh(this.root, new T.BufferGeometry(), ivory)
  smile = group(this.face)
  pain = group(this.face)
  eyes = group(this.face)
  legs = group(this.hero)
  tails = group(this.hero, -0.85, 0.47, -0.27)
  shade = shadow(this.root, 0, -1.15, 0, 3.1, 2.6, 0.75)
  poly?: Polygon
  pieces: { m: T.Mesh; v: number; age: number }[] = []
  constructor(private scene: T.Scene) {
    scene.add(this.root)
    const h = this.hero
    box(h, ivory, 1.8, 1.6, DEPTH, 0, 0, 0, 0.16)
    const band = box(h, red, 1.838, 0.265, DEPTH + 0.036, 0, 0.505, 0, 0.105)
    band.rotation.z = 0.045
    const ribbon = box(h, red, 1.82, 0.19, DEPTH + 0.05, 0, 0.5, 0, 0.068)
    ribbon.rotation.z = 0.045
    ball(h, red, 0.15, 0.15, 0.16, -0.87, 0.463, -0.26)
    for (const i of [-1, 1]) {
      const tail = group(this.tails)
      tail.rotation.z = i * 0.33 - 0.16
      const s = new T.Shape()
      s.moveTo(0, 0.11)
      s.bezierCurveTo(-0.3, 0.04, -0.5, 0.26, -0.95, 0.11)
      s.lineTo(-0.78, 0.015)
      s.lineTo(-0.96, -0.12)
      s.bezierCurveTo(-0.58, 0.025, -0.35, -0.21, 0, -0.09)
      const m = mesh(tail, new T.ExtrudeGeometry(s, { depth: 0.029, bevelEnabled: false }), red)
      m.scale.x = i === 1 ? 0.85 : 1
      ball(h, ivory, 0.16, 0.24, 0.169, i * 0.932, -0.26, 0.27).rotation.z = i * 0.75
      const foot = ball(this.legs, ivory, 0.2, 0.159, 0.25, i * 0.46, -0.81, 0.19 * i)
      foot.rotation.x = i * 0.6
      ball(this.eyes, ink, 0.081, 0.125, 0.036, i * 0.359, 0.025, 0.015)
      ball(this.eyes, white, 0.023, 0.029, 0.01, i * 0.359 - 0.021, 0.077, 0.05)
      ball(this.face, blush, 0.118, 0.056, 0.014, i * 0.475, -0.118, 0.009)
      tube(this.pain, ink, 0.023, [
        [i * 0.43, 0.12, 0.02],
        [i * 0.31, 0.045, 0.02],
        [i * 0.43, -0.025, 0.02],
      ])
      for (let j = 0; j < 2; j++)
        ball(
          this.face,
          flat(0xffc1aa),
          0.011,
          0.024,
          0.007,
          i * 0.48 + j * 0.047 - 0.025,
          -0.116,
          0.026,
        ).rotation.z = -0.35
    }
    for (let i = 0; i < 3; i++)
      onion(
        h,
        0.18 * i - 0.11,
        0.839 + (i === 1 ? 0.07 : 0),
        i === 1 ? -0.06 : 0.05,
        i,
      ).scale.multiplyScalar(1.18)
    const mouth = new T.Shape()
    mouth.moveTo(-0.142, -0.049)
    mouth.bezierCurveTo(-0.14, -0.012, 0.143, -0.012, 0.142, -0.049)
    mouth.bezierCurveTo(0.13, -0.274, -0.13, -0.274, -0.142, -0.049)
    mesh(this.smile, new T.ShapeGeometry(mouth), ink, 0, 0, 0.02)
    ball(this.smile, flat(0xff655b), 0.082, 0.033, 0.006, 0, -0.149, 0.026)
    tube(this.pain, ink, 0.021, [
      [-0.12, -0.16, 0.03],
      [0, -0.085, 0.03],
      [0.12, -0.16, 0.03],
    ])
  }
  chip(p: Polygon, x: number, side: number) {
    const c = center(p),
      geo = extrude(p)
    geo.translate(-c.x, -c.y, 0)
    const m = mesh(this.scene, geo, ivory, x + c.x, c.y, 0)
    this.pieces.push({ m, v: side * (2.6 + Math.abs(c.x)), age: 0 })
    if (this.pieces.length > 12) this.removePiece(0)
  }
  removePiece(i: number) {
    const { m } = this.pieces.splice(i, 1)[0]
    m.removeFromParent()
    m.geometry.dispose()
  }
  reset() {
    while (this.pieces.length) this.removePiece(0)
  }
  update(game: Game, dt: number, t: number, ouch: boolean, reduce: boolean) {
    const menu = game.mode === 'menu',
      end = game.mode === 'won' || game.mode === 'lost',
      lost = game.mode === 'lost'
    const p = game.poly
    if (this.poly !== p) {
      this.poly = p
      this.body.geometry.dispose()
      this.body.geometry = extrude(p)
      const c = center(p)
      this.face.position.set(c.x, c.y - (menu ? 0.1 : 0), DEPTH / 2 + 0.005)
      this.face.scale.setScalar(menu ? 1.12 : faceScale(p))
      this.shade.scale.set(3.2 * Math.sqrt(area(p) / FULL), 2.6, 1)
      this.shade.position.x = c.x
    }
    this.hero.visible = menu
    this.body.visible = !menu
    this.shade.visible = !menu && !lost
    this.shade.position.y = -0.795
    this.root.position.set(end ? 0 : game.x, 0, 0)
    this.root.rotation.set(0, 0, 0)
    this.root.scale.setScalar(1)
    if (menu) {
      this.root.position.y = 0.03 + Math.sin(t * 4) * 0.055
      this.root.rotation.set(-0.03, 0.26 + 0.04 * Math.sin(t * 2), -0.105 + 0.04 * Math.sin(4 * t))
      this.tails.rotation.z = Math.sin(t * 7) * 0.105
      this.legs.children.forEach((leg, i) => {
        leg.position.z = (i ? 1 : -1) * (0.2 + Math.sin(t * 7) * 0.38)
        leg.position.y = -0.86 + (i ? 1 : -1) * Math.cos(t * 7) * 0.062
      })
      this.root.scale.y = 1 + Math.sin(t * 4) * 0.024
    }
    if (end) {
      const c = center(p)
      this.root.rotation.y = Math.sin(t * 1.7) * 0.26
      this.root.position.set(
        -c.x * Math.cos(this.root.rotation.y),
        lost ? 0.37 - c.y : 0,
        c.x * Math.sin(this.root.rotation.y),
      )
    }
    this.pain.visible = ouch || lost
    this.smile.visible = this.eyes.visible = !this.pain.visible
    this.eyes.scale.y = t % 3.5 > 3.38 ? 0.09 : 1
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const a = this.pieces[i],
        age = (a.age += dt)
      a.m.position.x += dt * a.v * (reduce ? 0.38 : 1)
      a.m.position.z += dt * 3
      a.m.position.y += (3 - 13 * age) * dt
      a.m.rotation.z -= a.v * dt
      a.m.rotation.x += dt * 3.5
      a.m.scale.setScalar(Math.min(1, Math.max(0, (0.94 - age) * 3)))
      if (age >= 0.94) this.removePiece(i)
    }
  }
}
