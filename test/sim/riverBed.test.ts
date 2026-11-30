import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  AXIS, FORM, HEAD_HALF, PRO, REACH, RIVER_BED, RIVER_POOL_SCOUR, RIVER_RIFFLE_RISE, RIVER_CUT_FROM, RIVER_CUT_WHOLE, RIVER_DEPTH, RIVER_LATTICE, RIVER_PERSIST_CELLS, RIVER_SWALE, SHAPE,
  axisInto, profileInto, riverBedInto, riverExtremaOf, riverReachInto, riverReady, valleyInto, type Valley,
} from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * The river's bed (`riverBedInto`): a level along each valley that the cut is carved down to, made of the floor's height: reaches between divides and sinks (extrema of the floor, the weak ones cancelled by
 * persistence), a monotone control point to each 40 m, a cubic B-spline of them, and a join to the sea at the head of tide. Every case here is over 200 valleys: 20 seeds, valleys -4 to 5.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const SEEDS = [20261121, 7, 42, 1, 99, 24301, 2234311469, 3, 8, 5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const KS = [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
const FAR = 60000;

/** Every valley of the 200, made new each time asked (a new valley has made nothing yet). */
function eachValley(each: (v: Valley, seed: number, k: number) => void): number {
  let n = 0;
  for (const seed of SEEDS) {
    for (const k of KS) {
      each(valleyOfWorld(world, seed, k), seed, k);
      n++;
    }
  }
  return n;
}

const headOf = (v: Valley): number => v.sb + v.le;

/** The bed at `s`, its slope with it. */
function bedAt(v: Valley, s: number): { b: number; bD: number } {
  riverReady(v, s);
  riverBedInto(v, s);
  return { b: RIVER_BED.b, bD: RIVER_BED.bD };
}

/** Makes the bed's lattice for the valley from short of the head of tide to `FAR` m beyond it. */
function warm(v: Valley): void {
  const head = headOf(v);
  for (let s = head - RIVER_CUT_FROM; s <= head + FAR + 2 * RIVER_LATTICE; s += RIVER_LATTICE) riverReady(v, s);
}

describe("the bed's reaches", () => {
  it("alternate divides and sinks from a divide, a good way apart, and are the same read through a window of any width past the persistence's", () => {
    let divides = 0;
    let shortest = Infinity;
    const n = eachValley((v) => {
      const a = riverExtremaOf(v, 6, RIVER_PERSIST_CELLS);
      const b = riverExtremaOf(v, 6, 2 * RIVER_PERSIST_CELLS + 1);
      expect(a.s).toEqual(b.s);
      expect(a.k).toEqual(b.k);
      expect(a.s.length).toBeGreaterThan(1);
      a.k.forEach((kind, i) => {
        expect(kind).toBe(i % 2 === 0 ? 1 : -1);
        if (kind > 0) divides++;
        if (i > 0) shortest = Math.min(shortest, (a.s[i] as number) - (a.s[i - 1] as number));
      });
      // The first divide is some way up the river, so that the head's reach is a reach.
      expect((a.s[0] as number) - headOf(v)).toBeGreaterThan(1500);
    });
    expect(n).toBe(200);
    expect(divides).toBeGreaterThan(300);
    // A reach is many control points long, so a turn's two neighbours are the reach's own.
    expect(shortest).toBeGreaterThan(8 * RIVER_LATTICE);
  }, timeLimit(120_000));
});

describe("the bed", () => {
  it("has an exact slope along the valley, from short of the head of tide to far inland", () => {
    const rand = rng(12);
    const e = 1e-3;
    let checked = 0;
    eachValley((v) => {
      const head = headOf(v);
      for (let i = 0; i < 400; i++) {
        const s = head - RIVER_CUT_FROM + RIVER_LATTICE + rand() * (FAR + RIVER_CUT_FROM);
        const here = bedAt(v, s);
        const fd = (bedAt(v, s + e).b - bedAt(v, s - e).b) / (2 * e);
        if (Math.abs(fd - here.bD) > 1e-7 + 1e-6 * Math.abs(here.bD)) throw new Error(`valley ${v.k} of ${v.salt}: s ${s - head} from the head: slope ${here.bD} against ${fd}`);
        checked++;
      }
    });
    expect(checked).toBe(200 * 400);
  }, timeLimit(120_000));

  it("is monotone in every reach (to rounding, 1e-9 m): rising to a divide and falling to the sink beyond it, over 200 valleys and 60 km, finite everywhere", () => {
    let checked = 0;
    let flat = 0;
    eachValley((v) => {
      warm(v);
      const head = headOf(v);
      const turns = v.river.extS.map((s) => head + Math.round((s - head) / RIVER_LATTICE) * RIVER_LATTICE);
      let reach = 0;
      let last = NaN;
      for (let s = head - RIVER_CUT_FROM; s <= head + FAR; s += 5) {
        // A sample within half a step of a turn is the turn's: the slope there is 0, and the next reach begins.
        const before = reach;
        while (reach < turns.length && s > (turns[reach] as number) + 2.5) reach++;
        if (reach !== before) last = NaN;
        const b = bedAt(v, s).b;
        expect(Number.isFinite(b)).toBe(true);
        if (!Number.isNaN(last)) {
          // Reach 0 and every even one rise to a divide (the turn after them); odd ones fall to a sink.
          const rising = reach % 2 === 0;
          if (rising ? b < last - 1e-9 : b > last + 1e-9) throw new Error(`valley ${v.k} of ${v.salt}: the bed ${rising ? "falls" : "rises"} from ${last} to ${b} at ${s - head} m from the head of tide, in reach ${reach}`);
          if (b === last) flat++;
          checked++;
        }
        last = b;
      }
    });
    expect(checked).toBeGreaterThan(200 * 12000);
    // Flat only where the lattice is (the sink's two neighbours are equal).
    expect(flat).toBeLessThan(checked / 10);
  }, timeLimit(240_000));

  it("stands under the floor by the swale's depth or more, and by the river's whole depth (and more) where the floor is not within 1.5 m of its reach's divide", () => {
    let swale = 0;
    let samples = 0;
    let worst = -Infinity;
    let deepest = 0;
    eachValley((v) => {
      warm(v);
      const head = headOf(v);
      const ext = v.river.extS;
      const rand = rng(v.salt);
      for (let i = 0; i < 400; i++) {
        const s = head + 300 + rand() * (FAR - 300);
        // The reach's divide: the next extremum if it is a divide (the reach drains seaward), else the one before.
        let n = 0;
        while (n < ext.length && (ext[n] as number) < s) n++;
        const next = ext[n] as number;
        const nextIsDivide = (v.river.extK[n] as number) > 0;
        const fd = nextIsDivide ? (v.river.extF[n] as number) : (v.river.extF[n - 1] as number);
        void next;
        const b = bedAt(v, s).b;
        profileInto(v, s);
        worst = Math.max(worst, b - (PRO.fl - RIVER_SWALE));
        deepest = Math.max(deepest, PRO.fl - b);
        samples++;
        if (fd - PRO.fl < 1.5) swale++;
        // Under the floor by the swale and the river's depth by the divide's height (the lattice's own rule), a little less where the spline averages its points.
        else expect(PRO.fl - b, `valley ${v.k} of ${v.salt} at ${s - head}`).toBeGreaterThan(RIVER_DEPTH - 0.05);
      }
    });
    // The spline of control points that are each under the floor less the swale is under it to rounding.
    expect(worst).toBeLessThan(1e-5);
    // Carried through a hump of the floor the bed is deeper, by the hump's height at most (the persistence's drop) and a metre.
    expect(deepest).toBeLessThan(RIVER_DEPTH + 4 + 1);
    // Within 1.5 m of the divide's height only a share of the river's length (the floor is flat on top of a plateau's swell).
    expect(swale).toBeGreaterThan(0);
    expect(swale / samples).toBeLessThan(0.4);
  }, timeLimit(120_000));

  it("is made the same whatever was asked first: cold, warm and out of order builds are bit-equal", () => {
    const rand = rng(404);
    let compared = 0;
    for (const [seed, k] of [[20261121, 0], [7, 1], [42, -1], [1, 2], [99, 3]] as const) {
      const cold = valleyOfWorld(world, seed, k);
      const ordered = valleyOfWorld(world, seed, k);
      const shuffled = valleyOfWorld(world, seed, k);
      const head = headOf(cold);
      const points: number[] = [];
      for (let i = 0; i < 600; i++) points.push(head - RIVER_CUT_FROM + rand() * (FAR + RIVER_CUT_FROM));
      // One valley is asked in order of s, after being made whole; one in a random order; one a point at a time, cold.
      warm(ordered);
      const sorted = [...points].sort((a, b) => a - b);
      const want = sorted.map((s) => bedAt(ordered, s));
      points.forEach((s) => bedAt(shuffled, s));
      sorted.forEach((s, i) => {
        const got = bedAt(shuffled, s);
        expect(Object.is(got.b, (want[i] as { b: number }).b)).toBe(true);
        expect(Object.is(got.bD, (want[i] as { bD: number }).bD)).toBe(true);
        compared++;
      });
      // Far first, then near.
      const far = valleyOfWorld(world, seed, k);
      for (let i = sorted.length - 1; i >= 0; i--) {
        const got = bedAt(far, sorted[i] as number);
        expect(Object.is(got.b, (want[i] as { b: number }).b)).toBe(true);
      }
      expect(Object.is(bedAt(cold, sorted[300] as number).b, (want[300] as { b: number }).b)).toBe(true);
    }
    expect(compared).toBe(5 * 600);
  }, timeLimit(120_000));

  it("is a channel under the sea from 200 m short of the head of tide to 100 m beyond it, with the banks' tops dry at 100 m beyond it", () => {
    let sections = 0;
    let lowestTop = Infinity;
    eachValley((v, seed) => {
      warm(v);
      const head = headOf(v);
      for (let s = head - RIVER_CUT_WHOLE; s <= head + HEAD_HALF; s += 5) expect(bedAt(v, s).b, `valley ${v.k} of ${seed} at ${s - head}`).toBeLessThan(-1);
      const s = head + HEAD_HALF;
      const x = v.cx + s;
      axisInto(v, s);
      const axis = AXIS.a;
      expect(valleyInto(v, x, axis, 400, 0, 50, 0, 0)).toBe(true);
      const zc = axis + SHAPE.vc;
      const top = SHAPE.hw + SHAPE.run;
      for (const sign of [-1, 1]) {
        const h = world.sample(seed, x, zc + sign * (top + 1)).h;
        lowestTop = Math.min(lowestTop, h);
        expect(h, `valley ${v.k} of ${seed}: the bank's top, ${sign}`).toBeGreaterThan(0);
      }
      sections++;
    });
    expect(sections).toBe(200);
    expect(lowestTop).toBeGreaterThan(1);
  }, timeLimit(120_000));

  it("holds the river's wander to the axis at the head of tide, and lets it out over 600 m", () => {
    let atHead = 0;
    let inland = 0;
    eachValley((v) => {
      const head = headOf(v);
      for (const [ds, bound] of [[0, 0.041], [RIVER_CUT_WHOLE * -1, 0.041], [800, 0.321]] as const) {
        const s = head + ds;
        riverReady(v, s);
        axisInto(v, s);
        profileInto(v, s);
        const wf = PRO.wf;
        // A point on the axis (the cut's own centre is asked of the stage).
        valleyInto(v, v.cx + s, AXIS.a, 400, 0, 50, 0, 0);
        if (ds === 0) atHead = Math.max(atHead, Math.abs(SHAPE.vc) / wf);
        if (ds === 800) inland = Math.max(inland, Math.abs(SHAPE.vc) / wf);
        expect(Math.abs(SHAPE.vc) / wf).toBeLessThan(bound);
      }
    });
    expect(atHead).toBeGreaterThan(0.002);
    expect(atHead).toBeLessThan(0.041);
    expect(inland).toBeGreaterThan(0.1);
  }, timeLimit(120_000));
});

describe("the bed's lattice is made without a sample's registers", () => {
  it("changes no answer when a block is built in the middle of a sample: a world asked cold, the same point asked again and a world warmed along every valley first agree to the bit", async () => {
    const cold = await loadValleyWorld(plain({ valleys: {} }));
    const warmed = await loadValleyWorld(plain({ valleys: {} }));
    const seeds = [20261121, 7, 42];
    const ks = [0, 1, -1, 2];
    const coastX = (w: typeof cold, seed: number, z0: number): number => -(w.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
    // The warmed world is asked along each valley, in order of s: every unit of its lattice is made, mid-sample, by asks of another order and other points than the test's.
    for (const seed of seeds) {
      for (const k of ks) {
        const z0 = warmed.olympic.valleyZAt(seed, k) as number;
        const cx = coastX(warmed, seed, z0);
        for (let s = 800; s < 47000; s += 37) warmed.sample(seed, cx + s, z0 + (s % 211) - 100);
      }
    }
    const before = cold.valleys.riverBuildCounts();
    const rand = rng(77);
    let builds = 0;
    for (let i = 0; i < 6000; i++) {
      const seed = seeds[i % seeds.length] as number;
      const k = ks[i % ks.length] as number;
      const z0 = cold.olympic.valleyZAt(seed, k) as number;
      const cx = coastX(cold, seed, z0);
      // Mostly in the river's reach, in a random order along the valley, so that most of the first asks of a unit come in the middle of a sample.
      const x = cx + 1500 + rand() * 45000;
      const z = z0 + (rand() - 0.5) * 900;
      const units = cold.valleys.riverBuildCounts().units;
      const a = cold.sample(seed, x, z);
      if (cold.valleys.riverBuildCounts().units > units) builds++;
      const again = cold.sample(seed, x, z);
      const b = warmed.sample(seed, x, z);
      for (const key of ["h", "dx", "dz"] as const) {
        expect(Object.is(a[key], again[key])).toBe(true);
        expect(Object.is(a[key], b[key])).toBe(true);
      }
    }
    // Many of the cold world's asks made a unit of the lattice in the middle of the sample (the counts are the module's own: the warmed world's builds are in them too, so the cold ones are counted by the change over the ask).
    expect(builds).toBeGreaterThan(5);
    expect(cold.valleys.riverBuildCounts().units).toBeGreaterThan(before.units);
  }, timeLimit(240_000));
});

describe("the bed's riffles and pools", () => {
  /** The cut's centre at `s` of valley `v`, the stage run there (it leaves `SHAPE`, `FORM` and `REACH` for the point `off` metres from the centre). */
  function at(v: Valley, s: number, off: number): { x: number; z: number } {
    riverReady(v, s);
    axisInto(v, s);
    const x = v.cx + s;
    const axis = AXIS.a;
    valleyInto(v, x, axis, 400, 0, 100, 0, 0);
    const z = axis + SHAPE.vc + off;
    valleyInto(v, x, z, 400, 0, 100, 0, 0);
    return { x, z };
  }

  it("raise the bed by a riffle's rise at most and lower it by a pool's scour at most, nothing above the head of tide's window or at a divide, and are both common", () => {
    let riffles = 0;
    let pools = 0;
    let n = 0;
    let atDivides = 0;
    let highest = -Infinity;
    let lowest = Infinity;
    eachValley((v) => {
      const head = headOf(v);
      const rand = rng(v.salt ^ 0x77);
      for (let i = 0; i < 300; i++) {
        const s = head + 100 + rand() * 40000;
        const off = (rand() - 0.5) * 20;
        at(v, s, off);
        expect(FORM.h).toBeGreaterThanOrEqual(0);
        expect(FORM.h).toBeLessThanOrEqual(1);
        const bf = FORM.bf;
        highest = Math.max(highest, bf);
        lowest = Math.min(lowest, bf);
        if (FORM.riffle > 0.5) riffles++;
        if (FORM.pool > 0.5) pools++;
        n++;
      }
      // Under the river's window nothing; at a divide's control point nothing, to the bit.
      at(v, head - 150, 0);
      expect(FORM.bf).toBe(0);
      riverReady(v, head + 1000);
      for (let e = 0; e < v.river.extS.length && (v.river.extS[e] as number) < head + 60000; e += 2) {
        const sd = head + Math.round(((v.river.extS[e] as number) - head) / RIVER_LATTICE) * RIVER_LATTICE;
        at(v, sd, 0);
        riverReachInto(v, sd);
        expect(Math.abs(sd - REACH.dS)).toBeLessThan(1e-6);
        // (The divide's bed is the lattice's own closed form, the spline's value there to rounding: the factor is its cube of a rounding.)
        expect(FORM.h).toBeLessThan(1e-30);
        expect(Math.abs(FORM.bf)).toBeLessThan(1e-30);
        atDivides++;
      }
    });
    expect(n).toBe(200 * 300);
    expect(highest).toBeLessThanOrEqual(RIVER_RIFFLE_RISE + 1e-9);
    expect(highest).toBeGreaterThan(0.5 * RIVER_RIFFLE_RISE);
    expect(lowest).toBeGreaterThanOrEqual(-RIVER_POOL_SCOUR - 1e-9);
    expect(lowest).toBeLessThan(-0.5 * RIVER_POOL_SCOUR);
    // Both are common along the river's centre and neither is everywhere.
    expect(riffles / n).toBeGreaterThan(0.03);
    expect(riffles / n).toBeLessThan(0.5);
    expect(pools / n).toBeGreaterThan(0.01);
    expect(pools / n).toBeLessThan(0.5);
    expect(atDivides).toBeGreaterThan(300);
  }, timeLimit(120_000));

  it("have exact derivatives in the sample, over the bed and its bank, up and down the river", () => {
    const rand = rng(31);
    const e = 1e-3;
    let checked = 0;
    let worst = 0;
    eachValley((v, seed) => {
      const head = headOf(v);
      for (let i = 0; i < 40; i++) {
        const s = head + 100 + rand() * 40000;
        const off = (rand() - 0.5) * 60;
        const { x, z } = at(v, s, off);
        const here = world.sample(seed, x, z);
        const dxFd = (world.sample(seed, x + e, z).h - world.sample(seed, x - e, z).h) / (2 * e);
        const dzFd = (world.sample(seed, x, z + e).h - world.sample(seed, x, z - e).h) / (2 * e);
        const errX = Math.abs(dxFd - here.dx) - 2e-5 * (1 + Math.abs(here.dx));
        const errZ = Math.abs(dzFd - here.dz) - 2e-5 * (1 + Math.abs(here.dz));
        worst = Math.max(worst, errX, errZ);
        if (errX > 0 || errZ > 0) throw new Error(`valley ${v.k} of ${seed}: s ${s - head}: dx ${here.dx} against ${dxFd}, dz ${here.dz} against ${dzFd}`);
        checked++;
      }
    });
    expect(checked).toBe(200 * 40);
  }, timeLimit(120_000));

  it("leave every bank under the slope at which the engine paints rock (0.55), over 200 valleys and 40 km", () => {
    let steepest = 0;
    let sections = 0;
    eachValley((v, seed) => {
      const head = headOf(v);
      const rand = rng(v.salt ^ 0x99);
      for (let i = 0; i < 40; i++) {
        const s = head + 100 + rand() * 40000;
        const { x, z } = at(v, s, 0);
        for (let off = -45; off <= 45; off += 1.5) {
          const g = world.sample(seed, x, z + off);
          steepest = Math.max(steepest, Math.hypot(g.dx, g.dz));
        }
        sections++;
      }
    });
    expect(sections).toBe(200 * 40);
    expect(steepest).toBeLessThan(0.55);
    // Measured 0.46 before the pools and 0.51 with them (an outer bank, 1 in 3, a pool at its foot).
    expect(steepest).toBeGreaterThan(0.3);
  }, timeLimit(120_000));
});

/** Folds doubles into 64 bits, by their own bits (`valleyDigest.test.ts`'s). */
class Digest {
  private a = 0x811c9dc5 | 0;
  private b = 0x01000193 | 0;
  private readonly f = new Float64Array(1);
  private readonly u = new Uint32Array(this.f.buffer);
  count = 0;
  add(n: number): void {
    this.f[0] = n;
    const lo = this.u[0] as number, hi = this.u[1] as number;
    this.a = Math.imul(this.a ^ lo, 0x01000193);
    this.a = Math.imul(this.a ^ hi, 0x01000193);
    this.b = Math.imul(this.b ^ hi, 0x85ebca6b) + lo | 0;
    this.b = (this.b << 13) | (this.b >>> 19);
    this.count++;
  }
  hex(): string {
    return (this.a >>> 0).toString(16).padStart(8, "0") + (this.b >>> 0).toString(16).padStart(8, "0");
  }
}

describe("the pinned bed", () => {
  it("pins the divides and sinks and the bed along them, to the bit: the river's identity (two peers must agree on it)", () => {
    const d = new Digest();
    const rand = rng(0xbed);
    for (const seed of [20261121, 1, 6, 24301]) {
      for (const k of [0, 1, -2, 5]) {
        const v = valleyOfWorld(world, seed, k);
        const head = headOf(v);
        const ext = riverExtremaOf(v, 5, RIVER_PERSIST_CELLS);
        for (const e of ext.s) d.add(e);
        for (const e of ext.k) d.add(e);
        for (let i = 0; i < 400; i++) {
          const s = head - RIVER_CUT_FROM + rand() * (i < 100 ? 3000 : 70000);
          const at = bedAt(v, s);
          d.add(at.b);
          d.add(at.bD);
        }
      }
    }
    expect({ count: d.count, digest: d.hex() }).toEqual(PIN_BED);
  }, timeLimit(60_000));
});

/** Pinned when the bed was made (`riverBed.test.ts`): a change to a number of the bed or to its order moves it. */
const PIN_BED = { count: 12962, digest: "1444f26d55f8ce40" };
