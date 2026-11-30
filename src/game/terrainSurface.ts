import { fbm2, valueNoise2 } from "../sim/field.js";
import { clamp01, mixRgb, type Rgb } from "./colour.js";
import { SLOPE_HI, SLOPE_LO } from "../sim/vegetation.js";
import { shoreHeight } from "../sim/terrain.js";
import { NO_WATER_GROUND, type WaterGround } from "./waterGround.js";

/**
 * Ground albedo from slope and altitude, alongside the per-material blend
 * weights the ground-texture layer needs. Pure and
 * Babylon-free; `clipmap.ts` bakes the colour into vertex colours, a PBR
 * material multiplies it into its own albedo, and the weights drive the
 * tiled ground-texture blend. `classifySurface` walks the palette once for
 * both; `surfaceAlbedo` and `surfaceWeights` are thin wrappers over it.
 *
 * The montane theme carries its own palette with no texture assets at all:
 * forest floor and grass on gentle low ground, exposed rock on steep faces,
 * scree near the angle of repose, snow above a snow line that is itself
 * perturbed so it does not read as a contour drawn across the mountain.
 *
 * IMPORTANT, and easy to "fix" wrongly. The snow band was written before the
 * montane field could reach it and sat dormant until the dense terrain
 * config raised peaks past the snow line. The
 * palette itself is written and tested across its whole input domain, which is
 * the right shape for it — it is a pure function of slope and altitude and
 * should not encode what the generator happens to emit this week.
 *
 * So: do not lower SNOW_LINE to make snow appear. The field is what is short,
 * not the snow line, and lowering it would put snow on hillocks that should not
 * have any and would have to be undone the moment the field is raised. Raise
 * the field instead.
 *
 * `slope` is the magnitude of the elevation gradient, hypot(dh/dx, dh/dz) — a
 * dimensionless rise over run, not an angle. 1.0 is 45 degrees.
 */

/** Nominal altitude of the snow line, in metres. */
export const SNOW_LINE = 220;
/** How far noise moves the snow line either side of nominal, in metres. */
export const SNOW_LINE_VARIATION = 45;
/** Metres above the local snow line over which snow fades in. */
const SNOW_BLEND = 25;

/**
 * Gradient at which vegetation starts giving way to rock, and the gradient by
 * which rock has fully replaced it. These are the FOREST's own slope gate
 * (sim/vegetation.ts SLOPE_LO/SLOPE_HI), taken by reference so the two can
 * never disagree again: ground a forest can hold is soil, and the rock class
 * completes exactly where the trees give up. Until 2026-09-10 the ground
 * turned rock from 0.25 and was all cobbles by 0.6 while trees stood at full
 * density to 0.55 — measured on a sampled seed, 17% of the trees and 18% of
 * the stumps stood on a cobblestone floor, which read as rock that the forest
 * grew straight out of, and flat, because the slope was gentle enough to walk.
 */
export const GRASS_SLOPE = SLOPE_LO;
export const ROCK_SLOPE = SLOPE_HI;
/** Gradient by which loose scree has replaced solid rock. */
export const SCREE_SLOPE = 0.95;
/** Gradient by which snow no longer clings at all. */
const SNOW_MAX_SLOPE = 0.9;
/**
 * Width of the slope band, below `SNOW_MAX_SLOPE`, over which snow fades out as
 * it stops clinging to steepening ground. `SNOW_MAX_SLOPE - SNOW_CLING_BAND`
 * happens to land exactly on `ROCK_SLOPE` (0.6) — that is a coincidence, not a
 * design coupling: the two constants are picked independently, and nothing
 * breaks if they diverge.
 */
const SNOW_CLING_BAND = 0.3;

/** Wavelength of the snow line's perturbation, in metres. */
const SNOW_LINE_WAVELENGTH = 190;
/** Wavelength of the forest-floor to grass variation, in metres. */
export const GROUND_WAVELENGTH = 34;

// Distinct constants so the two noise fields cannot correlate, which would show
// as vegetation patches lining up with the snow line.
const SNOW_SALT = 0x5e7a;
export const GROUND_SALT = 0x9a13;

