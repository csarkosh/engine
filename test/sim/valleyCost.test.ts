import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { counts, reset } from "../helpers/costCounters.js";
import { loadValleyWorld, plain, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * What a ground sample pays for the valleys: gradient-noise evaluations (octaves) and 1-D line noises, counted at the functions that make the noise (`test/helpers/costCounters.ts`), as the beach shape's cost is
 * (`beachShapeCost.test.ts`): the engine has no timed tests, so the cost is counted here and measured on the rig outside the suite. Far from every valley a sample pays nothing, and near one at most a few octaves.
 *
 * The valleys' own cost is what is made inside their stages (the valley's, the pad's and the road inland's): the mountain field and the coast's own ground are not theirs, and on the flat floor are not asked at
 * all (`valleyCostTable.test.ts` counts those, by region, over the drive's routes). Two kinds of noise are counted. The gradient octaves (`fbm2dInto`: the axis's wobble, the floor's width and height beyond the head
 * of tide, the floor's relief) and the banks' and the river's 1-D noises along the valley (`lineNoiseInto`: two hashes and a polynomial, no corners, no gradients), counted at the one thing they all call, the hash of a lattice value
 * (called with its second and third arguments 0, as nothing else in the sample's path calls it). The table of the valley's frames by distance along it (`valleyFrameCache`) is off here: a point asked twice would otherwise be
 * counted for the first time only, and these bounds are the cost of a point that is the first of its x; the table's own saving is counted in `valleyFrame.test.ts`.
 */
vi.mock("../../src/sim/field.js", async (original) => (await import("../helpers/costCounters.js")).fieldMock(await original()));
vi.mock("../../src/sim/montane.js", async (original) => (await import("../helpers/costCounters.js")).montaneMock(await original()));
vi.mock("../../src/sim/valleys.js", async (original) => (await import("../helpers/costCounters.js")).valleysMock(await original()));

const SEED = 20261121;
const on = await loadValleyWorld(plain({ valleys: {} }));
const off = await loadValleyWorld(plain());

// Warm both: the first sample of a world works out its cove, which asks other rows' frames.
for (const w of [on, off]) for (let i = 0; i < 3; i++) w.sample(SEED, -300 + i, 10 + i);
on.valleys.valleyFrameCache(false);

/** The 1-D noises (two hashes each) the valleys make at the last point `extra` asked. */
let lastLines = 0;
/** The octaves the valleys make at a point: those made inside their stages (the valley's, the pad's and the road inland's). */
function extra(x: number, z: number): number {
  // Asked twice, the first warming whatever the world keeps (the coast's lattice, a valley's record).
  on.sample(SEED, x, z);
  reset();
  on.sample(SEED, x, z);
  const c = counts();
  lastLines = c.lines.valley + c.lines.pad + c.lines.road;
  return c.oct.valley + c.oct.pad + c.oct.road;
}

describe("the cost of valleys", () => {
  const rand = rng(5);
  const reach = 1790;
  const zOf = (k: number): number => on.olympic.valleyZAt(SEED, k) as number;
  // Warm: every valley made, so that the build (once per valley) is not counted as a sample's.
  for (let k = -6; k <= 6; k++) on.sample(SEED, -300, zOf(k));

  it("is nothing at all for a point out of every valley's reach", () => {
    let n = 0;
    while (n < 5000) {
      const z = (rand() - 0.5) * 100000;
      const k = Math.round(z / 9000);
      if (Math.abs(z - zOf(k)) < reach) continue;
      expect(extra(-400 + rand() * 6000, z)).toBe(0);
      n++;
    }
  }, timeLimit(120_000));

  it("is at most six noise evaluations inside a valley, and what each part of the valley costs", () => {
    let worst = 0;
    const byStretch = new Map<string, number>();
    for (let i = 0; i < 8000; i++) {
      const k = [0, 1, -1, 2][i % 4] as number;
      const z = zOf(k) + (rand() - 0.5) * 2 * reach * 0.999;
      const cx = -(on.variant.coastDistance as (s: number, x: number, z: number) => number)(SEED, 0, zOf(k));
      const s = i % 3 === 0 ? -460 + rand() * 1900 : i % 3 === 1 ? 1500 + rand() * 6000 : 7500 + rand() * 20000;
      const cost = extra(cx + s, z);
      worst = Math.max(worst, cost);
      const stretch = s < 800 ? "mouth" : s < 1500 ? "estuary" : s < 7500 ? "floor" : "plateau";
      byStretch.set(stretch, Math.max(byStretch.get(stretch) ?? 0, cost));
      expect(cost).toBeGreaterThanOrEqual(0);
    }
    // The axis's two octaves past the straight mouth, the floor's height beyond the head of tide and the relief (one each): five in round 1, where six were, the river's wander and the floor's width
    // having gone over to the 1-D noise (`lineNoiseInto`, whose cost the next test counts); six again in round 3, where the river's cut takes a gradient octave of its own to move its edge.
    expect(byStretch.get("mouth")).toBeLessThanOrEqual(2);
    expect(byStretch.get("estuary")).toBeLessThanOrEqual(6);
    expect(byStretch.get("floor")).toBeLessThanOrEqual(6);
    expect(byStretch.get("plateau")).toBeLessThanOrEqual(6);
    expect(worst).toBe(6);
  }, timeLimit(120_000));

  it("counts the 1-D noises of the banks and the river: none outside every reach, four at most beside the axis, six (eight with the road's hold, on the far side) where the river's cut meets the basin's banks, a few tenths over the land a camera sees", () => {
    const rand2 = rng(21);
    let n = 0;
    while (n < 3000) {
      const z = (rand2() - 0.5) * 100000;
      const k = Math.round(z / 9000);
      if (Math.abs(z - zOf(k)) < reach) continue;
      extra(-400 + rand2() * 6000, z);
      expect(lastLines).toBe(0);
      n++;
    }
    let worstLines = 0;
    let total = 0;
    let count = 0;
    for (let i = 0; i < 20000; i++) {
      const z = (rand2() - 0.5) * 30000;
      extra(-400 + rand2() * 3000, z);
      worstLines = Math.max(worstLines, lastLines);
      total += lastLines;
      count++;
    }
    // The channel's and the basin's noise (two octaves), the floor's (two) and, within the river's reach, its wander and its bed (one each): six; with the road inland the river is held off the road's side, which asks the floor's noise of that side (two more, only where the point is on the other side): at most eight.
    // Nine since the river's riffles (one more 1-D noise, within the river's reach): six, eight with the road's hold on the far side and the riffles' noise, where the cut is.
    expect(worstLines).toBeLessThanOrEqual(9);
    // Measured 0.65 a sample over this land, beside 1.03 gradient octaves (1.12 before the banks and the river's bends, the river's wander being one of them).
    expect(total / count).toBeGreaterThan(0.4);
    expect(total / count).toBeLessThan(1);
  }, timeLimit(120_000));

  it("averages a small fraction of an octave a sample down the highway, and about a fifth over the land a camera sees", () => {
    let driveTotal = 0;
    let n = 0;
    let inside = 0;
    for (let z = -15000; z < 15000; z += 7.5) {
      const x = on.olympic.roadCenterX(SEED, z) + 4;
      driveTotal += extra(x, z);
      n++;
      if (Math.abs(z - zOf(Math.round(z / 9000))) < reach) inside++;
    }
    // The share of the drive that is inside a reach is the valleys' own: 1790 m either side of a mouth every 9000 m.
    expect(inside / n).toBeGreaterThan(0.3);
    expect(inside / n).toBeLessThan(0.5);
    // The highway keeps to the mouth, where the valley is the channel and the narrows and costs next to no noise.
    expect(driveTotal / n).toBeLessThan(0.1);
    // Over land 0 to 3 km inland of the coast, the terrain a camera streams: a few octaves for the 40 percent of it a valley reaches.
    let landTotal = 0;
    let land = 0;
    const r = rng(99);
    for (let i = 0; i < 20000; i++) {
      const z = (r() - 0.5) * 30000;
      const x = -400 + r() * 3000;
      landTotal += extra(x, z);
      land++;
    }
    expect(landTotal / land).toBeGreaterThan(0.8);
    expect(landTotal / land).toBeLessThan(1.5);
  }, timeLimit(120_000));

  it("adds no noise to a sample for the river's bed (the spline reads four control points), and makes the bed in a few thousand evaluations of the floor when first asked, a cell and a unit a divide after", () => {
    const head = (v: { sb: number; le: number }): number => v.sb + v.le;
    let firstEvals = 0;
    let firstCells = 0;
    let driveUnits = 0;
    let driveCells = 0;
    let n = 0;
    for (const seed of [20261121, 7, 42, 1, 99]) {
      for (const k of [0, 1, -1, 2]) {
        const v = valleyOfWorld(on, seed, k);
        const c0 = on.valleys.riverBuildCounts();
        on.valleys.riverReady(v, head(v) + 1000);
        const c1 = on.valleys.riverBuildCounts();
        // The first ask of a valley's river: the persistence window's cells, the head's unit, and each unit costs the floor's height once a control point.
        expect(c1.units - c0.units).toBe(1);
        firstEvals = Math.max(firstEvals, c1.evals - c0.evals);
        firstCells = Math.max(firstCells, c1.cells - c0.cells);
        // A drive up 30 km of it: the cells and units it makes beyond the first.
        for (let s = head(v) + 1000; s < head(v) + 30000; s += 20) on.valleys.riverReady(v, s);
        const c2 = on.valleys.riverBuildCounts();
        driveUnits = Math.max(driveUnits, c2.units - c1.units);
        driveCells = Math.max(driveCells, c2.cells - c1.cells);
        n++;
      }
    }
    expect(n).toBe(20);
    // Measured: 5 to 9 cells (scans of 361 evaluations each) and up to 5700 evaluations the first ask, about 0.1 ms and 2 ms at worst; to 30 km at most 5 cells more and 2 units.
    expect(firstCells).toBeLessThanOrEqual(10);
    expect(firstEvals).toBeLessThan(7000);
    expect(driveCells).toBeLessThanOrEqual(6);
    expect(driveUnits).toBeLessThanOrEqual(3);
  }, timeLimit(60_000));
});
