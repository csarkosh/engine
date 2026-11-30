/**
 * The trees along a river's banks as the water's reflection reads them (`riverRibbon.ts` writes them into each vertex's record; `shaders/river/compose.wgsl` reads them): for each side of the river, the height over
 * the water's level of the tree mass in each of `TREE_BINS` bins of distance past the bank's top, and the bank's top itself. Pure and Babylon-free; render-side, so `Math.pow` and the rest are fine here.
 *
 * - **From the sim's own trees.** A bin's mass is what the forest would stand there: the forest's density at the bin (`forestDensity`, which carries the valley's mask: the alder strip, the pasture, the wood's edge) and the alder
 *   habitat (`alderHabitat`) say how likely a cell of `TREE_CELL` m holds a conifer, a giant or an alder, and a bin of `TREE_BIN_WIDTH` m is that many cells deep, so the tallest tree in it is as likely as the cells' chances
 *   together. The height is the trees' own (`GIANT_MODEL_HEIGHT`, `SAPLING_MODEL_HEIGHT` and the scales the placement draws from, with the valley's boost) over the ground there, over the water's level. Where nothing grows the bin
 *   is 0: the pasture is not the skyline.
 * - **At nodes, by x.** A node is every `TREE_NODE` m along the valley: a pure function of the seed, the valley and x, so that every cell makes the same numbers at a seam, kept in a bounded cache; a station between two nodes
 *   reads the two by their distances.
 */
import { elevationSampleAt } from "../sim/terrain.js";
import type { RiverHooks } from "../sim/terrain.js";
import {
  ALDER_FILL, ALDER_SCALE_MAX, ALDER_SCALE_MIN, GIANT_RHO_HI, GIANT_RHO_LO, GIANT_SCALE_MAX, GIANT_SCALE_MIN, SNAG_SHARE, LOG_SHARE, TREELINE_HI, TREE_CELL, TREE_DENSITY_MAX, TREE_SCALE_MAX, TREE_SCALE_MIN,
  VALLEY_SCALE_BOOST, alderHabitat, forestDensity,
} from "../sim/vegetation.js";
import { SAPLING_MODEL_HEIGHT } from "./lakeSkyline.js";
import { GIANT_MODEL_HEIGHT } from "./wildlifeField.js";

/** The bins past the bank's top: how far in the middle of each stands from it (m) and how wide it is (m). */
export const TREE_BINS = 5;
export const TREE_BIN_AT: readonly number[] = [3, 11, 24, 48, 96];
export const TREE_BIN_WIDTH: readonly number[] = [6, 10, 16, 32, 64];
/** The metres between nodes, and the nodes the cache holds before it is cleared. */
export const TREE_NODE = 8;
export const TREE_CACHE = 4096;
/** The floats of a node: the -z side's bins, the +z side's, then the distance from the river's centre line to each bank's top. */
export const TREE_FLOATS = 2 * TREE_BINS + 2;
/** The share of a bin's chance of a tree at which its mass is half there: its mass comes in over `TREE_COVER_LO` to `TREE_COVER_HI`. */
export const TREE_COVER_LO = 0.1;
export const TREE_COVER_HI = 0.6;

const GIANT_MEAN = 0.5 * (GIANT_MODEL_HEIGHT[0] as number + (GIANT_MODEL_HEIGHT[1] as number)) * 0.5 * (GIANT_SCALE_MIN + GIANT_SCALE_MAX);
const CONIFER_MEAN = 0.5 * ((SAPLING_MODEL_HEIGHT[0] as number) + (SAPLING_MODEL_HEIGHT[1] as number)) * 0.5 * (TREE_SCALE_MIN + TREE_SCALE_MAX);
const ALDER_MEAN = (SAPLING_MODEL_HEIGHT[2] as number) * 0.5 * (ALDER_SCALE_MIN + ALDER_SCALE_MAX);

