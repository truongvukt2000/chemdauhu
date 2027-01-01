import type { Difficulty } from './attacks'
export type Prefs = {
  lang: 'vi' | 'en'
  level: Difficulty
  volume: number
  muted: boolean
  reduced: boolean
  easy: number
  normal: number
}
const key = 'tofu-dash:v1'
export function load(): Prefs {
  const defaults: Prefs = {
    lang: 'vi',
    level: 'normal',
    volume: 0.52,
    muted: false,
    reduced: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    easy: 0,
    normal: 0,
  }
  try {
    const d = JSON.parse(localStorage.getItem(key) || 'null')
    if (d) {
      for (const k of ['easy', 'normal', 'volume'] as const)
        if (Number.isFinite(d[k]) && d[k] >= 0 && d[k] <= (k === 'volume' ? 1 : 100)) defaults[k] = d[k]
      if (d.lang === 'en') defaults.lang = 'en'
      if (d.level === 'easy') defaults.level = 'easy'
      for (const k of ['muted', 'reduced'] as const) if (typeof d[k] === 'boolean') defaults[k] = d[k]
    }
  } catch {}
  return defaults
}
export function save(p: Prefs) {
  try {
    localStorage.setItem(key, JSON.stringify(p))
  } catch {}
}
