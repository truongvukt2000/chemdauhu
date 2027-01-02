import * as T from 'three'
import type { Frame } from './frame'

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n))
export const smooth = (a: number, b: number, n: number) => {
  const t = clamp((n - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const DEG = Math.PI / 180

// The end of a winning run, in seconds after the finish line.
export const ENDING = {
  shock: 0.08,
  side: 0.53,
  leap: 0.42,
  bonk: 1.15,
  freeze: 0.09,
  swing: [1.6, 2.12],
  perch: 2.25,
  panel: 3.1,
  // Losing: crumbs, then the soup, then the panel.
  soup: 1.35,
  served: 2.7,
} as const
// Time stands still for a moment when the corner lands.
export const warp = (end: number) =>
  end < ENDING.bonk ? end : Math.max(ENDING.bonk, end - ENDING.freeze)

type Shot = {
  x: number
  y: number
  z: number
  pitch: number
  yaw: number
  roll: number
  fov: number
  near: number
}
const mix = (a: Shot, b: Shot, t: number): Shot => {
  const out = { ...a }
  for (const k of Object.keys(a) as (keyof Shot)[]) out[k] = a[k] + (b[k] - a[k]) * t
  return out
}
export class Director {
  camera = new T.PerspectiveCamera(36, 2, 0.2, 90)
  // 0…1, for the lens: colour fringes on a hit.
  fringe = 0
  private x = 0
  private kick = 0
  private lastHit = -9
  private menu = 1
  private shot?: Shot
  private bonked = false
  reset(menu: boolean) {
    this.x = 0
    this.bonked = false
    this.kick = this.fringe = 0
    if (menu) this.menu = 1
  }
  hit(power: number, lens = true) {
    this.kick = Math.max(this.kick, power)
    if (lens) this.fringe = Math.max(this.fringe, power)
  }
  // Narrow screens open the lens until the board and both edges of it fit.
  private lens(aspect: number, half: number) {
    return Math.max(35.9, (2 * Math.atan(half / aspect)) / DEG)
  }
  private play(f: Frame, aspect: number): Shot {
    const { g } = f
    // Past the finish it moves in a little and looks up at him.
    const shock = g.mode === 'won' ? smooth(0, 0.3, f.end) : 0
    return {
      x: 0.22 * this.x,
      y: 4.2,
      z: f.front + 11.6 - 0.4 * shock,
      pitch: -(5.46 - 0.75 * shock) * DEG,
      yaw: -Math.atan((0.18 * this.x) / 11.6),
      roll: 0,
      fov: this.lens(aspect, 0.235),
      near: 0.2,
    }
  }
  private title(f: Frame, aspect: number): Shot {
    const narrow = smooth(1.25, 0.7, aspect)
    const drift = f.reduced ? 0 : Math.sin(f.time * 0.23)
    return {
      x: 1.17 * (1 - narrow) + 0.07 * drift,
      y: 3.1 + 0.5 * narrow,
      z: f.front + 10.5 + 1.5 * narrow,
      pitch: -(2.4 + 2 * narrow) * DEG,
      yaw: 0.7 * DEG,
      roll: 0,
      fov: this.lens(aspect, 0.235),
      near: 0.2,
    }
  }
  private side(f: Frame, aspect: number): Shot {
    const t = clamp((f.end - ENDING.side) / 1.2)
    const back = aspect < 1 ? 3.5 : 0
    return {
      x: 11.5 + back,
      y: 5.6 + 0.3 * t,
      // On a tall screen his head would snap back out of the picture.
      z: -0.7 - 0.2 * t - (aspect < 1 ? 1.3 * smooth(ENDING.bonk, ENDING.bonk + 0.15, f.end) : 0),
      pitch: 0.5 * DEG,
      yaw: 90 * DEG,
      roll: 0,
      fov: this.lens(aspect, 0.25),
      // The right wall stands between this camera and the chef; start drawing just behind it.
      near: 6.5 + back,
    }
  }
  private low(aspect: number): Shot {
    // The panel covers the right of a wide screen and the bottom of a tall one.
    const tall = aspect < 1
    return {
      x: tall ? 1.1 : 2.3,
      y: tall ? 4.6 : 4.1,
      z: tall ? 15 : 13.1,
      pitch: -(tall ? 17 : 8.6) * DEG,
      yaw: (tall ? 3 : 3.9) * DEG,
      roll: 0,
      fov: this.lens(aspect, 0.24),
      near: 0.2,
    }
  }
  update(f: Frame, aspect: number) {
    const { g } = f
    const real = f.dt
    this.x += (f.x - this.x) * (1 - Math.exp(-real * 9))
    this.menu = g.mode === 'menu' ? 1 : Math.max(0, this.menu - real / 0.85)
    let shot = this.play(f, aspect)
    if (this.menu > 0) shot = mix(shot, this.title(f, aspect), smooth(0, 1, this.menu))
    if (g.mode === 'won' && f.end >= ENDING.side) {
      if (!this.bonked && f.end >= ENDING.bonk - 0.02) {
        this.bonked = true
        this.hit(0.7)
      }
      const [from, to] = ENDING.swing
      const t = smooth(from, to, f.end)
      shot = this.side(f, aspect)
      if (t > 0) {
        // Swing round the chef on an arc rather than straight through the board.
        const low = this.low(aspect)
        shot = mix(shot, low, t)
        const bow = Math.sin(Math.PI * t) * 3.2
        shot.x += bow
        shot.z += bow
      }
    }
    this.kick *= Math.exp(-real * 7)
    this.fringe *= Math.exp(-real * 5.5)
    if (this.fringe < 0.002) this.fringe = 0
    const shake = f.reduced ? 0 : this.kick
    const wob = (n: number) => Math.sin(f.time * 61 + n * 2.4) * Math.sin(f.time * 37 + n * 5.1)
    const { camera } = this
    camera.position.set(shot.x + wob(0) * shake * 0.2, shot.y + wob(1) * shake * 0.16, shot.z)
    camera.rotation.set(
      shot.pitch + wob(2) * shake * 0.012,
      shot.yaw + wob(3) * shake * 0.01,
      shot.roll + wob(4) * shake * 0.02,
      'YXZ',
    )
    if (camera.fov !== shot.fov || camera.aspect !== aspect || camera.near !== shot.near) {
      camera.fov = shot.fov
      camera.near = shot.near
      camera.aspect = aspect
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    this.shot = shot
  }
  // World x on the tofu's front plane under a screen position from -1 to 1.
  at(ndc: number, front: number) {
    const s = this.shot
    if (!s) return 0
    const half = Math.tan((this.camera.fov * DEG) / 2) * this.camera.aspect
    return s.x + Math.tan(Math.atan(ndc * half) - s.yaw) * (s.z - front)
  }
}
