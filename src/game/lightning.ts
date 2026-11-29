/**
 * Sheet lightning: the brightness of a flash over time. Babylon-free; the
 * renderer and the film driver read the level and decide what it lights.
 *
 * A flash is a double flicker: a first pulse that peaks early at a little over
 * half, a dip, a second and brighter pulse, then an eased fall to dark.
 */

/** How long one flash lasts, seconds. */
export const FLASH_SECONDS = 0.35;

/** The flashes a film names: when each starts (seconds into the film) and how bright they get, 0 to 1. */
export type FilmLightning = { readonly at: readonly number[]; readonly strength: number };

/** The shape of one flash: seconds since its start and the level (0 to 1) it passes through, eased between. */
const SHAPE: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.03, 0.6],
  [0.08, 0.1],
  [0.12, 1],
  [FLASH_SECONDS, 0],
];

/** One flash's level, 0 to 1, `t` seconds after it starts; 0 outside [0, FLASH_SECONDS]. */
function shapeAt(t: number): number {
  if (t <= 0 || t >= FLASH_SECONDS) return 0;
  for (let i = 1; i < SHAPE.length; i++) {
    const [t1, v1] = SHAPE[i]!;
    if (t <= t1) {
      const [t0, v0] = SHAPE[i - 1]!;
      const u = (t - t0) / (t1 - t0);
      return v0 + (v1 - v0) * u * u * (3 - 2 * u);
    }
  }
  return 0;
}

/**
 * The lightning's level at `seconds`: the flashes' shapes added, times the
 * strength, and never above the strength. 0 between flashes and with none.
 */
export function lightningLevelAt(flashes: FilmLightning | undefined, seconds: number): number {
  if (!flashes) return 0;
  let sum = 0;
  for (const at of flashes.at) sum += shapeAt(seconds - at);
  return Math.min(1, sum) * flashes.strength;
}
