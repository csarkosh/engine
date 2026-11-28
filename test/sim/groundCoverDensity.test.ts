import { describe, expect, it } from "vitest";
import "../../src/sim/montane.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant } from "../../src/sim/terrain.js";
import { GROUND_COVER, groundCover, groundCoverInto } from "../../src/sim/clutter.js";
import { forestDensity, forestDensityCalls } from "../../src/sim/vegetation.js";
import { RING_CELLS, WEIGHTS2_STRIDE, createRingSamples } from "../../src/game/clipmap.js";
import { BLADE_CELL, bladeCellAt } from "../../src/game/bladeField.js";
import { DUFF_CELL, duffCellAt } from "../../src/game/duffField.js";
import { elevationSampleAt } from "../../src/sim/terrain.js";
import { NO_STITCH, PATCH_CELL, PATCH_NEAR_SPACING, facePatchGeometry } from "../../src/game/facePatches.js";
import { classifySurface } from "../../src/game/terrainSurface.js";
import { waterGroundAt } from "../../src/game/waterGround.js";

/**
 * The forest's density is worked out once a point: `groundCoverInto` leaves the density it asked on the way, and the
 * callers (the ring's vertices, a rock face's vertices, the blade and duff cells) take it instead of asking again.
 */

registerOlympic(null);

const SEED = 1;
const START_X = (-22 + 0.5) * PATCH_CELL;
const START_Z = (-30 + 0.5) * PATCH_CELL;

/** A fixed spread of points over land, beach, high ground and a road's band (a plain lattice walk, no randomness). */
function points(n: number): [number, number][] {
  const out: [number, number][] = [];
  let a = 12345;
  const next = (): number => {
    a = (Math.imul(a, 1103515245) + 12345) >>> 0;
    return a / 4294967296;
  };
  for (let i = 0; i < n; i++) out.push([(next() - 0.5) * 6000, (next() - 0.5) * 6000]);
  return out;
}

describe("groundCoverInto", () => {
  it("leaves groundCover's grass and duff, and the forest's density where it asked one", () => {
    const variant = activeTerrainVariant();
    let withRho = 0;
    let without = 0;
    for (const [x, z] of points(20000)) {
      const s = variant.sample(SEED, x, z);
      const want = groundCover(SEED, x, z, s);
      groundCoverInto(SEED, x, z, s);
      expect(Object.is(GROUND_COVER.grass, want.grass)).toBe(true);
      expect(Object.is(GROUND_COVER.duff, want.duff)).toBe(true);
      if (GROUND_COVER.hasRho) {
        withRho++;
        expect(Object.is(GROUND_COVER.rho, forestDensity(SEED, x, z, s))).toBe(true);
      } else without++;
    }
    expect(withRho).toBeGreaterThan(100);
    expect(without).toBeGreaterThan(100);
  });

  it("a point with no density leaves hasRho false though the last had one", () => {
    const variant = activeTerrainVariant();
    let sawTrue = false;
    let sawFalseAfterTrue = false;
    for (const [x, z] of points(4000)) {
      const s = variant.sample(SEED, x, z);
      groundCoverInto(SEED, x, z, s);
      if (GROUND_COVER.hasRho) sawTrue = true;
      else if (sawTrue) sawFalseAfterTrue = true;
    }
    expect(sawTrue).toBe(true);
    expect(sawFalseAfterTrue).toBe(true);
  });
});

describe("a ring and a rock face", () => {
  it("a ring's sampling asks the forest's density at most once a vertex", () => {
    const before = forestDensityCalls();
    createRingSamples(SEED, 0, START_X, START_Z, 2);
    const calls = forestDensityCalls() - before;
    const side = RING_CELLS + 1;
    expect(calls).toBe(side * side);
  });

  it("a rock face's patch asks it at most once a vertex", () => {
    const before = forestDensityCalls();
    const p = facePatchGeometry(SEED, -22, -30, PATCH_NEAR_SPACING, NO_STITCH);
    expect(p).not.toBeNull();
    expect(forestDensityCalls() - before).toBeLessThanOrEqual((p?.vertexCount ?? 0));
  });

  it("the values the callers derive from the register equal those of the two calls", () => {
    const variant = activeTerrainVariant();
    for (let i = 0; i < 64; i++) {
      const x = START_X + i * 2;
      const z = START_Z + i * 1.5;
      const s = variant.sample(SEED, x, z);
      const gc = groundCover(SEED, x, z, s);
      const rho = forestDensity(SEED, x, z, s);
      groundCoverInto(SEED, x, z, s);
      const duff = GROUND_COVER.duff;
      const grass = GROUND_COVER.grass;
      const canopy = GROUND_COVER.hasRho ? GROUND_COVER.rho : forestDensity(SEED, x, z, s);
      expect(Object.is(grass, gc.grass)).toBe(true);
      expect(Object.is(duff, gc.duff)).toBe(true);
      expect(Object.is(canopy, rho)).toBe(true);
      const a = classifySurface(SEED, x, z, s.h, Math.hypot(s.dx, s.dz), canopy, duff, waterGroundAt(SEED, x, z, s.h));
      const b = classifySurface(SEED, x, z, s.h, Math.hypot(s.dx, s.dz), rho, gc.duff, waterGroundAt(SEED, x, z, s.h));
      expect(a).toEqual(b);
    }
  });
});

