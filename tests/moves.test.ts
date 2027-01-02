import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { Line3, Object3D, Vector3 } from 'three'
import { HZ, type Attack } from '../src/attacks'
import type { Frame } from '../src/frame'
import { ENDING } from '../src/director'
import { Game } from '../src/game'
import { frontAt } from '../src/layout'
import { Acting, Rig, SIDES, STROKE, type Stroke } from '../src/moves'

// The real skeleton, read from the model's JSON chunk, so that a new body is checked as well.
const file = readFileSync(new URL('../public/chef.glb', import.meta.url))
const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString())
function skeleton() {
  const make = (i: number): Object3D => {
    const n = gltf.nodes[i],
      o = new Object3D()
    o.name = n.name
    if (n.translation) o.position.fromArray(n.translation)
    if (n.rotation) o.quaternion.fromArray(n.rotation)
    if (n.scale) o.scale.fromArray(n.scale)
    for (const c of n.children ?? []) o.add(make(c))
    return o
  }
  const root = new Object3D()
  for (const i of gltf.scenes[gltf.scene ?? 0].nodes) root.add(make(i))
  return root
}

const frame = (g: Game, tick: number, end = -1, dt = 1 / HZ): Frame => ({
  g,
  dt,
  time: tick / HZ,
  tick,
  x: g.x,
  hold: 0,
  front: frontAt(tick),
  end,
  tier: 'high',
  reduced: false,
})

const DEG = 180 / Math.PI
const DOWN = Math.ceil(STROKE)

type Pose = {
  tick: number
  tip: Vector3[]
  heel: Vector3[]
  wrist: Vector3[]
  joint: Vector3[]
  shoulder: Vector3[]
  elbow: number[]
  bend: number[]
  short: number[]
}
type Run = { poses: Pose[]; attacks: Map<number, Attack>; strokes: Map<string, Stroke> }
// One whole run without a mistake, one pose per tick.
function play(seed: number): Run {
  const act = new Acting(new Rig(skeleton())),
    g = new Game()
  g.reset(seed)
  act.reset()
  const run: Run = { poses: [], attacks: new Map(), strokes: new Map() }
  while (g.mode === 'playing') {
    g.step({ axis: 0, target: g.route() })
    for (const a of g.attacks) run.attacks.set(a.id, a)
    act.update(frame(g, g.tick, g.mode === 'playing' ? -1 : 0))
    for (const s of act.strokes) run.strokes.set(`${s.id}/${s.side}`, s)
    run.poses[g.tick] = {
      tick: g.tick,
      tip: act.tip.map((v) => v.clone()),
      heel: act.heel.map((v) => v.clone()),
      wrist: act.wrist.map((v) => v.clone()),
      joint: act.elbow.map((v) => v.clone()),
      shoulder: act.shoulder.map((v) => v.clone()),
      elbow: act.angles.map((a) => a.elbow),
      bend: act.angles.map((a) => a.wrist),
      short: [...act.short],
    }
  }
  assert.equal(g.mode, 'won')
  return run
}
// Among the first sixty runs these ask the most of him.
const seeds = [1, 2, 3, 8, 14, 16, 24],
  runs = seeds.map(play)
const each = (check: (r: Run, s: Stroke, name: string) => void) => {
  for (const [i, r] of runs.entries())
    for (const s of r.strokes.values())
      check(
        r,
        s,
        `seed ${seeds[i]}, ${s.kind} ${s.id} of hand ${s.side} at ${(s.launch / HZ).toFixed(2)} s`,
      )
}

