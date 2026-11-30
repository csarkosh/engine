import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The trees along a river's banks as the water's reflection reads them (`riverTrees.ts`): a pure function of x that follows the sim's own forest.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
const { TREE_BINS, TREE_BIN_AT, TREE_BIN_WIDTH, TREE_FLOATS, TREE_NODE, clearTreeCache, treesInto } = await import("../../src/game/riverTrees.js");
const veg = await import("../../src/sim/vegetation.js");
const { SAPLING_MODEL_HEIGHT } = await import("../../src/game/lakeSkyline.js");
const { GIANT_MODEL_HEIGHT } = await import("../../src/game/wildlifeField.js");
const SEEDS = [20261121, 7, 42];

describe("the trees along a river's banks", () => {
  it("is a pure function of x: cold, warm, and between nodes by the distances", () => {
    for (const seed of SEEDS) {
      const v = hooks.valley(seed, 0);
      const head = v.cx + v.sb + v.le;
      const rand = rng(seed);
      for (let n = 0; n < 8; n++) {
        const x = head + 800 + Math.floor(rand() * 4000) * 2;
        const cold = new Float32Array(TREE_FLOATS);
        clearTreeCache();
        treesInto(hooks, seed, 0, x, cold, 0);
        const warm = new Float32Array(TREE_FLOATS);
        treesInto(hooks, seed, 0, x, warm, 0);
        expect(Array.from(warm)).toEqual(Array.from(cold));
        // Between two nodes it is the two read by their distances.
        const x0 = Math.floor(x / TREE_NODE) * TREE_NODE;
        const a = new Float32Array(TREE_FLOATS);
        const b = new Float32Array(TREE_FLOATS);
        treesInto(hooks, seed, 0, x0, a, 0);
        treesInto(hooks, seed, 0, x0 + TREE_NODE, b, 0);
        const t = (x - x0) / TREE_NODE;
        for (let i = 0; i < TREE_FLOATS; i++) expect(cold[i]).toBeCloseTo((a[i] as number) + ((b[i] as number) - (a[i] as number)) * t, 4);
      }
    }
  }, timeLimit(120_000));

  it("stands where the sim's trees stand: a bin with a mass has trees of about that height in it, an empty one has few tall ones", () => {
    let withMass = 0;
    let withMassAndTrees = 0;
    let empty = 0;
    let emptyWithTall = 0;
    let tallest = 0;
    for (const seed of SEEDS) {
      const v = hooks.valley(seed, 0);
      const head = v.cx + v.sb + v.le;
      const buf = new Float32Array(TREE_FLOATS);
      for (let i = 0; i < 40; i++) {
        const x = Math.floor((head + 1500) / TREE_NODE) * TREE_NODE + i * TREE_NODE * 5;
        const r = hooks.station(seed, 0, x);
        if (r === null) continue;
        const zc = r.zc;
        const level = r.level;
        const tops = [r.bedHalf + r.runM, r.bedHalf + r.runP];
        treesInto(hooks, seed, 0, x, buf, 0);
        for (let side = 0; side < 2; side++) {
          const sign = side === 0 ? -1 : 1;
          expect(buf[2 * TREE_BINS + side]).toBeCloseTo(tops[side] as number, 3);
          for (let b = 0; b < TREE_BINS; b++) {
            const mid = zc + sign * ((tops[side] as number) + (TREE_BIN_AT[b] as number));
            const half = 0.5 * (TREE_BIN_WIDTH[b] as number);
            // The sim's own trees in the bin's rectangle, 32 m along x (the reflection reads the trees along the ray, not at one x).
            const trees = veg.treesInRect(seed, x - 16, mid - half, x + 16, mid + half).filter((t) => t.cohort !== veg.COHORT_LOG);
            let high = 0;
            for (const t of trees) {
              const model = t.species === veg.SPECIES_ALDER ? (SAPLING_MODEL_HEIGHT[2] as number) : t.cohort === veg.COHORT_GIANT ? (GIANT_MODEL_HEIGHT[t.species] as number) : (SAPLING_MODEL_HEIGHT[t.species] as number);
              high = Math.max(high, model * t.scale);
            }
            const m = buf[side * TREE_BINS + b] as number;
            tallest = Math.max(tallest, m);
            if (m > 4 + 1.0) { withMass++; if (trees.length > 0) withMassAndTrees++; }
            if (m === 0) { empty++; if (high > 12) emptyWithTall++; }
            void level;
          }
        }
      }
    }
    expect(withMass).toBeGreaterThan(40);
    expect(withMassAndTrees / withMass).toBeGreaterThan(0.6);
    expect(empty).toBeGreaterThan(100);
    expect(emptyWithTall / empty).toBeLessThan(0.3);
    // The tallest mass is the giants' (tens of metres), not an invented wall.
    expect(tallest).toBeGreaterThan(10);
    expect(tallest).toBeLessThan(110);
  }, timeLimit(120_000));

  it("has no trees where there is no river (the estuary)", () => {
    const seed = SEEDS[0] as number;
    const v = hooks.valley(seed, 0);
    const buf = new Float32Array(TREE_FLOATS).fill(7);
    treesInto(hooks, seed, 0, v.cx + v.sb + 200, buf, 0);
    for (let i = 0; i < TREE_FLOATS; i++) expect(buf[i]).toBe(0);
  });
});
