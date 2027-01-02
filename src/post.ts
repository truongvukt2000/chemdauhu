import * as T from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import type { Tier } from './quality'

const vertex = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}'
const pass = (fragmentShader: string, uniforms: Record<string, T.IUniform>) =>
  new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })

// Scene in linear light → bloom → lens and film. Low draws straight to the screen instead.
export class Post {
  private tier?: Tier
  private width = 0
  private height = 0
  // What the scene is drawn into; undefined when it goes straight to the screen.
  target?: T.WebGLRenderTarget
  private print?: T.WebGLRenderTarget
  private chain: T.WebGLRenderTarget[] = []
  private down = pass(
    `uniform sampler2D map;uniform vec2 texel;uniform float knee;varying vec2 vUv;
 vec3 tap(vec2 o){return clamp(texture2D(map,vUv+o*texel).rgb,0.,14.);}
 void main(){
  vec3 c=tap(vec2(0.))*.25+(tap(vec2(-1.,-1.))+tap(vec2(1.,-1.))+tap(vec2(-1.,1.))+tap(vec2(1.,1.)))*.1875;
  if(knee>0.){float l=max(c.r,max(c.g,c.b));c*=smoothstep(knee*.55,knee*1.7,l);}
  gl_FragColor=vec4(c,1.);
 }`,
    { map: { value: null }, texel: { value: new T.Vector2() }, knee: { value: 0 } },
  )
  private up = pass(
    `uniform sampler2D map;uniform vec2 texel;uniform float gain;varying vec2 vUv;
 void main(){
  vec3 c=vec3(0.);
  c+=texture2D(map,vUv+texel*vec2(-1.,-1.)).rgb+texture2D(map,vUv+texel*vec2(1.,-1.)).rgb+texture2D(map,vUv+texel*vec2(-1.,1.)).rgb+texture2D(map,vUv+texel*vec2(1.,1.)).rgb;
  c+=2.*(texture2D(map,vUv+texel*vec2(-1.,0.)).rgb+texture2D(map,vUv+texel*vec2(1.,0.)).rgb+texture2D(map,vUv+texel*vec2(0.,-1.)).rgb+texture2D(map,vUv+texel*vec2(0.,1.)).rgb);
  c+=4.*texture2D(map,vUv).rgb;
  gl_FragColor=vec4(c/16.*gain,1.);
 }`,
    { map: { value: null }, texel: { value: new T.Vector2() }, gain: { value: 1 } },
  )
  private film = pass(
    `#include <common>
 uniform float toneMappingExposure;
 uniform sampler2D map,glow;uniform float fringe,time,grain,aspect,strength;varying vec2 vUv;
 vec3 RRTAndODTFit(vec3 v){vec3 a=v*(v+.0245786)-.000090537;vec3 b=v*(.983729*v+.4329510)+.238081;return a/b;}
 vec3 film(vec3 color){
  const mat3 i=mat3(vec3(.59719,.07600,.02840),vec3(.35458,.90834,.13383),vec3(.04823,.01566,.83777));
  const mat3 o=mat3(vec3(1.60475,-.10208,-.00327),vec3(-.53108,1.10813,-.07276),vec3(-.07367,-.00605,1.07602));
  return clamp(o*RRTAndODTFit(i*(color*toneMappingExposure/.6)),0.,1.);
 }
 float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
 void main(){
  vec2 c=vUv-.5;float r=dot(c,c);
  vec3 col;
  if(fringe>.001){vec2 d=c*(.006+.05*r)*fringe*2.4;
   col=vec3(texture2D(map,vUv-d).r,texture2D(map,vUv).g,texture2D(map,vUv+d).b);}
  else col=texture2D(map,vUv).rgb;
  col=clamp(col,0.,64.)+texture2D(glow,vUv).rgb*strength;
  // The lens darkens the light itself, so a bright lamp near the edge still burns white.
  vec2 v=c*vec2(min(1.15,aspect*.62),1.);
  col*=1.-.72*smoothstep(.1,.62,dot(v,v)*1.75);
  col=film(col);
  gl_FragColor=sRGBTransferOETF(vec4(col,1.));
  gl_FragColor.rgb+=(hash(gl_FragCoord.xy+floor(time*24.)*17.3)-.5)*grain;
 }`,
    {
      map: { value: null },
      glow: { value: null },
      fringe: { value: 0 },
      time: { value: 0 },
      grain: { value: 0.018 },
      aspect: { value: 2 },
      strength: { value: 0.1 },
      toneMappingExposure: { value: 1 },
    },
  )
  // Multisampling averages light before the film curve, so very bright edges still step. On screens
  // with large pixels this blends them along their direction.
  private soften = pass(
    `uniform sampler2D map;uniform vec2 texel;varying vec2 vUv;
 float luma(vec3 c){return dot(c,vec3(.299,.587,.114));}
 vec3 at(vec2 o){return texture2D(map,vUv+o*texel).rgb;}
 void main(){
  vec3 c=at(vec2(0.));
  float m=luma(c),a=luma(at(vec2(-1.,-1.))),b=luma(at(vec2(1.,-1.))),d=luma(at(vec2(-1.,1.))),e=luma(at(vec2(1.,1.)));
  float lo=min(m,min(min(a,b),min(d,e))),hi=max(m,max(max(a,b),max(d,e)));
  if(hi-lo<max(.05,hi*.12)){gl_FragColor=vec4(c,1.);return;}
  vec2 dir=vec2(-((a+b)-(d+e)),(a+d)-(b+e));
  dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+max((a+b+d+e)*.03125,.0078)),-8.,8.);
  vec3 near=.5*(at(dir*-.1667)+at(dir*.1667));
  vec3 far=near*.5+.25*(at(dir*-.5)+at(dir*.5));
  float f=luma(far);
  gl_FragColor=vec4(f<lo||f>hi?near:far,1.);
 }`,
    { map: { value: null }, texel: { value: new T.Vector2() } },
  )
  private quad = new FullScreenQuad()
  constructor(private renderer: T.WebGLRenderer) {
    renderer.toneMapping = T.ACESFilmicToneMapping
  }
  configure(tier: Tier, width: number, height: number, ratio: number) {
    if (tier === this.tier && width === this.width && height === this.height) return
    Object.assign(this, { tier, width, height })
    this.dispose()
    if (tier === 'low') return
    const type = T.HalfFloatType
    this.target = new T.WebGLRenderTarget(width, height, { type, samples: tier === 'high' ? 4 : 2 })
    if (ratio < 1.5) this.print = new T.WebGLRenderTarget(width, height, { depthBuffer: false })
    let w = width,
      h = height
    for (let i = 0; i < (tier === 'high' ? 6 : 5); i++) {
      w = Math.max(2, w >> 1)
      h = Math.max(2, h >> 1)
      this.chain.push(new T.WebGLRenderTarget(w, h, { type, depthBuffer: false }))
    }
  }
  dispose() {
    this.target?.dispose()
    this.print?.dispose()
    this.target = this.print = undefined
    this.chain.forEach((t) => t.dispose())
    this.chain = []
  }
  private blit(material: T.ShaderMaterial, to: T.WebGLRenderTarget | null) {
    this.quad.material = material
    this.renderer.setRenderTarget(to)
    this.quad.render(this.renderer)
  }
  render(scene: T.Scene, camera: T.Camera, fringe: number, time: number) {
    const { renderer: r, target, chain } = this
    if (!target) {
      r.setRenderTarget(null)
      r.render(scene, camera)
      return
    }
    r.setRenderTarget(target)
    r.render(scene, camera)
    const auto = r.autoClear
    let from = target
    chain.forEach((to, i) => {
      const u = this.down.uniforms
      u.map.value = from.texture
      u.texel.value.set(1 / from.width, 1 / from.height)
      u.knee.value = i ? 0 : 1.05
      this.blit(this.down, to)
      from = to
    })
    r.autoClear = false
    this.up.blending = T.AdditiveBlending
    for (let i = chain.length - 1; i > 0; i--) {
      const u = this.up.uniforms
      u.map.value = chain[i].texture
      u.texel.value.set(1 / chain[i].width, 1 / chain[i].height)
      u.gain.value = 0.82
      this.blit(this.up, chain[i - 1])
    }
    r.autoClear = auto
    const u = this.film.uniforms
    u.map.value = target.texture
    u.glow.value = chain[0].texture
    u.fringe.value = fringe
    u.time.value = time
    u.aspect.value = this.width / this.height
    u.toneMappingExposure.value = r.toneMappingExposure
    this.blit(this.film, this.print ?? null)
    if (!this.print) return
    this.soften.uniforms.map.value = this.print.texture
    this.soften.uniforms.texel.value.set(1 / this.width, 1 / this.height)
    this.blit(this.soften, null)
  }
}
