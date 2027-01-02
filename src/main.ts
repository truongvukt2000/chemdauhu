import { AudioFX } from './audio'
import { HZ } from './attacks'
import { Clock, Game } from './game'
import { Input } from './input'
import { Governor } from './quality'
import { World } from './scene'
import { load } from './storage'
import './style.css'
import { UI } from './ui'

const HOLD = 0.9
const canvas = document.querySelector('canvas')!
const g = new Game(),
  clock = new Clock(),
  prefs = load()
// fault() is the plain script in index.html. It shows both languages and a retry button.
declare global {
  interface Window {
    fault(kind?: 'webgl' | 'context' | 'load' | 'slow' | 'crash'): void
  }
}
function createWorld() {
  // getContext can return null or throw, and the renderer itself can fail on a broken driver.
  try {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      powerPreference: 'high-performance',
    })
    if (gl) return new World(canvas, prefs, gl)
  } catch (error) {
    console.error(error)
  }
}
async function boot() {
  let contextLost = false,
    onLost = () => {},
    onRestored = () => {}
  // Listen before the models arrive: the context can also go missing during loading.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    contextLost = true
    onLost()
    window.fault('context')
  })
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false
    onRestored()
    window.fault()
  })
  const made = createWorld()
  if (!made) return window.fault('webgl')
  const world = made
  g.reset(0, 0, true)
  await world.loaded
  const audio = new AudioFX(prefs)
  // Building the sounds blocks the page for a moment: better now than at the first click.
  audio.prepare()
  if (!contextLost) await world.warm(g)

  let last = performance.now(),
    frozen = false,
    stale = false,
    // A breath between Continue and the next blade.
    held = 0
  const begin = () => {
    world.reset(g)
    input.reset()
    clock.remainder = 0
    last = performance.now()
    frozen = false
    held = 0
  }
  const ui = new UI(g, prefs, audio, {
    run(seed, from) {
      g.reset(seed, from)
      begin()
    },
    menu() {
      g.reset(0, 0, true)
      begin()
    },
  })
  const input = new Input(
    canvas,
    () => g.mode === 'playing',
    () => g.x,
    (clientX) => world.point(clientX),
    () => {
      // Escape must not resume a run nobody can see.
      if (contextLost) return
      input.reset()
      last = performance.now()
      ui.pause()
    },
  )
  g.chip = (...args) => world.tofu.chip(...args)
  g.event = (e) => {
    world.event(e)
    audio.event(e)
  }
  const hold = () => {
    input.reset()
    if (g.mode === 'playing') ui.pause()
  }
  // Nobody steers once another window has the keyboard.
  window.addEventListener('blur', hold)
  onLost = hold
  onRestored = () => {
    last = performance.now()
    frozen = false
    stale = true
  }
  document.addEventListener('visibilitychange', () => {
    last = performance.now()
    if (document.hidden) hold()
  })
  function update(dt: number) {
    if (contextLost) return
    if (stale) {
      // Only now has the renderer itself recovered.
      world.restore()
      stale = false
    }
    if (!(frozen && g.mode === 'paused' && world.settled)) {
      if (frozen && g.mode === 'playing') {
        held = HOLD
        input.resume()
      }
      frozen = g.mode === 'paused'
      if (g.mode === 'playing') {
        if (held > 0) {
          held = Math.max(0, held - dt)
          dt = 0
        }
        clock.advance(dt, () => g.step(input.move))
      }
      world.draw(g, dt, frozen || g.mode === 'playing' ? clock.remainder : 0, ui.covered, held)
    }
    audio.update(world.frame!)
    ui.update(world.frame!)
  }
  const governor = new Governor()
  function frame(t: number) {
    governor.sample(
      document.hidden || g.mode === 'paused' ? Infinity : t - last,
      prefs.graphics,
      g.mode === 'playing',
    )
    try {
      update(Math.max(0, Math.min(0.25, (t - last) / 1000)))
    } catch (error) {
      // Without this the loop would end silently and leave a frozen picture.
      console.error(error)
      window.fault('crash')
      return
    }
    // A click handled since this frame was due may have set a later start.
    last = Math.max(last, t)
    requestAnimationFrame(frame)
  }

  if (import.meta.env.MODE === 'e2e') {
    Object.assign(window, {
      world,
      game: g,
      probe: () => ({
        mode: g.mode,
        tick: g.tick,
        x: g.x,
        seed: g.seed,
        percent: g.percent,
        left: g.left,
        stage: g.stage,
        hits: g.hits,
        dodged: g.dodged,
        route: g.route(),
        poly: g.poly,
        attacks: g.attacks.map((a) => ({ ...a })),
        end: world.frame?.end,
        front: world.frame?.front,
        tier: world.tier,
        dpr: world.renderer.getPixelRatio(),
        camera: world.camera.position.toArray(),
        fov: world.camera.fov,
        calls: world.renderer.info.render.calls,
        triangles: world.renderer.info.render.triangles,
        geometries: world.renderer.info.memory.geometries,
        textures: world.renderer.info.memory.textures,
      }),
      // Play to a moment with perfect dodging, drawing every 1/60 s so motion and effects are real.
      // `seconds` is play time; anything past 60 runs into the ending.
      jump: (seconds: number, { seed = 1, from = 0, dodge = true, step = 1 / 60 } = {}) => {
        g.reset(seed, from)
        begin()
        const count = Math.round((seconds - from * 10) / step)
        for (let i = 0; i < count; i++) {
          if (g.mode === 'playing') {
            clock.advance(step, () => g.step(dodge ? { axis: 0, target: g.route() } : { axis: 0 }))
            world.draw(g, step, g.mode === 'playing' ? clock.remainder : 0, i < count - 1)
          } else world.draw(g, step, 0, i < count - 1)
        }
        audio.update(world.frame!)
        ui.update(world.frame!)
        return { mode: g.mode, x: g.x, percent: g.percent }
      },
    })
  }
  if (import.meta.env.MODE === 'e2e' && location.search.includes('manual')) {
    Object.assign(window, { advance: update, HZ })
    update(0)
  } else {
    update(0)
    last = performance.now()
    requestAnimationFrame(frame)
  }
  if (!contextLost) window.fault()
}

void boot().catch((error) => {
  console.error(error)
  window.fault('load')
})
