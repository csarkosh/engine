/**
 * The olympic variant: the dense montane config
 * composed with a Pacific coastline west of spawn — sandy bays,
 * headland bluffs, an offshore shelf and jittered-grid sea stacks —
 * then cliff bands, then
 * beach dunes, then the highway road. Inland of the blend window
 * the pre-cliff base is the dense sample UNCHANGED (bit-identity);
 * offshore it never evaluates dense at all. Cliff bands and dunes may
 * then perturb that base — the composed field is bit-identical to dense
 * inland only where BOTH the cliff mask and the dune window are cold. In
 * practice inland is where the dune window is coldest (it shuts above
 * DUNE_ALT_OUT_HI = 8 m) and the cliff mask is hottest, so the two
 * conditions rarely bind at the same place, but the identity claim now
 * depends on both.
 *
 * Same contract as montane.ts: dx/dz are the EXACT analytic derivatives of h.
 * Every piece here is C² in signed coast distance d, so the numeric-vs-analytic
 * harness needs no special pleading at band edges. sim/ determinism rules:
 * no trig, no Math.pow, no `**`, no hypot.
 */
import { fbm2dInto, hash3, NOISE } from "./field.js";
import { DENSE_VARIANT_TUNABLES, denseSampleInto, MONTANE_OUT } from "./montane.js";
import {
  ROAD_WINDOW_FRACTION, ROAD_WOBBLE, ROAD_WOBBLE_WAVELENGTH, ROAD_WOBBLE_OCTAVES,
  ROAD_SALT, ROAD_LATTICE, ROAD_BED_HALF, ROAD_CORRIDOR_HALF,
  roadOffsetInto, ROAD_OFFSET, gradeSplineInto, GRADE, corridorInto, CORRIDOR,
} from "./road.js";
import {
  CLIFF_PERIOD, CLIFF_BENCH, CLIFF_RISER_HALF,
  CLIFF_PHASE_AMP, CLIFF_PHASE_WAVELENGTH, CLIFF_PHASE_OCTAVES, CLIFF_PHASE_SALT,
  CLIFF_ALT_LO, CLIFF_ALT_HI,
  CLIFF_MTN_STRENGTH, CLIFF_MTN_WAVELENGTH, CLIFF_MTN_OCTAVES,
  CLIFF_MTN_LO, CLIFF_MTN_HI, CLIFF_MTN_SALT,
  CLIFF_OUT_STRENGTH, CLIFF_OUT_WAVELENGTH, CLIFF_OUT_OCTAVES,
  CLIFF_OUT_LO, CLIFF_OUT_HI, CLIFF_OUT_ALT_LO, CLIFF_OUT_ALT_HI, CLIFF_OUT_SALT,
  CLIFF_ROAD_NEAR, CLIFF_ROAD_FAR,
  cliffInto, CLIFFED,
} from "./cliffs.js";
import { UNIT_KEEP } from "./cliffs.js";
import {
  registerTerrainVariant, type LakeSource, type RiverHooks, type TerrainSample, type TerrainVariant, type WaterBodySource,
} from "./terrain.js";
import { NO_FEATURE_MASK, type FeatureMask } from "./features.js";
import { beachTunables, resolveShape } from "./beach.js";
import { bayMaskInto, BAY, beachShapeInto, SHAPE_HI, SHAPE_LO, SHAPED } from "./beachShape.js";
import {
  BASIN_RUN, CHANNEL_FLAT, CHANNEL_REACH, LOOK, LOOK_LIFT, LOOK_MASK, LOOK_STAMP, ROAD, ROADED, PADDED, PAD_REACH, PAD_WEST, padInto, roadInto, roadStageInto, GROUND_IN, valleyLazyInto, valleyMisses, valleyQuiet, padOutside, RAISED, UNFILLED, findSpan, fillRemovalInto, gradeRaiseInto, lookInto, lookMaskInto, makeValley, riverPointInto, riverProfileInto, riverReachesIn, estuaryProfileInto, riverEdgeAt, ESTUARY, RIVER_POINT, RIVER_PROFILE, type RiverReach, resolveValleys, valleyIndexOf, valleyInto, valleyTunables, valleyZOf, VALLEYED,
  type ResolvedValleys, type Valley, type ValleyOptions,
} from "./valleys.js";
import { MOUTH_HALF } from "./valleyCalm.js";

// ---- Tunables ---------------------------------------------------------------
export const SEA_LEVEL = 0;
export const COAST_X = -400;
export const COAST_WARP_WAVELENGTH = 1100;
export const COAST_WARP_AMPLITUDE = 220;
export const COAST_WARP_OCTAVES = 2;
export const BLEND_START = 25;
export const BLEND_END_BAY = 500;
export const BLEND_END_HEADLAND = 40;
export const BEACH_GRADE = 0.025;
export const SURF_GRADE = 0.015;
export const GRADE_MORPH = 6;
export const SHELF_BREAK_DEPTH = 8;
export const FLOOR_DEPTH = 25;
export const SHELF_BREAK_WIDTH = 400;
export const STACK_BAND_NEAR = -40;
export const STACK_BAND_FAR = -280;
export const STACK_BAND_FADE = 60;
export const STACK_CELL = 180;
export const STACK_DENSITY = 0.35;
export const STACK_RADIUS_MIN = 12;
export const STACK_RADIUS_MAX = 24;
export const STACK_HEIGHT_MIN = 12;
export const STACK_HEIGHT_MAX = 38;

const STACK_SALT = 0x57ac;

// ---- Dunes --------------------------------------------------------------
/** Peak-to-peak ceiling of the foredune field, metres — the value the noise
 * would reach if the road window, the altitude window and the noise itself
 * were all simultaneously extremal, which they never are. DELIVERED relief is
 * what matters and is much smaller: measured over 1500 shore-normal traverses
 * spanning 15 km of coastline (each 0-120 m inland, sampled at 1 m, composed
 * through `variantOrThrow("olympic").sample`), crest-to-trough across the
 * sand band is p50 0.195 m, p90 0.312 m, max 0.492 m. That is the number to
 * compare against the ~4 m sand band `terrainSurface.ts` paints over. */
export const DUNE_AMPLITUDE = 1.2;
/** Shore-normal wavelength. Shorter than DUNE_WAVELENGTH_Z on purpose: real
 * foredunes elongate ALONG the shore, so ridges must be anisotropic or they
 * read as generic lumps. */
export const DUNE_WAVELENGTH_X = 30;
/** Shore-parallel wavelength — 3x the shore-normal one. */
export const DUNE_WAVELENGTH_Z = 90;
export const DUNE_OCTAVES = 3;
/** Altitude window, metres: rise over [IN_LO, IN_HI], fall over [OUT_LO,
 * OUT_HI]. The rise tracks `terrainSurface.ts`'s own wet-to-dry sand mix
 * (`smoothstep(0, 0.7, altitude)`, terrainSurface.ts:196) so dunes build as
 * the sand dries, and being strictly positive it excludes everything at or
 * below the waterline by construction. The fall starts at SAND_TOP = 4
 * exactly; it ends at 8, which is NOT COAST_FADE_END = 9 — dunes finish
 * fading a metre before the sand paint does, so no dune survives into ground
 * that is no longer painted sand. Closing below CLIFF_OUT_ALT_LO (12) keeps
 * dunes and cliffs disjoint.
 *
 * IN_LO/IN_HI are also the sea-level safety lever. A trough is at worst
 * `0.5·DUNE_AMPLITUDE·rise(h)` below the pre-dune height `h`, so
 * `0.5·DUNE_AMPLITUDE·rise(h) < h` must hold across the whole rise or dunes
 * would pit dry beach below sea level and fill it with water. At
 * DUNE_AMPLITUDE = 1.2 over [0.1, 1.0] the worst case is a trough reaching
 * 69.4% of `h` (at h = 0.777 m), a 1.44x margin, and the absolute margin at
 * the window's own bottom edge is IN_LO = 0.1 m. Raising DUNE_AMPLITUDE
 * requires widening this rise in step. */
export const DUNE_ALT_IN_LO = 0.1;
export const DUNE_ALT_IN_HI = 1.0;
export const DUNE_ALT_OUT_LO = 4;
export const DUNE_ALT_OUT_HI = 8;
/** Road suppression, mirroring CLIFF_ROAD_NEAR/FAR: dunes are absent inside
 * the corridor and fade in outside it, so the earthworks meet flat sand.
 *
 * The fade is deliberately NARROW (10 m, where CLIFF_ROAD_FAR uses 60). The
 * window is already largely redundant: `olympicSample` hands everything
 * inside |u| < ROAD_CORRIDOR_HALF to `corridorD`, which overwrites it, and
 * DUNE_ROAD_NEAR == ROAD_CORRIDOR_HALF — so the only thing the fade width
 * buys is a gentler shoulder, at the cost of deleting dunes from real beach.
 * The highway runs close to and roughly parallel with the shore here, so a
 * wide fade eats the inland half of the beach, which is exactly where the
 * altitude window is open. Measured p50 crest-to-trough across the sand band
 * over 15 km of coastline: 0.035 m at +40, 0.138 m at +10 with nothing else
 * changed. `smootherstepD` is C² at both edges whatever the width, so
 * narrowing costs no continuity. */
export const DUNE_ROAD_NEAR = ROAD_CORRIDOR_HALF;
export const DUNE_ROAD_FAR = ROAD_CORRIDOR_HALF + 10;

/** In the tunables below, unlike STACK_SALT and COAST_WARP_SALT above.
 * A salt change moves the field, so it must move the level id, and the
 * cliff and road modules already export CLIFF_PHASE_SALT, CLIFF_OUT_SALT
 * and ROAD_SALT into it for exactly that reason. (vegetation.ts:108 records
 * the older montane convention of keeping salts module-private; this is the
 * newer one. The two older salts in this file predate the change and are
 * left alone rather than folded in as a drive-by level-id bump.) */
const DUNE_SALT = 0xd0e5;

// ---- The cove in front of the trailhead ---------------------------------------
/** A pebble pocket beach between two headlands, centred on the pad's frontage
 * (research §4.1, §4.2). Its width along the shore, seeded. */
export const COVE_WIDTH_MIN = 260;
export const COVE_WIDTH_MAX = 360;
/** The cove's ends blend into the bay's profile over ± this about each end,
 * under the headland there. */
export const COVE_END_BLEND = 30;
/** Seaward of the road's corridor the cove comes in over this (m). */
export const COVE_BACK_FADE = 6;
/** The face through the waterline, 1:12, down to COVE_TOE_DEPTH; then the bed
 * at 1:50 to the shelf break, steeper than the bays' 1:67 so swell reaches the
 * face unbroken. */
export const COVE_FACE_GRADE = 1 / 12;
export const COVE_BED_GRADE = 0.02;
export const COVE_TOE_DEPTH = 2;
/** Half-width (m) of the face-to-bed morph about the toe. */
export const COVE_TOE_MORPH = 6;
/** The berm's crest above the sea (m), and the height (m) over which the face
 * rounds into it. */
export const COVE_CREST = 3;
export const COVE_CREST_MORPH = 0.3;
/** Each headland: a ridge out to sea, its crest height and its reach past the
 * waterline (both seeded), its half-width along the shore, the run (m) over
 * which it rises from the corridor's edge, and the taper (m) at its tip. */
export const HEAD_HEIGHT_MIN = 12;
export const HEAD_HEIGHT_MAX = 25;
export const HEAD_REACH_MIN = 100;
export const HEAD_REACH_MAX = 150;
export const HEAD_HALF_WIDTH = 30;
export const HEAD_RISE = 50;
export const HEAD_TIP = 40;
/** One or two stacks off each tip, COVE_STACK_STEP apart beyond it. */
export const COVE_STACK_STEP = 35;
/** The odds that a headland has a second stack off its tip. */
export const COVE_STACK_PAIR_ODDS = 0.5;
export const COVE_STACK_RADIUS_MIN = 8;
export const COVE_STACK_RADIUS_MAX = 14;
export const COVE_STACK_HEIGHT_MIN = 14;
export const COVE_STACK_HEIGHT_MAX = 28;
export const COVE_SALT = 0xc07e;

const COAST_WARP_SALT = 0x0cea;
/** Fixed first coordinate for the 1-D use of fbm2d — off-lattice on purpose. */
const WARP_LINE_X = 0.318;
/** Where the surf grade would reach the shelf-break depth. */
const SHELF_BREAK_D = -(SHELF_BREAK_DEPTH / SURF_GRADE);

/** Where `smootherstepInto` leaves its answer; read it by number, at once, before any other call. */
const STEP = { v: 0, d: 0 };

/** Quintic smootherstep with derivative — C² at both edges. Left in `STEP`. */
function smootherstepInto(edge0: number, edge1: number, x: number): void {
  const span = edge1 - edge0;
  if (x <= edge0) { STEP.v = 0; STEP.d = 0; return; }
  if (x >= edge1) { STEP.v = 1; STEP.d = 0; return; }
  const t = (x - edge0) / span;
  STEP.v = t * t * t * (t * (t * 6 - 15) + 10);
  STEP.d = (30 * t * t * (t - 1) * (t - 1)) / span;
}

/** Where `smoothPosInto` leaves its answer; read it by number, at once. */
const POS = { v: 0, d: 0 };

