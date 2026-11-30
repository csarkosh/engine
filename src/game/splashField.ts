/**
 * The splashes with no engine: their seeds, how many a frame draws, and the
 * uniforms the rings are drawn with, by name. `rainParams.ts` has the
 * constants; what draws them (`lite/rainSplash.ts`) takes every value from
 * here.
 *
 * Renderer-only by design, as `rainParams.ts` is: nothing here may migrate
 * into sim/ or a tunables registry.
 */
import type { AtmosphereRecord } from "./atmosphereParams.js";
import { clamp01 } from "./colour.js";
import type { QualityTier } from "./quality.js";
import type { RainLamp } from "./rainField.js";
import { rainMapOnSea, type RainMapTexel } from "./rainCover.js";
import { RAIN_LAMP_GAIN, RAIN_MAP, SPLASH_PLANE, SPLASH_TIERS, rainSeeds, splashCountUnder, splashFold, type Vec3 } from "./rainParams.js";
import { SEA_RING_FLOATS, SEA_SIDE } from "./seaLattice.js";
import { WATER_RING_CELLS, WATER_RING_COUNT, waterRingSpacing } from "./water.js";
import type { WeatherParams } from "./weather.js";

/** The seed buffer's hash seed: the splashes' layout is the same on every load. */
export const SPLASH_SEED = 0x53706c73;

/** The sun's backlight fades in over this much of the sun's height (the
 * sine of its elevation): none once it is down. */
export const SUN_UP = 0.1;

/**
 * What the rings' stage reads, by the names the splash plugin declares
 * (`lite/rainSplash.ts`): the folded running time, the eye, the rain value, the
 * direction the sun's light travels scaled by how far up the sun is (0 once
 * it is down), the headlamp (its place, its direction, its intensity as
 * alpha with the cosine of its half-angle), and the cover map's centre and
 * extent.
 */
export type SplashUniforms = {
  splashTime: [number];
  splashCam: [number, number, number];
  splashRain: [number];
  splashSun: [number, number, number];
  splashLampPos: [number, number, number];
  splashLampDir: [number, number, number];
  splashLamp: [number, number];
  splashMapCentre: [number, number];
  splashMapExtent: [number];
};

/** A record of the right shape, as a plugin starts, for `splashUniforms` to fill. */
export function emptySplashUniforms(): SplashUniforms {
  return {
    splashTime: [0], splashCam: [0, 0, 0], splashRain: [0], splashSun: [0, 0, 0], splashLampPos: [0, 0, 0], splashLampDir: [0, 0, 1], splashLamp: [0, 1],
    splashMapCentre: [0, 0], splashMapExtent: [RAIN_MAP.extent],
  };
}

/** The rings drawn under `w` on `tier`: the rain value's share of the tier's (times a look's `gain`, `splashLookGain`), none without a map to land on. */
export function splashesDrawn(w: WeatherParams, tier: QualityTier, hasMap: boolean, gain = 1): number {
  return hasMap ? splashCountUnder(w.rain, tier, gain) : 0;
}

/**
 * The rings' uniforms for a frame: `sunDir` is the direction the sun's light
 * travels (the directional light's), `seconds` the running time, `map` the
 * cover map's centre, or null for none, which leaves the last one standing.
 * Fills and returns `out`.
 */
export function splashUniforms(
  cam: { x: number; y: number; z: number }, w: WeatherParams, lamp: RainLamp, sunDir: { x: number; y: number; z: number }, seconds: number,
  map: { readonly x: number; readonly z: number } | null, out: SplashUniforms = emptySplashUniforms(),
): SplashUniforms {
  out.splashTime[0] = splashFold(seconds);
  out.splashCam[0] = cam.x;
  out.splashCam[1] = cam.y;
  out.splashCam[2] = cam.z;
  out.splashRain[0] = clamp01(w.rain);
  // The light travels down while the sun is up: its height is -y.
  const up = clamp01(-sunDir.y / SUN_UP);
  out.splashSun[0] = sunDir.x * up;
  out.splashSun[1] = sunDir.y * up;
  out.splashSun[2] = sunDir.z * up;
  out.splashLampPos[0] = lamp.x;
  out.splashLampPos[1] = lamp.y;
  out.splashLampPos[2] = lamp.z;
  out.splashLampDir[0] = lamp.dx;
  out.splashLampDir[1] = lamp.dy;
  out.splashLampDir[2] = lamp.dz;
  out.splashLamp[0] = lamp.intensity * RAIN_LAMP_GAIN;
  out.splashLamp[1] = Math.cos(lamp.angle / 2);
  if (map !== null) {
    out.splashMapCentre[0] = map.x;
    out.splashMapCentre[1] = map.z;
  }
  return out;
}

/** Floats an instance of the splashes' mesh is: a matrix's sixteen, which carry the ring's seed and no matrix. */
export const SPLASH_INSTANCE_FLOATS = 16;

