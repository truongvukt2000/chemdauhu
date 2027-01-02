import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as T from 'three'
import { aim, HZ, schedule } from '../src/attacks'
import type { Frame } from '../src/frame'
import { BOARD, COUNTER } from '../src/layout'
import { CHUNKS, Shatter, splitChunks } from '../src/shatter'
import { Sliceable, soup, split, type Plane, type Soup } from '../src/slicing'

const bottle = (): T.BufferGeometry => {
  const outline = [
    [0, 0],
    [0.42, 0],
    [0.45, 0.1],
    [0.45, 1.7],
    [0.16, 2.4],
    [0.16, 3],
    [0, 3],
  ].map(([x, y]) => new T.Vector2(x, y))
  return new T.LatheGeometry(outline, 28)
}
const corner = (s: Soup, i: number) => s.data.subarray(i * s.stride, i * s.stride + s.stride)
const edges = (s: Soup, t: number) => {
  const [a, b, c] = [0, 1, 2].map((k) => new T.Vector3().fromArray(corner(s, t + k)))
  return { a, ab: b.sub(a), ac: c.sub(a) }
}
const area = (s: Soup) => {
  let sum = 0
  for (let t = 0; t < s.count; t += 3) {
    const { ab, ac } = edges(s, t)
    sum += ab.cross(ac).length() / 2
  }
  return sum
}
// Measured from a point on the cut, where the missing lid adds nothing.
const volume = (s: Soup, from: T.Vector3) => {
  let sum = 0
  for (let t = 0; t < s.count; t += 3) {
    const { a, ab, ac } = edges(s, t)
    sum += a.sub(from).dot(ab.cross(ac)) / 6
  }
  return sum
}
const near = (a: number, b: number, by = 1e-3) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`)

test('a cut keeps every bit of surface and volume, each half on its own side', () => {
  const whole = soup(bottle())
  for (const [slope, offset] of [
    [0.5, -0.4],
    [-0.9, 1.3],
    [0.24, 0],
  ]) {
    const l = Math.hypot(1, slope),
      plane: Plane = [1 / l, -slope / l, 0, offset / l],
      on = new T.Vector3(offset, 0, 0)
    const [a, b] = split(whole, plane)
    assert.ok(a.count > 30 && b.count > 30)
    near(area(a) + area(b), area(whole))
    near(volume(a, on) + volume(b, on), volume(whole, on))
    assert.ok(volume(a, on) > 0 && volume(b, on) > 0)
    for (const [s, sign] of [
      [a, 1],
      [b, -1],
    ] as const)
      for (let i = 0; i < s.count; i++) {
        const [x, y, z] = corner(s, i)
        assert.ok((x * plane[0] + y * plane[1] + z * plane[2] - plane[3]) * sign < 2e-5)
      }
    // The lit rim lies in the cut and faces the other half.
    const [ra] = split(whole, plane, 0.05)
    assert.ok(area(ra) > area(a))
  }
})

test('everything a vertex carries is interpolated, indexed or not', () => {
  const g = new T.BoxGeometry(2, 2, 2)
  const at = g.attributes.position
  const color = new Uint8Array(at.count * 4),
    line = new Float32Array(at.count)
  for (let i = 0; i < at.count; i++) {
    color[i * 4] = at.getX(i) > 0 ? 255 : 0
    line[i] = at.getX(i) * 3 + at.getY(i) * 2 - at.getZ(i)
  }
  g.setAttribute('color', new T.BufferAttribute(color, 4, true))
  g.setAttribute('line', new T.BufferAttribute(line, 1))
  for (const source of [g, g.toNonIndexed()]) {
    const s = soup(source)
    const offset = (name: string) => s.layout.find((l) => l[0] === name)![2]
    for (const half of split(s, [0.8, -0.6, 0, 0.1]))
      for (let i = 0; i < half.count; i++) {
        const c = corner(half, i)
        near(c[offset('line')], c[0] * 3 + c[1] * 2 - c[2], 1e-5)
        near(c[offset('color')], (c[0] + 1) / 2, 1e-5)
        near(Math.hypot(c[3], c[4], c[5]), 1, 1e-5)
      }
  }
})

const prop = (x: number, z = 10) => {
  const scene = new T.Scene(),
    mesh = new T.Mesh(bottle(), new T.MeshStandardMaterial())
  mesh.position.set(x, COUNTER.y, z)
  scene.add(mesh)
  return { scene, mesh, prop: new Sliceable(mesh, COUNTER.y) }
}
test('pieces land on the counter, stay off the board, and reset brings the prop back', () => {
  for (const x of [-3.2, 3, 3.3])
    for (const slope of [-0.9, -0.4, 0.3, 0.7]) {
      const { scene, mesh, prop: p } = prop(x)
      assert.equal(p.cut({ offset: x - 9, slope }, 10), false)
      assert.equal(mesh.visible, true)
      assert.equal(p.cut({ offset: x - slope * 1.2, slope }, 10), true)
      assert.equal(mesh.visible, false)
      assert.equal(p.pieces.length, 2)
      for (let i = 0; i < 20; i++) p.update(1 / 60)
      p.cut({ offset: x + slope * 0.6, slope: -slope }, 10)
      assert.ok(p.pieces.length > 2)
      for (let i = 0; i < 9; i++) p.cut({ offset: x - slope * 0.2 * i, slope }, 10)
      assert.ok(p.pieces.length <= 6)
      for (let i = 0; i < 150; i++) p.update(1 / 60)
      for (const piece of p.pieces) {
        assert.ok(piece.asleep, 'settled')
        const box = new T.Box3().setFromObject(piece.mesh, true)
        near(box.min.y, COUNTER.y, 1e-3)
        assert.ok(
          Math.min(Math.abs(box.min.x), Math.abs(box.max.x)) > BOARD.half,
          `on the board: ${box.min.x} ${box.max.x}`,
        )
      }
      p.reset()
      assert.equal(mesh.visible, true)
      assert.equal(p.pieces.length, 0)
      assert.equal(scene.children.length, 1)
      assert.equal(p.cut({ offset: x - slope * 1.2, slope }, 10), true)
    }
})

test('a cut can lay a bottle down outwards, or throw half of it off the counter', () => {
  for (const side of [-1, 1]) {
    const line = { offset: side * 3.2, slope: -side }
    const { prop: lying } = prop(side * 3)
    lying.prepare()
    assert.ok(lying.cut(line, 10, [-4, -side, -7 * side]))
    for (let i = 0; i < 150; i++) lying.update(1 / 60)
    const [wedge, rest] = [...lying.pieces].sort((a, b) => a.area - b.area)
    const neck = new T.Vector3(0, 1, 0).applyQuaternion(rest.mesh.quaternion)
    assert.ok(neck.x * side > 0.3, `its neck points at the board: ${neck.toArray()}`)
    assert.ok(Math.abs(neck.y) < 0.4, 'it lies')
    assert.ok(new T.Box3().setFromObject(wedge.mesh, true).max.y < COUNTER.y + 1.2, 'a low wedge stays')

    const { mesh, prop: thrown } = prop(side * 3)
    assert.ok(thrown.cut(line, 10, [0, 0, 0], [6.5 * side, 2.5, 1]))
    for (let i = 0; i < 180; i++) thrown.update(1 / 60)
    assert.equal(thrown.pieces.filter((p) => p.mesh.visible).length, 1)
    assert.ok(thrown.pieces.every((p) => p.asleep))
    thrown.reset()
    assert.equal(mesh.visible, true)
    assert.equal(thrown.pieces.length, 0)
  }
})

test('a bottle can be told how to lie: neck up and outwards, on the counter, the same at any frame rate', () => {
  for (const side of [-1, 1]) {
    const rests = [30, 60, 144].map((rate) => {
      const { prop: p } = prop(side * 3)
      p.prepare()
      assert.ok(
        p.cut({ offset: side * 3.2, slope: -side }, 10, undefined, undefined, [
          -62 * side,
          -16 * side,
          0.95 * side,
          0.1,
        ]),
      )
      for (let i = 0; i < rate; i++) p.update(1 / rate)
      assert.ok(p.pieces.every((q) => q.asleep))
      const rest = [...p.pieces].sort((a, b) => b.area - a.area)[0]
      const box = new T.Box3().setFromObject(rest.mesh, true),
        neck = new T.Vector3(0, 1, 0).applyQuaternion(rest.mesh.quaternion)
      near(box.min.y, COUNTER.y, 1e-3)
      assert.ok(neck.x * side > 0.6 && neck.y > 0.3, `${neck.toArray()}`)
      assert.ok(Math.min(Math.abs(box.min.x), Math.abs(box.max.x)) > BOARD.half)
      return rest.mesh.position.toArray()
    })
    for (const r of rests) r.forEach((v, k) => near(v, rests[0][k], 0.02))
  }
})

test('cutting a prop takes well under two milliseconds', () => {
  // Other programs can slow any one moment down but never speed one up. So after a warm-up, take the
  // median of each of several batches and hold the best batch against the limit.
  const batch = () => {
    const times: number[] = []
    for (let i = 0; i < 15; i++) {
      const { mesh, prop: p } = prop(3)
      mesh.geometry = new T.CylinderGeometry(0.5, 0.5, 2, 62, 12)
      const start = performance.now()
      assert.ok(p.cut({ offset: 2.9, slope: 0.3 }, 10))
      times.push(performance.now() - start)
    }
    return times.sort((a, b) => a - b)[7]
  }
  batch()
  let best = Infinity
  for (let i = 0; i < 12 && best >= 1; i++) best = Math.min(best, batch())
  assert.ok(best < 2, `${best} ms`)
})

const walls = () => {
  const g = new T.BoxGeometry(17, 19, 30, 6, 6, 8)
  g.translate(-0.5, -1, 2)
  return g
}
test('splitChunks moves nothing and puts every triangle in one chunk', () => {
  const source = walls(),
    out = splitChunks(source)
  const before = soup(source),
    after = soup(out)
  near(area(before), area(after), 0.05)
  near(volume(before, new T.Vector3()), volume(after, new T.Vector3()), 0.05)
  const originals = new Set<string>()
  for (let i = 0; i < out.attributes.position.count; i++)
    originals.add([0, 1, 2].map((k) => out.attributes.position.getComponent(i, k)).join())
  for (let i = 0; i < source.attributes.position.count; i++)
    assert.ok(originals.has([0, 1, 2].map((k) => source.attributes.position.getComponent(i, k)).join()))
  const chunk = out.attributes.chunk,
    index = out.index!,
    seen = new Set<number>()
  for (let t = 0; t < index.count; t += 3) {
    const id = chunk.getX(index.getX(t))
    assert.ok(Number.isInteger(id) && id < CHUNKS)
    assert.equal(chunk.getX(index.getX(t + 1)), id)
    assert.equal(chunk.getX(index.getX(t + 2)), id)
    seen.add(id)
  }
  assert.ok(seen.size >= 20 && seen.size <= 40, `${seen.size} chunks`)
})

test('the kitchen opens with every blow, the same way each time, and closes again', () => {
  const attacks = schedule(3)
    .filter((c) => c.stage === 5)
    .map((c) => aim(c, 0))
  const at = (tick: number, end = -1) =>
    ({ tick, end, g: { mode: end < 0 ? 'playing' : 'won' } }) as Frame
  const run = (rate: number, until = 60) => {
    const s = new Shatter()
    s.update(at(49.9 * HZ))
    const rest = [...s.uniforms.wreckMove.value]
    assert.ok(rest.every((n) => n === 0))
    const pending = [...attacks]
    for (let t = 50 * HZ; t <= until * HZ; t += rate) {
      while (pending.length && pending[0].impact <= t) s.impact(pending.shift()!)
      s.update(at(t))
    }
    s.update(at(until * HZ))
    return s
  }
  const a = run(1),
    b = run(2.5)
  assert.deepEqual([...a.uniforms.wreckMove.value], [...b.uniforms.wreckMove.value])
  assert.deepEqual([...a.uniforms.wreckTurn.value], [...b.uniforms.wreckTurn.value])
  const size = (s: Shatter) => Math.hypot(...s.uniforms.wreckTurn.value.filter((_, i) => i % 4 < 3))
  assert.ok(size(run(1, 50.6)) > 0.01)
  assert.ok(size(run(1, 54)) > size(run(1, 50.6)) * 1.5)
  assert.ok(size(a) > size(run(1, 54)) * 1.5)
  a.reset()
  assert.equal(size(a), 0)
  assert.ok(a.uniforms.wreckMove.value.every((n) => n === 0))
})

test('the left shelves part along one long rift with the first blow and go on tilting', () => {
  const s = new Shatter(),
    m = new T.Matrix4(),
    turned = new T.Euler()
  const attacks = schedule(1)
    .filter((c) => c.stage === 5)
    .map((c) => aim(c, 0))
  const at = (t: number, z: number) => {
    s.reset()
    for (const a of attacks) if (a.impact <= t * HZ) s.impact(a)
    s.pose(t)
    const y = 4.7 - 0.41 * 7.5 + 0.038 * z
    const [over, under] = [0.05, -0.05].map((d) => {
      s.carry(s.partAt(-7.5, y + d, z), m)
      return new T.Vector3(-7.5, y, z).applyMatrix4(m)
    })
    s.carry(s.partAt(-7.5, 6, z), m)
    return {
      gap: over.distanceTo(under),
      up: over.y > under.y,
      tilt: turned.setFromRotationMatrix(m).z * (180 / Math.PI),
    }
  }
  for (const z of [-8, -3, 2, 6]) {
    const first = at(50.6, z),
      later = at(53.4, z),
      last = at(59.9, z)
    assert.ok(first.up && first.gap > 0.55, `${first.gap} at ${z}`)
    assert.ok(later.gap > first.gap * 1.15 && last.gap > later.gap * 1.5)
    assert.ok(later.tilt > 10 && later.tilt < 15, `${later.tilt} degrees`)
    assert.ok(last.tilt > later.tilt * 1.8)
  }
})

test('a compressed, moved model splits in world space', () => {
  const g = walls(),
    at = g.attributes.position
  const small = new T.BufferAttribute(new Int16Array(at.count * 3), 3, true)
  for (let i = 0; i < at.count * 3; i++) small.array[i] = Math.round((at.array[i] / 40) * 32767)
  const packed = g.clone().setAttribute('position', small)
  const matrix = new T.Matrix4().makeScale(40, 40, 40).setPosition(0, 1, 0)
  const out = splitChunks(packed, matrix).attributes.position
  assert.ok(out.array instanceof Float32Array)
  const box = new T.Box3().setFromBufferAttribute(out as T.BufferAttribute)
  near(box.min.x, -9, 2e-3)
  near(box.max.x, 8, 2e-3)
  near(box.max.y, 9.5, 2e-3)
  assert.equal(packed.attributes.position.array, small.array)
})

test('nothing of the broken kitchen comes between the camera and the chef, the tofu or the board', () => {
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    splitChunks(
      new T.BoxGeometry(x1 - x0, y1 - y0, z1 - z0, 6, 8, 12).translate(
        (x0 + x1) / 2,
        (y0 + y1) / 2,
        (z0 + z1) / 2,
      ),
    ).attributes
  const room = [
    box(-10.3, -7.5, -10.5, 8.6, -9, 18),
    box(6.2, 9, -10.5, 8.6, -9, 18),
    box(-10.3, 9, -10.5, 8.6, -12.2, -12),
    box(-7.5, 6.2, 7.6, 8.5, -12, -7.5),
    box(-7.5, 6.2, -10.5, 0.2, -12, -7.5),
    box(-7.5, 6.2, 8.6, 8.7, -7, 26),
  ]
  const s = new Shatter(),
    { wreckTurn, wreckMove } = s.uniforms
  const attacks = schedule(1)
    .filter((c) => c.stage === 5)
    .map((c) => aim(c, 0))
  const p = new T.Vector3(),
    q = new T.Quaternion()
  for (let t = 50; t < 75; t += t < 65 ? 0.5 : 3) {
    s.reset()
    for (const a of attacks) if (a.impact <= t * HZ) s.impact(a)
    s.pose(t)
    for (const { position, chunk } of room)
      for (let i = 0; i < position.count; i++) {
        const at = chunk.getX(i) * 4
        p.fromBufferAttribute(position as T.BufferAttribute, i)
          .applyQuaternion(q.fromArray(wreckTurn.value, at))
          .add({ x: wreckMove.value[at], y: wreckMove.value[at + 1], z: wreckMove.value[at + 2] })
        const play = Math.abs(p.x) < 4.1 && p.y > -0.3 && p.y < 7.3 && p.z > -4
        const side =
          t > 60.4 &&
          t < 62.5 &&
          p.x > -1.6 &&
          p.x < 5 &&
          p.y > 1.8 &&
          p.y < 8.4 &&
          p.z > -4.3 &&
          p.z < 4
        assert.ok(!play && !side, `chunk ${at / 4} at ${t}: ${p.toArray().map((n) => n.toFixed(1))}`)
      }
  }
  // In the picture from the side the pieces at his back stay there: that camera looks from x = 11.5.
  for (let end = 0.55; end < 1.6; end += 0.1) {
    s.update({ tick: 60 * HZ, end, g: { mode: 'won' } } as Frame)
    for (const { position, chunk } of room)
      for (let i = 0; i < position.count; i++) {
        const at = chunk.getX(i) * 4
        p.fromBufferAttribute(position as T.BufferAttribute, i)
          .applyQuaternion(q.fromArray(wreckTurn.value, at))
          .add({ x: wreckMove.value[at], y: wreckMove.value[at + 1], z: wreckMove.value[at + 2] })
        assert.ok(
          !(p.x > -1.6 && p.x < 5 && p.y > 1.8 && p.y < 8.4 && p.z > -4.3 && p.z < 4),
          `chunk ${at / 4} at his side: ${p.toArray().map((n) => n.toFixed(1))}`,
        )
      }
  }
})

test('the lower shelves go dark for the picture from the side and get their light back step by step', () => {
  const s = new Shatter(),
    { wreckMove, wreckTurn } = s.uniforms,
    // A spot on the lowest shelf, where the chef would stand in front of it.
    part = s.partAt(-7.5, 0.5, -2),
    shade = () => [...wreckMove.value].filter((_, i) => i % 4 === 3),
    at = (end: number) => s.update({ tick: 60 * HZ, end, g: { mode: 'won' } } as Frame)
  at(0.5)
  assert.ok(shade().every((n) => n === 0))
  const place = () =>
    [wreckMove.value, wreckTurn.value].flatMap((a) => [...a.subarray(part * 4, part * 4 + 3)])
  at(0.6)
  assert.equal(shade()[part], 1)
  let before = 1,
    from = place()
  for (let end = 0.6; end < 2.3; end += 1 / 60) {
    at(end)
    const now = shade()[part],
      to = place()
    assert.ok(now <= before && before - now < 0.06, `${before} to ${now} at ${end}`)
    // It brightens where it is: no piece may jump while the camera swings.
    assert.ok(
      to.every((n, i) => Math.abs(n - from[i]) < 0.12),
      `moved at ${end}`,
    )
    before = now
    from = to
  }
  assert.ok(shade().every((n) => n === 0))
})

test('the red heat behind the wall dies down after a run lost in the storm', () => {
  const s = new Shatter(),
    power = (mode: 'playing' | 'lost', end: number) => {
      s.update({ tick: 54 * HZ, end, g: { mode } } as Frame)
      return s.glow.material.uniforms.power.value as number
    }
  const full = power('playing', -1)
  assert.ok(full > 0.5)
  assert.ok(power('lost', 0.02) > full * 0.9)
  assert.ok(power('lost', 0.5) < full * 0.15)
})
