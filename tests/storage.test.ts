import { beforeEach, test } from 'node:test'
import { strict as assert } from 'node:assert'
import { load, save, type Prefs } from '../src/storage'

const NOW = 'tofu-dash:v2',
  OLD = 'tofu-dash:v1'
const defaults: Prefs = {
  graphics: 'auto',
  lang: 'vi',
  volume: 0.6,
  muted: false,
  reduced: false,
  best: 0,
  far: 0,
  runs: 0,
  arrived: 0,
}
const box = new Map<string, string>()
let broken = false,
  calm = false
const guard = () => {
  if (broken) throw new Error('SecurityError')
}
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (guard(), box.get(k) ?? null),
    setItem: (k: string, v: string) => (guard(), void box.set(k, v)),
  },
  configurable: true,
})
Object.defineProperty(globalThis, 'matchMedia', { value: () => ({ matches: calm }), configurable: true })
beforeEach(() => {
  box.clear()
  broken = calm = false
})
const put = (key: string, value: unknown) =>
  box.set(key, typeof value === 'string' ? value : JSON.stringify(value))

test('a first visit gets the defaults and writes nothing by itself', () => {
  assert.deepEqual(load(), defaults)
  assert.equal(box.size, 0)
})

test('a system that asks for less motion is respected until the player decides', () => {
  calm = true
  assert.equal(load().reduced, true)
  put(NOW, { ...defaults, reduced: false })
  assert.equal(load().reduced, false)
})

test('what is saved comes back', () => {
  const mine: Prefs = {
    graphics: 'medium',
    lang: 'en',
    volume: 0.25,
    muted: true,
    reduced: true,
    best: 87.5,
    far: 212,
    runs: 14,
    arrived: 3,
  }
  save(mine)
  assert.deepEqual([...box.keys()], [NOW])
  assert.deepEqual(load(), mine)
})

test('version 1: settings move over, records made under the old rules do not', () => {
  put(OLD, {
    graphics: 'low',
    lang: 'en',
    volume: 0.3,
    muted: true,
    reduced: true,
    best: 99,
    far: 250,
    runs: 40,
    arrived: 12,
  })
  assert.deepEqual(load(), {
    ...defaults,
    graphics: 'low',
    lang: 'en',
    volume: 0.3,
    muted: true,
    reduced: true,
  })
  // Once there is a version 2 the old entry no longer counts.
  put(NOW, { ...defaults, volume: 0.9, best: 50 })
  assert.deepEqual(load(), { ...defaults, volume: 0.9, best: 50 })
})

test('broken or foreign data falls back to the defaults', () => {
  for (const bad of ['', '{', 'null', '7', '"text"', 'true', '[]', '{}', 'undefined']) {
    box.clear()
    put(NOW, bad)
    assert.deepEqual(load(), defaults, `with ${bad}`)
  }
})

test('each value is checked on its own: a bad one is dropped, its neighbours stay', () => {
  const bad: Partial<Record<keyof Prefs, unknown[]>> = {
    graphics: ['ultra', 3, null, {}, 'AUTO'],
    lang: ['fr', 1, null],
    volume: [-0.1, 1.01, '0.5', null, 1e400],
    muted: ['yes', 1, null],
    reduced: [0, 'true'],
    best: [-1, 100.5, '90', null],
    far: [-5, 301],
    runs: [-1, 1e10, {}],
    arrived: [-1, 1e10],
  }
  const good: Prefs = {
    ...defaults,
    graphics: 'high',
    volume: 0.4,
    best: 75,
    far: 120,
    runs: 8,
    arrived: 2,
  }
  for (const [key, values] of Object.entries(bad))
    for (const value of values) {
      put(NOW, { ...good, [key]: value })
      assert.deepEqual(
        load(),
        { ...good, [key]: defaults[key as keyof Prefs] },
        `${key} = ${String(value)}`,
      )
    }
})

test('the ends of each range are allowed, and unknown keys are not carried along', () => {
  const low = { ...defaults, volume: 0 },
    high = { ...defaults, volume: 1, best: 100, far: 300 }
  for (const p of [low, high]) {
    put(NOW, { ...p, cheat: true })
    assert.deepEqual(load(), p)
  }
})

test('a browser without storage still plays', () => {
  broken = true
  assert.deepEqual(load(), defaults)
  assert.doesNotThrow(() => save(defaults))
})
