import type * as FieldModule from "../../src/sim/field.js";
import type * as MontaneModule from "../../src/sim/montane.js";
import type * as ValleysModule from "../../src/sim/valleys.js";

/**
 * Counters for what a terrain sample pays, by stage of `olympicSample`: gradient-noise octaves, 1-D line noises (two hashes each), and the number of times each stage is entered, read after each sample.
 * The engine has no timed tests, so a cost is counted: at the one function that makes the noise (the modules' exports are replaced by wrappers that count and call the original, `vi.mock` in the test that
 * uses them). The counters live on `globalThis` because a test loads the engine's modules afresh (`vi.resetModules`), and the wrappers are made again with each load.
 *
 * Stages: `coast` (everything outside the others: the coast's frame, cliffs, dunes, cove, beach, corridor), `dense` (the mountain field), `valley` (`valleyInto`), `pad` (`padInto`), `road` (`roadStageInto`).
 * The valley's own gradient octaves are told apart by the salt of the noise (the axis's wobble, the floor's width, the plateau, the floor's relief, the river's edge).
 */
export type Stage = "coast" | "dense" | "valley" | "pad" | "road";
export const STAGES: readonly Stage[] = ["coast", "dense", "valley", "pad", "road"];
export type Counts = {
  stage: Stage;
  /** Gradient octaves by stage. */
  oct: Record<Stage, number>;
  /** The valley's gradient octaves by what they are for, from every stage that makes them (the valley's, the pad's and the road's). */
  octBy: Record<string, number>;
  /** 1-D line noises (pairs of hashes) by stage. */
  lines: Record<Stage, number>;
  /** How many times each stage was entered. */
  calls: Record<Stage, number>;
  /** Whether `valleyInto`, `padInto` and `roadStageInto` were entered, and whether each answered true. */
  touched: { valley: boolean; pad: boolean; road: boolean };
  entered: { valley: boolean; pad: boolean; road: boolean };
  /** The valley and the `s` the last `valleyInto` was asked at. */
  v: { salt: number; sb: number; le: number; cx: number } | null;
  s: number;
  /** The river lattice's evaluations made by the sample (`riverBuildCounts`'s `evals`). */
  latticeEvals: number;
  /** The paint's and the growth's reads of the valley (`lookInto` and `lookMaskInto`) and the value noises (`valueNoise2`) made since the last reset. */
  look: number;
  mask: number;
  valueNoises: number;
  /** The hashes of a lattice corner (`hash2`) the valleys' own value noises take (`noiseAt`), each a quarter of a value noise. */
  corners: number;
  /** The full terrain samples (`valleyLazyInto` calls, and those that asked for the mountain's ground). */
  samples: number;
  grounded: number;
  /** The valley salts known, to tell a noise's use by its seed (`seed ^ salt` is the use's constant). */
  salts: Set<number>;
};

const zero = (): Record<Stage, number> => ({ coast: 0, dense: 0, valley: 0, pad: 0, road: 0 });
type G = { __costCounts?: Counts };
export function counts(): Counts {
  const g = globalThis as G;
  g.__costCounts ??= {
    stage: "coast", oct: zero(), octBy: {}, lines: zero(), calls: zero(),
    touched: { valley: false, pad: false, road: false }, entered: { valley: false, pad: false, road: false }, v: null, s: 0, latticeEvals: 0, look: 0, mask: 0, valueNoises: 0, corners: 0, samples: 0, grounded: 0, salts: new Set(),
  };
  return g.__costCounts;
}

/** Zero everything but the salts known. */
export function reset(): void {
  const c = counts();
  c.stage = "coast";
  c.oct = zero();
  c.octBy = {};
  c.lines = zero();
  c.calls = zero();
  c.touched = { valley: false, pad: false, road: false };
  c.entered = { valley: false, pad: false, road: false };
  c.v = null;
  c.s = 0;
  c.latticeEvals = 0;
  c.look = 0;
  c.mask = 0;
  c.valueNoises = 0;
  c.corners = 0;
  c.samples = 0;
  c.grounded = 0;
}

/** The constant a noise's seed was made with, for the known salts (null where it is none of them). */
const USES: Record<number, string> = { 0: "axis", 0x7a14: "floorWidth", 0x7a15: "plateau", 0x7a17: "relief", [0x7a1a ^ 0x33]: "riverEdge" };
function useOf(seed: number): string {
  const c = counts();
  for (const salt of c.salts) {
    const u = USES[(seed ^ salt) | 0];
    if (u !== undefined) return u;
  }
  return "other";
}

