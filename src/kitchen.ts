import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { HZ, type Attack } from './attacks'
import { DEPTH, HALF_H, type Line } from './cut'
import { ENDING, smooth } from './director'
import type { Frame, KitchenPart } from './frame'
import { bladeZ, COUNTER } from './layout'
import type { Tier } from './quality'
import { Shatter, splitChunks } from './shatter'
import { hollow, Sliceable, type Lay } from './slicing'

// The room comes from tools/kitchen.py with its light already computed: irradiance per vertex for
// shapes, in one light map for flat surfaces. What depends on the eye is added here: reflections of
// the room, looked up in two panoramas and corrected for where each point stands.

type Point = [number, number, number]
type Extras = { flames: Point[]; probes: Point[]; lobes: [number, number][]; lightMax: number }
type Uniforms = Record<string, T.IUniform>
type Shelf = {
  mesh: T.Mesh
  fine: T.BufferGeometry
  source: T.BufferGeometry
  breaks: boolean
  coarse?: T.BufferGeometry
}

const vertexShader = `#include <common>
attribute vec4 _albedo,_light;
// Where a triangle covers only part of a pixel, take the values from the covered part: at the pixel's
// middle, outside a thin triangle, they can be anything.
centroid varying vec4 vAlbedo,vLight;
centroid varying vec3 vWorld,vNormal;
#ifdef MAPPED
attribute vec2 st;
varying vec2 vUnit,vMap;
#endif
#ifdef TABLE
#include <shadowmap_pars_vertex>
#endif
void main(){
 #include <beginnormal_vertex>
 #include <begin_vertex>
 vec4 worldPosition=modelMatrix*vec4(transformed,1.);
 vWorld=worldPosition.xyz;
 vNormal=mat3(modelMatrix)*objectNormal;
 vec4 mvPosition=viewMatrix*worldPosition;
 gl_Position=projectionMatrix*mvPosition;
 vAlbedo=vec4(_albedo.rgb*_albedo.rgb,_albedo.a);
 vLight=_light;
 #ifdef MAPPED
 vUnit=uv;vMap=st;
 #endif
 #ifdef TABLE
 vec3 transformedNormal=mat3(viewMatrix)*vNormal;
 #define HAS_NORMAL
 #include <shadowmap_vertex>
 #endif
}`

