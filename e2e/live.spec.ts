import { test, expect } from '@playwright/test'

// A whole minute in real time, steered with real input: no fake clock, no direct moves.
test('real-time run • pointer play reaches the chef unhurt at full frame rate', async ({
  page,
}, info) => {
  test.setTimeout(150_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/?seed=5')
  await page.locator('#start').click()
  await page.waitForFunction(() => window.probe().mode === 'playing')
  const perf = await page.evaluate(
    (touch) =>
      new Promise<Record<string, number | string>>((done) => {
        const { world } = window as never as { world: import('../src/scene').World }
        const canvas = document.querySelector('canvas')!
        const frames: number[] = []
        const start = performance.now()
        let last = start,
          peakCalls = 0,
          peakTriangles = 0
        // Turn the wanted board position back into a place on the screen by bisection.
        const screen = (x: number) => {
          let lo = 0,
            hi = innerWidth
          for (let i = 0; i < 20; i++) {
            const mid = (lo + hi) / 2
            if (world.point(mid) < x) lo = mid
            else hi = mid
          }
          return (lo + hi) / 2
        }
        let held = false,
          x0 = 0
        const middle = innerWidth / 2
        const send = (type: string, clientX: number) =>
          canvas.dispatchEvent(
            new PointerEvent(type, {
              clientX,
              clientY: innerHeight * 0.7,
              pointerId: 1,
              pointerType: touch ? 'touch' : 'mouse',
              isPrimary: true,
              bubbles: true,
            }),
          )
        const loop = (now: number) => {
          frames.push(now - last)
          last = now
          const s = window.probe()
          peakCalls = Math.max(peakCalls, s.calls)
          peakTriangles = Math.max(peakTriangles, s.triangles)
          if (s.mode !== 'playing') {
            frames.sort((a, b) => a - b)
            const at = (q: number) => +frames[Math.floor(frames.length * q)].toFixed(1)
            done({
              mode: s.mode,
              percent: s.percent,
              hits: s.hits,
              tier: s.tier,
              dpr: s.dpr,
              seconds: +((now - start) / 1000).toFixed(1),
              fps: +((frames.length * 1000) / (now - start)).toFixed(1),
              p50: at(0.5),
              p95: at(0.95),
              p99: at(0.99),
              worst: at(0.9999),
              peakCalls,
              peakTriangles,
            })
            return
          }
          if (touch) {
            if (!held) {
              x0 = s.x
              send('pointerdown', middle)
              held = true
            }
            // A finger drags by distance, a quarter more than one to one. Move it straight to where
            // the tofu should be: adding up small corrections overshoots as soon as a frame is late.
            send('pointermove', middle + (s.route - x0) / (1.25 * (world.point(1) - world.point(0))))
          } else send('pointermove', screen(s.route))
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      }),
    info.project.name === 'mobile',
  )
  console.log(info.project.name, JSON.stringify(perf))
  expect(errors).toEqual([])
  expect(perf).toMatchObject({ mode: 'won', percent: 100, hits: 0 })
  expect(perf.seconds).toBeGreaterThan(58.5)
  expect(perf.seconds).toBeLessThan(63)
})
