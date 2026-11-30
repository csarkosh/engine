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
 * by slope or height over the sea. `far` is the share of a river's strip in the paint of ground too coarse to resolve it (a vertex `FAR_SPACING_LO` to `FAR_SPACING_HI` m from the next): the river seen from far, beyond the ribbon's reach. Left out, 0 or none: a world with no valleys never sets them.
 */
export type WaterGround = { bed: number; murk: number; marsh: number; cove: number; river?: number; gravel?: number; core?: number; over?: number; inner?: number; far?: number };
export const NO_WATER_GROUND: WaterGround = Object.freeze({ bed: 0, murk: 0, marsh: 0, cove: 0 });

/** The bed's paint comes in from this far above a lake's waterline (m)… */
export const BED_PAINT_TOP = 0.05;
/** …and is whole from this far below it. */
export const BED_PAINT_FULL = 0.2;

/**
 * The far river: where the ground's own vertices stand `FAR_SPACING_LO` m apart or more (a ring of the clipmap from the 16 m ring out, or the 8 m ring where the tier doubles the spacing), a river that is 20 to 50 m across between
 * them is no longer painted as a bed and a bank but as a dark water-coloured strip that has the width of the vertices' own spacing at least: full within `FAR_HALF` of the spacing and by `FAR_FADE` of it more gone, the share
 * coming in with the spacing from `FAR_SPACING_LO` to `FAR_SPACING_HI`. The ribbon (`riverMeshes.ts`) fades into it over its last stretch, so there is no switch.
 */
export const FAR_SPACING_LO = 6;
export const FAR_SPACING_HI = 16;
export const FAR_HALF = 0.5;
export const FAR_FADE = 0.6;

/** A valley's floor is an estuary's bed where its weight is over this and the ground is under this far over the sea (m): the ground there is under the water of the narrows' basin. */
export const ESTUARY_FLOOR = 0.3;
export const ESTUARY_TOP = 0.6;

/** The share of the far river's strip at distance `ao` from the river's centre line (`water` its half-width) for vertices `spacing` m apart. */
export function farRiver(ao: number, water: number, spacing: number): number {
  const come = spacing >= FAR_SPACING_HI ? 1 : spacing <= FAR_SPACING_LO ? 0 : (spacing - FAR_SPACING_LO) / (FAR_SPACING_HI - FAR_SPACING_LO);
  const half = Math.max(water, FAR_HALF * spacing);
  const t = (ao - half) / (FAR_FADE * spacing);
  const k = t <= 0 ? 1 : t >= 1 ? 0 : 1 - t * t * (3 - 2 * t);
  return come * come * (3 - 2 * come) * k;
}

const SHORE = newLakeShore();

/** The water's paint at (x, z) over ground `h`: a lake's bed only inside its shore (s > 0). */
export function waterGroundAt(seed: number, x: number, z: number, h: number, spacing = 0): WaterGround {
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
    const far = look !== null && spacing > FAR_SPACING_LO ? farRiver(look.ao ?? Infinity, look.water ?? 0, spacing) : 0;
    if (look !== null && (look.cut > 0 || look.bar > 0 || far > 0)) {
      const level = look.level ?? -Infinity;
      const base = { bed, murk, marsh, cove, river: look.cut, gravel: look.bar, core: look.core };
      if (level === -Infinity) return far > 0 ? { ...base, far } : base;
      return far > 0 ? { ...base, over: h - level, inner: look.inner ?? 0, far } : { ...base, over: h - level, inner: look.inner ?? 0 };
    }
    // An estuary's floor under the sea: the valley's own ground (inland of its coast), its bed painted as a river's bed is.
    if (look !== null && look.floor > ESTUARY_FLOOR && h < ESTUARY_TOP) return { bed, murk, marsh, cove, over: h, inner: 0 };
  }
  return cove === 0 && bed === 0 && marsh === 0 ? NO_WATER_GROUND : { bed, murk, marsh, cove };
}