/** What the old path stores for one point: the two calls, then the classification, narrowed as the arrays narrow it. */
function reference(x: number, z: number, s: ReturnType<typeof elevationSampleAt>) {
  const gc = groundCover(SEED, x, z, s);
  const canopy = forestDensity(SEED, x, z, s);
  const { albedo, weights } = classifySurface(SEED, x, z, s.h, Math.hypot(s.dx, s.dz), canopy, gc.duff, waterGroundAt(SEED, x, z, s.h));
  return {
    colors: [albedo.r, albedo.g, albedo.b, 1],
    weights: [weights.grass, weights.forestFloor, weights.rock, weights.sand],
    weights2: [weights.pebble, weights.detail, gc.duff, canopy],
    cover: Math.min(1, gc.grass),
    grass: gc.grass,
  };
}

/** Every element of the array's slice at `at` is, by `Object.is`, the reference value narrowed to 32 bits. */
function sameSlice(got: Float32Array, at: number, want: number[]): boolean {
  return want.every((v, i) => Object.is(got[at + i], Math.fround(v)));
}

describe("the callers against a point by point reference", () => {
  it("a ring's colours, weights and cover, with grass and bare ground both in it", () => {
    const ring = createRingSamples(SEED, 0, START_X, START_Z, 2);
    const side = RING_CELLS + 1;
    let grassy = 0;
    let bare = 0;
    let bad = 0;
    for (let iz = 0; iz < side; iz++) {
      for (let ix = 0; ix < side; ix++) {
        const x = ring.originX + ix * ring.spacing;
        const z = ring.originZ + iz * ring.spacing;
        const s = elevationSampleAt(SEED, x, z);
        const at = iz * side + ix;
        const want = reference(x, z, s);
        if (want.grass > 0) grassy++;
        else bare++;
        const ok =
          sameSlice(ring.colors, at * 4, want.colors) &&
          sameSlice(ring.weights, at * 4, want.weights) &&
          sameSlice(ring.weights2, at * WEIGHTS2_STRIDE, want.weights2) &&
          Object.is(ring.cover[at], Math.fround(want.cover));
        if (!ok) bad++;
      }
    }
    expect(grassy).toBeGreaterThan(100);
    expect(bare).toBeGreaterThan(100);
    expect(bad).toBe(0);
  });

  it("a rock face's colours, weights and cover, with grass and bare ground both in the cell", () => {
    // A cell of seed 1 with grass in some vertices and trees but no grass cover in others, so both paths of the density run.
    const ci = -29;
    const cj = -9;
    const p = facePatchGeometry(SEED, ci, cj, PATCH_NEAR_SPACING, NO_STITCH);
    expect(p).not.toBeNull();
    if (p === null) return;
    const n = Math.round(PATCH_CELL / PATCH_NEAR_SPACING);
    const side = n + 1;
    let grassy = 0;
    let bare = 0;
    let bareWithForest = 0;
    let bad = 0;
    for (let iz = 0; iz < side; iz++) {
      for (let ix = 0; ix < side; ix++) {
        const x = ci * PATCH_CELL + ix * PATCH_NEAR_SPACING;
        const z = cj * PATCH_CELL + iz * PATCH_NEAR_SPACING;
        const at = iz * side + ix;
        const want = reference(x, z, elevationSampleAt(SEED, x, z));
        if (want.grass > 0) grassy++;
        else {
          bare++;
          if (want.weights2[3] !== 0) bareWithForest++;
        }
        const ok =
          sameSlice(p.colors, at * 4, want.colors) &&
          sameSlice(p.weights, at * 4, want.weights) &&
          sameSlice(p.weights2, at * 4, want.weights2) &&
          Object.is(p.cover[at], Math.fround(want.cover));
        if (!ok) bad++;
      }
    }
    expect(grassy).toBeGreaterThan(100);
    expect(bare).toBeGreaterThan(100);
    expect(bareWithForest).toBeGreaterThan(100);
    expect(bad).toBe(0);
  });

  // A returned blade or duff cell has grass-side cover above its floor, so the ground cover always asked the density
  // for it: the fallback (`hasRho` false) cannot occur there, and only the register path is exercised.
  it("a blade cell's canopy is the forest's density at its own point", () => {
    let returned = 0;
    const ci0 = Math.floor(START_X / BLADE_CELL);
    const cj0 = Math.floor(START_Z / BLADE_CELL);
    for (let ci = ci0; ci < ci0 + 300; ci++) {
      for (let cj = cj0; cj < cj0 + 300; cj++) {
        const cell = bladeCellAt(SEED, ci, cj);
        if (cell === null) continue;
        returned++;
        const s = elevationSampleAt(SEED, cell.x, cell.z);
        expect(Object.is(cell.canopy, forestDensity(SEED, cell.x, cell.z, s))).toBe(true);
      }
    }
    expect(returned).toBeGreaterThan(100);
  });

  it("a duff cell's canopy is the forest's density at its own point", () => {
    let returned = 0;
    const ci0 = Math.floor(START_X / DUFF_CELL);
    const cj0 = Math.floor(START_Z / DUFF_CELL);
    for (let ci = ci0; ci < ci0 + 100; ci++) {
      for (let cj = cj0; cj < cj0 + 100; cj++) {
        const cell = duffCellAt(SEED, ci, cj);
        if (cell === null) continue;
        returned++;
        const s = elevationSampleAt(SEED, cell.x, cell.z);
        expect(Object.is(cell.canopy, forestDensity(SEED, cell.x, cell.z, s))).toBe(true);
      }
    }
    expect(returned).toBeGreaterThan(100);
  });
});
