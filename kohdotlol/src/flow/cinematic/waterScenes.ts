import type { RestStateId } from '../config/timeline'
import type { WaterScene } from './LivingWater'

/**
 * The water in each held frame: places in the picture, not timestamps, read off the posters.
 * Ripples only appear below the water line.
 */
const DOWN = [0, 1] as const
const POOL_ROOM: WaterScene = {
  waterLine: 0.6,
  // On a phone the booking panel covers the pool, so what moves above it is the pool's light on the stone.
  // No made-up falls: water drawn into the dark parts of a held frame catches the stair shadows and looks pasted on.
  caustics: 1,
}
export const WATER: Partial<Record<RestStateId, WaterScene>> = {
  SERVICE_IDLE: { waterLine: 0.42 },
  DATE_IDLE: { ...POOL_ROOM, waterLine: 0.62 },
  TIME_IDLE: {
    waterLine: 0.46,
    runs: [
      { box: [0.76, 0.05, 0.92, 0.49], from: [-0.75, 0.66], to: [-0.1, 1] }, // the tall jet
      { box: [0.57, 0.29, 0.68, 0.48], from: [-0.85, 0.5], to: [-0.2, 1] }, // the small one
      { box: [0.35, 0.53, 0.66, 1.01], from: DOWN, to: DOWN }, // the curtain
      { box: [0.02, 0.76, 0.22, 1.01], from: [0.85, 0.5], to: [0.2, 1] },
      { box: [0.88, 0.74, 1.01, 1.01], from: [-0.75, 0.66], to: [-0.1, 1] },
    ],
    caustics: 0.5,
  },
  DETAILS_IDLE: POOL_ROOM,
  CONFIRMING: POOL_ROOM,
  COMPLETE_IDLE: {
    waterLine: 0.64,
    runs: [{ box: [0.2, 0.1, 0.98, 0.66], from: DOWN, to: DOWN }],
    caustics: 0.3,
  },
}
export const PLAIN_WATER: WaterScene = { waterLine: 0.6 }
