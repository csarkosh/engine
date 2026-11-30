import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import type { RibbonArrays, RibbonLod } from "../../src/game/riverRibbon.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The ribbon's geometry (`riverRibbon.ts`): where its waterline stands against the sample's own ground, that every point of water the sample holds is under its footprint, that cells meet bit for bit, and that a dry cell makes no mesh.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
// The ribbon reads the forest through the sim's modules, which the world loads afresh: it is imported after the world, so that it holds the world's own.
const { RIBBON_FLOATS, RIBBON_LEVELS, RIBBON_LIFT, ribbonCell, ribbonColumns, ribbonStationX, ribbonStations } = await import("../../src/game/riverRibbon.js");
const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
const SEEDS = [20261121, 7, 42, 99];
const KS = [-1, 0, 1, 2];

function cellOf(seed: number, k: number, lod: RibbonLod, x: number): { i: number; arrays: RibbonArrays | null } {
  const i = Math.floor(x / (RIBBON_LEVELS[lod]?.cell as number));
  return { i, arrays: ribbonCell(hooks, seed, k, lod, i) };
}

describe("the ribbon", () => {
  it("has its waterline on the ground at the water's level within a centimetre in a river, and in an estuary its overhang under the ground", () => {
    let river = 0;
    let est = 0;
    let worstRiver = 0;
    let worstEst = 0;
    let worstGap = Infinity;
    for (const seed of SEEDS) {
      for (const k of KS) {
        const v = hooks.valley(seed, k);
        const sh = v.sb + v.le;
        const rand = rng(seed ^ k);
        for (const [from, span, isRiver] of [[v.sb + 360, v.le - 520, false], [sh + 400, 6000, true]] as const) {
          for (let n = 0; n < 12; n++) {
            const x = v.cx + from + rand() * Math.max(span, 1);
            const { arrays } = cellOf(seed, k, 0, x);
            if (arrays === null) continue;
            const columns = ribbonColumns(0);
            const stations = ribbonStations(0);
            // The waterline column of each side is the second from its outer edge.
            const j = Math.floor(rand() * stations);
            // The road inland keeps to one bank, whose corridor and fill stand over the estuary's bank near the mouth: the estuary is read on the other.
            for (const c of isRiver ? [1, columns - 2] : [v.side > 0 ? 1 : columns - 2]) {
              const n2 = j * columns + c;
              const level = arrays.positions[3 * n2 + 1] as number - RIBBON_LIFT;
              const px = arrays.positions[3 * n2] as number;
              const pz = arrays.positions[3 * n2 + 2] as number;
              if (pz === 0) continue;
              const h = world.sample(seed, px, pz).h;
              const err = Math.abs(h - level);
              if (isRiver) {
                river++;
                worstRiver = Math.max(worstRiver, err);
              } else {
                est++;
                worstEst = Math.max(worstEst, err);
                // The overhang column of the same side lies under the ground, or the surface would end over open water.
                const outer = c === 1 ? 0 : columns - 1;
                const oz = arrays.positions[3 * (j * columns + outer) + 2] as number;
                const ox = arrays.positions[3 * (j * columns + outer)] as number;
                const under = world.sample(seed, ox, oz).h - level;
                worstGap = Math.min(worstGap, under);
              }
            }
          }
        }
      }
    }
    console.log(`riverRibbon: waterline against the sample: river ${river} points, worst ${worstRiver.toFixed(4)} m; estuary ${est} points, worst ${worstEst.toFixed(4)} m, the ground over the overhang's end at least ${worstGap.toFixed(3)} m`);
    expect(river).toBeGreaterThan(50);
    expect(est).toBeGreaterThan(50);
    expect(worstRiver).toBeLessThan(0.01);
    expect(worstGap).toBeGreaterThan(-0.02);
  }, timeLimit(120_000));
});