/** C² softened max(0, d): 0 below −m, exactly d above +m, quintic-derived ramp
 * between (its derivative is the cubic smoothstep of d). Morphs the surf grade
 * into the beach grade without a crease at the waterline. Left in `POS`. */
function smoothPosInto(d: number, m: number): void {
  if (d <= -m) { POS.v = 0; POS.d = 0; return; }
  if (d >= m) { POS.v = d; POS.d = 1; return; }
  const t = (d + m) / (2 * m);
  POS.v = m * t * t * t * (2 - t);
  POS.d = t * t * (3 - 2 * t);
}

/** Re-centres the grade morph so the waterline sits on d = 0 exactly. */
const SHORE_TRIM = ((BEACH_GRADE - SURF_GRADE) * GRADE_MORPH * 3) / 16;

/**
 * The shore profile as a function of signed coast distance alone: beach rising
 * at BEACH_GRADE inland, surf falling at SURF_GRADE seaward, the two morphing
 * C²-smoothly over ±GRADE_MORPH, then a smootherstep blend down to the flat
 * open-water floor across [SHELF_BREAK_D − SHELF_BREAK_WIDTH, SHELF_BREAK_D].
 * Monotone: `near + FLOOR_DEPTH > 0` throughout the blend, so both terms of
 * the derivative are non-negative.
 */
export function shoreProfileD(d: number): { v: number; dd: number } {
  shoreProfileInto(d);
  return { v: PROFILE.v, dd: PROFILE.dd };
}

/** Where `shoreProfileInto` and `coveProfileInto` leave their answer; read by number, at once. */
const PROFILE = { v: 0, dd: 0 };

/** `shoreProfileD`, left in `PROFILE`: no record is made. */
function shoreProfileInto(d: number): void {
  smoothPosInto(d, GRADE_MORPH);
  const rampV = POS.v;
  const rampD = POS.d;
  const near = SURF_GRADE * d + (BEACH_GRADE - SURF_GRADE) * rampV - SHORE_TRIM;
  const nearDd = SURF_GRADE + (BEACH_GRADE - SURF_GRADE) * rampD;
  smootherstepInto(SHELF_BREAK_D - SHELF_BREAK_WIDTH, SHELF_BREAK_D, d);
  const wV = STEP.v;
  const wD = STEP.d;
  PROFILE.v = wV * near + (1 - wV) * -FLOOR_DEPTH;
  PROFILE.dd = wV * nearDd + wD * (near + FLOOR_DEPTH);
}

/** Where the face meets the bed, and where the bed reaches the shelf break. */
const COVE_TOE_D = -COVE_TOE_DEPTH / COVE_FACE_GRADE;
const COVE_BREAK_D = COVE_TOE_D - (SHELF_BREAK_DEPTH - COVE_TOE_DEPTH) / COVE_BED_GRADE;

/**
 * The cove's profile in signed coast distance: a flat backshore at
 * COVE_CREST, rounded into the face at 1:12 through the waterline (d = 0),
 * morphing into the 1:50 bed at the toe, 2 m down, then blended to the open
 * floor past the shelf break exactly as `shoreProfileD` is. C² throughout;
 * monotone, and nowhere steeper than the face.
 */
export function coveProfileD(d: number): { v: number; dd: number } {
  coveProfileInto(d);
  return { v: PROFILE.v, dd: PROFILE.dd };
}

/** `coveProfileD`, left in `PROFILE`: no record is made. */
function coveProfileInto(d: number): void {
  smoothPosInto(d - COVE_TOE_D, COVE_TOE_MORPH);
  const toeV = POS.v;
  const toeD = POS.d;
  const near = -COVE_TOE_DEPTH + COVE_BED_GRADE * (d - COVE_TOE_D) + (COVE_FACE_GRADE - COVE_BED_GRADE) * toeV;
  const nearDd = COVE_BED_GRADE + (COVE_FACE_GRADE - COVE_BED_GRADE) * toeD;
  // A softened min(near, COVE_CREST): the berm's crest.
  smoothPosInto(near - COVE_CREST, COVE_CREST_MORPH);
  const capV = POS.v;
  const capD = POS.d;
  const capped = near - capV;
  const cappedDd = nearDd * (1 - capD);
  smootherstepInto(COVE_BREAK_D - SHELF_BREAK_WIDTH, COVE_BREAK_D, d);
  const wV = STEP.v;
  const wD = STEP.d;
  PROFILE.v = wV * capped + (1 - wV) * -FLOOR_DEPTH;
  PROFILE.dd = wV * cappedDd + wD * (capped + FLOOR_DEPTH);
}

export type Headland = { z: number; height: number; reach: number };
export type CoveStack = { x: number; z: number; radius: number; height: number };
export type Cove = { z0: number; halfWidth: number; heads: Headland[]; stacks: CoveStack[] };

/** Where the cove lies along the coast (z, m): the world's origin. A place laid over this coast that wants the cove at its door anchors itself here. */
export const COVE_Z = 0;

const COVE_CACHE = new Map<number, Cove>();
/** The seed's cove: its width, its two headlands and the stacks off their
 * tips. A pure function of the seed, cached. */
export function coveFor(seed: number): Cove {
  const cached = COVE_CACHE.get(seed);
  if (cached !== undefined) return cached;
  const salted = seed ^ COVE_SALT;
  const halfWidth = (COVE_WIDTH_MIN + (COVE_WIDTH_MAX - COVE_WIDTH_MIN) * hash3(0, 0, 0, salted)) / 2;
  const z0 = COVE_Z;
  const heads: Headland[] = [];
  const stacks: CoveStack[] = [];
  for (let i = 0; i < 2; i++) {
    const z = z0 + (i === 0 ? -halfWidth : halfWidth);
    const height = HEAD_HEIGHT_MIN + (HEAD_HEIGHT_MAX - HEAD_HEIGHT_MIN) * hash3(i + 1, 0, 0, salted);
    const reach = HEAD_REACH_MIN + (HEAD_REACH_MAX - HEAD_REACH_MIN) * hash3(i + 1, 1, 0, salted);
    heads.push({ z, height, reach });
    const count = hash3(i + 1, 2, 0, salted) < COVE_STACK_PAIR_ODDS ? 1 : 2;
    for (let k = 0; k < count; k++) {
      const sz = z + (hash3(i + 1, 3 + k, 0, salted) - 0.5) * HEAD_HALF_WIDTH;
      const d = -(reach + HEAD_TIP + COVE_STACK_STEP * k);
      frameFor(seed, sz);
      stacks.push({
        x: FRAME.coastlineX + d,
        z: sz,
        radius: COVE_STACK_RADIUS_MIN + (COVE_STACK_RADIUS_MAX - COVE_STACK_RADIUS_MIN) * hash3(i + 1, 5 + k, 0, salted),
        height: COVE_STACK_HEIGHT_MIN + (COVE_STACK_HEIGHT_MAX - COVE_STACK_HEIGHT_MIN) * hash3(i + 1, 7 + k, 0, salted),
      });
    }
  }
  const cove: Cove = { z0, halfWidth, heads, stacks };
  COVE_CACHE.set(seed, cove);
  return cove;
}

/** Where `coveWeightInto` leaves its answer; read by number, at once. */
const WEIGHT = { v: 0, dx: 0, dz: 0 };

/** The cove's weight and its gradient: the along-shore window times the
 * seaward window. Zero at and inside the road's corridor. Left in `WEIGHT`. */
function coveWeightInto(cove: Cove, z: number, u: number, uDz: number): void {
  smootherstepInto(-ROAD_CORRIDOR_HALF - COVE_BACK_FADE, -ROAD_CORRIDOR_HALF, u);
  const seawardV = STEP.v;
  const seawardD = STEP.d;
  const wu = 1 - seawardV;
  if (wu <= 0) { WEIGHT.v = 0; WEIGHT.dx = 0; WEIGHT.dz = 0; return; }
  const off = z - cove.z0;
  // |off| is flat-windowed near 0 (the window is 1 within halfWidth − END_BLEND),
  // so its kink at 0 never reaches the weight.
  const sign = off < 0 ? -1 : 1;
  smootherstepInto(cove.halfWidth - COVE_END_BLEND, cove.halfWidth + COVE_END_BLEND, off * sign);
  const alongV = STEP.v;
  const alongD = STEP.d;
  const wz = 1 - alongV;
  if (wz <= 0) { WEIGHT.v = 0; WEIGHT.dx = 0; WEIGHT.dz = 0; return; }
  // ∂u/∂x = 1, ∂u/∂z = uDz.
  WEIGHT.v = wz * wu;
  WEIGHT.dx = -wz * seawardD;
  WEIGHT.dz = -wz * seawardD * uDz - alongD * sign * wu;
}

/** Where `headlandInto`, `addColumn` and `stackFieldInto` accumulate their sums, and where the last of them
 * leaves it: the caller zeroes it, then reads it by number, at once. */
const ACC = { v: 0, dx: 0, dz: 0 };

/** One headland added into `ACC`: a ridge (1 − t²)³ across its axis, rising
 * from nothing at the corridor's edge over HEAD_RISE, holding out to its reach
 * past the waterline, tapering to nothing over HEAD_TIP. */
function headlandInto(
  head: Headland, z: number, d: number, dDz: number, u: number, uDz: number,
): void {
  const t = (z - head.z) / HEAD_HALF_WIDTH;
  if (t <= -1 || t >= 1) return;
  smootherstepInto(-ROAD_CORRIDOR_HALF - HEAD_RISE, -ROAD_CORRIDOR_HALF, u);
  const riseV = STEP.v;
  const riseD = STEP.d;
  const r = 1 - riseV;
  if (r <= 0) return;
  smootherstepInto(-head.reach - HEAD_TIP, -head.reach, d);
  const tipV = STEP.v;
  const tipD = STEP.d;
  if (tipV <= 0) return;
  const m = 1 - t * t;
  const bump = m * m * m;
  const bumpDz = (-6 * t * m * m) / HEAD_HALF_WIDTH;
  const rDx = -riseD, rDz = -riseD * uDz;
  ACC.v += head.height * bump * r * tipV;
  ACC.dx += head.height * bump * (rDx * tipV + r * tipD);
  ACC.dz += head.height * (bumpDz * r * tipV + bump * (rDz * tipV + r * tipD * dDz));
}

/** Where `coveInto` leaves its answer when it returns true; read by number, at once. */
const COVED: TerrainSample = { h: 0, dx: 0, dz: 0 };

/**
 * The cove's stage, after the dunes: where its weight is 1 the ground IS the
 * cove's profile plus the sea stacks (no dunes, no cliffs, none of the inland
 * blend), blended into the coast's own ground across the weight's edges; then
 * the headlands and their stacks on top. Takes the ground's height and partials
 * (`bh`, `bdx`, `bdz`). Returns false, writing nothing, wherever none of it
 * reaches (the ground stands as it is); true after writing `COVED`.
 */
function coveInto(
  seed: number, x: number, z: number, d: number, dDz: number, u: number, uDz: number,
  bh: number, bdx: number, bdz: number,
): boolean {
  const cove = coveFor(seed);
  let changed = false;
  let oh = bh;
  let odx = bdx;
  let odz = bdz;
  coveWeightInto(cove, z, u, uDz);
  const wV = WEIGHT.v;
  const wDx = WEIGHT.dx;
  const wDz = WEIGHT.dz;
  if (wV > 0) {
    coveProfileInto(d);
    const pV = PROFILE.v;
    const pDd = PROFILE.dd;
    stackBandInto(seed, x, z, d, dDz);
    const stV = BAND.v;
    const stDx = BAND.dx;
    const stDz = BAND.dz;
    const th = pV + stV;
    const tdx = pDd + stDx;
    const tdz = pDd * dDz + stDz;
    const gap = th - bh;
    oh = bh + wV * gap;
    odx = bdx + wV * (tdx - bdx) + wDx * gap;
    odz = bdz + wV * (tdz - bdz) + wDz * gap;
    changed = true;
  }
  ACC.v = 0;
  ACC.dx = 0;
  ACC.dz = 0;
  for (let i = 0; i < cove.heads.length; i++) headlandInto(cove.heads[i] as Headland, z, d, dDz, u, uDz);
  for (let i = 0; i < cove.stacks.length; i++) {
    const s = cove.stacks[i] as CoveStack;
    addColumn(s.x, s.z, s.radius, s.height, x, z);
  }
  if (ACC.v === 0 && ACC.dx === 0 && ACC.dz === 0) {
    if (!changed) return false;
    COVED.h = oh;
    COVED.dx = odx;
    COVED.dz = odz;
    return true;
  }
  COVED.h = oh + ACC.v;
  COVED.dx = odx + ACC.dx;
  COVED.dz = odz + ACC.dz;
  return true;
}

/** The cove's weight at (x, z), 0 to 1: the ground paint and the clutter read it. */
function coveMaskHook(seed: number, x: number, z: number): number {
  // Past the along-shore window's far edge the weight is 0 whatever the
  // seaward window says: skip the coast's frame there.
  const cove = coveFor(seed);
  if (Math.abs(z - cove.z0) >= cove.halfWidth + COVE_END_BLEND) return 0;
  frameFor(seed, z);
  const coastlineX = FRAME.coastlineX;
  const frameDDz = FRAME.dDz;
  const dr = ROAD_OFFSET.dr;
  const drDz = ROAD_OFFSET.drDz;
  coveWeightInto(cove, z, x - coastlineX - dr, frameDDz - drDz);
  return WEIGHT.v;
}

