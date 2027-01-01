import * as T from 'three'
import { ball, box, flat, group, mesh, tube } from './art'

const skin = 0xffad73,
  jacket = 0xfff3e8,
  black = 0x231725,
  band = 0xe22e22
export class Chef {
  root = new T.Group()
  head = group(this.root, 0, 1.82, 0)
  arm = group(this.root, -1.36, 1, 0.4)
  eyes = group(this.head, 0, 0, 0)
  constructor(scene: T.Scene) {
    scene.add(this.root)
    ball(this.root, jacket, 1.44, 1.53, 0.88, 0, 0.02, 0)
    box(this.root, 0x24345b, 0.22, 1.89, 0.14, 0, 0.02, 0.87, 0.065).rotation.z = -0.47
    const h = this.head
    ball(h, black, 1.31, 1.22, 1.07, 0, 0.18, -0.16)
    box(h, skin, 2.49, 2.18, 2.03, 0, 0, 0, 0.87)
    box(h, band, 2.65, 0.47, 2.16, 0, 0.63, 0, 0.22)
    box(h, jacket, 2.55, 0.6, 2.04, 0, 1.012, 0, 0.18)
    for (let j = -2; j <= 2; j++)
      ball(h, jacket, 0.65, 0.68, 0.88, j * 0.478, 1.48 + Math.cos(j * 1.54) * 0.137, 0)
    ball(h, skin, 0.19, 0.134, 0.16, 0, -0.22, 1.035)
    for (const i of [-1, 1]) {
      ball(h, skin, 0.25, 0.33, 0.26, i * 1.22, -0.24, 0)
      ball(h, 0xff6951, 0.195, 0.096, 0.055, i * 0.766, -0.326, 0.897)
      ball(this.eyes, black, 0.094, 0.145, 0.063, i * 0.465, -0.122, 1.005)
      ball(this.eyes, flat(0xffffff), 0.027, 0.027, 0.016, i * 0.465 - 0.02, -0.071, 1.06)
      box(h, black, 0.761, 0.167, 0.155, 0.48 * i, 0.127, 0.999, 0.076).rotation.z = i * 0.342
      ball(h, black, 0.33, 0.126, 0.13, i * 0.238, -0.43, 0.99).rotation.z = -i * 0.3
      tube(h, black, 0.061, [
        [i * 0.24, -0.434, 1],
        [i * 0.476, -0.475, 0.996],
        [i * 0.631, -0.419, 0.99],
      ])
    }
    ball(this.root, jacket, 0.573, 0.84, 0.571, 1.2, 0.46, 0.39).rotation.z = 0.6
    ball(this.root, skin, 0.42, 0.4, 0.44, 1.515, 0.33, 0.927)
    const a = this.arm
    ball(a, jacket, 0.46, 0.79, 0.46, 0.126, -0.29, 0).rotation.z = 0.36
    const knife = group(a, 0, 0.37, 0.67)
    box(knife, 0x361a1b, 0.22, 1.42, 0.23, 0, 0.18, 0, 0.064)
    box(knife, 0xffac43, 0.26, 0.12, 0.26, 0, 0.8, 0, 0.03)
    const blade = new T.MeshPhongMaterial({
      color: 0xb7dbf4,
      emissive: 0x173657,
      shininess: 45,
      specular: 0xffffff,
    })
    box(knife, blade, 0.898, 1.97, 0.135, 0.33, 1.834, 0, 0.06)
    box(knife, 0xffffff, 0.163, 1.939, 0.066, 0.804, 1.83, 0.004, 0.03)
    ball(knife, 0x243559, 0.088, 0.088, 0.016, 0.064, 2.603, 0.068)
    ball(knife, skin, 0.39, 0.389, 0.403, 0, 0.251, 0.087)
    ball(knife, skin, 0.178, 0.25, 0.164, 0.212, 0.33, 0.34).rotation.z = 0.7
  }
  update(t: number, x: number, wind: number, strike: number) {
    this.head.rotation.y = x * 0.083
    this.head.rotation.x = 0.16 + wind * 0.121 - strike * 0.15
    this.head.rotation.z = 0.051 * Math.sin(t * 2)
    this.head.position.y = 1.82 + 0.044 * Math.sin(t * 3) - 0.32 * strike
    this.arm.rotation.z = 0.44 + 0.34 * wind - 1.514 * strike
    this.arm.rotation.x = 0.17 + 0.1 * Math.sin(t * 3) - 0.46 * wind + 1.28 * strike
    this.arm.position.y = 0.86 + 0.59 * wind - 0.5 * strike
    this.eyes.scale.y = t % 4 > 3.87 ? 0.1 : 1
  }
}
