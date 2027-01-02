// Smoke test of a real build: node e2e/production.mjs, or GAME_URL=https://… to check a deployed one.
import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const gameURL = new URL(process.env.GAME_URL || 'http://127.0.0.1:4173/')
gameURL.searchParams.set('seed', '5')
await mkdir('screenshots', { recursive: true })
async function check(engine, mobile) {
  const name = `${engine.name()}-${mobile ? 'mobile' : 'desktop'}`
  const browser = await engine.launch(engine === chromium ? { channel: 'chromium' } : {})
  const errors = []
  try {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      deviceScaleFactor: mobile ? 2 : 1,
    })
    page.setDefaultTimeout(20000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('response', (r) => r.status() >= 400 && errors.push(r.url()))
    const shot = (state) => page.screenshot({ path: `screenshots/${name}-${state}.png` })
    await page.goto(gameURL.href)
    await page.waitForSelector('#start')
    // Test hooks must not ship.
    assert.equal(await page.evaluate(() => typeof window.probe), 'undefined')
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(1200)
    await shot('title')
    if (mobile) await page.tap('#start')
    else await page.click('#start')
    const label = (id) =>
      page
        .locator(id)
        .evaluate(
          (el) => el.textContent + (el.querySelector('[aria-label]')?.getAttribute('aria-label') ?? ''),
        )
    const far = await label('#distance')
    await page.waitForTimeout(3000)
    assert.notEqual(await label('#distance'), far)
    await shot('play')
    await page.click('#pause')
    await page.click('#options')
    await page.click('#en')
    await page.click('#close')
    await page.click('#resume')
    // Standing still, the tofu must end up as soup.
    await page.waitForFunction(
      () => document.querySelector('#result #retry')?.getClientRects().length,
      undefined,
      { timeout: 45000 },
    )
    await page.waitForTimeout(900)
    await shot('soup')
    await page.click('#home')
    await page.waitForSelector('#start')
    assert.equal((await page.locator('#start').textContent()).trim(), 'Start')
    assert.deepEqual(errors, [])
    console.log(name, 'passed')
  } catch (e) {
    console.log(name, 'FAILED', errors)
    throw e
  } finally {
    await browser.close()
  }
}
// Each pair shares nothing, but two at a time keeps the frame rate honest.
await Promise.all([check(chromium, false), check(webkit, true)])
await Promise.all([check(chromium, true), check(webkit, false)])
