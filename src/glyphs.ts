// Our own drawn letters: tall condensed numerals for every figure, and the capitals of the title.
// All glyphs are 100 units high.
type Glyph = { w: number; line?: string; fill?: string }

const SIX = 'M44.5 29V27A18 19 0 0 0 8 28V71A18.5 21 0 0 0 45 71V62A18.5 20 0 0 0 8 62'
const glyphs: Record<string, Glyph> = {
  '0': { w: 53, line: 'M8 29A18.5 21 0 0 1 45 29V71A18.5 21 0 0 1 8 71Z' },
  '1': { w: 36, fill: 'M36 100H19.5V19.5L1 27V10.5L22 0H36Z' },
  '2': {
    w: 52,
    line: 'M8 34V29A18.3 21 0 0 1 44.6 29C44.6 41 40 49 33 59L12 92',
    fill: 'M2.5 100V85H51V100Z',
  },
  '3': {
    w: 53,
    line: 'M8 31V28A18 20 0 0 1 44 28V31C44 42 38 48 29 48H20M29 48C39 48 45 54 45 65V71A18.5 21 0 0 1 8 71V67',
  },
  '4': { w: 56, fill: 'M21 0H37.5L18 65H31.5V43H47V65H56V80H47V100H31.5V80H1V66Z' },
  '5': {
    w: 53,
    line: 'M47 7.75H15.3V53M15.3 50C17 43.5 21.5 40 28 40C39 40 45 47.5 45 60V71A18.5 21 0 0 1 8 71V67',
  },
  '6': { w: 53, line: SIX },
  '7': { w: 50, fill: 'M1 0H49V15L26.5 100H9L32.5 15.5H1Z' },
  '8': {
    w: 53,
    line: 'M26.5 48C15 48 9.5 41 9.5 31V27A17 19 0 0 1 43.5 27V31C43.5 41 38 48 26.5 48ZM26.5 48C14 48 8 55 8 66V71A18.5 21 0 0 0 45 71V66C45 55 39 48 26.5 48Z',
  },
  '9': { w: 53, line: SIX },
  '.': {
    w: 17,
    fill: 'M3 82H14A3 3 0 0 1 17 85V97A3 3 0 0 1 14 100H3A3 3 0 0 1 0 97V85A3 3 0 0 1 3 82Z',
  },
  ',': {
    w: 17,
    fill: 'M3 82H14A3 3 0 0 1 17 85V98L9 117H0L4.5 100H3A3 3 0 0 1 0 97V85A3 3 0 0 1 3 82Z',
  },
  ' ': { w: 22 },
  '%': {
    w: 90,
    line: 'M6 21.5A15 15.5 0 0 1 36 21.5A15 15.5 0 0 1 6 21.5ZM54 78.5A15 15.5 0 0 1 84 78.5A15 15.5 0 0 1 54 78.5Z',
    fill: 'M64 0H76L26 100H14Z',
  },
  c: { w: 47, line: 'M40 52V50A16.5 18 0 0 0 7 50V76A16.5 18 0 0 0 40 76V73' },
  m: {
    w: 73,
    line: 'M7 100V27M7 53C7 40 12 34 20.5 34C29 34 33 39.5 33 49V100M33 53C33 40 40 34 48 34C57 34 61 39.5 61 49V100',
  },
}
const names: Record<string, string> = { '.': 'dot', ',': 'comma', ' ': 'space', '%': 'percent' }
const id = (c: string) => `n-${names[c] ?? c}`
// A nine is a six turned around.
const turned = (c: string) => (c === '9' ? ' transform="rotate(180 26.5 50)"' : '')

