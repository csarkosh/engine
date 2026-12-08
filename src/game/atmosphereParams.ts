import { clamp01, mixRgb, type Rgb } from "./colour.js";
import type { Vec3 } from "./sky.js";
import type { SkyState } from "./skyState.js";
import { airColourUnder, dreadWorldUnder, fogDensityUnder, type WeatherParams } from "./weather.js";
import { cloudUniforms, emptyCloudUniforms, type CloudState, type CloudUniforms } from "./cloudParams.js";

/**
 * The pure arithmetic of the atmosphere plugin: height fog, the distance
 * gradient and the glow toward the sun. Babylon-free and on the architecture
 * test's BABYLON_FREE_FILES list; `lite/atmospherePlugin.ts` binds it.
 * Its colours are the sky state's (`skyState.ts`): the gradient ends on the
 * dome's horizon away from the sun, and the glow is its horizon toward it, so
 * the haze and the sky behind it cannot disagree.
 */

export type AtmosphereRecord = {
  baseDensity: number;
  heightDensity: number;
  heightFalloff: number;
  referenceLevel: number;
  gradientScale: number;
  sunDir: Vec3;
  sunColour: Rgb;
  sunWeight: number;
  sunPower: number;
  /** The gradient's far end, the sky state's mist air: the shader draws the gradient on it (fogGradientUnder). */
  farColour: Rgb;
};

export const GRADIENT_STEPS = 256;

// ---- Browser-tunable magnitudes. ----

/** Quílez `a` at clear: a faint valley haze even on a sunny day. */
export const HEIGHT_DENSITY_BASE = 0.004;
/** Height-density gain at full mist: density × (1 + gain·mist). */
export const HEIGHT_MIST_GAIN = 2;
/** Quílez `b`, per metre: the fog halves every ~14 m of height. */
export const HEIGHT_FALLOFF = 0.05;
/** World y the height fog is densest at, at clear. Below the trailhead pad. */
export const REFERENCE_LEVEL_BASE = -20;
/** Metres the reference level rises at full mist. */
export const LEVEL_MIST_RISE = 8;
/** Additional rise on the top dread plateau. */
export const LEVEL_DREAD_RISE = 6;
/** Near-end dimming of the gradient: air close by is denser and darker. */
export const GRADIENT_NEAR_DIM = 0.85;
/** Bias of the gradient toward the near colour: t^(1/GRADIENT_BIAS). */
export const GRADIENT_BIAS = 1.6;
/** Aerial perspective (2026-10-15): the air's transmittance raised to a
 * power a channel (r, g, b), the blue scattering in over the first kilometre
 * and the red left to the horizon, so a far hillside lifts toward the sky's
 * colour and loses its contrast by depth. The mean is near one, so the far
 * field reaches the fog's floor where it did. Mirrors ATM_AIR_POWER. */
export const AIR_POWER: readonly [number, number, number] = [0.72, 0.92, 1.3];

/** The fogged colour's mix weight a channel for a scalar transmittance `t`: t to each power. */
export function airTransmittance(t: number): [number, number, number] {
  const c = Math.min(1, Math.max(0, t));
  return [Math.pow(c, AIR_POWER[0]), Math.pow(c, AIR_POWER[1]), Math.pow(c, AIR_POWER[2])];
}

/** The ground haze (2026-10-16): a thin layer of air at the walker's level in
 * every weather, its base `seat` metres below the eye, its density at the
 * base and its falloff a metre of height (halving every six metres), and
 * the share of the way from the gradient's air to the sun's colour the haze
 * is seen in, so the far ground sits in a faint, warm veil at noon and the
 * crowns in less of it. Mirrors `atmHazeDensity` (the renderer's `HAZE.density` times the look's `haze`), ATM_HAZE_FALLOFF,
 * ATM_HAZE_SEAT and ATM_HAZE_WARMTH in `lite/atmospherePlugin.ts`. */
