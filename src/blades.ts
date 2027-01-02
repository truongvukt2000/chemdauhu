import * as T from 'three'
import { HZ, type Attack } from './attacks'
import { DEPTH, type Line } from './cut'
import type { BladesPart, Frame } from './frame'
import { BOARD, bladeZ, COUNTER, frontAt, LAUNCH_Z } from './layout'
import { specks, type Speck, type Specks } from './particles'
import type { Tier } from './quality'

const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n))
const smooth = (a: number, b: number, n: number) => {
  const t = clamp((n - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// Every glowing line is one instance of the same ribbon: the edge of a crescent, the flash at the
// tofu, the bars of the net and the hot grooves in the board. The bodies of the crescents are a
// second batch, and that is all the drawing there is.
const LINES = 256,
  SHEETS = 48,
  PAST = 24,
  AWAY = 34,
  // Seconds after which a groove has gone cold.
  COLD = 1.5
// Blades showing through the tofu, for its shader (see src/tofu.ts): offset, slope, z and width, and
// the colour of each.
export const THROUGH = 8
export const through = {
  line: Array.from({ length: THROUGH }, () => new T.Vector4()),
  color: Array.from({ length: THROUGH }, () => new T.Vector3()),
}

const lineVertex = `
attribute vec4 a;attribute vec4 b;attribute vec4 c;attribute vec4 d;attribute vec4 e;
uniform float pixels;
varying vec3 vCore,vHalo;varying float vEnds,vAge,vAcross,vScar,vFlat;
void main(){
 float u=position.x,wide=c.w;
 vec3 p=mix(a.xyz,b.xyz,u),run=b.xyz-a.xyz;
 p.z+=a.w*4.*u*(1.-u);
 vFlat=b.w;vAge=mix(e.z,e.w,u);
 // Lines are spindles: they narrow to a point at either end before they fade.
 vEnds=smoothstep(0.,e.x,u);
 vec4 v=viewMatrix*vec4(p,1.);
 if(b.w>.5){
  // As wide on the screen wherever it runs, then thinner as it cools.
  wide*=(1.-.35*smoothstep(.1,.4,vAge))*-v.z;
  // Only the last stretch, around the spot where the tofu stood, keeps its scar.
  vScar=smoothstep(e.y-4.5,e.y-1.5,p.z);
 }else{
  vEnds*=smoothstep(0.,e.y,1.-u);vScar=0.;
  wide*=.3+.7*vEnds;
 }
 // Never thinner than about a pixel and a half, or a far line would crawl, and the smoothing pass in
 // src/post.ts would chop it into dots. What it gains in width it loses in brightness.
 float least=max(.85,pixels*.0009)*-v.z/(pixels*.5*projectionMatrix[1][1]);
 float sigma=max(wide,least),dim=mix(1.,wide/sigma,.62);
 vCore=c.rgb*dim;vHalo=d.rgb*dim;
 vec3 side;
 if(b.w>.5)side=(viewMatrix*vec4(1.,0.,0.,0.)).xyz;
 else{
  vec3 t=(viewMatrix*vec4(run+vec3(0.,0.,a.w*4.*(1.-2.*u)),0.)).xyz;
  side=cross(t,v.xyz)+.02*cross((viewMatrix*vec4(run,0.)).xyz,v.xyz);
  side/=max(1e-5,length(side));
 }
 vAcross=position.y*d.w;
 v.xyz+=side*vAcross*sigma;
 gl_Position=projectionMatrix*v;
}`
// Without the film pass (the low tier) the colours underneath are finished ones. There a light is
// laid over them like a second exposure instead of being added, which would burn out at once.
const finish = `
 #include <tonemapping_fragment>
 #include <colorspace_fragment>`
const expose = `
 if(film<.5){
  vec4 none=vec4(vec3(.03),0.),lit=vec4(none.rgb+gl_FragColor.rgb,gl_FragColor.a);
  gl_FragColor=none;${finish}
  none=gl_FragColor;gl_FragColor=lit;${finish}
  gl_FragColor.rgb=max(vec3(0.),gl_FragColor.rgb-none.rgb);
  gl_FragColor.a=max(gl_FragColor.a,max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b)));
 }else{${finish}
 }`
const lineFragment = `
uniform float film;
varying vec3 vCore,vHalo;varying float vEnds,vAge,vAcross,vScar,vFlat;
void main(){
 // Sharp in the middle with a soft foot, the way the eye sees a bright edge.
 float r=abs(vAcross),core=exp(1.15-1.15*sqrt(r*r+1.)),halo=exp(-r*.62)*smoothstep(5.,3.4,r);
 vec3 col;
 if(vFlat>.5){
  // A groove: a bright pink line behind the foot of the blade, then a hair of light in the wood
  // until it is cold.
  if(vAge<0.)discard;
  float hot=vCore.g*exp(-vAge*.8)*(1.-smoothstep(.3,.46,vAge)),scar=vCore.r*vScar*(1.-smoothstep(.1,1.5,vAge));
  col=mix(vec3(.65,.46,.39),vec3(1.,.38,.26),film)*hot+mix(vec3(.65,.4,.3),vec3(1.,.33,.19),film)*scar;
  col*=core*vEnds*smoothstep(0.,.02,vAge);
 }else col=(vCore*core+vHalo*halo)*vEnds;
 if(max(col.r,col.b)<.002)discard;
 gl_FragColor=vec4(col,0.);${expose}
}`
const sheetVertex = `
attribute vec4 a;attribute vec4 b;attribute vec4 c;
uniform float pixels;
varying vec3 vColor;varying vec3 vAt;varying float vFace,vDense;
void main(){
 float u=position.x,w=position.y;
 vec3 p=mix(a.xyz,b.xyz,u);
 p.z+=a.w*4.*u*(1.-u)*(1.-w);
 vec2 run=normalize(b.xy-a.xy);
 // Like thin glass, it shows more the flatter we look along it.
 vFace=clamp(.42/max(.2,abs(dot(vec3(run.y,-run.x,0.),normalize(cameraPosition-p)))),.6,1.15);
 vColor=c.rgb;vDense=b.w;vAt=vec3(u,w,c.w);
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 // Seen edge on it would be thinner than a pixel and break into dots: there only its bright edge is
 // drawn. How many pixels wide the widest part of it looks from here:
 vec3 m=mix(a.xyz,b.xyz,u);
 vec4 near=viewMatrix*vec4(m+vec3(0.,0.,a.w),1.),far=viewMatrix*vec4(m,1.),on=viewMatrix*vec4(m+b.xyz-a.xyz,1.);
 if(near.z<-.5&&on.z<-.5){
  vec2 o=far.xy/far.z,along=normalize(on.xy/on.z-o),across=near.xy/near.z-o;
  vDense*=smoothstep(8.,24.,abs(along.x*across.y-along.y*across.x)*pixels*.5*projectionMatrix[1][1]);
 }
}`
const sheetFragment = `
varying vec3 vColor;varying vec3 vAt;varying float vFace,vDense;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
void main(){
 // Densest along the outer curve, which ends it like a cut edge, and gone halfway to the chord.
 float u=vAt.x,w=vAt.y;
 float body=exp(-w*4.6)*(1.-w)*smoothstep(0.,.1,u)*smoothstep(0.,.3,1.-u);
 float grain=.86+.2*noise(vec2(u*46.+vAt.z,w*2.5))+.1*noise(vec2(u*9.-vAt.z,w*5.));
 float alpha=min(.66,vDense*body*grain*vFace);
 if(alpha<.003)discard;
 gl_FragColor=vec4(vColor*mix(vec3(.8,.95,1.1),vec3(1.),min(1.,alpha*2.2)),1.);${finish}
 gl_FragColor=vec4(gl_FragColor.rgb*alpha,alpha);
}`

// A strip of `along` × `across` cells; x runs 0…1, y from `low` to 1.
const strip = (along: number, across: number, low: number) => {
  const geo = new T.InstancedBufferGeometry()
  const p: number[] = [],
    index: number[] = []
  for (let i = 0; i <= along; i++)
    for (let k = 0; k <= across; k++) p.push(i / along, low + ((1 - low) * k) / across, 0)
  for (let i = 0; i < along; i++)
    for (let k = 0; k < across; k++) {
      const n = i * (across + 1) + k,
        m = n + across + 1
      index.push(n, m, n + 1, n + 1, m, m + 1)
    }
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  geo.setIndex(index)
  return geo
}
// Instances packed into one buffer and refilled every frame.
class Batch {
  count = 0
  readonly data: Float32Array
  readonly mesh: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>
  private buffer: T.InstancedInterleavedBuffer
  constructor(
    private max: number,
    private vectors: number,
    geo: T.InstancedBufferGeometry,
    vertexShader: string,
    fragmentShader: string,
    uniforms: Record<string, T.IUniform>,
  ) {
    this.data = new Float32Array(max * vectors * 4)
    this.buffer = new T.InstancedInterleavedBuffer(this.data, vectors * 4, 1)
    this.buffer.setUsage(T.DynamicDrawUsage)
    for (let i = 0; i < vectors; i++)
      geo.setAttribute('abcde'[i], new T.InterleavedBufferAttribute(this.buffer, 4, i * 4))
    this.mesh = new T.Mesh(
      geo,
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms,
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        blending: T.CustomBlending,
        blendSrc: T.OneFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
      }),
    )
    this.mesh.frustumCulled = false
  }
  // Where the next instance goes, or -1 when full.
  next() {
    return this.count < this.max ? this.count++ * this.vectors * 4 : -1
  }
  flush() {
    this.mesh.visible = this.count > 0
    this.mesh.geometry.instanceCount = this.count
    if (!this.count) return
    this.buffer.clearUpdateRanges()
    this.buffer.addUpdateRange(0, this.count * this.vectors * 4)
    this.buffer.needsUpdate = true
  }
}

type Tint = readonly [number, number, number]
const WHITE: Tint = [1, 0.93, 0.89],
  WARM: Tint = [1, 0.75, 0.65],
  ICE: Tint = [0.62, 0.8, 1],
  GLASS: Tint = [0.53, 0.6, 0.65],
  RED: Tint = [1, 0.1, 0.06],
  PINK: Tint = [1, 0.5, 0.42]
// The red line on its way from red to white.
const burning: [number, number, number] = [1, 1, 1],
  around: [number, number, number] = [1, 1, 1]
const spark: Speck = {
  glow: 4,
  size: 0.026,
  life: 0.42,
  gravity: 9,
  drag: 3.2,
  color: new T.Color(1, 0.72, 0.46),
}
const splinter: Speck = {
  glow: 0,
  size: 0.045,
  life: 0.9,
  gravity: 11,
  drag: 0.8,
  color: new T.Color(0.42, 0.27, 0.15),
}

const footOf = (l: Line) => (Math.abs(l.offset) < BOARD.half ? 0.01 : COUNTER.y)
const topOf = (l: Line) => 7.6 - 0.6 * Math.abs(l.slope) + 0.2 * Math.sin(l.offset * 13)
// Some lines of a volley are finer than others.
const finer = (l: Line) => 0.8 + 0.28 * Math.sin(l.offset * 41 + l.slope * 17)

export class Blades implements BladesPart {
  loaded = Promise.resolve()
  private pixels = { value: 557 }
  // 1 when the picture goes through the film pass. Without it (the low tier) light adds up on
  // colours that are already finished, so everything that glows has to hold back.
  private film = { value: 1 }
  private lines = new Batch(LINES, 5, strip(28, 1, -1), lineVertex, lineFragment, {
    pixels: this.pixels,
    film: this.film,
  })
  private sheets = new Batch(SHEETS, 3, strip(28, 6, 0), sheetVertex, sheetFragment, {
    pixels: this.pixels,
  })
  private specks: Specks
  // Blades that have landed, kept until their grooves are cold.
  private past: (Attack | undefined)[] = new Array(PAST).fill(undefined)
  private cursor = 0
  private now = 0
  private calm = false
  private tier: Tier = 'high'
  private shown = 0
  private size = new T.Vector2()
  constructor(scene: T.Scene) {
    this.specks = specks(scene)
    this.sheets.mesh.renderOrder = 4
    this.lines.mesh.renderOrder = 5
    this.lines.mesh.onBeforeRender = (renderer) => {
      const to = renderer.getRenderTarget()
      this.pixels.value = to ? to.height : renderer.getDrawingBufferSize(this.size).y
    }
    scene.add(this.sheets.mesh, this.lines.mesh)
  }
  configure(tier: Tier) {
    this.tier = tier
    this.film.value = tier === 'low' ? 0 : 1
    this.specks.configure(tier)
  }
  reset() {
    this.past.fill(undefined)
    this.cursor = this.now = 0
    this.specks.reset()
  }
  impact(a: Attack, hit: boolean) {
    this.past[this.cursor++ % PAST] = a
    const z = frontAt(a.impact) - DEPTH / 2,
      many = a.kind === 'final' ? 0 : a.net ? 1 : hit ? 9 : a.red ? 0 : 3
    for (const l of a.lines) {
      if (l.flat || Math.abs(l.offset) > COUNTER.half) continue
      for (let i = 0; i < many; i++) {
        const out = (Math.random() - 0.5) * 3.4 + l.slope
        const kind = i % 3 === 2 ? splinter : spark
        this.specks.throw(
          kind,
          l.offset,
          footOf(l) + 0.03,
          z,
          out,
          0.9 + Math.random() * 3.2,
          1 + Math.random() * 3.6,
          0.5 + Math.random() * 0.9,
        )
      }
    }
  }
  update(f: Frame) {
    const { g } = f
    // The rules stop counting at the end of a run, but the last blades still have to fade.
    this.now = g.mode === 'won' || g.mode === 'lost' ? this.now + f.dt * HZ : f.tick
    this.calm = f.reduced
    this.specks.update(f)
    this.lines.count = this.sheets.count = this.shown = 0
    for (const a of g.attacks) if (this.now >= a.launch) this.draw(a, f.dt)
    for (const a of this.past) if (a) this.draw(a, 0)
    for (let i = this.shown; i < THROUGH; i++) through.color[i].setScalar(0)
    this.lines.flush()
    this.sheets.flush()
  }

  private ribbon(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    z: number,
    bulge: number,
    width: number,
    core: Tint,
    power: number,
    halo: Tint,
    glow: number,
    from: number,
    to: number,
  ) {
    const i = this.lines.next()
    if (i < 0) return
    const { data } = this.lines
    data[i] = ax
    data[i + 1] = ay
    data[i + 2] = data[i + 6] = z
    data[i + 3] = bulge
    data[i + 4] = bx
    data[i + 5] = by
    data[i + 7] = 0
    data[i + 11] = width
    data[i + 15] = 5
    for (let k = 0; k < 3; k++) {
      data[i + 8 + k] = core[k] * power
      data[i + 12 + k] = halo[k] * glow
    }
    data[i + 16] = from
    data[i + 17] = to
  }
  // A line in the blade's own plane, between two heights.
  private stroke(
    l: Line,
    low: number,
    high: number,
    z: number,
    bulge: number,
    width: number,
    core: Tint,
    power: number,
    halo: Tint,
    glow: number,
    from: number,
    to: number,
  ) {
    const { offset, slope } = l
    this.ribbon(
      offset + slope * low,
      low,
      offset + slope * high,
      high,
      z,
      bulge,
      width,
      core,
      power,
      halo,
      glow,
      from,
      to,
    )
  }
  private sheet(l: Line, low: number, high: number, z: number, bulge: number, power: number) {
    const i = power < 0.004 ? -1 : this.sheets.next()
    if (i < 0) return
    const { data } = this.sheets
    data[i] = l.offset + l.slope * low
    data[i + 1] = low
    data[i + 2] = data[i + 6] = z
    data[i + 3] = bulge
    data[i + 4] = l.offset + l.slope * high
    data[i + 5] = high
    data[i + 7] = power
    for (let k = 0; k < 3; k++) data[i + 8 + k] = GLASS[k]
    data[i + 11] = (l.offset * 37) % 50
  }
  // The cut in the board from its far edge to the blade. `old` and `young` are the seconds since the
  // blade passed either end, `hot` the trail behind the blade and `scar` what stays where it struck.
  private groove(
    x: number,
    to: number,
    end: number,
    old: number,
    young: number,
    scar: number,
    hot: number,
    width: number,
  ) {
    const i = to < 0.05 || young > 1.5 ? -1 : this.lines.next()
    if (i < 0) return
    const { data } = this.lines
    data[i] = data[i + 4] = x
    data[i + 1] = data[i + 5] = 0.012
    data[i + 2] = 0.02
    data[i + 3] = 0
    data[i + 6] = to
    data[i + 7] = 1
    data[i + 8] = scar
    data[i + 9] = data[i + 10] = hot
    data[i + 11] = width
    data[i + 15] = 4
    data[i + 16] = 0.04
    data[i + 17] = end
    data[i + 18] = old
    data[i + 19] = young
  }
  // Tell the tofu's shader about a line passing behind it or through it.
  private behind(l: Line, z: number, width: number, tint: Tint, power: number) {
    if (this.shown >= THROUGH || power < 0.02) return
    through.line[this.shown].set(l.offset, l.slope, z, width)
    through.color[this.shown++].set(tint[0], tint[1], tint[2]).multiplyScalar(power)
  }

  private draw(a: Attack, dt: number) {
    const age = (this.now - a.launch) / HZ,
      since = (this.now - a.impact) / HZ
    if (since > COLD) return
    const end = frontAt(a.impact) - DEPTH / 2,
      speed = ((end - LAUNCH_Z) * HZ) / (a.impact - a.launch)
    // Near the chef the blades have no distance left to gather speed in. Once past the tofu they
    // still leave as fast as the others, so that they clear the view at once.
    const near = clamp((this.now - a.launch) / (a.impact - a.launch))
    const z = bladeZ(a, this.now) + Math.max(0, since) * Math.max(0, AWAY - speed)
    if (!(a.hidden || a.red) || since >= 0) {
      // The foot of the crescent ploughs a little ahead of its ends. It stops once it is out of
      // sight behind the camera.
      const foot = Math.min(z + 1.3 * near, end + 9),
        young = Math.max(0, z - foot) / Math.max(AWAY, speed),
        // The red lines cut the whole board at one blow.
        old = a.red ? Math.max(0, since) + 0.1 : a.hidden ? since + 0.35 : age + LAUNCH_Z / speed,
        calm = this.calm ? 0.55 : 1,
        hot = a.red
          ? (a.kind === 'final' ? 0.6 : 0.3) * (1 - smooth(0.1, 0.5, since))
          : 1.5 * (1 - smooth(-0.02, 0.05, since)),
        scar = a.red ? 0.3 : a.net ? 0.55 : 0.85,
        // Broad under a blade on its way, a fine line once it has struck.
        width = a.red ? 0.0007 : since >= 0 ? 0.0009 : a.net ? 0.0012 : 0.0018
      for (const l of a.lines) {
        if (l.flat || Math.abs(l.offset) > BOARD.half) continue
        this.groove(l.offset, foot, end, old, young, calm * scar, calm * hot, width)
        if (since < 0 && !a.net && z > 0 && Math.random() < dt * 5)
          this.specks.throw(
            spark,
            l.offset,
            0.03,
            z,
            (Math.random() - 0.5) * 2.2,
            0.6 + Math.random() * 2.4,
            speed * 0.2 * Math.random(),
            0.3 + Math.random() * 0.4,
          )
      }
    }
    if (since > 0.24) return
    if (a.net) return this.cage(a.net, age, since, near, z, end)
    a.lines.forEach((l, i) => {
      const size = a.red ? finer(l) * (a.kind === 'final' ? 0.62 : 0.85) : 1
      // In the last volley the outermost blades lead, and only they show their glass.
      const rank = a.kind === 'final' ? outward(a.lines, i) : 0
      if (since >= 0) this.beam(l, since, end, size)
      if (a.red && since < 0) this.hot(l, age, since, end, size, a.kind === 'final' ? rank : 0.5)
      this.cold(
        a,
        l,
        age,
        since,
        near,
        z,
        a.red ? (a.kind !== 'final' ? 0.55 : rank < 0.25 ? 1.2 : 0.42) : 1,
      )
    })
  }
  // The flash along the whole line at the moment it reaches the tofu. It stays where it struck while
  // the blade itself flies on.
  private beam(l: Line, since: number, z: number, size: number) {
    const out = (1 - smooth(0.02, 0.18, since)) ** 2
    if (out <= 0) return
    const first = this.calm ? 0 : Math.exp(-since / 0.018),
      power = (this.calm ? 1.5 : 2.6 + 1.6 * first) * out * (0.55 + 0.45 * size),
      width = size * (0.016 + 0.004 * out + 0.006 * first)
    this.stroke(l, footOf(l), topOf(l), z, 0, width, WARM, power, PINK, power * 0.04, 0.09, 0.28)
    this.behind(l, z, width, WARM, Math.min(2.4, power))
  }
  // A blade on its way: a fine bright edge, and behind it a crescent of glass that opens as it nears.
  private cold(a: Attack, l: Line, age: number, since: number, near: number, z: number, size: number) {
    const gone = 1 - (a.kind === 'final' ? smooth(0.05, 0.14, since) : smooth(0.03, 0.11, since))
    if ((a.hidden && since < 0) || gone <= 0) return
    // It is born at the knife, about belt high, and opens from there.
    const grow = smooth(0, 0.09, age),
      low = 3 + (footOf(l) - 3) * grow,
      high = 3 + (topOf(l) - 3) * grow,
      bulge =
        2.4 *
        Math.min(1, 0.25 * (end(a) - LAUNCH_Z)) *
        (0.2 + 0.8 * smooth(0.5, 1, near)) *
        smooth(0, 0.2, age)
    // Crossed blades and the fast ones of the fifth part show next to none of their glass.
    const glass = a.kind === 'cross' ? 0.05 : a.stage === 4 ? 0.35 : 1
    this.sheet(
      l,
      low,
      high,
      z,
      bulge,
      size * glass * (a.hidden ? 0.6 : 1.15 * smooth(0.5, 1, near)) * gone,
    )
    if (since >= 0) return
    const power = (a.red ? 0.5 * size * near ** 3 : 0.65 + 1.05 * near ** 8) * (0.3 + 0.7 * grow),
      width = 0.008 + 0.01 * near ** 9
    this.stroke(l, low, high, z, bulge, width, WHITE, power, ICE, power * 0.05 * near, 0.14, 0.45)
    if (!a.red) this.behind(l, z, width, WHITE, power * 0.5)
  }
  // The last ten seconds: a thin red line stands where the cut is going to be, and burns white as the
  // blade comes up to it.
  private hot(l: Line, age: number, since: number, z: number, size: number, rank: number) {
    const lead = 0.1 + 0.2 * (1 - rank),
      burn = smooth(-lead - 0.06, -0.01, since),
      power =
        (0.64 + 0.18 * smooth(-0.5, -0.1, since) + 1.5 * burn) *
        smooth(0, 0.05, age) *
        (this.calm ? 0.7 : 1),
      width = size * (0.023 + 0.008 * burn)
    burning[1] = 0.3 + 0.38 * burn
    burning[2] = 0.26 + 0.36 * burn
    // The glow round it stays red until the very end.
    around[1] = RED[1] + 0.16 * burn ** 3
    around[2] = RED[2] + 0.16 * burn ** 3
    this.stroke(l, footOf(l), topOf(l), z, 0, width, burning, power, around, 0.3 * power, 0.06, 0.2)
    this.behind(l, z, width, burning, power)
  }
  private cage(
    net: NonNullable<Attack['net']>,
    age: number,
    since: number,
    near: number,
    z: number,
    end: number,
  ) {
    const out = 1 - smooth(0.04, 0.17, since)
    if (out <= 0) return
    const grow = smooth(0, 0.12, age),
      flash = since < 0 ? 0 : Math.exp(-since / 0.045) * (this.calm ? 0.25 : 1),
      mid = (net.x0 + net.x1) / 2,
      half = ((net.x1 - net.x0) / 2) * grow,
      top = net.step * 5 * grow
    // Two after-images trail behind the real one.
    for (let k = this.tier === 'low' ? 1 : 2; k >= 0; k--) {
      const at = (since < 0 ? z : end) - k * 3.5
      if (at < LAUNCH_Z) continue
      const power = (k ? 0.6 - 0.15 * k : 1 + 1.5 * near ** 3 + 0.8 * flash) * out * (0.3 + 0.7 * grow),
        width = k ? 0.012 : 0.01 + 0.002 * near ** 2 + 0.002 * flash
      for (let i = 0; i <= 4; i++) {
        const x = mid + half * (i / 2 - 1),
          y = net.step * (i + 1) * grow,
          glow = k ? 0 : power * 0.05
        // The frame is heavier than the wires inside it.
        const side = width * (i % 4 ? 0.9 : 1.55)
        this.ribbon(x, 0.02, x, top, at, 0, side, WARM, power, PINK, glow, 0.05, 0.04)
        this.ribbon(
          mid - half,
          y,
          mid + half,
          y,
          at,
          0,
          width * (i < 4 ? 0.8 : 1.45),
          WARM,
          power,
          PINK,
          glow,
          0.03,
          0.03,
        )
      }
    }
  }
}
const end = (a: Attack) => frontAt(a.impact) - DEPTH / 2
// 0 for the outermost line of a volley, 1 for the one in the middle.
const reachOf = (l: Line) => Math.abs(l.offset + l.slope * 4)
const outward = (lines: Line[], i: number) =>
  lines.reduce((n, l) => n + (reachOf(l) > reachOf(lines[i]) ? 1 : 0), 0) / Math.max(1, lines.length - 1)
