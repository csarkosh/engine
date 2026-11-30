/**
 * The ground the sea's depth is read from (`seaGroundAt`): `elevationAt`, except where the ribbon (`riverRibbon.ts`) draws the water of an estuary or a river in the sea's place. There the ground is raised to the water's level, so that
 * the sea's bed samples (`bedHeight.ts`'s bake and `water.ts`'s rings) find no depth and its fragments end: the sea yields, and the ribbon's water is the one drawn, because beyond the bed's 256 m texture the sea shades depth
 * interpolated across its 4 to 16 m ring triangles, which lines an estuary's steep banks with light triangular facets (`world-valley-look/round3/facets/`), and the ribbon's depth under each pixel is analytic.
 *
 * - **Where the ribbon owns the water:** inland of the narrows under the coast highway's bridge (`RiverValley.sb`), within the estuary's basin and channel (the carves under the sea) or the river's cut, and not above the level where
 *   the ribbon's own water ends (the head of tide's water is the sea's level to 100 m beyond the head, and the river's above it: `riverOwnsSea`).
 * - **The hand-over** at the narrows: the ribbon's water comes in over `RIBBON_HANDOVER` m inland of them (`fade` of its vertices, with a noise) over the sea's, which still draws there, and then the sea's ground rises over `SEA_YIELD` m by that share of what lies between it and the level: so where the two layers are both thin the water is not lighter than either, and no line shows. The raise is a window in the valley's own s alone (`ribbonOwns`: C1, 0 to 1), applied to the ground at every depth, so that past the hand-over the sea's ground is at the level everywhere the ribbon owns the water, with no step in the depth the sea reads (a depth threshold made one along the bank's -1.5 m contour, and left the sea drawing its whole depth under the ribbon).
 * - **Off:** with no hook (a world with no valleys) it is `elevationAt` itself, to the bit.
 *
 * Render-side only; asked only of a sample under the sea's level, so a sample on land costs one comparison.
 */
import type { RiverHooks } from "../sim/terrain.js";
import { activeRiverHooks, elevationAt } from "../sim/terrain.js";
import { BASIN_RUN, CHANNEL_REACH } from "../sim/valleys.js";
import { RIBBON_HANDOVER } from "./riverRibbon.js";
import { sectionStep } from "./riverSection.js";

/** The metres the sea's ground takes to rise to the level, from where the ribbon's water has come in whole. */
const SEA_YIELD = 6;
/** The sea's level, which the ribbon's water has over the estuary (m). */
const SEA_LEVEL = 0;
/** How far a river's cut reaches from its centre line in the estuary's join, over the bed's own half-width and run (m): where its water may stand. */
const OWN_MARGIN = 2;

/** The share (0 to 1) of the water at (x, z) that the ribbon draws and the sea yields: 0 seaward of the narrows and outside the estuary and the river's cut, 1 well inland of the narrows within them. */
export function ribbonOwns(hooks: RiverHooks, seed: number, x: number, z: number): number {
  const k = hooks.valleyAt(seed, z);
  const v = hooks.valley(seed, k);
  const s = x - v.cx;
  if (s < v.sb) return 0;
  const e = hooks.estuary(seed, k, x);
  if (e === null) return 0;
  const vv = z - e.a;
  const ao = vv < 0 ? -vv : vv;
  const wb = vv < 0 ? e.wbM : e.wbP;
  const kc = vv < 0 ? e.kcM : e.kcP;
  let inside = (e.basin > 0 && ao < wb + BASIN_RUN) || (e.chan > 0 && ao < CHANNEL_REACH * kc);
  if (!inside) {
    const r = hooks.station(seed, k, x);
    if (r !== null && r.cut > 0) {
      const o = z - r.zc;
      inside = (o < 0 ? -o : o) < r.bedHalf + (o < 0 ? r.runM : r.runP) + OWN_MARGIN;
    }
  }
  if (!inside) return 0;
  // The ribbon's water comes in over `RIBBON_HANDOVER` m (blended over the sea's, which still draws); the sea yields beneath it afterwards, over `SEA_YIELD` m, so that where both are thin the water is never lighter than either.
  return sectionStep((s - v.sb - RIBBON_HANDOVER) / SEA_YIELD);
}

/** The ground the sea reads its depth from at (x, z): `elevationAt`, raised toward the water's level (0 over the estuary, the river's own over a river) where the ribbon owns the water. */
export function seaGroundAt(seed: number, x: number, z: number): number {
  const h = elevationAt(seed, x, z);
  if (h >= SEA_LEVEL) return h;
  const hooks = activeRiverHooks();
  if (hooks === undefined) return h;
  const w = ribbonOwns(hooks, seed, x, z);
  if (w === 0) return h;
  // The ribbon's water stands at the sea's level over the estuary and over the river's join (its level is 0 to 100 m beyond the head of tide); above it nothing of the sea draws.
  return h + w * (SEA_LEVEL - h);
}
