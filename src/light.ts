import * as T from 'three'
import { ENDING, smooth } from './director'
import type { Frame } from './frame'
import { CHEF_Z } from './layout'
import type { Tier } from './quality'

// Live lights only touch what moves: the chef, the tofu and loose pieces. The kitchen itself carries
// baked light (see src/kitchen.ts).
function room() {
  // A dark room with the kitchen's real light sources, for reflections on steel, glaze and skin.
  const scene = new T.Scene()
  scene.background = new T.Color(0x0b0a09)
  const panel = (color: number, power: number, w: number, h: number, at: [number, number, number]) => {
    const m = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide }),
    )
    m.position.set(...at)
    m.lookAt(0, 0, 0)
    scene.add(m)
  }
  panel(0xffe9cc, 16, 1.2, 9, [0, 7, 3])
  panel(0xffd9a8, 9, 5, 0.7, [0, 4, -8])
  panel(0xffc98c, 2.2, 7, 2.4, [0, -4, 5])
  panel(0x9fb6d8, 1.1, 2, 6, [-9, 1, 1])
  panel(0xffc27d, 1.3, 2, 6, [9, 1, -1])
  return scene
}
export class Lighting {
  tier?: Tier
  key = new T.DirectionalLight(0xffe3c6, 0.95)
  fill = new T.HemisphereLight(0xffeedd, 0x93745c, 0.84)
  rim = new T.SpotLight(0xffd2a0, 260, 16, 0.9, 0.8, 2)
  // Cold light from the left in play; for the picture from the side it moves round to the camera.
  cool = new T.DirectionalLight(0x9db8e6, 0.35)
  constructor(
    readonly scene: T.Scene,
    readonly renderer: T.WebGLRenderer,
  ) {
    scene.background = new T.Color(0x020202)
    scene.environmentIntensity = 0.5
    this.bake()
    renderer.shadowMap.type = T.PCFShadowMap
    const { key, rim, cool } = this
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 8, bottom: -7, near: 1, far: 40 })
    key.shadow.normalBias = 0.03
    key.shadow.bias = -0.0004
    rim.position.set(0, 9, CHEF_Z - 6)
    rim.target.position.set(0, 4, CHEF_Z)
    scene.add(key, key.target, this.fill, rim, rim.target, cool)
  }
  bake() {
    const pmrem = new T.PMREMGenerator(this.renderer)
    this.scene.environment?.dispose()
    this.scene.environment = pmrem.fromScene(room(), 0.03, 0.1, 40).texture
    pmrem.dispose()
  }
  // The shadow box rides between the tofu and the chef; near the end it holds both.
  follow({ front, end, g }: Frame) {
    const side =
      g.mode === 'won'
        ? smooth(ENDING.side - 0.01, ENDING.side, end) * (1 - smooth(...ENDING.swing, end))
        : 0
    this.cool.position.set(-8 + 18 * side, 5 + 4 * side, -6 + 7 * side)
    this.cool.intensity = 0.35 + 1.9 * side
    // Down at the edge of the board his face would sink into the dark.
    this.fill.intensity = 0.84 + (g.mode === 'won' ? 0.22 * smooth(...ENDING.swing, end) : 0)
    const z = Math.max(-1, Math.min(front - 2, 1.5))
    this.key.target.position.set(0, 1.5, z)
    this.key.position.set(-4, 13, z + 11)
  }
  configure(tier: Tier) {
    if (this.tier === tier) return
    this.tier = tier
    const size = tier === 'high' ? 2048 : 1024
    this.key.shadow.mapSize.set(size, size)
    this.key.shadow.radius = size / 400
    this.key.shadow.map?.dispose()
    this.key.shadow.map = null
    this.key.castShadow = this.renderer.shadowMap.enabled = tier !== 'low'
  }
}
