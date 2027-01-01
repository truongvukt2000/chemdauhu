import type { Movement } from './game'
export class Input {
  keys = new Set<string>()
  drag?: { id: number; startX: number; x: number }
  move: Movement = { axis: 0 }
  reset() {
    this.keys.clear()
    this.drag = undefined
    this.move = { axis: 0 }
  }
  constructor(
    canvas: HTMLCanvasElement,
    enabled: () => boolean,
    x: () => number,
    unitsPerPixel: () => number,
    pause: () => void,
  ) {
    const dir = (key: string) =>
      ['ArrowLeft', 'KeyA'].includes(key) ? -1 : ['ArrowRight', 'KeyD'].includes(key) ? 1 : 0
    const sync = () => {
      this.move = { axis: Math.sign([...this.keys].reduce((s, k) => s + dir(k), 0)) }
    }
    window.addEventListener('keydown', (e) => {
      if (!e.repeat && (e.code === 'Escape' || e.code === 'KeyP')) pause()
      if (!enabled() || !dir(e.code)) return
      e.preventDefault()
      this.keys.add(e.code)
      sync()
    })
    window.addEventListener('keyup', (e) => {
      if (this.keys.delete(e.code)) sync()
    })
    canvas.onpointerdown = (e) => {
      if (!enabled() || this.drag) return
      canvas.setPointerCapture(e.pointerId)
      this.drag = { id: e.pointerId, startX: e.clientX, x: x() }
      this.move = { axis: 0, target: x() }
    }
    canvas.onpointermove = (e) => {
      if (this.drag?.id === e.pointerId)
        this.move.target = this.drag.x + (e.clientX - this.drag.startX) * unitsPerPixel()
    }
    canvas.onlostpointercapture = (e) => {
      if (this.drag?.id === e.pointerId) this.drag = undefined
    }
  }
}
