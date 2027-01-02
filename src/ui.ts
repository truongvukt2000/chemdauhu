import { HZ } from './attacks'
import type { AudioFX } from './audio'
import { ENDING } from './director'
import type { Frame } from './frame'
import type { Game, Mode } from './game'
import { defs, Figure, figure, title } from './glyphs'
import { toDown, toLeft, toRight } from './icons'
import { resolveTier } from './quality'
import { save, type Prefs } from './storage'

export type Hooks = { run: (seed: number, from: number) => void; menu: () => void }
type Sheet = 'records' | 'help' | 'settings' | 'pause'

const vi = {
  lines: ['Ba mét nữa là tới đầu bếp.', 'Bạn sẽ còn lại bao nhiêu?'],
  best: 'Kỷ lục',
  start: 'Bắt đầu',
  records: 'Kỷ lục & luyện tập',
  help: 'Cách chơi',
  settings: 'Cài đặt',
  left: ['còn', 'cm'],
  pause: 'Dừng',
  // One caption as each part begins, and one more when the nets come.
  captions: [
    'Tới nơi, lấy góc mà cụng đầu bếp',
    'Dao bắt đầu nhanh hơn',
    'Giờ là những nhát chéo',
    'Đừng để bị thái hạt lựu',
    'Lưỡi chém tàng hình, hãy nhìn con dao',
    'Nhanh hơn nữa',
    'Đầu bếp đang chém nát cả gian bếp',
  ],
  hint: { touch: 'Kéo ngón tay sang hai bên để né', mouse: 'Di chuột hoặc A / D để né' },
  ready: { mouse: 'Đưa chuột về miếng đậu', other: 'Sẵn sàng' },
  soup: 'Bạn đã thành một bát canh miso ngon.',
  unhurt: 'Tới nơi, còn nguyên',
  hurt: 'Phần đậu tới nơi',
  lost: 'Thành canh miso, đi được',
  missing: (cm: number) => `Còn ${cm} cm nữa là tới đầu bếp`,
  record: 'Kỷ lục mới',
  first: 'Lần đầu tới nơi',
  was: (v: string) => `trước đây ${v}`,
  keep: (v: string) => `Kỷ lục ${v}`,
  tally: (hits: number, dodged: number) =>
    hits ? `Trúng ${hits} nhát, né được ${dodged}` : `Né được cả ${dodged} nhát`,
  practice: 'Lượt luyện tập, không tính kỷ lục',
  again: 'Chơi lại',
  share: 'Chia sẻ',
  copied: 'Đã chép',
  failed: 'Chưa chép được',
  same: 'Loạt dao cũ',
  home: 'Trang đầu',
  shareWon: (v: string) => `Tôi tới chỗ đầu bếp với ${v} thân đậu. TOFU DASH`,
  shareLost: (v: string) => `Tôi trượt được ${v} rồi thành canh miso. TOFU DASH`,
  close: 'Đóng',
  stats: ['Về đích còn', 'Đi xa nhất', 'Số lượt', 'Tới nơi'],
  drill: 'Luyện từng phần',
  drillNote: 'Bắt đầu từ phần 2 trở đi thì không tính kỷ lục.',
  parts: [
    'Nhát đơn',
    'Nhanh dần',
    'Nhát chéo và lưới',
    'Lưỡi tàng hình',
    'Nhanh gấp đôi',
    'Nát gian bếp',
  ],
  how: [
    'Bạn là miếng đậu phụ. Đậu tự trượt về phía đầu bếp, bạn chỉ lo né sang hai bên.',
    'Lưỡi dao đi qua đâu, đậu đứt ở đó. Phần lớn hơn trượt tiếp.',
    'Còn dưới 10% thì thành canh miso.',
    'Tới nơi, góc đậu cụng thẳng vào trán đầu bếp.',
  ],
  keys: [
    ['Chuột', 'đậu đi theo con trỏ'],
    ['A D hoặc ← →', 'sang trái, sang phải'],
    ['Cảm ứng', 'kéo ngón tay ở bất cứ đâu'],
    ['Esc', 'tạm dừng'],
    ['Enter', 'bắt đầu, chơi lại'],
  ],
  language: 'Ngôn ngữ',
  volume: 'Âm lượng',
  sound: 'Âm thanh',
  graphics: 'Đồ họa',
  tiers: { auto: 'Tự động', low: 'Thấp', medium: 'Vừa', high: 'Cao' },
  using: (v: string) => `Đang dùng mức ${v.toLowerCase()}`,
  calm: 'Giảm chớp và rung',
  on: 'Bật',
  off: 'Tắt',
  paused: 'Tạm dừng',
  resume: 'Chơi tiếp',
  restart: 'Chơi lại từ đầu',
}
const en: typeof vi = {
  lines: ['Three metres to the chef.', 'How much of you will arrive?'],
  best: 'Best',
  start: 'Start',
  records: 'Records & practice',
  help: 'How to play',
  settings: 'Settings',
  left: ['', 'cm left'],
  pause: 'Pause',
  captions: [
    'Get there and bump the chef with a corner',
    'The slashes are getting quicker',
    'Now he crosses them',
    'Don’t get diced',
    'The blades are invisible, read the knife',
    'Faster still',
    'He is carving up the whole kitchen',
  ],
  hint: { touch: 'Drag left or right to dodge', mouse: 'Move the mouse or use A / D to dodge' },
  ready: { mouse: 'Bring the mouse back to the tofu', other: 'Get ready' },
  soup: 'You made a very good miso soup.',
  unhurt: 'Arrived in one piece',
  hurt: 'What arrived of you',
  lost: 'Miso soup, after',
  missing: (cm) => `${cm} cm short of the chef`,
  record: 'New best',
  first: 'First arrival',
  was: (v) => `was ${v}`,
  keep: (v) => `Best ${v}`,
  tally: (hits, dodged) =>
    hits ? `Cut ${hits === 1 ? 'once' : `${hits} times`}, dodged ${dodged}` : `Dodged all ${dodged}`,
  practice: 'Practice run, records stay as they are',
  again: 'Play again',
  share: 'Share',
  copied: 'Copied',
  failed: 'Could not copy',
  same: 'Same slashes',
  home: 'Home',
  shareWon: (v) => `I reached the chef with ${v} of my tofu left. TOFU DASH`,
  shareLost: (v) => `I slid ${v} and became miso soup. TOFU DASH`,
  close: 'Close',
  stats: ['Best arrival', 'Farthest', 'Runs', 'Arrivals'],
  drill: 'Practise one part',
  drillNote: 'Runs that start at part 2 or later leave your records alone.',
  parts: [
    'Single slashes',
    'Quicker',
    'Crosses and nets',
    'Invisible blades',
    'Twice as fast',
    'The kitchen falls',
  ],
  how: [
    'You are a block of tofu. It slides towards the chef by itself; you only dodge left and right.',
    'A blade cuts exactly where it passes. The larger piece slides on.',
    'Below 10% you are miso soup.',
    'Get there and your corner goes straight into his forehead.',
  ],
  keys: [
    ['Mouse', 'the tofu follows the pointer'],
    ['A D or ← →', 'left and right'],
    ['Touch', 'drag a finger anywhere'],
    ['Esc', 'pause'],
    ['Enter', 'start, play again'],
  ],
  language: 'Language',
  volume: 'Volume',
  sound: 'Sound',
  graphics: 'Graphics',
  tiers: { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High' },
  using: (v) => `Now using ${v.toLowerCase()}`,
  calm: 'Less flashing and shaking',
  on: 'On',
  off: 'Off',
  paused: 'Paused',
  resume: 'Continue',
  restart: 'Start over',
}

// Play time in seconds at which each caption appears, in the order of `captions`.
const CUES = [0.35, 10, 20, 26.3, 30, 40, 50],
  CAPTION = 2.1,
  COUNT = 0.6
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const reset = (el: Element) => el.getAnimations().forEach((a) => a.cancel())

export class UI {
  root = document.querySelector<HTMLElement>('#ui')!
  // True while a full-screen image hides the 3D picture.
  covered = false
  private mode?: Mode
  private sheets: { name: Sheet; opener?: string }[] = []
  private percent = new Figure()
  private left = new Figure(true)
  private score = new Figure()
  private steam = new Steam()
  private shown = 100
  private rate = 0
  private tick = 0
  private end = -1
  private caption = -1
  private done = false
  private served = false
  private hinted = false
  // The whole length of the breath after Continue, and whether the mouse ended the pause.
  private breath = 0
  private clicked = false
  // The picture on the plate, and the shape of the one that should be there.
  private soup?: HTMLImageElement
  private upright?: boolean
  constructor(
    private g: Game,
    private p: Prefs,
    private audio: AudioFX,
    private hooks: Hooks,
  ) {
    // Screen readers get the final number once, not every step of the count.
    this.score.el.setAttribute('aria-hidden', 'true')
    this.render()
    this.root.classList.add('dawn')
    this.root.addEventListener('click', (e) => {
      const target = e.target as Element
      const button = target.closest('button')
      if (button) {
        this.clicked = (e as PointerEvent).pointerType === 'mouse'
        this.audio.unlock()
        this.audio.tap()
        this.press(button)
      } else if (target.id === 'veil') {
        this.clicked = (e as PointerEvent).pointerType === 'mouse'
        this.back()
      }
    })
    this.root.addEventListener('input', (e) => {
      const slider = e.target as HTMLInputElement
      if (slider.id !== 'volume') return
      this.p.volume = Number(slider.value) / 100
      slider.style.setProperty('--at', `${slider.value}%`)
      save(this.p)
    })
    // A phone turned over the soup gets the picture for its new shape.
    // While one finger steers, a second one never produces a click.
    this.root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || e.isPrimary || !(e.target instanceof Element)) return
      if (e.target.closest('#pause')) this.pause()
    })
    window.addEventListener('resize', () => {
      if (this.g.mode === 'lost') void this.cook()
      this.peek()
    })
    window.addEventListener('pointerdown', () => this.audio.unlock())
    window.addEventListener('keydown', (e) => {
      this.audio.unlock()
      if (e.repeat || (e.code !== 'Enter' && e.code !== 'Space')) return
      // A focused button answers for itself.
      if (this.root.inert || this.sheets.length || (e.target as Element).closest?.('button, input'))
        return
      if (this.g.mode !== 'menu' && !this.done) return
      e.preventDefault()
      this.run(this.g.mode === 'menu' ? 0 : this.g.from)
    })
  }
  private get t() {
    return this.p.lang === 'en' ? en : vi
  }
  private $<E extends Element = HTMLElement>(id: string) {
    return this.root.querySelector<E>('#' + id)!
  }
  // ---------------------------------------------------------------- numbers
  private decimal(v: number) {
    // Never round up: 99.97 is not unhurt.
    const s = (Math.floor(v * 10 + 1e-6) / 10).toFixed(1)
    return this.p.lang === 'en' ? s : s.replace('.', ',')
  }
  private share(v: number) {
    return this.decimal(v) + '%'
  }
  private links(all: Record<string, string>) {
    return Object.entries(all)
      .map(([id, label]) => `<button id="${id}"><span>${label}</span></button>`)
      .join('')
  }
  // Reaching the chef once means the whole board has been crossed.
  private get farthest() {
    return this.p.best ? 300 : this.p.far
  }
  // ---------------------------------------------------------------- pages
  private render() {
    const { t, p } = this
    document.documentElement.lang = p.lang
    this.root.innerHTML = `${defs}
<div id="front">
  <h1>${title()}</h1>
  <div class="entry">
    <p class="lines">${t.lines.join('<br>')}</p>
    <p class="best" id="best"></p>
    <button id="start" class="solid">${t.start}</button>
    <nav>${this.links({ help: t.help, settings: t.settings, records: t.records })}</nav>
  </div>
</div>
<div id="hud">
  <div id="remains"></div>
  <div id="distance"><span>${t.left[0]}</span><span>${t.left[1]}</span></div>
  <div class="track">${'<i></i>'.repeat(7)}<b></b></div>
  <button id="pause">${t.pause}</button>
</div>
<p id="caption" role="status"></p>
<p id="ready" role="status"><span></span><i></i></p>
<p id="hint"></p>
<div id="soup" aria-hidden="true"><div class="plate"></div><p>${t.soup}</p></div>
<section id="result" class="panel" aria-live="polite"><div></div></section>
<div id="veil"></div>
<div id="sheet" class="panel" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1"><div></div></div>
<i id="more">${toDown}</i>`
    this.$('sheet').addEventListener('scroll', () => this.peek(), { passive: true })
    this.$('remains').append(this.percent.el)
    this.$('distance').insertBefore(this.left.el, this.$('distance').lastChild)
    if (this.soup) this.$('soup').firstElementChild!.append(this.soup, this.steam.canvas)
    this.caption = -1
    this.mode = undefined
    this.welcome()
    this.fill()
    this.show()
  }
  private welcome() {
    const { t, p } = this
    this.$('best').innerHTML = p.best
      ? `${t.best} ${figure(this.share(p.best))}`
      : p.far
        ? `${t.best} ${figure(String(p.far), 'cm')}`
        : ''
  }
  private sheet(name: Sheet) {
    const { t, p, g } = this
    const head = (name: string) =>
      `<header><h2 id="sheet-title">${name}</h2><nav>${this.links({ close: t.close })}</nav></header>`
    if (name === 'pause')
      return `<h2 id="sheet-title">${t.paused}</h2>
<div class="score">${figure(this.decimal(g.percent), '%')}</div>
<p class="note">${[t.left[0], Math.ceil(g.left), t.left[1]].join(' ').trim()}</p>
<button id="resume" class="solid">${t.resume}</button>
<nav>${this.links({ restart: t.restart, options: t.settings, leave: t.home })}</nav>`
    if (name === 'records') {
      const stats = [
        p.best ? figure(this.share(p.best)) : '–',
        this.farthest ? figure(String(this.farthest), 'cm') : '–',
        figure(String(p.runs)),
        figure(String(p.arrived)),
      ]
      return `${head(t.records)}
<dl class="stats">${stats.map((v, i) => `<div><dt>${t.stats[i]}</dt><dd>${v}</dd></div>`).join('')}</dl>
<h3>${t.drill}</h3>
<div class="parts">${t.parts.map((v, i) => `<button data-part="${i}">${figure(String(i + 1))}<span>${v}</span><small>${300 - i * 50} cm</small></button>`).join('')}</div>
<p class="note">${t.drillNote}</p>`
    }
    if (name === 'help')
      return `${head(t.help)}
${t.how.map((v) => `<p>${v}</p>`).join('')}
<dl class="keys">${t.keys.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`
    const choice = (id: string, label: string, on: boolean) =>
      `<button id="${id}" aria-pressed="${on}"><span>${label}</span></button>`
    const row = (label: string, body: string, note = '') =>
      `<div class="row" role="group" aria-label="${label}"><span>${label}</span><div>${body}</div>${note}</div>`
    const volume = Math.round(p.volume * 100)
    return `${head(t.settings)}
${row(t.language, choice('vi', 'Tiếng Việt', p.lang === 'vi') + choice('en', 'English', p.lang === 'en'))}
${row(t.sound, choice('sound-on', t.on, !p.muted) + choice('sound-off', t.off, p.muted))}
<label class="row"><span>${t.volume}</span><input id="volume" type="range" min="0" max="100" value="${volume}" style="--at:${volume}%"></label>
${row(
  t.graphics,
  (['auto', 'low', 'medium', 'high'] as const)
    .map((k) => choice(k, t.tiers[k], p.graphics === k))
    .join(''),
  `<small id="tier">${t.using(t.tiers[resolveTier(p.graphics)])}</small>`,
)}
${row(t.calm, choice('calm-on', t.on, p.reduced) + choice('calm-off', t.off, !p.reduced))}`
  }
  // ---------------------------------------------------------------- dialogs
  private open(name: Sheet, opener?: string) {
    this.sheets.push({ name, opener })
    this.fill()
    this.show()
    const first = name === 'pause' ? this.$('resume') : this.$('sheet')
    first.focus({ preventScroll: true })
  }
  private back() {
    const closed = this.sheets.pop()
    if (closed?.name === 'pause') {
      this.g.resume()
      ;(document.activeElement as HTMLElement | null)?.blur()
    }
    this.fill()
    this.show()
    if (closed?.opener) this.$(closed.opener)?.focus({ preventScroll: true })
  }
  private fill() {
    const top = this.sheets.at(-1)
    if (!top) return
    this.$('sheet').firstElementChild!.innerHTML = this.sheet(top.name)
    this.$('sheet').scrollTop = 0
    this.peek()
  }
  // Says whether something is still hidden below the lower edge of a dialog.
  private peek() {
    const el = this.$('sheet')
    el.classList.toggle('longer', el.scrollHeight - el.scrollTop - el.clientHeight > 12)
  }
  // Brings the page in line with the open dialog, and keeps the keyboard out of everything behind it.
  private show() {
    const top = this.sheets.at(-1)
    this.root.classList.toggle('asking', !!top)
    this.$('sheet').inert = !top
    this.$('front').inert = !!top || this.g.mode !== 'menu'
    this.$('hud').inert = !!top || this.g.mode !== 'playing'
    this.$('result').inert = !!top || !this.done
  }
  // Escape, or the page losing the player's attention.
  pause() {
    this.clicked = false
    if (this.sheets.length) this.back()
    else if (this.g.mode === 'playing') {
      this.g.pause()
      this.open('pause')
    }
  }
  private press(button: HTMLButtonElement) {
    const { id } = button
    const { p, g } = this
    if (button.dataset.part) return this.run(Number(button.dataset.part))
    switch (id) {
      case 'start':
        return this.run(0)
      case 'retry':
      case 'restart':
        return this.run(g.from)
      case 'same':
        return this.run(g.from, g.seed)
      case 'home':
      case 'leave':
        this.sheets = []
        this.hooks.menu()
        return this.enter()
      case 'pause':
        return this.pause()
      case 'resume':
      case 'close':
        return this.back()
      case 'records':
      case 'help':
      case 'settings':
        return this.open(id, id)
      case 'options':
        return this.open('settings', id)
      case 'share':
        return void this.send(button)
    }
    if (id === 'vi' || id === 'en') p.lang = id
    else if (id === 'auto' || id === 'low' || id === 'medium' || id === 'high') p.graphics = id
    else if (id.startsWith('sound-')) p.muted = id === 'sound-off'
    else if (id.startsWith('calm-')) p.reduced = id === 'calm-on'
    else return
    save(p)
    const at = this.$('sheet').scrollTop
    if (id === 'vi' || id === 'en') this.render()
    else this.fill()
    this.$('sheet').scrollTop = at
    this.$(id).focus({ preventScroll: true })
  }
  private async send(button: HTMLButtonElement) {
    const { t, g } = this
    const text = g.mode === 'won' ? t.shareWon(this.share(g.percent)) : t.shareLost(`${g.distance} cm`)
    const url = `${location.origin}${location.pathname}?seed=${g.seed}`
    try {
      if (navigator.share) await navigator.share({ text, url })
      else {
        await navigator.clipboard.writeText(`${text} ${url}`)
        button.firstElementChild!.textContent = t.copied
      }
    } catch (error) {
      if ((error as Error).name !== 'AbortError') button.firstElementChild!.textContent = t.failed
    }
  }
  // ---------------------------------------------------------------- a run
  private run(from: number, seed = pick()) {
    ;(document.activeElement as HTMLElement | null)?.blur()
    this.hinted = this.p.runs > 0
    if (!from) {
      this.p.runs++
      save(this.p)
    }
    this.sheets = []
    this.audio.unlock()
    this.audio.start()
    this.hooks.run(seed, from)
    this.enter()
    void this.cook()
  }
  // Fetch the soup during the first run, long before anyone can need it.
  private async cook() {
    const tall = innerWidth < innerHeight
    if (this.upright === tall) return
    this.upright = tall
    const old = this.root.classList.contains('tall')
    // Turned back before the other picture came: the right one is still there.
    if (this.soup && old === tall) return
    const img = new Image()
    img.alt = ''
    img.src = `${import.meta.env.BASE_URL}${tall ? 'soup-tall' : 'soup'}.webp`
    try {
      await img.decode()
    } catch {
      // A missing picture is no disaster: what was on screen simply stays there.
      if (this.upright === tall) this.upright = this.soup && old
      return
    }
    if (this.upright !== tall) return
    this.soup?.remove()
    this.soup = img
    this.root.classList.toggle('tall', tall)
    this.$('soup').firstElementChild!.append(img, this.steam.canvas)
  }
  private enter() {
    const { g } = this
    this.mode = g.mode
    this.end = -1
    this.root.dataset.mode = g.mode
    if (g.mode !== 'paused') {
      this.done = this.served = this.covered = false
      this.breath = 0
      this.root.classList.remove('done', 'served', 'holding')
    }
    // Words about the run leave with it, also when the player goes home in the middle of one.
    if (g.mode !== 'playing' && g.mode !== 'paused') {
      this.say(-1)
      this.$('hint').classList.remove('on')
    }
    if (g.mode === 'menu') this.welcome()
    else this.root.classList.remove('dawn')
    if (g.mode === 'won' || g.mode === 'lost') {
      this.settle()
      if (g.mode === 'lost') void this.cook()
    }
    this.show()
  }
  private settle() {
    const { t, p, g } = this
    const won = g.mode === 'won',
      counted = g.from === 0
    const before = p.best ? this.share(p.best) : p.far ? `${p.far} cm` : ''
    const record =
      counted &&
      (won ? g.percent > p.best && this.share(g.percent) !== before : !p.best && g.distance > p.far)
    const red: string[] = []
    if (!won) red.push(t.missing(Math.max(1, 300 - g.distance)))
    if (record)
      red.push([won && !p.best ? t.first : t.record, before && t.was(before)].filter(Boolean).join(', '))
    const grey = [t.tally(g.hits, g.dodged)]
    if (!counted) grey.push(t.practice)
    else if (!record && before) grey.push(t.keep(before))
    if (counted) {
      if (won) {
        p.arrived++
        p.best = Math.max(p.best, g.percent)
      } else p.far = Math.max(p.far, g.distance)
      save(p)
    }
    const heading = won ? (g.hits ? t.hurt : t.unhurt) : t.lost
    this.$('result').firstElementChild!.innerHTML = `<h2>${heading}</h2>
<div class="score"><span class="unseen">${won ? this.share(g.percent) : `${g.distance} cm`}</span></div>
${red.map((v) => `<p class="red">${v}</p>`).join('')}
<p class="note">${grey.join('<br>')}</p>
<button id="retry" class="solid">${t.again}</button>
<nav>${this.links({ share: t.share, same: t.same, home: t.home })}</nav>`
    this.root.querySelector('#result .score')!.append(this.score.el)
  }
  private say(index: number) {
    if (index === this.caption) return
    this.caption = index
    const el = this.$('caption')
    if (index >= 0) el.textContent = this.t.captions[index]
    el.classList.toggle('on', index >= 0)
  }
  // ---------------------------------------------------------------- every frame
  update(f: Frame) {
    const { g } = this
    if (g.mode !== this.mode || f.end < this.end) this.enter()
    this.root.classList.toggle('calm', f.reduced)
    if (g.mode === 'playing' || g.mode === 'paused') this.hud(f)
    else if (f.end >= 0) this.ending(f)
    this.end = f.end
  }
  private hud(f: Frame) {
    const { g } = this
    const target = g.percent,
      skipped = Math.abs(f.tick - this.tick) > HZ / 3
    this.tick = f.tick
    // The pause panel shows the true figure, so the count-down must not stand still half way.
    if (skipped || target > this.shown || g.mode === 'paused') this.shown = target
    else if (target < this.shown) {
      if (!this.rate) {
        this.rate = (this.shown - target) / 0.35
        const fire = { color: 'var(--fire)' }
        reset(this.$('remains'))
        this.$('remains').animate([fire, { ...fire, offset: 0.45 }, { color: 'var(--ink)' }], 900)
      }
      this.shown = Math.max(target, this.shown - this.rate * f.dt)
    }
    if (this.shown === target) this.rate = 0
    this.percent.set(this.decimal(this.shown), '%')
    this.left.set(String(Math.ceil(g.left)))
    const done = clamp(f.tick / (60 * HZ))
    this.$('hud').style.setProperty('--done', done.toFixed(4))

    // The run stands still for a breath after a pause: say so, and show how long it lasts.
    const hold = g.mode === 'playing' ? f.hold : 0
    const ready = this.$('ready')
    if (hold > 0 !== this.breath > 0) {
      this.breath = hold
      this.root.classList.toggle('holding', hold > 0)
      if (hold) ready.firstElementChild!.textContent = this.t.ready[this.clicked ? 'mouse' : 'other']
    }
    if (hold) ready.style.setProperty('--rest', (hold / this.breath).toFixed(3))

    const now = f.tick / HZ
    let cue = CUES.length - 1
    while (cue && CUES[cue] > now) cue--
    this.say(now >= CUES[cue] && now < CUES[cue] + CAPTION ? cue : -1)
    // Early enough to try it before the first blade lands.
    const hint = !this.hinted && now > 0.6 && now < 7 && Math.abs(g.x) < 0.4
    const el = this.$('hint')
    if (hint !== el.classList.contains('on')) {
      const touch = matchMedia('(pointer: coarse)').matches
      if (hint) el.innerHTML = toLeft + this.t.hint[touch ? 'touch' : 'mouse'] + toRight
      el.classList.toggle('on', hint)
      // Once it has gone it does not come back.
      if (!hint) this.hinted = true
    }
  }
  private ending(f: Frame) {
    const { g } = this
    const won = g.mode === 'won'
    if (!won && !this.served && this.soup && f.end >= ENDING.soup) {
      this.served = this.covered = true
      this.root.classList.add('served')
    }
    if (this.served) this.steam.draw(f.reduced ? 0 : f.dt, this.root.classList.contains('tall'))
    const at = won ? ENDING.panel : ENDING.served
    if (f.end < at) return
    if (!this.done) {
      this.done = true
      this.root.classList.add('done')
      this.show()
      this.$('retry').focus({ preventScroll: true })
    }
    const k = 1 - (1 - clamp((f.end - at) / COUNT)) ** 3
    if (won) this.score.set(this.decimal(g.percent * k), '%')
    else this.score.set(String(Math.round(g.distance * k)), 'cm')
  }
}

