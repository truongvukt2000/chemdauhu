import { test, expect } from '@playwright/test'
test('real-time run • 36 dodges, no fake clock', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/?seed=137531')
  await page.locator('#start').click()
  const metrics = page.evaluate(async () => {
    const frames: number[] = []
    let previous = performance.now()
    const start = previous
    while (window.probe().mode === 'playing') {
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      frames.push(now - previous)
      previous = now
    }
    return {
      fps: (frames.length * 1000) / (previous - start),
      duration: (previous - start) / 1000,
      p95: frames.sort((a, b) => a - b)[Math.floor(frames.length * 0.95)],
      ...window.probe(),
    }
  })
  let id = -1
  while (true) {
    await page.waitForFunction((last) => {
      const s = window.probe()
      return s.mode !== 'playing' || (s.attack && s.attack.id !== last && s.tick - s.attack.start >= 32)
    }, id)
    const { x, attack, units, mode } = await page.evaluate(() => window.probe())
    if (mode !== 'playing' || !attack) break
    id = attack.id
    const { width, height } = page.viewportSize()!
    await page.mouse.move(width / 2, height * 0.68)
    await page.mouse.down()
    await page.mouse.move(width / 2 + (attack.safe - x) / units, height * 0.68)
    await page.mouse.up()
  }
  const perf = await metrics
  console.log(JSON.stringify(perf))
  expect(errors).toEqual([])
  expect(perf).toMatchObject({ mode: 'won', percent: 100, combo: 36, tick: 7200 })
})
