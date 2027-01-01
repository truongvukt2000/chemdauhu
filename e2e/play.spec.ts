import { test, expect, type Page } from '@playwright/test'
import type { Attack } from '../src/attacks'
declare global {
  interface Window {
    inspectTofu: () => {
      positions: number[]
      visible: boolean
      outline: { x: number; y: number }[]
      id: string
    }
    advance: (dt: number) => void
    probe: () => {
      mode: string
      seed: number
      x: number
      units: number
      percent: number
      combo: number
      attack?: Attack
      stage: number
      tick: number
      chips: number
      geometries: number
    }
  }
}
const read = (p: Page) => p.evaluate(() => window.probe())
async function verifyResultMesh(page: Page) {
  const { positions, visible, outline, id } = await page.evaluate(() => window.inspectTofu())
  expect(visible).toBe(true)
  const points = new Set<string>()
  for (let i = 0; i < positions.length; i += 3) {
    points.add([positions[i], positions[i + 1], positions[i + 2]].join(','))
  }
  const expected = new Set(
    outline.flatMap(({ x, y }) => [-0.725, 0.725].map((z) => [x, y, z].map(Math.fround).join(','))),
  )
  expect(points).toEqual(expected)
  return id
}
const step = (p: Page, dt = 0.25) =>
  p.evaluate((t) => {
    window.advance(t)
    return window.probe()
  }, dt)
const shot = (p: Page, name: string) => p.screenshot({ path: test.info().outputPath(name + '.png') })
let errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('requestfailed', (req) => errors.push(req.url()))
})
test.afterEach(() => expect(errors).toEqual([]))

test('live browser • menu, touch or keyboard, freeze, settings, resume', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile'
  await page.goto('/')
  await page.locator('#start').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await shot(page, 'menu')
  await page.click('#help')
  await shot(page, 'help')
  await page.getByText('Đã hiểu').click()
  await page.click('#settings')
  await page.click('#lang')
  await page.click('#reduced')
  await page.locator('#volume').fill('27')
  await page.click('#close')
  await page.click('#mute')
  await page.reload()
  await expect(page.locator('#start')).toHaveText('Start')
  await expect(page.locator('#mute')).toHaveAttribute('title', 'Unmute')
  await page.click('#settings')
  await expect(page.locator('#volume')).toHaveValue('27')
  await expect(page.locator('#reduced')).toHaveAttribute('aria-pressed', 'true')
  await page.click('#lang')
  await page.click('#close')
  await page.click('#mute')
  await page.click('#easy')
  await page.click('#start')
  if (mobile) {
    const client = await page.context().newCDPSession(page)
    for (const [type, x] of [
      ['touchStart', 120],
      ['touchMove', 227],
      ['touchEnd', 0],
    ] as const)
      await client.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y: 540 }] : [] })
  } else await page.keyboard.down('ArrowRight')
  await expect.poll(async () => (await read(page)).x).toBeGreaterThan(1)
  if (!mobile) await page.keyboard.up('ArrowRight')
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.click('#pause')
  const before = await read(page)
  await shot(page, 'pause')
  await page.waitForTimeout(400)
  expect((await read(page)).tick).toBe(before.tick)
  await page.click('#resume')
  await expect.poll(async () => (await read(page)).tick).toBeGreaterThan(before.tick)
  const perf = await page.evaluate(async () => {
    const frames: number[] = []
    const start = performance.now()
    let prev = start
    while (performance.now() - start < 3500) {
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      frames.push(now - prev)
      prev = now
    }
    const gl = document.querySelector('canvas')!.getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      fps: (frames.length * 1000) / (prev - start),
      p95: frames.sort((a, b) => a - b)[Math.floor(frames.length * 0.95)],
      renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      ...window.probe(),
    }
  })
  console.log(info.project.name, JSON.stringify(perf))
  await page.keyboard.press('Escape')
  await page.click('#home')
  await expect(page.locator('#start')).toBeVisible()
})

