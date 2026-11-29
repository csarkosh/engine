import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * What a ground sample pays for the valleys: gradient-noise evaluations (octaves), counted at the one function that makes the valleys' noise,
 * as the beach shape's cost is (`beachShapeCost.test.ts`): the engine has no timed tests, so the cost is counted here and measured on the rig
 * outside the suite. Far from every valley a sample pays nothing, and near one at most a few octaves.
 */
const calls: number[] = [];
vi.mock("../../src/sim/field.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/sim/field.js")>();
  return { ...original, fbm2dInto: (x: number, z: number, seed: number, octaves: number): void => { calls.push(octaves); original.fbm2dInto(x, z, seed, octaves); } };
});

const SEED = 20261121;
const on = await loadValleyWorld(plain({ valleys: {} }));
const off = await loadValleyWorld(plain());

// Warm both: the first sample of a world works out its cove, which asks other rows' frames.
for (const w of [on, off]) for (let i = 0; i < 3; i++) w.sample(SEED, -300 + i, 10 + i);

const octaves = (): number => calls.reduce((a, b) => a + b, 0);
/** The octaves the valleys add at a point: what the world with them costs over the world without, asked in the same state. */
function extra(x: number, z: number): number {
  off.sample(SEED, x, z);
  calls.length = 0;
  off.sample(SEED, x, z);
  const without = octaves();
  on.sample(SEED, x, z);
  calls.length = 0;
  on.sample(SEED, x, z);
  return octaves() - without;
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
    // The axis's two octaves past the straight mouth, then the floor's width and its height beyond the head of tide (one each), the relief and the river's wander (one each):
    // the mouth pays the relief, and the wander where a short estuary's head of tide is already near.
    expect(byStretch.get("mouth")).toBeLessThanOrEqual(2);
    expect(byStretch.get("estuary")).toBeLessThanOrEqual(6);
    expect(byStretch.get("floor")).toBeLessThanOrEqual(6);
    expect(byStretch.get("plateau")).toBeLessThanOrEqual(6);
    expect(worst).toBe(6);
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
});
