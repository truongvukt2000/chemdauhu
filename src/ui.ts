import { ico, type Icon } from './icons'
import { logo } from './logo'
import { Game } from './game'
import type { Prefs } from './storage'
import { save } from './storage'
import type { AudioFX } from './audio'

const button = (id: string, icon: Icon, title: string, style = 'circle') =>
  `<button id="${id}" class="${style}" aria-label="${title}" title="${title}">${ico(icon)}${style === 'circle' ? '' : title}</button>`
const fmt = (p: number) => (p < 10 && p >= 9.995 ? '<10%' : Number(p.toFixed(2)) + '%')
const seedFromQuery = new URLSearchParams(location.search).get('seed')
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]
export class UI {
  root = document.querySelector<HTMLElement>('#ui')!
  panel = ''
  record = false
  last = ''
  constructor(
    private g: Game,
    private p: Prefs,
    private audio: AudioFX,
    private reset: () => void,
  ) {
    this.root.addEventListener('click', (e) => {
      const id = (e.target as Element).closest('button')?.id
      if (!id) return
      audio.unlock()
      switch (id) {
        case 'start':
        case 'retry':
        case 'same':
          this.panel = ''
          this.record = false
          this.reset()
          g.reset(
            id === 'same' ? g.seed : seedFromQuery !== null ? Number(seedFromQuery) : randomSeed(),
            p.level,
          )
          audio.sound('start')
          this.render()
          return
        case 'easy':
        case 'normal':
          p.level = id
          break
        case 'panelMute':
        case 'mute':
          p.muted = !p.muted
          break
        case 'lang':
          p.lang = p.lang === 'vi' ? 'en' : 'vi'
          break
        case 'reduced':
          p.reduced = !p.reduced
          break
        case 'home':
          this.panel = ''
          this.reset()
          g.reset(0, p.level, true)
          break
        case 'pause':
        case 'resume':
          this.pause()
          return
        case 'settings':
        case 'help':
          this.panel = id
          break
        case 'gotIt':
        case 'close':
          this.panel = ''
          break
      }
      audio.sound('tap')
      save(p)
      this.render()
    })
    this.root.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement
      if (input.id !== 'volume') return
      p.volume = Number(input.value) / 100
      this.root.querySelector('output')!.textContent = input.value + '%'
      save(p)
    })
    this.root.addEventListener('change', () => {
      audio.unlock()
      audio.sound('tap')
    })
    this.render()
  }
  tr = (a: string, b: string) => (this.p.lang === 'vi' ? a : b)
  pause() {
    if (this.panel) this.panel = ''
    else if (this.g.mode === 'playing') this.g.pause()
    else if (this.g.mode === 'paused') this.g.resume()
    else return
    this.audio.sound('tap')
    this.render()
  }
  finish() {
    const { g, p } = this
    if (g.mode === 'won' && g.percent > p[g.level]) {
      p[g.level] = g.percent
      this.record = true
      save(p)
    }
    this.render()
  }
  render() {
    const { g, p, tr } = this
    const soundButton = (id = 'mute') =>
      button(
        id,
        p.muted ? 'volume-x' : 'volume-2',
        p.muted ? tr('Bật âm', 'Unmute') : tr('Tắt âm', 'Mute'),
      )
    const settings = button('settings', 'settings', tr('Cài đặt', 'Settings'))
    const help = button('help', 'circle-help', tr('Cách chơi', 'How to play'))
    const home = button('home', 'house', tr('Menu chính', 'Main menu'))
    const best = tr('Kỷ lục', 'Best')
    const easy = tr('Dễ', 'Easy'),
      normal = tr('Thường', 'Normal')
    const title = tr('Cuộc đào tẩu của đậu phụ', 'The great tofu escape')
    const retry = button('retry', 'rotate-ccw', tr('Chơi lại', 'Play again'), 'primary')
    let html = ''
    document.documentElement.lang = p.lang
    document.title = 'TOFU DASH – ' + title
    this.root.className = g.mode
    this.root.classList.toggle('reduced', p.reduced)
    if (g.mode === 'menu') {
      html = `<div class="corners"><div class="record">${ico('trophy')}<span>${best}</span> <strong>${fmt(p[p.level])}</strong></div>
   <div class="actions">${help + soundButton() + settings}</div></div>
   ${logo(title)}
   <div class="launch">
    ${button('start', 'play', tr('Bắt đầu', 'Start'), 'primary')}
    <div class="levels"><button aria-pressed="${p.level === 'easy'}" id="easy">${ico('sprout')}${easy}</button><button id="normal" aria-pressed="${p.level === 'normal'}">${ico('flame')}${normal}</button></div>
   </div>`
    } else if (g.mode === 'playing' || g.mode === 'paused') {
      html = `<div class="corners hud">
   <div class="health"><b id="percent"></b><div class="meter"><div id="fill"></div></div></div>
   <div class="stats"><span>${ico('timer')}<b id="time"></b></span><span>${ico('flag')}<b id="distance"></b></span><span>${ico('flame')}<b id="combo"></b></span></div>
   ${button('pause', 'pause', tr('Tạm dừng', 'Pause'))}</div>
   <div class="hint"></div><div class="toast"></div>`
      if (g.mode === 'paused' && !this.panel) {
        html += this.dialog(
          tr('Tạm dừng', 'Paused'),
          `<p>Seed ${g.seed} · ${p.level === 'easy' ? easy : normal}</p>${button('resume', 'play', tr('Tiếp tục', 'Resume'), 'primary')}<div class="actions">${home + button('same', 'rotate-ccw', tr('Chơi lại', 'Retry')) + help + settings}</div>`,
          false,
        )
      }
    } else {
      const won = g.mode === 'won'
      html = `<div class="outcome"><h1>${won ? tr('Thoát rồi!', 'Escaped!') : tr('Vào bát rồi!', 'In the bowl!')}</h1>
   <div class="badge">${this.record ? ico('trophy') + tr('Kỷ lục mới', 'New best') : tr('Đậu còn lại', 'Tofu left')} · ${fmt(g.percent)}</div></div>
   <div class="result">
    <div class="stats"><span>${ico('timer')}${g.elapsed.toFixed(1)}s</span><span>${ico('flag')}${g.distance} m</span><span>${ico('flame')}${tr('Chuỗi', 'Streak')} ×${g.longest}</span></div>
    <div class="actions">${home + retry + button('same', 'refresh-cw', tr('Chơi lại cùng seed', 'Replay seed'))}</div>
    <div class="caption">${p.level === 'easy' ? easy : normal} · Seed ${g.seed} · ${best} ${fmt(p[p.level])}</div>
    </div>`
    }
    if (this.panel === 'settings') {
      const vol = Math.round(100 * p.volume)
      html += this.dialog(
        tr('Cài đặt', 'Settings'),
        `
    <button class="row" id="lang">${ico('globe')}${tr('Ngôn ngữ', 'Language')}<b>${tr('Tiếng Việt', 'English')}</b>${ico('chevron-right')}</button>
    <label class="row" for="volume">${tr('Âm lượng', 'Volume')}<output>${vol}%</output></label>
    <div class="row">${soundButton('panelMute')}<input id="volume" type="range" value="${vol}" min="0" max="100"></div>
    <button class="row" id="reduced" aria-pressed="${p.reduced}">${tr('Giảm chớp và rung', 'Reduce flash and shake')}<b class="switch">${p.reduced ? ico('check') : ''}</b></button>`,
      )
    }
    if (this.panel === 'help') {
      html += this.dialog(
        tr('Cách chơi', 'How to play'),
        `
   <div class="keys"><kbd>A</kbd><kbd>D</kbd> <kbd>${ico('arrow-left')}</kbd><kbd>${ico('arrow-right')}</kbd> ${ico('hand')}</div>
   <p>${tr('Dùng A/D, phím mũi tên hoặc vuốt ngang để di chuyển.', 'Move with A/D, arrow keys or a horizontal swipe.')}</p>
   <div class="diagram"><i></i><i></i><span>•ᴗ•</span></div>
   <p>${tr('Né vạch đỏ trước khi dao chém. Ở mức Dễ, ô xanh gợi ý chỗ né. Nếu bị cắt, bạn giữ phần lớn hơn.', 'Clear the red lines before the chop. On Easy, aim for the green tile. Each cut leaves you with the larger piece.')}</p>
   <p>${tr('Về đích sau 60 giây với ít nhất 10% đậu. Né liên tiếp để tăng chuỗi.', 'Finish 60 seconds with at least 10% left. Consecutive dodges build your streak.')}</p>
   ${button('gotIt', 'check', tr('Đã hiểu', 'Got it'), 'primary')}`,
      )
    }
    this.root.innerHTML = html
    const modal = this.root.querySelector<HTMLElement>('.overlay')
    if (modal) {
      for (const el of Array.from(this.root.children))
        if (el instanceof HTMLElement && el !== modal) el.inert = true
    }

    this.last = ''
    this.update()
  }
  dialog(title: string, body: string, close = true) {
    return `<div class="overlay"><section role="dialog" aria-modal="true" aria-label="${title}">${close ? button('close', 'x', this.tr('Đóng', 'Close')) : ''}<h2>${title}</h2>${body}</section></div>`
  }
  notify(hit: boolean) {
    const el = this.root.querySelector<HTMLElement>('.toast')
    if (!el) return
    el.textContent = hit
      ? this.tr('Ái da!', 'Ouch!')
      : this.tr('Né đẹp!', 'Nice dodge!') + ' ×' + this.g.combo
    el.classList.toggle('red', hit)
    el.getAnimations().forEach((a) => a.cancel())
    el.animate(
      [
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: this.p.reduced ? '' : 'translateY(-35px)' },
      ],
      { duration: 780 },
    )
  }
  update() {
    const { g, tr } = this
    if (g.mode !== 'playing' && g.mode !== 'paused') return
    const time = Math.ceil(60 - g.elapsed)
    const id = [time, g.distance, g.combo, g.percent].join(',')
    if (this.last === id) return
    this.last = id
    const set = (key: string, value: string) => {
      this.root.querySelector(key)!.textContent = value
    }
    set('#time', Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0'))
    set('#distance', g.distance + ' m')
    set('#combo', '×' + g.combo)
    set('#percent', fmt(g.percent))
    this.root.querySelector<HTMLElement>('#fill')!.style.width = g.percent + '%'
    const names = tr(
      'Cắt đơn|Cắt chéo|Song đao|Lưới dao|Tăng tốc|Màn cuối',
      'Single|Diagonal|Twin blades|Blade grid|Rapid fire|Finale',
    ).split('|')
    set(
      '.hint',
      g.elapsed < 4
        ? tr('A / D  ·  ← →  ·  Vuốt ngang', 'A / D  ·  ← →  ·  Swipe')
        : g.stage + 1 + '/6  ·  ' + names[g.stage],
    )
  }
}
