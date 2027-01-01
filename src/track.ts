import * as T from 'three'
import { mesh, texture } from './art'

export class Track {
  root = new T.Group()
  runners: T.Mesh[] = []
  finish: T.Mesh
  constructor(parent: T.Group) {
    parent.add(this.root)
    const mark = texture(128, 512, (c) => {
      c.fillStyle = '#fff3be88'
      for (let j = 0; j < 2; j++) {
        const y = 150 + j * 60
        c.beginPath()
        c.moveTo(10, y)
        c.lineTo(64, y - 42)
        c.lineTo(118, y)
        c.lineTo(118, y + 37)
        c.lineTo(64, y - 5)
        c.lineTo(10, y + 37)
        c.fill()
      }
      c.fillStyle = '#fff3be66'
      c.fillRect(105, 295, 10, 165)
    })
    mark.wrapT = T.RepeatWrapping
    mark.repeat.y = 5
    const mat = new T.MeshBasicMaterial({ map: mark, transparent: true, depthWrite: false })
    for (const dir of [-1, 1]) {
      const m = mesh(this.root, new T.PlaneGeometry(0.43, 13.7), mat, dir * 3.97, 0.009, 0)
      m.rotation.x = -Math.PI / 2
      m.scale.x = dir
      this.runners.push(m)
    }
    const checker = texture(1024, 128, (c) => {
      for (let i = 0; i < 16; i++)
        for (let j = 0; j < 2; j++) {
          c.fillStyle = (i + j) % 2 ? '#512835' : '#fff7e1'
          c.fillRect(64 * i, 64 * j, 64, 64)
        }
    })
    this.finish = mesh(
      this.root,
      new T.PlaneGeometry(8.6, 1.075),
      new T.MeshBasicMaterial({ map: checker }),
      0,
      0.012,
      0,
    )
    this.finish.rotation.x = -Math.PI / 2
  }
  update(elapsed: number, visible: boolean, scale: number) {
    this.root.visible = visible
    const mat = this.runners[0].material as T.MeshBasicMaterial
    mat.map!.offset.y = ((elapsed * 5 * 5) / 13.7 / scale) % 1
    this.finish.visible = elapsed >= 58.74
    this.finish.position.z = ((elapsed - 60) * 5) / scale
  }
}