// Goes into the page once; every figure points at these.
export const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${Object.entries(
  glyphs,
)
  .map(
    ([c, g]) =>
      `<g id="${id(c)}"${turned(c)}>${g.line ? `<path d="${g.line}" fill="none" stroke="currentColor" stroke-width="${/[%cm]/.test(c) ? 12 : 15}"/>` : ''}${g.fill ? `<path d="${g.fill}" fill="currentColor"/>` : ''}</g>`,
  )
  .join('')}</defs></svg>`

const NS = 'http://www.w3.org/2000/svg'
const GAP = 8.5
// The unit stands on the same line, smaller.
const reduced = (unit: string) => (unit === '%' ? 0.46 : 0.6)
// A number that can change every frame: it only touches the digits that differ. Its height is 1em.
export class Figure {
  el = document.createElementNS(NS, 'svg')
  private uses: SVGUseElement[] = []
  private shown = ''
  // `steady` gives every digit the same width, so a running number does not tremble.
  constructor(private steady = false) {
    this.el.setAttribute('class', 'figure')
    this.el.setAttribute('role', 'img')
  }
  set(text: string, unit = '') {
    const all = `${text} ${unit}`
    if (all === this.shown) return
    this.shown = all
    let x = 0
    const count = text.length + unit.length
    for (let i = 0; i < count; i++) {
      const small = i >= text.length
      const c = small ? unit[i - text.length] : text[i]
      const scale = small ? reduced(unit) : 1
      if (i === text.length) x += 6
      let use = this.uses[i]
      if (!use) {
        use = this.uses[i] = document.createElementNS(NS, 'use')
        this.el.append(use)
      }
      const g = glyphs[c] ?? glyphs[' ']
      const wide = this.steady && c >= '0' && c <= '9' ? 53 : g.w
      use.setAttribute('href', '#' + id(c))
      use.setAttribute(
        'transform',
        `translate(${(x + ((wide - g.w) / 2) * scale).toFixed(1)} ${100 * (1 - scale)}) scale(${scale})`,
      )
      x += (wide + GAP) * scale
    }
    for (const extra of this.uses.splice(count)) extra.remove()
    const width = Math.max(1, x - GAP * (unit ? reduced(unit) : 1))
    this.el.setAttribute('viewBox', `0 0 ${width.toFixed(1)} 100`)
    this.el.style.width = `${(width / 100).toFixed(3)}em`
    this.el.setAttribute('aria-label', text + (unit === '%' ? '%' : unit ? ' ' + unit : ''))
  }
}
export function figure(text: string, unit = '') {
  const f = new Figure()
  f.set(text, unit)
  return f.el.outerHTML
}

// Title capitals, drawn like bold Mincho signs: heavy uprights, thin level strokes that end in a wedge.
// All are about 122 wide, so a column of them stands as even as a column of signs.
const capitals: Record<string, string> = {
  T: 'M3 8L15 3L22 9.5H89L104 -7L120 13C118 17 115 18 110 18H76V83C76 91 80 94.5 90 96V100H33V96C43 94.5 47 91 47 83V18H22C15 18 10 20 6 24Z',
  O: 'M63 -2C98 -3 121 18 121 49C121 81 97 103 60 103C24 103 1 82 1 51C1 20 26 -1 63 -2ZM63 5.5C43 5.5 31 24 31 51C31 77 41 95.5 60 95.5C80 95.5 91 77 91 49C91 23 82 5.5 63 5.5Z',
  F: 'M9 4H86L100 -9L117 11C115 15 112 16 107 16H54V45.5H75L87 34L101 51.5C99 54 96 55 92 55H54V83C54 91 59 94.5 71 96V100H10V96C21 94.5 25 91 25 83V21C25 13 20 9.5 9 8Z',
  U: 'M1 4H60V8C50 9.5 46 13 46 21V64C46 83 54 92.5 70 92.5C85 92.5 93 83 93 64V21C93 13 88 9.5 79 8V4H99L110 -7L123 7C112 10 107 13 107 21V64C107 90 91 103 62 103C33 103 17 90 17 66V21C17 13 12 9.5 1 8Z',
  D: 'M4 4H58C97 4 121 20 121 50C121 82 97 100 56 100H4V96C15 94.5 19 91 19 83V21C19 13 15 9.5 4 8ZM48 12V83C48 89 51 92 58 92C80 92 91 76 91 50C91 26 80 12 57 12Z',
  A: 'M67 -6L108 83C112 91 115 94.5 123 96V100H66V96C74 94.5 77 91 73 83L66.5 68.5H34.5L29.5 81C26 89 29 94.5 39 96V100H-2V96C7 94.5 12 90 16 81L49 11L42 1C52 1 60 -1 67 -6ZM38 60H63L50.5 31.5Z',
  S: 'M93 8L106 -5L105 35H100C92 16 80 5.5 61 5.5C47 5.5 39 12 39 20.5C39 29 48 32 69 37C98 44 113 53 113 72C113 91 93 103 64 103C50 103 39 100 31 94.5L18 105L17 65H22C30 86 44 95.5 63 95.5C78 95.5 86 89 86 80C86 71 76 67 54 62C26 55 13 46 13 29C13 11 31 -2 60 -2C74 -2 85 2 93 8Z',
  H: 'M2 4H57V8C49 9.5 45 13 45 21V46H79V21C79 13 75 9.5 67 8V4H100L111 -7L124 7C113 10 108 13 108 21V83C108 91 112 94.5 122 96V100H67V96C75 94.5 79 91 79 83V54.5H45V83C45 91 49 94.5 57 96V100H2V96C12 94.5 16 91 16 83V21C16 13 12 9.5 2 8Z',
}
// Two columns read from the right, the second one lower, as on a shop sign.
export const title = () => {
  const PITCH = 118,
    SECOND = 90
  const column = (word: string, x: number, y: number) =>
    [...word]
      .map((c, i) => `<path transform="translate(${x} ${y + i * PITCH})" d="${capitals[c]}"/>`)
      .join('')
  return `<svg viewBox="-4 -10 290 ${SECOND + 3 * PITCH + 115}" fill="currentColor" fill-rule="evenodd" role="img" aria-label="Tofu Dash">${column('TOFU', 160, 0)}${column('DASH', 0, SECOND)}</svg>`
}
