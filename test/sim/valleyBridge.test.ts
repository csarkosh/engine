import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { FILL_EDGE, GRADE_BUMP_REACH, SPAN_SCAN, WF_N, NARROWS_HALF } from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The coast highway over a valley's mouth: the grade line raised to the deck by a bump that reaches 440 m beyond each end of the span, the corridor's fill
 * taken away over the span so that the ground under the deck is the channel, the span's ends where the ground along the highway meets the deck, the
 * exported spans, and `valleyGroundOver` for a game's site.
 */

const SEEDS = [20261121, 7, 42, 2234311469];
const KS = Array.from({ length: 50 }, (_, i) => i - 25);

const world = await loadValleyWorld(plain({ valleys: {} }));
const off = await loadValleyWorld(plain());
const spans = SEEDS.flatMap((seed) => KS.map((k) => ({ seed, k, span: world.olympic.bridgeSpanFor(seed, k) as NonNullable<ReturnType<typeof world.olympic.bridgeSpanFor>> })));
const deck = 9;

describe("a bridge's span, over 200 valleys", () => {
  it("brackets the valley's mouth, with the highway's x and a grade of at least the deck at each end", () => {
    expect(spans.length).toBe(200);
    for (const { seed, k, span } of spans) {
      const z0 = world.olympic.valleyZAt(seed, k) as number;
      expect(span.k).toBe(k);
      expect(span.zA).toBeLessThan(z0);
      expect(span.zB).toBeGreaterThan(z0);
      expect(span.zA).toBeGreaterThanOrEqual(z0 - SPAN_SCAN - 1e-9);
      expect(span.zB).toBeLessThanOrEqual(z0 + SPAN_SCAN + 1e-9);
      expect(span.xA).toBe(world.olympic.roadCenterX(seed, span.zA));
      expect(span.xB).toBe(world.olympic.roadCenterX(seed, span.zB));
      expect(span.deckH).toBe(deck);
      expect(span.channelHalf).toBe(WF_N);
      // The raised line stands at the deck over the span, or at its own height where that is higher.
      expect(span.gradeA).toBeGreaterThanOrEqual(deck - 1e-9);
      expect(span.gradeB).toBeGreaterThanOrEqual(deck - 1e-9);
      // The water under it: the channel through the beach, whose banks now wander by a quarter of their reach each (so 63 to 109 m wide over 200 valleys of eight seeds, where it was 82 to 90 m): never under 60 m.
      expect(span.waterHalfWidth).toBeGreaterThanOrEqual(30);
      expect(span.waterHalfWidth).toBeLessThan(58);
    }
  });

  it("is 130 to 380 m long, mostly under 230, and ends where the ground along the highway reaches the deck less half a metre, or where the valley's ground ends", () => {
    const lengths = spans.map(({ span }) => span.zB - span.zA).sort((a, b) => a - b);
    // Measured over these 200: 136 to 370, the median 174, the 90th 225; with the banks' wander and the mouth's bar and spit the shortest is 118 (the same 200 valleys of eight seeds: 117 to 261 over 200 others). (With the span ending only at the ground's crossing of the deck, the cove's would run the 620 m the scan allows: the backshore stands at 3 m.)
    expect(lengths[0]).toBeGreaterThan(110);
    expect(lengths[lengths.length - 1]).toBeLessThan(400);
    expect(lengths[Math.floor(0.5 * lengths.length)]).toBeLessThan(200);
    expect(lengths[Math.floor(0.9 * lengths.length)]).toBeLessThan(260);
    let byGround = 0;
    let byValley = 0;
    for (const { seed, span } of spans) {
      for (const [z, outward] of [[span.zA, -1], [span.zB, 1]] as const) {
        const at = (zz: number): { over: boolean; h: number } => {
          const x = world.olympic.roadCenterX(seed, zz);
          const base = world.olympic.coastGround(seed, x, zz).ground;
          const over = world.olympic.valleyGroundOver(seed, x, zz, 0, 0, base);
          return { over: over !== base, h: over.h };
        };
        const outside = at(z + outward * 1e-4);
        const inside = at(z - outward * 1e-4);
        // Just inside the end the valley's ground is there and under the deck's height less half a metre ...
        expect(inside.over).toBe(true);
        expect(inside.h).toBeLessThan(deck - 0.5 + 1e-3);
        // ... and just outside it the ground has reached that height, or the valley's ground has ended.
        if (!outside.over) byValley++;
        else {
          expect(outside.h).toBeGreaterThanOrEqual(deck - 0.5 - 1e-3);
          byGround++;
        }
      }
    }
    // Where the highway runs on high ground the ground's crossing ends the span (353 of the 400 ends); at the cove and along low coasts the valley's ground does (47).
    expect(byGround + byValley).toBe(400);
    expect(byGround).toBeGreaterThan(40);
    expect(byValley).toBeGreaterThan(40);
  });

  it("keeps the ground under the deck below it, and the highway where the corridor makes it outside the span", () => {
    let under = 0;
    let outside = 0;
    for (const { seed, span } of spans.filter((_, i) => i % 4 === 0)) {
      // The corridor's fill is taken away over FILL_EDGE m inside each end, so inside that the ground under the deck is the ground itself (or the cut, where it is above the line).
      for (let z = span.zA + FILL_EDGE + 0.5; z <= span.zB - FILL_EDGE - 0.5; z += 3) {
        const ground = world.sample(seed, world.olympic.roadCenterX(seed, z), z).h;
        const grade = world.olympic.roadGradeAt(seed, z).h;
        expect(ground).toBeLessThan(Math.max(deck, grade) - 0.4 + 1e-6);
        expect(ground).toBeLessThanOrEqual(grade + 1e-9);
        under++;
      }
      // At the ends it is the corridor's whole, and on its way to the channel's ground inside them.
      for (const [z, inward] of [[span.zA, 1], [span.zB, -1]] as const) {
        const x = world.olympic.roadCenterX(seed, z);
        const grade = world.olympic.roadGradeAt(seed, z).h;
        const ground = world.olympic.valleyGroundOver(seed, x, z, 0, 0, world.olympic.coastGround(seed, x, z).ground).h;
        expect(world.sample(seed, x, z).h).toBeLessThanOrEqual(grade + 1e-9);
        expect(world.sample(seed, x, z).h).toBeGreaterThanOrEqual(Math.min(ground, grade) - 1e-9);
        const mid = world.olympic.roadCenterX(seed, z + inward * FILL_EDGE / 2);
        expect(world.sample(seed, mid, z + inward * FILL_EDGE / 2).h).toBeLessThanOrEqual(grade + 1e-9);
      }
      // (From 45 m beyond the span's end: the road inland leaves the highway there, on one bank, and its corridor is over the bed for its first 30 m.)
      for (let z = span.zB + 45; z < span.zB + GRADE_BUMP_REACH; z += 25) {
        const x = world.olympic.roadCenterX(seed, z);
        // On the bed the corridor makes the grade, to the bit: nothing of the valley is there.
        expect(world.sample(seed, x, z).h).toBe(world.olympic.roadGradeAt(seed, z).h);
        outside++;
      }
    }
    expect(under).toBeGreaterThan(300);
    expect(outside).toBeGreaterThan(300);
  });

  it("raises the grade by a bump whose steepest part is under 3 percent, to nothing beyond 440 m from each end", () => {
    let steepest = 0;
    let worstKey = "";
    for (const { seed, k, span } of spans) {
      // The line's own (the valleys off, the same coast) and the raised: their difference is the bump.
      for (let z = span.zA - GRADE_BUMP_REACH - 60; z <= span.zB + GRADE_BUMP_REACH + 60; z += 2) {
        const raw = off.olympic.roadGradeAt(seed, z);
        const raised = world.olympic.roadGradeAt(seed, z);
        if (z <= span.zA - GRADE_BUMP_REACH || z >= span.zB + GRADE_BUMP_REACH) {
          expect(Object.is(raised.h, raw.h) && Object.is(raised.dz, raw.dz)).toBe(true);
        }
        expect(raised.h).toBeGreaterThanOrEqual(raw.h - 1e-9);
        const slope = Math.abs(raised.dz - raw.dz);
        if (slope > steepest) { steepest = slope; worstKey = `${seed}/${k}`; }
      }
    }
    expect(worstKey).not.toBe("");
    // Measured over 200 valleys: 1.6 percent. (The plan's guess was 4.4 at the peak for a 300 m bump; 440 m is the designer's.)
    expect(steepest).toBeLessThan(0.03);
    expect(steepest).toBeGreaterThan(0.01);
  }, timeLimit(120_000));

  it("keeps the highway's centre line inside the narrows (to 75 m beyond the highway at the mouth) for all but the rare longest", () => {
    let outsideNarrows = 0;
    for (const { seed, k, span } of spans) {
      const z0 = world.olympic.valleyZAt(seed, k) as number;
      const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
      let far = 0;
      for (let z = span.zA; z <= span.zB; z += 2) far = Math.max(far, world.olympic.roadCenterX(seed, z) - cx - span.narrowsS - NARROWS_HALF);
      if (far > 0) outsideNarrows++;
    }
    // Measured: 1 of 200, where the span ran 370 m and the highway's x moved off with the coast's warp; the bridge there stands over the opening estuary's floor.
    expect(outsideNarrows).toBeLessThanOrEqual(4);
  });
});

