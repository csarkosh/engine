import { describe, expect, it, vi } from "vitest";
import "../../src/sim/montane.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant, activeTerrainVariantName, setActiveTerrainVariant } from "../../src/sim/terrain.js";
import { GROUND_KEPT, createGroundField, type GroundField } from "../../src/sim/ground.js";
import type { Vec3 } from "../../src/sim/core.js";
import { timeLimit } from "../../testing/timeLimit.js";

/**
 * The ground field keeps its last GROUND_KEPT answers of `heightAt`, `normalAt` and `standNormalY`, each for the
 * very same (x, z), the sign of zero included. A hit is what a recomputation gives, to the bit; the samples
 * the variant is asked for are counted by a spy on its `sample`.
 */

registerOlympic(null);

const SEED = 1;
const variant = activeTerrainVariant();
const realSample = variant.sample;
let samples = 0;
variant.sample = (seed, x, z) => {
  samples++;
  return realSample(seed, x, z);
};

function counted<T>(f: () => T): { value: T; samples: number } {
  const before = samples;
  const value = f();
  return { value, samples: samples - before };
}

/** A fixed spread of points (a plain linear congruence, no randomness) over 6 km, steep ground and rock bands among them. */
function points(n: number, spread = 6000, seedA = 12345): [number, number][] {
  const out: [number, number][] = [];
  let a = seedA;
  const next = (): number => {
    a = (Math.imul(a, 1103515245) + 12345) >>> 0;
    return a / 4294967296;
  };
  for (let i = 0; i < n; i++) out.push([(next() - 0.5) * spread, (next() - 0.5) * spread]);
  return out;
}

/**
 * What one ask costs when nothing of the field's own is kept: asked of a field with no store, twice, the second time
 * (the rock layer's loudness at a lattice corner is read once for the whole module, and the first ask pays for it).
 */
function fullCost(f: (field: GroundField) => unknown): number {
  const bare = createGroundField(SEED, null, true, false);
  f(bare);
  return counted(() => f(bare)).samples;
}

type Answers = { h: number; nx: number; ny: number; nz: number; stand: number };
function ask(field: GroundField, x: number, z: number, scratch: Vec3): Answers {
  const h = field.heightAt(x, z);
  field.normalAt(x, z, scratch);
  const stand = field.standNormalY?.(x, z) ?? Number.NaN;
  return { h, nx: scratch.x, ny: scratch.y, nz: scratch.z, stand };
}
function same(a: Answers, b: Answers): boolean {
  return Object.is(a.h, b.h) && Object.is(a.nx, b.nx) && Object.is(a.ny, b.ny) && Object.is(a.nz, b.nz) && Object.is(a.stand, b.stand);
}

/** A sequence in which each key is asked again at once, after seven others, after eight others, and with the zeros of either sign. */
function sequence(): [number, number][] {
  const pool = points(12000, 6000, 777);
  const out: [number, number][] = [];
  let p = 0;
  const fresh = (): [number, number] => pool[p++ % pool.length] as [number, number];
  while (p < 11300) {
    const a = fresh();
    out.push(a, a); // at once
    const b = fresh();
    out.push(b);
    for (let i = 0; i < 7; i++) out.push(fresh());
    out.push(b); // after seven others: kept
    const c = fresh();
    out.push(c);
    for (let i = 0; i < 8; i++) out.push(fresh());
    out.push(c); // after eight others: replaced
    const d = fresh();
    out.push([0, d[1]], [-0, d[1]], [0, d[1]], [d[0], 0], [d[0], -0], [d[0], 0], [-0, -0], [0, 0], [-0, 0], [0, -0], [-0, -0]);
    out.push([Number.NaN, d[1]], [Number.NaN, d[1]]);
  }
  return out;
}

