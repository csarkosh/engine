/**
 * The ribbon's surface as the CPU reads it (`riverSurface.ts`), for a body afloat and a camera that rides: the height of the water at a place and a time, and its slope, where the ribbon draws the water of an estuary or a river, so
 * that what floats there rides what is drawn and not the sea's twin (`seaSurface.ts`), which is silent inland of the narrows.
 *
 * **What is drawn, and so what is read.** The ribbon's surface is a flat plane at the water's level (`RIBBON_LIFT` over it) with the waves carried by the pixel's normal alone (`shaders/river/lights.wgsl`): a picture of ripples drifting
 * with the flow, the standing wave of a riffle, the rain's rings and the wind's chop, which are `riverWaves.ts`'s numbers in the shader and here. So the surface is read as the level (its slope along the valley the water's own, `levelD`) and
 * the chop's small height and slope (a few centimetres, `riverChop`): the height is what a floating body bobs on, the normals are what the eye sees; nothing is displaced.
 *
 * The water is where the ribbon's section (`riverSection.ts`) has the ground under the level, and from the narrows inland (`RiverValley.sb`): seaward of them, or on land, it answers false and the sea's is read.
 *
 * Babylon-free, render-side only.
 */
import type { RiverHooks } from "../sim/terrain.js";
import { RIVER_CHOP_AMP, riverChop } from "./riverWaves.js";
import { RIBBON_LIFT, ribbonWaterAt } from "./riverRibbon.js";
import type { SurfacePoint } from "./seaSurface.js";

/** What a read of the wind is: its direction (a unit vector) and its strength, 0 to 1. */
export type RiverWind = { readonly dirX: number; readonly dirZ: number; readonly speed: number };

export type RiverSurface = {
  /**
   * The drawn surface at (x, z) at the shared `seconds`, in `out`; false (writing nothing) where the ribbon does not draw the water there: seaward of the narrows, or where the ground stands over the water. Where it is true `level` is
   * the water's level there and `out.height` the surface's.
   */
  at(x: number, z: number, seconds: number, wind: RiverWind, out: SurfacePoint): boolean;
  /** The chop's height (m) at the wind's full: what a bob is eased by. */
  readonly activity: number;
};

const CHOP = { h: 0, dx: 0, dz: 0 };
/** The chop's greatest height at the wind's full (m): the sum of its waves' amplitudes. */
const ACTIVITY = RIVER_CHOP_AMP.reduce((a, b) => a + b, 0);

export function createRiverSurface(hooks: RiverHooks, seed: number): RiverSurface {
  return {
    activity: ACTIVITY,
    at(x, z, seconds, wind, out) {
      const w = ribbonWaterAt(hooks, seed, x, z);
      if (w === null || w.ground >= 0) return false;
      riverChop(x, z, seconds, wind.dirX, wind.dirZ, wind.speed, CHOP);
      out.height = w.level + RIBBON_LIFT + CHOP.h;
      out.slopeX = w.levelD + CHOP.dx;
      out.slopeZ = CHOP.dz;
      return true;
    },
  };
}
