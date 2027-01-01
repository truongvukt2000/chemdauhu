// Hand-drawn, 24-unit icons. The goal flag also marks distance in the HUD.
const speaker = 'M3 9H6L12 4V20L6 15H3Z'
const arrow = 'M3 12H21M13 4L21 12L13 20'
const paths = {
  play: 'M6 4Q6 2 8 3L21 11Q22 12 21 13L8 21Q6 22 6 20Z',
  trophy:
    'M6 3H18V8Q18 15 12 15Q6 15 6 8ZM6 5H2Q2 12 7 12M18 5H22Q22 12 17 12M12 15V20M7 21Q12 19 17 21',
  'circle-help':
    'M12 2A10 10 0 1 0 12.01 2M9 9Q9 6.5 12 6.5C16 6.5 16 10 13 11.4Q12 12 12 13.5M12 17.5V17.6',
  'volume-2': speaker + 'M16 9Q19 12 16 15M19 5.5Q25 12 19 18.5',
  'volume-x': speaker + 'M16 9L22 15M16 15L22 9',
  settings:
    'M10 2H14L15 5L18 6L20 5.5L22 9L20 11V13L22 15L20 18.5L18 18L15 19L14 22H10L9 19L6 18L4 18.5L2 15L4 13V11L2 9L4 5.5L6 6L9 5ZM12 8.5A3.5 3.5 0 1 0 12.01 8.5',
  pause: 'M6 5H9V19H6ZM15 5H18V19H15Z',
  'rotate-ccw': 'M3 4L3 10H9M3 10C6 -1 21 2 21 12C21 23 6 24 3.5 15',
  house: 'M2 11L12 3L22 11M5 9V21H10V14H14V21H19V9',
  x: 'M5 5L19 19M19 5L5 19',
  sprout:
    'M12 21Q13 14 9 13M12 15L14 10M10 14Q2 15 2 7Q11 7 10 14ZM13 11Q12 3 22 3Q22 11 13 11ZM6 21H18',
  flame: 'M12 22C5 22 2 16 6 9L8 12Q12 9 10 2Q16 4 16 11L19 8C23 16 19 22 12 22Z',
  timer: 'M12 6A8 8 0 1 0 12.01 6M12 6V2M9 2H15M18 8L20 6M12 10V14L15 16',
  flag: 'M5 22V4Q9 1 13 4Q17 6 21 4V14Q17 16 13 14Q9 11 5 14',
  'arrow-left': 'M3 12H21M11 4L3 12L11 20',
  'arrow-right': arrow,
  hand: 'M9 13V4C9 1 13 1 13 4V10M13 8Q16 6 16 10V12M16 10Q19 8 19 12M19 12Q22 11 21 15L19 21H10L3 14Q2 10 6 11L9 14',
  globe: 'M12 2A10 10 0 1 0 12.01 2M2 12H22M12 2Q3 12 12 22Q21 12 12 2',
  check: 'M3 12L9 18L21 5',
  'chevron-right': 'M9 5L16 12L9 19',
  'refresh-cw': 'M3 9Q10 -3 21 9M21 3V9H15M21 15Q14 27 3 15M3 21V15H9',
}
export type Icon = keyof typeof paths
export const ico = (name: Icon) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`