/**
 * The tier's rings (times a look's `gain`, `splashLookGain`) as the instances of one mesh, for a renderer whose
 * instances carry a matrix alone: an instance's first four floats are the
 * ring's seed as `rainSeeds` makes it (three hashes and a size factor), the
 * rest nothing.
 */
export function splashInstances(tier: QualityTier, gain = 1): { data: Float32Array; count: number } {
  const count = gain === 1 ? SPLASH_TIERS[tier] : Math.round(SPLASH_TIERS[tier] * gain);
  const data = new Float32Array(count * SPLASH_INSTANCE_FLOATS);
  const seeds = rainSeeds(count, SPLASH_SEED);
  for (let i = 0; i < count; i++) data.set(seeds.subarray(i * 4, i * 4 + 4), i * SPLASH_INSTANCE_FLOATS);
  return { data, count };
}

/**
 * What a stage of a renderer's own reads beside the rings' record: the
 * material the game draws them with (its colour, the streaks'; the scene's
 * distance fog and the display curve of the material colour path).
 */
export type SplashStageUniforms = SplashUniforms & {
  splashEmissive: [number, number, number];
  splashFogColour: [number, number, number];
  splashFogDensity: [number];
  splashExposure: [number];
  splashContrast: [number];
};

/** A record of the right shape for `splashStageUniforms` to fill. */
export function emptySplashStageUniforms(): SplashStageUniforms {
  return { ...emptySplashUniforms(), splashEmissive: [0, 0, 0], splashFogColour: [0, 0, 0], splashFogDensity: [0], splashExposure: [0], splashContrast: [0] };
}

/**
 * The material's part of a stage's uniforms: coloured `milk` (`rainMilk`),
 * fogged by `air` (the scene's fog: its colour the gradient's far end, its
 * density the air's). The rings' own part of `out` is `splashUniforms`'.
 * Fills and returns `out`.
 */
export function splashStageUniforms(
  milk: readonly [number, number, number], air: AtmosphereRecord, exposure: number, contrast: number, out: SplashStageUniforms,
): SplashStageUniforms {
  out.splashEmissive[0] = milk[0];
  out.splashEmissive[1] = milk[1];
  out.splashEmissive[2] = milk[2];
  out.splashFogColour[0] = air.farColour.r;
  out.splashFogColour[1] = air.farColour.g;
  out.splashFogColour[2] = air.farColour.b;
  out.splashFogDensity[0] = air.baseDensity;
  out.splashExposure[0] = exposure;
  out.splashContrast[0] = contrast;
  return out;
}

/**
 * The sea's surface as a splash rides it: its level, and where the water at
 * a place is moved to by the waves (up, and across), as the sea's vertex
 * stage moves a vertex of its lattice there (`oceanDisplace` and
 * `swashLift`; on the CPU, `swellAt`'s for the swell).
 */
export type SplashSea = {
  readonly level: number;
  displaced(x: number, z: number): { readonly height: number; readonly dx: number; readonly dz: number };
};

/**
 * Where a splash that lands at (`x`, `z`) on the cover map's `texel` is
 * drawn: on the sea's texel (`RAIN_MAP_SEA_MARK`), which holds the sea at
 * rest, the sea's live surface, the place the water at (`x`, `z`) has moved
 * to, so the ring stays on the wave under it; on any other, the texel's
 * height at its own place. The splash stage's `splashSeaAt`, mirrored. Fills
 * and returns `out`.
 */
export function splashPlace(texel: Pick<RainMapTexel, "height" | "mark">, x: number, z: number, sea: SplashSea | null, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  if (sea === null || !rainMapOnSea(texel.mark)) {
    out.x = x;
    out.y = texel.height;
    out.z = z;
    return out;
  }
  const moved = sea.displaced(x, z);
  out.x = x + moved.dx;
  out.y = sea.level + moved.height;
  out.z = z + moved.dz;
  return out;
}

/** Whether two rises a texel apart are one plane (`SPLASH_PLANE`), within `tol` metres. The splash stage's `splashFlat`, mirrored. */
function onePlane(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= Math.max(tol, SPLASH_PLANE.rel * Math.max(Math.abs(a), Math.abs(b)));
}

/** One and a half of the half float's step at height `h` (at 1 m and under, at 1 m): the least of the plane's tolerances there. */
export function splashHeightStep(h: number): number {
  return 1.5 * 2 ** (Math.floor(Math.log2(Math.max(Math.abs(h), 1))) - 10);
}

/**
 * The height a splash at the cover map's continuous texel place (`cu`, `cv`: the place times the texels, so a texel's centre is
 * at its index and a half) lands at, on a map of `texel` metres a texel: along each axis, where the two texels behind and the two
 * ahead each make a plane, of different slopes that meet between the texel's centre and the next, the lower of the two planes
 * over a ridge and the higher in a valley; else its texel's height raised by the rise to the next texel on its side times how far
 * it is toward it, where the texel past that rises by as much and that near rise is no steeper than `SPLASH_PLANE.slope` (with the
 * half float's step allowed); else by the rise
 * from the texel on the other side, where that side's two do; else not at all. `height(i, j)` is a texel's height, its index held
 * to the map. The splash stage's `splashPlane`, mirrored (`lite/rainSplash.ts`, `planeWgsl`).
 */
