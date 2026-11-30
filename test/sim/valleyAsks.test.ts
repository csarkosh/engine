import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/** The reads a game with valleys asked of the engine: the natural ground (`valleyGroundAt`). */
const SEEDS = [20261121, 7, 42, 99];
const KS = [-1, 0, 1, 2];

/** A place with hooks of its own: its shape raises a hill over a band of the coast, so that the sample and the natural ground differ there. */
const hilly = (extra: Partial<CoastOverlay> = {}): CoastOverlay => plain({
  shapeD: (_seed, x, z, _u, _uDz, base) => (x * x + z * z < 160000 ? { h: base.h + 7, dx: base.dx + 0.01, dz: base.dz } : base),
  ...extra,
});

describe("valleyGroundAt", () => {
  for (const [name, place] of [["a plain place", plain({ valleys: {} })], ["a place with a shape of its own", hilly({ valleys: {} })]] as const) {
    it(`is valleyPadOver(valleyGroundOver(coastGround)) to the bit over thousands of points, in ${name}`, async () => {
      const world = await loadValleyWorld(place);
      const o = world.olympic;
      let points = 0;
      let changedByValley = 0;
      let changedByPad = 0;
      let differFromSample = 0;
      for (const seed of SEEDS) {
        for (const k of KS) {
          const z0 = o.valleyZAt(seed, k) as number;
          const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
          const rand = rng(seed + 31 * k);
          for (let n = 0; n < 160; n++) {
            // The mouth, the estuary, the bend where the road inland leaves the highway, and beyond.
            const x = cx - 300 + rand() * 2600;
            const z = z0 - 700 + rand() * 1400;
            const coast = o.coastGround(seed, x, z);
            const over = o.valleyGroundOver(seed, x, z, coast.u, coast.uDz, coast.ground);
            const want = o.valleyPadOver(seed, x, z, over);
            const got = o.valleyGroundAt(seed, x, z);
            expect(Object.is(got.h, want.h)).toBe(true);
            expect(Object.is(got.dx, want.dx)).toBe(true);
            expect(Object.is(got.dz, want.dz)).toBe(true);
            if (over.h !== coast.ground.h) changedByValley++;
            if (want.h !== over.h) changedByPad++;
            if (world.sample(seed, x, z).h !== got.h) differFromSample++;
            points++;
          }
        }
      }
      expect(points).toBe(SEEDS.length * KS.length * 160);
      // The valley's stage does change the ground over this region, and the sample (the place's shape, the road's corridors) differs from the natural ground in places.
      expect(changedByValley).toBeGreaterThan(300);
      expect(differFromSample).toBeGreaterThan(50);
      console.log(`valleyGroundAt: ${points} points, ${changedByValley} under the valley's stage, ${changedByPad} under the pad, ${differFromSample} where the sample differs`);
    }, timeLimit(120_000));
  }

  it("leaves the shape's hill out and is the coast's own ground where no valley reaches", async () => {
    const world = await loadValleyWorld(hilly({ valleys: {} }));
    const o = world.olympic;
    // Inside the hill, away from every valley's reach and the highway's corridors, the sample has the +7 m of the shape and the natural ground does not.
    let seen = 0;
    for (const seed of SEEDS) {
      // The hill stands within 400 m of the origin.
      const px = 0;
      const pz = 0;
      const inHill = o.valleyGroundAt(seed, px, pz).h;
      const coast = o.coastGround(seed, px, pz);
      const sample = world.sample(seed, px, pz).h;
      if (Math.abs(sample - inHill - 7) < 1e-9) seen++;
      expect(Object.is(inHill, o.valleyPadOver(seed, px, pz, o.valleyGroundOver(seed, px, pz, coast.u, coast.uDz, coast.ground)).h)).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
    const off = await loadValleyWorld(plain());
    for (const seed of SEEDS) {
      for (const [x, z] of [[0, 0], [-300, 900], [450, -1200]] as const) {
        const coast = off.olympic.coastGround(seed, x, z);
        const got = off.olympic.valleyGroundAt(seed, x, z);
        expect(Object.is(got.h, coast.ground.h)).toBe(true);
        expect(Object.is(got.dx, coast.ground.dx)).toBe(true);
        expect(Object.is(got.dz, coast.ground.dz)).toBe(true);
      }
    }
  }, timeLimit(60_000));
});
