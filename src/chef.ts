import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { HZ } from './attacks'
import { smooth } from './director'
import type { ChefPart, Frame } from './frame'
import { CHEF_Z } from './layout'
import { Acting, Rig, SIDES } from './moves'
import { specks, type Speck, type Specks } from './particles'

const screen = `#include <tonemapping_fragment>
#include <colorspace_fragment>`

// ---------------------------------------------------------------- light on the knives

const SAMPLES = 16
// The glow along both blades, the thin streak their tips leave, and in the storm the red haze the outer
// half of the blade drags behind it. One draw call each.
class Shine {
  blades: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  streak: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  sweep: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  private at = new T.Vector3()
  private prev = new T.Vector3()
  private gap = new T.Vector3()
  constructor(scene: T.Object3D) {
    const ends = [
      [0, -1],
      [1, -1],
      [1, 1],
      [0, 1],
    ]
    const g = new T.BufferGeometry()
    g.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        SIDES.flatMap((s) => ends.flatMap(([a, b]) => [a, b, s])),
        3,
      ),
    )
    g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
    this.blades = new T.Mesh(
      g,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        uniforms: {
          heel: { value: [new T.Vector3(), new T.Vector3()] },
          tip: { value: [new T.Vector3(), new T.Vector3()] },
          power: { value: [0, 0] },
        },
        vertexShader: `uniform vec3 heel[2],tip[2];uniform float power[2];varying vec3 vAt;
 void main(){
  int i=int(position.z+.5);
  vec3 a=(viewMatrix*vec4(heel[i],1.)).xyz,b=(viewMatrix*vec4(tip[i],1.)).xyz;
  vec3 p=mix(a,b,position.x*1.12-.06);
  vec3 side=normalize(cross(b-a,p)+vec3(1e-5,0.,0.));
  p+=side*position.y*(.09+.05*power[i])+normalize(-p)*.12;
  vAt=vec3(position.x*1.12-.06,position.y,power[i]);
  gl_Position=projectionMatrix*vec4(p,1.);
 }`,
        fragmentShader: `varying vec3 vAt;
 void main(){
  float r=abs(vAt.y),end=smoothstep(-.06,.06,vAt.x)*smoothstep(1.06,.9,vAt.x);
  float core=exp(-r*r*55.),halo=exp(-r*r*7.)*(1.-smoothstep(.6,1.,r));
  vec3 c=vec3(3.2,3.3,3.45)*core+vec3(.1,.11,.13)*halo;
  gl_FragColor=vec4(c*vAt.z*end,1.);
  ${screen}
 }`,
      }),
    )
    const count = SAMPLES * 2 * 2
    const sweep = new T.BufferGeometry()
    for (const [name, size] of [
      ['position', 3],
      ['at', 3],
    ] as const)
      sweep.setAttribute(
        name,
        new T.BufferAttribute(new Float32Array(count * size), size).setUsage(T.DynamicDrawUsage),
      )
    const s = new T.BufferGeometry()
    for (const name of ['position', 'along'])
      s.setAttribute(
        name,
        new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage),
      )
    const edge = new Float32Array(count * 2)
    const index: number[] = []
    for (const side of SIDES)
      for (let i = 0; i < SAMPLES; i++) {
        const n = (side * SAMPLES + i) * 2
        edge.set([-1, 0, 1, 0], n * 2)
        if (i) index.push(n - 2, n - 1, n, n, n - 1, n + 1)
      }
    s.setAttribute('edge', new T.BufferAttribute(edge, 2).setUsage(T.DynamicDrawUsage))
    s.setIndex(index)
    sweep.setIndex(index)
    this.sweep = new T.Mesh(
      sweep,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        vertexShader:
          'attribute vec3 at;varying vec3 vAt;void main(){vAt=at;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
        // Across the blade, strength, and age: pink where the blade has just been, then deep red.
        fragmentShader: `varying vec3 vAt;
 void main(){
  float soft=smoothstep(0.,.6,vAt.x)*(1.-smoothstep(.7,1.,vAt.x));
  vec3 c=mix(vec3(.3,.075,.06),vec3(.13,.006,.004),smoothstep(0.,.55,vAt.z));
  gl_FragColor=vec4(c*soft*vAt.y,1.);
  ${screen}
 }`,
      }),
    )
    this.streak = new T.Mesh(
      s,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        vertexShader: `attribute vec3 along;attribute vec2 edge;varying vec2 vEdge;
 void main(){
  vec3 p=(viewMatrix*vec4(position,1.)).xyz,t=(viewMatrix*vec4(along,0.)).xyz;
  p+=normalize(cross(t,p)+vec3(1e-5,0.,0.))*edge.x*.045;
  vEdge=edge;gl_Position=projectionMatrix*vec4(p,1.);
 }`,
        fragmentShader: `varying vec2 vEdge;
 void main(){
  float k=exp(-vEdge.x*vEdge.x*5.)*vEdge.y;
  gl_FragColor=vec4(vec3(1.25,1.35,1.5)*k,1.);
  ${screen}
 }`,
      }),
    )
    for (const m of [this.blades, this.streak, this.sweep]) {
      m.frustumCulled = false
      m.visible = false
      m.renderOrder = 6
      scene.add(m)
    }
  }
  hide() {
    this.blades.visible = this.streak.visible = this.sweep.visible = false
  }
  // A swept surface along the outer part of the blade over the last twentieth of a second.
  private swing(a: Acting, storm: number) {
    const { position, at: across } = this.sweep.geometry.attributes as Record<string, T.BufferAttribute>
    const { at, prev, gap } = this
    let most = 0
    for (const s of SIDES) {
      a.trail(s, a.now, 1, at)
      gap.subVectors(a.tip[s], at)
      prev.copy(a.tip[s])
      for (let i = 0; i < SAMPLES; i++) {
        const t = a.now - i * 0.42,
          age = i / (SAMPLES - 1),
          n = (s * SAMPLES + i) * 2
        a.trail(s, t, 1, at).add(gap)
        position.setXYZ(n + 1, at.x, at.y, at.z)
        // Slow knives leave nothing.
        const power =
          storm * Math.min(1, Math.max(0, prev.distanceTo(at) * 7.6 - 0.5)) * (1 - age) ** 1.5
        if (i) most = Math.max(most, power)
        prev.copy(at)
        a.trail(s, t, 0.5, at).add(gap)
        position.setXYZ(n, at.x, at.y, at.z)
        across.setXYZ(n, 0, power, age)
        across.setXYZ(n + 1, 1, power, age)
      }
      // The newest edge shares the strength of the step behind it.
      const n = s * SAMPLES * 2
      for (let k = n; k < n + 2; k++) across.setY(k, across.getY(k + 2))
    }
    this.sweep.visible = most > 0.01
    position.needsUpdate = across.needsUpdate = true
  }
  update(a: Acting, storm: number) {
    if (storm > 0.01) this.swing(a, storm)
    else this.sweep.visible = false
    const u = this.blades.material.uniforms
    let most = 0
    for (const s of SIDES) {
      const power = a.shine(s)
      most = Math.max(most, power)
      u.power.value[s] = power
      u.heel.value[s].copy(a.heel[s])
      u.tip.value[s].copy(a.tip[s])
    }
    this.blades.visible = most > 0.01
    this.streak.visible = most > 0.05
    if (!this.streak.visible) return
    const { position, along, edge } = this.streak.geometry.attributes as Record<
      string,
      T.BufferAttribute
    >
    for (const s of SIDES) {
      const { at, prev, gap } = this
      // The track knows the middle line of the blade; the point sits a little beside it.
      a.trail(s, a.now, 1, at)
      gap.subVectors(a.tip[s], at)
      // Only the cut itself leaves a streak, not the lift before it.
      let since = -1e9
      for (const c of a.strokes) if (c.side === s && c.launch <= a.now) since = Math.max(since, c.launch)
      const heat = a.now - since < 40 ? Math.min(1, u.power.value[s]) : 0
      a.trail(s, a.now + 0.5, 1, prev).add(gap)
      for (let i = 0; i < SAMPLES; i++) {
        a.trail(s, Math.max(since, a.now - i * 0.62), 1, at).add(gap)
        const n = (s * SAMPLES + i) * 2,
          fade = heat * Math.pow(1 - i / (SAMPLES - 1), 1.6)
        for (let k = n; k < n + 2; k++) {
          position.setXYZ(k, at.x, at.y, at.z)
          along.setXYZ(k, prev.x - at.x, prev.y - at.y, prev.z - at.z)
          edge.setY(k, fade * Math.min(1, prev.distanceTo(at) * 5))
        }
        prev.copy(at)
      }
    }
    position.needsUpdate = along.needsUpdate = edge.needsUpdate = true
  }
}

