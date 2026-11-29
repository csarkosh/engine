/**
 * The water's bed is rebaked a strip at a time: a new square copies what the held
 * grid already has and samples only the points that are new, at most a row's worth of
 * samples a frame (BED_ROWS_PER_FRAME rows of `texels`). The sampler is a counting
 * stand-in, so nothing heavy runs.
 */
import { describe, expect, it, vi } from "vitest";
import {
  BED_GRID, bakeBed, bakeSamples, bedNeedsRebake, bedOriginFor, bedOutsideSquare, beginBake, bakeRows, createBedGrid, type BedGrid,
} from "../../src/game/bedHeight.js";
import { BED_ROWS_PER_FRAME, createBedFollow } from "../../src/game/bedFollow.js";
import type { QualityTier } from "../../src/game/quality.js";

const counter = vi.hoisted(() => {
  const state = { lattice: 0, all: 0, spacing: 1 };
  /** A smooth pure field with no ties, so a wrong copy shows. */
  function field(x: number, z: number): number {
    return Math.sin(x * 0.0137) * 41.3 + Math.cos(z * 0.0071 + x * 0.0023) * 25.9 + Math.sin((x + z) * 0.31) * 0.77;
  }
  return { state, field };
});

vi.mock("../../src/sim/terrain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/sim/terrain.js")>()),
  elevationAt(_seed: number, x: number, z: number): number {
    counter.state.all++;
    // Only the bed's lattice points (centres at (k + 0.5) cells) are counted: the
    // water check reads its nine points on whole cells.
    if (Math.abs((x / counter.state.spacing) % 1) === 0.5) counter.state.lattice++;
    return counter.field(x, z);
  },
}));

const SEED = 7;

function reference(tier: QualityTier, originX: number, originZ: number): Float32Array {
  const { texels, spacing } = BED_GRID[tier];
  const out = new Float32Array(texels * texels);
  for (let iz = 0; iz < texels; iz++) {
    for (let ix = 0; ix < texels; ix++) {
      out[iz * texels + ix] = counter.field(originX + (ix + 0.5) * spacing, originZ + (iz + 0.5) * spacing);
    }
  }
  return out;
}

