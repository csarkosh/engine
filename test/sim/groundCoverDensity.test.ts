import { describe, expect, it } from "vitest";
import "../../src/sim/montane.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant } from "../../src/sim/terrain.js";
import { GROUND_COVER, groundCover, groundCoverInto } from "../../src/sim/clutter.js";
import { forestDensity, forestDensityCalls } from "../../src/sim/vegetation.js";
import { HALF_SIDE, createRingSamples } from "../../src/game/clipmap.js";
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
    const side = (HALF_SIDE + 1) / 2;
    expect(calls).toBeLessThanOrEqual(side * side);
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
