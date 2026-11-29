import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import { findSpan, valleyInto, VALLEYED } from "../../src/sim/valleys.js";
import { bayPlace, loadValleyWorld, plain, rng, valleyOfWorld, type ValleyWorld } from "../helpers/valleyWorld.js";

/**
 * A valley's record is made from the coast's numbers at its mouth and the ground along the coast highway. The ground along the highway's centre line
 * is the coast's base (nothing else of the coast reaches it), so the span is searched on the base and no stage that calls a place's hook runs; and a hook that
 * does reach the coast from inside the frame the record is made from is told so, not left to overflow the stack.
 */

const SEEDS = [20261121, 7, 24301, 2234311469];
const places: readonly [string, () => CoastOverlay][] = [
  ["plain", () => plain({ valleys: {} })],
  ["bay", () => bayPlace({ valleys: {} })],
  ["bay with a shaped beach", () => bayPlace({ beach: {}, valleys: {} })],
];

describe("the ground before a valley, on the highway's centre line", () => {
  it.each(places)("is the coast's base to the bit, wherever the centre line runs (%s)", async (_name, place) => {
    const w = await loadValleyWorld(place());
    const rand = rng(404);
    let n = 0;
    for (const seed of SEEDS) {
      for (let i = 0; i < 3000; i++) {
        const k = i % 3 === 0 ? 0 : Math.floor(rand() * 40) - 20;
        const z = (i % 2 === 0 ? (w.olympic.valleyZAt(seed, k) as number) + (rand() - 0.5) * 1400 : (rand() - 0.5) * 60000);
        const x = w.olympic.roadCenterX(seed, z);
        const base = w.olympic.olympicBaseSample(seed, x, z);
        const before = w.olympic.groundBeforeValleyAt(seed, x, z);
        if (!(Object.is(base.h, before.h) && Object.is(base.dx, before.dx) && Object.is(base.dz, before.dz))) throw new Error(`seed ${seed}, z ${z}: base ${base.h} against ${before.h}`);
        n++;
      }
    }
    expect(n).toBe(SEEDS.length * 3000);
  }, timeLimit(120_000));

  it.each(places)("gives the spans the search over the full ground before the valley gave (%s)", async (_name, place) => {
    const w = await loadValleyWorld(place());
    let n = 0;
    for (const seed of SEEDS) {
      for (let k = -12; k < 12; k++) {
        const span = w.olympic.bridgeSpanFor(seed, k) as NonNullable<ReturnType<typeof w.olympic.bridgeSpanFor>>;
        const v = valleyOfWorld(w, seed, k);
        // The search as it was: on the ground before the valley as the sample has it (every stage, the beach's relief too), at the highway's x.
        const full = findSpan(v, (zz) => {
          const x = w.olympic.roadCenterX(seed, zz);
          const g = w.olympic.groundBeforeValleyAt(seed, x, zz);
          const d = (w.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, x, zz);
          return valleyInto(v, x, zz, d, 0, g.h, g.dx, g.dz) ? VALLEYED.h : Infinity;
        });
        expect(Object.is(span.zA, full.zA)).toBe(true);
        expect(Object.is(span.zB, full.zB)).toBe(true);
        n++;
      }
    }
    expect(n).toBe(SEEDS.length * 24);
  }, timeLimit(120_000));
});

describe("a hook of the place that reaches the coast", () => {
  const probe = [-420, -180, -60, 0, 40, 150, 700, 3000].map((z) => ({ z, dx: [-380, 40, 400][Math.abs(z) % 3] as number }));
  const sampled = (w: ValleyWorld, seed: number): number[] => {
    const out: number[] = [];
    for (const p of probe) for (const x of [p.dx - 300, p.dx, p.dx + 900]) {
      const s = w.sample(seed, x, p.z);
      out.push(s.h, s.dx, s.dz);
    }
    const span = w.olympic.bridgeSpanFor(seed, 0);
    out.push(span === null ? NaN : span.zA, span === null ? NaN : span.zB, w.olympic.roadGradeAt(seed, 10).h);
    return out;
  };

  it("may ask the grade from cliffKeepD, as Port Ashton's does through its site, and the answers are those of a hook that does not", async () => {
    const seed = 20261121;
    let calling: ValleyWorld | null = null;
    let calls = 0;
    const keep = (u: number, uDz: number, z: number, s: number): { v: number; dx: number; dz: number } => {
      void u;
      void uDz;
      if (calling !== null) { calling.olympic.roadGradeAt(s, z); calls++; }
      return { v: 1, dx: 0, dz: 0 };
    };
    const quiet = await loadValleyWorld(bayPlace({ valleys: {}, cliffKeepD: keep }));
    const loud = await loadValleyWorld(bayPlace({ valleys: {}, cliffKeepD: keep }));
    const expected = sampled(quiet, seed);
    calling = loud;
    const got = sampled(loud, seed);
    expect(calls).toBeGreaterThan(20);
    expected.forEach((v, i) => expect(Object.is(v, got[i])).toBe(true));
  }, timeLimit(60_000));

  it("is told, and not left to overflow the stack, when blend.windowD asks the grade at a mouth while the valley is made", async () => {
    const seed = 20261121;
    let armed = false;
    let world: ValleyWorld | null = null;
    const base = bayPlace({ valleys: {} });
    const place: CoastOverlay = {
      ...base,
      blend: {
        end: 1500,
        windowD: (z: number, s: number) => {
          if (armed && world !== null) world.olympic.roadGradeAt(s, z);
          return { v: 0, dz: 0 };
        },
      },
    };
    world = await loadValleyWorld(place);
    // The cove is made (it asks frames of its own) with the hook quiet; then the hook asks the grade where the valley's mouth is.
    world.sample(seed, -300, 1e6);
    armed = true;
    expect(() => world?.sample(seed, -300, 10)).toThrow(/while it was being made/);
    // The mistake leaves nothing half made: the same hook, quiet, and the valley is made and answers.
    armed = false;
    expect(Number.isFinite((world.olympic.bridgeSpanFor(seed, 0) as { zA: number }).zA)).toBe(true);
  }, timeLimit(60_000));
});