test('every attack of a run gets its stroke, with both hands for two lines at once', () => {
  for (const r of runs) {
    assert.ok(r.attacks.size > 60)
    for (const a of r.attacks.values()) {
      const own = [...r.strokes.values()].filter((s) => s.id === a.id)
      assert.ok(own.length, `${a.kind} ${a.id}`)
      if (a.hand === 'B') assert.deepEqual(own.map((s) => s.side).sort(), [0, 1], `${a.kind} ${a.id}`)
      for (const s of own) {
        assert.equal(s.launch, a.launch)
        // A hidden blade leaves from the board, so that knife has to be down in time.
        assert.equal(s.fall, a.kind === 'ghost' ? a.launch - 0.1 * HZ : a.launch)
      }
    }
  }
})

test('the knife waits at the top, falls exactly on time and is down 0.09 s later', () => {
  each((r, s, name) => {
    const tip = (t: number) => r.poses[s.fall + t].tip[s.side]
    const before = tip(-1).distanceTo(tip(0)),
      fall = tip(0).y - tip(DOWN).y
    assert.ok(before < 0.05, `${name}: ${before.toFixed(2)} in the last tick before it falls`)
    assert.ok(tip(3).y < tip(0).y - 0.02, `${name}: not moving at once`)
    assert.ok(fall > 2, `${name}: falls ${fall.toFixed(2)}`)
  })
})

test('the tip follows the slope of its line', () => {
  each((r, s, name) => {
    const a = r.attacks.get(s.id)!
    // A net and the last blow are drawn with two crossing cuts of his own. A hidden cut drops straight.
    if (a.kind !== 'net' && a.kind !== 'final') {
      const lean = Math.min(
        ...a.lines.map((l) => Math.abs(Math.atan(l.slope) - Math.atan(s.line.slope)) * DEG),
      )
      assert.ok(
        lean < (a.kind === 'ghost' ? 4 : 1e-6),
        `${name}: ${lean.toFixed(1)}° from the blade's line`,
      )
      // In the storm an arm may have to cut beside its blade. Before it, one knife never does.
      const beside = Math.min(...a.lines.map((l) => Math.abs(l.offset - s.line.offset)))
      if (a.kind === 'slash') assert.ok(beside < 0.75, `${name}: ${beside.toFixed(2)} beside its blade`)
    }
    for (let t = 0; t < STROKE; t++) {
      for (const p of [r.poses[s.fall + t].tip[s.side], r.poses[s.fall + t].heel[s.side]]) {
        // Distance from the line on the screen plane, measured across it.
        const off = (p.x - s.line.offset - s.line.slope * p.y) / Math.hypot(1, s.line.slope)
        assert.ok(Math.abs(off) < 0.2, `${name}: ${off.toFixed(2)} beside the line`)
      }
    }
    const from = r.poses[s.fall].tip[s.side],
      to = r.poses[s.fall + Math.floor(STROKE)].tip[s.side]
    const turn = (Math.atan2(from.x - to.x, from.y - to.y) - Math.atan(s.line.slope)) * DEG
    assert.ok(Math.abs(turn) < 2, `${name}: ${turn.toFixed(1)}° off`)
  })
})

test('before a hidden cut the knife stands still and upright above the place it will cut', () => {
  let ghosts = 0
  each((r, s, name) => {
    if (s.kind !== 'ghost') return
    ghosts++
    const { raise, lines } = r.attacks.get(s.id)!
    // Where the blade really falls, not where he thinks it does.
    const x = lines
      .map((l) => l.offset)
      .sort((a, b) => Math.abs(a - s.line.offset) - Math.abs(b - s.line.offset))[0]
    for (let t = Math.ceil(raise + 0.2 * HZ); t <= s.launch; t++) {
      const { tip, heel } = r.poses[t]
      // Exactly over the place all the way down.
      for (const p of [tip[s.side], heel[s.side]])
        assert.ok(
          Math.abs(p.x - x) < 0.15,
          `${name}: ${(p.x - x).toFixed(2)} beside it at ${t - s.launch}`,
        )
      if (t > s.fall) continue
      const lean =
        tip[s.side]
          .clone()
          .sub(heel[s.side])
          .angleTo(new Vector3(0, 1, 0)) * DEG
      assert.ok(lean < 12, `${name}: leans ${lean.toFixed(1)}°`)
      assert.ok(
        tip[s.side].distanceTo(r.poses[s.fall].tip[s.side]) < 0.25,
        `${name}: moves while it waits`,
      )
    }
    // At launch the fist is already down at the belt, next to the flash on the board.
    const fist = r.poses[s.launch].wrist[s.side].y
    assert.ok(fist < 1.9, `${name}: fist at height ${fist.toFixed(2)} at launch`)
  })
  assert.ok(ghosts > 0)
})

