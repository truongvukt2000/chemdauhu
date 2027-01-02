export type Prefs = {
  graphics: 'auto' | 'low' | 'medium' | 'high'
  lang: 'vi' | 'en'
  volume: number
  muted: boolean
  reduced: boolean
  // Best runs: percent left at the finish, and centimetres covered by runs that fell short.
  best: number
  far: number
  // Runs started, and how many of them arrived.
  runs: number
  arrived: number
}
// Version 2: the rules changed, so older records do not carry over. Settings do.
const key = 'tofu-dash:v2',
  old = 'tofu-dash:v1'
export function load(): Prefs {
  const p: Prefs = {
    graphics: 'auto',
    lang: 'vi',
    volume: 0.6,
    muted: false,
    reduced: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    best: 0,
    far: 0,
    runs: 0,
    arrived: 0,
  }
  try {
    const now = localStorage.getItem(key)
    const d = JSON.parse(now ?? localStorage.getItem(old) ?? 'null')
    if (!d || typeof d !== 'object') return p
    if (['low', 'medium', 'high'].includes(d.graphics)) p.graphics = d.graphics
    if (d.lang === 'en') p.lang = 'en'
    for (const k of ['muted', 'reduced'] as const) if (typeof d[k] === 'boolean') p[k] = d[k]
    const limits = { volume: 1, best: 100, far: 300, runs: 1e9, arrived: 1e9 }
    for (const k of Object.keys(limits) as (keyof typeof limits)[])
      if ((now || k === 'volume') && Number.isFinite(d[k]) && d[k] >= 0 && d[k] <= limits[k]) p[k] = d[k]
  } catch {}
  return p
}
export function save(p: Prefs) {
  try {
    localStorage.setItem(key, JSON.stringify(p))
  } catch {}
}
