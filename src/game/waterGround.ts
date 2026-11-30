// engine/src/game/waterGround.ts
/**
 * What the ground paint needs from the water at a point: how far under a lake
 * it lies (`bed`), that lake's murk, the marsh's weight and the cove's. Pure
 * and Babylon-free: `clipmap.ts` asks it per vertex beside `groundCover`.
 */
import { marshWeightAt } from "../sim/features.js";
import { lakeShoreInto, newLakeShore } from "../sim/lakeShape.js";
import { activeTerrainVariant } from "../sim/terrain.js";

/**
 * `river` is the share of a valley's river cut here (its bed and banks, 1 in the bed) and `gravel` its bar's, `core` how far toward the bed's centre. `over` is the ground's height over the river's water (m: negative
 * under it, where the bed is; the sea's level over an estuary's floor) and `inner` the share of the bend this side is the inside of (the bar's side): the paint reads the bed, the wet band and the bank by them, not
 * by slope or height over the sea. Left out, 0 or none: a world with no valleys never sets them.
 */
export type WaterGround = { bed: number; murk: number; marsh: number; cove: number; river?: number; gravel?: number; core?: number; over?: number; inner?: number };
export const NO_WATER_GROUND: WaterGround = Object.freeze({ bed: 0, murk: 0, marsh: 0, cove: 0 });

/** The bed's paint comes in from this far above a lake's waterline (m)… */
export const BED_PAINT_TOP = 0.05;
/** …and is whole from this far below it. */
export const BED_PAINT_FULL = 0.2;

/** A valley's floor is an estuary's bed where its weight is over this and the ground is under this far over the sea (m): the ground there is under the water of the narrows' basin. */
export const ESTUARY_FLOOR = 0.3;
export const ESTUARY_TOP = 0.6;

const SHORE = newLakeShore();

/** The water's paint at (x, z) over ground `h`: a lake's bed only inside its shore (s > 0). */
export function waterGroundAt(seed: number, x: number, z: number, h: number): WaterGround {
  const variant = activeTerrainVariant();
  const cove = variant.coveMask?.(seed, x, z) ?? 0;
  let bed = 0;
  let murk = 0;
  let marsh = 0;
  const bodies = variant.waterBodies?.(seed);
  if (bodies !== undefined) {
    for (const b of bodies) {
      if (b.kind !== "lake") continue;
      if (!(lakeShoreInto(SHORE, b.shape, x, z).s > 0)) continue;
      const t = Math.min(1, Math.max(0, (b.level - h + BED_PAINT_TOP) / (BED_PAINT_FULL + BED_PAINT_TOP)));
      bed = t * t * (3 - 2 * t);
      murk = b.murk;
      marsh = marshWeightAt(b.shape, b.lobe, x, z);
    }
  }
  if (variant.valleyLook !== undefined) {
    const look = variant.valleyLook(seed, x, z);
    if (look !== null && (look.cut > 0 || look.bar > 0)) {
      const level = look.level ?? -Infinity;
      return level === -Infinity
        ? { bed, murk, marsh, cove, river: look.cut, gravel: look.bar, core: look.core }
        : { bed, murk, marsh, cove, river: look.cut, gravel: look.bar, core: look.core, over: h - level, inner: look.inner ?? 0 };
    }
    // An estuary's floor under the sea: the valley's own ground (inland of its coast), its bed painted as a river's bed is.
    if (look !== null && look.floor > ESTUARY_FLOOR && h < ESTUARY_TOP) return { bed, murk, marsh, cove, over: h, inner: 0 };
  }
  return cove === 0 && bed === 0 && marsh === 0 ? NO_WATER_GROUND : { bed, murk, marsh, cove };
}