export function splashPlaneHeight(height: (i: number, j: number) => number, texels: number, cu: number, cv: number, texel: number): number {
  return splashPlaneAt(height, texels, cu, cv, texel).height;
}

/**
 * `splashPlaneHeight`, and whether the ring is drawn there: not over the half of its texel toward a fall of more than
 * `SPLASH_PLANE.drop` that is no plane (an edge, where the texel's surface ends somewhere in it). The splash stage's `splashPlane`, mirrored.
 */
export function splashPlaneAt(height: (i: number, j: number) => number, texels: number, cu: number, cv: number, texel: number): { height: number; drawn: boolean } {
  const last = texels - 1;
  const at = (i: number, j: number): number => height(Math.min(Math.max(i, 0), last), Math.min(Math.max(j, 0), last));
  const i = Math.trunc(Math.min(Math.max(cu, 0), last));
  const j = Math.trunc(Math.min(Math.max(cv, 0), last));
  const h0 = at(i, j);
  const step = splashHeightStep(h0);
  const tol = Math.max(SPLASH_PLANE.abs, step);
  const drop = Math.max(SPLASH_PLANE.drop, step);
  const lim = SPLASH_PLANE.slope * texel + step / 1.5;
  const rise = (si: number, sj: number, f: number): { by: number; drawn: boolean } => {
    const n1 = at(i + si, j + sj);
    const n2 = at(i + 2 * si, j + 2 * sj);
    const b0 = at(i - si, j - sj);
    const a1 = n1 - h0;
    const a2 = n2 - n1;
    const b1 = h0 - b0;
    const back = onePlane(b1, b0 - at(i - 2 * si, j - 2 * sj), tol) && Math.abs(b1) <= lim;
    const ahead = onePlane(a2, at(i + 3 * si, j + 3 * sj) - n2, tol) && Math.abs(a2) <= lim;
    if (back && ahead && !onePlane(b1, a2, tol)) {
      const x = (a1 - a2) / (b1 - a2);
      if (x >= 0 && x <= 1) {
        const behind = h0 + b1 * f;
        const before = n1 - (1 - f) * a2;
        return { by: (b1 > a2 ? Math.min(behind, before) : Math.max(behind, before)) - h0, drawn: true };
      }
    }
    if (onePlane(a1, a2, tol) && Math.abs(a1) <= lim) return { by: a1 * f, drawn: true };
    const drawn = a1 >= -drop;
    if (back) return { by: b1 * f, drawn };
    return { by: 0, drawn };
  };
  const ou = cu - (i + 0.5);
  const ov = cv - (j + 0.5);
  const u = rise(ou >= 0 ? 1 : -1, 0, Math.abs(ou));
  const v = rise(0, ov >= 0 ? 1 : -1, Math.abs(ov));
  return { height: h0 + u.by + v.by, drawn: u.drawn && v.drawn };
}

/**
 * The depth of water under (`x`, `z`) that the waves of a sea held to its
 * bed read there (`LookWater.bed`), as a splash on the sea reads it: from
 * the finest of the lattice's rings whose square holds the place (the
 * rings' `records`, `seaRingRecords`; a coarser ring's hole is the finer
 * ring's square), laid between the four of its vertices round it from its
 * table (`depths(level)`, `seaBedDepths`). The splash stage's
 * `splashSeaBed`, mirrored.
 */
export function splashSeaBed(records: Float32Array, depths: (level: number) => Float32Array, x: number, z: number): number {
  let level = 0;
  let u = 0;
  let v = 0;
  for (let r = 0; r < WATER_RING_COUNT; r++) {
    const spacing = waterRingSpacing(r);
    u = (x - (records[r * SEA_RING_FLOATS] as number)) / spacing;
    v = (z - (records[r * SEA_RING_FLOATS + 1] as number)) / spacing;
    level = r;
    if (u >= 0 && v >= 0 && u <= WATER_RING_CELLS && v <= WATER_RING_CELLS) break;
  }
  const cu = Math.min(Math.max(u, 0), WATER_RING_CELLS);
  const cv = Math.min(Math.max(v, 0), WATER_RING_CELLS);
  const iu = Math.min(Math.floor(cu), WATER_RING_CELLS - 1);
  const iv = Math.min(Math.floor(cv), WATER_RING_CELLS - 1);
  const tu = cu - iu;
  const tv = cv - iv;
  const table = depths(level);
  const read = (du: number, dv: number): number => table[(iv + dv) * SEA_SIDE + iu + du] as number;
  const low = read(0, 0) + (read(1, 0) - read(0, 0)) * tu;
  const high = read(0, 1) + (read(1, 1) - read(0, 1)) * tu;
  return low + (high - low) * tv;
}
