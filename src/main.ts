import '@fontsource/lilita-one/latin-400.css'
import '@fontsource/baloo-2/latin-800.css'
import '@fontsource/baloo-2/vietnamese-800.css'
import '@fontsource/be-vietnam-pro/latin-700.css'
import '@fontsource/be-vietnam-pro/vietnamese-700.css'
import './style.css'
import { Game, Clock } from './game'
import { Input } from './input'
import { World } from './scene'
import { AudioFX } from './audio'
import { UI } from './ui'
import { load } from './storage'

const canvas = document.querySelector('canvas')!
const g = new Game(),
  clock = new Clock(),
  prefs = load()
const audio = new AudioFX(prefs),
  world = new World(canvas)
let last = performance.now()
const input = new Input(
  canvas,
  () => g.mode === 'playing',
  () => g.x,
  () => world.unitsPerPixel,
  () => {
    input.reset()
    last = performance.now()
    ui.pause()
  },
)
const ui = new UI(g, prefs, audio, () => {
  world.reset()
  input.reset()
  last = performance.now()
  clock.remainder = 0
})
g.chip = (...args) => world.tofu.chip(...args)
g.event = (e) => {
  audio.sound(e)
  if (e === 'hit' || e === 'dodge') {
    world.impact = world.time
    if (e === 'hit') world.hit = world.time
    ui.notify(e === 'hit')
  }
  if (e === 'won' || e === 'lost') ui.finish()
}
window.addEventListener('blur', () => input.reset())
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  if (g.mode === 'playing') ui.pause()
})
canvas.addEventListener('webglcontextrestored', () => {
  frozen = false
})
document.addEventListener('visibilitychange', () => {
  last = performance.now()
  if (document.hidden && g.mode === 'playing') {
    input.reset()
    ui.pause()
  }
})
let frozen = false
function update(dt: number) {
  if (g.mode === 'paused' && frozen && world.width === innerWidth && world.height === innerHeight) return
  frozen = g.mode === 'paused'
  if (g.mode === 'playing') clock.advance(dt, () => g.step(input.move))
  else input.reset()
  world.draw(g, dt, prefs.reduced)
  ui.update()
}
function frame(t: number) {
  update(Math.max(0, Math.min(0.25, (t - last) / 1000)))
  last = t
  requestAnimationFrame(frame)
}

if (import.meta.env.MODE === 'e2e') {
  Object.assign(window, {
    inspectTofu: () => ({
      positions: Array.from(world.tofu.body.geometry.getAttribute('position').array),
      visible: world.tofu.body.visible,
      outline: g.poly,
      id: world.tofu.body.geometry.uuid,
    }),
    probe: () => ({
      x: g.x,
      tick: g.tick,
      mode: g.mode,
      seed: g.seed,
      percent: g.percent,
      combo: g.combo,
      attack: g.attack,
      stage: g.stage,
      units: world.unitsPerPixel,
      chips: world.tofu.pieces.length,
      calls: world.renderer.info.render.calls,
      triangles: world.renderer.info.render.triangles,
      geometries: world.renderer.info.memory.geometries,
    }),
  })
}
if (import.meta.env.MODE === 'e2e' && location.search.includes('manual')) {
  Object.assign(window, { advance: update })
  update(0)
} else requestAnimationFrame(frame)
