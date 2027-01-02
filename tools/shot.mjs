// Pictures of the game at exact moments, for looking at and for comparing with a reference frame.
//   node tools/shot.mjs out.jpg 2.65            play time in seconds, perfect dodging
//   node tools/shot.mjs out.jpg 2.65,4.1,20     several moments in one sheet
// Options: --size 1110x557  --seed 1  --from 0  --hit (stand still)  --tier high|medium|low
//   --menu  --lang en  --ref frame.jpg (put a reference frame beside it)  --crop x,y,w,h (0..1)
//   --zoom 2  --ui (keep the interface; hidden otherwise)  --eval "js run before each picture"
// Needs: npx vite --mode e2e --host 127.0.0.1 --port 5190 --strictPort   (or set URL)
import { chromium } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
const args = process.argv.slice(2),
  opt = {}
const rest = []
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) rest.push(args[i])
  else if (['hit', 'menu', 'ui'].includes(args[i].slice(2))) opt[args[i].slice(2)] = true
  else opt[args[i].slice(2)] = args[++i]
}
const [out, list = '0'] = rest
const [width, height] = (opt.size ?? '1110x557').split('x').map(Number)
const browser = await chromium.launch({ channel: 'chromium' })
const page = await browser.newPage({
  viewport: { width, height },
  deviceScaleFactor: Number(opt.zoom ?? 1),
})
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
page.on(
  'console',
  (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 400)),
)
await page.addInitScript(
  ([graphics, lang]) =>
    localStorage.setItem('tofu-dash:v2', JSON.stringify({ graphics, lang, muted: true })),
  [opt.tier ?? 'high', opt.lang ?? 'vi'],
)
await page.goto((process.env.URL ?? 'http://127.0.0.1:5190/') + '?manual')
await page.waitForFunction(() => window.jump, undefined, { timeout: 60000 })
if (!opt.ui && !opt.menu) await page.addStyleTag({ content: '#ui{opacity:0!important}' })
const shots = []
for (const at of list.split(',').map(Number)) {
  if (opt.menu) await page.evaluate((t) => window.advance(t), at)
  else
    console.log(
      at,
      JSON.stringify(
        await page.evaluate(
          ([t, o]) => window.jump(t, o),
          [at, { seed: Number(opt.seed ?? 1), from: Number(opt.from ?? 0), dodge: !opt.hit }],
        ),
      ),
    )
  // The interface fades and slides in real time.
  if (opt.ui || opt.menu) await page.waitForTimeout(1500)
  if (opt.eval) console.log(JSON.stringify(await page.evaluate(opt.eval)))
  // In manual mode nothing redraws by itself, so the last frame is still on the canvas for this shot.
  const box = opt.crop?.split(',').map(Number)
  shots.push([
    at,
    await page.screenshot({
      type: 'jpeg',
      quality: 92,
      clip: box && {
        x: box[0] * width,
        y: box[1] * height,
        width: box[2] * width,
        height: box[3] * height,
      },
    }),
  ])
}
if (shots.length === 1 && !opt.ref) await writeFile(out, shots[0][1])
else {
  const sheet = await browser.newPage({ viewport: { width: 400, height: 300 } })
  const cols = opt.ref ? 1 : Math.min(3, shots.length),
    w = opt.ref ? 1110 : Math.round(1500 / cols)
  const src = (b) => `data:image/jpeg;base64,${b.toString('base64')}`
  const cell = (b, label) =>
    `<figure><img src="${src(b)}" style="width:${w}px"><figcaption>${label}</figcaption></figure>`
  // Saved reference frames hold the picture at x 0–1110, y 28–585.
  const ref = opt.ref
    ? `<figure><div style="width:1110px;height:557px;overflow:hidden"><img src="${src(await readFile(opt.ref))}" style="margin-top:-28px"></div><figcaption>reference</figcaption></figure>`
    : ''
  await sheet.setContent(
    `<style>body{margin:0;background:#333;color:#fff;font:13px system-ui;display:grid;grid-template-columns:repeat(${cols},${w}px);gap:4px;width:max-content}figure{margin:0}img{display:block}</style>${ref}${shots.map(([at, b]) => cell(b, `t=${at}`)).join('')}`,
  )
  await writeFile(out, await sheet.locator('body').screenshot({ type: 'jpeg', quality: 90 }))
}
await browser.close()