/** One C² column, height·(1 − r²/R²)³ inside R, and its gradient, added into
 * `ACC`. The sea stacks' shape: the stack field's and the cove's. */
function addColumn(
  px: number, pz: number, radius: number, height: number, x: number, z: number,
): void {
  const rx = x - px;
  const rz = z - pz;
  const u = (rx * rx + rz * rz) / (radius * radius);
  if (u >= 1) return;
  const s = 1 - u;
  // column = height·(1 − u)³;  ∂column/∂x = −3·height·(1 − u)²·(2·rx/R²)
  ACC.v += height * s * s * s;
  const dPerR = (-6 * height * s * s) / (radius * radius);
  ACC.dx += dPerR * rx;
  ACC.dz += dPerR * rz;
}

/** The stack field and its exact gradient, BEFORE the band window, left in
 * `ACC`. Sums C² columns from the 3×3 cell neighbourhood; STACK_RADIUS_MAX ≤
 * STACK_CELL / 2 guarantees no column escapes it. */
function stackFieldInto(seed: number, x: number, z: number): void {
  const cellX = Math.floor(x / STACK_CELL);
  const cellZ = Math.floor(z / STACK_CELL);
  ACC.v = 0;
  ACC.dx = 0;
  ACC.dz = 0;
  for (let cz = cellZ - 1; cz <= cellZ + 1; cz++) {
    for (let cx = cellX - 1; cx <= cellX + 1; cx++) {
      if (hash3(cx, cz, 0, seed ^ STACK_SALT) >= STACK_DENSITY) continue;
      const px = (cx + 0.2 + 0.6 * hash3(cx, cz, 1, seed ^ STACK_SALT)) * STACK_CELL;
      const pz = (cz + 0.2 + 0.6 * hash3(cx, cz, 2, seed ^ STACK_SALT)) * STACK_CELL;
      const radius =
        STACK_RADIUS_MIN + (STACK_RADIUS_MAX - STACK_RADIUS_MIN) * hash3(cx, cz, 3, seed ^ STACK_SALT);
      const height =
        STACK_HEIGHT_MIN + (STACK_HEIGHT_MAX - STACK_HEIGHT_MIN) * hash3(cx, cz, 4, seed ^ STACK_SALT);
      addColumn(px, pz, radius, height, x, z);
    }
  }
}

/** Where `stackBandInto` leaves its answer; read by number, at once. */
const BAND = { v: 0, dx: 0, dz: 0 };

/** The stack field windowed by a C² band in d, so stacks fade in past the
 * surf and out again before the shelf break. The window depends on position
 * only through d, so its gradient rides ∂d/∂x = 1 and ∂d/∂z = dDz. Band
 * support ends at d = STACK_BAND_NEAR < BLEND_START, so stacks never reach the
 * montane blend region. Left in `BAND`. */
function stackBandInto(seed: number, x: number, z: number, d: number, dDz: number): void {
  smootherstepInto(STACK_BAND_FAR, STACK_BAND_FAR + STACK_BAND_FADE, d);
  const bInV = STEP.v;
  const bInD = STEP.d;
  smootherstepInto(STACK_BAND_NEAR - STACK_BAND_FADE, STACK_BAND_NEAR, d);
  const bOutV = STEP.v;
  const bOutD = STEP.d;
  const band = bInV * (1 - bOutV);
  const bandDd = bInD * (1 - bOutV) - bInV * bOutD;
  if (!(band > 0)) { BAND.v = 0; BAND.dx = 0; BAND.dz = 0; return; }
  stackFieldInto(seed, x, z);
  const stV = ACC.v;
  const stDx = ACC.dx;
  const stDz = ACC.dz;
  BAND.v = band * stV;
  BAND.dx = band * stDx + bandDd * stV; // ∂band/∂x = bandDd·(∂d/∂x = 1)
  BAND.dz = band * stDz + bandDd * dDz * stV;
}

/**
 * Foredunes on the beach. Windowed on the
 * pre-dune base HEIGHT rather than on coast distance: that confines dunes to
 * exactly the altitude band `terrainSurface.ts` paints sand over, self-adjusts
 * around bays and headlands with no reference to `blendEnd`, and excludes
 * everything below the waterline by construction.
 *
 * Takes `uDz` (unlike a first draft of this function, which dropped it):
 * `u` enters through an absolute-value road-suppression window — not a
 * squared one like `cliffMaskD`'s, so its chain-rule term is `sign(u)` rather
 * than `2u` — and that window is transitioning (`road.d ≠ 0`) throughout the
 * annulus `DUNE_ROAD_NEAR..DUNE_ROAD_FAR`. `olympicSample` only applies
 * `corridorD` for `|u| < ROAD_CORRIDOR_HALF`, and `DUNE_ROAD_NEAR ==
 * ROAD_CORRIDOR_HALF`, so that whole annulus sits outside the corridor with
 * nothing else to correct the approximation — the term is required, not an
 * acceptable simplification.
 */
export function duneD(
  seed: number,
  x: number,
  z: number,
  u: number,
  uDz: number,
  base: TerrainSample,
): TerrainSample {
  if (!duneInto(seed, x, z, u, uDz, base.h, base.dx, base.dz)) return base;
  return { h: DUNED.h, dx: DUNED.dx, dz: DUNED.dz };
}

/** Where `duneInto` leaves its answer when it returns true; read by number, at once. */
const DUNED: TerrainSample = { h: 0, dx: 0, dz: 0 };

/**
 * `duneD` on the base's three numbers (`bh`, `bdx`, `bdz`). Returns false, writing nothing, where the
 * base stands as it is; true after writing `DUNED`.
 */
function duneInto(
  seed: number,
  x: number,
  z: number,
  u: number,
  uDz: number,
  bh: number,
  bdx: number,
  bdz: number,
): boolean {
  const absU = u < 0 ? -u : u;
  const signU = u < 0 ? -1 : 1;
  smootherstepInto(DUNE_ROAD_NEAR, DUNE_ROAD_FAR, absU);
  const roadV = STEP.v;
  const roadD = STEP.d;
  if (roadV === 0) return false;
  // d(road.v)/d(x,z), through |u|: ∂|u|/∂x = sign(u), ∂|u|/∂z = sign(u)·uDz.
  const roadDx = roadD * signU;
  const roadDz = roadD * signU * uDz;

  // Altitude window: rise over [IN_LO, IN_HI], fall over [OUT_LO, OUT_HI].
  smootherstepInto(DUNE_ALT_IN_LO, DUNE_ALT_IN_HI, bh);
  const riseV = STEP.v;
  const riseD = STEP.d;
  smootherstepInto(DUNE_ALT_OUT_LO, DUNE_ALT_OUT_HI, bh);
  const fallV = STEP.v;
  const fallD = STEP.d;
  const w = riseV * (1 - fallV);
  if (w === 0) return false;
  // d(window)/d(base.h)
  const wDh = riseD * (1 - fallV) - riseV * fallD;

  fbm2dInto(x / DUNE_WAVELENGTH_X, z / DUNE_WAVELENGTH_Z, seed ^ DUNE_SALT, DUNE_OCTAVES);
  const fV = NOISE.v;
  const fDx = NOISE.dx;
  const fDz = NOISE.dz;
  // fbm2d is already zero-centred — it sums gradientNoise2 and is normalized
  // to [-1, 1] (field.ts:218), unlike fbm2 (sums valueNoise2, [0, 1]). Halving
  // it gives exactly the [-0.5, 0.5] this field wants, so dunes cut troughs as
  // well as raising crests without an additive re-centring term.
  const v = 0.5 * fV;
  const a = DUNE_AMPLITUDE * roadV;
  const aDx = DUNE_AMPLITUDE * roadDx;
  const aDz = DUNE_AMPLITUDE * roadDz;

  // Δh = a(u)·w(base.h)·v(x, z) — the DUNE'S CONTRIBUTION, added to base.h
  // below, not the height itself. All three factors' gradients are live:
  // the road window's through u, the altitude window's through base.h, and
  // the noise field's own. Same product-rule shape as the sea-stack block
  // above, with one more live factor. v = 0.5·f.v, so ∂v/∂x = 0.5·f.dx /
  // DUNE_WAVELENGTH_X and likewise for z.
  DUNED.h = bh + a * w * v;
  DUNED.dx = bdx + aDx * w * v + a * wDh * bdx * v + a * (w * (0.5 * fDx)) / DUNE_WAVELENGTH_X;
  DUNED.dz = bdz + aDz * w * v + a * wDh * bdz * v + a * (w * (0.5 * fDz)) / DUNE_WAVELENGTH_Z;
  return true;
}

/**
 * Signed coast distance for the variant registry — the same `d` that
 * `coastFrame` derives (`x − coastlineX`), duplicated as two lines rather
 * than calling `coastFrame` and discarding the rest: `coastFrame` also
 * computes `dDz`, `blendEnd` and `blendEndDz`, none of which this needs, so
 * sharing would mean carrying an unused wider return shape here.
 */
function signedCoastDistance(seed: number, x: number, z: number): number {
  // The kept frame's `coastlineX` is this same expression: served from it for the very same (seed, z).
  if (sameKey(KEPT.seed, seed) && sameKey(KEPT.z, z)) return x - KEPT.coastlineX;
  fbm2dInto(WARP_LINE_X, z / COAST_WARP_WAVELENGTH, seed ^ COAST_WARP_SALT, COAST_WARP_OCTAVES);
  return x - (COAST_X + COAST_WARP_AMPLITUDE * NOISE.v);
}

/** Where `olympicBaseFrom` leaves its answer; read by number, at once. */
const BASE: TerrainSample = { h: 0, dx: 0, dz: 0 };

/** The pre-road field: shore profile + stacks + dense blend, left in `BASE`. Extracted
 * unchanged from the old olympicSample so its arithmetic is untouched —
 * the montane-family snapshots and the outside-corridor bit-identity test
 * both pin this. */
function olympicBaseFrom(
  seed: number, x: number, z: number,
  d: number, dDz: number, blendEnd: number, blendEndDz: number,
): void {
  // Short-circuit: inland of the window, dense bit-identically.
  if (d >= blendEnd) {
    denseSampleInto(seed, x, z);
    BASE.h = MONTANE_OUT.h;
    BASE.dx = MONTANE_OUT.dx;
    BASE.dz = MONTANE_OUT.dz;
    return;
  }

  shoreProfileInto(d);
  const shoreV = PROFILE.v;
  const shoreDd = PROFILE.dd;

  stackBandInto(seed, x, z, d, dDz);
  const baseH = shoreV + BAND.v;
  const baseDx = shoreDd + BAND.dx;
  const baseDz = shoreDd * dDz + BAND.dz;

  const span = blendEnd - BLEND_START;
  const t = (d - BLEND_START) / span;
  if (t <= 0) {
    BASE.h = baseH;
    BASE.dx = baseDx;
    BASE.dz = baseDz;
    return;
  }

  // Blend region: quintic smootherstep of t, whose z-derivative carries both
  // the coastline's movement and the window's own z-dependence:
  //   ∂t/∂x = 1/span,  ∂t/∂z = (dDz·span − (d − BLEND_START)·blendEndDz)/span².
  denseSampleInto(seed, x, z);
  const mH = MONTANE_OUT.h;
  const mDx = MONTANE_OUT.dx;
  const mDz = MONTANE_OUT.dz;
  const s = t * t * t * (t * (t * 6 - 15) + 10);
  const sDt = 30 * t * t * (t - 1) * (t - 1);
  const tDx = 1 / span;
  const tDz = (dDz * span - (d - BLEND_START) * blendEndDz) / (span * span);
  BASE.h = baseH + s * (mH - baseH);
  BASE.dx = baseDx + s * (mDx - baseDx) + sDt * tDx * (mH - baseH);
  BASE.dz = baseDz + s * (mDz - baseDz) + sDt * tDz * (mH - baseH);
}

/**
 * Where `coastFrame` leaves its answer. Asked again from inside the road's grade lattice while an outer
 * sample is still running, so a caller copies what it needs into locals before it calls anything else.
 */
const FRAME = {
  coastlineX: 0, dDz: 0, blendEnd: 0, blendEndDz: 0, roadBlendEnd: 0, roadBlendEndDz: 0,
};

/**
 * The coastline-warp preamble, left in `FRAME`: coast x, its z-derivative, and the blend
 * window's endpoint and z-derivative — TWO of the latter. Shared by the
 * sample, the pre-road base export, and the road lattice so all three see the
 * same warp.
 *
 * `blendEnd` is the APRONED window: inside
 * the trail's z-window it is pulled out to APRON_BLEND_END so the shore→montane
 * climb happens over ~500 m rather than a headland's 100. ONLY
 * `olympicBaseFrom`'s terrain blend may read it.
 *
 * `roadBlendEnd` is the headland/bay value the coast has always had, and EVERY
 * `roadOffsetD` caller reads it — the sample, the pre-trail sample, the pre-pad
 * sample, the road frame, the road distance, the centreline and the grade
 * lattice — because `roadOffsetD`'s coast offset is a FRACTION
 * (ROAD_WINDOW_FRACTION) of the blend window, so a window pulled out to 600 m
 * moves the highway itself inland with it.
 *
 * 2026-09-09: the apron shifted
 * the road 32–50 m inland inside its z-window (seed 24301 at z = 0:
 * −230 → −198) and put a 45° jog in the centreline across the window's fade at
 * z ≈ ±660 (|d roadCenterX / dz| up to 1.020, against 0.479 anywhere on the
 * pre-apron road itself — on the coast warp, well outside the apron's window).
 * The apron is a TERRAIN change; the highway is not part of it.
 * `apron.test.ts` pins the centreline bit-identical to the pre-apron formula
 * and holds its drift under 0.5, which is the control's own worst plus a
 * margin.
 */
