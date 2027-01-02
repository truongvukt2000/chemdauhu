import * as T from 'three'
import { Blades } from './blades'
import { Chef } from './chef'
import { Director, warp } from './director'
import { HZ, LIMIT } from './attacks'
import type { Frame, Part } from './frame'
import type { Event, Game } from './game'
import { Kitchen } from './kitchen'
import { frontAt } from './layout'
import { Lighting } from './light'
import { Post } from './post'
import { resolveTier, type Tier } from './quality'
import type { Prefs } from './storage'
import { Tofu } from './tofu'

// Owns the 3D picture: one scene, its parts, the camera and the film.
export class World {
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  director = new Director()
  post: Post
  lighting: Lighting
  kitchen: Kitchen
  chef: Chef
  blades: Blades
  tofu: Tofu
  tier?: Tier
  width = 0
  height = 0
  density = 0
  frame?: Frame
  private time = 0
  private end = -1
  private shown = -1
  constructor(
    canvas: HTMLCanvasElement,
    private prefs: Prefs,
    context: WebGL2RenderingContext,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, context, antialias: true })
    // One picture takes several passes; count them together.
    this.renderer.info.autoReset = false
    this.post = new Post(this.renderer)
    this.lighting = new Lighting(this.scene, this.renderer)
    this.kitchen = new Kitchen(this.scene, this.renderer)
    this.chef = new Chef(this.scene)
    this.tofu = new Tofu(this.scene)
    this.blades = new Blades(this.scene)
    // At the end the tofu leaps at the chef, wherever his head happens to be.
    this.tofu.target = this.chef
  }
  get parts(): Part[] {
    return [this.kitchen, this.chef, this.tofu, this.blades]
  }
  get loaded() {
    return Promise.all(this.parts.map((p) => p.loaded))
  }
  get camera() {
    return this.director.camera
  }
  reset(g: Game) {
    this.end = this.shown = -1
    this.director.reset(g.mode === 'menu')
    for (const p of this.parts) p.reset()
  }
  // The rules report; the picture reacts.
  event(e: Event) {
    if (e.type === 'hit' || e.type === 'dodge') {
      const hit = e.type === 'hit'
      this.kitchen.impact(e.attack)
      this.blades.impact(e.attack, hit)
      this.director.hit(hit ? 1 : e.attack.kind === 'final' ? 0.35 : e.attack.red ? 0.12 : 0.04, hit)
    }
  }
  // False when the window, its pixel density or the wanted quality has changed since the last frame.
  get settled() {
    return (
      this.width === innerWidth &&
      this.height === innerHeight &&
      this.density === devicePixelRatio &&
      this.tier === resolveTier(this.prefs.graphics)
    )
  }
  private resize() {
    if (this.settled) return
    const tier = resolveTier(this.prefs.graphics)
    this.density = devicePixelRatio
    this.width = innerWidth
    this.height = innerHeight
    if (this.tier !== tier) {
      this.tier = tier
      this.lighting.configure(tier)
      for (const p of this.parts) p.configure(tier)
    }
    // Cap by pixels as well as by ratio: a 4K window must not cost four times a laptop's.
    const limit = { low: 1, medium: 1.5, high: 2 }[tier],
      budget = { low: 1.1e6, medium: 2.1e6, high: 4.2e6 }[tier]
    const ratio = Math.min(devicePixelRatio, limit, Math.sqrt(budget / (innerWidth * innerHeight)))
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(innerWidth, innerHeight)
    const size = this.renderer.getDrawingBufferSize(new T.Vector2())
    this.post.configure(tier, size.x, size.y, ratio)
  }
  // `ahead` is how far real time has run past the last rule step, in ticks. `blind` keeps everything
  // moving without drawing, while something else covers the picture.
  draw(g: Game, real: number, ahead: number, blind = false, hold = 0) {
    this.resize()
    const over = g.mode === 'won' || g.mode === 'lost'
    if (g.mode === 'paused') real = 0
    let end = -1,
      dt = real
    if (over) {
      this.end = this.end < 0 ? 0 : this.end + real
      end = g.mode === 'won' ? warp(this.end) : this.end
      dt = this.shown < 0 ? real : Math.max(0, end - this.shown)
      this.shown = end
    } else this.end = this.shown = -1
    this.time += dt
    const running = g.mode === 'playing' || g.mode === 'paused'
    const tick = running ? g.tick + ahead : g.tick
    const f: Frame = (this.frame = {
      g,
      dt,
      time: this.time,
      tick,
      x: running ? Math.max(-LIMIT, Math.min(LIMIT, g.x + (g.speed * ahead) / HZ)) : g.x,
      hold,
      front: frontAt(tick),
      end,
      tier: this.tier!,
      reduced: this.prefs.reduced,
    })
    this.lighting.follow(f)
    for (const p of this.parts) p.update(f)
    this.director.update(f, this.width / this.height)
    if (blind) return
    this.renderer.info.reset()
    this.post.render(this.scene, this.camera, f.reduced ? 0 : this.director.fringe, this.time)
  }
  // Compile every shader before the first visible frame.
  async warm(g: Game) {
    this.resize()
    this.draw(g, 0, 0)
    // Programs differ between the film target and the screen, so compile for the one in use.
    this.renderer.setRenderTarget(this.post.target ?? null)
    const ready = this.renderer.compileAsync(this.scene, this.camera)
    this.renderer.setRenderTarget(null)
    await ready
  }
  // Render targets that are drawn only once do not come back by themselves with a lost context.
  restore() {
    this.lighting.bake()
  }
  // Where a pointer at this screen x wants the tofu to stand.
  point(clientX: number) {
    return this.director.at((clientX / innerWidth) * 2 - 1, this.frame?.front ?? 31.5)
  }
}