describe("the corridor and the grade over a bridge", () => {
  it("have exact derivatives and no edge: the raised grade, and the highway's own ground through the span and its fill's window", () => {
    const e = 1e-3;
    let checked = 0;
    for (const { seed, span } of spans.filter((_, i) => i % 5 === 0)) {
      for (let z = span.zA - GRADE_BUMP_REACH - 20; z <= span.zB + GRADE_BUMP_REACH + 20; z += 9.37) {
        const g = world.olympic.roadGradeAt(seed, z);
        const fd = (world.olympic.roadGradeAt(seed, z + e).h - world.olympic.roadGradeAt(seed, z - e).h) / (2 * e);
        if (Math.abs(fd - g.dz) > 1e-6 + 1e-6 * Math.abs(g.dz)) throw new Error(`grade slope at ${z}: ${g.dz} against ${fd}`);
        checked++;
      }
      for (const u of [0, 4, 9, 16, 26]) {
        for (let z = span.zA - 8; z <= span.zB + 8; z += 3.1) {
          if (z > span.zA + FILL_EDGE + 5 && z < span.zB - FILL_EDGE - 5 && z % 1 > 0.5) continue;
          const x = world.olympic.roadCenterX(seed, z) + u;
          const s = world.sample(seed, x, z);
          const fdz = (world.sample(seed, x, z + e).h - world.sample(seed, x, z - e).h) / (2 * e);
          const fdx = (world.sample(seed, x + e, z).h - world.sample(seed, x - e, z).h) / (2 * e);
          if (Math.abs(fdz - s.dz) > 1e-5 * (1 + Math.abs(s.dz)) || Math.abs(fdx - s.dx) > 1e-5 * (1 + Math.abs(s.dx))) {
            throw new Error(`seed ${seed}, u ${u}, z ${z}: slope ${s.dx}, ${s.dz} against ${fdx}, ${fdz}`);
          }
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(8000);
  }, timeLimit(120_000));

  it("is continuous across the fill's window and the bump's ends: scanned finely along the highway and the corridor's shoulders", () => {
    const step = 0.02;
    let points = 0;
    for (const { seed, span } of spans.filter((_, i) => i % 25 === 0)) {
      for (const u of [0, 6, 13, 22]) {
        for (const [from, to] of [[span.zA - 3, span.zA + FILL_EDGE + 3], [span.zB - FILL_EDGE - 3, span.zB + 3], [span.zA - GRADE_BUMP_REACH - 2, span.zA - GRADE_BUMP_REACH + 2], [span.zB + GRADE_BUMP_REACH - 2, span.zB + GRADE_BUMP_REACH + 2]] as const) {
          let prev: { h: number; dz: number } | null = null;
          for (let z = from; z <= to; z += step) {
            const x = world.olympic.roadCenterX(seed, z) + u;
            const s = world.sample(seed, x, z);
            // The x of the road moves with z: the slope along the walk is the sample's dz plus dx times the road's own dx/dz (small, and continuous).
            const dxdz = (world.olympic.roadCenterX(seed, z + 1e-3) - world.olympic.roadCenterX(seed, z - 1e-3)) / 2e-3;
            const along = s.dz + s.dx * dxdz;
            if (prev !== null) {
              const err = Math.abs(s.h - prev.h - 0.5 * (along + prev.dz) * step);
              // A jump in value of 1.5e-4, or in slope of 0.03, shows. (The coast's own cliff risers, sharp as they are, trapezoid to 1e-5 at this step.)
              if (err > 1.5e-4) throw new Error(`jump ${err} at z ${z}, u ${u}, seed ${seed}`);
              points++;
            }
            prev = { h: s.h, dz: along };
          }
        }
      }
    }
    expect(points).toBeGreaterThan(100_000);
  }, timeLimit(120_000));
});

describe("valleyGroundOver, for a game's site", () => {
  it("is the valley's stage over the coast's ground as the sample has it, to the bit, and the ground itself where no valley reaches", () => {
    const rand = rng(13);
    let moved = 0;
    let same = 0;
    for (const seed of SEEDS) {
      for (let i = 0; i < 4000; i++) {
        const k = [0, 1, -1, 2][i % 4] as number;
        const z = (world.olympic.valleyZAt(seed, k) as number) + (rand() - 0.5) * 3000;
        const coast = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
        const x = coast + (rand() - 0.3) * (i % 2 === 0 ? 1500 : 12000);
        const c = world.olympic.coastGround(seed, x, z);
        const valleyOnly = world.olympic.valleyGroundOver(seed, x, z, c.u, c.uDz, c.ground);
        // The pad of the bend where the road inland leaves the highway is the next stage of the sample (`valleyPadOver`).
        const over = world.olympic.valleyPadOver(seed, x, z, valleyOnly);
        // Not where the road inland is cut into it (the sample has its corridor over the valley's ground, and `valleyGroundOver` is the valley's stage alone).
        const inland = world.olympic.inlandRoadFrameAt(seed, x, z);
        if (Math.abs(c.u) >= 36 && (inland === null || Math.abs(inland.u) >= 31)) {
          const s = world.sample(seed, x, z);
          expect(Object.is(over.h, s.h) && Object.is(over.dx, s.dx) && Object.is(over.dz, s.dz)).toBe(true);
        }
        if (valleyOnly === c.ground) same++;
        else moved++;
      }
    }
    expect(moved).toBeGreaterThan(2000);
    expect(same).toBeGreaterThan(2000);
    // With no valleys it is the ground, the very object.
    const g = { h: 4, dx: 0.1, dz: 0.2 };
    expect(off.olympic.valleyGroundOver(1, -300, 0, 0, 0, g)).toBe(g);
  });

  it("composes under the road's corridor as the sample does: the highway's cut and its deck over the valley", () => {
    const rand = rng(17);
    for (const seed of SEEDS) {
      for (let i = 0; i < 1500; i++) {
        const k = [0, 1, -1][i % 3] as number;
        const z = (world.olympic.valleyZAt(seed, k) as number) + (rand() - 0.5) * 900;
        const x = world.olympic.roadCenterX(seed, z) + (rand() - 0.5) * 70;
        const c = world.olympic.coastGround(seed, x, z);
        const over = world.olympic.valleyPadOver(seed, x, z, world.olympic.valleyGroundOver(seed, x, z, c.u, c.uDz, c.ground));
        const cut = world.olympic.roadCorridorOverD(seed, z, c.u, c.uDz, over);
        const s = world.sample(seed, x, z);
        // The road inland leaves the highway at the end of the span, and its corridor is over the highway's there.
        const inland = world.olympic.inlandRoadFrameAt(seed, x, z);
        if (inland !== null && Math.abs(inland.u) < 31) continue;
        expect(Object.is(cut.h, s.h) && Object.is(cut.dx, s.dx) && Object.is(cut.dz, s.dz)).toBe(true);
      }
    }
  });

  it("answers no bridge, and no spans, where the place has no valleys", () => {
    expect(off.olympic.bridgeSpanFor(1, 0)).toBeNull();
    expect(off.olympic.bridgeSpansIn(1, -5000, 5000)).toEqual([]);
  });
});

describe("the exported spans", () => {
  it("lists the spans that meet a stretch of coast, in order, and each is the one valley asked for gives", () => {
    const seed = 7;
    const list = world.olympic.bridgeSpansIn(seed, -12000, 30000);
    expect(list.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < list.length; i++) expect((list[i] as { zA: number }).zA).toBeGreaterThan((list[i - 1] as { zB: number }).zB);
    for (const s of list) expect(world.olympic.bridgeSpanFor(seed, s.k)).toEqual(s);
    // Narrow it to one mouth and it is that mouth's alone; between two mouths, none.
    const z1 = world.olympic.valleyZAt(seed, 1) as number;
    expect(world.olympic.bridgeSpansIn(seed, z1 - 5, z1 + 5).map((s) => s.k)).toEqual([1]);
    expect(world.olympic.bridgeSpansIn(seed, z1 + 1000, z1 + 2000)).toEqual([]);
    // The spans the stretch asks for are the ones the range holds, whatever the order of asking.
    expect(world.olympic.bridgeSpansIn(seed, -12000, 30000)).toEqual(list);
  });

  it("is the same whoever asks first, cold or warm: the span, the grade over it and the sample on it", async () => {
    const seed = 42;
    const ref = world.olympic.bridgeSpanFor(seed, 3) as NonNullable<ReturnType<typeof world.olympic.bridgeSpanFor>>;
    const zs = [ref.zA - 200, ref.zA - 10, ref.zA + 30, (ref.zA + ref.zB) / 2, ref.zB - 30, ref.zB + 20, ref.zB + 300];
    const refGrade = zs.map((z) => world.olympic.roadGradeAt(seed, z));
    const refSample = zs.map((z) => world.sample(seed, world.olympic.roadCenterX(seed, z) + 2, z));
    for (const first of ["span", "grade", "sample", "corridor", "far"] as const) {
      const fresh = await loadValleyWorld(plain({ valleys: {} }));
      if (first === "span") expect(fresh.olympic.bridgeSpanFor(seed, 3)).toEqual(ref);
      if (first === "grade") fresh.olympic.roadGradeAt(seed, zs[3] as number);
      if (first === "sample") fresh.sample(seed, fresh.olympic.roadCenterX(seed, zs[2] as number), zs[2] as number);
      if (first === "corridor") {
        const c = fresh.olympic.coastGround(seed, fresh.olympic.roadCenterX(seed, zs[1] as number), zs[1] as number);
        fresh.olympic.roadCorridorOverD(seed, zs[1] as number, c.u, c.uDz, c.ground);
      }
      if (first === "far") { fresh.sample(seed, -300, 1e6); fresh.olympic.bridgeSpansIn(seed, 0, 40000); }
      zs.forEach((z, i) => {
        const g = fresh.olympic.roadGradeAt(seed, z);
        expect(Object.is(g.h, (refGrade[i] as { h: number }).h) && Object.is(g.dz, (refGrade[i] as { dz: number }).dz)).toBe(true);
        const s = fresh.sample(seed, fresh.olympic.roadCenterX(seed, z) + 2, z);
        const r = refSample[i] as { h: number; dx: number; dz: number };
        expect(Object.is(s.h, r.h) && Object.is(s.dx, r.dx) && Object.is(s.dz, r.dz)).toBe(true);
      });
      expect(fresh.olympic.bridgeSpanFor(seed, 3)).toEqual(ref);
    }
  }, timeLimit(120_000));
});
