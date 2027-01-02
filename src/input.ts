import { LIMIT } from './attacks'
import type { Movement } from './game'
// Mouse: the tofu follows the pointer. Touch: drag anywhere, the tofu moves with the finger.
// Keys: A/D or the arrows, and they win until the mouse moves again.
export class Input {
  private keys = new Set<string>()
  private mouse?: number
  private drag?: { id: number; from: number; now: number; x: number }
  // Which side of the tofu the pointer was on when a paused run went on. Until it has come back to
  // the tofu it does not steer: the way from the Continue button must not throw the tofu aside.
  private away?: number
  reset() {
    this.keys.clear()
    this.drag = this.mouse = this.away = undefined
  }
  resume() {
    this.reset()
    this.away = 0
  }
  get move(): Movement {
    const axis = Math.sign([...this.keys].reduce((sum, k) => sum + dir(k), 0))
    if (this.keys.size) return { axis }
    if (this.drag) {
      // A little more than one to one, so a thumb can cross the board without leaving the edge.
      const gain = 1.25 * (this.point(1) - this.point(0))
      const want = this.drag.x + (this.drag.now - this.drag.from) * gain,
        target = Math.max(-LIMIT, Math.min(LIMIT, want))
      // Dragging on past the edge must not have to be dragged back.
      this.drag.x += target - want
      return { axis: 0, target }
    }
    return this.mouse === undefined ? { axis: 0 } : { axis: 0, target: this.point(this.mouse) }
  }
  constructor(
    canvas: HTMLCanvasElement,
    private enabled: () => boolean,
    private x: () => number,
    private point: (clientX: number) => number,
    pause: () => void,
  ) {
    window.addEventListener('keydown', (e) => {
      if (!e.repeat && (e.code === 'Escape' || e.code === 'KeyP')) pause()
      if (!enabled() || !dir(e.code) || e.metaKey || e.ctrlKey || e.altKey) return
      e.preventDefault()
      this.mouse = undefined
      this.keys.add(e.code)
    })
    window.addEventListener('keyup', (e) => {
      // macOS keeps the release of other keys to itself while Command is down.
      if (e.key === 'Meta') this.keys.clear()
      else this.keys.delete(e.code)
    })
    window.addEventListener('pointermove', (e) => {
      if (!this.enabled()) return
      if (this.drag) {
        if (e.pointerId === this.drag.id) this.drag.now = e.clientX
      } else if (e.pointerType === 'mouse' && this.caught(e.clientX)) this.mouse = e.clientX
    })
    canvas.addEventListener('pointerdown', (e) => {
      // The newest finger steers, so thumbs can take turns.
      if (!this.enabled() || e.pointerType === 'mouse') return
      canvas.setPointerCapture(e.pointerId)
      this.drag = { id: e.pointerId, from: e.clientX, now: e.clientX, x: this.x() }
    })
    canvas.addEventListener('lostpointercapture', (e) => {
      if (this.drag?.id === e.pointerId) this.drag = undefined
    })
  }
  private caught(clientX: number) {
    if (this.away === undefined) return true
    const gap = this.point(clientX) - this.x(),
      side = Math.sign(gap)
    if (Math.abs(gap) > 0.3 && (!this.away || side === this.away)) {
      this.away = side
      return false
    }
    this.away = undefined
    return true
  }
}
const dir = (key: string) =>
  key === 'ArrowLeft' || key === 'KeyA' ? -1 : key === 'ArrowRight' || key === 'KeyD' ? 1 : 0
