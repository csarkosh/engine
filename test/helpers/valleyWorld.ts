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

/**
 * A place that draws the coast's climb to the massif out as Port Ashton's does (its bay's window, with its end and half length fixed), so
 * that the cove stands on a broad low bay: the ground the valleys were drawn on in the prototype.
 */
export const bayPlace = (extra: Partial<CoastOverlay> = {}): CoastOverlay => plain({
  blend: {
    end: 1500,
    windowD: (z: number) => {
      const az = z < 0 ? -z : z;
      if (az <= 800) return { v: 1, dz: 0 };
      if (az >= 1040) return { v: 0, dz: 0 };
      const t = (az - 800) / 240;
      return { v: 1 - t * t * t * (t * (t * 6 - 15) + 10), dz: ((-30 * t * t * (t - 1) * (t - 1)) / 240) * (z < 0 ? -1 : 1) };
    },
  },
  ...extra,
});

/** Valley `k` of `seed` in a loaded world, as the engine's own record holds it: the coast's line and the highway's offset at its mouth. */
export function valleyOfWorld(world: ValleyWorld, seed: number, k: number, options: import("../../src/sim/valleys.js").ValleyOptions = {}): import("../../src/sim/valleys.js").Valley {
  const z = world.olympic.valleyZAt(seed, k) as number;
  const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
  const sb = world.olympic.roadCenterX(seed, z) - cx;
  return world.valleys.makeValley(seed, k, z, cx, sb, world.valleys.resolveValleys(options));
}
