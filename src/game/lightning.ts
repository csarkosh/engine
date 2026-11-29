/**
 * Sheet lightning: the brightness of a flash over time, and what a level of it
 * does to the scene's lights and the sky. Babylon-free; the film driver reads
 * the level at the film's time and hands it to the renderer, which lights the
 * frame with `lightningLights` and draws the sky at `lightningSkyGain`.
 *
 * A flash is a double flicker: a first pulse that peaks early at a little over
 * half, a dip, a second and brighter pulse, then an eased fall to dark. The
 * light is a cloud's, out at sea, with no bolt: a flat cold fill from above
 * and a brighter sky. The sun is left as it is, and what glows of itself (a
 * lit window) takes none of it.
 */
import type { Rgb } from "./colour.js";
import type { SceneLights } from "./sceneLights.js";

/** How long one flash lasts, seconds. */
export const FLASH_SECONDS = 0.35;

/**
 * The flashes a film names: when each starts (seconds into the film) and how
 * bright they get. A strength of 1 is the flash as designed; above 1 is a
 * brighter one, which a film may push; under 0 is taken as 0.
 */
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
 * The lightning's level at `seconds`: the flashes' shapes added, held at 1,
 * times the strength (0 when it is under 0), so never above the strength.
 * 0 between flashes and with none.
 */
export function lightningLevelAt(flashes: FilmLightning | undefined, seconds: number): number {
  if (!flashes) return 0;
  let sum = 0;
  for (const at of flashes.at) sum += shapeAt(seconds - at);
  return Math.min(1, sum) * Math.max(0, flashes.strength);
}

/**
 * The flash's own light on the fill, at level 1: a cold white-blue, paler than
 * the moonlight (`MOONLIGHT` in `sky.ts`) and brighter than it (luma 0.85).
 */
export const FLASH_FILL_COLOUR: Readonly<Rgb> = Object.freeze({ r: 0.75, g: 0.86, b: 1 });

/**
 * The flash's fill intensity at level 1, added to the fill's own: the full
 * night's fill (`FILL_NIGHT`), so at its height a flash throws some three
 * times the moonlight's light on level ground and ten times a dusk's.
 */
export const FLASH_FILL_INTENSITY = 1.2;

/**
 * What the sky's exposure gains at level 1, over its own: the dome, its
 * capture (the image-based light the water and the town reflect) and the
 * far air drawn at 1 + 3 = 4 times, two stops, so the cloud deck flares
 * pale and falls back with the flash.
 */
export const FLASH_SKY_LIFT = 3;

/** The sky's exposure under lightning at `level`: 1 with none, rising by `FLASH_SKY_LIFT` a unit of level. */
export function lightningSkyGain(level: number): number {
  return level > 0 ? 1 + FLASH_SKY_LIFT * level : 1;
}

/** Copies every number of `from` into `to`. */
function copyLights(from: SceneLights, to: SceneLights): void {
  const { sun, fill } = from;
  to.sun.direction.x = sun.direction.x;
  to.sun.direction.y = sun.direction.y;
  to.sun.direction.z = sun.direction.z;
  setRgb(to.sun.colour, sun.colour.r, sun.colour.g, sun.colour.b);
  to.sun.intensity = sun.intensity;
  to.sun.shadowDarkness = sun.shadowDarkness;
  to.fill.direction.x = fill.direction.x;
  to.fill.direction.y = fill.direction.y;
  to.fill.direction.z = fill.direction.z;
  setRgb(to.fill.colour, fill.colour.r, fill.colour.g, fill.colour.b);
  setRgb(to.fill.groundColour, fill.groundColour.r, fill.groundColour.g, fill.groundColour.b);
  setRgb(to.fill.specular, fill.specular.r, fill.specular.g, fill.specular.b);
  to.fill.intensity = fill.intensity;
  to.environmentIntensity = from.environmentIntensity;
  setRgb(to.air, from.air.r, from.air.g, from.air.b);
}

function setRgb(c: Rgb, r: number, g: number, b: number): void {
  c.r = r;
  c.g = g;
  c.b = b;
}

/**
 * The scene's lights under lightning at `level`. With none (level 0 or less)
 * it is `lights` itself, untouched. Otherwise a copy, written into `out`
 * where one is given (so a renderer allocates none a frame) and returned: the
 * flash's light (`FLASH_FILL_COLOUR` at `FLASH_FILL_INTENSITY` times the
 * level) added to the fill's from above, its colour the two lights' mix by
 * their intensities, the ground's side and the highlight as they were; the
 * far air brighter by the sky's gain (`lightningSkyGain`); the sun and the
 * image-based light's share as they were (the sky's capture takes the gain
 * itself). `lights` is never written.
 */
export function lightningLights(lights: SceneLights, level: number, out?: SceneLights): SceneLights {
  if (!(level > 0)) return lights;
  const o = out ?? structuredClone(lights);
  if (out !== undefined) copyLights(lights, o);
  const own = lights.fill.intensity;
  const flash = FLASH_FILL_INTENSITY * level;
  const sum = own + flash;
  const c = lights.fill.colour;
  const f = FLASH_FILL_COLOUR;
  setRgb(o.fill.colour, (c.r * own + f.r * flash) / sum, (c.g * own + f.g * flash) / sum, (c.b * own + f.b * flash) / sum);
  o.fill.intensity = sum;
  const gain = lightningSkyGain(level);
  setRgb(o.air, lights.air.r * gain, lights.air.g * gain, lights.air.b * gain);
  return o;
}