const fragmentShader = `#include <common>
#include <packing>
uniform sampler2D probeA,probeB;
uniform vec3 atA,atB;
uniform float gain,gloss,lamp,lightMax,dusk,hush,open,late;
uniform vec4 blades[2];
uniform vec3 flash;
centroid varying vec4 vAlbedo,vLight;
centroid varying vec3 vWorld,vNormal;
#ifdef MAPPED
uniform sampler2D lightMap,grain;
varying vec2 vUnit,vMap;
#endif
#ifdef TILES
uniform sampler2D tiles;
#endif
#ifdef TABLE
uniform sampler2D varnish;
uniform vec4 tofu;
uniform vec3 block;
uniform vec2 foot,size;
uniform bool receiveShadow;
#include <shadowmap_pars_fragment>
#endif
vec3 look(sampler2D map,vec3 d,float lod){
 d=normalize(d);
 return textureLod(map,vec2(atan(d.x,-d.z)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5),lod).rgb;
}
// The room as a box: follow the reflected ray to its wall, then see that spot from the panorama.
vec3 mirror(vec3 p,vec3 r,float rough){
 const vec3 lo=vec3(-8.6,-4.,-11.8),hi=vec3(7.4,8.5,44.);
 p=clamp(p,lo+.15,hi-.15);
 r+=vec3(equal(r,vec3(0.)))*1e-5;
 vec3 t=max((lo-p)/r,(hi-p)/r);
 vec3 h=p+r*min(t.x,min(t.y,t.z));
 float lod=clamp((rough-.05)*5.,0.,4.);
 #if TIER==0
 return look(probeA,h-atA,lod);
 #else
 return mix(look(probeA,h-atA,lod),look(probeB,h-atB,lod),smoothstep(6.,24.,p.z));
 #endif
}
#ifndef COUNTER
// Wide soft windows of light above the aisle. Only glazes and wet varnish see them.
float panel(vec3 p,vec3 r,float rough,float wide){
 if(r.y<.02)return 0.;
 float t=(8.5-p.y)/r.y,w=.3+rough*min(t,20.)*.5;
 vec2 q=p.xz+r.xz*t;
 #if defined(TILES)||defined(BOARD)
 float z=abs(fract(q.y/6.4)-.5)*6.4;
 #else
 // One window across from each thing: a compact highlight instead of a band around it.
 float z=abs(q.y-p.z+1.)*.75;
 #endif
 return smoothstep(wide+w,wide-w,abs(q.x+.4))*smoothstep(2.7+w,1.9-w,z)*smoothstep(-14.,-5.,q.y)*smoothstep(.5,2.,t)/(1.+rough*t*.25);
}
#endif
// The lit aisle beside each thing, as an upright streak. Bottles live from it.
float strip(vec3 p,vec3 r,float rough){
 float c=dot(normalize(r.xz+1e-4),vec2(p.x<0.?.92:-.92,-.39));
 return smoothstep(.93-rough*.3,.985,c)*smoothstep(.8,.35,abs(r.y));
}
vec3 sheen(vec3 f0,float rough,float nv){
 vec4 r=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
 float a=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y;
 vec2 ab=vec2(-1.04,1.04)*a+r.zw;
 return f0*ab.x+ab.y;
}
#if TIER>0
// A flying blade (nx·x + ny·y = w at depth z) mirrored in glaze, tiles and steel…
float streak(vec4 b,vec3 p,vec3 r,float rough){
 float t=(b.w-p.z)/(abs(r.z)<1e-4?1e-4:r.z);
 if(t<=0.||t>60.)return 0.;
 vec3 q=p+r*t;
 float w=.07+rough*t*.3,d=(dot(b.xy,q.xy)-b.z)/w;
 return exp(-d*d)*.07/w*smoothstep(-1.5,0.,q.y)*smoothstep(10.,7.,q.y);
}
// …and the little light it throws on what it passes.
float passing(vec4 b,vec3 p){
 float d=dot(b.xy,p.xy)-b.z,z=p.z-b.w;
 return .3/(1.+.3*(d*d+z*z));
}
#endif
#ifdef TILES
float wave(vec2 p){
 vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);
 vec4 h=fract(sin(vec4(i.x,i.x+1.,i.x,i.x+1.)*127.1+vec4(i.y,i.y,i.y+1.,i.y+1.)*311.7)*43758.5453);
 return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
#define WINDOW .55
#else
#define WINDOW mix(8.,3.,metal)
#endif
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
void main(){
 vec3 N=normalize(vNormal+1e-5),V=normalize(cameraPosition-vWorld);
 vec3 albedo=clamp(vAlbedo.rgb,0.,1.);
 float rough=clamp(vAlbedo.a,.04,1.),metal=clamp(vLight.a/.9,0.,1.),occlude=1.;
 #ifdef MAPPED
 vec3 light=texture2D(lightMap,vMap).rgb;
 light*=light*lightMax;
 #else
 if(vLight.a>.96){
  // The lip of the hood hides its three lamps until the player is close: they show from the back.
  float seen=vLight.r<.6&&vLight.r>.4&&cameraPosition.z>17.5?smoothstep(.06,-.06,vWorld.z+9.02-1.15*smoothstep(25.,17.5,cameraPosition.z)):1.;
  gl_FragColor=vec4(clamp(albedo*mix(.02,vLight.r*12.*lamp,seen),0.,16.),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  return;
 }
 if(!gl_FrontFacing)N=-N;
 vec3 light=clamp(vLight.rgb,0.,1.);
 light*=light*lightMax;
 #endif
 light*=gain;
 #ifndef TABLE
 // Seen from the side at the end, the shelves are only a dark background.
 #ifdef TILES
 float fade=(1.-.8*hush*smoothstep(-4.,-6.5,vWorld.x)*smoothstep(-7.5,-5.5,vWorld.z))*(1.-.5*dusk);
 // The first narrow cracks through the fridge are black: the wall behind it only shows once they gape.
 if(vWorld.x>11.)fade*=smoothstep(.6,1.,open);
 #else
 float fade=1.-.45*hush*smoothstep(-4.,-6.5,vWorld.x);
 #endif
 // The bake is a little more amber than the picture should be.
 light*=vec3(.98,1.,1.14)*fade;
 #endif
 #ifdef TILES
 float smear;
 {
  vec3 R0=reflect(-V,N);
  vec4 t=texture2D(tiles,vUnit*vec2(1./(16.*.27),1./(4.*1.62)));
  vec2 slope=t.xy*2.-1.;
  // Along the wall and up it, even when the wall is in pieces.
  vec3 px=dFdx(vWorld),py=dFdy(vWorld);
  vec2 ux=dFdx(vUnit),uy=dFdy(vUnit);
  vec3 a=cross(py,N),b=cross(N,px);
  vec3 along=normalize(a*ux.x+b*uy.x),up=normalize(a*ux.y+b*uy.y);
  // The wall behind the stove faces us and would sparkle.
  slope*=mix(1.,.6,abs(N.z));
  N=normalize(N+along*slope.x*.34+up*slope.y*.14);
  float tone=mix(t.b*1.2,.86,.45);
  albedo*=tone*tone*mix(.62,.8,abs(vNormal.z));
  occlude=smoothstep(.55,.8,tone);
  rough=mix(.62,.36,occlude);
  // The long walls are glazed: what shines in the aisle runs down them in faint, soft streaks.
  float glaze=1.-smoothstep(.3,.7,abs(vNormal.z));
  // As the room opens, more of the lamps' light finds the shelves' back walls.
  light+=vec3(.42,.32,.17)*open*glaze*fade*smoothstep(-2.5,1.5,vWorld.y);
  float run=vUnit.x*.74+R0.z*1.3;
  float bay=fract((vUnit.y-1.6)/3.17);
  smear=glaze*(1.-.6*open)*smoothstep(.3,1.,wave(vec2(run*6.5,vUnit.y*.4)))*smoothstep(.2,.9,wave(vec2(run*.45+7.,vUnit.y*.5)))
   *smoothstep(.05,.35,bay)*smoothstep(.98,.6,bay);
 }
 #endif
 #ifdef SHEETS
 if(vLight.r>.5){
  float g=lum(texture2D(grain,vec2(vUnit.x*.33+.1,vUnit.y*.043)).rgb);
  albedo*=.3+1.6*g;
 }
 if(vLight.g>.5){
  float g=texture2D(grain,vec2(vUnit.y*.21,vUnit.x*.011)).g;
  albedo*=.95+.08*g;
  // The lens would darken the fridge as it moves to the edge of the picture; its steel has to hold up.
  light*=1.+.6*late*step(5.,vWorld.x);
 }
 #endif
 #ifdef TABLE
 vec2 at=vUnit/size;
 float polish=texture2D(varnish,at).r;
 #ifdef BOARD
 vec3 g=texture2D(grain,at).rgb;
 albedo=g*g;
 rough=mix(.5,.17,polish*polish);
 #else
 albedo*=.93+.14*polish;
 rough=mix(.62,.4,polish);
 #endif
 #if NUM_DIR_LIGHT_SHADOWS>0&&defined(USE_SHADOWMAP)
 if(receiveShadow){
  DirectionalLightShadow s=directionalLightShadows[0];
  float lit=getShadow(directionalShadowMap[0],s.shadowMapSize,s.shadowIntensity,s.shadowBias,s.shadowRadius,vDirectionalShadowCoord[0]);
  light*=mix(.52,1.,lit);
 }
 #endif
 {
  // Less light reaches the wood next to where the tofu stands.
  vec2 off=abs(vWorld.xz-vec2(foot.x,tofu.y))-vec2(foot.y,tofu.w)+.05;
  float d=length(max(off,0.))+min(max(off.x,off.y),0.);
  light*=1.-block.y*(.5*smoothstep(.2,-.06,d)+.3*exp(-max(d,0.)*2.4));
 }
 #endif
 // Curves smaller than a pixel would glitter: widen their highlight instead.
 vec3 bx=dFdx(N),by=dFdy(N);
 rough=sqrt(sqrt(pow4(rough)+min(.16,.5*(dot(bx,bx)+dot(by,by)))));
 #if TIER>0
 light+=flash*(passing(blades[0],vWorld)+passing(blades[1],vWorld));
 #endif
 float nv=max(.02,dot(N,V));
 vec3 R=reflect(-V,N);
 #ifdef TILES
 vec3 f0=vec3(.1);
 #else
 vec3 f0=mix(vec3(.045),albedo,metal);
 #endif
 float seen=clamp(lum(light)*3.,0.,1.);
 vec3 shine=mirror(vWorld,R,rough);
 #ifdef TABLE
 seen=1.;
 {
  vec3 lo=vec3(tofu.x-tofu.z,-.01,tofu.y-tofu.w),hi=vec3(tofu.x+tofu.z,block.x,tofu.y+tofu.w);
  vec3 a=(lo-vWorld)/R,b=(hi-vWorld)/R,n=min(a,b),m=max(a,b);
  float t0=max(n.x,max(n.y,n.z)),t1=min(m.x,min(m.y,m.z));
  float hit=smoothstep(0.,.12+.35*max(t0,0.),t1-max(t0,0.))*exp(-max(t0,0.)*.55)*block.y;
  shine=mix(shine,vec3(.95,.8,.6),hit*step(0.,t1));
 }
 #endif
 #ifdef TILES
 // The wooden board would paint the walls orange.
 shine=mix(shine,lum(shine)*vec3(1.06,1.,.88),.8);
 #endif
 shine*=mix(seen,1.,.12);
 #ifdef BOARD
 shine+=vec3(1.,.8,.56)*3.2*lum(albedo)/.35*smoothstep(.6,.95,polish)*panel(vWorld+vec3(.9,5.5,0.),R,.1,.35);
 #elif !defined(COUNTER)&&!defined(SHEETS)
 shine+=vec3(1.,.84,.64)*WINDOW*sqrt(seen)*fade*(1.-.6*dusk)*panel(vWorld,R,rough,1.6);
 #ifndef TILES
 shine+=vec3(1.,.8,.58)*mix(2.,.3,metal)*sqrt(seen)*fade*strip(vWorld,R,rough);
 #endif
 #endif
 #if TIER>0&&!defined(TABLE)
 shine+=flash*12.*(streak(blades[0],vWorld,R,rough)+streak(blades[1],vWorld,R,rough));
 #endif
 shine*=sheen(f0,rough,nv)*occlude*gloss;
 #ifdef TILES
 shine*=mix(vec3(1.),vec3(.86,.76,.5),1.-smoothstep(.3,.7,abs(vNormal.z)));
 #endif
 #ifdef TILES
 shine+=vec3(1.,.86,.56)*smear*min(lum(light),.5)*.22*fade;
 #endif
 // One wild pixel would become a coloured flash in the bloom.
 gl_FragColor=vec4(clamp(albedo*(1.-metal*.9)*light+shine,0.,16.),1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`

