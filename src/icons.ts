// The interface speaks in words. Only two things need a drawing: a thin arrow to either side for the
// drag hint, and one that says a dialog goes on below.
const arrow = (d: string, box = '0 0 28 10') =>
  `<svg aria-hidden="true" viewBox="${box}" fill="none" stroke="currentColor" stroke-width="1.2"><path d="${d}"/></svg>`
export const toLeft = arrow('M28 5H1M5.5 .8L1 5L5.5 9.2'),
  toRight = arrow('M0 5H27M22.5 .8L27 5L22.5 9.2'),
  toDown = arrow('M5 0V17M.8 12.5L5 17L9.2 12.5', '0 0 10 18')
