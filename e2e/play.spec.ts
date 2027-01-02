import { test, expect, type Page } from '@playwright/test'
import type { Attack } from '../src/attacks'
import type { Polygon } from '../src/cut'
import type { Tier } from '../src/quality'
type Probe = {
  mode: string
  tick: number
  x: number
  seed: number
  percent: number
  left: number
  stage: number
  hits: number
  dodged: number
  route: number
  poly: Polygon
  attacks: Attack[]
  end: number
  front: number
  tier: Tier
  dpr: number
  camera: number[]
  fov: number
  calls: number
  triangles: number
  geometries: number
  textures: number
}
type Jump = { seed?: number; from?: number; dodge?: boolean; step?: number }
declare global {
  interface Window {
    probe: () => Probe
    advance: (dt: number) => void
    jump: (seconds: number, options?: Jump) => { mode: string; x: number; percent: number }
  }
}
const read = (p: Page) => p.evaluate(() => window.probe())
const jump = async (p: Page, seconds: number, options?: Jump) => {
  await p.waitForFunction(() => window.jump)
  return p.evaluate(([t, o]) => (window.jump(t, o), window.probe()), [seconds, options] as const)
}
const step = (p: Page, dt = 0.25, times = 1) =>
  p.evaluate(
    ([t, n]) => {
      for (let i = 0; i < n; i++) window.advance(t)
      return window.probe()
    },
    [dt, times] as const,
  )
const shot = (p: Page, name: string) => p.screenshot({ path: test.info().outputPath(name + '.png') })
// Nothing in the interface may stick out of the window or be too small to touch.
async function fits(page: Page) {
  // Panels slide in for about a third of a second.
  await page.waitForTimeout(500)
  const bad = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('#ui button, #ui a, #ui input')).flatMap((el) => {
      const r = el.getBoundingClientRect()
      if (!r.width || getComputedStyle(el).visibility === 'hidden') return []
      const out = r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5
      const small = matchMedia('(pointer: coarse)').matches && r.height < 43.5
      return out || small
        ? [`${el.id || el.textContent} ${[r.left, r.top, r.width, r.height].map(Math.round)}`]
        : []
    }),
  )
  expect(bad).toEqual([])
  expect(
    await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, scrollY]),
  ).toEqual([true, 0])
}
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

test('a clean run reaches the chef, leaps at his brow and lands on his cap', async ({ page }) => {
  await page.goto('/?manual')
  const late = await jump(page, 59.2, { seed: 5 })
  expect(late).toMatchObject({ mode: 'playing', hits: 0, stage: 5 })
  const won = await jump(page, 60.05, { seed: 5 })
  expect(won).toMatchObject({ mode: 'won', hits: 0, percent: 100, tick: 7200, left: 0 })
  const where = (t: number) =>
    page.evaluate((at) => {
      window.jump(at, { seed: 5 })
      const { tofu, chef } = (window as never as { world: import('../src/scene').World }).world
      const box = tofu.body.geometry
      box.computeBoundingBox()
      tofu.body.updateWorldMatrix(true, false)
      const points = Array.from({ length: box.getAttribute('position').count }, (_, i) =>
        tofu.body
          .localToWorld(
            tofu.body.position.clone().fromBufferAttribute(box.getAttribute('position') as never, i),
          )
          .toArray(),
      )
      return { points, brow: chef.brow(), crown: chef.crown(), end: window.probe().end }
    }, t)
  // The corner touches the brow at the moment of the bonk …
  const bonk = await where(61.17)
  const gap = Math.min(...bonk.points.map((p) => Math.hypot(...p.map((n, i) => n - bonk.brow[i]))))
  expect(gap).toBeLessThan(0.35)
  // … and later the block rests on the cap.
  const perch = await where(64)
  const low = Math.min(...perch.points.map((p) => p[1]))
  expect(Math.abs(low - perch.crown[1])).toBeLessThan(0.2)
  await shot(page, 'won')
})