const smokeNoise = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float field(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
`
// Includes only expand at the start of a line.
const finish = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n'

// Things on the left shelves that tip over when the chef cuts the kitchen: when, whether they drop to
// the floor, and which way they tip (x, z).
const TOPPLE: Record<string, [due: number, off: number, x: number, z: number]> = {
  pair0: [51.35, 0, 0.55, -0.8],
  pair1: [53.1, 1, 1, 0.1],
  low1: [52.1, 0, 0.5, 0.85],
  low0: [55.1, 1, 1, 0.2],
  pan0: [54.6, 1, 1, 0],
  high0: [57.9, 1, 1, 0.1],
}
type Fall = {
  mesh: T.Mesh
  home: T.Vector3
  part: number
  edge: T.Vector3
  axis: T.Vector3
  due: number
  off: boolean
}
const step = new T.Matrix4()

// Loose things on the counter. `plan` is the cut a prop gets for certain.
type Prop = {
  slice: Sliceable
  mesh: T.Mesh
  z: number
  x: number
  reach: number
  due: number
  plan?: Line
  spin?: number[]
  push?: number[]
  lay?: Lay
  sure: boolean
}
// Most blades pass over the counter without touching it, yet by the end it has to be a battlefield.
// So each prop also has a time (seconds of play) from which the next blade to pass takes it along:
// how far that cut leans outwards, and how high up the prop it runs (0…1). Inside of SURE every cut
// follows the plan, because those halves are still in the picture when the chef goes down.
const SURE = 8
// Then, for props on the right (mirrored on the left), how the upper half turns about x, y and z, and
// how fast it is thrown clear if it should not stay. Bottles topple outwards and come to rest on the
// cut, neck up and a little towards the player, so that nobody looks into the open end.
const LIE: Lay = [-62, -16, 0.95, 0.1]
const PLAN: Record<
  string,
  [due: number, lean: number, height: number, spin?: number[], push?: number[]]
> = {
  shell_a: [5, 1, 0.46, [0, 2, -6], [6.5, 2.5, 1]],
  teapot_a: [8, 1.5, 0.2],
  copper_a: [12, 1.1, 0.5, [0, 0, -5], [6, 3, 0.5]],
  bluecup_b: [9.5, 0.8, 0.4],
  dish_b: [13, 0.9, 0.5],
  bowls_a: [34, 0.6, 0.5],
  bottle_b: [11, 1, 0.17],
  jar_a: [14, 0.55, 0.45],
  bottle_e: [6.5, 1, 0.17],
  bottle_g: [10.5, 1, 0.2],
  shell_b: [7, 0.5, 0.5],
  teapot_b: [13.5, 1.4, 0.25],
  spoon_b: [20, 0.3, 0.5],
  bottle_f: [12.5, 1, 0.2],
  copper_b: [15, 0.5, 0.45],
}
const LAID: Record<string, Lay> = { bottle_b: [-48, -22, 0.85, 0.2], bottle_g: [-66, -4, 0.75, 0.25] }
const BLOBS = 96
const gltfFile = import.meta.env.BASE_URL + 'kitchen/'

export class Kitchen implements KitchenPart {
  loaded: Promise<unknown>
  root = new T.Group()
  private shatter = new Shatter()
  private materials: T.ShaderMaterial[] = []
  private props: Prop[] = []
  private falls: Fall[] = []
  private blobs?: T.InstancedMesh
  // Shelves have a coarser set of triangles for low quality.
  private shelves: Shelf[] = []
  // Blades in the air and where each was a frame ago.
  private flying: { attack: Attack; z: number }[] = []
  // Cuts still to be made, one per frame: two props side by side would cost twice the time at once.
  private cuts: (() => boolean)[] = []
  private shared: Uniforms = {
    probeA: { value: null },
    probeB: { value: null },
    atA: { value: new T.Vector3() },
    atB: { value: new T.Vector3() },
    lightMap: { value: null },
    lightMax: { value: 10 },
    grain: { value: null },
    varnish: { value: null },
    tiles: { value: null },
    gain: { value: 1 },
    gloss: { value: 1 },
    lamp: { value: 1 },
    dusk: { value: 0 },
    hush: { value: 0 },
    open: { value: 0 },
    late: { value: 0 },
    time: { value: 0 },
    blades: { value: [new T.Vector4(), new T.Vector4()] },
    flash: { value: new T.Vector3() },
    // Middle of the tofu on the board and its half sizes; then its height and how much it shades.
    tofu: { value: new T.Vector4(0, 31, 0.5, 0.425) },
    block: { value: new T.Vector3(1.2, 1, 0) },
    // What actually touches the board: its middle and half its width.
    foot: { value: new T.Vector2(0, 0.5) },
  }
  private tier: Tier = 'high'

  constructor(
    scene: T.Scene,
    private renderer: T.WebGLRenderer,
  ) {
    scene.add(this.root)
    this.root.add(this.shatter.glow, this.shatter.lamp)
    this.loaded = this.load()
  }

  private async load() {
    const files = new T.TextureLoader().setPath(gltfFile)
    const picture = async (name: string, repeat = false) => {
      const t = await files.loadAsync(name + '.webp')
      t.flipY = false
      if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping
      t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
      return t
    }
    const [gltf, panoramas, light, board, varnish, tiles] = await Promise.all([
      new GLTFLoader().loadAsync(gltfFile + 'kitchen.glb'),
      fetch(gltfFile + 'probes.bin').then((r) => {
        if (!r.ok) throw new Error('probes.bin ' + r.status)
        return r.arrayBuffer()
      }),
      picture('light'),
      picture('board', true),
      picture('varnish', true),
      picture('tiles', true),
    ])
    const extras = gltf.scene.userData as Extras
    const s = this.shared
    light.generateMipmaps = false
    light.minFilter = T.LinearFilter
    s.lightMap.value = light
    s.grain.value = board
    s.varnish.value = varnish
    s.tiles.value = tiles
    s.lightMax.value = hollow.uniforms.lightMax.value = extras.lightMax
    s.atA.value.fromArray(extras.probes[0])
    s.atB.value.fromArray(extras.probes[1])
    ;[s.probeA.value, s.probeB.value] = this.panoramas(panoramas, extras)
    this.build(gltf.scene, extras)
  }

  // Each panorama is a mip chain whose levels hold ever rougher reflections.
  private panoramas(buffer: ArrayBuffer, { probes, lobes }: Extras) {
    let at = 0
    return probes.map(() => {
      const levels = lobes.map(([width, height]) => {
        const data = new Uint32Array(buffer, at, width * height)
        at += data.byteLength
        return { data, width, height }
      })
      const t = new T.DataTexture(
        levels[0].data,
        levels[0].width,
        levels[0].height,
        T.RGBFormat,
        T.UnsignedInt5999Type,
      )
      t.mipmaps = levels as unknown as typeof t.mipmaps
      t.wrapS = T.RepeatWrapping
      t.magFilter = T.LinearFilter
      t.minFilter = T.LinearMipmapLinearFilter
      t.generateMipmaps = false
      t.needsUpdate = true
      return t
    })
  }

  private material(defines: Record<string, string>, own: Uniforms = {}) {
    const table = 'TABLE' in defines
    const m = new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      defines: { ...defines, TIER: 2 },
      uniforms: {
        ...(table ? T.UniformsUtils.clone(T.UniformsLib.lights) : {}),
        ...this.shared,
        ...own,
      },
      lights: table,
    })
    this.materials.push(m)
    return m
  }

  private build(model: T.Group, extras: Extras) {
    model.updateMatrixWorld(true)
    const table = (name: 'BOARD' | 'COUNTER', g: T.BufferGeometry) => {
      g.computeBoundingBox()
      const uv = g.attributes.uv
      const size = new T.Vector2()
      for (let i = 0; i < uv.count; i++)
        size.set(Math.max(size.x, uv.getX(i)), Math.max(size.y, uv.getY(i)))
      return this.material({ MAPPED: '', TABLE: '', [name]: '' }, { size: { value: size } })
    }
    const kinds: Record<string, (g: T.BufferGeometry) => T.ShaderMaterial> = {
      Solid: () => this.material({}),
      Tiles: () => this.material({ MAPPED: '', TILES: '' }),
      Sheets: () => this.material({ MAPPED: '', SHEETS: '' }),
      Board: (g) => table('BOARD', g),
      Counter: (g) => table('COUNTER', g),
    }
    const loose = this.material({})
    const topple = (source: T.Mesh) => {
      const [x, y, z] = source.userData.at as Point,
        mesh = new T.Mesh(plain(source, x, y, z), loose)
      mesh.name = source.name
      mesh.matrixAutoUpdate = false
      this.root.add(mesh)
      const g = mesh.geometry
      g.computeBoundingBox()
      const [due, off, dx, dz] = TOPPLE[source.name.slice(5)] ?? [Infinity, 0, 1, 0]
      this.falls.push({
        mesh,
        home: new T.Vector3(x, y, z),
        part: this.shatter.partAt(x, y + 0.3, z),
        edge: new T.Vector3(dx, 0, dz).setLength(g.boundingBox!.max.x),
        axis: new T.Vector3(dz, 0, -dx).normalize(),
        due,
        off: off > 0,
      })
    }
    const lite = new Map<string, T.BufferAttribute>()
    for (const { name, geometry } of model.children as T.Mesh[])
      if (name.startsWith('Lite')) lite.set(name.replace('Lite', 'Solid'), geometry.index!)
    for (const source of [...model.children] as T.Mesh[]) {
      if (source.name.startsWith('Lite')) continue
      if (source.name.startsWith('Fall_')) {
        topple(source)
        continue
      }
      const [x, y, z] = source.userData.at as Point
      const g = plain(source, x, y, z)
      if (source.name.startsWith('Prop_')) {
        const mesh = new T.Mesh(g, loose)
        mesh.name = source.name
        mesh.position.set(x, y, z)
        mesh.castShadow = true
        this.root.add(mesh)
        g.computeBoundingBox()
        const b = g.boundingBox!
        const slice = new Sliceable(mesh, COUNTER.y)
        slice.prepare()
        const name = source.name.slice(5),
          side = Math.sign(x)
        const [due, lean, height, spin, push] = PLAN[name] ?? [Infinity, 0, 0]
        // Leaning outwards, so that the upper half slides away from the board.
        const slope = -side * lean,
          bottle = name.startsWith('bottle'),
          lay = bottle ? (LAID[name] ?? LIE) : undefined
        this.props.push({
          mesh,
          slice,
          x,
          z,
          reach: Math.max(b.max.x, -b.min.x),
          due,
          plan: due < Infinity ? { slope, offset: x - slope * (y + b.max.y * height) } : undefined,
          spin: spin && [spin[0], spin[1] * side, spin[2] * side],
          push: push && [push[0] * side, push[1], push[2]],
          lay: lay && [lay[0] * side, lay[1] * side, lay[2] * side, lay[3]],
          // Bottles too: a low slanting cut leaves a wedge, and the rest lies down beside it.
          sure: z < SURE || bottle,
        })
        continue
      }
      const [, kind, zone] = /^([A-Za-z]+)(\d?)(?:_\d+)?$/.exec(source.name)!
      const breaks = zone === '0'
      const material = kinds[kind](g)
      if (breaks) this.shatter.inject(material)
      const mesh = new T.Mesh(breaks ? splitChunks(g) : g, material)
      mesh.name = source.name
      const index = lite.get(source.name)
      if (index) {
        const source = new T.BufferGeometry()
        for (const name of Object.keys(g.attributes)) source.setAttribute(name, g.attributes[name])
        source.setIndex(index)
        this.shelves.push({ mesh, fine: mesh.geometry, source, breaks })
      }
      mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      this.root.add(mesh)
    }
    this.root.add(this.fire(extras.flames), this.steam(extras.flames), this.dust())
    this.blobs = this.shades()
    this.root.add(this.blobs)
    this.configure(this.tier)
    // Make the coarse shelves while nothing else happens: quality may have to drop in the middle of a
    // run, and that is the worst moment to start on them.
    const idle = (then: () => void) =>
      'requestIdleCallback' in window ? window.requestIdleCallback(then) : setTimeout(then, 200)
    const next = () => {
      const s = this.shelves.find((s) => !s.coarse)
      if (!s) return this.rehearse()
      this.coarse(s)
      idle(next)
    }
    idle(next)
  }
  // The very first cut after loading takes four times as long as any other. Nobody sees this one.
  private rehearse() {
    for (const { slice, plan, spin, push, lay } of this.props.slice(0, 3))
      if (plan && !slice.pieces.length && slice.cut(plan, 0, spin, push, lay)) slice.reset()
  }
  private coarse(s: Shelf) {
    return (s.coarse ??= s.breaks ? splitChunks(s.source) : s.source)
  }

  // Gas flames: one upright tongue per hole of each burner.
  private fire(burners: Point[]) {
    const position: number[] = [],
      corner: number[] = [],
      seed: number[] = [],
      index: number[] = []
    burners.forEach(([x, y, z], b) => {
      const big = b === 0 || b === burners.length - 1,
        count = big ? 18 : 12,
        r = big ? 0.66 : 0.42
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2,
          at = seed.length
        for (const [u, v] of [
          [-1, 0],
          [1, 0],
          [1, 1],
          [-1, 1],
        ]) {
          position.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r)
          corner.push(u, v)
          seed.push(b * 17 + i)
        }
        index.push(at, at + 1, at + 2, at, at + 2, at + 3)
      }
    })
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
    g.setAttribute('corner', new T.Float32BufferAttribute(corner, 2))
    g.setAttribute('seed', new T.Float32BufferAttribute(seed, 1))
    g.setIndex(index)
    const m = new T.ShaderMaterial({
      uniforms: { time: this.shared.time },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `#include <common>
attribute vec2 corner;attribute float seed;uniform float time;varying vec2 vUv;
void main(){
 #include <begin_vertex>
 float f=.86+.2*sin(time*19.+seed*2.4)*sin(time*13.3+seed*5.1);
 vUv=corner;
 vec4 mv=viewMatrix*vec4(transformed,1.);
 mv.xy+=vec2(corner.x*.075,corner.y*.27*f-.02);
 gl_Position=projectionMatrix*mv;
}`,
      fragmentShader: `varying vec2 vUv;
void main(){
 float w=1.-vUv.y,x=abs(vUv.x)/(.25+.75*sqrt(max(w,0.)));
 float a=smoothstep(1.,.15,x)*smoothstep(0.,.12,vUv.y)*smoothstep(1.,.35,vUv.y);
 float core=smoothstep(.75,0.,x)*smoothstep(.75,.1,vUv.y);
 gl_FragColor=vec4(vec3(.06,.2,1.1)*a*1.3+vec3(.5,.95,2.)*core*.9,1.);
 ${finish}
}`,
    })
    this.shatter.inject(m)
    const mesh = new T.Mesh(splitChunks(g), m)
    mesh.renderOrder = 2
    return mesh
  }

  private steam(burners: Point[]) {
    const count = 36
    const g = new T.InstancedBufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    const from = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      // Two in three rise from the big pots, the rest from the pans behind him.
      const [x, , z] = burners[i % 3 ? (i % 3 === 1 ? 0 : burners.length - 1) : 1 + (i % 2)]
      from.set([x, i % 3 ? 2.9 : 1.9, z + 0.5, i / count], i * 4)
    }
    g.setAttribute('from', new T.InstancedBufferAttribute(from, 4))
    const m = new T.ShaderMaterial({
      uniforms: { time: this.shared.time, dusk: this.shared.dusk },
      transparent: true,
      depthWrite: false,
      vertexShader: `attribute vec4 from;uniform float time;varying vec2 vUv;varying float vAge,vSeed;
void main(){
 float age=fract(from.w+time*.085);vAge=age;vSeed=from.w*37.;vUv=position.xy;
 vec3 p=from.xyz+vec3(sin(vSeed*3.+age*3.)*.5*age+sign(from.x)*age*.6,age*4.2,age*1.2+sin(vSeed)*.3);
 vec4 mv=viewMatrix*vec4(p,1.);
 mv.xy+=position.xy*(.8+1.9*age)*vec2(.85,1.15);
 gl_Position=projectionMatrix*mv;
}`,
      fragmentShader: `varying vec2 vUv;varying float vAge,vSeed;uniform float time,dusk;${smokeNoise}
void main(){
 float r=1.-smoothstep(.1,1.,length(vUv));
 vec2 p=vUv*1.7+vec2(vSeed,vSeed*1.7-time*.35);
 p+=.9*vec2(field(p*1.3+4.),field(p*1.3+9.));
 float n=smoothstep(.22,1.,field(p)*.75+field(p*2.1)*.25);
 float a=r*n*smoothstep(0.,.12,vAge)*(1.-smoothstep(.35,1.,vAge))*.2*(1.-.75*dusk);
 gl_FragColor=vec4(vec3(.46,.39,.3),a);
 ${finish}
}`,
    })
    const mesh = new T.Mesh(g, m)
    mesh.frustumCulled = false
    mesh.renderOrder = 1
    return mesh
  }

  // Specks hang still in the room; the same few hundred are reused as the camera passes them.
  private dust() {
    const count = 320,
      at = new Float32Array(count * 3),
      seed = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const r = (k: number) => {
        const s = Math.sin(i * 91.7 + k * 47.3) * 43758.5453
        return s - Math.floor(s)
      }
      at.set([r(1) * 13 - 6.6, r(2) * 9 - 0.3, r(3) * 26], i * 3)
      seed[i] = r(4)
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(at, 3))
    g.setAttribute('seed', new T.BufferAttribute(seed, 1))
    const m = new T.ShaderMaterial({
      uniforms: { time: this.shared.time, scale: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `attribute float seed;uniform float time,scale;varying float vGlow;
void main(){
 vec3 p=position+vec3(sin(time*.21+seed*40.),sin(time*.17+seed*77.),cos(time*.19+seed*59.))*.35;
 p.y=mod(p.y-time*.05*(.4+seed),9.)-.3;
 p.z=cameraPosition.z-2.2-mod(cameraPosition.z-p.z,26.);
 vec4 mv=viewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*mv;
 float pool=exp(-dot(p.xz-vec2(0.,8.),p.xz-vec2(0.,8.))*vec2(.02,.006).x);
 vGlow=(.25+.75*pool)*(.5+.5*sin(time*(.5+seed)+seed*90.))*smoothstep(1.5,4.,-mv.z);
 gl_PointSize=scale*(.012+.022*seed*seed)/-mv.z;
 vGlow*=min(1.,gl_PointSize*gl_PointSize*.5);
 gl_PointSize=max(gl_PointSize,1.5);
}`,
      fragmentShader: `varying float vGlow;
void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(vec3(1.,.82,.6)*vGlow*smoothstep(.5,.1,d)*.55,1.);${finish}}`,
    })
    const mesh = new T.Points(g, m)
    mesh.frustumCulled = false
    mesh.renderOrder = 3
    mesh.onBeforeRender = (renderer, _s, camera) => {
      const c = camera as T.PerspectiveCamera
      renderer.getDrawingBufferSize(box)
      m.uniforms.scale.value = (box.y / 2) * c.projectionMatrix.elements[5]
    }
    return mesh
  }

  // Soft contact shade under everything loose on the counter.
  private shades() {
    const g = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
    const m = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      vertexShader: `varying vec2 vUv;varying float vDark;
