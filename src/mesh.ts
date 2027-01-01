import { BufferGeometry, Float32BufferAttribute } from 'three'
import { DEPTH, type Polygon } from './cut'

// Flat shaded caps and sides, separate vertices at hard edges.
export function extrude(p: Polygon) {
  const vertices: number[] = []
  const add = (i: number, sign: number) => vertices.push(p[i].x, p[i].y, (sign * DEPTH) / 2)
  for (let i = 1; i < p.length - 1; i++) {
    add(0, 1)
    add(i, 1)
    add(i + 1, 1)
    add(0, -1)
    add(i + 1, -1)
    add(i, -1)
  }
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length
    add(i, -1)
    add(j, -1)
    add(j, 1)
    add(i, -1)
    add(j, 1)
    add(i, 1)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  g.computeVertexNormals()
  return g
}