const FOREST_FLOOR: Rgb = { r: 0.11, g: 0.09, b: 0.06 };
const GRASS: Rgb = { r: 0.09, g: 0.15, b: 0.06 };
/** What the ground reads as where conifers stand over it: dark, green-led
 * crown colour rather than litter or grass. */
const CANOPY: Rgb = { r: 0.045, g: 0.085, b: 0.05 };
/** Blend cap at full density — full forest keeps a floor-litter remnant. */
const CANOPY_MAX = 0.85;
/**
 * Steep rock and the scree past it: dark, neutral grey. The ground shader
 * divides the rock texture by its own mean colour (`LAYER_MEAN_RGB.rock` in
 * `terrainUniforms.ts`, which `groundMeans.test.ts` measures off the texture),
 * so the texture adds variation and no hue, and what a face shows on average
 * is this colour itself; past the texture's fade it is this colour alone. A
 * neutral grey here is therefore a neutral grey on screen, and the warm rock
 * texture cannot tint it tan. Each is half the luminance the faces carried
 * at (0.17, 0.16, 0.15) and (0.24, 0.23, 0.21), which read as light grey-tan:
 * 0.081 and 0.115.
 */
export const ROCK: Rgb = { r: 0.081, g: 0.081, b: 0.081 };
export const SCREE: Rgb = { r: 0.115, g: 0.115, b: 0.115 };
const SNOW: Rgb = { r: 0.78, g: 0.8, b: 0.84 };

/** Where dead leaves and twigs take over from grass, the floor colour leans
 * toward this needle bed the denser the canopy overhead — see the `duff`
 * blend in `classifySurface`. A mid tan-brown floor, not a dark one: the
 * paint carries the leaf carpet itself, and the litter pieces (duffClump.ts)
 * only add relief on top of it. */
export const NEEDLE_BED: Rgb = { r: 0.15, g: 0.105, b: 0.06 };
/** Blend cap for the duff overlay: even at duff = 1 a grass remnant survives,
 * the same way `CANOPY_MAX` leaves a floor-litter remnant under full canopy. */
export const DUFF_FLOOR_MAX = 0.75;

/** Altitude at which sand starts yielding to the forest floor.
 * Safe to key on altitude alone: nothing inland of the blend window sits below
 * +12 m, so these bands can only paint the shore. */
export const SAND_TOP = 4;
export const COAST_FADE_END = 9;

const SEABED: Rgb = { r: 0.1, g: 0.09, b: 0.075 };
const SEABED_ROCK: Rgb = { r: 0.14, g: 0.14, b: 0.13 };
const WET_SAND: Rgb = { r: 0.3, g: 0.26, b: 0.2 };
const DRY_SAND: Rgb = { r: 0.55, g: 0.5, b: 0.4 };
/** The cove: its wet pebbles in the swash, dry above COVE_WET_TOP (m). */
/**
 * A valley's river (`waterGround.ts`: `over`, the ground's height over the water's level, and the cut's shares). Everything under the level, and an estuary's floor under the sea, is bed: wet cobbles and gravel (the
 * pebble layer, darkened), with sand and silt where the water is deep (`RIVER_SILT_FROM` to `RIVER_SILT_TO` m) and behind a bar, never grass, forest floor or moss. A wet band of `RIVER_WET_BAND` m over the level
 * (its width a noise of `RIVER_BAND_WAVELENGTH` m between `RIVER_BAND_VARY` of it and its whole) is darker and wetter. Above it the bank: dark bare soil of roots' colour on a cut side, wet cobble grading to
 * pale dry gravel on a bar's side; the grass takes the bank's top by a threshold on the cut's share, shifted by a noise (`RIVER_LIP_RAG`, `RIVER_LIP_WAVELENGTH`), not by a line, and the soil reaches no higher over the water than
 * `RIVER_SOIL_TOP` m plus up to `RIVER_SOIL_TOP_VARY` m by the same noise: a gentle bank is soil only along its foot.
 */