test('standing still gets cut to crumbs; the next run starts whole', async ({ page }) => {
  await page.goto('/?manual')
  const cut = await jump(page, 3, { seed: 3, dodge: false })
  expect(cut.hits).toBe(1)
  expect(cut.percent).toBeLessThan(100)
  // What is drawn has exactly the outline the rules cut with.
  const drawn = await page.evaluate(() => {
    const { tofu } = (window as never as { world: import('../src/scene').World }).world
    const p = tofu.body.geometry.getAttribute('position')
    return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i)])
  })
  // The picture is 0.06 taller at the top than the block the rules know.
  for (const v of cut.poly)
    expect(
      Math.min(
        ...drawn.map(([x, y]) =>
          Math.hypot(x - v.x, Math.max(0, Math.abs(y - v.y) - (v.y > 0 ? 0.06 : 0))),
        ),
      ),
    ).toBeLessThan(0.045)
  await shot(page, 'cut')
  const lost = await jump(page, 40, { seed: 3, dodge: false })
  expect(lost.mode).toBe('lost')
  expect(lost.percent).toBeLessThan(10)
  const fresh = await jump(page, 1, { seed: 3 })
  expect(fresh).toMatchObject({ mode: 'playing', percent: 100, hits: 0 })
  expect(fresh.poly).toHaveLength(4)
})

test('replays do not pile up geometry or textures', async ({ page }) => {
  await page.goto('/?manual')
  // The last part breaks the kitchen, cuts props and ends in the finale: the heaviest to clean up.
  await jump(page, 61.5, { seed: 2, from: 5 })
  await jump(page, 21, { seed: 9, dodge: false, from: 1 })
  const first = await jump(page, 10.5, { seed: 2, from: 1 })
  for (let i = 0; i < 3; i++) {
    await jump(page, 61.5, { seed: 2, from: 5 })
    await jump(page, 21, { seed: 9, dodge: false, from: 1 })
  }
  const last = await jump(page, 10.5, { seed: 2, from: 1 })
  expect(last.geometries - first.geometries).toBeLessThan(6)
  expect(last.textures).toBe(first.textures)
})

test('graphics tiers stay inside their budgets in the heaviest scenes', async ({ page }) => {
  for (const [tier, calls, triangles] of [
    ['low', 105, 250_000],
    ['medium', 145, 430_000],
    ['high', 150, 430_000],
  ] as const) {
    await page.addInitScript(
      (graphics) => localStorage.setItem('tofu-dash:v2', JSON.stringify({ graphics })),
      tier,
    )
    await page.goto('/?manual')
    for (const t of [2.6, 27.3, 41.6, 54.9, 59.4]) {
      const s = await jump(page, t, { seed: 1, from: Math.floor(t / 10) })
      expect(s.tier).toBe(tier)
      // The whole picture counts, not just its last pass.
      expect(s.calls, `${tier} at ${t}`).toBeGreaterThan(20)
      expect(s.calls, `${tier} at ${t}`).toBeLessThan(calls)
      expect(s.triangles, `${tier} at ${t}`).toBeLessThan(triangles)
      await shot(page, `${tier}-${t}`)
    }
  }
})

test('the whole board stays in view on every screen shape', async ({ page }) => {
  await page.goto('/?manual')
  for (const size of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1110, height: 557 },
    { width: 2200, height: 900 },
  ]) {
    await page.setViewportSize(size)
    for (const x of [-1.62, 1.62]) {
      await jump(page, 1, { seed: 1 })
      const edge = await page.evaluate((to) => {
        const { world, game } = window as never as {
          world: import('../src/scene').World
          game: import('../src/game').Game
        }
        game.x = to
        for (let i = 0; i < 60; i++) world.draw(game, 1 / 60, 0)
        const v = world.camera.position
          .clone()
          .set(to + Math.sign(to) * 0.5, 0, world.frame!.front)
          .project(world.camera)
        return [v.x, v.y]
      }, x)
      expect(Math.abs(edge[0]), `${size.width}×${size.height}`).toBeLessThan(0.97)
      expect(edge[1]).toBeGreaterThan(-0.98)
    }
  }
})