test('between two blows both fists hang low and close, knives forward', () => {
  let calm = 0
  for (const [i, r] of runs.entries()) {
    const strokes = [...r.strokes.values()]
    // Before the storm, where he has time to come to rest.
    for (let t = HZ; t < 48 * HZ; t += 6) {
      if (strokes.some((s) => t > r.attacks.get(s.id)!.raise - 0.35 * HZ && t < s.launch + 0.9 * HZ))
        continue
      calm++
      const { wrist, tip, heel } = r.poses[t],
        name = `seed ${seeds[i]} at ${(t / HZ).toFixed(2)} s`
      const apart = wrist[1].x - wrist[0].x
      const { joint, shoulder, bend } = r.poses[t]
      assert.ok(apart > 4 && apart < 6.6, `${name}: fists ${apart.toFixed(2)} apart`)
      for (const s of SIDES) {
        assert.ok(wrist[s].y < 2, `${name}: fist ${s} at height ${wrist[s].y.toFixed(2)}`)
        assert.ok(tip[s].z > heel[s].z + 0.5, `${name}: knife ${s} does not point forward`)
        const out = Math.abs(joint[s].x - shoulder[s].x)
        assert.ok(out < 1.5, `${name}: elbow ${s} sticks out by ${out.toFixed(2)}`)
        assert.ok(bend[s] < 50, `${name}: wrist ${s} bent by ${bend[s].toFixed(0)}°`)
      }
    }
  }
  assert.ok(calm > 50, `${calm} calm moments`)
})

test('a stroke ends with the elbow below the shoulder and the arm reaching for the board', () => {
  each((r, s, name) => {
    // Before the last blow he folds his arms.
    if (s.kind === 'final') return
    const { joint, shoulder, wrist, elbow } = r.poses[s.fall + DOWN]
    const drop = shoulder[s.side].y - joint[s.side].y
    assert.ok(drop > 0.8, `${name}: elbow only ${drop.toFixed(2)} below the shoulder`)
    // For the net they sweep open to the sides instead, and in the storm there is no time to reach.
    if (s.kind === 'net' || s.launch > 48 * HZ) return
    assert.ok(
      wrist[s.side].z > shoulder[s.side].z + 2,
      `${name}: hand ${(wrist[s.side].z - shoulder[s.side].z).toFixed(2)} in front`,
    )
    assert.ok(elbow[s.side] > 60, `${name}: elbow folded to ${elbow[s.side].toFixed(0)}°`)
  })
})

test('one knife cuts while the other hand stays low', () => {
  for (const [i, r] of runs.entries())
    for (const a of r.attacks.values()) {
      if (a.kind !== 'slash') continue
      const own = [...r.strokes.values()].filter((s) => s.id === a.id)
      if (own.length !== 1) continue
      const { side, launch } = own[0],
        other = (1 - side) as 0 | 1,
        { wrist } = r.poses[launch]
      const gap = wrist[side].y - wrist[other].y
      assert.ok(
        gap > 1.2,
        `seed ${seeds[i]} at ${(launch / HZ).toFixed(2)} s: the other fist is only ${gap.toFixed(2)} lower`,
      )
    }
})