const RIVER_UNDER_LO = -0.05;
const RIVER_UNDER_HI = 0.03;
const RIVER_WET_BAND = 0.4;
const RIVER_BAND_VARY = 0.5;
const RIVER_BAND_WAVELENGTH = 4.5;
const RIVER_BAND_SALT = 0x5b3d;
const RIVER_WET_DARK = 0.5;
const RIVER_SILT_FROM = 0.9;
const RIVER_SILT_TO = 1.9;
const RIVER_SILT_PATCH_WAVELENGTH = 7;
const RIVER_SILT_PATCH_LO = 0.5;
const RIVER_SILT_PATCH_HI = 0.78;
const RIVER_SILT_LEE = 0.65;
const RIVER_ESTUARY_SILT = 0.55;
const RIVER_ESTUARY_MARGIN_LO = 0.45;
const RIVER_ESTUARY_MARGIN_HI = 1.3;
const RIVER_SOIL_TOP = 0.9;
const RIVER_SOIL_TOP_VARY = 0.9;
const RIVER_SOIL_FADE = 0.7;
const RIVER_LIP_LO = 0.02;
const RIVER_LIP_RAG = 0.6;
const RIVER_LIP_RAG_BAR = 0.18;
const RIVER_LIP_FINE_WAVELENGTH = 2.6;
const RIVER_LIP_FINE = 0.4;
const RIVER_LIP_FADE = 0.2;
const RIVER_LIP_WAVELENGTH = 9;
const RIVER_LIP_SALT = 0x6c41;
const RIVER_INNER_LO = 0.15;
const RIVER_INNER_HI = 0.7;
const RIVER_BAR_PALE = 0.4;
const RIVER_BAR_LO = 0.5;
const RIVER_BAR_HI = 0.95;
const RIVER_DRY_GRAVEL_RISE = 1.3;
const RIVER_GRAVEL_MOTTLE_WAVELENGTH = 3.2;
const RIVER_GRAVEL_MOTTLE = 0.3;
const RIVER_SPARSE_WAVELENGTH = 5.5;
const RIVER_SPARSE_LO = 0.55;
const RIVER_SPARSE_HI = 0.8;
const RIVER_SPARSE_RISE_LO = 0.7;
const RIVER_SPARSE_RISE_HI = 1.8;
const BANK_SOIL: Rgb = { r: 0.052, g: 0.04, b: 0.03 };
const BANK_SOIL_LIGHT: Rgb = { r: 0.08, g: 0.062, b: 0.045 };
const COBBLE_WET: Rgb = { r: 0.105, g: 0.1, b: 0.088 };
const COBBLE_WET_LIGHT: Rgb = { r: 0.165, g: 0.155, b: 0.135 };
const SILT_BED: Rgb = { r: 0.15, g: 0.123, b: 0.088 };
const GRAVEL_DRY: Rgb = { r: 0.33, g: 0.31, b: 0.27 };
const PEBBLE_WET: Rgb = { r: 0.26, g: 0.24, b: 0.21 };
/** The river seen from far (`waterGround.ts`, `far`): dark, water-coloured, the colour the ribbon's last stretch fades into. */
const FAR_WATER: Rgb = { r: 0.04, g: 0.055, b: 0.062 };
const COVE_WET_TOP = 1.5;
/** A lake's bed: silt under murky water, with dark patches of sunken wood
 * where a seeded noise is high; stones under clear. The marsh is mud. */
const SILT: Rgb = { r: 0.16, g: 0.13, b: 0.09 };
const SUNKEN_WOOD: Rgb = { r: 0.05, g: 0.04, b: 0.03 };
const LAKE_STONES: Rgb = { r: 0.3, g: 0.28, b: 0.24 };
const MUD: Rgb = { r: 0.1, g: 0.08, b: 0.055 };
const LAKE_WOOD_WAVE = 3;
const LAKE_WOOD_LO = 0.62;
const LAKE_WOOD_HI = 0.72;
const LAKE_WOOD_SALT = 0x3d0d;
const PEBBLE: Rgb = { r: 0.44, g: 0.41, b: 0.36 };

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Local altitude of the snow line. Perturbed by low-frequency noise, because a
 * snow line at one exact altitude is the single most obvious tell that a
 * mountain was generated: real ones wander with aspect, wind and shade.
 */