test('title, settings, pause and real input', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile'
  await page.goto('/?seed=5')
  await page.locator('#start').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(900)
  await fits(page)
  await shot(page, 'title')
  await page.click('#help')
  await expect(page.getByRole('dialog')).toBeVisible()
  await shot(page, 'help')
  await page.keyboard.press('Escape')
  await page.click('#settings')
  await page.click('#en')
  await page.click('#calm-on')
  await page.click('#sound-off')
  await page.click('#medium')
  await page.locator('#volume').fill('27')
  await fits(page)
  await shot(page, 'settings')
  await page.click('#close')
  await page.reload()
  await expect(page.locator('#start')).toHaveText('Start')
  await page.click('#settings')
  await expect(page.locator('#volume')).toHaveValue('27')
  for (const id of ['#en', '#calm-on', '#sound-off', '#medium'])
    await expect(page.locator(id)).toHaveAttribute('aria-pressed', 'true')
  expect((await read(page)).tier).toBe('medium')
  await page.click('#vi')
  await page.click('#close')
  await expect(page.locator('#start')).toHaveText('Bắt đầu')

  await page.click('#start')
  await expect.poll(async () => (await read(page)).tick).toBeGreaterThan(20)
  if (mobile) {
    const client = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y: 560, id: 1 }] : [] })
    await touch('touchStart', 150)
    await touch('touchMove', 190)
    await touch('touchMove', 260)
    await expect.poll(async () => (await read(page)).x).toBeGreaterThan(0.8)
    // The other thumb can stop the run while this one still steers.
    const box = (await page.locator('#pause').boundingBox())!
    const held = { x: 260, y: 560, id: 1 }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [held, { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 2 }],
    })
    await expect.poll(async () => (await read(page)).mode).toBe('paused')
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.click('#resume')
    await expect.poll(async () => (await read(page)).mode).toBe('playing')
  } else {
    await page.keyboard.down('ArrowRight')
    await expect.poll(async () => (await read(page)).x).toBeGreaterThan(0.8)
    await page.keyboard.up('ArrowRight')
    // The mouse takes over, and the tofu stands under it.
    await page.mouse.move(560, 600)
    await page.waitForTimeout(500)
    const under = await page.evaluate(() => {
      const { world, game } = window as never as {
        world: import('../src/scene').World
        game: import('../src/game').Game
      }
      return Math.abs(game.x - world.point(560))
    })
    expect(under).toBeLessThan(0.05)
  }
  await page.click('#pause')
  const before = await read(page)
  expect(before.mode).toBe('paused')
  await fits(page)
  await shot(page, 'pause')
  await page.waitForTimeout(400)
  expect((await read(page)).tick).toBe(before.tick)
  await page.click('#resume')
  await expect.poll(async () => (await read(page)).tick).toBeGreaterThan(before.tick)
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await read(page)).mode).toBe('paused')
  await page.click('#leave')
  await expect(page.locator('#start')).toBeVisible()
  expect((await read(page)).mode).toBe('menu')
})

test('results, records, the same blades again, and practice that never counts', async ({ page }) => {
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('tofu-dash:v2') ?? '{}'))
  await page.goto('/?manual&seed=5')
  await page.click('#start')
  const finish = (until: string) =>
    page.evaluate((mode) => {
      const { game } = window as never as { game: import('../src/game').Game }
      // Walk the rules with perfect dodging, then let the picture play the ending.
      if (mode === 'won') while (game.mode === 'playing') game.step({ axis: 0, target: game.route() })
      else while (game.mode === 'playing') game.step({ axis: 0 })
      for (let i = 0; i < 260; i++) window.advance(1 / 60)
      return window.probe()
    }, until)
  expect((await finish('won')).mode).toBe('won')
  await expect(page.locator('#result')).toContainText(/100/)
  await page.waitForTimeout(900)
  await fits(page)
  await shot(page, 'result-won')
  expect(await saved()).toMatchObject({ best: 100, runs: 1, arrived: 1 })
  await page.click('#same')
  const again = await read(page)
  expect(again).toMatchObject({ mode: 'playing', seed: 5, percent: 100 })
  const lost = await finish('lost')
  expect(lost.mode).toBe('lost')
  await page.waitForTimeout(900)
  await expect(page.locator('#soup')).toBeVisible()
  await fits(page)
  await shot(page, 'result-lost')
  const after = await saved()
  expect(after).toMatchObject({ best: 100, runs: 2, arrived: 1 })
  await page.click('#home')
  await page.click('#records')
  await fits(page)
  await shot(page, 'records')
  await page.click('[data-part="5"]')
  expect(await read(page)).toMatchObject({ mode: 'playing', stage: 5 })
  expect((await finish('won')).mode).toBe('won')
  expect(await saved()).toEqual(after)
})

