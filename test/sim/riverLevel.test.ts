import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  AXIS, FORM, HEAD_HALF, LEVEL, PRO, REACH, RIVER_BED, RIVER_CUT_FROM, RIVER_LATTICE, RIVER_LEVEL_SOFT, RIVER_POINT, RIVER_POOL_STAGE, RIVER_PROFILE, RIVER_STAGE, SHAPE,
  axisInto, profileInto, riverBedInto, riverLevelInto, riverPointInto, riverProfileInto, riverReachInto, riverReachesIn, riverReady, type Valley,
} from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * The river's level `L(s)` and what the world makes of it (`riverLevelInto`, `riverPointInto`, `riverProfileInto`, `riverAt`, `TerrainVariant.riverLevel`, `waterLevelAt`): the sea's (0) to the bit over the estuary's join and C1 on leaving it,
 * the bed's level at a divide, flat at a sink, exact slopes, a freeboard and depths the walker can float or wade in. Over 200 valleys: 20 seeds, valleys -4 to 5.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const off = await loadValleyWorld(plain());
const SEEDS = [20261121, 7, 42, 1, 99, 24301, 2234311469, 3, 8, 5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const KS = [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
const FAR = 45000;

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
function levelAt(v: Valley, s: number): { l: number; lD: number } {
  riverReady(v, s);
  riverLevelInto(v, s);
  return { l: LEVEL.l, lD: LEVEL.lD };
}
/** The snapped positions of a valley's divides and sinks (kind +1 and -1) up to `FAR`, the bed made as far. */
function turnsOf(v: Valley): { s: number; k: number }[] {
  const head = headOf(v);
  riverReady(v, head + FAR);
  const out: { s: number; k: number }[] = [];
  for (let i = 0; i < v.river.extS.length; i++) {
    const s = head + Math.round(((v.river.extS[i] as number) - head) / RIVER_LATTICE) * RIVER_LATTICE;
    if (s > head + FAR) break;
    riverReady(v, s);
    out.push({ s, k: v.river.extK[i] as number });
  }
  return out;
}

describe("the level of the estuary's join", () => {
  it("is the sea's, to the bit, from the lattice's start to 100 m beyond the head of tide, and leaves it 129 m beyond with a slope that is continuous", () => {
    let left = 0;
    const n = eachValley((v, seed) => {
      const head = headOf(v);
      for (let s = head - RIVER_CUT_FROM; s <= head + HEAD_HALF; s += 2.5) expect(Object.is(levelAt(v, s).l, 0), `valley ${v.k} of ${seed} at ${s - head}`).toBe(true);
      // Where it leaves 0 (the stage lifts the bed out of the soft margin under the sea) and the slope continuous there: a smooth maximum.
      let at = NaN;
      for (let s = head + HEAD_HALF; s < head + 800; s += 0.5) {
        if (levelAt(v, s).l > 0) {
          at = s - head;
          break;
        }
      }
      expect(at).toBeGreaterThan(HEAD_HALF);
      expect(at).toBeLessThan(HEAD_HALF + 80);
      left += at;
      const before = levelAt(v, head + at - 1e-3).lD;
      const after = levelAt(v, head + at + 1e-3).lD;
      expect(Math.abs(after - before)).toBeLessThan(1e-4);
      // The level there rises to the bed's stage over the next half kilometre.
      expect(levelAt(v, head + at + 450).l).toBeGreaterThan(1);
    });
    expect(n).toBe(200);
    expect(left / n).toBeGreaterThan(HEAD_HALF);
  }, timeLimit(120_000));
});

describe("the level", () => {
  it("has an exact slope along the valley, from the head of tide to 45 km", () => {
    const rand = rng(5);
    const e = 1e-3;
    let checked = 0;
    eachValley((v) => {
      const head = headOf(v);
      for (let i = 0; i < 300; i++) {
        const s = head + 50 + rand() * FAR;
        const here = levelAt(v, s);
        const fd = (levelAt(v, s + e).l - levelAt(v, s - e).l) / (2 * e);
        if (Math.abs(fd - here.lD) > 1e-7 + 1e-6 * Math.abs(here.lD)) throw new Error(`valley ${v.k} of ${v.salt} at ${s - head}: slope ${here.lD} against ${fd}`);
        checked++;
      }
    });
    expect(checked).toBe(200 * 300);
  }, timeLimit(120_000));

  it("is the bed's own at a divide (no water deeper than its swale's nothing), flat at a sink (the sink's bed and the slough's stage, to the bit) and monotone in every reach: it falls toward the sea and toward a sink", () => {
    let divides = 0;
    let sinks = 0;
    let flat = 0;
    eachValley((v, seed) => {
      const head = headOf(v);
      const turns = turnsOf(v);
      for (const t of turns) {
        riverReady(v, t.s);
        riverLevelInto(v, t.s);
        riverReachInto(v, t.s);
        riverBedInto(v, t.s);
        if (t.k > 0) {
          // The level is the bed's there, to rounding, whichever reach it is asked from (a divide of the reach to the sea or of the others: its two sides are one point).
          expect(Math.abs(LEVEL.l - RIVER_BED.b), `valley ${v.k} of ${seed}: the divide at ${t.s - head}`).toBeLessThan(1e-9);
          expect(LEVEL.h).toBeLessThan(1e-12);
          divides++;
        } else {
          // A sink: the level over its two sides is one, flat, for 80 m about it.
          riverReachInto(v, t.s - 1);
          const p = REACH.qB + RIVER_POOL_STAGE;
          for (const ds of [-80, -40, -1, 0, 1, 40, 80]) {
            const at = levelAt(v, t.s + ds).l;
            if (at !== p) throw new Error(`valley ${v.k} of ${seed}: the slough's level ${at} is not ${p} at ${ds} m from the sink`);
            flat++;
          }
          sinks++;
        }
      }
      // Monotone: rising inland in the reach to the sea and in every reach that drains seaward, falling in one that drains inland (the slough flat in between).
      let last = NaN;
      let lastKind = -1;
      for (let s = head + HEAD_HALF; s <= head + FAR; s += 5) {
        const l = levelAt(v, s).l;
        const kind = REACH.kind;
        if (kind === lastKind && !Number.isNaN(last)) {
          const rising = kind !== 1;
          if (rising ? l < last - 1e-9 : l > last + 1e-9) throw new Error(`valley ${v.k} of ${seed}: the level ${rising ? "falls" : "rises"} from ${last} to ${l} at ${s - head} in a reach of kind ${kind}`);
        }
        last = l;
        lastKind = kind;
      }
    });
    expect(divides).toBeGreaterThan(250);
    expect(sinks).toBeGreaterThan(150);
    expect(flat).toBe(sinks * 7);
  }, timeLimit(240_000));

  it("is over the bed everywhere above the join, the water at most 2.5 m deep over a pool's scoop and 0.3 m over a riffle's crest, with a freeboard at the bank's top", () => {
    let deepest = 0;
    let shallowest = Infinity;
    let riffleLo = Infinity;
    let riffleHi = 0;
    let riffles = 0;
    let freeLowest = Infinity;
    let freeFull = Infinity;
    let points = 0;
    eachValley((v, seed) => {
      const head = headOf(v);
      const rand = rng(v.salt ^ 0x1e1);
      for (let i = 0; i < 250; i++) {
        const s = head + HEAD_HALF + 30 + rand() * FAR;
        const x = v.cx + s;
        riverReady(v, s);
        axisInto(v, s);
        expect(riverProfileInto(v, s)).toBe(true);
        const zc = RIVER_PROFILE.zc;
        // Across the bed: the water over the bed (the bed's level and its forms, as the carve laid them) is never negative and never deeper than a slough's stage and the scour.
        for (const off of [-0.8, -0.4, 0, 0.4, 0.8]) {
          const z = zc + off * RIVER_PROFILE.bedHalf;
          expect(riverPointInto(v, x, z)).toBe(true);
          const depth = RIVER_POINT.level - RIVER_POINT.bed;
          deepest = Math.max(deepest, depth);
          shallowest = Math.min(shallowest, depth);
          points++;
        }
        // On the centre line of a riffle's crest, with the whole stage (not near a divide): between 0.3 and 0.65 m.
        if (RIVER_PROFILE.riffle > 0.95 && LEVEL.h > 0.99) {
          riffles++;
          riffleLo = Math.min(riffleLo, RIVER_PROFILE.depth);
          riffleHi = Math.max(riffleHi, RIVER_PROFILE.depth);
        }
        // The freeboard: the ground a metre outside the cut's top on each side, over the level. 0.3 m at least anywhere (a swale's heads is shallow); 1 m at least where the floor is more than its depth's fall under the divide's.
        profileInto(v, s);
        const full = RIVER_PROFILE.kind >= 0 && REACH.dF - PRO.fl >= 1.5;
        for (const side of [-1, 1] as const) {
          const top = RIVER_PROFILE.bedHalf + (side > 0 ? RIVER_PROFILE.runP : RIVER_PROFILE.runM) + 1;
          const fb = world.sample(seed, x, zc + side * top).h - RIVER_PROFILE.level;
          freeLowest = Math.min(freeLowest, fb);
          if (full) freeFull = Math.min(freeFull, fb);
        }
      }
    });
    expect(points).toBe(200 * 250 * 5);
    expect(shallowest).toBeGreaterThan(-1e-9);
    expect(deepest).toBeLessThanOrEqual(2.5);
    // A pool is the stage and the scour: more than 1.5 m deep somewhere.
    expect(deepest).toBeGreaterThan(1.5);
    expect(riffles).toBeGreaterThan(300);
    expect(riffleLo).toBeGreaterThan(RIVER_STAGE - 0.6 - 0.02);
    expect(riffleHi).toBeLessThan(0.65);
    expect(freeLowest).toBeGreaterThan(0.3);
    expect(freeFull).toBeGreaterThanOrEqual(1);
  }, timeLimit(240_000));

  it("is pinned, to the bit: a change to a number of the level or its order is a different river", () => {
    const d = { a: 0x811c9dc5 | 0, b: 0x01000193 | 0, count: 0 };
    const f = new Float64Array(1);
    const u = new Uint32Array(f.buffer);
    const add = (n: number): void => {
      f[0] = n;
      const lo = u[0] as number, hi = u[1] as number;
      d.a = Math.imul(d.a ^ lo, 0x01000193);
      d.a = Math.imul(d.a ^ hi, 0x01000193);
      d.b = Math.imul(d.b ^ hi, 0x85ebca6b) + lo | 0;
      d.b = (d.b << 13) | (d.b >>> 19);
      d.count++;
    };
    const rand = rng(0x1e7e1);
    for (const seed of [20261121, 1, 6, 24301]) {
      for (const k of [0, 1, -2, 5]) {
        const v = valleyOfWorld(world, seed, k);
        const head = headOf(v);
        for (let i = 0; i < 300; i++) {
          const s = head - RIVER_CUT_FROM + rand() * (i < 100 ? 2500 : 60000);
          const l = levelAt(v, s);
          add(l.l);
          add(l.lD);
          add(REACH.n);
        }
      }
    }
    expect({ count: d.count, digest: (d.a >>> 0).toString(16).padStart(8, "0") + (d.b >>> 0).toString(16).padStart(8, "0") }).toEqual(PIN_LEVEL);
  }, timeLimit(60_000));
});

describe("the river's exports", () => {
  it("answer from a reach's own numbers: the profile's level and bed are the level's and the bed's, its flow is toward the sea in the reach to it, and the reaches tile the river from the head of tide", () => {
    let profiles = 0;
    eachValley((v) => {
      const head = headOf(v);
      const rand = rng(v.salt ^ 0x9);
      for (let i = 0; i < 40; i++) {
        const s = head + 50 + rand() * 30000;
        expect(riverProfileInto(v, s)).toBe(true);
        const p = { ...RIVER_PROFILE };
        const l = levelAt(v, s);
        expect(p.level).toBe(l.l);
        expect(p.levelD).toBe(l.lD);
        riverBedInto(v, s);
        expect(p.bed).toBe(RIVER_BED.b);
        expect(p.flow).toBe(REACH.kind === 1 ? 1 : -1);
        expect(p.runP).toBeGreaterThan(0);
        expect(p.runM).toBeGreaterThan(0);
        expect(p.foamAge).toBeGreaterThan(0);
        expect(p.foamAge).toBeLessThanOrEqual(300);
        expect(p.depth).toBeGreaterThanOrEqual(0);
        profiles++;
      }
      // Reaches: the first from the head of tide, kinds 0, 1, 2, 1, 2 and so on, joined end to end.
      const reaches = riverReachesIn(v, head, head + 40000);
      expect(reaches.length).toBeGreaterThanOrEqual(1);
      expect(reaches[0]?.kind).toBe(0);
      expect(reaches[0]?.lo).toBe(head);
      reaches.forEach((r, i) => {
        if (i > 0) {
          expect(r.lo).toBe((reaches[i - 1] as { hi: number }).hi);
          expect(r.kind).toBe(i % 2 === 1 ? 1 : 2);
        }
        expect(r.hi).toBeGreaterThan(r.lo);
        expect(Number.isFinite(r.dB)).toBe(true);
      });
    });
    expect(profiles).toBe(200 * 40);
    void SHAPE;
    void AXIS;
    void FORM;
    void RIVER_STAGE;
    void RIVER_LEVEL_SOFT;
  }, timeLimit(120_000));

  it("is the world's: riverAt is null outside a corridor and over a ground the water stands on elsewhere, `riverLevel` is the level where it is, `waterLevelAt` reads it before the lakes', and a world with no valleys has none", async () => {
    // The modules of the world last loaded are the ones `waters.js` reads: this world, then the one with no valleys, are each loaded last in turn.
    const on = await loadValleyWorld(plain({ valleys: {} }));
    const waters = await import("../../src/sim/waters.js");
    const rand = rng(88);
    let inside = 0;
    let outside = 0;
    let wet = 0;
    const watered = (seed: number): Parameters<typeof waters.waterLevelAt>[0] => ({ forest: { seed } as never, ground: null, waterLevel: 0 });
    for (const seed of [20261121, 7, 42]) {
      for (const k of [0, 1, -1, 2]) {
        const z0 = on.olympic.valleyZAt(seed, k) as number;
        const cx = -(on.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
        for (let i = 0; i < 450; i++) {
          const s = 1200 + rand() * 30000;
          const x = cx + s;
          const z = z0 + (rand() - 0.5) * 700;
          const at = on.olympic.riverAt(seed, x, z);
          const hook = (on.variant.riverLevel as (s: number, x: number, z: number) => number | null)(seed, x, z);
          if (at === null) {
            expect(hook).toBeNull();
            // Outside every corridor the water is the sea's.
            expect(waters.waterLevelAt(watered(seed), x, z)).toBe(0);
            outside++;
            continue;
          }
          expect(hook).toBe(at.level);
          expect(waters.waterLevelAt(watered(seed), x, z)).toBe(at.level);
          expect(at.depth).toBeGreaterThanOrEqual(0);
          expect(at.depth).toBeLessThan(10);
          expect(on.olympic.riverOwnsSea(seed, x, z)).toBe(at.level > 0.05);
          if (at.depth > 0.05) wet++;
          inside++;
        }
      }
    }
    expect(inside).toBeGreaterThan(500);
    expect(outside).toBeGreaterThan(500);
    expect(wet).toBeGreaterThan(50);
    // No valleys: no hook, no river, and the water the walker wades in is the sea's.
    const none = await loadValleyWorld(plain());
    const waters2 = await import("../../src/sim/waters.js");
    expect(none.variant.riverLevel).toBeUndefined();
    expect(none.olympic.riverAt(7, 1000, 100)).toBeNull();
    expect(none.olympic.riverReaches(7, 0, 0, 40000)).toEqual([]);
    expect(none.olympic.riverProfileAt(7, 0, 5000)).toBeNull();
    expect(waters2.waterLevelAt(watered(7), 3000, 100)).toBe(0);
    void off;
  }, timeLimit(120_000));
});

/** Pinned when the level was made (`riverLevel.test.ts`). */
const PIN_LEVEL = { count: 14400, digest: "b85dced181f0770a" };