function coastFrame(seed: number, z: number): void {
  // Coastline: 1-D fbm along z. fbm2d's derivatives are w.r.t. its own inputs,
  // so ∂/∂z of warp(z / λ) is warp.dz / λ.
  fbm2dInto(WARP_LINE_X, z / COAST_WARP_WAVELENGTH, seed ^ COAST_WARP_SALT, COAST_WARP_OCTAVES);
  const warpV = NOISE.v;
  const warpDz = NOISE.dz;
  const coastlineX = COAST_X + COAST_WARP_AMPLITUDE * warpV;
  const dDz = (-COAST_WARP_AMPLITUDE * warpDz) / COAST_WARP_WAVELENGTH; // ∂d/∂z; ∂d/∂x = 1

  // Blend window, narrowed on headlands: warp seaward ⇒ v < 0 ⇒
  // window toward BLEND_END_HEADLAND; deepest bay ⇒ v ≈ +1 ⇒ BLEND_END_BAY.
  const head = 0.5 + 0.5 * warpV;
  const headDz = (0.5 * warpDz) / COAST_WARP_WAVELENGTH;

  // The apron: inside the trail's z-window
  // the blend end is pulled out to APRON_BLEND_END so the shore→montane climb
  // happens over ~500 m rather than a headland's 100. Outside the window
  // this is the headland/bay value exactly (W = 0). Product rule through W(z).
  const b0 = BLEND_END_HEADLAND + (BLEND_END_BAY - BLEND_END_HEADLAND) * head;
  const b0Dz = (BLEND_END_BAY - BLEND_END_HEADLAND) * headDz;
  const blend = overlay === null ? undefined : overlay.blend;
  if (blend === undefined) {
    FRAME.coastlineX = coastlineX;
    FRAME.dDz = dDz;
    FRAME.blendEnd = b0;
    FRAME.blendEndDz = b0Dz;
    FRAME.roadBlendEnd = b0;
    FRAME.roadBlendEndDz = b0Dz;
    return;
  }
  // The place's own end, which may be the seed's (a bay drawn out further in one world than another).
  const end = typeof blend.end === "number" ? blend.end : blend.end(seed);
  const W = blend.windowD(z, seed);
  FRAME.coastlineX = coastlineX;
  FRAME.dDz = dDz;
  FRAME.blendEnd = b0 + (end - b0) * W.v;
  FRAME.blendEndDz = b0Dz * (1 - W.v) + (end - b0) * W.dz;
  FRAME.roadBlendEnd = b0;
  FRAME.roadBlendEndDz = b0Dz;
}

/** Whether two keys are the very same number, the sign of zero included; a not-a-number key is never the same. */
function sameKey(a: number, b: number): boolean {
  return a === b && (a !== 0 || 1 / a === 1 / b);
}

/**
 * The frame of the last `(seed, z)` worked out: the six numbers of `FRAME` and the two of `ROAD_OFFSET`, kept apart
 * from them, because the road's grade lattice works out other rows' frames from inside a sample and overwrites the
 * registers. Only `blendEnd` and `blendEndDz` depend on the registered place; `registerOlympic` forgets the copy.
 */
const KEPT = {
  seed: NaN, z: NaN,
  coastlineX: 0, dDz: 0, blendEnd: 0, blendEndDz: 0, roadBlendEnd: 0, roadBlendEndDz: 0, dr: 0, drDz: 0,
};
/** The grade line's height and slope at the last `(seed, z)` asked. */
const KEPT_GRADE = { seed: NaN, z: NaN, h: 0, dz: 0, raised: 0, rh: 0, rdz: 0 };
const ROW_COUNTS = { frames: 0, grades: 0, valleys: 0 };

/**
 * How many times the frame's arithmetic and the grade's have run since the module loaded: a row of points at one z
 * runs each at most once. `valleys` is how many valley records have been made: one for each valley asked for, whatever
 * the rows. For the tests; nothing else reads it.
 */
export function olympicRowCounts(): { frames: number; grades: number; valleys: number } {
  return { frames: ROW_COUNTS.frames, grades: ROW_COUNTS.grades, valleys: ROW_COUNTS.valleys };
}

/**
 * The coast's frame and the road's offset at (seed, z), left in `FRAME` and `ROAD_OFFSET` as `coastFrame` and
 * `roadOffsetInto` leave them, from the kept copy when the very same (seed, z) was the last worked out.
 */
function frameFor(seed: number, z: number): void {
  if (sameKey(KEPT.seed, seed) && sameKey(KEPT.z, z)) {
    FRAME.coastlineX = KEPT.coastlineX;
    FRAME.dDz = KEPT.dDz;
    FRAME.blendEnd = KEPT.blendEnd;
    FRAME.blendEndDz = KEPT.blendEndDz;
    FRAME.roadBlendEnd = KEPT.roadBlendEnd;
    FRAME.roadBlendEndDz = KEPT.roadBlendEndDz;
    ROAD_OFFSET.dr = KEPT.dr;
    ROAD_OFFSET.drDz = KEPT.drDz;
    return;
  }
  ROW_COUNTS.frames++;
  coastFrame(seed, z);
  roadOffsetInto(seed, z, BLEND_START, FRAME.roadBlendEnd, FRAME.roadBlendEndDz);
  KEPT.seed = seed;
  KEPT.z = z;
  KEPT.coastlineX = FRAME.coastlineX;
  KEPT.dDz = FRAME.dDz;
  KEPT.blendEnd = FRAME.blendEnd;
  KEPT.blendEndDz = FRAME.blendEndDz;
  KEPT.roadBlendEnd = FRAME.roadBlendEnd;
  KEPT.roadBlendEndDz = FRAME.roadBlendEndDz;
  KEPT.dr = ROAD_OFFSET.dr;
  KEPT.drDz = ROAD_OFFSET.drDz;
}

/**
 * The grade line at (seed, z), left in `GRADE` as `gradeSplineInto` leaves it, from the kept copy for the very same (seed, z). Over a valley's bridge
 * it is raised to the deck: the lattice's own line (the one the copy keeps) is read first, and never sees the valley.
 */
function gradeFor(seed: number, z: number): void {
  gradeForIn(seed, z, valleyNear(seed, z));
}

/**
 * `gradeFor` for a caller that holds the valley `valleyNear` answered for `z` (or null): the sample asks it for the grade twice (the pad's and the corridor's), and a valley's raise of the line is made once for the `(seed, z)`,
 * kept with the line (`KEPT_GRADE.raised`: 0 not made yet, 1 raised, 2 the line's own): a pure function of the line and the valley, which the same `(seed, z)` always has.
 */
function gradeForIn(seed: number, z: number, valley: Valley | null): void {
  if (sameKey(KEPT_GRADE.seed, seed) && sameKey(KEPT_GRADE.z, z)) {
    GRADE.h = KEPT_GRADE.h;
    GRADE.dz = KEPT_GRADE.dz;
  } else {
    ROW_COUNTS.grades++;
    // A lattice miss inside this asks other rows' frames; the grade it leaves is for this row alone.
    gradeSplineInto(latticeHFor(seed), z);
    KEPT_GRADE.seed = seed;
    KEPT_GRADE.z = z;
    KEPT_GRADE.h = GRADE.h;
    KEPT_GRADE.dz = GRADE.dz;
    KEPT_GRADE.raised = 0;
  }
  if (valley !== null) {
    if (KEPT_GRADE.raised === 0) {
      if (gradeRaiseInto(valley, z, GRADE.h, GRADE.dz)) {
        KEPT_GRADE.raised = 1;
        KEPT_GRADE.rh = RAISED.h;
        KEPT_GRADE.rdz = RAISED.dz;
      } else {
        KEPT_GRADE.raised = 2;
      }
    }
    if (KEPT_GRADE.raised === 1) {
      GRADE.h = KEPT_GRADE.rh;
      GRADE.dz = KEPT_GRADE.rdz;
    }
  }
}

/** The pre-road field, exported for census purposes and any future tooling
 * that needs terrain without the highway cut into it. */
export function olympicBaseSample(seed: number, x: number, z: number): TerrainSample {
  frameFor(seed, z);
  olympicBaseFrom(seed, x, z, x - FRAME.coastlineX, FRAME.dDz, FRAME.blendEnd, FRAME.blendEndDz);
  return { h: BASE.h, dx: BASE.dx, dz: BASE.dz };
}

/** Pre-road heights at road-centerline lattice points, memoized per seed.
 * Pure memoization of a pure function — bit-transparent, and the
 * query-order test pins that. Growth is one entry per ROAD_LATTICE (480 m)
 * of travelled z: negligible. Deliberately samples the pre-cliff field: at
 * the centerline u = 0, cliffD is the identity, so the lattice cannot see
 * cliffs by construction. */
const LATTICE_CACHE = new Map<number, Map<number, number>>();
/** The seed's lattice reader, made once: a sample asks for it at every point inside the corridor. */
const LATTICE_READERS = new Map<number, (i: number) => number>();

function latticeHFor(seed: number): (i: number) => number {
  const reader = LATTICE_READERS.get(seed);
  if (reader !== undefined) return reader;
  let perSeed = LATTICE_CACHE.get(seed);
  if (perSeed === undefined) {
    perSeed = new Map();
    LATTICE_CACHE.set(seed, perSeed);
  }
  const cache = perSeed;
  const made = (i: number): number => {
    let h = cache.get(i);
    if (h === undefined) {
      const z = i * ROAD_LATTICE;
      frameFor(seed, z);
      const coastlineX = FRAME.coastlineX;
      const frameDDz = FRAME.dDz;
      const blendEnd = FRAME.blendEnd;
      const blendEndDz = FRAME.blendEndDz;
      const dr = ROAD_OFFSET.dr;
      // The centerline point: x = coastlineX + dr, so x − coastlineX is dr
      // only up to the float rounding of that addition — consistent to
      // ~1 ulp (~4e-14 m measured), not bit-exactly. The independent-oracle
      // test below re-derives d as x − coastlineX and checks agreement with
      // a tolerance rather than toBe for exactly this reason.
      olympicBaseFrom(seed, coastlineX + dr, z, dr, frameDDz, blendEnd, blendEndDz);
      h = BASE.h;
      cache.set(i, h);
    }
    return h;
  };
  LATTICE_READERS.set(seed, made);
  return made;
}

/** The road's grade line height and z-slope at a given z. */
export function roadGradeAt(seed: number, z: number): { h: number; dz: number } {
  gradeFor(seed, z);
  return { h: GRADE.h, dz: GRADE.dz };
}

/** The road frame at a world point: signed offset u and its z-derivative. */
export function roadFrameAt(seed: number, x: number, z: number): { u: number; uDz: number } {
  frameFor(seed, z);
  const d = x - FRAME.coastlineX;
  const frameDDz = FRAME.dDz;
  return { u: d - ROAD_OFFSET.dr, uDz: frameDDz - ROAD_OFFSET.drDz };
}

/**
 * Where `coastStagesInto` leaves its answer: the road's frame at the point and the coast's ground there, as
 * numbers. Written by every call of it; read at once.
 */
const COAST = { u: 0, uDz: 0, d: 0, dDz: 0, blendEnd: 0, blendEndDz: 0, h: 0, dx: 0, dz: 0 };

/**
 * The coast's ground before any place is laid over it, with the road's frame it was made in, left in
 * `COAST`: the massif, the coast, the cliffs, the dunes and the cove.
 */
function coastStagesInto(seed: number, x: number, z: number): void {
  coastFrameInto(seed, x, z);
  coastGroundInto(seed, x, z);
}

/**
 * The coast's frame at (x, z) alone, left in `COAST` (`u`, `uDz`, `d`, `dDz`, `blendEnd`, `blendEndDz`): a row's one frame (`frameFor`) and the point's distances from it, no ground. A point a valley
 * covers entirely has its ground from the valley and asks the rest (`coastGroundInto`) only where the valley needs it.
 */
function coastFrameInto(seed: number, x: number, z: number): void {
  frameFor(seed, z);
  const d = x - FRAME.coastlineX;
  COAST.u = d - ROAD_OFFSET.dr;
  COAST.uDz = FRAME.dDz - ROAD_OFFSET.drDz;
  COAST.d = d;
  COAST.dDz = FRAME.dDz;
  COAST.blendEnd = FRAME.blendEnd;
  COAST.blendEndDz = FRAME.blendEndDz;
}

