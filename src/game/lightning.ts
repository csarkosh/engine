/**
 * Sheet lightning: the brightness of a flash over time, and what a level of it
 * does to the scene's lights and the frame's grade. Babylon-free; the film
 * driver reads the level at the film's time and hands it to the renderer,
 * which lights the frame with `lightningLights` and grades it with
 * `lightningPalette`.
 *
 * A flash is a double flicker: a first pulse that peaks early at a little over
 * half, a dip, a second and brighter pulse, then an eased fall to dark. The
 * light is a cloud's, out at sea, with no bolt: a flat cold fill from above
 * and a sky flared pale. The sun is left as it is, and a saturated red (a lit
 * window, the page's title) stays red.
 */
import type { Rgb } from "./colour.js";
import type { PaintPalette, Tint } from "./gradeParams.js";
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
 * The flash's fill intensity at level 1, added to the fill's own: half the
 * night's fill (`FILL_NIGHT`), so at its height a flash throws some one and a
 * half times the moonlight's light on level ground, from above. It shapes the
 * town (a face turned up takes more than a wall); the flare itself is the
 * grade's (`lightningPalette`), and more fill than this pales a lit window's
 * red to pink.
 */
export const FLASH_FILL_INTENSITY = 0.6;

/**
 * What the midtones' tint gains at level 1: the band the sky and the lit
 * faces sit in, pulled toward a cold white-blue (luma from the title film's
 * 0.34 to about 0.9), so the cloud deck flares pale for the instant.
 */
export const FLASH_MIDTONE_LIFT: Readonly<Rgb> = Object.freeze({ r: 0.6, g: 0.55, b: 0.7 });

/** What the shadows' tint gains at level 1: the dark town and water lifted toward a cold blue, less than the sky. */
export const FLASH_SHADOW_LIFT: Readonly<Rgb> = Object.freeze({ r: 0.15, g: 0.2, b: 0.26 });

/** What the palette's `warmSaturation` gains at level 1: a lit window paled by the flash is taken back to its red. */
export const FLASH_WARM_SATURATION = 3;

/**
 * The painted palette under lightning at `level`. With none (level 0 or less)
 * it is `palette` itself. Otherwise a new palette: the midtones' tint lifted
 * by `FLASH_MIDTONE_LIFT` and the shadows' by `FLASH_SHADOW_LIFT`, each times
 * the level, unclamped, so a strength above 1 flashes brighter; `warmSaturation`
 * raised by `FLASH_WARM_SATURATION` times the level; every band's density, the
 * highlights, the curve and `keepWarm` as they were, so a saturated red is
 * still kept out of the pull. The grade's bands pull a colour toward its
 * tint times its own luminance, so whatever the scene draws, a palette that
 * pulls hard holds the frame to its tints: the flash has to be in them.
 * `palette` is never written.
 */
export function lightningPalette(palette: PaintPalette, level: number): PaintPalette {
  if (!(level > 0)) return palette;
  return {
    ...palette,
    shadows: liftedTint(palette.shadows, FLASH_SHADOW_LIFT, level),
    midtones: liftedTint(palette.midtones, FLASH_MIDTONE_LIFT, level),
    warmSaturation: (palette.warmSaturation ?? 0) + FLASH_WARM_SATURATION * level,
  };
}

function liftedTint(t: Tint, lift: Readonly<Rgb>, level: number): Tint {
  return { ...t, r: t.r + lift.r * level, g: t.g + lift.g * level, b: t.b + lift.b * level };
}

/**
 * Copies every number of `from` into `to`, which has the same shape, at every
 * depth: walked by its keys, so a field added to the lights is copied with no
 * change here.
 */
function copyNumbers(from: object, to: object): void {
  const src = from as Record<string, unknown>;
  const dst = to as Record<string, unknown>;
  for (const key in src) {
    const v = src[key];
    if (typeof v === "object" && v !== null) copyNumbers(v, dst[key] as object);
    else dst[key] = v;
  }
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
 * their intensities, the ground's side and the highlight as they were. The
 * sun, the far air and the image-based light's share are as they were: the
 * sky's flare is the grade's (`lightningPalette`). `lights` is never written.
 */
export function lightningLights(lights: SceneLights, level: number, out?: SceneLights): SceneLights {
  if (!(level > 0)) return lights;
  const o = out ?? structuredClone(lights);
  if (out !== undefined) copyNumbers(lights, o);
  const own = lights.fill.intensity;
  const flash = FLASH_FILL_INTENSITY * level;
  const sum = own + flash;
  const c = lights.fill.colour;
  const f = FLASH_FILL_COLOUR;
  setRgb(o.fill.colour, (c.r * own + f.r * flash) / sum, (c.g * own + f.g * flash) / sum, (c.b * own + f.b * flash) / sum);
  o.fill.intensity = sum;
  return o;
}
