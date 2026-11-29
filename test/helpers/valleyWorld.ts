import { vi } from "vitest";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import type { TerrainSample, TerrainVariant } from "../../src/sim/terrain.js";

/**
 * A coast of its own for a test of valleys: a fresh copy of the engine's modules, registered with `place` (or with none),
 * and the asks the world makes of it. The coast is registered once a module, and its caches are the module's, so each case
 * loads the modules anew: the same coast can then be had with and without an option and compared point by point.
 */
export type ValleyWorld = {
  olympic: typeof import("../../src/sim/olympic.js");
  valleys: typeof import("../../src/sim/valleys.js");
  road: typeof import("../../src/sim/road.js");
  variant: TerrainVariant;
  sample(seed: number, x: number, z: number): TerrainSample;
  levelId(seed: number): string;
  passHash(seed: number): number;
};

/** A place that shapes nothing: `shapeD` returns its base, and the place has the options given. */
export const plain = (extra: Partial<CoastOverlay> = {}): CoastOverlay => ({ tunables: {}, shapeD: (_seed, _x, _z, _u, _uDz, base) => base, ...extra });

export async function loadValleyWorld(place: CoastOverlay | null): Promise<ValleyWorld> {
  vi.resetModules();
  await import("../../src/sim/montane.js");
  const olympic = await import("../../src/sim/olympic.js");
  olympic.registerOlympic(place);
  const terrain = await import("../../src/sim/terrain.js");
  await import("../../src/sim/passes/elevation.js");
  await import("../../src/sim/passes/trees.js");
  await import("../../src/sim/passes/clutter.js");
  await import("../../src/sim/passes/cliffs.js");
  const forest = await import("../../src/sim/forest.js");
  const valleys = await import("../../src/sim/valleys.js");
  const road = await import("../../src/sim/road.js");
  const variant = terrain.activeTerrainVariant();
  return {
    olympic, valleys, road, variant,
    sample: (seed, x, z) => variant.sample(seed, x, z),
    levelId: (seed) => forest.createForest(seed).levelId,
    passHash: (seed) => forest.createForest(seed).passHash,
  };
}

/** A run of numbers in [0, 1) of its own (mulberry32): the places asked are no function of what is under test. */
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