export function snowLineAt(seed: number, x: number, z: number): number {
  const n = fbm2(x / SNOW_LINE_WAVELENGTH, z / SNOW_LINE_WAVELENGTH, seed ^ SNOW_SALT, 3);
  return SNOW_LINE + (n - 0.5) * 2 * SNOW_LINE_VARIATION;
}

/** Per-material blend weights for the ground-texture layer.
 * The five material weights always sum to 1; `detail` is separate —
 * it is how strongly the tiled texture shows at all; drops to 0 under settled
 * snow, which is a surface rather than a ground material; the road is painted
 * per fragment by `roadPaint.ts` and no longer passes through here. */
export type TerrainWeights = {
  grass: number;
  forestFloor: number;
  rock: number;
  sand: number;
  pebble: number;
  detail: number;
};

type W = { grass: number; forestFloor: number; rock: number; sand: number; pebble: number };

const W_GRASS: W = { grass: 1, forestFloor: 0, rock: 0, sand: 0, pebble: 0 };
const W_FLOOR: W = { grass: 0, forestFloor: 1, rock: 0, sand: 0, pebble: 0 };
const W_ROCK: W = { grass: 0, forestFloor: 0, rock: 1, sand: 0, pebble: 0 };
const W_SAND: W = { grass: 0, forestFloor: 0, rock: 0, sand: 1, pebble: 0 };
const W_PEBBLE: W = { grass: 0, forestFloor: 0, rock: 0, sand: 0, pebble: 1 };

function mixW(a: W, b: W, t: number): W {
  const k = clamp01(t);
  return {
    grass: a.grass + (b.grass - a.grass) * k,
    forestFloor: a.forestFloor + (b.forestFloor - a.forestFloor) * k,
    rock: a.rock + (b.rock - a.rock) * k,
    sand: a.sand + (b.sand - a.sand) * k,
    pebble: a.pebble + (b.pebble - a.pebble) * k,
  };
}

/**
 * `canopy` is the forest density ρ ∈ [0, 1] at (x, z) — `clipmap.ts` passes
 * `forestDensity` so forested ground bakes darker and greener. `duff` is the
 * ground-cover field's own litter fraction (`sim/clutter.ts` `groundCover`) —
 * `clipmap.ts` passes it so the paint agrees with where the duff pieces
 * actually stand. Both default to 0, and `mixRgb`/`mixW` return their
 * untouched endpoint at t = 0, so every pre-canopy, pre-duff call site gets
 * bitwise-identical results. `water` is what the lake, its marsh and the cove
 * make of the ground here (`waterGround.ts`); its default leaves every value
 * bitwise unchanged. `altitude` is handed to the shore strip's weight as the ground's own height at (x, z)
 * (`shoreHeight`); a caller whose altitude is not that to the bit passes `handed` false and the weight reads the
 * world itself.
 */