/** The coast's ground at (x, z) from the frame `coastFrameInto` left in `COAST` (its `h`, `dx`, `dz` written): the massif, the cliffs, the dunes and the cove. */
function coastGroundInto(seed: number, x: number, z: number): void {
  const frameDDz = COAST.dDz;
  const blendEnd = COAST.blendEnd;
  const blendEndDz = COAST.blendEndDz;
  const d = COAST.d;
  const u = COAST.u;
  const uDz = COAST.uDz;
  olympicBaseFrom(seed, x, z, d, frameDDz, blendEnd, blendEndDz);
  const baseH = BASE.h;
  const baseDx = BASE.dx;
  const baseDz = BASE.dz;
  // Cliff bands sit between the pre-road field and the corridor: the road
  // then cuts through cliffed ground, and the
  // mask's road suppression keeps the corridor and grade lattice untouched
  // (cliffD is the identity for |u| ≤ CLIFF_ROAD_NEAR = ROAD_CORRIDOR_HALF).
  const keep = overlay === null || overlay.cliffKeepD === undefined ? UNIT_KEEP : overlay.cliffKeepD(u, uDz, z, seed);
  let h = baseH;
  let dx = baseDx;
  let dz = baseDz;
  if (cliffInto(seed, x, z, u, uDz, baseH, baseDx, baseDz, keep)) {
    h = CLIFFED.h;
    dx = CLIFFED.dx;
    dz = CLIFFED.dz;
  }
  // Dunes AFTER cliffs so cliffD reads the exact base it read before this
  // feature existed (its own early-out is base.h < 12, and the dune window is
  // cold above 8, so the two are disjoint either way — this ordering just
  // makes that bit-exact rather than merely true). BEFORE the corridor, so
  // road earthworks still flatten whatever dunes would have been there.
  //
  // This placement does NOT keep dune noise off the grade spline — an
  // earlier version of this comment claimed it did; that was wrong. The
  // spline is immune independent of where duneD is called: latticeHFor
  // samples exactly the road centerline (u = 0), and DUNE_ROAD_NEAR ==
  // ROAD_CORRIDOR_HALF, so duneD's own road-suppression window is already
  // stone cold at u = 0, whatever the call site. See the "keeps duneD out
  // of olympicBaseFrom" guard in olympic.test.ts: it checks the call site
  // textually rather than numerically for exactly this reason — moving
  // duneD into olympicBaseFrom leaves every lattice point in that test's
  // sweep numerically unchanged.
  if (duneInto(seed, x, z, u, uDz, h, dx, dz)) {
    h = DUNED.h;
    dx = DUNED.dx;
    dz = DUNED.dz;
  }
  if (coveInto(seed, x, z, d, frameDDz, u, uDz, h, dx, dz)) {
    h = COVED.h;
    dx = COVED.dx;
    dz = COVED.dz;
  }
  // The place's `cliffKeepD` above may read the coast itself (a town plans itself on its first call, from the coast's ground a kilometre off the road), and that works `COAST` out for another
  // point. The frame this point was asked in is put back with its ground, so that what reads `COAST` next (`beachOverInto`, the sample's `u`) has this point's whole record: six stores a sample.
  COAST.u = u;
  COAST.uDz = uDz;
  COAST.d = d;
  COAST.dDz = frameDDz;
  COAST.blendEnd = blendEnd;
  COAST.blendEndDz = blendEndDz;
  COAST.h = h;
  COAST.dx = dx;
  COAST.dz = dz;
}

/**
 * The coast's ground before any place is laid over it, with the road's frame it was made in:
 * the massif, the coast, the cliffs, the dunes and the cove. What a place plans itself on,
 * before it has a shape of its own to lay.
 */
export function coastGround(seed: number, x: number, z: number): { u: number; uDz: number; ground: TerrainSample } {
  coastStagesInto(seed, x, z);
  return { u: COAST.u, uDz: COAST.uDz, ground: { h: COAST.h, dx: COAST.dx, dz: COAST.dz } };
}

/** `ground` with the road's corridor cut through it, as the last stage of the coast's ground cuts it. */
export function roadCorridorOverD(seed: number, z: number, u: number, uDz: number, ground: TerrainSample): TerrainSample {
  const valley = valleyNear(seed, z);
  if (!corridorOver(seed, valley, z, u, uDz, ground.h, ground.dx, ground.dz)) return ground;
  return { h: CORRIDOR.h, dx: CORRIDOR.dx, dz: CORRIDOR.dz };
}

/** The made-feature mask hook: samples the composed field itself only
 * when the caller doesn't already hold the ground height at (x, z) — the
 * peak's treeline is a height, not a radius, so `featureMaskAt` needs it, but
 * a caller that already sampled the ground should not
 * pay for a second `olympicSample`. */
const WATER_BODIES_CACHE = new Map<number, readonly WaterBodySource[]>();
/** The sea, then the lakes of the place laid over the coast. A pure function of the seed, so
 * a per-seed cache is bit-transparent. */
function waterBodiesHook(seed: number): readonly WaterBodySource[] {
  let bodies = WATER_BODIES_CACHE.get(seed);
  if (bodies === undefined) {
    const list: WaterBodySource[] = [{ kind: "sea", level: SEA_LEVEL }];
    if (overlay !== null && overlay.lakes !== undefined) list.push(...overlay.lakes(seed));
    bodies = list;
    WATER_BODIES_CACHE.set(seed, bodies);
  }
  return bodies;
}

function featureMaskOf(place: CoastOverlay): TerrainVariant["featureMask"] {
  const mask = place.featureMask;
  if (mask === undefined) return undefined;
  return (seed: number, x: number, z: number, h?: number): FeatureMask => mask(seed, x, z, h ?? olympicSample(seed, x, z).h);
}

/**
 * What the valley is at (x, z), for the paint and the growth (`TerrainVariant.valleyLook`): the record of the valley that reaches the point, with the coast's own distance read from the coast's frame as
 * `valleyGroundOver` does it. The paint and the masks are asked outside the sample, never from inside it, so the valley's record may be made here. Null where none reaches. Read at once.
 */
function valleyLookHook(seed: number, x: number, z: number): typeof LOOK | null {
  // The shore's strip, the water's paint and the feature mask ask of one place one after another: the last answer is kept (a pure function of the seed and the place, so bit-transparent).
  if (sameKey(LOOKED.seed, seed) && LOOKED.x === x && LOOKED.z === z && LOOKED.stamp === LOOK_STAMP.n) return LOOKED.hit ? LOOK : null;
  LOOKED.seed = seed;
  LOOKED.x = x;
  LOOKED.z = z;
  LOOKED.hit = false;
  LOOKED.stamp = LOOK_STAMP.n;
  const valley = valleyNear(seed, z);
  if (valley === null) return null;
  frameFor(seed, z);
  LOOKED.hit = lookInto(valley, x, z, x - FRAME.coastlineX);
  LOOKED.stamp = LOOK_STAMP.n;
  return LOOKED.hit ? LOOK : null;
}
/** The place `valleyLookHook` answered last, and whether a valley reached it. */
const LOOKED = { seed: NaN, x: NaN, z: NaN, hit: false, stamp: -1 };

/**
 * `TerrainVariant.riverLevel` where valleys are on: the level of the river's water at a place in the corridor of the river of the valley that reaches it, or null. The valley's record is asked first (every entry that goes on to
 * read a register does), and the river's own work writes `PRO`, `STEP` and `NOISE`, never the coast's registers: so it is asked outside a sample, as the walker's and a car's wading are.
 */
function riverLevelHook(seed: number, x: number, z: number): number | null {
  const valley = valleyNear(seed, z);
  if (valley === null) return null;
  return riverPointInto(valley, x, z) ? RIVER_POINT.level : null;
}

export type { RiverReach };

/** What the river is at a place in its corridor (`riverAt`): its level, the water's depth over the ground there (0 where the ground is over the level: the bank's margin), and the rest of `RIVER_POINT`. */
export type RiverAt = { k: number; level: number; depth: number; flow: number; slack: number; riffle: number; pool: number; reach: number; kind: number };
const RIVER_AT: RiverAt = { k: 0, level: 0, depth: 0, flow: -1, slack: 1, riffle: 0, pool: 0, reach: 0, kind: 0 };

/**
 * The river at (x, z): null outside every river's corridor (the cut and 10 m beyond it) and where the registered place has no valleys; otherwise a record (the same object each time: read it at once) with the level, the depth of the water over the ground
 * there, the flow along x (+1 inland-draining, -1 toward the sea), how slack the water is (0 following the bed, 1 sea's or a slough's), the riffle's and the pool's shares and the reach's number and kind. Asked outside a sample (it takes one).
 */
export function riverAt(seed: number, x: number, z: number): RiverAt | null {
  const valley = valleyNear(seed, z);
  if (valley === null || !riverPointInto(valley, x, z)) return null;
  const level = RIVER_POINT.level;
  RIVER_AT.k = valley.k;
  RIVER_AT.level = level;
  RIVER_AT.flow = RIVER_POINT.flow;
  RIVER_AT.slack = RIVER_POINT.slack;
  RIVER_AT.riffle = RIVER_POINT.riffle;
  RIVER_AT.pool = RIVER_POINT.pool;
  RIVER_AT.reach = RIVER_POINT.reach;
  RIVER_AT.kind = RIVER_POINT.kind;
  const h = olympicSample(seed, x, z).h;
  RIVER_AT.depth = level > h ? level - h : 0;
  return RIVER_AT;
}

/** Whether the river's water stands over the sea's at (x, z): inside a river's corridor with its level over 5 cm. The sea yields to the river there. */
export function riverOwnsSea(seed: number, x: number, z: number): boolean {
  const valley = valleyNear(seed, z);
  return valley !== null && riverPointInto(valley, x, z) && RIVER_POINT.level > 0.05;
}

/** The reaches of valley `k`'s river that meet `[s0, s1]`, in metres inland of its coast line, in order; none where the registered place has no valleys. For maps and sound. */
export function riverReaches(seed: number, k: number, s0: number, s1: number): RiverReach[] {
  const options = valleyOptions;
  if (options === null) return [];
  return riverReachesIn(valleyRecord(seed, k, options), s0, s1);
}

/**
 * The river of valley `k` along its centre line at world `x` (`RIVER_PROFILE`, read at once: the centre's z and slope, the level and the bed with their slopes, the bed's half-width, each bank's run, 1 in k and gravel bar, the riffle's and
 * the pool's shares, the depth, the flow, the reach and the foam's age), or null where there is none (short of 320 m before the head of tide) or the place has no valleys. For a ribbon.
 */
export function riverProfileAt(seed: number, k: number, x: number): typeof RIVER_PROFILE | null {
  const options = valleyOptions;
  if (options === null) return null;
  const valley = valleyRecord(seed, k, options);
  return riverProfileInto(valley, x - valley.cx) ? RIVER_PROFILE : null;
}

/**
 * The estuary of valley `k` at one world `x`, as the ribbon's section is made of it (`estuaryProfileInto`), for a game to lay a quay line on the water's edge.
 * `axisZ` and `axisDz` the valley's axis z and slope, `floor` the floor's height, `level` the water's (the sea's: 0), `basin` and `channel` the weights of the basin's and the dredged channel's carves (0 to 1),
 * `river` the river's window (0 below the head of tide). On each bank (P the +z side, M the -z): `basinHalf` the basin's flat half-width (m from the axis; 0 where the basin is not carved), `channelFlat` and
 * `channelHalf` the channel's flat and its whole reach (0 where it is not carved). The carves rise over `BASIN_RUN` m beyond the basin's flat and over the rest of the channel's reach, so the waterline lies
 * between `wet` (water inside it, whatever the bank's relief: the larger of the basin's flat and the channel's flat) and `dry` (none beyond it: the larger of the basin's flat plus `basinRun` and the channel's reach).
 * `narrowsX` and `headX` are the world x of the narrows (the highway's) and of the head of tide, `x` the station. Read at once.
 */
export type EstuaryAt = {
  x: number; k: number; axisZ: number; axisDz: number; floor: number; level: number; basin: number; channel: number; river: number; basinRun: number;
  basinHalfP: number; basinHalfM: number; channelFlatP: number; channelFlatM: number; channelHalfP: number; channelHalfM: number;
  wetP: number; wetM: number; dryP: number; dryM: number; narrowsX: number; headX: number;
};
const ESTUARY_AT: EstuaryAt = {
  x: 0, k: 0, axisZ: 0, axisDz: 0, floor: 0, level: SEA_LEVEL, basin: 0, channel: 0, river: 0, basinRun: BASIN_RUN,
  basinHalfP: 0, basinHalfM: 0, channelFlatP: 0, channelFlatM: 0, channelHalfP: 0, channelHalfM: 0,
  wetP: 0, wetM: 0, dryP: 0, dryM: 0, narrowsX: 0, headX: 0,
};

/**
 * The estuary of valley `k` at world `x` (`EstuaryAt`), or null seaward of the coast line's channel (`CHANNEL_SEA` m out) or where the registered place has no valleys; the same record each time, read at once.
 * What `riverProfileAt` is for the river: the numbers the ribbon's water and the sea's yielding are made of, so that a quay line follows the ribbon's waterline.
 */