function enter<T>(stage: Stage, body: () => T): T {
  const c = counts();
  const prev = c.stage;
  c.stage = stage;
  c.calls[stage]++;
  try {
    return body();
  } finally {
    c.stage = prev;
  }
}

export function fieldMock(original: typeof FieldModule): typeof FieldModule {
  return {
    ...original,
    fbm2dInto: (x: number, z: number, seed: number, octaves: number): void => {
      const c = counts();
      c.oct[c.stage] += octaves;
      if (c.stage === "valley" || c.stage === "pad" || c.stage === "road") {
        const u = useOf(seed);
        c.octBy[u] = (c.octBy[u] ?? 0) + octaves;
      }
      original.fbm2dInto(x, z, seed, octaves);
    },
    gradientNoise2Into: (x: number, z: number, seed: number): void => {
      const c = counts();
      c.oct[c.stage] += 1;
      original.gradientNoise2Into(x, z, seed);
    },
    hash2: (x: number, z: number, seed: number): number => {
      counts().corners++;
      return original.hash2(x, z, seed);
    },
    valueNoise2: (x: number, z: number, seed: number): number => {
      counts().valueNoises++;
      return original.valueNoise2(x, z, seed);
    },
    hash3: (a: number, b: number, cc: number, d: number): number => {
      const c = counts();
      if (b === 0 && cc === 0) c.lines[c.stage] += 0.5;
      return original.hash3(a, b, cc, d);
    },
  };
}

export function montaneMock(original: typeof MontaneModule): typeof MontaneModule {
  return { ...original, denseSampleInto: (seed: number, x: number, z: number): void => enter("dense", () => original.denseSampleInto(seed, x, z)) };
}

export function valleysMock(original: typeof ValleysModule): typeof ValleysModule {
  return {
    ...original,
    valleyInto: (v, x, z, d, dDz, bh, bdx, bdz) => {
      const c = counts();
      c.salts.add(v.salt);
      c.entered.valley = true;
      c.v = v;
      c.s = x - v.cx;
      const before = original.riverBuildCounts().evals;
      const r = enter("valley", () => original.valleyInto(v, x, z, d, dDz, bh, bdx, bdz));
      c.latticeEvals += original.riverBuildCounts().evals - before;
      if (r) c.touched.valley = true;
      return r;
    },
    // Every sample inside a valley's reach asks it first (a valley's stages that none can touch are skipped after it): it marks the point as inside the reach.
    valleyQuiet: (v, x, z) => {
      const c = counts();
      c.salts.add(v.salt);
      c.entered.valley = true;
      return original.valleyQuiet(v, x, z);
    },
    lookInto: (v, x, z, d) => {
      counts().look++;
      return original.lookInto(v, x, z, d);
    },
    lookMaskInto: (seed, x, z, h) => {
      counts().mask++;
      original.lookMaskInto(seed, x, z, h);
    },
    valleyLazyInto: (v, x, z, d, dDz, ask) => {
      const c = counts();
      c.samples++;
      c.salts.add(v.salt);
      c.entered.valley = true;
      c.v = v;
      c.s = x - v.cx;
      const before = original.riverBuildCounts().evals;
      // The ground the stage asks for is the coast's: its octaves are the coast's and the mountain field's, not the valley's.
      const r = enter("valley", () => original.valleyLazyInto(v, x, z, d, dDz, () => { c.grounded++; enter("coast", ask); }));
      c.latticeEvals += original.riverBuildCounts().evals - before;
      if (r) c.touched.valley = true;
      return r;
    },
    padInto: (v, x, z, uH, uHDz, gH, gHDz, h, dx, dz) => {
      const c = counts();
      c.salts.add(v.salt);
      c.entered.pad = true;
      const r = enter("pad", () => original.padInto(v, x, z, uH, uHDz, gH, gHDz, h, dx, dz));
      if (r) c.touched.pad = true;
      return r;
    },
    roadStageInto: (v, x, z, bh, bdx, bdz) => {
      const c = counts();
      c.salts.add(v.salt);
      c.entered.road = true;
      const r = enter("road", () => original.roadStageInto(v, x, z, bh, bdx, bdz));
      if (r) c.touched.road = true;
      return r;
    },
  };
}
