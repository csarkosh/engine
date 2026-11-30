import { describe, expect, it, vi } from "vitest";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import type { TerrainSample } from "../../src/sim/terrain.js";

/**
 * The coast's frame and the road's grade, kept for the last `(seed, z)` asked: a row of points at one z works
 * the frame out once, and every answer is the bit-for-bit answer a fresh computation gives. The coast is
 * registered once a module, so each case loads the modules anew and registers its own place.
 */

const place = (end: number, shift: number): CoastOverlay => ({
  tunables: {},
  blend: {
    end,
    windowD: (z: number) => ({ v: 0.5 + 0.5 * Math.sin(z / 300 + shift), dz: (0.5 * Math.cos(z / 300 + shift)) / 300 }),
  },
  shapeD: (_seed, _x, _z, _u, _uDz, base) => base,
});

/** A coast of its own, registered with `overlay`, and the asks the terrain makes of it. */
async function coast(overlay: CoastOverlay | null) {
  vi.resetModules();
  await import("../../src/sim/montane.js");
  const olympic = await import("../../src/sim/olympic.js");
  const terrain = await import("../../src/sim/terrain.js");
  olympic.registerOlympic(overlay);
  const v = terrain.terrainVariant("olympic");
  if (v === undefined || v.roadDistance === undefined || v.roadCenterX === undefined || v.coastDistance === undefined || v.coveMask === undefined) {
    throw new Error("the olympic variant is not registered");
  }
  return {
    corridor: (await import("../../src/sim/road.js")).ROAD_CORRIDOR_HALF,
    sample: v.sample,
    roadDistance: v.roadDistance,
    roadCenterX: v.roadCenterX,
    coastDistance: v.coastDistance,
    coveMask: v.coveMask,
    counts: olympic.olympicRowCounts,
  };
}
type Coast = Awaited<ReturnType<typeof coast>>;

const XS: number[] = [];
// The road runs 300 to 420 m west of x = 0 on these seeds: 129 points, 10 m apart, that cross its corridor.
for (let x = -480; x <= 800; x += 10) XS.push(x);

function row(c: Coast, seed: number, z: number): TerrainSample[] {
  return XS.map((x) => {
    const s = c.sample(seed, x, z);
    return { h: s.h, dx: s.dx, dz: s.dz };
  });
}
/** The same points, each asked after a point at another z, so nothing is kept from one to the next. */
function scattered(c: Coast, seed: number, z: number): TerrainSample[] {
  return XS.map((x) => {
    c.sample(seed, x, z + 777.25);
    const s = c.sample(seed, x, z);
    return { h: s.h, dx: s.dx, dz: s.dz };
  });
}
function same(a: readonly TerrainSample[], b: readonly TerrainSample[]): void {
  expect(a).toHaveLength(b.length);
  for (let i = 0; i < a.length; i++) {
    const p = a[i] as TerrainSample;
    const q = b[i] as TerrainSample;
    expect(Object.is(p.h, q.h)).toBe(true);
    expect(Object.is(p.dx, q.dx)).toBe(true);
    expect(Object.is(p.dz, q.dz)).toBe(true);
  }
}
const sameNumbers = (a: readonly number[], b: readonly number[]): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(Object.is(v, b[i])).toBe(true));
};

/**
 * What a place needs done to a coast before a count is taken of a row at z = 1234.5 of seed 5150: for a place with valleys, its first valley made (a valley's record is made
 * once, from the ground along the highway: hundreds of frames), by a sample inside its reach at a z whose grade lattice rows the row's do not share.
 */
const PLACES: readonly [string, () => CoastOverlay | null, (c: Coast, seed: number) => void][] = [
  ["no place", () => null, () => undefined],
  ["a place with a blend", () => place(600, 0), () => undefined],
  ["a place with valleys", () => ({ ...place(600, 0), valleys: {} }), (c, seed) => { c.sample(seed, 0, -1500); }],
];