export function estuaryProfileAt(seed: number, k: number, x: number): EstuaryAt | null {
  const options = valleyOptions;
  if (options === null) return null;
  const valley = valleyRecord(seed, k, options);
  if (!estuaryProfileInto(valley, x - valley.cx)) return null;
  const e = ESTUARY_AT;
  e.x = x;
  e.k = k;
  e.axisZ = ESTUARY.a;
  e.axisDz = ESTUARY.aD;
  e.floor = ESTUARY.fl;
  e.basin = ESTUARY.basin;
  e.channel = ESTUARY.chan;
  e.river = ESTUARY.river;
  const hasBasin = ESTUARY.basin > 0;
  const hasChannel = ESTUARY.chan > 0;
  e.basinHalfP = hasBasin ? ESTUARY.wbP : 0;
  e.basinHalfM = hasBasin ? ESTUARY.wbM : 0;
  e.channelFlatP = hasChannel ? CHANNEL_FLAT * ESTUARY.kcP : 0;
  e.channelFlatM = hasChannel ? CHANNEL_FLAT * ESTUARY.kcM : 0;
  e.channelHalfP = hasChannel ? CHANNEL_REACH * ESTUARY.kcP : 0;
  e.channelHalfM = hasChannel ? CHANNEL_REACH * ESTUARY.kcM : 0;
  e.wetP = e.basinHalfP > e.channelFlatP ? e.basinHalfP : e.channelFlatP;
  e.wetM = e.basinHalfM > e.channelFlatM ? e.basinHalfM : e.channelFlatM;
  const outerP = hasBasin ? e.basinHalfP + BASIN_RUN : 0;
  const outerM = hasBasin ? e.basinHalfM + BASIN_RUN : 0;
  e.dryP = outerP > e.channelHalfP ? outerP : e.channelHalfP;
  e.dryM = outerM > e.channelHalfM ? outerM : e.channelHalfM;
  e.narrowsX = valley.cx + valley.sb;
  e.headX = valley.cx + valley.sb + valley.le;
  return e;
}

/** `TerrainVariant.river` where valleys are on: what a ribbon is made from. */
const RIVER_HOOKS: RiverHooks = {
  valleyAt(seed, z) {
    return valleyIndexOf(z, (valleyOptions as ResolvedValleys).spacing);
  },
  valley(seed, k) {
    const v = valleyRecord(seed, k, valleyOptions as ResolvedValleys);
    return { k, cx: v.cx, z: v.Z, sb: v.sb, le: v.le, harbour: v.harbour, side: v.side };
  },
  station(seed, k, x) {
    const v = valleyRecord(seed, k, valleyOptions as ResolvedValleys);
    return riverProfileInto(v, x - v.cx) ? RIVER_PROFILE : null;
  },
  estuary(seed, k, x) {
    const v = valleyRecord(seed, k, valleyOptions as ResolvedValleys);
    return estuaryProfileInto(v, x - v.cx) ? ESTUARY : null;
  },
  edge(seed, k, x, z) {
    return riverEdgeAt(valleyRecord(seed, k, valleyOptions as ResolvedValleys), x, z);
  },
};

/** The lift the valley's floor gives the shore's rules (`TerrainVariant.valleyStrip`). */
const VALLEY_STRIP: NonNullable<TerrainVariant["valleyStrip"]> = {
  lift: LOOK_LIFT,
  at(seed: number, x: number, z: number, h: number): number {
    if (valleyLookHook(seed, x, z) === null) return 0;
    lookMaskInto(seed, x, z, h);
    return LOOK_MASK.strip;
  },
};

/** The strip of alder along the river at a place (`TerrainVariant.valleyAlder`). */
function valleyAlderHook(seed: number, x: number, z: number, h: number): number {
  if (valleyLookHook(seed, x, z) === null) return 0;
  lookMaskInto(seed, x, z, h);
  return LOOK_MASK.alder;
}

/** The place's feature mask with the valley's laid over it: its trees and ground cover thinned or let stand by the floor, the river's cut and its alder strip, `bare` where the cut is. Where no valley reaches, the place's own. */
function withValleyMask(place: CoastOverlay): NonNullable<TerrainVariant["featureMask"]> {
  const inner = featureMaskOf(place);
  return (seed: number, x: number, z: number, h?: number): FeatureMask => {
    const base = inner === undefined ? NO_FEATURE_MASK : inner(seed, x, z, h);
    if (valleyLookHook(seed, x, z) === null) return base;
    lookMaskInto(seed, x, z, h ?? olympicSample(seed, x, z).h);
    return { tree: base.tree * LOOK_MASK.tree, clutter: base.clutter * LOOK_MASK.clutter, meadow: base.meadow, bare: base.bare > LOOK_MASK.bare ? base.bare : LOOK_MASK.bare, ...(base.loose === undefined ? {} : { loose: base.loose }), ...(LOOK_MASK.drift > 0 ? { drift: LOOK_MASK.drift } : {}), ...(LOOK_MASK.boulder > 0 ? { boulder: LOOK_MASK.boulder } : {}) };
  };
}

/**
 * Where `groundBeforeValleyInto` leaves its answer: the coast's ground with the beach's own relief laid on it
 * where a place asked for one, the ground a valley's stage and then the place's `shapeD` are laid over. The road's
 * frame it was made in is in `COAST`.
 */
const PRE = { h: 0, dx: 0, dz: 0 };

/**
 * The coast's ground as `olympicSample` has it before the place's shape and the road's corridor: the massif, the
 * coast, the cliffs, the dunes and the cove (`coastStagesInto`), then the beach's relief where a place asked for it.
 * Left in `PRE`, with the frame in `COAST`. A valley's span search and a game's `valleyGroundOver` ask for exactly this.
 */
function groundBeforeValleyInto(seed: number, x: number, z: number): void {
  coastStagesInto(seed, x, z);
  beachOverInto(seed, z);
}

/** The beach's own relief laid on the ground `COAST` holds (where a place asked for it), left in `PRE`: the second half of `groundBeforeValleyInto`. */
function beachOverInto(seed: number, z: number): void {
  const u = COAST.u;
  const uDz = COAST.uDz;
  const cH = COAST.h;
  const cDx = COAST.dx;
  const cDz = COAST.dz;
  let sH = cH;
  let sDx = cDx;
  let sDz = cDz;
  // A place that asked for its beach's own relief: laid on the coast's ground (the road's corridor and the
  // ground under the sea or above the sand untouched) before the place's own ground and the road's cut.
  if (beachShape > 0 && cH > SHAPE_LO && cH < SHAPE_HI) {
    const cove = coveFor(seed);
    coveWeightInto(cove, z, u, uDz);
    bayMaskInto(COAST.blendEnd, COAST.blendEndDz, z, (cove.heads[0] as Headland).z, (cove.heads[1] as Headland).z);
    if (beachShapeInto(seed, z, COAST.d, COAST.dDz, u, uDz, cH, cDx, cDz, WEIGHT.v, WEIGHT.dx, WEIGHT.dz, BAY.v, BAY.dz, beachShape)) {
      sH = SHAPED.h;
      sDx = SHAPED.dx;
      sDz = SHAPED.dz;
    }
  }
  PRE.h = sH;
  PRE.dx = sDx;
  PRE.dz = sDz;
}

/**
 * The coast's ground at (x, z) as the sample has it before a valley and the place's shape (`groundBeforeValleyInto`): the massif, the coast, the cliffs, the dunes, the cove and the
 * beach's own relief where a place asked for it. For the tests, which hold it equal, on the highway's centre line, to `olympicBaseSample`.
 */
export function groundBeforeValleyAt(seed: number, x: number, z: number): TerrainSample {
  valleyNear(seed, z);
  groundBeforeValleyInto(seed, x, z);
  return { h: PRE.h, dx: PRE.dx, dz: PRE.dz };
}

/**
 * The road's corridor laid over a ground (`h`, `dx`, `dz`) at `z` in the road's frame (`u`, `uDz`): false, writing nothing, where the ground stands as it is
 * (outside the corridor); true after writing `CORRIDOR`. The grade it cuts to is the one `gradeFor` gives, so the last stage of a sample and `roadCorridorOverD`
 * cut alike. Over a valley's bridge (`valley`, asked by the caller before it read any register) the corridor's fill is taken away: the ground under the deck is the channel's.
 */
function corridorOver(seed: number, valley: Valley | null, z: number, u: number, uDz: number, h: number, dx: number, dz: number): boolean {
  if (Math.abs(u) >= ROAD_CORRIDOR_HALF) return false;
  gradeForIn(seed, z, valley);
  if (!corridorInto(u, uDz, GRADE.h, GRADE.dz, h, dx, dz)) return false;
  if (valley !== null && fillRemovalInto(valley, z, CORRIDOR.h, CORRIDOR.dx, CORRIDOR.dz, h, dx, dz)) {
    CORRIDOR.h = UNFILLED.h;
    CORRIDOR.dx = UNFILLED.dx;
    CORRIDOR.dz = UNFILLED.dz;
  }
  return true;
}

/** The valleys made, per seed and index: pure functions of the seed and the place, so a cache is bit-transparent. A place registers once a thread. */
const VALLEY_RECORDS = new Map<number, Map<number, Valley>>();
/** The valley index asked for last (with its mouth's z and, once a point has been inside its reach, its record), and the answer for the last `(seed, z)`: a row of points at one z asks once. */
const NEAR = { seed: NaN, z: NaN, rec: null as Valley | null, kSeed: NaN, k: NaN, kZ: 0, kRec: null as Valley | null, gapSeed: NaN, gapLo: 0, gapHi: 0, inLo: 0, inHi: 0 };

/** The valley being made, by seed and index: a record asked for again while it is being made means a hook of the place reached the sample. */
const BUILDING = { seed: NaN, k: NaN };

/**
 * The coast's ground on the coast highway's centre line at `z`, left in `BASE`, and the coast distance (`d`) and its slope with it in `HIGHWAY_D`:
 * the coast's base only. On the centre line the cliffs do nothing (the corridor's own width keeps them off), the dunes are faded out, the cove's weight is
 * 0 and the beach's relief is skipped, so the ground before a valley there IS the base (the tests hold it equal to `groundBeforeValleyInto`'s to the bit), and
 * no stage that calls a place's `cliffKeepD` is run.
 */
const HIGHWAY_D = { x: 0, d: 0, dDz: 0 };
function baseOnHighwayInto(seed: number, z: number): void {
  const x = roadCenterX(seed, z);
  frameFor(seed, z);
  const d = x - FRAME.coastlineX;
  const dDz = FRAME.dDz;
  olympicBaseFrom(seed, x, z, d, dDz, FRAME.blendEnd, FRAME.blendEndDz);
  HIGHWAY_D.x = x;
  HIGHWAY_D.d = d;
  HIGHWAY_D.dDz = dDz;
}

/**
 * Valley `k` of `seed`, made on first asking from the coast's own numbers at its mouth: where the coast line and the highway stand there.
 * It works other rows' frames out and so overwrites `FRAME` and `ROAD_OFFSET`: asked only from `valleyNear`, which every entry that goes on
 * to read or write a register asks first. The kept frame (`KEPT`) is the last `(seed, z)` worked out through `frameFor` and is not touched here.
 */
function valleyRecord(seed: number, k: number, options: ResolvedValleys): Valley {
  let perSeed = VALLEY_RECORDS.get(seed);
  if (perSeed === undefined) {
    perSeed = new Map();
    VALLEY_RECORDS.set(seed, perSeed);
  }
  const made = perSeed.get(k);
  if (made !== undefined) return made;
  if (sameKey(BUILDING.seed, seed) && BUILDING.k === k) {
    throw new Error(
      `valley ${k} of seed ${seed} was asked for while it was being made: a hook of the place (blend.windowD, blend.end, cliffKeepD, shapeD) reached the ground, the grade or the corridor ` +
      "at a z inside the valley's reach, from the frame the valley is made from. Hooks may not ask the coast for the ground, the grade or the corridor.",
    );
  }
  ROW_COUNTS.valleys++;
  BUILDING.seed = seed;
  BUILDING.k = k;
  try {
    const z = valleyZOf(seed, k, coveFor(seed).z0, options);
    coastFrame(seed, z);
    const cx = FRAME.coastlineX;
    roadOffsetInto(seed, z, BLEND_START, FRAME.roadBlendEnd, FRAME.roadBlendEndDz);
    const valley = makeValley(seed, k, z, cx, ROAD_OFFSET.dr, options);
    // The bridge's span, from the ground along the highway: the valley laid over the coast's base, before the highway's own earthworks. It does not
    // read the raised grade, which is made from it, and no stage that calls a place's hook. It overwrites every register, as the rest of this function does.
    valley.span = findSpan(valley, (zz) => {
      baseOnHighwayInto(seed, zz);
      // Where the valley does not reach, the span ends: there the highway runs on the coast's own ground.
      return valleyInto(valley, HIGHWAY_D.x, zz, HIGHWAY_D.d, HIGHWAY_D.dDz, BASE.h, BASE.dx, BASE.dz) ? VALLEYED.h : Infinity;
    });
    perSeed.set(k, valley);
    // Where the road inland leaves the highway: its x and its raised grade at each end of the span (the record is found, now it is kept, by the grade's own ask).
    const made = valley.span;
    made.xA = roadCenterX(seed, made.zA);
    made.xB = roadCenterX(seed, made.zB);
    gradeFor(seed, made.zA);
    made.gradeA = GRADE.h;
    gradeFor(seed, made.zB);
    made.gradeB = GRADE.h;
    return valley;
  } finally {
    BUILDING.seed = NaN;
    BUILDING.k = NaN;
  }
}

