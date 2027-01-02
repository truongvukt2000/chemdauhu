import * as T from 'three'
import type { Frame } from './frame'
import { BOARD, COUNTER, FLOOR } from './layout'
import type { Tier } from './quality'

// Sparks, wet crumbs and droplets. Each one is thrown once and the graphics card works out the rest
// of its path, so nothing here costs time per frame.
const MAX = 720,
  STRIDE = 16
export const DROP_OF_WATER = -1
export type Speck = {
  // 0 is a lit wet crumb, anything above glows that much, and DROP_OF_WATER is a round glossy drop.
  glow: number
  size: number
  life: number
  gravity: number
  // How quickly the air stops it.
  drag: number
  color: T.Color
}

const vertex = `
attribute vec4 a;attribute vec4 b;attribute vec4 c;attribute vec4 d;
uniform float now,pixels,amount;
varying vec3 vColor;varying vec2 vDir;varying float vGlow,vFade,vPx,vOdd;
float reach(float y,float v,float g,float floorY){
 return g<.01||y<=floorY?1e6:(v+sqrt(max(0.,v*v+2.*g*(y-floorY))))/g;
}
void main(){
 vec3 p=a.xyz,v=b.xyz;
 float age=now-a.w,life=b.w,g=c.y,drag=d.w;
 vGlow=c.z;vColor=d.rgb;vOdd=fract(c.w*91.7)*6.283;
 if(age<0.||age>=life||c.w>amount){gl_Position=vec4(0.,0.,-9.,1.);gl_PointSize=0.;return;}
 float t=(1.-exp(-drag*age))/max(drag,1e-3);
 // It lands on the board, on the counter beside it, or drops to the floor.
 float land=reach(p.y,v.y,g,c.x*.25);
 vec3 at=p+v*land;
 float half_=${BOARD.half.toFixed(2)},edge=${COUNTER.half.toFixed(2)};
 if(at.z<0.||abs(at.x)>edge)land=reach(p.y,v.y,g,${FLOOR.toFixed(2)});
 else if(abs(at.x)>half_)land=reach(p.y,v.y,g,${COUNTER.y.toFixed(2)}+c.x*.25);
 float rest=step(land,t);
 t=min(t,land);
 vec3 q=p+v*t;q.y-=.5*g*t*t;
 vec3 w=v;w.y-=g*t;
 vec4 e=viewMatrix*vec4(q,1.);
 vec3 s=(viewMatrix*vec4(w*exp(-drag*age),0.)).xyz;
 vFade=vGlow>0.?pow(1.-age/life,1.5):smoothstep(life,life*.8,age);
 // Motion stretches a spark along its path. Crumbs and drops are torn off: no two alike, each more
 // or less flattened and slowly turning.
 float speed=length(s.xy);
 if(vGlow>0.)vDir=rest>.5||speed<.01?vec2(0.):s.xy/speed*min(.55,speed*.12);
 else if(vGlow<0.){
  // Drops are drawn out along their way; one that comes straight at us, or has landed, is round.
  vDir=rest>.5||speed<.01?vec2(0.):s.xy/speed*min(.5,speed*.12)*(.6+.5*fract(vOdd*2.9));
  vColor*=.8+.3*fract(vOdd*7.7);
 }else{
  float turn=vOdd*3.+(fract(vOdd*5.3)-.5)*5.*min(age,land);
  vDir=vec2(cos(turn),sin(turn))*(.08+.42*fract(vOdd*2.9));
  vColor*=.72+.4*fract(vOdd*7.7);
 }
 gl_Position=projectionMatrix*e;
 float px=c.x*pixels*projectionMatrix[1][1]*.5/max(.1,gl_Position.w);
 vPx=max(px,1.4);
 vFade*=min(1.,px/1.4)*min(1.,px/1.4);
 gl_PointSize=vPx*(1.+length(vDir))*(vGlow>0.?3.:1.25);
}`
const fragment = `
varying vec3 vColor;varying vec2 vDir;varying float vGlow,vFade,vPx,vOdd;
void main(){
 vec2 p=(gl_PointCoord*2.-1.)*vec2(1.,-1.)*(1.+length(vDir));
 float l=length(vDir);
 if(l>.001){vec2 n=vDir/l;float u=dot(p,n);p+=n*(u/(1.+l*1.6)-u);p*=1.+l*.25;}
 vec3 col;float alpha;
 if(vGlow>0.){
  float r=dot(p,p)*9.;
  col=vColor*vGlow*(exp(-r)+.06*exp(-r*.16))*vFade*smoothstep(1.,.7,dot(p,p));
  alpha=0.;
 }else{
  p*=1.25;
  if(vGlow>-.5){
   float way=atan(p.y,p.x+1e-5);
   p*=1.+.13*sin(way*2.+vOdd)+.09*sin(way*3.-vOdd*2.);
  }
  float r=dot(p,p);
  float soft=clamp(2.4/vPx,.02,.6);
  alpha=(1.-smoothstep(1.-soft*2.,1.,r))*vFade;
  // The film curve and the smoothing pass would make stars out of small drops, so theirs is an edge
  // two pixels wide that is even to the eye.
  if(vGlow<-.5)alpha=pow(smoothstep(1.,1.-clamp(4./vPx,.05,1.),sqrt(r)),1.7)*vFade;
  vec3 n=vec3(p,sqrt(max(0.,1.-r)));
  float light=.34+.62*max(0.,dot(n,normalize(vec3(-.35,.8,.5))));
  float shine=pow(max(0.,dot(n,normalize(vec3(-.3,.55,.78)))),24.);
  // A drop lets light through: it is paler all round, brightest at the rim, with a sharp glint.
  if(vGlow<-.5)col=(vColor*(.5+.35*light+.3*r*r)+.55*pow(shine,2.5))*alpha;
  else col=(vColor*light+.1*shine)*alpha;
 }
 if(alpha<.003&&max(col.r,col.b)<.002)discard;
 gl_FragColor=vec4(col,alpha);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`

