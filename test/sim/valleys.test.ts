import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import * as valleysModule from "../../src/sim/valleys.js";
import {
  AXIS, BODY_FROM, BODY_TO, CHANNEL_FULL, CHANNEL_SEA, FLOOR_KNEE, HARBOUR_EXTRA, HEAD_HALF, LE_MAX, LE_MIN, NARROWS_HALF, OPEN_LEN, PLATEAU_BLEND, PRO, SIDE_RISE,
  VALLEY_JITTER, VALLEY_SPACING, WE_MAX, WE_MIN, WF_EST_MAX, WF_EST_MIN, WF_N, WF_UP_BLEND, WOBBLE_CALM, WOBBLE_RISE,
  WS_MAX, axisInto, makeValley, profileInto, resolveValleys, valleyIndexOf, valleyTunables, valleyZOf, type Valley,
} from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * Valleys (`sim/valleys.ts`): where they are, what a place may ask for and how it reaches the level id. The ground each makes
 * is held by the tests that follow in this file.
 */

const SEEDS = [20261121, 1, 7, 42, 2234311469, 24301];

describe("placement", () => {
  const r = resolveValleys({});

  it("puts valley 0 at the cove's z and the others a spacing apart, a jitter either way", async () => {
    const { olympic } = await loadValleyWorld(plain({ valleys: {} }));
    const { coveFor, valleyZAt } = olympic;
    for (const seed of SEEDS) {
      expect(valleyZAt(seed, 0)).toBe(coveFor(seed).z0);
      expect(valleyZAt(seed, -0)).toBe(coveFor(seed).z0);
      let last = -Infinity;
      for (let k = -40; k <= 40; k++) {
        const z = valleyZAt(seed, k) as number;
        expect(Math.abs(z - k * VALLEY_SPACING)).toBeLessThanOrEqual(VALLEY_JITTER);
        expect(z).toBeGreaterThan(last);
        // At least a spacing less two jitters from its neighbour.
        if (k > -40) expect(z - last).toBeGreaterThanOrEqual(VALLEY_SPACING - 2 * VALLEY_JITTER);
        last = z;
      }
    }
    // Different seeds put the mouths in different places; the same seed always in the same.
    expect(valleyZAt(1, 3)).not.toBe(valleyZAt(7, 3));
    expect(valleyZAt(1, 3)).toBe(valleyZAt(1, 3));
    const off = await loadValleyWorld(plain());
    expect(off.olympic.valleyZAt(1, 3)).toBeNull();
  });

  it("finds a point's valley by one division: no point lies in the reach of two, or of any but the nearest index", () => {
    const rand = rng(77);
    for (const seed of SEEDS) {
      for (let i = 0; i < 20000; i++) {
        const z = (rand() - 0.5) * 400000;
        const k0 = valleyIndexOf(z, r.spacing);
        const reaching: number[] = [];
        for (let k = k0 - 3; k <= k0 + 3; k++) {
          if (Math.abs(z - valleyZOf(seed, k, 0, r)) < r.reach) reaching.push(k);
        }
        expect(reaching.length).toBeLessThanOrEqual(1);
        if (reaching.length === 1) expect(reaching[0] === k0).toBe(true);
      }
    }
  }, timeLimit(60_000));

  it("never calls valley 0 -0, whatever was asked first", async () => {
    for (const z of [-4499, -300, -100, -1e-9, -0, 0, 1e-9, 100]) expect(Object.is(valleyIndexOf(z, VALLEY_SPACING), 0)).toBe(true);
    expect(Object.is(valleyIndexOf(-5000, VALLEY_SPACING), -1)).toBe(true);
    const w = await loadValleyWorld(plain({ valleys: {} }));
    // A point south of the cove first (z in [-4500, 0) rounds to -0), then the span.
    w.sample(20261121, -300, -100);
    const span = w.olympic.bridgeSpanFor(20261121, 0) as { k: number };
    expect(Object.is(span.k, 0)).toBe(true);
    expect(Object.is((w.olympic.bridgeSpansIn(20261121, -200, 200)[0] as { k: number }).k, 0)).toBe(true);
  });

  it("refuses a spacing too tight for its jitter and reach, and clamps what is out of range", () => {
    expect(() => resolveValleys({ spacing: 8000 })).toThrow(/two valleys/);
    expect(() => resolveValleys({ jitter: 4000 })).toThrow();
    expect(() => resolveValleys({ spacing: 20000, jitter: 3000 })).not.toThrow();
    const wild = resolveValleys({ spacing: 1e9, jitter: -5, wobble: NaN, flats: 100, deck: 100 });
    expect(wild.spacing).toBe(60000);
    expect(wild.jitter).toBe(0);
    expect(wild.wobble).toBe(350);
    expect(wild.flats).toBe(6);
    expect(wild.deck).toBe(20);
    // A deck under the flats' height (the lowest clamps: 5 m over a flats' 6) leaves no room to cross: refused, as one less than 3 m over them.
    expect(() => resolveValleys({ deck: -3 })).toThrow(/no bridge/);
    expect(() => resolveValleys({ flats: 6, deck: 5 })).toThrow(/no bridge/);
    expect(() => resolveValleys({ flats: 4, deck: 6.99 })).toThrow(/no bridge/);
    expect(() => resolveValleys({ flats: 4, deck: 7 })).not.toThrow();
    expect(() => resolveValleys({ flats: 1.5, deck: 5 })).not.toThrow();
    expect(resolveValleys({ deck: 6 }).deck).toBe(6);
    // The reach the placement relies on is what the inequality is made of.
    expect(r.reach).toBe(350 + 600 + 840);
    expect((2 * r.jitter + 2 * r.reach) / r.spacing).toBeLessThan(1);
  });

  it("puts every option, constant and salt in the tunables, so that a retune moves the level id: every numeric export of the module is checked", () => {
    const base = valleyTunables(r);
    const keys = Object.keys(base);
    expect(keys.every((k) => k.startsWith("VALLEYS_"))).toBe(true);
    expect(valleyTunables(resolveValleys({ spacing: 12000 })).VALLEYS_SPACING).toBe(12000);
    for (const [name, options] of [["VALLEYS_JITTER", { jitter: 1000 }], ["VALLEYS_WOBBLE", { wobble: 200 }], ["VALLEYS_FLATS", { flats: 4 }], ["VALLEYS_DECK", { deck: 12 }], ["VALLEYS_HARBOUR", { harbour: false }]] as const) {
      expect(valleyTunables(resolveValleys(options))[name]).not.toBe(base[name]);
    }
    // Every number the module exports is a key, named for it, holding its value; the few that are an option's default, or are made of others, say so here.
    const alias: Record<string, string | null> = {
      VALLEY_SPACING: "VALLEYS_SPACING_DEFAULT", VALLEY_JITTER: "VALLEYS_JITTER_DEFAULT", VALLEY_FLATS: "VALLEYS_FLATS", VALLEY_DECK: "VALLEYS_DECK", WOBBLE_AMP: "VALLEYS_WOBBLE",
      // Made of WF_MAX, WS_BASE and WS_PER_WF, each a key.
      WS_MAX: null,
    };
    const numbers = Object.entries(valleysModule).filter(([, v]) => typeof v === "number") as [string, number][];
    expect(numbers.length).toBeGreaterThan(70);
    const covered = new Set<string>();
    for (const [name, value] of numbers) {
      const key = name in alias ? (alias[name] as string | null) : `VALLEYS_${name}`;
      if (key === null) continue;
      if (!(key in base)) throw new Error(`${name} (${value}) is not in the tunables as ${key}`);
      expect(base[key]).toBe(value);
      covered.add(key);
    }
    // And no key without an export behind it, but the options as resolved.
    for (const key of keys) {
      if (!covered.has(key) && !["VALLEYS_SPACING", "VALLEYS_JITTER", "VALLEYS_WOBBLE", "VALLEYS_FLATS", "VALLEYS_DECK", "VALLEYS_HARBOUR"].includes(key)) throw new Error(`${key} has no export behind it`);
    }
    expect(WS_MAX).toBe((base.VALLEYS_WS_BASE as number) + (base.VALLEYS_WS_PER_WF as number) * (base.VALLEYS_WF_MAX as number));
    // The ones named for this fix.
    for (const key of ["VALLEYS_LINE_X", "VALLEYS_WF_UP_OCTAVES", "VALLEYS_PLATEAU_OCTAVES", "VALLEYS_RIVER_OCTAVES", "VALLEYS_RELIEF_OCTAVES", "VALLEYS_SPAN_BISECT", "VALLEYS_WOBBLE_OCTAVES"]) expect(key in base).toBe(true);
  }, timeLimit(10_000));
});