/**
 * The valley whose reach holds `z`, or null. Every entry point that goes on to read or write a register asks it
 * FIRST (a valley's record is built from other rows' frames, which overwrite the registers); a coast with no valleys
 * has none, and pays one test. Far from every valley it is one division, a rounding and a comparison, and no record is made:
 * a valley is made the first time a point is inside its reach.
 */
function valleyNear(seed: number, z: number): Valley | null {
  const options = valleyOptions;
  if (options === null) return null;
  // Between two valleys' reaches (the stretch of z the last miss was in, a metre inside each bound): none, by two comparisons.
  if (z > NEAR.gapLo && z < NEAR.gapHi && NEAR.gapSeed === seed) return null;
  // Inside the reach of the valley made last (a metre in from its edges): that valley.
  if (z > NEAR.inLo && z < NEAR.inHi && NEAR.kSeed === seed) return NEAR.kRec;
  if (sameKey(NEAR.seed, seed) && sameKey(NEAR.z, z)) return NEAR.rec;
  const k = valleyIndexOf(z, options.spacing);
  if (!sameKey(NEAR.kSeed, seed) || NEAR.k !== k) {
    NEAR.kZ = valleyZOf(seed, k, coveFor(seed).z0, options);
    NEAR.kSeed = seed;
    NEAR.k = k;
    NEAR.kRec = null;
    NEAR.inLo = 0;
    NEAR.inHi = 0;
  }
  let near: Valley | null = null;
  if (Math.abs(z - NEAR.kZ) < options.reach) {
    if (NEAR.kRec === null) NEAR.kRec = valleyRecord(seed, k, options);
    near = NEAR.kRec;
    NEAR.inLo = NEAR.kZ - options.reach + 1;
    NEAR.inHi = NEAR.kZ + options.reach - 1;
  } else {
    // Outside this valley's reach and still in the cell it is the nearest valley of: the part of the cell beyond the reach on z's side, a metre in from the reach's edge and the cell's.
    NEAR.gapSeed = seed;
    if (z > NEAR.kZ) {
      NEAR.gapLo = NEAR.kZ + options.reach + 1;
      NEAR.gapHi = (k + 0.5) * options.spacing - 1;
    } else {
      NEAR.gapLo = (k - 0.5) * options.spacing + 1;
      NEAR.gapHi = NEAR.kZ - options.reach - 1;
    }
  }
  NEAR.seed = seed;
  NEAR.z = z;
  NEAR.rec = near;
  return near;
}

/** The point `askGround` makes the coast's ground for, read from the sample that asks. */
const ASKED = { seed: 0, x: 0, z: 0 };

/**
 * The coast's ground at `ASKED`, the beach's relief laid on it, left in `GROUND_IN` for a valley's stage (`valleyLazyInto`), from the frame `coastFrameInto` left in `COAST`. A valley asks for it only where
 * the result needs it; on its flat floor the mountain field is not evaluated at all.
 */
function askGround(): void {
  // `ASKED` is read once: the place's `cliffKeepD`, inside `coastGroundInto`, may make a sample of its own (a point in a valley sets `ASKED` for that one).
  const seed = ASKED.seed;
  const z = ASKED.z;
  coastGroundInto(seed, ASKED.x, z);
  beachOverInto(seed, z);
  GROUND_IN.h = PRE.h;
  GROUND_IN.dx = PRE.dx;
  GROUND_IN.dz = PRE.dz;
}

function olympicSample(seed: number, x: number, z: number): TerrainSample {
  const near = valleyNear(seed, z);
  // A point of the highway in a valley's reach that none of the valley's stages can touch (`valleyQuiet`) is the coast's own, as with no valley.
  const valley = near !== null && valleyQuiet(near, x, z) ? null : near;
  let sH: number;
  let sDx: number;
  let sDz: number;
  if (valley === null || valleyMisses(valley, x, z)) {
    // No valley, or one whose stage certainly leaves the point alone (`valleyMisses`: nearly every point of the highway inside a valley's reach): the coast's own ground, as it is made with none.
    groundBeforeValleyInto(seed, x, z);
    sH = PRE.h;
    sDx = PRE.dx;
    sDz = PRE.dz;
  } else {
    // The valley over the coast's ground (the beach's relief too), under the place's own shape: a town's ground is laid over a valley's banks. The frame first, the ground only where the valley needs it.
    coastFrameInto(seed, x, z);
    ASKED.seed = seed;
    ASKED.x = x;
    ASKED.z = z;
    if (valleyLazyInto(valley, x, z, COAST.d, COAST.dDz, askGround)) {
      sH = VALLEYED.h;
      sDx = VALLEYED.dx;
      sDz = VALLEYED.dz;
    } else {
      if (!GROUND_IN.have) askGround();
      sH = GROUND_IN.h;
      sDx = GROUND_IN.dx;
      sDz = GROUND_IN.dz;
    }
  }
  const u = COAST.u;
  const uDz = COAST.uDz;
  // The place laid over the coast, if there is one: its ground over the cove's and under the
  // road's corridor, so the road's earthworks still cut whatever it made in their way. Its
  // interface takes and returns a record: one is made to hand it, and its answer is read by number.
  let placed: TerrainSample | null = null;
  if (overlay !== null) {
    placed = overlay.shapeD(seed, x, z, u, uDz, { h: sH, dx: sDx, dz: sDz });
    sH = placed.h;
    sDx = placed.dx;
    sDz = placed.dz;
  }
  // The pad of the bend where the road inland leaves the highway: the hill between the two roads cut to a cone at their grade, under both corridors.
  if (valley !== null && u < PAD_REACH && u > -PAD_WEST && !padOutside(valley, x, z)) {
    gradeForIn(seed, z, valley);
    if (padInto(valley, x, z, u, uDz, GRADE.h, GRADE.dz, sH, sDx, sDz)) {
      sH = PADDED.h;
      sDx = PADDED.dx;
      sDz = PADDED.dz;
      placed = null;
    }
  }
  if (!corridorOver(seed, valley, z, u, uDz, sH, sDx, sDz)) {
    // The road inland, the last stage, over whatever the coast made (a valley is the only place it is).
    if (valley !== null && roadStageInto(valley, x, z, sH, sDx, sDz)) return { h: ROADED.h, dx: ROADED.dx, dz: ROADED.dz };
    return placed === null ? { h: sH, dx: sDx, dz: sDz } : placed;
  }
  if (valley !== null && roadStageInto(valley, x, z, CORRIDOR.h, CORRIDOR.dx, CORRIDOR.dz)) return { h: ROADED.h, dx: ROADED.dx, dz: ROADED.dz };
  return { h: CORRIDOR.h, dx: CORRIDOR.dx, dz: CORRIDOR.dz };
}

/**
 * `ground`, the coast's own at (x, z) (`coastGround`'s, with the road's frame it was made in, `u` and `uDz`), with the valley's stage laid over it as the sample lays it: under a
 * place's shape and the road's corridor, over the coast's cliffs, dunes and cove. What a place plans its harbour on where it has valleys, as `roadCorridorOverD` is for the road.
 * Where no valley reaches the point it is `ground` itself. The valley reads the coast's own distance from `x` and `z`, as the sample does; `u` and `uDz` are the frame the caller already holds
 * and are not read. A place that asked for the beach's own relief has it in the sample under the valley and not in `ground`: the two differ there by that relief.
 */
export function valleyGroundOver(seed: number, x: number, z: number, u: number, uDz: number, ground: TerrainSample): TerrainSample {
  void u;
  void uDz;
  const valley = valleyNear(seed, z);
  if (valley === null) return ground;
  frameFor(seed, z);
  const d = x - FRAME.coastlineX;
  if (!valleyInto(valley, x, z, d, FRAME.dDz, ground.h, ground.dx, ground.dz)) return ground;
  return { h: VALLEYED.h, dx: VALLEYED.dx, dz: VALLEYED.dz };
}

/**
 * `ground` (the valley's ground over the coast's, `valleyGroundOver`'s) with the pad of the bend where the road inland leaves the highway cut into it, as the sample cuts it: the last of the ground's stages
 * before the highway's and the road inland's corridors. `ground` itself where the pad does nothing (nearly everywhere: it is local to the bend, and only a hill between the two roads is cut).
 */
export function valleyPadOver(seed: number, x: number, z: number, ground: TerrainSample): TerrainSample {
  const valley = valleyNear(seed, z);
  if (valley === null) return ground;
  frameFor(seed, z);
  const uH = x - FRAME.coastlineX - ROAD_OFFSET.dr;
  if (uH >= PAD_REACH || uH <= -PAD_WEST) return ground;
  const uDz = FRAME.dDz - ROAD_OFFSET.drDz;
  gradeFor(seed, z);
  if (!padInto(valley, x, z, uH, uDz, GRADE.h, GRADE.dz, ground.h, ground.dx, ground.dz)) return ground;
  return { h: PADDED.h, dx: PADDED.dx, dz: PADDED.dz };
}

/**
 * The natural ground of a world with valleys at (x, z): the coast's own ground (`coastGround`'s, before the place's shape and the road's corridors) with the valley's stage laid over it and then the
 * junction pad, that is `valleyPadOver(valleyGroundOver(coastGround(seed, x, z).ground))` to the bit. It is what a game's site reads as the ground of the estuary, without the place's own `shapeD` and without the
 * highway's or the road inland's corridors. Where no valley reaches the point it is the coast's ground. Asked outside a sample; a fresh record each time.
 */
export function valleyGroundAt(seed: number, x: number, z: number): TerrainSample {
  const coast = coastGround(seed, x, z);
  return valleyPadOver(seed, x, z, valleyGroundOver(seed, x, z, coast.u, coast.uDz, coast.ground));
}

/**
 * The coast highway's bridge over a valley's mouth, for a game to build: the span along z, the highway's x and the grade line's height at each end,
 * the deck's height, how wide the water under it is and the channel, and where the narrows stand.
 */
export type BridgeSpan = {
  /** The valley's index. */
  k: number;
  /** The span's ends along z (`zA < zB`): where the ground along the highway reaches the deck's height less half a metre, or where the valley's ground ends where the highway runs lower. */
  zA: number;
  zB: number;
  /** The highway's centre x at each end. */
  xA: number;
  xB: number;
  /** The grade line's height at each end: the deck's height, or the line's own where it stands higher. */
  gradeA: number;
  gradeB: number;
  /** The deck's height over the sea. */
  deckH: number;
  /** Half the water's width under the span, along the highway at sea level (m). */
  waterHalfWidth: number;
  /** The channel's half-width at its top (m): the narrows' floor. */
  channelHalf: number;
  /** The narrows' distance inland of the coast line (m): the highway's offset at the mouth. */
  narrowsS: number;
};

function bridgeSpanOf(seed: number, valley: Valley): BridgeSpan {
  const span = valley.span as NonNullable<Valley["span"]>;
  const xA = roadCenterX(seed, span.zA);
  const xB = roadCenterX(seed, span.zB);
  gradeFor(seed, span.zA);
  const gradeA = GRADE.h;
  gradeFor(seed, span.zB);
  const gradeB = GRADE.h;
  return {
    k: valley.k, zA: span.zA, zB: span.zB, xA, xB, gradeA, gradeB, deckH: valley.deck,
    waterHalfWidth: 0.5 * (span.wetB - span.wetA), channelHalf: CHANNEL_REACH, narrowsS: valley.sb,
  };
}

/** The bridge over valley `k` of this seed, or null where the registered place has no valleys. */
export function bridgeSpanFor(seed: number, k: number): BridgeSpan | null {
  const options = valleyOptions;
  if (options === null) return null;
  return bridgeSpanOf(seed, valleyRecord(seed, k, options));
}

/** The bridges whose span meets `[z0, z1]` along the coast, in order of z; none where the registered place has no valleys. */
export function bridgeSpansIn(seed: number, z0: number, z1: number): BridgeSpan[] {
  const options = valleyOptions;
  if (options === null) return [];
  const out: BridgeSpan[] = [];
  const lo = valleyIndexOf(z0, options.spacing) - 1;
  const hi = valleyIndexOf(z1, options.spacing) + 1;
  for (let k = lo; k <= hi; k++) {
    const span = bridgeSpanOf(seed, valleyRecord(seed, k, options));
    if (span.zB >= z0 && span.zA <= z1) out.push(span);
  }
  return out;
}

/** Absolute distance to the road centerline — the |u| the road math uses. */
function roadDistance(seed: number, x: number, z: number): number {
  frameFor(seed, z);
  const coastlineX = FRAME.coastlineX;
  return Math.abs(x - coastlineX - ROAD_OFFSET.dr);
}

/**
 * `roadDistance` of a world with valleys: the nearer of the coast highway and the road inland (the perpendicular distance to its centre). The valley's record is asked first, as every entry that goes on to read a register does.
 */
function roadDistanceWithInland(seed: number, x: number, z: number): number {
  const valley = valleyNear(seed, z);
  const d = roadDistance(seed, x, z);
  if (valley === null || !roadInto(valley, x - valley.cx)) return d;
  const m = ROAD.zcD;
  const u2 = z - ROAD.zc;
  const inland = (u2 < 0 ? -u2 : u2) / Math.sqrt(1 + m * m);
  return inland < d ? inland : d;
}

