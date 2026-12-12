import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant, activeTerrainVariantName, registerTerrainVariant, setActiveTerrainVariant } from "../../src/sim/terrain.js";
import { seaGroundAt } from "../../src/game/seaGround.js";
import { snapOrigin } from "../../src/game/clipmap.js";
import {
  WATER_RING_CELLS, commitWaterRingMove, createWaterRingSamples, updateWaterRingSamples, waterRingEnteredInto, waterRingKeptInto,
  waterRingMove, waterRingMovedH, type WaterRingSamples,
} from "../../src/game/water.js";

registerOlympic(null);

/**
 * The water ring's move split in two (`water.ts`): where a ring would move for a camera place, and its heights there
 * computed without touching it, then made its own. The split gives the arrays `updateWaterRingSamples` gave before it
 * was written with them (a copy of that body is kept here), the worker's way of making them (the entered samples
 * alone, the page's copy of the kept ones after) gives the same, and a ring scrolled along any walk is the ring built
 * fresh where the walk ends.
 */
const SIDE = WATER_RING_CELLS + 1;
const SEED = 11;

/** A ground that runs below and above the level, with no period a ring's step could alias. */
const field = (x: number, z: number): number => 3 * Math.sin(x / 17.3) + 2.5 * Math.cos(z / 23.1) - 1.2 + 0.01 * Math.sin((x - z) / 3.7);

const original = activeTerrainVariantName();
const base = activeTerrainVariant();
registerTerrainVariant({ ...base, name: "sea-move-field", sample: (_seed, x, z) => ({ h: field(x, z), dx: 0, dz: 0 }) });
beforeAll(() => setActiveTerrainVariant("sea-move-field"));
afterAll(() => setActiveTerrainVariant(original));

/** `updateWaterRingSamples` as it stood before the split, the test's own copy, so it pins the arrays independently. */
function oldUpdate(ring: WaterRingSamples, seed: number, camX: number, camZ: number): boolean {
  const ox = snapOrigin(camX, ring.spacing);
  const oz = snapOrigin(camZ, ring.spacing);
  if (ox === ring.originX && oz === ring.originZ) return false;
  const shiftX = Math.round((ox - ring.originX) / ring.spacing);
  const shiftZ = Math.round((oz - ring.originZ) / ring.spacing);
  const oldH = ring.h;
  ring.h = new Float32Array(SIDE * SIDE);
  ring.originX = ox;
  ring.originZ = oz;
  for (let iz = 0; iz < SIDE; iz++) {
    for (let ix = 0; ix < SIDE; ix++) {
      const fromIx = ix + shiftX;
      const fromIz = iz + shiftZ;
      if (fromIx >= 0 && fromIx < SIDE && fromIz >= 0 && fromIz < SIDE) ring.h[iz * SIDE + ix] = oldH[fromIz * SIDE + fromIx] as number;
      else ring.h[iz * SIDE + ix] = seaGroundAt(seed, ox + ix * ring.spacing, oz + iz * ring.spacing);
    }
  }
  return true;
}

const copy = (ring: WaterRingSamples): WaterRingSamples => ({ ...ring, h: ring.h.slice() });

/** Places along a walk for a ring of `spacing`: along x, along z, diagonally, back, by less than a step, and a jump past the ring's side. */
function walk(spacing: number): [number, number][] {
  const side = WATER_RING_CELLS * spacing;
  const at: [number, number][] = [[0.3, -0.7]];
  const step = (dx: number, dz: number, n: number): void => {
    for (let i = 0; i < n; i++) {
      const [x, z] = at[at.length - 1] as [number, number];
      at.push([x + dx, z + dz]);
    }
  };
  step(1.7 * spacing, 0, 6);
  step(0, 2.3 * spacing, 6);
  step(3.1 * spacing, -2.9 * spacing, 5);
  step(-5.3 * spacing, 0.4 * spacing, 4);
  step(0.2 * spacing, 0.1 * spacing, 3);
  step(1.4 * side, -0.6 * side, 1);
  step(0, 37.5 * spacing, 1);
  step(-0.3 * side, 1.2 * side, 1);
  return at;
}

describe("the water ring's move, split", () => {
  it("gives the arrays the old update gave, by the split and by the worker's entered samples, over walks on both axes, diagonals and jumps", () => {
    for (const level of [0, 1, 3, 6]) {
      const places = walk(2 ** level);
      const [x0, z0] = places[0] as [number, number];
      const whole = createWaterRingSamples(SEED, level, x0, z0);
      const before = copy(whole);
      const split = copy(whole);
      const worker = copy(whole);
      let moves = 0;
      for (const [x, z] of places.slice(1)) {
        const was = oldUpdate(before, SEED, x, z);
        expect(updateWaterRingSamples(whole, SEED, x, z)).toBe(was);

        const to = waterRingMove(split, x, z);
        expect(to !== null).toBe(was);
        if (to !== null) {
          commitWaterRingMove(split, to, waterRingMovedH(split, SEED, to));
        }

        const move = waterRingMove(worker, x, z);
        if (move !== null) {
          // What the worker sends: the entered samples alone, in a fresh array; the page then copies what the ring keeps.
          const entered = waterRingEnteredInto(SEED, level, { originX: worker.originX, originZ: worker.originZ }, move, new Float32Array(SIDE * SIDE));
          commitWaterRingMove(worker, move, waterRingKeptInto(worker, move, entered));
          moves++;
        }

        for (const ring of [whole, split, worker]) {
          expect(ring.originX).toBe(before.originX);
          expect(ring.originZ).toBe(before.originZ);
          expect(ring.h).toEqual(before.h);
        }
      }
      expect(moves).toBeGreaterThan(10);
      // Scrolled along the walk, the ring is the one built fresh where it ends.
      const [xe, ze] = places[places.length - 1] as [number, number];
      expect(whole.h).toEqual(createWaterRingSamples(SEED, level, xe, ze).h);
    }
  });

  it("does not change the ring while computing its heights at a new origin, nor share its array", () => {
    const ring = createWaterRingSamples(SEED, 2, 5, 5);
    const kept = copy(ring);
    const to = waterRingMove(ring, 5 + 9 * ring.spacing, 5 - 4 * ring.spacing);
    expect(to).not.toBeNull();
    const h = waterRingMovedH(ring, SEED, to as NonNullable<typeof to>);
    expect(h).not.toBe(ring.h);
    expect(ring.originX).toBe(kept.originX);
    expect(ring.originZ).toBe(kept.originZ);
    expect(ring.h).toEqual(kept.h);
  });

  it("says no move where the snapped origin stands, and writes nothing that enters where nothing does", () => {
    const ring = createWaterRingSamples(SEED, 1, 40, -12);
    expect(waterRingMove(ring, 40 + 0.5, -12 + 0.5)).toBeNull();
    const h = new Float32Array(SIDE * SIDE).fill(7);
    waterRingEnteredInto(SEED, 1, ring, ring, h);
    expect(h.every((v) => v === 7)).toBe(true);
  });
});