export class Specks {
  readonly points: T.Points
  // The moment new specks are born at.
  now = 0
  private data = new Float32Array(MAX * STRIDE)
  private buffer = new T.InterleavedBuffer(this.data, STRIDE)
  private cursor = 0
  private size = new T.Vector2()
  private uniforms = { now: { value: 0 }, pixels: { value: 557 }, amount: { value: 1 } }
  constructor(scene: T.Scene) {
    const geo = new T.BufferGeometry()
    this.buffer.setUsage(T.DynamicDrawUsage)
    ;['a', 'b', 'c', 'd'].forEach((name, i) =>
      geo.setAttribute(name, new T.InterleavedBufferAttribute(this.buffer, 4, i * 4)),
    )
    // Points are counted by `position`; the shader never reads it.
    geo.setAttribute('position', new T.InterleavedBufferAttribute(this.buffer, 3, 0))
    const material = new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: T.CustomBlending,
      blendSrc: T.OneFactor,
      blendDst: T.OneMinusSrcAlphaFactor,
    })
    this.points = new T.Points(geo, material)
    this.points.frustumCulled = false
    this.points.renderOrder = 6
    this.points.onBeforeRender = (renderer) => {
      const to = renderer.getRenderTarget()
      this.uniforms.pixels.value = to ? to.height : renderer.getDrawingBufferSize(this.size).y
    }
    scene.add(this.points)
    this.reset()
  }
  configure(tier: Tier) {
    this.uniforms.amount.value = { low: 0.45, medium: 0.75, high: 1 }[tier]
  }
  reset() {
    for (let i = 0; i < MAX; i++) this.data[i * STRIDE + 3] = 1e9
    this.buffer.clearUpdateRanges()
    this.buffer.needsUpdate = true
    this.cursor = 0
  }
  update(f: Frame) {
    this.now = this.uniforms.now.value = f.time
  }
  throw(
    s: Speck,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale = 1,
    delay = 0,
  ) {
    const { data } = this,
      i = this.cursor * STRIDE
    data[i] = x
    data[i + 1] = y
    data[i + 2] = z
    data[i + 3] = this.now + delay
    data[i + 4] = vx
    data[i + 5] = vy
    data[i + 6] = vz
    data[i + 7] = s.life * (0.6 + 0.4 * Math.random())
    data[i + 8] = s.size * scale
    data[i + 9] = s.gravity
    data[i + 10] = s.glow
    data[i + 11] = Math.random()
    data[i + 12] = s.color.r
    data[i + 13] = s.color.g
    data[i + 14] = s.color.b
    data[i + 15] = s.drag
    this.buffer.addUpdateRange(i, STRIDE)
    this.buffer.needsUpdate = true
    this.cursor = (this.cursor + 1) % MAX
  }
}

// The tofu and the blades share one cloud, so all specks cost a single draw call.
const clouds = new WeakMap<T.Scene, Specks>()
export function specks(scene: T.Scene) {
  let cloud = clouds.get(scene)
  if (!cloud) clouds.set(scene, (cloud = new Specks(scene)))
  return cloud
}