/** Valleys of several seeds and indices, with a coast line and a highway at the offsets a coast gives them. */
function someValleys(): Valley[] {
  const r = resolveValleys({});
  const out: Valley[] = [];
  const rand = rng(5);
  for (const seed of SEEDS) {
    for (const k of [-3, -1, 0, 1, 2, 7]) out.push(makeValley(seed, k, valleyZOf(seed, k, 0, r), -400 + 200 * (rand() - 0.5), 55 + 80 * rand(), r));
  }
  return out;
}

type Reading = Record<string, number>;
const readAt = (v: Valley, s: number): Reading => {
  axisInto(v, s);
  profileInto(v, s);
  return { a: AXIS.a, ...PRO };
};
/** Each quantity of the axis and the profile, with the name of its derivative. */
const PAIRS: readonly (readonly [string, string])[] = [
  ["a", "aD"], ["wf", "wfD"], ["ws", "wsD"], ["fl", "flD"], ["wS", "wSD"], ["wEst", "wEstD"], ["wRiver", "wRiverD"], ["wBasin", "wBasinD"], ["wb", "wbD"], ["wChan", "wChanD"],
];

describe("a valley's axis and profile", () => {
  const valleys = someValleys();

  it("is made of draws in the ranges the design gives, and the same for the same seed", () => {
    const r = resolveValleys({});
    for (const v of valleys) {
      // A harbour (valley 0) has its estuary `HARBOUR_EXTRA` m longer, for its quay.
      const extra = v.harbour ? HARBOUR_EXTRA : 0;
      expect(v.harbour).toBe(v.k === 0);
      expect(v.le).toBeGreaterThanOrEqual(LE_MIN + extra);
      expect(v.le).toBeLessThan(LE_MAX + extra);
      expect(v.wfe).toBeGreaterThanOrEqual(WF_EST_MIN);
      expect(v.wfe).toBeLessThan(WF_EST_MAX);
      expect(v.web).toBeGreaterThanOrEqual(WE_MIN);
      expect(v.web).toBeLessThan(WE_MAX);
      expect(Math.abs(v.side)).toBe(1);
      expect(makeValley(1, v.k, v.Z, v.cx, v.sb, r).le).toBe(makeValley(1, v.k, v.Z, v.cx, v.sb, r).le);
    }
    // The draws are the seed's, and each valley's own.
    expect(new Set(valleys.map((v) => v.le)).size).toBe(valleys.length);
  });

  it("has analytic derivatives that match finite differences, along the whole valley", () => {
    const h = 0.02;
    let checked = 0;
    for (const v of valleys) {
      for (let i = 0; i < 700; i++) {
        // From the sea, through the narrows, the opening, the head of tide, the basins and canyons, to the plateau.
        const s = -700 + i * 36.37 + (i % 7) * 0.31;
        const here = readAt(v, s);
        const lo = readAt(v, s - h);
        const hi = readAt(v, s + h);
        for (const [name, dName] of PAIRS) {
          const fd = ((hi[name] as number) - (lo[name] as number)) / (2 * h);
          const an = here[dName] as number;
          if (Math.abs(fd - an) > 1e-7 + 1e-5 * Math.abs(an)) throw new Error(`${name} at s ${s} of valley ${v.k}: analytic ${an}, finite ${fd}`);
          checked++;
        }
      }
    }
    expect(checked).toBe(valleys.length * 700 * PAIRS.length);
  }, timeLimit(60_000));

  it("is continuous in value and in slope at every window's edge", () => {
    const e = 1e-6;
    let edges = 0;
    for (const v of valleys) {
      const head = v.sb + v.le;
      const at = [
        -CHANNEL_SEA, -CHANNEL_FULL, 0, SIDE_RISE, WOBBLE_CALM, WOBBLE_CALM + WOBBLE_RISE,
        v.sb - BODY_FROM, v.sb - BODY_TO, v.sb + NARROWS_HALF, v.sb + NARROWS_HALF + OPEN_LEN,
        head - HEAD_HALF, head, head + HEAD_HALF, head - FLOOR_KNEE, head + FLOOR_KNEE, head + WF_UP_BLEND, head + PLATEAU_BLEND,
      ];
      for (const s of at) {
        const lo = readAt(v, s - e);
        const hi = readAt(v, s + e);
        for (const [name, dName] of PAIRS) {
          const dv = Math.abs((hi[name] as number) - (lo[name] as number));
          const slope = Math.max(Math.abs(hi[dName] as number), Math.abs(lo[dName] as number));
          // The value moves by no more than its slope across the gap, and the slope by nothing the eye could see.
          if (dv > 2 * e * (slope + 1e-3) + 1e-12) throw new Error(`${name} jumps by ${dv} at s ${s} (edge of valley ${v.k})`);
          const dd = Math.abs((hi[dName] as number) - (lo[dName] as number));
          if (dd > 1e-6) throw new Error(`${dName} jumps by ${dd} at s ${s} (edge of valley ${v.k})`);
        }
        edges++;
      }
    }
    expect(edges).toBe(valleys.length * 17);
  });

  it("keeps the axis straight at the mouth, within its wobble and under a slope of 0.5", () => {
    let steepest = 0;
    for (const v of valleys) {
      for (let s = -500; s < 30000; s += 3.7) {
        axisInto(v, s);
        if (s <= WOBBLE_CALM) {
          expect(AXIS.a).toBe(v.Z);
          expect(AXIS.aD).toBe(0);
        }
        expect(Math.abs(AXIS.a - v.Z)).toBeLessThanOrEqual(v.wobble);
        steepest = Math.max(steepest, Math.abs(AXIS.aD));
      }
    }
    // Measured 0.484 over these valleys: the plan's 0.4 was a guess, and 0.5 is what two octaves of 350 m over 2200 m reach.
    expect(steepest).toBeLessThan(0.5);
    expect(steepest).toBeGreaterThan(0.05);
  }, timeLimit(30_000));

  it("holds the narrows at 60 m under the bridge, opens to the estuary, and keeps the floor at the flats to the head of tide", () => {
    for (const v of valleys) {
      for (let s = -400; s <= v.sb + NARROWS_HALF; s += 5) {
        profileInto(v, s);
        expect(PRO.wf).toBe(WF_N);
        expect(PRO.wfD).toBe(0);
        expect(PRO.fl).toBe(3);
      }
      profileInto(v, v.sb + NARROWS_HALF + OPEN_LEN + 1);
      expect(PRO.wf).toBe(v.wfe);
      expect(PRO.wb).toBe(v.web);
      expect(PRO.wEst).toBe(1);
      // Inside the estuary the flats stand at 3 m, then the floor climbs and the sides are never less than the sea's tenth.
      for (let s = v.sb + NARROWS_HALF; s <= v.sb + v.le - HEAD_HALF - FLOOR_KNEE; s += 7) {
        profileInto(v, s);
        expect(PRO.fl).toBe(3);
        expect(PRO.wf).toBeGreaterThanOrEqual(WF_N);
        expect(PRO.wf).toBeLessThanOrEqual(v.wfe);
      }
      let top = 0;
      let low = Infinity;
      for (let s = v.sb + v.le; s < 40000; s += 11) {
        profileInto(v, s);
        expect(PRO.wf).toBeGreaterThanOrEqual(WF_N);
        expect(PRO.wf).toBeLessThanOrEqual(600);
        expect(PRO.ws).toBeGreaterThan(0);
        if (s > v.sb + v.le + PLATEAU_BLEND) { top = Math.max(top, PRO.fl); low = Math.min(low, PRO.fl); }
      }
      // The plateau of a slow noise: 30 to 80 m, and never flat.
      expect(top).toBeLessThanOrEqual(80.0001);
      expect(low).toBeGreaterThanOrEqual(29.9999);
      expect(top - low).toBeGreaterThan(5);
    }
  }, timeLimit(30_000));

  it("takes a tenth of the sides at the coast line and all of them 400 m inland", () => {
    for (const v of valleys) {
      profileInto(v, 0);
      expect(PRO.ws).toBeCloseTo(0.1 * (300 + 0.9 * 60), 9);
      profileInto(v, SIDE_RISE);
      expect(PRO.ws).toBeCloseTo(300 + 0.9 * PRO.wf, 9);
    }
  });
});