describe("the ribbon's cells", () => {
  it("meet bit for bit: the last station of a cell and the first of the next are the same vertices, at every level", () => {
    let seams = 0;
    for (const seed of SEEDS.slice(0, 2)) {
      for (const k of [0, 1]) {
        const v = hooks.valley(seed, k);
        const sh = v.cx + v.sb + v.le;
        for (const lod of [0, 1, 2] as const) {
          const cell = RIBBON_LEVELS[lod]?.cell as number;
          const i = Math.floor((sh + 3000) / cell);
          const a = ribbonCell(hooks, seed, k, lod, i);
          const b = ribbonCell(hooks, seed, k, lod, i + 1);
          if (a === null || b === null) continue;
          const columns = ribbonColumns(lod);
          const stations = ribbonStations(lod);
          for (let c = 0; c < columns; c++) {
            const last = (stations - 1) * columns + c;
            for (let f = 0; f < 3; f++) expect(a.positions[3 * last + f]).toBe(b.positions[f + 3 * c]);
            for (let f = 0; f < RIBBON_FLOATS; f++) expect(a.data[last * RIBBON_FLOATS + f]).toBe(b.data[c * RIBBON_FLOATS + f]);
          }
          seams++;
        }
      }
    }
    expect(seams).toBeGreaterThan(8);
  }, timeLimit(120_000));

  it("covers every point of water the sample holds in a river: its footprint reaches the edge, the first column's overhang beyond it", () => {
    const rand = rng(404);
    let wet = 0;
    for (const seed of SEEDS.slice(0, 2)) {
      for (const k of [0, 1]) {
        const v = hooks.valley(seed, k);
        const sh = v.cx + v.sb + v.le;
        for (let n = 0; n < 40; n++) {
          const x = sh + 500 + rand() * 6000;
          const r = hooks.station(seed, k, x) as NonNullable<ReturnType<typeof hooks.station>>;
          const zc = r.zc;
          const { arrays } = cellOf(seed, k, 0, x);
          if (arrays === null) continue;
          const columns = ribbonColumns(0);
          const stations = ribbonStations(0);
          const cell = RIBBON_LEVELS[0]?.cell as number;
          const i = Math.floor(x / cell);
          const j = Math.min(stations - 2, Math.floor((x - i * cell) / (RIBBON_LEVELS[0]?.dx as number)));
          const x0 = ribbonStationX(0, i, j);
          const t = (x - x0) / (RIBBON_LEVELS[0]?.dx as number);
          // The extent of the footprint across at x: the outermost columns of the two stations about it, mixed.
          const zLo = (arrays.positions[3 * (j * columns) + 2] as number) * (1 - t) + (arrays.positions[3 * ((j + 1) * columns) + 2] as number) * t;
          const zHi = (arrays.positions[3 * (j * columns + columns - 1) + 2] as number) * (1 - t) + (arrays.positions[3 * ((j + 1) * columns + columns - 1) + 2] as number) * t;
          for (let q = 0; q < 12; q++) {
            const z = zc + (rand() - 0.5) * 140;
            const at = world.olympic.riverAt(seed, x, z);
            if (at !== null && at.depth > 0.02) {
              wet++;
              expect(z).toBeGreaterThan(zLo);
              expect(z).toBeLessThan(zHi);
            }
          }
        }
      }
    }
    expect(wet).toBeGreaterThan(200);
  }, timeLimit(120_000));

  it("makes no mesh where there is no water: a cell short of the narrows is null", () => {
    for (const seed of SEEDS.slice(0, 2)) {
      const v = hooks.valley(seed, 0);
      const cell = RIBBON_LEVELS[0]?.cell as number;
      const i = Math.floor((v.cx + v.sb - 400) / cell);
      expect(ribbonCell(hooks, seed, 0, 0, i)).toBeNull();
      expect(ribbonCell(hooks, seed, 0, 2, Math.floor((v.cx + v.sb - 5000) / (RIBBON_LEVELS[2]?.cell as number)))).toBeNull();
    }
  });
});