test('idle loss • chips, bowl, replay resets shape and state', async ({ page }) => {
  await page.goto('/?manual&seed=1')
  await page.click('#start')
  let s = await step(page)
  let chipSeen = false
  for (let i = 0; i < 240 && s.mode === 'playing'; i++) {
    s = await step(page)
    if (!chipSeen && s.chips > 0) {
      chipSeen = true
      await shot(page, 'chip')
    }
  }
  expect(chipSeen).toBe(true)
  expect(s.percent).toBeLessThan(10)
  expect(s.mode).toBe('lost')
  await step(page)
  await verifyResultMesh(page)
  await shot(page, 'bowl')
  await page.click('#retry')
  const replay = await step(page, 0)
  expect(replay).toMatchObject({ mode: 'playing', tick: 0, x: 0, percent: 100, combo: 0, chips: 0 })
  await page.keyboard.press('p')
  await page.click('#same')
  expect((await step(page, 0)).seed).toBe(1)
})

test('finish 60s with one real cut • keyboard or pointer, best persists', async ({ page }, info) => {
  await page.goto('/?manual&seed=8172')
  if (info.project.name === 'mobile') await page.click('#easy')
  await page.click('#start')
  let s = await step(page, 0)
  const stages = new Set<number>()
  let lastId = -1
  let afterCut = ''
  while (s.mode === 'playing') {
    const a = s.attack
    if (a && a.id !== lastId) {
      lastId = a.id
      if (!stages.has(a.stage)) {
        await shot(page, 'stage' + a.stage)
        stages.add(a.stage)
      }
      if (a.id === 1) afterCut = await verifyResultMesh(page)
      if (a.id > 0) {
        const dx = a.safe - s.x
        if (info.project.name === 'desktop') {
          const key = dx < 0 ? 'a' : 'd'
          await page.keyboard.down(key)
          let ticks = Math.round(Math.abs(dx) * 15)
          while (ticks > 0) {
            const n = Math.min(30, ticks)
            s = await step(page, n / 120)
            ticks -= n
          }
          await page.keyboard.up(key)
        } else {
          await page.mouse.move(195, 550)
          await page.mouse.down()
          await page.mouse.move(195 + dx / s.units, 550)
          await page.mouse.up()
        }
      }
    }
    s = await step(page)
  }
  expect(s.mode).toBe('won')
  expect(s.tick).toBe(7200)
  expect(s.percent).toBeGreaterThan(50)
  expect(s.percent).toBeLessThan(100)
  expect(s.combo).toBe(info.project.name === 'desktop' ? 35 : 27)
  expect(stages.size).toBe(6)
  expect(await verifyResultMesh(page)).toBe(afterCut)
  await shot(page, 'won')
  await page.click('#same')
  expect((await step(page, 0)).percent).toBe(100)
  await page.reload()
  await expect(page.locator('.record strong')).toHaveText(Number(s.percent.toFixed(2)) + '%')
})

test('hide during warning, resume, replay stress and geometry release', async ({ page }) => {
  await page.goto('/?manual&seed=1')
  await page.click('#start')
  await step(page)
  const locked = await step(page)
  expect(locked.attack).toBeDefined()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const paused = await step(page)
  expect(paused).toMatchObject({ mode: 'paused', tick: locked.tick, attack: locked.attack })
  await page.click('#resume')
  const samples: number[] = []
  for (let i = 0; i < 8; i++) {
    let state = await read(page)
    for (let j = 0; j < 240 && state.mode === 'playing'; j++) state = await step(page)
    expect(state.mode).toBe('lost')
    for (let j = 0; j < 5; j++) state = await step(page)
    expect(state.chips).toBe(0)
    samples.push(state.geometries)
    await page.click('#same')
    expect((await step(page, 0)).percent).toBe(100)
  }
  expect(new Set(samples).size).toBe(1)
  console.log('geometries after replay', samples)
})