export const HAZE = { density: 0.002, falloff: 0.12, seat: 1.5, warmth: 0.5 } as const;

/** The haze's optical depth along a ray of slope `rdY` to `t` metres from an
 * eye `HAZE.seat` above its base: the height fog's integral at the haze's
 * own constants, as the shader takes it. */
export function groundHazeAmount(rdY: number, t: number, density: number = HAZE.density): number {
  return heightFogAmount(HAZE.seat, rdY, t, density, HAZE.falloff, 0);
}

/**
 * Quílez's closed-form height fog: density a·exp(−b·y) integrated along a
 * ray of length t from height camY (relative to `level`) with vertical slope
 * rdY. Mirrors `atmHeightFog` in `lite/atmospherePlugin.ts` exactly, including
 * the clamp that keeps a level ray from dividing by zero.
 */
export function heightFogAmount(camY: number, rdY: number, t: number, a: number, b: number, level: number): number {
  const y0 = camY - level;
  const slope = Math.abs(rdY) < 1e-3 ? (rdY < 0 ? -1e-3 : 1e-3) : rdY;
  return ((a / b) * Math.exp(-y0 * b) * (1 - Math.exp(-t * slope * b))) / slope;
}

/**
 * Near → far, GRADIENT_STEPS entries, linear. The far end is exactly the sky
 * state's mist air: the fog colour, the clear colour and, at clear, the
 * dome's horizon away from the sun, one colour. `w` is the weather the state
 * was made under; its mist, cloud, rain and dread are in that colour already.
 * The shader draws the same curve on `farColour` itself (ATM_NEAR_DIM and
 * ATM_GRADIENT_BIAS in `lite/atmospherePlugin.ts` mirror GRADIENT_NEAR_DIM and
 * GRADIENT_BIAS); this list is for the mist banks' and motes' colours.
 */
export function fogGradientUnder(w: WeatherParams, sky: SkyState): Rgb[] {
  const out: Rgb[] = [];
  for (let i = 0; i < GRADIENT_STEPS; i++) out.push(fogGradientAt(sky, i));
  return out;
}

/** The gradient's middle step, the mist banks' colour; its near end, step 0, is the motes'. */
export const GRADIENT_MID_STEP = GRADIENT_STEPS >> 1;

/** One entry of `fogGradientUnder`'s list for `sky`: step 0 its near end, the last its far end. */
export function fogGradientAt(sky: SkyState, step: number): Rgb {
  const far = { r: sky.mistAir.r, g: sky.mistAir.g, b: sky.mistAir.b };
  if (step === GRADIENT_STEPS - 1) return far;
  const near = { r: far.r * GRADIENT_NEAR_DIM, g: far.g * GRADIENT_NEAR_DIM, b: far.b * GRADIENT_NEAR_DIM };
  return mixRgb(near, far, Math.pow(step / (GRADIENT_STEPS - 1), 1 / GRADIENT_BIAS));
}

/**
 * The plugin's record. The glow is the horizon toward the sun under the
 * weather's air, centred on the sun's azimuth at the horizon and as wide as
 * the horizon's fall-off away from it (`fitGlow`, `skyState.ts`): it outlasts
 * the sun while the twilight glows, and a full cloud deck, even all round the
 * horizon, has none.
 */
export function atmosphereUnder(w: WeatherParams, sky: SkyState, viewDistance: number): AtmosphereRecord {
  const m = clamp01(w.mist);
  const d = dreadWorldUnder(w);
  return {
    baseDensity: fogDensityUnder(w, viewDistance),
    heightDensity: HEIGHT_DENSITY_BASE * (1 + HEIGHT_MIST_GAIN * m),
    heightFalloff: HEIGHT_FALLOFF,
    referenceLevel: REFERENCE_LEVEL_BASE + LEVEL_MIST_RISE * m + LEVEL_DREAD_RISE * d,
    gradientScale: 1 / viewDistance,
    sunDir: sky.glowDir,
    sunColour: airColourUnder(w, sky.horizonToward),
    sunWeight: sky.glowWeight,
    sunPower: sky.glowPower,
    farColour: { r: sky.mistAir.r, g: sky.mistAir.g, b: sky.mistAir.b },
  };
}