// ---------------------------------------------------------------- hidden blades

const FLASH = { top: 4.6, half: 0.65, in: 0.025, out: 0.15 }
const ember: Speck = {
  glow: 5,
  size: 0.085,
  life: 0.3,
  gravity: 9,
  drag: 5,
  color: new T.Color(1, 0.93, 0.84),
}
// A hidden blade is never drawn in flight. All the player gets is a bar of light standing at the far
// edge of the board, exactly on the line that is going to be cut, at the moment the blade leaves.
class Flash {
  private mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  private cloud: Specks
  private last = -1
  constructor(scene: T.Scene) {
    this.cloud = specks(scene)
    const g = new T.BufferGeometry()
    // At most two blades leave together.
    const corners = [0, 1].flatMap((i) => [-1, 0, i, 1, 0, i, 1, 1, i, -1, 1, i])
    g.setAttribute('position', new T.Float32BufferAttribute(corners, 3))
    g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
    this.mesh = new T.Mesh(
      g,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        uniforms: {
          line: { value: [new T.Vector2(), new T.Vector2()] },
          power: { value: [0, 0] },
          wide: { value: 1 },
        },
        vertexShader: `uniform vec2 line[2];uniform float power[2];varying vec3 vAt;
 void main(){
  int i=int(position.z+.5);
  float y=position.y*${FLASH.top.toFixed(2)}-.12;
  vec4 p=viewMatrix*vec4(line[i].x+line[i].y*y,y,.35,1.);
  p.x+=position.x*${FLASH.half.toFixed(2)};
  // Drawn nearer to the eye at the same place on the screen, in front of his arm.
  p.xyz*=.78;
  vAt=vec3(position.x*${FLASH.half.toFixed(2)},position.y*${FLASH.top.toFixed(2)},power[i]);
  gl_Position=projectionMatrix*p;
 }`,
        fragmentShader: `uniform float wide;varying vec3 vAt;
 void main(){
  float r=abs(vAt.x),top=${FLASH.top.toFixed(2)}-vAt.y;
  float half_=.2*wide*smoothstep(-.05,.5,vAt.y);
  float core=1.-smoothstep(half_*.55,half_+.03,r);
  float halo=exp(-r*r*11.)*(1.-smoothstep(.45,${FLASH.half.toFixed(2)},r));
  float ends=smoothstep(0.,.3,top)*smoothstep(0.,.1,vAt.y);
  gl_FragColor=vec4((vec3(3.4,3.35,3.3)*core+vec3(.34,.36,.42)*halo*wide)*vAt.z*ends,1.);
  ${screen}
 }`,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 6
    scene.add(this.mesh)
  }
  reset() {
    this.last = -1
    this.mesh.visible = false
  }
  update(f: Frame, now: number) {
    const { line, power, wide } = this.mesh.material.uniforms
    power.value.fill(0)
    for (const a of f.g.attacks) {
      const since = (now - a.launch) / HZ
      if (!a.hidden || since < -FLASH.in || since > FLASH.out) continue
      a.lines.slice(0, 2).forEach((l, i) => {
        line.value[i].set(l.offset, l.slope)
        power.value[i] =
          smooth(-FLASH.in, 0, since) * (1 - smooth(0.06, FLASH.out, since)) * (f.reduced ? 0.5 : 1)
      })
      wide.value = 1 - 0.55 * smooth(0, 0.08, since)
      if (since < 0 || a.id === this.last) continue
      this.last = a.id
      for (const l of a.lines)
        for (let i = 0; i < 4; i++) {
          const way = (i - 1.5 + Math.random() - 0.5) * 1.1
          this.cloud.throw(
            ember,
            l.offset + way * 0.05,
            0.06,
            0.4,
            way,
            0.8 + Math.random() * 1.6,
            0.5 + Math.random(),
            0.7 + Math.random() * 0.6,
          )
        }
    }
    this.mesh.visible = Math.max(...power.value) > 0.01
  }
}

// ---------------------------------------------------------------- the chef

// His irises hold a little pale amber light of their own, so that they still look at the player from
// under the brow's shadow. The eye's picture is round: its radius is the angle from the pupil.
function light(eye: T.MeshStandardMaterial) {
  eye.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
 float around=length(vMapUv-.5)*3.96,iris=1.-smoothstep(.34,.41,around);
 diffuseColor.rgb*=mix(vec3(.78,.64,.54),vec3(.15),iris);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
 totalEmissiveRadiance=totalEmissiveRadiance*.5+vec3(.29,.166,.084)*(.3+1.3*sampledDiffuseColor.r)*iris*smoothstep(.09,.15,around);`,
      )
  }
}

const MORPHS = ['Shock', 'Daze', 'Glare', 'Blink'] as const
export class Chef implements ChefPart {
  root = new T.Group()
  loaded: Promise<unknown>
  acting?: Acting
  private skinned: T.SkinnedMesh[] = []
  private faces: { influence: number[]; slot: number[] }[] = []
  private bump?: T.Object3D
  private rings: T.Object3D[] = []
  private shine?: Shine
  private flash?: Flash
  private mood = [0, 0, 0, 0]
  private browAt = new T.Vector3(0, 5.8, 0.72)
  private crownAt = new T.Vector3(0, 6.85, -0.08)
  private out = new T.Vector3()
  constructor(scene: T.Scene) {
    this.root.position.z = CHEF_Z
    scene.add(this.root)
    this.loaded = new GLTFLoader()
      .loadAsync(import.meta.env.BASE_URL + 'chef.glb')
      .then((gltf) => this.build(scene, gltf.scene))
  }
  private build(scene: T.Scene, model: T.Object3D) {
    this.root.add(model)
    model.updateMatrixWorld(true)
    const acting = (this.acting = new Acting(new Rig(model)))
    model.traverse((o) => {
      const mesh = o as T.Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = mesh.receiveShadow = true
      const skin = mesh.material as T.MeshStandardMaterial
      for (const map of [skin.map, skin.normalMap, skin.roughnessMap, skin.aoMap])
        if (map) map.anisotropy = 8
      const steel = mesh.material as T.MeshStandardMaterial
      if (steel.name === 'Steel') {
        // A true mirror shows the dark room and goes black; a brushed blade keeps some light of its own.
        steel.metalness = 0.6
        steel.roughness = 0.36
        steel.envMapIntensity = 1.6
        steel.emissive.setRGB(0.055, 0.053, 0.05)
      }
      if (skin.name === 'Eye') light(skin)
      if (!(mesh as T.SkinnedMesh).isSkinnedMesh) return
      mesh.frustumCulled = false
      this.skinned.push(mesh as T.SkinnedMesh)
      const names = mesh.morphTargetDictionary
      if (names && mesh.morphTargetInfluences)
        this.faces.push({
          influence: mesh.morphTargetInfluences,
          slot: MORPHS.map((n) => names[n] ?? -1),
        })
    })
    this.bump = model.getObjectByName('Bump')
    if (this.bump) {
      this.bump.visible = false
      this.rings = [1, 2, 3].flatMap((i) => this.bump!.getObjectByName('Bump' + i) ?? [])
      const at = acting.rig.offset('Bump')
      const head = new T.Vector3()
      for (const n of ['Hips', 'Spine', 'Chest', 'Neck', 'Head']) head.add(acting.rig.offset(n))
      this.browAt.set(0, head.y + at.y, head.z + at.z)
    }
    const cap = this.skinned.find((m) => m.name.startsWith('Cap'))
    if (cap) {
      cap.geometry.computeBoundingBox()
      const { min, max } = cap.geometry.boundingBox!
      this.crownAt.set((min.x + max.x) / 2, max.y, (min.z + max.z) / 2)
    }
    this.shine = new Shine(scene)
    this.flash = new Flash(scene)
  }
  // His body looks the same on every tier.
  configure() {}
  reset() {
    this.acting?.reset()
    this.shine?.hide()
    this.flash?.reset()
    if (this.bump) this.bump.visible = false
  }
  update(f: Frame) {
    const { acting, flash, shine, bump } = this
    if (!acting || !flash || !shine) return
    acting.update(f)
    const { face } = acting
    const { mood } = this
    mood[0] = face.shock
    mood[1] = face.daze
    mood[2] = face.glare
    mood[3] = face.blink
    for (const m of this.faces)
      for (let i = 0; i < 4; i++) if (m.slot[i] >= 0) m.influence[m.slot[i]] = mood[i]
    if (bump) {
      bump.visible = face.bump > 0.01
      // One lump for each ring, or a single mesh with all of them.
      bump.scale.setScalar(this.rings.length ? face.swell : Math.max(0.01, face.bump))
      this.rings.forEach((ring, i) => {
        ring.visible = face.rings[i] > 0.01
        ring.scale.setScalar(Math.max(0.01, face.rings[i]))
      })
    }
    this.root.updateMatrixWorld(true)

    const storm =
      f.g.mode === 'menu' ? 0 : f.end >= 0 ? Math.max(0, 1 - f.end * 2.5) * acting.storm : acting.storm
    flash.update(f, acting.now)
    // Low adds light after the film curve, where the same red weighs more.
    shine.update(
      acting,
      Math.max(0, storm - 0.64) * (f.reduced ? 1.1 : 2.78) * (f.tier === 'low' ? 0.45 : 1),
    )
  }
  private world(rest: T.Vector3): [number, number, number] {
    if (!this.acting) return [rest.x, rest.y, rest.z + CHEF_Z]
    const { x, y, z } = this.acting.onHead(rest, this.out)
    return [x, y, z]
  }
  brow() {
    return this.world(this.browAt)
  }
  crown() {
    return this.world(this.crownAt)
  }
}
