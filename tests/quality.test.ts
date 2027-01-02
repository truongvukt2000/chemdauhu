import { test } from 'node:test'
import { strict as assert } from 'node:assert'

test('automatic quality fits the device and only steps down when frames stay slow', async () => {
  const device = { touch: false, width: 1280, cores: 8 }
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      get hardwareConcurrency() {
        return device.cores
      },
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'innerWidth', { get: () => device.width, configurable: true })
  Object.defineProperty(globalThis, 'matchMedia', {
    value: () => ({ matches: device.touch }),
    configurable: true,
  })
  const { Governor, resolveTier } = await import('../src/quality')
  assert.equal(resolveTier('auto'), 'high')
  device.cores = 4
  assert.equal(resolveTier('auto'), 'low')
  // Safari reports 4 cores on a six-core iPhone.
  Object.assign(device, { touch: true, width: 390 })
  assert.equal(resolveTier('auto'), 'medium')
  Object.assign(device, { touch: false, width: 1280, cores: 8 })

  // A phone saving power shows 30 frames a second whatever is drawn: try once, then take it back.
  const capped = new Governor()
  const seen = new Set<string>()
  for (let i = 0; i < 1500; i++) {
    capped.sample(33.3, 'auto')
    seen.add(resolveTier('auto'))
  }
  assert.deepEqual([...seen], ['high', 'medium'])
  assert.equal(resolveTier('auto'), 'high')
  // In a run a small shortfall is not worth the hitch of changing levels.
  const busy = new Governor()
  for (let i = 0; i < 500; i++) busy.sample(28, 'auto', true)
  assert.equal(resolveTier('auto'), 'high')

  const governor = new Governor()
  const run = (ms: number, frames: number, pref: 'auto' | 'high' = 'auto') => {
    for (let i = 0; i < frames; i++) governor.sample(ms, pref)
  }
  run(16.7, 2000)
  assert.equal(resolveTier('auto'), 'high')
  // A single stall, a hidden tab and a manual choice never change the level.
  run(200, 5)
  run(16.7, 400)
  run(Infinity, 500)
  run(40, 500, 'high')
  assert.equal(resolveTier('auto'), 'high')
  // One frame in ten missed is tolerable, one in four is not.
  for (let i = 0; i < 900; i++) governor.sample(i % 10 ? 16.7 : 33.4, 'auto')
  assert.equal(resolveTier('auto'), 'high')
  for (let i = 0; i < 130; i++) governor.sample(i % 4 ? 16.7 : 33.4, 'auto')
  assert.equal(resolveTier('auto'), 'medium')
  run(40, 130)
  assert.equal(resolveTier('auto'), 'low')
  run(40, 1000)
  assert.equal(resolveTier('auto'), 'low')
  assert.equal(resolveTier('high'), 'high')
})