void main(){vUv=position.xz;vDark=instanceMatrix[1][1];
 vec4 p=instanceMatrix*vec4(position.x,0.,position.z,1.);gl_Position=projectionMatrix*viewMatrix*p;}`,
      fragmentShader: `varying vec2 vUv;varying float vDark;
void main(){float d=length(vUv);float a=1.-smoothstep(.38,1.,d);gl_FragColor=vec4(.02,.012,.006,a*a*vDark);}`,
    })
    const mesh = new T.InstancedMesh(g, m, BLOBS)
    mesh.frustumCulled = false
    mesh.count = 0
    return mesh
  }
  private shade(mesh: T.Mesh) {
    const { blobs } = this
    if (!blobs || blobs.count >= BLOBS) return
    let half = mesh.userData.half as T.Vector3 | undefined
    if (!half) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const b = mesh.geometry.boundingBox!
      half = mesh.userData.half = b.getSize(new T.Vector3()).multiplyScalar(0.5)
      mesh.userData.middle = b.getCenter(new T.Vector3())
    }
    mid.copy(mesh.userData.middle).applyQuaternion(mesh.quaternion).add(mesh.position)
    // Shadow of the ellipsoid that fills the box: project its matrix on the counter.
    const e = turn.makeRotationFromQuaternion(mesh.quaternion).elements,
      a = half.x * half.x,
      b = half.y * half.y,
      c = half.z * half.z
    const xx = e[0] * e[0] * a + e[4] * e[4] * b + e[8] * e[8] * c,
      yy = e[1] * e[1] * a + e[5] * e[5] * b + e[9] * e[9] * c,
      zz = e[2] * e[2] * a + e[6] * e[6] * b + e[10] * e[10] * c,
      xz = e[0] * e[2] * a + e[4] * e[6] * b + e[8] * e[10] * c
    const s = Math.sqrt(Math.max(1e-6, xx * zz - xz * xz)),
      t = Math.sqrt(xx + zz + 2 * s) / 1.5
    const above = Math.max(0, mid.y - Math.sqrt(yy) - COUNTER.y),
      dark = 0.85 * Math.exp(-above * 1.6)
    spot.set(
      (xx + s) / t,
      0,
      xz / t,
      mid.x,
      0,
      dark,
      0,
      COUNTER.y + 0.004,
      xz / t,
      0,
      (zz + s) / t,
      mid.z,
      0,
      0,
      0,
      1,
    )
    blobs.setMatrixAt(blobs.count++, spot)
  }

  configure(tier: Tier) {
    this.tier = tier
    const level = { low: 0, medium: 1, high: 2 }[tier]
    for (const m of this.materials) {
      if (m.defines.TIER === level) continue
      m.defines.TIER = level
      m.needsUpdate = true
    }
    for (const s of this.shelves) s.mesh.geometry = tier === 'low' ? this.coarse(s) : s.fine
  }
  reset() {
    this.flying.length = this.cuts.length = 0
    this.shatter.reset()
    for (const p of this.props) p.slice.reset()
  }
  impact(a: Attack) {
    this.shatter.impact(a)
  }

  // Things on the left shelves ride along with their piece of it, tip over and lie there or drop off.
  private topple(time: number) {
    for (const { mesh, home, part, edge, axis, due, off } of this.falls) {
      const s = Math.max(0, time - due),
        free = off ? Math.max(0, s - 0.4) : 0
      const swing = Math.min(1, (s / 0.45) ** 2),
        rebound =
          s > 0.45 && !off ? 0.12 * Math.exp(-7 * (s - 0.45)) * Math.abs(Math.sin(16 * (s - 0.45))) : 0
      this.shatter.carry(part, mesh.matrix)
      mesh.matrix
        .multiply(step.makeTranslation(home.x + edge.x, home.y, home.z + edge.z))
        .multiply(step.makeRotationAxis(axis, (Math.PI / 2) * (swing - rebound) + 5 * free))
        .multiply(step.makeTranslation(-edge.x, 0, -edge.z))
      const e = mesh.matrix.elements
      e[12] += 1.5 * free
      e[13] -= 31 * free * free
      mesh.visible = free < 1
      mesh.matrixWorldNeedsUpdate = true
    }
  }

  private flies(a: Attack) {
    for (const b of this.flying) if (b.attack === a) return true
    return false
  }
  // Cut whatever the blade went past since the last frame.
  private sweep(a: Attack, from: number, to: number, time: number) {
    for (const { z, x, reach, slice, due, plan, spin, push, lay, sure } of this.props) {
      if (z <= from || z > to) continue
      if (slice.pieces.length) continue
      const near = !a.net || (x + reach >= a.net.x0 && x - reach <= a.net.x1)
      this.cuts.push(() => {
        if (near && !(sure && plan))
          for (const line of a.lines) if (!slice.pieces.length) slice.cut(line, to)
        if (plan && time >= due && !a.hidden && !slice.pieces.length)
          slice.cut(plan, to, spin, push, lay)
        return slice.pieces.length > 0
      })
    }
  }
  // The room only mirrors the blade that is closest to the player. Hidden ones stay hidden.
  private shine({ front, reduced, tick, end }: Frame) {
    const blades = this.shared.blades.value as T.Vector4[],
      flash = this.shared.flash.value as T.Vector3
    let near: Attack | undefined,
      far = -1
    for (const { attack, z } of this.flying)
      if (end < 0 && !attack.hidden && z > far && z < front + 9) {
        near = attack
        far = z
      }
    if (!near) {
      flash.set(0, 0, 0)
      for (const b of blades) b.set(1, 0, 0, -1e4)
      return
    }
    for (let i = 0; i < blades.length; i++) {
      const b = blades[i],
        line = near.lines[i] as Line | undefined
      if (!line) b.set(1, 0, 0, -1e4)
      else if (line.flat) b.set(0, 1, line.offset, far)
      else {
        const l = Math.hypot(1, line.slope)
        b.set(1 / l, -line.slope / l, line.offset / l, far)
      }
    }
    const power = Math.min(1, (tick - near.launch) / 8) * (reduced ? 0.4 : 1)
    if (near.red) flash.set(1, 0.3, 0.22)
    else flash.set(0.82, 0.92, 1)
    flash.multiplyScalar(power)
  }
  update(f: Frame) {
    const { g, tick } = f,
      s = this.shared
    for (const a of g.attacks)
      if (tick >= a.launch && !this.flies(a)) this.flying.push({ attack: a, z: -1 })
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const b = this.flying[i],
        z = bladeZ(b.attack, tick)
      if (z > b.z) {
        this.sweep(b.attack, b.z, z, tick / HZ)
        b.z = z
      }
      if (z > f.front + 12 || g.mode === 'menu') this.flying.splice(i, 1)
    }
    // Most of them miss. Go on to the next until one hits.
    while (this.cuts.length && !this.cuts.shift()!()) continue
    this.shatter.update(f)
    this.topple(tick / HZ + Math.max(0, f.end))
    this.shine(f)
    if (this.blobs) {
      this.blobs.count = 0
      for (const p of this.props) {
        p.slice.update(f.dt)
        const { pieces } = p.slice
        if (pieces.length) for (const q of pieces) q.mesh.position.y > COUNTER.y && this.shade(q.mesh)
        else this.shade(p.mesh)
      }
      this.blobs.instanceMatrix.needsUpdate = true
    }
    s.time.value = f.time
    s.dusk.value = f.end < 0 ? 0 : Math.min(1, f.end / 0.8)
    s.hush.value = g.mode === 'won' && f.end >= ENDING.side ? 1 - smooth(...ENDING.swing, f.end) : 0
    s.open.value = smooth(50, 55, tick / HZ)
    s.late.value = smooth(41, 50, tick / HZ)
    s.lamp.value = f.reduced ? 1 : 1 + 0.012 * Math.sin(f.time * 31) * Math.sin(f.time * 7.3)
    let x0 = 1,
      x1 = -1,
      top = 0,
      low = Infinity,
      f0 = 1,
      f1 = -1
    for (const v of g.poly) low = Math.min(low, v.y)
    for (const v of g.poly) {
      if (v.y < low + 0.06) {
        f0 = Math.min(f0, v.x)
        f1 = Math.max(f1, v.x)
      }
      x0 = Math.min(x0, v.x)
      x1 = Math.max(x1, v.x)
      top = Math.max(top, v.y + HALF_H)
    }
    s.tofu.value.set(f.x + (x0 + x1) / 2, f.front - DEPTH / 2, (x1 - x0) / 2, DEPTH / 2)
    s.foot.value.set(f.x + (f0 + f1) / 2, Math.max(0.06, (f1 - f0) / 2))
    s.block.value.set(top, f.end < 0 ? 1 : Math.max(0, 1 - Math.max(0, f.end - 0.5) * 5), 0)
  }
}

const box = new T.Vector2(),
  mid = new T.Vector3(),
  turn = new T.Matrix4(),
  spot = new T.Matrix4()

// Undo the file's compression: positions become plain numbers relative to (x, y, z).
function plain(source: T.Mesh, x: number, y: number, z: number) {
  const g = source.geometry,
    p = g.attributes.position,
    e = source.matrixWorld.elements,
    at = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    at[i * 3] = p.getX(i) * e[0] + e[12] - x
    at[i * 3 + 1] = p.getY(i) * e[5] + e[13] - y
    at[i * 3 + 2] = p.getZ(i) * e[10] + e[14] - z
  }
  g.setAttribute('position', new T.BufferAttribute(at, 3))
  if (g.attributes.uv1) {
    g.setAttribute('st', g.attributes.uv1)
    g.deleteAttribute('uv1')
  }
  g.boundingBox = g.boundingSphere = null
  return g
}
