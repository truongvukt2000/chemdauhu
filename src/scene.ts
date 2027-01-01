import * as T from 'three'
import { batch, ball, bowl, box, grain, group, mesh, onion, shadow, sparkle } from './art'
import { Chef } from './chef'
import { Tofu } from './tofu'
import { Game } from './game'
import { center } from './cut'
import type { Attack } from './attacks'
import { Marker, guide } from './telegraph'
import { Track } from './track'

export class World {
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(40, 1, 0.05, 100)
  tofu = new Tofu(this.scene)
  chef = new Chef(this.scene)
  stage = group(this.scene)
  board = group(this.stage)
  floor = group(this.stage)
  props = group(this.stage)
  garnish = group(this.stage)
  loss = group(this.scene)
  track = new Track(this.board)
  pad = guide(this.scene)
  marks = Array.from({ length: 4 }, () => new Marker(this.scene))
  stars = sparkle(this.scene)
  wood = grain(true)
  shade = shadow(this.scene, 0, -1.115, 0, 3.65, 2.59, 0.75)
  time = 0
  impact = -10
  hit = -10
  last?: Attack
  width = 0
  height = 0
  unitsPerPixel = 0.01
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
    const s = this.scene
    s.add(new T.HemisphereLight(0xfff6fc, 0xffcccc, 1.61))
    const key = new T.DirectionalLight(0xfff9ec, 1.84)
    key.position.set(-5, 7, 4)
    const rim = new T.DirectionalLight(0xffae54, 2.1)
    rim.position.set(4, 5, -5)
    s.add(key, rim)
    const fill = new T.DirectionalLight(0xfff5ff, 0.515)
    fill.position.set(1, 3, 8)
    s.add(fill)
    const material = new T.MeshPhongMaterial({ map: this.wood, specular: 0x32190d, shininess: 18 })
    const dark = new T.MeshPhongMaterial({ map: grain(false), specular: 0x332111, shininess: 26 })
    box(this.floor, 0x492119, 70, 0.5, 24, 0, -0.64, 4)
    const counter = mesh(this.floor, new T.PlaneGeometry(70, 24), dark, 0, -0.368, 4)
    counter.rotation.x = -Math.PI / 2
    dark.map!.wrapS = T.RepeatWrapping
    dark.map!.repeat.set(7, 2)
    box(this.board, 0xa64c25, 9.16, 0.42, 14, 0, -0.23, 0, 0.15)
    const top = mesh(this.board, new T.PlaneGeometry(8.95, 13.87), material, 0, 0, 0)
    top.rotation.x = -Math.PI / 2
    this.wood.repeat.y = 1.5
    shadow(this.board, 0, 0.006, -6.83, 14, 4, 0.51)
    shadow(this.board, 0, 0.006, 5.3, 23, 6.9, 0.375)
    for (const dir of [-1, 1]) {
      box(this.board, 0xffbd64, 0.063, 0.035, 13.75, 4.432 * dir, 0, 0, 0.015)
      box(this.board, 0x914022, 0.026, 0.014, 13.73, 4.31 * dir, 0, 0)
      shadow(this.floor, 4.5 * dir, -0.364, 0, 2.3, 23)
    }
    const left = bowl(this.props, -5.68, -0.36, -2.12, 1.14, true)
    left.scale.y = 0.9
    const right = bowl(this.props, 5.84, -0.36, -2.72, 1.25)
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4
      const bean = group(right, Math.cos(a) * 0.36, 0.69 + Math.sin(i * 7) * 0.18, Math.sin(a) * 0.35)
      bean.rotation.set(0.33 * Math.sin(i), a + 0.94, 0.4 * Math.cos(i))
      for (let j = -1; j <= 1; j++)
        ball(bean, i % 2 ? 0x5ba936 : 0x9ace38, 0.2, 0.151, 0.147, j * 0.268, j === 0 ? -0.04 : 0, 0)
      ball(bean, i % 2 ? 0x5ba936 : 0x9ace38, 0.56, 0.094, 0.137, 0, 0, 0)
    }
    for (const dir of [-1, 1]) {
      const stick = group(this.props, dir * 5.74, -0.303, 0.94)
      shadow(stick, 0.113, -0.05, 0, 0.78, 5.8, 0.76)
      stick.rotation.y = dir * 0.34
      for (let i = 0; i < 2; i++) {
        const obj = group(stick, i * 0.23, 0, 0)
        obj.rotation.y = (i - 0.5) * 0.08
        box(obj, 0xad1417, 0.105, 0.1, 3.8, 0, 0, 0, 0.04)
        for (const z of [1.32, 1.42, 1.72]) box(obj, 0xffbd48, 0.11, 0.11, 0.05, 0, 0, z)
      }
    }
    for (let i = 0; i < 15; i++) {
      const dir = i % 2 ? 1 : -1
      const x = (1.61 + Math.abs(Math.sin(i * 3.786)) * 2.21) * dir,
        z = -2.74 + ((i * 1.791) % 5.33)
      onion(this.garnish, x, 0.041, z, i).scale.multiplyScalar(1.15)
    }
    for (let i = 0; i < 42; i++) {
      const x = (i % 2 ? 1 : -1) * (1.28 + 2.75 * Math.abs(Math.sin(i * 14.12)))
      const z = Math.cos(i * 8.21) * 2.77
      ball(this.garnish, i % 3 ? 0xffefbc : 0x422128, 0.032, 0.022, 0.064, x, 0.024, z).rotation.y =
        i * 7.5
    }
    this.props.children.forEach((child) => batch(child as T.Group))
    batch(this.garnish)
    bowl(this.loss, 0, -0.8, 0, 1.29)
    for (let i = 0; i < 19; i++) {
      box(
        this.loss,
        0xffedce,
        0.31,
        0.247,
        0.269,
        0.81 * Math.sin(i * 5),
        -0.04 + Math.sin(i * 3) * 0.159,
        0.643 * Math.cos(i * 7),
        0.029,
      ).rotation.set(i, i * 0.72, i / 0.457)
    }
  }
  reset() {
    this.time = 0
    this.tofu.reset()
    this.last = undefined
    this.impact = this.hit = -10
  }
  draw(game: Game, dt: number, reduced: boolean) {
    const menu = game.mode === 'menu',
      end = game.mode === 'won' || game.mode === 'lost'
    const paused = game.mode === 'paused'
    if (paused) dt = 0
    this.time += dt
    const t = this.time,
      anim = reduced ? 0 : t
    const w = innerWidth,
      h = innerHeight,
      aspect = w / h
    if (this.width !== w || this.height !== h) {
      this.width = w
      this.height = h
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, aspect < 0.8 ? 1.75 : 1.5))
      this.renderer.setSize(w, h, false)
    }
    const camera = this.camera
    const close = menu || end
    const view = close ? Math.max(7.8, 3.94 / aspect) : Math.max(7.7, 10.54 / aspect)
    const dist = view * 1.34,
      pitch = close ? 0.268 : 0.406
    const mobile = Math.max(0, Math.min(1, (1.19 - aspect) / 0.7))
    camera.aspect = aspect
    camera.fov = T.MathUtils.radToDeg(2 * Math.atan(view / (2 * dist)))
    camera.position.set(0, Math.sin(pitch) * dist, Math.cos(pitch) * dist)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
    camera.projectionMatrix.elements[9] = menu ? -0.022 : end ? -0.137 : 0.25
    const hitAge = t - this.hit
    if (!close && !reduced && hitAge < 0.19)
      camera.projectionMatrix.elements[8] = 0.009 * Math.sin(hitAge * 93) * (1 - hitAge / 0.19)
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    this.unitsPerPixel = (view * aspect) / w
    this.stage.position.y = menu ? -1.13 : -0.8
    this.floor.scale.z = close ? 1 : 1 + mobile * 0.59
    this.board.scale.z = close ? 1 : 1 + mobile * 0.25
    this.board.scale.x = close ? Math.min(0.99, Math.max(0.84, view * aspect * 0.074)) : 1
    for (const prop of this.props.children) {
      const side = Math.sign(prop.position.x)
      prop.position.x =
        side * (4.46 * this.board.scale.x + (prop.position.z > 0 ? 1.34 : side < 0 ? 1.18 : 1.33))
    }
    this.garnish.visible = menu
    this.garnish.scale.x = this.board.scale.x
    this.shade.visible = menu
    this.loss.visible = game.mode === 'lost'
    this.chef.root.visible = !close
    this.chef.root.position.set(0, -0.89, -6.87)
    this.chef.root.scale.setScalar(1.03 + mobile * 0.61)
    this.wood.offset.y = close ? 0 : ((game.elapsed * 5 * 1.5) / 13.87 / this.board.scale.z) % 1
    this.track.update(game.elapsed, !close, this.board.scale.z)
    this.pad.visible = !!game.attack && game.level === 'easy'
    if (game.attack) this.pad.position.x = game.attack.safe + center(game.poly).x
    const a = game.attack
    if (a) this.last = a
    const progress = a ? (game.tick - a.start) / (a.impact - a.start) : 0
    const flash = Math.max(0, 1 - (t - this.impact) / 0.21)
    this.chef.update(anim, game.x, progress, Math.sin(flash * Math.PI))
    this.marks.forEach((m, i) =>
      m.update(
        close ? undefined : (a ?? (flash > 0.3 ? this.last : undefined)),
        i,
        progress,
        reduced ? 0 : flash,
      ),
    )
    this.tofu.update(game, dt, anim, t - this.hit < 0.58, reduced)
    this.stars.forEach((s, i) => {
      s.visible = menu || game.mode === 'won'
      const q = 0.5 + Math.sin(anim * 3.6 + i * 1.97) * 0.5
      s.scale.setScalar(0.085 + q * (i % 3 ? 0.217 : 0.416))
    })
    this.renderer.render(this.scene, camera)
  }
}
