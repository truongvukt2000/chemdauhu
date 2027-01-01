import * as T from 'three'
import { box, flat, group, mesh, texture } from './art'
import { HALF_H, DEPTH } from './cut'
import type { Attack } from './attacks'

const red = flat(0xff153e)
const markerTexture = texture(128, 256, (c) => {
  c.beginPath()
  c.moveTo(64, 241)
  c.lineTo(15, 171)
  c.lineTo(113, 171)
  c.fillStyle = '#ff1b33'
  c.lineWidth = 7
  c.strokeStyle = '#741527'
  c.closePath()
  c.stroke()
  c.fill()
  c.fillStyle = '#fff4b2'
  c.fillRect(58, 184, 12, 22)
  c.fillRect(58, 212, 12, 9)
})
const pathTexture = texture(256, 512, (c) => {
  const a = c.createLinearGradient(0, 0, 256, 0)
  a.addColorStop(0, '#ff251100')
  a.addColorStop(0.5, '#ff3c16cc')
  a.addColorStop(1, '#ff251100')
  c.fillStyle = a
  c.fillRect(0, 0, 256, 512)
  c.fillStyle = '#f82827'
  c.fillRect(116, 0, 24, 512)
  c.fillStyle = '#ffffb6'
  for (let i = 0; i < 6; i++) c.fillRect(124, i * 88, 8, 52)
})
const guideTexture = texture(256, 256, (c) => {
  c.fillStyle = '#1ed39a66'
  c.fillRect(0, 0, 256, 256)
  c.strokeStyle = '#b9ffcf'
  c.lineWidth = 9
  c.strokeRect(4, 4, 248, 248)
  c.strokeStyle = '#fff8dd'
  c.lineWidth = 13
  c.lineJoin = 'round'
  for (let i = 0; i < 2; i++) {
    c.beginPath()
    c.moveTo(84, 124 + i * 62)
    c.lineTo(128, 68 + i * 62)
    c.lineTo(172, 124 + i * 62)
    c.stroke()
  }
})
export function guide(scene: T.Scene) {
  const pad = mesh(
    scene,
    new T.PlaneGeometry(1.96, 2.77),
    new T.MeshBasicMaterial({ map: guideTexture, transparent: true, depthWrite: false }),
    0,
    -0.786,
    0,
  )
  pad.rotation.x = -Math.PI / 2
  return pad
}

export class Marker {
  root = new T.Group()
  front = group(this.root)
  core = flat(0xfff3bc)
  glow = new T.MeshBasicMaterial({
    color: 0xff153a,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  })
  sheet = new T.MeshBasicMaterial({
    color: 0xff1038,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: T.DoubleSide,
  })
  tip = mesh(
    this.front,
    new T.PlaneGeometry(0.49, 0.98),
    new T.MeshBasicMaterial({ map: markerTexture, transparent: true, depthWrite: false }),
  )
  path = mesh(
    this.root,
    new T.PlaneGeometry(0.95, 3.85),
    new T.MeshBasicMaterial({ map: pathTexture, transparent: true, depthWrite: false }),
  )
  tracer = box(this.front, this.core, 0.128, 1, 0.025, 0, 0, 0.03)
  constructor(scene: T.Scene) {
    scene.add(this.root)
    this.front.position.z = DEPTH / 2 + 0.068
    box(this.front, this.sheet, 0.064, 1, 1.58, 0, 0, -0.79)
    box(this.front, this.glow, 0.223, 1, 0.015, 0, 0, 0)
    box(this.front, red, 0.075, 1, 0.018, 0, 0, 0.009)
    box(this.front, this.core, 0.018, 1, 0.02, 0, 0, 0.012)
    this.path.rotation.x = -Math.PI / 2
  }
  update(a: Attack | undefined, i: number, progress: number, slash: number) {
    const l = a?.lines[i]
    this.root.visible = !!l
    if (!l) return
    const h = 2.17
    this.front.position.set(l.offset + l.slope * (h / 2 - HALF_H), h / 2 - HALF_H, DEPTH / 2 + 0.068)
    this.front.rotation.z = -Math.atan(l.slope)
    this.front.scale.y = h * Math.hypot(1, l.slope)
    this.glow.opacity = slash ? 0.85 : 0.18 + progress * 0.29
    this.sheet.opacity = slash ? 0.45 : 0.07 + progress * 0.12
    this.core.color.set(slash ? 0xffffff : 0xffeda2)
    this.tip.position.set(0, 0.5 + 0.45 / this.front.scale.y, 0.049)
    this.tip.scale.y = 1 / this.front.scale.y
    const len = slash ? 1 : Math.max(0.001, progress)
    this.tracer.position.y = 0.5 - len / 2
    this.tracer.scale.set(slash ? 1.63 : 0.4 + progress * 0.36, len, 1)
    this.path.position.set(l.offset - l.slope * HALF_H, -HALF_H + 0.013, -0.46)
  }
}