/** The road inland of valley `k` of this seed at world `x`: where it leaves the highway (`startX`, `startZ`), and at `x` its centre's z and slope, its grade and the grade's slope; null before its start or where the place has no valleys. */
export type InlandRoad = { k: number; side: number; startX: number; startZ: number; centreZ: number; centreDz: number; centreDDz: number; grade: number; gradeDx: number };

/** The road inland at world `x` of valley `k` (the centre, its slope and curvature, the grade and its slope), or null where it has none there. */
export function inlandRoadAt(seed: number, k: number, x: number): InlandRoad | null {
  const options = valleyOptions;
  if (options === null) return null;
  const valley = valleyRecord(seed, k, options);
  if (!roadInto(valley, x - valley.cx)) return null;
  const span = valley.span as NonNullable<Valley["span"]>;
  return {
    k, side: valley.side, startX: valley.side > 0 ? span.xB : span.xA, startZ: valley.side > 0 ? span.zB : span.zA,
    centreZ: ROAD.zc, centreDz: ROAD.zcD, centreDDz: ROAD.zcDD, grade: ROAD.g, gradeDx: ROAD.gD,
  };
}

/** The index of the valley whose road inland is nearest `z` (the one a camera at `z` is nearest the axis of). */
export function inlandRoadValley(seed: number, z: number): number {
  const options = valleyOptions;
  return options === null ? 0 : valleyIndexOf(z, options.spacing);
}

/** The road inland's centre z at world `x` of valley `k`, or null (`inlandRoadAt`'s, alone). */
export function inlandRoadCentreZ(seed: number, k: number, x: number): number | null {
  const r = inlandRoadAt(seed, k, x);
  return r === null ? null : r.centreZ;
}

/** The road inland's grade line at world `x` of valley `k`: its height and its slope along x, or null. */
export function inlandRoadGradeAt(seed: number, k: number, x: number): { h: number; dx: number } | null {
  const r = inlandRoadAt(seed, k, x);
  return r === null ? null : { h: r.grade, dx: r.gradeDx };
}

/**
 * The road inland's frame at a world point, of the valley that reaches it: the perpendicular offset `u` from its centre (the |u| the corridor takes) and its partials in x and z, or null where no road inland is near.
 * What the coast highway's `roadFrameAt` gives, for the road a game paves beside the river.
 */
export function inlandRoadFrameAt(seed: number, x: number, z: number): { k: number; u: number; uDx: number; uDz: number } | null {
  const valley = valleyNear(seed, z);
  if (valley === null || !roadInto(valley, x - valley.cx)) return null;
  const m = ROAD.zcD;
  const u2 = z - ROAD.zc;
  const q = 1 / Math.sqrt(1 + m * m);
  return { k: valley.k, u: u2 * q, uDx: -m * q - u2 * m * ROAD.zcDD * q * q * q, uDz: q };
}

/** World x of the road centerline at z — where `roadDistance` is zero. The
 * one call of `frameFor` `roadDistance` makes, and the sum its distance is
 * taken from, without the subtraction of x. A function
 * hook rather than a tunable, so the level id does not move; the renderer
 * bakes it into a 1-D table for per-fragment road paint. */
export function roadCenterX(seed: number, z: number): number {
  frameFor(seed, z);
  const coastlineX = FRAME.coastlineX;
  return coastlineX + ROAD_OFFSET.dr;
}

/** What the coast declares of itself for the level id, before any place adds its own. */
const COAST_TUNABLES: Readonly<Record<string, number>> = {
    ...DENSE_VARIANT_TUNABLES,
    SEA_LEVEL,
    COAST_X,
    COAST_WARP_WAVELENGTH,
    COAST_WARP_AMPLITUDE,
    COAST_WARP_OCTAVES,
    BLEND_START,
    BLEND_END_BAY,
    BLEND_END_HEADLAND,
    BEACH_GRADE,
    SURF_GRADE,
    GRADE_MORPH,
    SHELF_BREAK_DEPTH,
    FLOOR_DEPTH,
    SHELF_BREAK_WIDTH,
    STACK_BAND_NEAR,
    STACK_BAND_FAR,
    STACK_BAND_FADE,
    STACK_CELL,
    STACK_DENSITY,
    STACK_RADIUS_MIN,
    STACK_RADIUS_MAX,
    STACK_HEIGHT_MIN,
    STACK_HEIGHT_MAX,
    DUNE_AMPLITUDE,
    DUNE_WAVELENGTH_X,
    DUNE_WAVELENGTH_Z,
    DUNE_OCTAVES,
    DUNE_ALT_IN_LO,
    DUNE_ALT_IN_HI,
    DUNE_ALT_OUT_LO,
    DUNE_ALT_OUT_HI,
    DUNE_ROAD_NEAR,
    DUNE_ROAD_FAR,
    DUNE_SALT,
    COVE_WIDTH_MIN, COVE_WIDTH_MAX, COVE_END_BLEND, COVE_BACK_FADE, COVE_FACE_GRADE, COVE_BED_GRADE,
    COVE_TOE_DEPTH, COVE_TOE_MORPH, COVE_CREST, COVE_CREST_MORPH,
    HEAD_HEIGHT_MIN, HEAD_HEIGHT_MAX, HEAD_REACH_MIN, HEAD_REACH_MAX, HEAD_HALF_WIDTH, HEAD_RISE, HEAD_TIP,
    COVE_STACK_STEP, COVE_STACK_PAIR_ODDS, COVE_STACK_RADIUS_MIN, COVE_STACK_RADIUS_MAX,
    COVE_STACK_HEIGHT_MIN, COVE_STACK_HEIGHT_MAX,
    COVE_SALT,
    ROAD_WINDOW_FRACTION,
    ROAD_WOBBLE,
    ROAD_WOBBLE_WAVELENGTH,
    ROAD_WOBBLE_OCTAVES,
    ROAD_SALT,
    ROAD_LATTICE,
    ROAD_BED_HALF,
    ROAD_CORRIDOR_HALF,
    CLIFF_PERIOD,
    CLIFF_BENCH,
    CLIFF_RISER_HALF,
    CLIFF_PHASE_AMP,
    CLIFF_PHASE_WAVELENGTH,
    CLIFF_PHASE_OCTAVES,
    CLIFF_PHASE_SALT,
    CLIFF_ALT_LO,
    CLIFF_ALT_HI,
    CLIFF_MTN_STRENGTH,
    CLIFF_MTN_WAVELENGTH,
    CLIFF_MTN_OCTAVES,
    CLIFF_MTN_LO,
    CLIFF_MTN_HI,
    CLIFF_MTN_SALT,
    CLIFF_OUT_STRENGTH,
    CLIFF_OUT_WAVELENGTH,
    CLIFF_OUT_OCTAVES,
    CLIFF_OUT_LO,
    CLIFF_OUT_HI,
    CLIFF_OUT_ALT_LO,
    CLIFF_OUT_ALT_HI,
    CLIFF_OUT_SALT,
    CLIFF_ROAD_NEAR,
    CLIFF_ROAD_FAR,
};

/**
 * A place laid over the coast: ground of its own over the coast's, and its answers to what the
 * rest of the world asks about it. The coast stays what it is everywhere the place does not
 * reach; a world with no place laid over it is the plain coast and the massif behind it.
 */
export type CoastOverlay = {
  /** What the place declares of itself: joined to the coast's own, and so part of the level id. */
  tunables: Readonly<Record<string, number>>;
  /**
   * A window along the coast (its weight at z, with the weight's slope) inside which the
   * shore's climb to the massif is drawn out to end `end` metres inland, whatever the bay or
   * the headland there would have had. The end and the window may each be the seed's, so that a
   * place's bay is broad in one world and narrow in another; a place that takes no notice of the
   * seed gives a number and a window of z alone.
   */
  blend?: { end: number | ((seed: number) => number); windowD(z: number, seed: number): { v: number; dz: number } };
  /** How much of the cliff bands is kept at a place in the road's frame: 1 all of them, 0 none. The seed is handed for a place whose reach is the seed's. */
  cliffKeepD?(u: number, uDz: number, z: number, seed: number): { v: number; dx: number; dz: number };
  /** The place's ground at a point, over the coast's (`base`, through the cove) and under the road's corridor, in the road's frame. */
  shapeD(seed: number, x: number, z: number, u: number, uDz: number, base: TerrainSample): TerrainSample;
  /** The place's lakes, which follow the sea among the world's water bodies. */
  lakes?(seed: number): readonly LakeSource[];
  /** The made features' mask at a place whose ground stands at `h`. */
  featureMask?(seed: number, x: number, z: number, h: number): FeatureMask;
  /**
   * Valleys: where a river comes down to the sea every 9 km or so of coast, with a mouth the coast highway crosses on a bridge,
   * an estuary inside it and a valley floor that climbs inland (`sim/valleys.ts`). `{}` turns them on with the design's numbers: banks that wander, a bar and a spit at
   * the mouth, a river with banks that follow its bends, and valley 0 (the cove's, where a game plans its port) a harbour, whose estuary has straight banks for a quay
   * (`harbour: false` makes it as natural as the rest). Left out, the coast is the coast it always was, to the bit, and the level id is what it was.
   */
  valleys?: ValleyOptions;
} & Pick<
  TerrainVariant,
  "trailDistance" | "trailGraph" | "sceneryLandmarks" | "landmarkMask" | "prepare" | "install" | "isPrepared" | "shoreStrip" | "clearing" | "wildlifeGround" | "clutterStands" | "beach" | "pavedGround"
>;

/** The place laid over the coast in this thread, once the coast is registered with one. */
let overlay: CoastOverlay | null = null;
/** How much of the beach's own relief the place asked for (`BeachOptions.shape`): 0 where it gave no beach or no shape. */
let beachShape = 0;
/** The place's valleys as resolved, or null where it asked for none. */
let valleyOptions: ResolvedValleys | null = null;

/** Where valley `k` of this seed meets the coast along z (m), or null where the registered place has no valleys. Valley 0 stands at the cove's z. */
export function valleyZAt(seed: number, k: number): number | null {
  if (valleyOptions === null) return null;
  return valleyZOf(seed, k, coveFor(seed).z0, valleyOptions);
}

/** `TerrainVariant.valleyMouth` where valleys are on: valley 0's z, which is the cove's, and the half-width of the channel's band. */
function valleyMouthHook(seed: number): { z: number; half: number } | null {
  const z = valleyZAt(seed, 0);
  return z === null ? null : { z, half: MOUTH_HALF };
}

/**
 * Registers the coast as the terrain `olympic`, with the place a game lays over it or with
 * none. Once a thread, before a world is asked for: every thread that builds a world (a
 * worker's too) registers the same place, or the two build different worlds.
 */
export function registerOlympic(place: CoastOverlay | null): void {
  const valleys = place === null || place.valleys === undefined ? null : resolveValleys(place.valleys);
  registerTerrainVariant({
    name: "olympic",
    tunables: place === null ? COAST_TUNABLES : {
      ...COAST_TUNABLES, ...place.tunables, ...(place.beach === undefined ? {} : beachTunables(place.beach)),
      ...(valleys === null ? {} : valleyTunables(valleys)),
    },
    waterLevel: SEA_LEVEL,
    waterBodies: waterBodiesHook,
    coveMask: coveMaskHook,
    coastDistance: signedCoastDistance,
    roadDistance: valleys === null ? roadDistance : roadDistanceWithInland,
    roadCenterX,
    roadSpans: valleys === null ? undefined : bridgeSpansIn,
    inlandRoadValley: valleys === null ? undefined : inlandRoadValley,
    inlandRoadCentreZ: valleys === null ? undefined : inlandRoadCentreZ,
    trailDistance: place?.trailDistance,
    trailGraph: place?.trailGraph,
    sceneryLandmarks: place?.sceneryLandmarks,
    landmarkMask: place?.landmarkMask,
    featureMask: place === null ? undefined : valleys === null ? featureMaskOf(place) : withValleyMask(place),
    prepare: place?.prepare,
    install: place?.install,
    isPrepared: place?.isPrepared,
    shoreStrip: place?.shoreStrip,
    clearing: place?.clearing,
    wildlifeGround: place?.wildlifeGround,
    clutterStands: place?.clutterStands,
    beach: place?.beach,
    pavedGround: place?.pavedGround,
    valleyMouth: valleys === null ? undefined : valleyMouthHook,
    valleyLook: valleys === null ? undefined : valleyLookHook,
    riverLevel: valleys === null ? undefined : riverLevelHook,
    river: valleys === null ? undefined : RIVER_HOOKS,
    valleyStrip: valleys === null ? undefined : VALLEY_STRIP,
    valleyAlder: valleys === null ? undefined : valleyAlderHook,
    sample: olympicSample,
  });
  overlay = place;
  KEPT.seed = NaN;
  KEPT.z = NaN;
  KEPT_GRADE.seed = NaN;
  KEPT_GRADE.z = NaN;
  beachShape = place?.beach === undefined ? 0 : resolveShape(place.beach);
  valleyOptions = valleys;
  VALLEY_RECORDS.clear();
  LOOKED.seed = NaN;
  NEAR.seed = NaN;
  NEAR.kSeed = NaN;
  NEAR.gapSeed = NaN;
  NEAR.inLo = 0;
  NEAR.inHi = 0;
}