test('after the last blow he stands with both arms wide and low', () => {
  for (const [i, r] of runs.entries())
    for (let t = Math.ceil(59.2 * HZ); t < 60 * HZ; t += 6) {
      const { wrist, tip } = r.poses[t],
        name = `seed ${seeds[i]} at ${(t / HZ).toFixed(2)} s`
      const apart = wrist[1].x - wrist[0].x
      assert.ok(apart > 4.8, `${name}: fists ${apart.toFixed(2)} apart`)
      assert.ok(tip[1].x - tip[0].x > apart + 2, `${name}: knives do not point outwards`)
      for (const s of SIDES)
        assert.ok(
          wrist[s].y < 2.8 && tip[s].y > wrist[s].y + 0.5,
          `${name}: hand ${s} at height ${wrist[s].y.toFixed(2)}`,
        )
    }
})

test('arms stay human', () => {
  for (const [i, r] of runs.entries()) {
    const strokes = [...r.strokes.values()]
    for (let t = 2; t < r.poses.length; t++) {
      const p = r.poses[t],
        q = r.poses[t - 1]
      if (!p || !q) continue
      for (const s of SIDES) {
        const name = `seed ${seeds[i]}, hand ${s} at ${(t / HZ).toFixed(3)} s`
        // At full stretch the hand may lag the plan by a few centimetres.
        assert.ok(p.short[s] < 0.5, `${name}: out of reach by ${p.short[s].toFixed(2)}`)
        assert.ok(p.elbow[s] > 30 && p.elbow[s] < 176, `${name}: elbow ${p.elbow[s].toFixed(0)}°`)
        assert.ok(p.bend[s] < 88, `${name}: wrist ${p.bend[s].toFixed(0)}°`)
        if (strokes.some((c) => c.side === s && t >= c.fall - 1 && t <= c.fall + STROKE * 1.9)) continue
        // In metres per second. A boxer's fist reaches about ten.
        const speed = (p.wrist[s].distanceTo(q.wrist[s]) * HZ) / 10
        assert.ok(speed < 9, `${name}: hand ${speed.toFixed(1)} m/s`)
        const turn = Math.abs(p.elbow[s] - q.elbow[s]) * HZ
        assert.ok(turn < 1500, `${name}: elbow ${turn.toFixed(0)}°/s`)
      }
    }
  }
})

test('he never cuts himself', () => {
  const act = new Acting(new Rig(skeleton())),
    g = new Game(),
    low = new Vector3(),
    high = new Vector3(),
    p = new Vector3(),
    near = new Vector3()
  const head = new Line3(low, high)
  g.reset(2)
  while (g.mode === 'playing') {
    g.step({ axis: 0, target: g.route() })
    act.update(frame(g, g.tick))
    // From the chin to the hat, in the chef's rest pose.
    act.onHead(new Vector3(0, 5.15, 0.1), low)
    act.onHead(new Vector3(0, 6.5, -0.05), high)
    for (const s of SIDES)
      for (let i = 0; i <= 12; i++) {
        p.lerpVectors(act.heel[s], act.tip[s], i / 12)
        const room = head.closestPointToPoint(p, true, near).distanceTo(p)
        assert.ok(
          room > 1,
          `knife ${s} ${room.toFixed(2)} from the middle of his head at ${(g.tick / HZ).toFixed(3)} s`,
        )
      }
  }
})