function smooth(e0: number, e1: number, x: number): number {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

/** The chance that at least one of `cells` cells holds a tree whose chance each is `p`. */
function anyOf(p: number, cells: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), cells);
}

/** The tallest tree mass the forest stands over (x, z) in a bin `width` m deep: its height over the ground there, 0 where nothing stands. */
export function treeMassAt(seed: number, x: number, z: number, width: number): { height: number; ground: number } {
  const sample = elevationSampleAt(seed, x, z);
  const rho = forestDensity(seed, x, z, sample);
  const alder = alderHabitat(seed, x, z, sample);
  const cells = Math.max(1, Math.round(width / TREE_CELL));
  const pForest = Math.min(1, rho * TREE_CELL * TREE_CELL * TREE_DENSITY_MAX);
  const giants = smooth(GIANT_RHO_LO, GIANT_RHO_HI, rho);
  const boost = 1 + (VALLEY_SCALE_BOOST - 1) * (1 - Math.min(1, sample.h / TREELINE_HI));
  const pAlder = alder * ALDER_FILL * (1 - pForest);
  const pGiant = pForest * giants * (1 - SNAG_SHARE - LOG_SHARE);
  const pConifer = pForest * (1 - giants);
  const mass = (p: number): number => smooth(TREE_COVER_LO, TREE_COVER_HI, anyOf(p, cells));
  const height = Math.max(GIANT_MEAN * boost * mass(pGiant), CONIFER_MEAN * boost * mass(pConifer), ALDER_MEAN * mass(pAlder));
  return { height, ground: sample.h };
}

const CACHE = new Map<string, Float32Array>();

/** Node `n` (x = n * `TREE_NODE`) of valley `k`: see `TREE_FLOATS`. All 0 where there is no river there. */
function nodeOf(hooks: RiverHooks, seed: number, k: number, n: number): Float32Array {
  const key = `${seed}:${k}:${n}`;
  const hit = CACHE.get(key);
  if (hit !== undefined) return hit;
  const out = new Float32Array(TREE_FLOATS);
  const x = n * TREE_NODE;
  const r = hooks.station(seed, k, x);
  if (r !== null) {
    // Copied at once: the sim's registers are written by every ask below.
    const zc = r.zc;
    const level = r.level;
    const tops = [r.bedHalf + r.runM, r.bedHalf + r.runP];
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      out[2 * TREE_BINS + side] = tops[side] as number;
      for (let b = 0; b < TREE_BINS; b++) {
        const z = zc + sign * ((tops[side] as number) + (TREE_BIN_AT[b] as number));
        const m = treeMassAt(seed, x, z, TREE_BIN_WIDTH[b] as number);
        out[side * TREE_BINS + b] = m.height > 0 ? Math.max(0, m.ground - level) + m.height : 0;
      }
    }
  }
  if (CACHE.size >= TREE_CACHE) CACHE.clear();
  CACHE.set(key, out);
  return out;
}

/**
 * The trees at station `x` of valley `k` into `out` (`TREE_FLOATS`, from `at`): the two nodes about it, read by distance. A pure function of the seed, the valley and x.
 */
export function treesInto(hooks: RiverHooks, seed: number, k: number, x: number, out: Float32Array, at: number): void {
  const n = Math.floor(x / TREE_NODE);
  const t = (x - n * TREE_NODE) / TREE_NODE;
  const a = nodeOf(hooks, seed, k, n);
  if (t === 0) {
    for (let i = 0; i < TREE_FLOATS; i++) out[at + i] = a[i] as number;
    return;
  }
  const b = nodeOf(hooks, seed, k, n + 1);
  for (let i = 0; i < TREE_FLOATS; i++) out[at + i] = (a[i] as number) + ((b[i] as number) - (a[i] as number)) * t;
}

/** Drops what the cache holds (for tests that count the work). */
export function clearTreeCache(): void {
  CACHE.clear();
}