export function classifySurface(
  seed: number,
  x: number,
  z: number,
  altitude: number,
  slope: number,
  canopy = 0,
  duff = 0,
  water: WaterGround = NO_WATER_GROUND,
  handed = true,
): { albedo: Rgb; weights: TerrainWeights } {
  // Gentle ground is a mottle of leaf litter and grass rather than one flat
  // green, which is most of what stops it reading as a painted plane.
  const ground = valueNoise2(x / GROUND_WAVELENGTH, z / GROUND_WAVELENGTH, seed ^ GROUND_SALT);
  let colour = mixRgb(FOREST_FLOOR, GRASS, ground);
  let w = mixW(W_FLOOR, W_GRASS, ground);
  // How strongly the tiled ground texture shows at all; drops to 0 under
  // settled snow, which is a surface rather than a ground material; the road
  // is painted per fragment by `roadPaint.ts` and no longer passes through here.
  let detail = 1;

  // Coastal bands, reusing the same mottle noise so pebble
  // patches and grass patches cannot correlate with a third field. Every edge
  // below keys on raw altitude with sea level implicitly at 0; if `SEA_LEVEL`
  // in sim/olympic.ts is ever retuned, all of these thresholds must move too.
  const dry = mixRgb(DRY_SAND, PEBBLE, ground);
  const wDry = mixW(W_SAND, W_PEBBLE, ground);
  const sand = mixRgb(WET_SAND, dry, smoothstep(0, 0.7, altitude));
  const wSand = mixW(W_SAND, wDry, smoothstep(0, 0.7, altitude));
  const submerged = mixRgb(SEABED, SEABED_ROCK, smoothstep(2, 12, -altitude));
  // Both seabed colours (SEABED, SEABED_ROCK) are the pebble layer.
  const wSub = W_PEBBLE;
  let coastal = mixRgb(submerged, sand, smoothstep(-0.4, 0.1, altitude));
  let wCoastal = mixW(wSub, wSand, smoothstep(-0.4, 0.1, altitude));
  // The cove: pebbles on its berm and face down through the waterline, wet in
  // the swash, and the sand bed below the water.
  if (water.cove > 0) {
    const above = smoothstep(-0.4, 0.1, altitude);
    const beach = mixRgb(WET_SAND, mixRgb(PEBBLE_WET, PEBBLE, smoothstep(0, COVE_WET_TOP, altitude)), above);
    coastal = mixRgb(coastal, beach, water.cove);
    wCoastal = mixW(wCoastal, mixW(W_SAND, W_PEBBLE, above), water.cove);
  }
  // Inland of the trailhead's pad the sand gives way by the strip's height
  // (`sim/shoreStrip.ts`). Ground at 9 m and above has no sand to take, and
  // is not asked about the strip.
  const inland = smoothstep(SAND_TOP, COAST_FADE_END, altitude >= COAST_FADE_END ? altitude : shoreHeight(seed, x, z, altitude, handed));
  colour = mixRgb(coastal, colour, inland);
  w = mixW(wCoastal, w, inland);

  // Canopy tint sits AFTER the coastal bands (the density field is already
  // zero on the beach) and BEFORE the slope overlays, so a cliff through a
  // forest still turns to rock.
  colour = mixRgb(colour, CANOPY, canopy * CANOPY_MAX);
  // Canopy is a tint over whatever material is beneath — no weight change.

  // Duff: where the ground-cover field says the grass has thinned into dead
  // leaves and twigs, the floor paints as leaf litter under them, leaning to
  // a needle bed the denser the canopy, so the gaps between pieces read as
  // full rather than as painted grass with twigs on it. A smoothstep of the
  // field, never a threshold; zero duff leaves every value bitwise unchanged.
  const litter = clamp01(duff) * DUFF_FLOOR_MAX;
  w = mixW(w, W_FLOOR, litter);
  colour = mixRgb(colour, mixRgb(FOREST_FLOOR, NEEDLE_BED, canopy), litter);

  // Every transition is a smoothstep, never a threshold. A threshold draws a
  // visible line across the hillside at exactly one gradient.
  colour = mixRgb(colour, ROCK, smoothstep(GRASS_SLOPE, ROCK_SLOPE, slope));
  w = mixW(w, W_ROCK, smoothstep(GRASS_SLOPE, ROCK_SLOPE, slope));
  colour = mixRgb(colour, SCREE, smoothstep(ROCK_SLOPE, SCREE_SLOPE, slope));
  w = mixW(w, W_ROCK, smoothstep(ROCK_SLOPE, SCREE_SLOPE, slope)); // scree is the rock layer
  // A lake's bed and its marsh, over whatever the slope made of the ground
  // (the drop below the shelf would otherwise paint as rock).
  if (water.bed > 0 || water.marsh > 0) {
    const wood = smoothstep(LAKE_WOOD_LO, LAKE_WOOD_HI, valueNoise2(x / LAKE_WOOD_WAVE, z / LAKE_WOOD_WAVE, seed ^ LAKE_WOOD_SALT));
    const bedColour = mixRgb(mixRgb(LAKE_STONES, PEBBLE, ground), mixRgb(SILT, SUNKEN_WOOD, wood), water.murk);
    colour = mixRgb(colour, bedColour, water.bed);
    w = mixW(w, mixW(W_PEBBLE, W_FLOOR, water.murk), water.bed);
    colour = mixRgb(colour, MUD, water.marsh);
    w = mixW(w, W_FLOOR, water.marsh);
  }

  // A valley's river and an estuary's floor under the sea (`waterGround.ts`): the bed, the wet band and the bank, by the ground's height over the water's level and the cut's shares.
  if (water.over !== undefined) {
    const over = water.over;
    const cut = water.river ?? 0;
    const inner = water.inner ?? 0;
    const innerK = smoothstep(RIVER_INNER_LO, RIVER_INNER_HI, inner);
    // The wet band's top: its width is a noise along the bank of a few metres' wavelength.
    const band = valueNoise2(x / RIVER_BAND_WAVELENGTH, z / RIVER_BAND_WAVELENGTH, seed ^ RIVER_BAND_SALT);
    const wetTop = RIVER_WET_BAND * (RIVER_BAND_VARY + (2 - RIVER_BAND_VARY) * band);
    const underK = 1 - smoothstep(RIVER_UNDER_LO, RIVER_UNDER_HI, over);
    const wetK = 1 - smoothstep(0, wetTop, over);
    // The bank: the cut's share down from its top, the grass taking it by a ragged threshold (tongues of grass run down a cut bank; a bar's side keeps its gravel to the top), and sparse tufts of grass through a bar's upper gravel.
    let bankK = 0;
    let lipNoise = 0;
    if (cut > 0) {
      const rag = RIVER_LIP_RAG + (RIVER_LIP_RAG_BAR - RIVER_LIP_RAG) * innerK;
      lipNoise = (1 - RIVER_LIP_FINE) * valueNoise2(x / RIVER_LIP_WAVELENGTH, z / RIVER_LIP_WAVELENGTH, seed ^ RIVER_LIP_SALT) + RIVER_LIP_FINE * valueNoise2(x / RIVER_LIP_FINE_WAVELENGTH, z / RIVER_LIP_FINE_WAVELENGTH, seed ^ RIVER_LIP_SALT ^ 0x17);
      const lip = RIVER_LIP_LO + rag * lipNoise;
      bankK = smoothstep(lip, lip + RIVER_LIP_FADE, cut);
    }
    if (bankK > 0) {
      // Dark bare soil (the forest floor's layer, of roots' colour) where the bank is cut; a bar's side is wet cobble at the water grading to pale dry gravel over about a metre and a bit, mottled.
      const soil = mixRgb(BANK_SOIL, BANK_SOIL_LIGHT, ground);
      const gravelRise = smoothstep(wetTop, wetTop + RIVER_DRY_GRAVEL_RISE, over);
      const mottle = valueNoise2(x / RIVER_GRAVEL_MOTTLE_WAVELENGTH, z / RIVER_GRAVEL_MOTTLE_WAVELENGTH, seed ^ RIVER_BAND_SALT ^ 0x4d);
      const dry = mixRgb(GRAVEL_DRY, { r: GRAVEL_DRY.r * (1 - RIVER_GRAVEL_MOTTLE), g: GRAVEL_DRY.g * (1 - RIVER_GRAVEL_MOTTLE), b: GRAVEL_DRY.b * (1 - RIVER_GRAVEL_MOTTLE) }, mottle);
      const barBank = mixRgb(mixRgb(COBBLE_WET, COBBLE_WET_LIGHT, ground), dry, gravelRise);
      const bankColour = mixRgb(soil, barBank, innerK);
      const bankW = mixW(W_FLOOR, W_PEBBLE, innerK);
      const sparse = innerK * smoothstep(RIVER_SPARSE_LO, RIVER_SPARSE_HI, valueNoise2(x / RIVER_SPARSE_WAVELENGTH, z / RIVER_SPARSE_WAVELENGTH, seed ^ RIVER_LIP_SALT ^ 0x5b)) * smoothstep(RIVER_SPARSE_RISE_LO, RIVER_SPARSE_RISE_HI, over);
      // The soil keeps to the bank's foot (the grass has the rest of a gentle bank), by the same noise as the lip.
      const soilTop = RIVER_SOIL_TOP + RIVER_SOIL_TOP_VARY * lipNoise;
      const capK = (1 - innerK) * smoothstep(soilTop, soilTop + RIVER_SOIL_FADE, over);
      const kept = bankK * (1 - sparse) * (1 - capK);
      colour = mixRgb(colour, bankColour, kept);
      w = mixW(w, bankW, kept);
      // Only the crest of a bar is the pale pebble (its share runs wide over a bend's inside bank).
      const bar = RIVER_BAR_PALE * smoothstep(RIVER_BAR_LO, RIVER_BAR_HI, water.gravel ?? 0) * (1 - wetK) * kept;
      colour = mixRgb(colour, PEBBLE, bar);
      w = mixW(w, W_PEBBLE, bar);
      // The wet band: darker, wetter ground.
      const darkK = wetK * bankK;
      colour = mixRgb(colour, { r: colour.r * RIVER_WET_DARK, g: colour.g * RIVER_WET_DARK, b: colour.b * RIVER_WET_DARK }, darkK);
    }
    // An estuary's margin over the tide (the wet sand): wet cobble and gravel too, darker, not the beach's sand, so that the bed runs up to the dry bank without a band of another ground between.
    if (water.river === undefined) {
      const margin = 1 - smoothstep(RIVER_ESTUARY_MARGIN_LO, RIVER_ESTUARY_MARGIN_HI, over);
      if (margin > 0) {
        colour = mixRgb(colour, mixRgb(COBBLE_WET, COBBLE_WET_LIGHT, ground), margin);
        w = mixW(w, W_PEBBLE, margin);
      }
    }
    if (underK > 0) {
      // The bed: wet cobbles and gravel (the pebble layer, dark), silt and sand where the water is deep and behind a bar.
      const deep = smoothstep(RIVER_SILT_FROM, RIVER_SILT_TO, -over);
      const patch = smoothstep(RIVER_SILT_PATCH_LO, RIVER_SILT_PATCH_HI, valueNoise2(x / RIVER_SILT_PATCH_WAVELENGTH, z / RIVER_SILT_PATCH_WAVELENGTH, seed ^ RIVER_BAND_SALT ^ 0x2f));
      let silt = deep + (1 - deep) * RIVER_SILT_LEE * innerK * patch;
      if (water.river === undefined) silt = silt + (1 - silt) * RIVER_ESTUARY_SILT;
      const bedColour = mixRgb(mixRgb(COBBLE_WET, COBBLE_WET_LIGHT, ground), SILT_BED, silt);
      colour = mixRgb(colour, bedColour, underK);
      w = mixW(w, mixW(W_PEBBLE, W_SAND, 0.8 * silt), underK);
    }
  }

  // The river from far, in ground too coarse to resolve it: a dark water-coloured strip, whole over the bed and its banks.
  if (water.far !== undefined) {
    colour = mixRgb(colour, FAR_WATER, water.far);
    w = mixW(w, W_ROCK, water.far);
  }

  const above = altitude - snowLineAt(seed, x, z);
  const settled = 1 - smoothstep(SNOW_MAX_SLOPE - SNOW_CLING_BAND, SNOW_MAX_SLOPE, slope);
  const snowFrac = smoothstep(0, SNOW_BLEND, above) * settled;
  colour = mixRgb(colour, SNOW, snowFrac);
  detail *= 1 - snowFrac;

  return { albedo: colour, weights: { ...w, detail } };
}

/**
 * Ground albedo from slope and altitude. Thin wrapper over `classifySurface`,
 * which walks the palette once for both the colour and the material weights
 * `surfaceWeights` returns — see there for the palette and its ordering. `handed` is
 * `classifySurface`'s: false where `altitude` is not the ground's own height to the bit.
 */
export function surfaceAlbedo(
  seed: number,
  x: number,
  z: number,
  altitude: number,
  slope: number,
  canopy = 0,
  handed = true,
): Rgb {
  return classifySurface(seed, x, z, altitude, slope, canopy, 0, NO_WATER_GROUND, handed).albedo;
}

/**
 * Per-material blend weights for the ground-texture layer, alongside the
 * palette colour `surfaceAlbedo` returns. Thin wrapper over `classifySurface`
 * — see there for the palette and its ordering.
 */
export function surfaceWeights(
  seed: number,
  x: number,
  z: number,
  altitude: number,
  slope: number,
  canopy = 0,
): TerrainWeights {
  return classifySurface(seed, x, z, altitude, slope, canopy).weights;
}