test('he looks the player in the eye, from a head that is only a little bowed', () => {
  const root = skeleton(),
    act = new Acting(new Rig(root)),
    g = new Game(),
    at = new Vector3(),
    way = new Vector3(),
    face = new Vector3()
  const check = (end: number) => {
    act.update(frame(g, g.tick, end))
    root.updateMatrixWorld(true)
    act.onHead(new Vector3(0, 5.52, 0.5), at)
    root.getObjectByName('EyeR')!.getWorldDirection(way)
    root.getObjectByName('Head')!.getWorldDirection(face)
    const name = `at ${(g.tick / HZ).toFixed(2)} s, end ${end.toFixed(2)}`
    // Where the camera stands behind the tofu.
    const x = 0.22 * g.x - at.x,
      z = frontAt(g.tick) + 11.6 - at.z
    const aside = (Math.atan2(way.x, way.z) - Math.atan2(x, z)) * DEG,
      high = (Math.asin(way.y) - Math.atan2(4.2 - at.y, Math.hypot(x, z))) * DEG,
      bow = -Math.asin(face.y) * DEG
    assert.ok(Math.abs(aside) < 5, `${name}: looks ${aside.toFixed(1)}° past the player`)
    assert.ok(Math.abs(high) < 16, `${name}: looks ${high.toFixed(1)}° too high`)
    assert.ok(bow < 28, `${name}: the head is bowed by ${bow.toFixed(0)}°`)
    return { bow, turn: Math.atan2(face.x, face.z) * DEG }
  }
  for (const seed of [1, 3]) {
    g.reset(seed)
    act.reset()
    const bows: number[] = []
    while (g.mode === 'playing') {
      g.step({ axis: 0, target: g.route() })
      if (g.mode === 'playing') bows.push(check(-1).bow)
    }
    const mean = bows.reduce((n, b) => n + b, 0) / bows.length
    assert.ok(mean > 4 && mean < 16, `bowed by ${mean.toFixed(1)}° on average`)
    // Shocked, he faces the player squarely wherever the tofu stands.
    for (let i = 0; i <= 0.5 * HZ; i++) {
      const { turn } = check(i / HZ)
      if (i >= 0.2 * HZ)
        assert.ok(Math.abs(turn) < 5, `seed ${seed}: his face is turned by ${turn.toFixed(1)}°`)
    }
  }
})

test('while the tofu is far away his left arm hangs beside him, almost straight', () => {
  for (const [i, r] of runs.entries()) {
    const strokes = [...r.strokes.values()]
    let calm = 0
    for (let t = HZ; t < 9 * HZ; t += 6) {
      // Unless it is the one that cuts.
      if (
        strokes.some(
          (s) => s.side && t > r.attacks.get(s.id)!.raise - 0.1 * HZ && t < s.launch + 0.9 * HZ,
        )
      )
        continue
      calm++
      const { wrist, elbow } = r.poses[t],
        name = `seed ${seeds[i]} at ${(t / HZ).toFixed(2)} s`
      assert.ok(elbow[1] > 110, `${name}: elbow ${elbow[1].toFixed(0)}°`)
      assert.ok(wrist[1].y < 0.8, `${name}: hand at height ${wrist[1].y.toFixed(2)}`)
    }
    assert.ok(calm > 5, `${calm} calm moments`)
  }
})

