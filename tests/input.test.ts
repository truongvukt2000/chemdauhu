import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { LIMIT } from '../src/attacks'

// Just enough of a page for the input code: 100 pixels are one unit, the board's middle is at 500.
type Handler = (e: Record<string, unknown>) => void
const page = () => {
  const on: Record<string, Handler[]> = {}
  return {
    addEventListener: (type: string, f: Handler) => (on[type] ??= []).push(f),
    setPointerCapture() {},
    send: (type: string, e: Record<string, unknown> = {}) =>
      on[type]?.forEach((f) => f({ preventDefault() {}, ...e })),
  }
}
const win = page()
Object.defineProperty(globalThis, 'window', { value: win, configurable: true })
const { Input } = await import('../src/input')
function setup(at = 0) {
  const canvas = page(),
    tofu = { x: at },
    pauses: number[] = []
  const input = new Input(
    canvas as never,
    () => true,
    () => tofu.x,
    (x) => (x - 500) / 100,
    () => pauses.push(1),
  )
  const finger = (type: string, pointerId: number, clientX = 0) =>
    (type === 'pointermove' ? win : canvas).send(type, { pointerId, clientX, pointerType: 'touch' })
  const mouse = (clientX: number) =>
    win.send('pointermove', { pointerId: 1, clientX, pointerType: 'mouse' })
  return { input, tofu, pauses, finger, mouse }
}

test('a finger dragged past the edge turns the tofu round at once', () => {
  const { input, finger } = setup()
  finger('pointerdown', 1, 500)
  finger('pointermove', 1, 900)
  assert.equal(input.move.target, LIMIT)
  finger('pointermove', 1, 860)
  assert.ok(Math.abs(input.move.target! - (LIMIT - 0.5)) < 1e-9)
  finger('pointermove', 1, 300)
  assert.equal(input.move.target, -LIMIT)
  finger('pointermove', 1, 340)
  assert.ok(Math.abs(input.move.target! - (0.5 - LIMIT)) < 1e-9)
})

test('the newest finger steers, and lifting the old one changes nothing', () => {
  const { input, tofu, finger } = setup()
  finger('pointerdown', 1, 200)
  finger('pointermove', 1, 240)
  tofu.x = 0.5
  finger('pointerdown', 2, 700)
  finger('lostpointercapture', 1)
  finger('pointermove', 2, 620)
  assert.ok(Math.abs(input.move.target! - (0.5 - 1)) < 1e-9)
  finger('lostpointercapture', 2)
  assert.deepEqual(input.move, { axis: 0 })
})

test('after a pause the mouse steers only once it is back at the tofu', () => {
  const { input, mouse } = setup(-0.5)
  input.resume()
  // From the Continue button on the right, over the board, to the tofu at 450.
  for (const x of [900, 760, 600, 500]) {
    mouse(x)
    assert.deepEqual(input.move, { axis: 0 })
  }
  mouse(440)
  assert.ok(Math.abs(input.move.target! + 0.6) < 1e-9)
  mouse(620)
  assert.ok(Math.abs(input.move.target! - 1.2) < 1e-9)
  // A quick hand may jump right over it.
  input.resume()
  mouse(900)
  mouse(300)
  assert.ok(Math.abs(input.move.target! + 2) < 1e-9)
})

test('keys steer, browser shortcuts do not', () => {
  const { input, pauses } = setup()
  win.send('keydown', { code: 'KeyD', key: 'd' })
  assert.deepEqual(input.move, { axis: 1 })
  win.send('keydown', { code: 'ArrowLeft', key: 'ArrowLeft' })
  assert.deepEqual(input.move, { axis: 0 })
  win.send('keyup', { code: 'KeyD', key: 'd' })
  assert.deepEqual(input.move, { axis: -1 })
  win.send('keyup', { code: 'MetaLeft', key: 'Meta' })
  assert.deepEqual(input.move, { axis: 0 })
  win.send('keydown', { code: 'KeyA', key: 'a', metaKey: true })
  assert.deepEqual(input.move, { axis: 0 })
  win.send('keydown', { code: 'Escape', key: 'Escape' })
  assert.equal(pauses.length, 1)
})
