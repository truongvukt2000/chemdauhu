import type { Prefs } from './storage'
import type { Event } from './game'
export class AudioFX {
  ctx?: AudioContext
  constructor(private prefs: Prefs) {}
  unlock() {
    if (!window.AudioContext) return
    this.ctx ??= new AudioContext()
    if (this.ctx.state === 'suspended') void this.ctx.resume()
  }
  sound(event: Event | 'tap' | 'start') {
    const ctx = this.ctx
    if (!ctx || this.prefs.muted || !this.prefs.volume) return
    const chirp = (
      from: number,
      to: number,
      len: number,
      delay = 0,
      type: OscillatorType = 'sine',
      power = 0.38,
    ) => {
      const osc = ctx.createOscillator(),
        g = ctx.createGain(),
        t = ctx.currentTime + delay
      osc.type = type
      osc.frequency.setValueAtTime(from, t)
      osc.frequency.exponentialRampToValueAtTime(to, t + len)
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(power * this.prefs.volume, t + 0.007)
      g.gain.exponentialRampToValueAtTime(0.0001, t + len)
      osc.connect(g).connect(ctx.destination)
      osc.start(t)
      osc.stop(t + len)
    }
    switch (event) {
      case 'tap':
        chirp(478, 920, 0.109)
        break
      case 'start':
        chirp(260, 993, 0.32)
        chirp(520, 1400, 0.24, 0.136)
        break
      case 'warn':
        chirp(1120, 851, 0.23, 0, 'triangle', 0.24)
        chirp(1860, 1790, 0.24, 0.03, 'sine', 0.096)
        break
      case 'dodge':
        chirp(530, 1560, 0.245)
        break
      case 'hit':
        chirp(202, 52, 0.309, 0, 'triangle', 0.7)
        chirp(760, 63, 0.156, 0.02)
        break
      case 'lost':
        chirp(450, 130, 0.423)
        chirp(304, 89, 0.61, 0.262)
        break
      case 'won':
        for (let i = 0; i < 5; i++) chirp(490 + i * 179, 880 + i * 245, 0.362, 0.096 * i)
        break
    }
    if (event === 'hit' || event === 'dodge') {
      const buf = ctx.createBuffer(1, Math.floor(0.16 * ctx.sampleRate), ctx.sampleRate)
      const d = buf.getChannelData(0)
      for (let i = 0; i < d.length; i++)
        d[i] = (Math.random() - 0.5) * Math.sin((i / d.length) * Math.PI) * 0.209 * this.prefs.volume
      const src = ctx.createBufferSource(),
        f = ctx.createBiquadFilter()
      src.buffer = buf
      f.type = 'bandpass'
      f.frequency.value = 2110
      src.connect(f).connect(ctx.destination)
      src.start()
    }
  }
}
