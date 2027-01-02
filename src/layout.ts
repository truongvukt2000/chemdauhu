import { DEPTH } from './cut'
import { HZ, type Attack } from './attacks'
import type { Game } from './game'

// Shared measurements, in units of 10 cm. The board's top is y = 0 and its far edge, next to the
// chef, is z = 0. The kitchen stands still; the tofu and the camera travel towards -z.
export const BOARD = { half: 2, near: 46, thick: 0.5 },
  COUNTER = { half: 4.1, y: -0.3, near: 48 },
  FLOOR = -10.5,
  CHEF_Z = -2.4,
  // Where a blade comes off the knife.
  LAUNCH_Z = -0.6

// The tofu's front face, the one the player sees.
export const frontZ = (g: Game) => 1.5 + g.left / 10
export const frontAt = (tick: number) => 1.5 + Math.max(0, 30 - (tick * 30) / (60 * HZ))

// Where a flying blade is at a given (fractional) tick. It meets the middle of the tofu exactly at
// `impact`, then carries on past the camera at the same speed.
export function bladeZ(a: Attack, tick: number) {
  const end = frontAt(a.impact) - DEPTH / 2
  return LAUNCH_Z + ((end - LAUNCH_Z) * (tick - a.launch)) / (a.impact - a.launch)
}