test('he is knocked out at the end of a won run, and stands satisfied after a lost one', () => {
  const act = new Acting(new Rig(skeleton())),
    g = new Game()
  const end = (mode: 'won' | 'lost', check: (t: number) => void) => {
    g.reset(1)
    g.tick = mode === 'won' ? 60 * HZ : 40 * HZ
    act.reset()
    act.update(frame(g, g.tick))
    g.mode = mode
    for (let i = 0; i <= 4 * HZ; i++) {
      act.update(frame(g, g.tick, i / HZ))
      check(i / HZ)
    }
  }
  const chin = new Vector3(0, 5.15, 0.6),
    hat = new Vector3(),
    neck = new Vector3(),
    at = new Vector3()
  let start = 0
  end('won', (t) => {
    act.onHead(chin, at)
    if (!t) start = at.y
    if (t < ENDING.bonk) assert.equal(act.face.bump, 0)
    if (Math.abs(t - 0.3) < 1e-6) {
      assert.ok(act.face.shock > 0.9 && at.y > start, 'shocked and upright')
      for (const s of SIDES) {
        const lean =
          act.tip[s]
            .clone()
            .sub(act.heel[s])
            .angleTo(new Vector3(0, 1, 0)) * DEG
        assert.ok(
          lean < 45 && act.wrist[s].y < 2.5,
          `knife ${s} stands at his side, leaning ${lean.toFixed(0)}°, hand at ${act.wrist[s].y.toFixed(2)}`,
        )
        const { elbow, wrist } = act.angles[s]
        assert.ok(wrist <= 65, `wrist ${s} is bent by ${wrist.toFixed(0)}°`)
        assert.ok(elbow > 85 && elbow < 130, `elbow ${s} at ${elbow.toFixed(0)}°`)
      }
    }
    // The hat lies level, and still, when the tofu lands on it.
    if (Math.abs(t - ENDING.perch) < 0.5 / HZ) {
      act.onHead(new Vector3(0, 6.5, -0.05), hat)
      act.onHead(new Vector3(0, 5.5, -0.05), neck)
      const tilt =
        hat
          .clone()
          .sub(neck)
          .angleTo(new Vector3(0, 1, 0)) * DEG
      assert.ok(tilt < 12, `the hat leans ${tilt.toFixed(0)}° under the tofu`)
    }
    if (Math.abs(t - ENDING.bonk - 0.6) < 1e-6)
      assert.ok(act.face.daze > 0.9 && act.face.bump > 0.8, 'dazed, with a bump')
  })
  assert.ok(
    at.y > -0.4 && at.y < 1,
    `the chin rests at the edge of the board, not at ${at.y.toFixed(2)}`,
  )
  end('lost', () => assert.equal(act.face.bump, 0))
  assert.ok(act.face.shock < 0.01 && act.face.daze < 0.01)
  for (const s of SIDES) assert.ok(act.wrist[s].y < 2, 'the knives are lowered')
})

test('the more of the tofu is left, the more lumps he gets', () => {
  const act = new Acting(new Rig(skeleton()))
  const lumps = (width: number) => {
    const g = new Game()
    g.reset(1)
    g.poly = g.poly.map((v) => ({ x: v.x * width, y: v.y }))
    g.tick = 60 * HZ
    g.mode = 'won'
    act.reset()
    for (let i = 0; i <= 3 * HZ; i++) act.update(frame(g, g.tick, i / HZ))
    const { rings, swell } = act.face
    return {
      count: rings.filter((n) => n > 0.9).length,
      none: rings.filter((n) => n === 0).length,
      swell,
    }
  }
  const [small, middle, whole] = [0.49, 0.89, 0.9].map(lumps)
  assert.deepEqual([small.count, middle.count, whole.count], [1, 2, 3])
  assert.deepEqual([small.none, middle.none, whole.none], [2, 1, 0])
  assert.ok(small.swell < middle.swell && middle.swell < whole.swell)
})

test('the same moment gives the same pose at any frame rate, when paused and after a reset', () => {
  const g = new Game(),
    fast = new Acting(new Rig(skeleton())),
    slow = new Acting(new Rig(skeleton()))
  const from = { seed: 4, ticks: 30 * HZ }
  const same = (a: Acting, b: Acting, name: string) => {
    for (const s of SIDES) {
      assert.ok(
        a.tip[s].distanceTo(b.tip[s]) < 1e-3,
        `${name}: tips ${a.tip[s].distanceTo(b.tip[s])} apart`,
      )
      assert.ok(a.elbow[s].distanceTo(b.elbow[s]) < 1e-3, name)
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    g.reset(from.seed)
    fast.reset()
    slow.reset()
    while (g.tick < from.ticks) {
      g.step({ axis: 0, target: g.route() })
      fast.update(frame(g, g.tick))
      if (g.tick % 4 === 0) {
        slow.update(frame(g, g.tick, -1, 4 / HZ))
        same(fast, slow, `tick ${g.tick}, turn ${turn}`)
      }
    }
  }
  const before = slow.tip.map((v) => v.clone())
  for (let i = 0; i < 20; i++) slow.update(frame(g, g.tick, -1, 0))
  for (const s of SIDES) assert.ok(slow.tip[s].distanceTo(before[s]) < 1e-6)
})