describe("the ground field's store", () => {
  it("answers every point as a field with no store does, to the bit, over 20,000 asks with repeats", () => {
    const kept = createGroundField(SEED);
    const bare = createGroundField(SEED, null, true, false);
    const seq = sequence();
    expect(seq.length).toBeGreaterThanOrEqual(20000);
    const a: Vec3 = { x: 0, y: 0, z: 0 };
    const b: Vec3 = { x: 0, y: 0, z: 0 };
    let layer = 0;
    const stands = new Set<number>();
    let withStore = 0;
    let without = 0;
    for (const [x, z] of seq) {
      const got = counted(() => ask(kept, x, z, a));
      const want = counted(() => ask(bare, x, z, b));
      withStore += got.samples;
      without += want.samples;
      if (!same(got.value, want.value)) throw new Error(`differs at (${x}, ${z})`);
      // Witnesses that the walk meets both kinds of ground: where the rock layer lifts the ground off the terrain's own
      // height, and more than one answer of the stand.
      if (Number.isFinite(x) && got.value.h !== realSample(SEED, x, z).h) layer++;
      if (Number.isFinite(got.value.stand)) stands.add(got.value.stand);
    }
    expect(layer).toBeGreaterThan(100);
    expect(stands.size).toBeGreaterThanOrEqual(2);
    expect(withStore).toBeLessThan(without);
  }, timeLimit(240_000));

  it("keeps a key for seven others and drops it at the eighth; the sign of zero and not-a-number are different keys", () => {
    const field = createGroundField(SEED);
    const o: Vec3 = { x: 0, y: 0, z: 0 };
    const others = points(40, 6000, 99);
    const cost = (f: () => unknown): number => counted(f).samples;
    const target: [number, number] = [310.25, -415.5];
    const first = fullCost((f) => f.heightAt(...target));
    expect(first).toBeGreaterThan(0);
    expect(cost(() => field.heightAt(...target))).toBe(first);
    expect(cost(() => field.heightAt(...target))).toBe(0);
    for (let i = 0; i < GROUND_KEPT - 1; i++) field.heightAt(...(others[i] as [number, number]));
    expect(cost(() => field.heightAt(...target))).toBe(0);
    for (let i = 10; i < 10 + GROUND_KEPT; i++) field.heightAt(...(others[i] as [number, number]));
    expect(cost(() => field.heightAt(...target))).toBe(first);
    // Each function has a store of its own.
    expect(cost(() => field.normalAt(...target, o))).toBe(fullCost((f) => f.normalAt(...target, o)));
    expect(cost(() => field.normalAt(...target, o))).toBe(0);
    expect(cost(() => field.standNormalY?.(...target))).toBe(fullCost((f) => f.standNormalY?.(...target)));
    expect(cost(() => field.standNormalY?.(...target))).toBe(0);
    // Zeros of either sign, and NaN.
    const zero = fullCost((f) => f.heightAt(0, 5));
    expect(zero).toBeGreaterThan(0);
    expect(cost(() => field.heightAt(0, 5))).toBe(zero);
    expect(cost(() => field.heightAt(-0, 5))).toBe(zero);
    expect(cost(() => field.heightAt(0, 5))).toBe(0);
    const nan = fullCost((f) => f.heightAt(Number.NaN, 5));
    expect(cost(() => field.heightAt(Number.NaN, 5))).toBe(nan);
    expect(cost(() => field.heightAt(Number.NaN, 5))).toBe(nan);
  });

  it("a key that is not a number takes no slot: the eight answers held stay held through any number of such asks", () => {
    const field = createGroundField(SEED);
    const o: Vec3 = { x: 0, y: 0, z: 0 };
    const held = points(GROUND_KEPT, 3000, 31);
    for (const [x, z] of held) {
      field.heightAt(x, z);
      field.normalAt(x, z, o);
      field.standNormalY?.(x, z);
    }
    for (let i = 0; i < 40; i++) {
      field.heightAt(Number.NaN, 5 + i);
      field.heightAt(7, Number.NaN);
      field.normalAt(Number.NaN, Number.NaN, o);
      field.standNormalY?.(Number.NaN, i);
    }
    for (const [x, z] of held) {
      expect(counted(() => field.heightAt(x, z)).samples).toBe(0);
      expect(counted(() => field.normalAt(x, z, o)).samples).toBe(0);
      expect(counted(() => field.standNormalY?.(x, z)).samples).toBe(0);
    }
  });

  it("forgets its answers when another terrain variant is active, and agrees with a field with no store under each", () => {
    const names = ["olympic", "montane"];
    const kept = createGroundField(SEED);
    const bare = createGroundField(SEED, null, true, false);
    const pts = points(300, 3000, 8);
    const a: Vec3 = { x: 0, y: 0, z: 0 };
    const b: Vec3 = { x: 0, y: 0, z: 0 };
    const was = activeTerrainVariantName();
    let differs = 0;
    try {
      let first: Answers[] = [];
      // Each pass begins at the points the store held when the last one ended (the order turns about each time).
      let pass = 0;
      for (const name of [...names, "olympic"]) {
        setActiveTerrainVariant(name);
        const forward = pass++ % 2 === 0;
        const at = forward ? pts : [...pts].reverse();
        const put = (rows: Answers[]): Answers[] => (forward ? rows : [...rows].reverse());
        const got = put(at.map(([x, z]) => ask(kept, x, z, a)));
        const want = put(at.map(([x, z]) => ask(bare, x, z, b)));
        // The asks again, as a hit.
        const again = put(at.map(([x, z]) => ask(kept, x, z, a)));
        for (let i = 0; i < pts.length; i++) {
          expect(same(got[i] as Answers, want[i] as Answers)).toBe(true);
          expect(same(again[i] as Answers, want[i] as Answers)).toBe(true);
        }
        if (name === "olympic" && first.length === 0) first = got;
        else if (name === "montane") differs = got.filter((g, i) => !same(g, first[i] as Answers)).length;
        else expect(got.every((g, i) => same(g, first[i] as Answers))).toBe(true);
      }
    } finally {
      setActiveTerrainVariant(was);
    }
    // The two variants give different ground, so a store not forgotten would have shown it.
    expect(differs).toBeGreaterThan(100);
  });

  it("does not hand out its stored normal: a caller's change of the answer it was given changes no later answer", () => {
    const field = createGroundField(SEED);
    const o: Vec3 = { x: 0, y: 0, z: 0 };
    field.normalAt(120.5, 80.25, o);
    const want = { ...o };
    o.x = 99;
    o.y = 99;
    o.z = 99;
    const again: Vec3 = { x: 0, y: 0, z: 0 };
    field.normalAt(120.5, 80.25, again);
    expect(again).toEqual(want);
  });

  /** The car's tick: `driveCar`'s 20 `heightAt` asks with water about (the deepest wheel before and after, the axles' slope before and after, the feet, the stand). */
  const AXLE_FRONT = 1.434;
  const AXLE_REAR = -1.218;
  const TRACK = 1.464;
  function carTick(field: GroundField, car: { x: number; z: number }, hx: number, hz: number): void {
    const wheels = (): [number, number][] => {
      const rx = hz;
      const rz = -hx;
      const half = TRACK / 2;
      const fx = car.x + hx * AXLE_FRONT;
      const fz = car.z + hz * AXLE_FRONT;
      const bx = car.x + hx * AXLE_REAR;
      const bz = car.z + hz * AXLE_REAR;
      return [[fx - rx * half, fz - rz * half], [fx + rx * half, fz + rz * half], [bx - rx * half, bz - rz * half], [bx + rx * half, bz + rz * half]];
    };
    const axles = (): void => {
      field.heightAt(car.x + hx * AXLE_FRONT, car.z + hz * AXLE_FRONT);
      field.heightAt(car.x + hx * AXLE_REAR, car.z + hz * AXLE_REAR);
    };
    const four = (): void => {
      for (const [x, z] of wheels()) field.heightAt(x, z);
    };
    four(); // deepestWheel at the start
    axles(); // carEnv's slope
    car.x += hx * 0.5; // stepCar: 0.5 m a tick
    car.z += hz * 0.5;
    four(); // the feet
    four(); // deepestWheel after
    axles(); // the climb check's slope
    four(); // the final height
  }

  // 200 ticks of 20 asks: 4000 asks, of which 1200 are new points (6 a tick) with the store.
  const WITHOUT = 27700;
  const WITH = 8342;

  it("a car's tick makes at most half the samples with the store that it makes without", () => {
    const run = (field: GroundField): number => {
      const car = { x: -250.37, z: 410.61 };
      return counted(() => {
        for (let t = 0; t < 200; t++) carTick(field, car, 0.6, 0.8);
      }).samples;
    };
    run(createGroundField(SEED, null, true, false)); // the module's loudness memo, filled once
    const withStore = run(createGroundField(SEED));
    const without = run(createGroundField(SEED, null, true, false));
    expect(without).toBe(WITHOUT);
    expect(withStore).toBe(WITH);
    expect(withStore * 2).toBeLessThanOrEqual(without);
  });

  it("two fields of one seed asked in different orders answer alike", () => {
    const pts = points(3000, 6000, 4242);
    const a = createGroundField(SEED);
    const b = createGroundField(SEED);
    const oa: Vec3 = { x: 0, y: 0, z: 0 };
    const ob: Vec3 = { x: 0, y: 0, z: 0 };
    const first = pts.map(([x, z]) => ask(a, x, z, oa));
    // The other asks backwards, each point twice and between two others', and the points of the first's repeats.
    const second: Answers[] = new Array(pts.length);
    for (let i = pts.length - 1; i >= 0; i--) {
      const [x, z] = pts[i] as [number, number];
      const [ux, uz] = pts[(i * 7) % pts.length] as [number, number];
      ask(b, ux, uz, ob);
      second[i] = ask(b, x, z, ob);
      ask(b, x, z, ob);
    }
    for (let i = 0; i < pts.length; i++) expect(same(first[i] as Answers, second[i] as Answers)).toBe(true);
  }, timeLimit(120_000));

  it("a field's store is its own: a second field of the same seed is served none of the first's answers", () => {
    const a = createGroundField(SEED);
    const b = createGroundField(SEED);
    const o: Vec3 = { x: 0, y: 0, z: 0 };
    for (const [x, z] of points(6, 3000, 5)) {
      const cost = fullCost((f) => f.heightAt(x, z));
      expect(cost).toBeGreaterThan(0);
      expect(counted(() => a.heightAt(x, z)).samples).toBe(cost);
      expect(counted(() => a.heightAt(x, z)).samples).toBe(0);
      expect(counted(() => b.heightAt(x, z)).samples).toBe(cost);
      const ncost = fullCost((f) => f.normalAt(x, z, o));
      expect(counted(() => a.normalAt(x, z, o)).samples).toBe(ncost);
      expect(counted(() => a.normalAt(x, z, o)).samples).toBe(0);
      expect(counted(() => b.normalAt(x, z, o)).samples).toBe(ncost);
      const scost = fullCost((f) => f.standNormalY?.(x, z));
      expect(counted(() => a.standNormalY?.(x, z)).samples).toBe(scost);
      expect(counted(() => a.standNormalY?.(x, z)).samples).toBe(0);
      expect(counted(() => b.standNormalY?.(x, z)).samples).toBe(scost);
    }
  });

  it("with a place laid over the coast, whose ground changes and which has a trail, a field with the store answers as one without", async () => {
    vi.resetModules();
    await import("../../src/sim/montane.js");
    const olympic = await import("../../src/sim/olympic.js");
    const ground = await import("../../src/sim/ground.js");
    // A strongly bent ground (slopes past the rock's threshold), and a trail across it.
    olympic.registerOlympic({
      tunables: {},
      shapeD: (_seed, x, z, _u, _uDz, base) => ({
        h: base.h + 30 * Math.sin(x / 25) * Math.cos(z / 21),
        dx: base.dx + (30 * Math.cos(x / 25) * Math.cos(z / 21)) / 25,
        dz: base.dz - (30 * Math.sin(x / 25) * Math.sin(z / 21)) / 21,
      }),
    });
    const nodes = [{ x: -400, z: -300, h: 0, u: 0 }, { x: 0, z: 100, h: 0, u: 0 }, { x: 400, z: -200, h: 0, u: 0 }];
    const trail = { nodes, edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }] } as unknown as Parameters<typeof ground.createGroundField>[1];
    const kept = ground.createGroundField(SEED, trail);
    const bare = ground.createGroundField(SEED, trail, true, false);
    const a: Vec3 = { x: 0, y: 0, z: 0 };
    const b: Vec3 = { x: 0, y: 0, z: 0 };
    const terrain = await import("../../src/sim/terrain.js");
    const pool = points(2400, 900, 2718);
    let risen = 0;
    const stands = new Set<number>();
    const askBoth = (x: number, z: number): void => {
      const got = ask(kept, x, z, a);
      const want = ask(bare, x, z, b);
      if (!same(got, want)) throw new Error(`differs at (${x}, ${z})`);
      if (got.h !== terrain.elevationSampleAt(SEED, x, z).h) risen++;
      stands.add(got.stand);
    };
    // Each point at once, after seven others, and with fresh ones between.
    for (let i = 0; i < pool.length; i++) {
      const [x, z] = pool[i] as [number, number];
      askBoth(x, z);
      askBoth(x, z);
      for (let k = 1; k <= 7; k++) askBoth(...(pool[(i + k) % pool.length] as [number, number]));
      askBoth(x, z);
    }
    // The rock layer stands somewhere (the ground is raised) and both stand values occur.
    expect(risen).toBeGreaterThan(0);
    expect(stands.size).toBe(2);
  }, timeLimit(120_000));
});