function sameValues(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

type BakeRecord = { started: number; finished: number; samples: number; expected: number; insideHeld: boolean };
type Run = { bakes: BakeRecord[]; dropped: number; maxPerFrame: number; swaps: number };

/** Steps a follow along `path` and mirrors its bakes from outside, checking every grid swapped in. */
function run(tier: QualityTier, path: (frame: number) => [number, number], frames: number): Run {
  const { texels, spacing } = BED_GRID[tier];
  counter.state.spacing = spacing;
  const [x0, z0] = path(0);
  const follow = createBedFollow(tier, SEED, [], Number.POSITIVE_INFINITY, x0, z0);
  follow.step(x0, z0);
  expect(sameValues(follow.grid.heights, reference(tier, follow.grid.originX, follow.grid.originZ))).toBe(true);
  const out: Run = { bakes: [], dropped: 0, maxPerFrame: 0, swaps: 0 };
  let open: (BakeRecord & { newOx: number; newOz: number; heldOx: number; heldOz: number }) | null = null;
  for (let f = 1; f <= frames; f++) {
    const [x, z] = path(f);
    const held = follow.grid;
    if (open !== null && bedOutsideSquare(open.newOx, open.newOz, texels, spacing, x, z)) {
      out.dropped++;
      open = null;
    }
    if (open === null && bedNeedsRebake(held, x, z)) {
      const newOx = bedOriginFor(x, texels, spacing);
      const newOz = bedOriginFor(z, texels, spacing);
      const heldOx = held.originX;
      const heldOz = held.originZ;
      const dx = Math.round((newOx - heldOx) / spacing);
      const dz = Math.round((newOz - heldOz) / spacing);
      const overlap = Math.max(0, texels - Math.abs(dx)) * Math.max(0, texels - Math.abs(dz));
      open = { started: f, finished: -1, samples: 0, expected: texels * texels - overlap, insideHeld: false, newOx, newOz, heldOx, heldOz };
    }
    counter.state.lattice = 0;
    const changed = follow.step(x, z);
    out.maxPerFrame = Math.max(out.maxPerFrame, counter.state.lattice);
    if (open !== null) open.samples += counter.state.lattice;
    if (changed) {
      out.swaps++;
      expect(open).not.toBeNull();
      const g = follow.grid;
      expect(g).not.toBe(held);
      expect([g.originX, g.originZ]).toEqual([open!.newOx, open!.newOz]);
      expect(sameValues(g.heights, reference(tier, g.originX, g.originZ))).toBe(true);
      open!.finished = f;
      open!.insideHeld = !bedOutsideSquare(open!.heldOx, open!.heldOz, texels, spacing, x, z);
      out.bakes.push(open!);
      open = null;
    }
  }
  return out;
}

const straight = (fps: number, sign = 1) => (f: number): [number, number] => [1000.3, 2000.7 + (sign * 30 * f) / fps];

describe("the bed's bound a frame", () => {
  it("is a row's worth of samples, 256 on high and medium and 128 on low", () => {
    expect(BED_ROWS_PER_FRAME * BED_GRID.high.texels).toBe(256);
    expect(BED_ROWS_PER_FRAME * BED_GRID.medium.texels).toBe(256);
    expect(BED_ROWS_PER_FRAME * BED_GRID.low.texels).toBe(128);
  });
});

describe("a strip bake", () => {
  const bound = (tier: QualityTier) => BED_ROWS_PER_FRAME * BED_GRID[tier].texels;

  for (const tier of ["high", "medium", "low"] as const) {
    it(`${tier}: straight along z at 30 m/s for 600 m at 60 frames a second, every grid swapped in equals a whole bake, the samples are the new points, no frame passes the bound`, () => {
      const r = run(tier, straight(60), 1200);
      expect(r.swaps).toBeGreaterThanOrEqual(8);
      expect(r.dropped).toBe(0);
      expect(r.maxPerFrame).toBeLessThanOrEqual(bound(tier));
      for (const b of r.bakes) expect(b.samples).toBe(b.expected);
    });
  }

  for (const [tier, frames] of [["high", 64], ["medium", 64], ["low", 32]] as const) {
    for (const fps of [60, 45]) {
      it(`${tier}: at 30 m/s straight at ${fps} frames a second every bake that starts finishes in ${frames} frames, with the camera still in the held square`, () => {
        const r = run(tier, straight(fps), Math.round((fps * 600) / 30));
        expect(r.bakes.length).toBeGreaterThanOrEqual(8);
        expect(r.dropped).toBe(0);
        for (const b of r.bakes) {
          expect(b.finished - b.started + 1).toBe(frames);
          expect(b.insideHeld).toBe(true);
        }
      });
    }
  }

  it("a reversal: back along z, a bake that moves the square further is two strips' worth of columns and still exact", () => {
    const path = (f: number): [number, number] => [1000.3, 2000.7 + (f <= 600 ? 0.5 * f : 0.5 * (1200 - f))];
    for (const tier of ["high", "low"] as const) {
      const r = run(tier, path, 1200);
      expect(r.swaps).toBeGreaterThanOrEqual(4);
      expect(r.dropped).toBe(0);
      expect(r.maxPerFrame).toBeLessThanOrEqual(bound(tier));
      for (const b of r.bakes) expect(b.samples).toBe(b.expected);
    }
  });

  it("straight back along z at 30 m/s takes a bake of twice the strip (the snap moves the square 128 m that way) and none is dropped", () => {
    const r = run("high", straight(60, -1), 1200);
    expect(r.dropped).toBe(0);
    expect(r.bakes.length).toBeGreaterThanOrEqual(4);
    for (const b of r.bakes) {
      expect(b.samples).toBe(b.expected);
      expect(b.finished - b.started + 1).toBe(128);
    }
  });

  it("a diagonal: two strips, with only the points of neither strip copied", () => {
    for (const tier of ["high", "low"] as const) {
      const path = (f: number): [number, number] => [1000.3 + 0.35 * f, 2000.7 + 0.35 * f];
      const r = run(tier, path, 1500);
      expect(r.swaps).toBeGreaterThanOrEqual(6);
      expect(r.dropped).toBe(0);
      expect(r.maxPerFrame).toBeLessThanOrEqual(bound(tier));
      for (const b of r.bakes) expect(b.samples).toBe(b.expected);
      // A bake with both axes moved samples two strips less their corner.
      expect(r.bakes.some((b) => b.expected > 0 && b.expected < BED_GRID[tier].texels ** 2)).toBe(true);
    }
  });

  it("a jump of 2 km has no overlap: everything is new, nothing is copied from the held grid, and a bake open at the jump is dropped", () => {
    for (const tier of ["high", "low"] as const) {
      const path = (f: number): [number, number] => (f < 250 ? [1000.3, 2000.7 + 0.5 * f] : [3000.3, 4000.7 + 0.1 * (f - 250)]);
      const r = run(tier, path, 1200);
      const n = BED_GRID[tier].texels;
      expect(r.maxPerFrame).toBeLessThanOrEqual(bound(tier));
      for (const b of r.bakes) expect(b.samples).toBe(b.expected);
      expect(r.bakes.some((b) => b.expected === n * n)).toBe(true);
      expect(r.dropped).toBeGreaterThanOrEqual(1);
    }
  });

  it("a bake that is interrupted leaves the held grid as the source: only a finished, swapped-in grid is one", () => {
    const tier = "high";
    // 35 frames into a bake the camera steps back to a place inside the held square and outside the
    // bake's: the open bake is dropped, and the next one still copies from the held grid.
    const path = (f: number): [number, number] => (f < 130 ? [1000.3, 2000.7 + 0.5 * f] : [1000.3, 1900 + 0.1 * (f - 130)]);
    const r = run(tier, path, 900);
    expect(r.dropped).toBeGreaterThanOrEqual(1);
    for (const b of r.bakes) expect(b.samples).toBe(b.expected);
  });
});

describe("the strip's rules, on the functions", () => {
  const tier = "high";
  const { texels, spacing } = BED_GRID[tier];

  function held(originX: number, originZ: number): BedGrid {
    const g = createBedGrid(texels, spacing);
    counter.state.spacing = spacing;
    g.originX = originX;
    g.originZ = originZ;
    g.heights.set(reference(tier, originX, originZ));
    return g;
  }

  it("a bake whose origins differ by a part of a cell bakes everything", () => {
    const g = held(0.25, 0);
    const target = createBedGrid(texels, spacing);
    const bake = beginBake(target, 0, 0, g);
    counter.state.all = 0;
    while (!bakeRows(target, SEED, bake, 1)) { /* fill */ }
    expect(counter.state.all).toBe(texels * texels);
  });

  it("a held grid of another tier is no source", () => {
    const other = createBedGrid(BED_GRID.low.texels, BED_GRID.low.spacing);
    other.originX = 0;
    other.originZ = 0;
    const target = createBedGrid(texels, spacing);
    counter.state.spacing = spacing;
    const bake = beginBake(target, 128, 128, other);
    counter.state.lattice = 0;
    while (!bakeRows(target, SEED, bake, 1)) { /* fill */ }
    expect(counter.state.lattice).toBe(texels * texels);
  });

  it("a grid with nothing baked (origin not a number) is no source, and a grid is never its own", () => {
    const blank = createBedGrid(texels, spacing);
    const target = createBedGrid(texels, spacing);
    counter.state.spacing = spacing;
    for (const src of [blank, target]) {
      const bake = beginBake(target, 128, 128, src);
      counter.state.lattice = 0;
      while (!bakeRows(target, SEED, bake, 1)) { /* fill */ }
      expect(counter.state.lattice).toBe(texels * texels);
    }
  });

  it("a shift of exactly one extent has no overlap, and one cell short of it shares one column or row: every other point is sampled", () => {
    const n = texels;
    const cases: [number, number, number][] = [
      [256, 0, n * n], [-256, 0, n * n], [0, 256, n * n], [0, -256, n * n], [256, 256, n * n],
      [255, 0, n * n - n], [-255, 0, n * n - n], [0, 255, n * n - n], [0, -255, n * n - n], [255, 255, n * n - 1], [-255, 255, n * n - 1],
    ];
    for (const [dx, dz, fresh] of cases) {
      const newX = bedOriginFor(1000, texels, spacing);
      const newZ = bedOriginFor(1000, texels, spacing);
      const g = held(newX - dx, newZ - dz);
      const target = createBedGrid(texels, spacing);
      target.heights.fill(Number.NaN);
      const bake = beginBake(target, 1000, 1000, g);
      counter.state.all = 0;
      while (!bakeRows(target, SEED, bake, 1)) { /* fill */ }
      expect(counter.state.all).toBe(fresh);
      expect([target.originX, target.originZ]).toEqual([newX, newZ]);
      expect(sameValues(target.heights, reference(tier, newX, newZ))).toBe(true);
    }
  });

  it("a budget that is not a whole number above 0 bakes nothing in a call, and a fraction is rounded down", () => {
    counter.state.spacing = spacing;
    for (const budget of [0, 0.5, -1, Number.NaN, -0.5, Number.NEGATIVE_INFINITY]) {
      const target = createBedGrid(texels, spacing);
      const bake = beginBake(target, 1000, 1000, null);
      counter.state.all = 0;
      expect(bakeSamples(target, SEED, bake, budget)).toBe(false);
      expect(counter.state.all).toBe(0);
    }
    const target = createBedGrid(texels, spacing);
    const bake = beginBake(target, 1000, 1000, null);
    counter.state.all = 0;
    expect(bakeSamples(target, SEED, bake, 1.9)).toBe(false);
    expect(counter.state.all).toBe(1);
    expect(bakeSamples(target, SEED, bake, 2.5)).toBe(false);
    expect(counter.state.all).toBe(3);
  });

  it("a held grid is not looked at until a bake takes its first sample, so a bake begun and dropped costs the origin alone", () => {
    const g = held(0, 0);
    let reads = 0;
    const watched = { ...g };
    for (const key of ["originX", "originZ", "texels", "spacing"] as const) {
      const value = g[key];
      Object.defineProperty(watched, key, { get: () => { reads++; return value; } });
    }
    const target = createBedGrid(texels, spacing);
    beginBake(target, 1000, 1000, watched);
    expect(reads).toBe(0);
    bakeRows(target, SEED, beginBake(target, 1000, 1000, watched), 1);
    expect(reads).toBeGreaterThan(0);
  });

  it("over dry ground a camera outside the inner half makes no overlap search and no sample frame after frame", () => {
    counter.state.spacing = spacing;
    const follow = createBedFollow(tier, SEED, [], Number.NEGATIVE_INFINITY, 1000.3, 2000.7);
    follow.step(1000.3, 2000.7);
    const grid = follow.grid;
    let reads = 0;
    for (const key of ["originX", "originZ", "texels", "spacing"] as const) {
      const value = grid[key];
      Object.defineProperty(grid, key, { get: () => { reads++; return value; }, set: () => { throw new Error("written"); }, configurable: true });
    }
    // One call of the test that asks whether to rebake is what a frame reads of the held grid.
    const out: [number, number] = [1000.3, 2000.7 + 150];
    const perFrame = ((): number => {
      const before = reads;
      bedNeedsRebake(grid, out[0], out[1]);
      return reads - before;
    })();
    expect(bedNeedsRebake(grid, out[0], out[1])).toBe(true);
    follow.step(out[0], out[1]); // the first dry frame asks the nine points once
    counter.state.all = 0;
    reads = 0;
    for (let f = 0; f < 200; f++) expect(follow.step(out[0], out[1] + f * 0.01)).toBe(false);
    expect(counter.state.all).toBe(0);
    expect(reads).toBe(200 * perFrame);
  });

  it("a whole bake with bakeBed fills every texel from the sampler", () => {
    const g = createBedGrid(texels, spacing);
    counter.state.spacing = spacing;
    counter.state.lattice = 0;
    expect(bakeBed(g, SEED, 500, 700)).toBe(true);
    expect(counter.state.lattice).toBe(texels * texels);
    expect(sameValues(g.heights, reference(tier, g.originX, g.originZ))).toBe(true);
  });
});
