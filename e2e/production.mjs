import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const gameURL = new URL(process.env.GAME_URL || 'http://127.0.0.1:4173/')
gameURL.searchParams.set('seed', '8172')
await mkdir('screenshots', { recursive: true })
for (const engine of [chromium, webkit]) {
  const name = engine.name()
  const browser = await engine.launch(engine === chromium ? { channel: 'chromium' } : {})
  try {
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: mobile ? 2 : 1,
      })
      page.setDefaultTimeout(8000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      page.on('response', (res) => {
        if (res.status() >= 400) errors.push(res.url())
      })
      try {
        await page.goto(gameURL.href)
        await page.waitForSelector('#start')
        assert.equal(await page.evaluate(() => typeof window.probe), 'undefined')
        await page.evaluate(() => document.fonts.ready)
        const shot = (state) =>
          page.screenshot({
            path: 'screenshots/' + name + (mobile ? '-mobile-' : '-desktop-') + state + '.png',
          })
        await shot('menu')
        if (mobile) await page.tap('#start')
        else await page.click('#start')
        await page.waitForFunction(() => document.querySelector('#distance')?.textContent === '5 m')
        await shot('play')
        await page.click('#pause')
        await page.click('#settings')
        await page.click('#lang')
        await page.click('#close')
        await page.click('#resume')
        await page.waitForFunction(() => document.querySelector('#percent')?.textContent !== '100%')
        assert.equal(await page.locator('#percent').textContent(), '67.46%')
        await page.keyboard.press('Escape')
        await page.click('#home')
        assert.equal(await page.locator('#start').textContent(), 'Start')
        assert.deepEqual(errors, [])
        console.log(name, mobile ? 'mobile' : 'desktop', 'passed')
      } finally {
        if (errors.length) console.log(errors)
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