test('a failed start explains itself in both languages and Retry works', async ({ page }) => {
  test.setTimeout(150_000)
  const fault = page.locator('#fault'),
    retry = page.getByRole('button', { name: /Thử lại.*Retry/ })
  const explained = async (kind: string, vi: string, en: string) => {
    await expect(fault).toHaveAttribute('data-kind', kind, { timeout: 20000 })
    await expect(fault.locator('[lang=vi]')).toContainText(vi)
    await expect(fault.locator('[lang=en]')).toContainText(en)
    await expect(retry).toBeInViewport()
  }
  // WebGL is refused once by null and once by an exception, then comes back.
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    const visit = Number(sessionStorage.visit ?? 0)
    sessionStorage.visit = visit + 1
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value: function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        if (type === 'webgl2' && visit === 0) return null
        if (type === 'webgl2' && visit === 1) throw Error('blocked by test')
        return Reflect.apply(original, this, [type, ...args])
      },
    })
  })
  await page.goto('/')
  await explained('webgl', 'tăng tốc đồ họa', 'hardware acceleration')
  await shot(page, 'no-webgl')
  await retry.click()
  await explained('webgl', 'tăng tốc đồ họa', 'hardware acceleration')
  expect(errors.splice(0).join()).toContain('blocked by test')
  await retry.click()
  await expect(page.locator('#start')).toBeVisible({ timeout: 20000 })
  await expect(fault).toBeHidden()
  // A model or a game module goes missing for one visit each.
  for (const file of ['**/chef.glb*', '**/kitchen.glb*', '**/src/scene.ts*']) {
    await page.route(file, (r) => r.fulfill({ status: 404, body: '' }))
    await page.reload()
    await explained('load', 'kết nối', 'connection')
    expect(errors.splice(0).join()).toContain('404')
    await page.unroute(file)
    await retry.click()
    await expect(page.locator('#start')).toBeVisible({ timeout: 20000 })
    await expect(fault).toBeHidden()
  }
  // A stalled download offers Retry, and a late arrival still starts the game.
  let release = () => {}
  await page.route('**/chef.glb*', async (r) => {
    await new Promise<void>((done) => (release = done))
    await r.continue()
  })
  await page.reload()
  await explained('slow', 'chờ thêm', 'keep waiting')
  release()
  await expect(page.locator('#start')).toBeVisible({ timeout: 20000 })
  await expect(fault).toBeHidden()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('an error inside the running game stops with a message, not a frozen picture', async ({ page }) => {
  await page.goto('/?seed=5')
  await page.click('#start')
  await expect.poll(async () => (await read(page)).tick).toBeGreaterThan(30)
  await page.evaluate(() => {
    WebGL2RenderingContext.prototype.useProgram = () => {
      throw Error('driver failure by test')
    }
  })
  await expect(page.locator('#fault')).toHaveAttribute('data-kind', 'crash')
  await expect(page.locator('#fault [lang=vi]')).toContainText('gặp lỗi')
  await expect(page.locator('#fault [lang=en]')).toContainText('error')
  expect(errors.splice(0).join()).toContain('driver failure by test')
  await page.getByRole('button', { name: /Retry/ }).click()
  await expect(page.locator('#start')).toBeVisible()
  await expect(page.locator('#fault')).toBeHidden()
})

test('a lost graphics context pauses the run and brings back the same picture', async ({ page }) => {
  await page.goto('/?seed=5')
  await page.click('#start')
  await expect.poll(async () => (await read(page)).tick, { timeout: 15000 }).toBeGreaterThan(290)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  // Mean colours of small areas, chef and tofu included: enough to notice a missing texture, light
  // or reflection.
  const picture = async () => {
    const data = (await page.screenshot({ type: 'png' })).toString('base64')
    return page.evaluate(async (src) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + src
      await image.decode()
      const c = Object.assign(document.createElement('canvas'), { width: 24, height: 15 })
      const to = c.getContext('2d', { willReadFrequently: true })!
      to.drawImage(image, 0, 0, 24, 15)
      return Array.from(to.getImageData(0, 0, 24, 15).data)
    }, data)
  }
  // The percentage flashes red after a cut, also while the run is paused.
  await expect
    .poll(() =>
      page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length),
    )
    .toBe(0)
  const whole = await picture()
  const lostAt = await read(page)
  const supported = await page.evaluate(() => {
    const ext = document
      .querySelector('canvas')!
      .getContext('webgl2')!
      .getExtension('WEBGL_lose_context')
    Object.assign(window, { restoreGL: () => ext?.restoreContext() })
    ext?.loseContext()
    return !!ext
  })
  test.skip(!supported, 'WEBGL_lose_context unavailable')
  const fault = page.locator('#fault')
  await expect(fault).toBeVisible()
  await expect(fault.locator('[lang=vi]')).toContainText('tạm dừng')
  await page.keyboard.press('p')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  expect(await read(page)).toMatchObject({ mode: 'paused', tick: lostAt.tick })
  await page.evaluate(() => (window as unknown as { restoreGL(): void }).restoreGL())
  await expect(fault).toBeHidden()
  await page.waitForTimeout(600)
  const back = await picture()
  expect(Math.max(...back.map((v, i) => Math.abs(v - whole[i])))).toBeLessThan(10)
  await page.click('#resume')
  await expect.poll(async () => (await read(page)).tick).toBeGreaterThan(lostAt.tick)
})
