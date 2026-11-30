import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  RIVER_BED_MID, RIVER_BED_VAR, RIVER_CREEK_DEPTH, RIVER_PROFILE, riverProfileInto, riverReachesIn, riverReady, type Valley,
} from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * A river near its divide is a creek, and then a swale (`RIVER_CREEK_*`): the bed's half-width, the banks' run and the gravel bars scale with the reach's stage factor, so a channel that was a wide dry ditch is 2 to 4 m wide where the
 * water is shallow, never holds a film (wherever the bed is 2 m wide or more the water at its centre is at least `RIVER_CREEK_DEPTH` deep) and ends in a swale at the divide, no water and no cut but its 0.4 m dip. Over 200 valleys.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const SEEDS = [20261121, 7, 42, 1, 99, 24301, 2234311469, 3, 8, 5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const KS = [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5];

/** Each divide of each valley within 30 km: the valley, the divide's s and the way (+1 inland, -1 seaward) a reach leaves it. */
function divides(each: (v: Valley, seed: number, sD: number, dir: number, reach: number) => void): number {
  let n = 0;
  for (const seed of SEEDS) {
    for (const k of KS) {
      const v = valleyOfWorld(world, seed, k);
      const head = v.sb + v.le;
      for (const r of riverReachesIn(v, head, head + 30000)) {
        const inland = r.kind === 1;
        if (!inland && r.hi > head + 30000) continue;
        const sD = inland ? r.lo : r.hi;
        each(v, seed, sD, inland ? 1 : -1, r.n);
        n++;
      }
    }
  }
  return n;
}

describe("a creek near a divide", () => {
  it("is a swale at the divide (no bed, no slot, no water), a creek 2 to 4 m wide with 0.15 m of water at least, and the river's own bed where the reach has its whole stage", () => {
    let measured = 0;
    let withCreek = 0;
    let fullChecked = 0;
    let leastDepth = Infinity;
    const n = divides((v, _seed, sD, dir) => {
      riverReady(v, sD);
      expect(riverProfileInto(v, sD)).toBe(true);
      expect(RIVER_PROFILE.bedHalf).toBeLessThan(1e-9);
      expect(RIVER_PROFILE.slot).toBeLessThan(1e-9);
      expect(RIVER_PROFILE.depth).toBeLessThan(1e-6);
      let creek = false;
      for (let d = 0; d <= 6000; d += 10) {
        const s = sD + dir * d;
        riverReady(v, s);
        if (!riverProfileInto(v, s)) break;
        measured++;
        if (RIVER_PROFILE.bedHalf >= 1) {
          leastDepth = Math.min(leastDepth, RIVER_PROFILE.depth);
          if (RIVER_PROFILE.bedHalf <= 2) {
            creek = true;
          }
        }
        if (RIVER_PROFILE.stage >= 1) {
          // The river's own bed, to the bit of its formula: the half-width of `RIVER_BED_MID` plus or minus `RIVER_BED_VAR`.
          expect(RIVER_PROFILE.bedHalf).toBeGreaterThanOrEqual(RIVER_BED_MID - RIVER_BED_VAR - 1e-9);
          expect(RIVER_PROFILE.bedHalf).toBeLessThanOrEqual(RIVER_BED_MID + RIVER_BED_VAR + 1e-9);
          fullChecked++;
        }
      }
      if (creek) withCreek++;
    });
    expect(n).toBeGreaterThan(300);
    expect(measured).toBeGreaterThan(100000);
    // Wherever the bed is 2 m wide or more the water at its centre is at least its depth (the soft margin of the slot's depth apart).
    expect(leastDepth).toBeGreaterThanOrEqual(RIVER_CREEK_DEPTH - 1e-9);
    // A creek 2 to 4 m wide stands near almost every divide.
    expect(withCreek).toBeGreaterThan(0.9 * n);
    expect(fullChecked).toBeGreaterThan(10000);
  }, timeLimit(240_000));

  it("has exact slopes in the sample across a creek, its banks and the swale", () => {
    const rand = rng(31);
    const e = 1e-3;
    let checked = 0;
    let carved = 0;
    for (const seed of SEEDS.slice(0, 8)) {
      for (const k of [0, 1, -1, 2]) {
        const v = valleyOfWorld(world, seed, k);
        const head = v.sb + v.le;
        for (const r of riverReachesIn(v, head, head + 30000)) {
          if (r.kind === 0) continue;
          const sD = r.kind === 1 ? r.lo : r.hi;
          const dir = r.kind === 1 ? 1 : -1;
          for (let i = 0; i < 60; i++) {
            const s = sD + dir * rand() * 1800;
            riverReady(v, s);
            if (!riverProfileInto(v, s)) continue;
            const x = v.cx + s;
            const z = RIVER_PROFILE.zc + (rand() - 0.5) * 70;
            const here = world.sample(seed, x, z);
            const dxFd = (world.sample(seed, x + e, z).h - world.sample(seed, x - e, z).h) / (2 * e);
            const dzFd = (world.sample(seed, x, z + e).h - world.sample(seed, x, z - e).h) / (2 * e);
            if (Math.abs(dxFd - here.dx) > 3e-5 * (1 + Math.abs(here.dx)) || Math.abs(dzFd - here.dz) > 3e-5 * (1 + Math.abs(here.dz))) {
              throw new Error(`seed ${seed} valley ${k} at s ${s}: dx ${here.dx} against ${dxFd}, dz ${here.dz} against ${dzFd}`);
            }
            checked++;
            if (Math.hypot(here.dx, here.dz) > 0.05) carved++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(carved).toBeGreaterThan(100);
  }, timeLimit(120_000));
});
