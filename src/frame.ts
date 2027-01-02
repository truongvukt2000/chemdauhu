import type { Object3D } from 'three'
import type { Attack } from './attacks'
import type { Line, Polygon } from './cut'
import type { Game } from './game'
import type { Tier } from './quality'

// Everything a part of the picture needs to draw one frame.
export type Frame = {
  g: Game
  // Seconds since the last frame, already scaled for hit-stop. 0 while paused.
  dt: number
  // Seconds since the page opened, also scaled. For idle motion.
  time: number
  // Play time in ticks with the fraction between two rule steps, for smooth motion.
  tick: number
  // Where the tofu stands, moved on by the same fraction. The rules use g.x, the picture this.
  x: number
  // Seconds until a resumed run moves again, otherwise 0.
  hold: number
  // z of the tofu's front face.
  front: number
  // Seconds since the run was won or lost, otherwise -1.
  end: number
  tier: Tier
  // The player asked for less flashing and shaking.
  reduced: boolean
}
// A part of the picture. `World` owns them all and calls them in this order.
export interface Part {
  // Resolves once models and textures are ready.
  loaded: Promise<unknown>
  configure(tier: Tier): void
  // A new run starts, or the title screen comes back.
  reset(): void
  update(f: Frame): void
}
export interface KitchenPart extends Part {
  // A blade reached the tofu. Blades cut the props on the counter as they pass, inside update().
  // In the last part of the run this also knocks the kitchen further apart.
  impact(a: Attack): void
}
export interface ChefPart extends Part {
  root: Object3D
  // World positions the ending needs: the middle of the brow and the centre of the hat's top.
  brow(): [number, number, number]
  crown(): [number, number, number]
}
export interface BladesPart extends Part {
  impact(a: Attack, hit: boolean): void
}
export interface TofuPart extends Part {
  root: Object3D
  chip(p: Polygon, x: number, side: number, line: Line): void
}