// ?seed=123 fixes the first run of a visit; after it every run is new, so the address lets go of it.
function pick() {
  const url = new URL(location.href)
  const seed = url.searchParams.get('seed')
  if (seed !== null) {
    url.searchParams.delete('seed')
    history.replaceState(history.state, '', url)
  }
  return seed && /^\d+$/.test(seed) ? Number(seed) >>> 0 : Math.floor(Math.random() * 2 ** 32)
}

// Steam over the soup: a few soft torn clouds on a small canvas, which the browser blurs by enlarging.
const WISPS = 18
class Steam {
  canvas = document.createElement('canvas')
  private puffs: HTMLCanvasElement[] = []
  private time = 40
  // With dt 0 it stands still: drawn once, then left alone.
  draw(dt: number, tall: boolean) {
    this.time += dt
    const w = tall ? 180 : 320,
      h = tall ? 320 : 160
    if (this.canvas.width !== w) {
      this.canvas.width = w
      this.canvas.height = h
    } else if (!dt) return
    if (!this.puffs.length) this.puffs = [1, 2, 3, 4].map(puff)
    const c = this.canvas.getContext('2d')
    if (!c) return
    c.clearRect(0, 0, w, h)
    // Both pictures show the same bowl; the upright one is closer and starts a little further left.
    // Here it is 515 wide, its middle at 180 and its far rim at a height of 125.
    const near = tall ? 0.321 : 0.252,
      left = tall ? 20 : 0
    for (let i = 0; i < WISPS; i++) {
      const age = this.time / (7 + (i % 5)) + i * 0.377,
        k = age % 1,
        turn = Math.floor(age) * 2.4 + i * 1.7
      // It gathers in front of the far wall of the bowl and leaves as tall thin strands.
      const x =
          205 + Math.sin(turn) * 135 * (1 - k * 0.3) + Math.sin(this.time * 0.3 + i) * 22 * k + k * 16,
        y = 225 - k * 215,
        wide = near * (135 + k * 140),
        high = near * (150 + k * 260),
        lean = Math.sin(turn * 3 + this.time * 0.2) * 0.22
      c.globalAlpha = Math.sin(Math.PI * k ** 0.8) ** 1.3 * (0.44 - k * 0.2)
      c.setTransform(
        Math.cos(lean) * wide,
        Math.sin(lean) * wide,
        -Math.sin(lean) * high,
        Math.cos(lean) * high,
        (x + left) * near,
        y * near,
      )
      c.drawImage(this.puffs[i % 4], -0.5, -0.5, 1, 1)
    }
    c.setTransform(1, 0, 0, 1, 0, 0)
  }
}
function puff(seed: number) {
  const n = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = n
  const c = canvas.getContext('2d')
  if (!c) return canvas
  const hash = (x: number, y: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453
    return v - Math.floor(v)
  }
  const ease = (t: number) => t * t * (3 - 2 * t)
  const noise = (x: number, y: number) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      u = ease(x - i),
      v = ease(y - j)
    const top = hash(i, j) * (1 - u) + hash(i + 1, j) * u
    return top * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v
  }
  const image = c.createImageData(n, n)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x - n / 2, y - n / 2) / (n / 2)
      const cloud = noise(x / 19, y / 34) * 0.72 + noise(x / 9, y / 20) * 0.28
      const at = (y * n + x) * 4
      image.data.set([232, 234, 238], at)
      image.data[at + 3] = 255 * ease(clamp(1 - r)) * ease(clamp((cloud - 0.2) * 1.5))
    }
  c.putImageData(image, 0, 0)
  return canvas
}