/**
 * The atmosphere's uniforms by name: the air's, in the order the plugin
 * declares them, then the ground cloud's (`cloudParams.ts`).
 */
export type AtmosphereUniforms = {
  /** 1 once there is a record to draw the air by; 0 before, when a material draws no air. */
  atmOn: [number];
  /** The distance fog's density (exponential squared), a uniform of the
   * air's plugin (`lite/atmospherePlugin.ts`). */
  atmBaseDensity: [number];
  atmHeightDensity: [number];
  atmHeightFalloff: [number];
  atmReferenceLevel: [number];
  /** One over the view distance: the gradient's far end. */
  atmGradientScale: [number];
  atmSunPower: [number];
  atmSunWeight: [number];
  /** Unit and level: toward the glow. */
  atmSunDir: [number, number, number];
  atmSunColour: [number, number, number];
  /** The gradient's far end, the fog's colour. */
  atmFarColour: [number, number, number];
} & CloudUniforms & {
  /** The ground haze's density: `HAZE.density` times the look's `haze`, filled by the renderer; last, so no earlier field moves. */
  atmHazeDensity: [number];
};

/** A record of the right shape, every component zero, for `atmosphereUniforms` to fill. */
export function emptyAtmosphereUniforms(): AtmosphereUniforms {
  return {
    atmOn: [0], atmBaseDensity: [0], atmHeightDensity: [0], atmHeightFalloff: [0], atmReferenceLevel: [0], atmGradientScale: [0],
    atmSunPower: [0], atmSunWeight: [0], atmSunDir: [0, 0, 0], atmSunColour: [0, 0, 0], atmFarColour: [0, 0, 0],
    ...emptyCloudUniforms(),
    atmHazeDensity: [0],
  };
}

/**
 * The uniforms the air is drawn with under `record` (`atmosphereUnder`: an
 * hour's sky state and a weather), over the ground cloud `cloud` marched in
 * `cloudSteps`. With no record yet the air is off: `atmOn` and the air's own
 * are zero, and the cloud takes no steps. Fills and returns `out` (a record
 * of its own when none is given).
 */
export function atmosphereUniforms(
  record: AtmosphereRecord | null, cloud: CloudState, cloudSteps: number, out: AtmosphereUniforms = emptyAtmosphereUniforms(),
): AtmosphereUniforms {
  cloudUniforms(cloud, record === null ? 0 : cloudSteps, out);
  out.atmOn[0] = record === null ? 0 : 1;
  out.atmBaseDensity[0] = record?.baseDensity ?? 0;
  out.atmHeightDensity[0] = record?.heightDensity ?? 0;
  out.atmHeightFalloff[0] = record?.heightFalloff ?? 0;
  out.atmReferenceLevel[0] = record?.referenceLevel ?? 0;
  out.atmGradientScale[0] = record?.gradientScale ?? 0;
  out.atmSunPower[0] = record?.sunPower ?? 0;
  out.atmSunWeight[0] = record?.sunWeight ?? 0;
  out.atmSunDir[0] = record?.sunDir.x ?? 0;
  out.atmSunDir[1] = record?.sunDir.y ?? 0;
  out.atmSunDir[2] = record?.sunDir.z ?? 0;
  out.atmSunColour[0] = record?.sunColour.r ?? 0;
  out.atmSunColour[1] = record?.sunColour.g ?? 0;
  out.atmSunColour[2] = record?.sunColour.b ?? 0;
  out.atmFarColour[0] = record?.farColour.r ?? 0;
  out.atmFarColour[1] = record?.farColour.g ?? 0;
  out.atmFarColour[2] = record?.farColour.b ?? 0;
  return out;
}