describe.each(PLACES)("a row of one z (%s)", (name, overlay, warmValley) => {
  it("works the frame out once for 129 points, the grade at most once, and gives what scattered asks give", async () => {
    const seed = 4242;
    const z = 1234.5;
    const warm = scattered(await coast(overlay()), seed, z);
    const c = await coast(overlay());
    // Warm the cove's headlands and the grade's lattice at this very z: one sample inside the corridor.
    c.sample(seed, c.roadCenterX(seed, z), z);
    // Another row after it, so the kept frame and grade are those of another z.
    c.sample(seed, c.roadCenterX(seed, 5000), 5000);
    c.sample(seed, c.roadCenterX(seed, 5000), 5000);
    const before = c.counts();
    const got = row(c, seed, z);
    const after = c.counts();
    expect(XS.some((x) => c.roadDistance(seed, x, z) < c.corridor)).toBe(true);
    expect(after.frames - before.frames).toBe(1);
    expect(after.grades - before.grades).toBe(1);
    same(got, warm);
  });

  it("pays for a cold lattice in extra frames, once, and still gives the same row", async () => {
    const seed = 5150;
    const z = 1234.5;
    const c = await coast(overlay());
    c.sample(seed, 0, 5000);
    warmValley(c, seed);
    const before = c.counts();
    const got = row(c, seed, z);
    const after = c.counts();
    expect(XS.some((x) => c.roadDistance(seed, x, z) < c.corridor)).toBe(true);
    // Measured 6: the row's own frame (1), the four lattice rows the first corridor point misses (z / 480 floors
    // to 2, so rows 1 to 4: 4 frames, the last of which replaces the kept frame), and the next point's frame (1)
    // worked out again for z. Afterwards the lattice is warm and the rest of the row is served from the kept copy.
    // A place with valleys: 4 since the road inland (a valley's record reads the grade at the ends of its span, which warms the lattice rows of z = 0 that this row shares); the others 6.
    expect(after.frames - before.frames).toBe(name === "a place with valleys" ? 4 : 6);
    expect(after.grades - before.grades).toBe(1);
    same(got, scattered(await coast(overlay()), seed, z));
  });

  it("adds no frame to the road, the centreline, the coast distance and the cove asked at a point just sampled", async () => {
    const c = await coast(overlay());
    const seed = 99;
    const z = 40.5;
    // The first sample may fill the grade's lattice cold, which asks other rows' frames: ask twice.
    c.sample(seed, 123, z);
    c.sample(seed, 123, z);
    const before = c.counts().frames;
    c.roadDistance(seed, 123, z);
    c.roadCenterX(seed, z);
    c.coastDistance(seed, 123, z);
    c.coveMask(seed, 123, z);
    expect(c.counts().frames).toBe(before);
  });

  it("answers a point the same when the grade's lattice is cold and when it is warm", async () => {
    const seed = 913377;
    const z = 5000.25;
    const c = await coast(overlay());
    const cold = row(c, seed, z);
    same(row(c, seed, z), cold);
    same(scattered(c, seed, z), cold);
    same(row(await coast(overlay()), seed, z), cold);
  });

  it("tells z of 0 from -0, and a seed from another, as a fresh ask does", async () => {
    const c = await coast(overlay());
    const at = (k: Coast, seed: number, z: number): number[] => {
      const s = k.sample(seed, 300, z);
      return [s.h, s.dx, s.dz, k.roadCenterX(seed, z), k.coastDistance(seed, 300, z), k.roadDistance(seed, 300, z), k.coveMask(seed, 300, z)];
    };
    const asks: readonly (readonly [number, number])[] = [[11, 0], [11, -0], [12, -0], [11, 0], [21, 700], [22, 700], [21, 700]];
    const kept = asks.map(([seed, z]) => at(c, seed, z));
    for (let i = 0; i < asks.length; i++) {
      const [seed, z] = asks[i] as readonly [number, number];
      sameNumbers(kept[i] as number[], at(await coast(overlay()), seed, z));
    }
  });
});

describe("another place", () => {
  it("gives at a (seed, z) what that place gives when it is registered first", async () => {
    const seed = 31415;
    const z = 880.5;
    const a = await coast(place(600, 0));
    row(a, seed, z);
    const b = await coast(place(450, 1.3));
    const underB = row(b, seed, z);
    same(underB, row(await coast(place(450, 1.3)), seed, z));
    expect(underB.some((s, i) => !Object.is(s.h, (row(a, seed, z)[i] as TerrainSample).h))).toBe(true);
  });
});

describe("the kept frame is forgotten with the place", () => {
  it("serves what a place registered first gives, after asks made before it was registered", async () => {
    const seed = 27182;
    const z = 640.75;
    const xs = [-420, -350, -300, -150, 0, 200];
    const blended = place(450, 1.3);
    const fresh = async () => {
      vi.resetModules();
      const olympic = await import("../../src/sim/olympic.js");
      return olympic;
    };
    const first = await fresh();
    first.registerOlympic(blended);
    const wanted = xs.map((x) => first.olympicBaseSample(seed, x, z));
    const late = await fresh();
    for (const x of xs) late.olympicBaseSample(seed, x, z);
    late.registerOlympic(blended);
    const got = xs.map((x) => late.olympicBaseSample(seed, x, z));
    got.forEach((g, i) => same([g], [wanted[i] as TerrainSample]));
  });
});
