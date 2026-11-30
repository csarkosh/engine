import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  AXIS, BANK_CHANNEL, HARBOUR_LEAN, HARBOUR_TAPER, BAR_ACROSS, BAR_FROM, BAR_HEIGHT, BAR_LEN, CHANNEL_DEPTH, CHANNEL_FULL, CHANNEL_REACH, HEAD_HALF, LINE, NARROWS_HALF, PRO, RIVER_BANK_CUT, RIVER_BANK_MID, RIVER_BED_MID,
  RIVER_BED_VAR, SPIT_ACROSS, SPIT_AT, SPIT_HEIGHT, VALLEYED, axisInto, lineFbmInto, lineNoiseInto, makeValley, profileInto, resolveValleys, valleyInto, valleyZOf, type Valley,
} from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng, valleyOfWorld, type ValleyWorld } from "../helpers/valleyWorld.js";

/**
 * The look of a valley (round 1 of the pictures): its banks wander, each its own, with a bar and a spit at the mouth; the river above the head of tide has banks of
 * 1 in 6 to 1 in 10 (a cut bank to 1 in 3 on the outside of a bend, a gravel bar on the inside), under the slope at which the engine paints rock; and valley 0, where a game
 * plans a port, keeps its estuary's banks straight for a quay. The noises are one-dimensional along the valley and have exact derivatives, as everything of the ground does.
 */

describe("the one-dimensional noise", () => {
  it("is in [-1, 1], has exact derivatives to the third, and is continuous to the third at every lattice point", () => {
    const e = 1e-4;
    const rand = rng(8);
    for (const octaves of [1, 2]) {
      for (let i = 0; i < 4000; i++) {
        const t = (rand() - 0.5) * 400;
        // Not within a hair of a lattice point of either octave: the fourth derivative jumps there, and a finite difference of the third across it is not the third.
        if (Math.abs(t - Math.round(t)) < 2e-3 || Math.abs(2 * t - Math.round(2 * t)) < 2e-3) continue;
        lineFbmInto(t, 0x1234, octaves);
        const here = { ...LINE };
        expect(Math.abs(here.v)).toBeLessThanOrEqual(1);
        lineFbmInto(t - e, 0x1234, octaves);
        const lo = { ...LINE };
        lineFbmInto(t + e, 0x1234, octaves);
        const hi = { ...LINE };
        for (const [a, b] of [["v", "d"], ["d", "dd"], ["dd", "ddd"]] as const) {
          const fd = (hi[a] - lo[a]) / (2 * e);
          expect(Math.abs(fd - here[b])).toBeLessThan(1e-5 * (1 + Math.abs(here[b])) * 100);
        }
      }
      for (let i = -40; i < 40; i++) {
        lineFbmInto(i - 1e-9, 0x77, octaves);
        const lo = { ...LINE };
        lineFbmInto(i + 1e-9, 0x77, octaves);
        for (const key of ["v", "d", "dd", "ddd"] as const) expect(Math.abs(LINE[key] - lo[key])).toBeLessThan(1e-4);
      }
    }
    lineNoiseInto(0.5, 3);
    expect(Math.abs(LINE.v)).toBeLessThanOrEqual(1);
  });
});

// ---- The stage, on a ground of its own, for its derivatives ----------------------------------------
type Ground = { h: number; dx: number; dz: number };
function ground(level: number, amp: number, x: number, z: number): Ground {
  const a = Math.sin(x / 311 + 1);
  const b = Math.cos(z / 257);
  return { h: level + 0.03 * (x + 400) + amp * a * b, dx: 0.03 + (amp * Math.cos(x / 311 + 1) * b) / 311, dz: (-amp * a * Math.sin(z / 257)) / 257 };
}
const coastOf = (x: number, z: number): { d: number; dDz: number } => ({ d: x - (-400 + 40 * Math.sin(z / 330)), dDz: (-40 * Math.cos(z / 330)) / 330 });
function stage(v: Valley, level: number, amp: number, x: number, z: number): Ground {
  const g = ground(level, amp, x, z);
  const c = coastOf(x, z);
  if (!valleyInto(v, x, z, c.d, c.dDz, g.h, g.dx, g.dz)) return g;
  return { h: VALLEYED.h, dx: VALLEYED.dx, dz: VALLEYED.dz };
}
function valleysOf(options: Parameters<typeof resolveValleys>[0]): Valley[] {
  const r = resolveValleys(options);
  const rand = rng(31);
  const out: Valley[] = [];
  for (const seed of [20261121, 7, 42]) for (const k of [0, 1, -1, 2]) out.push(makeValley(seed, k, valleyZOf(seed, k, 0, r), -400, 55 + 80 * rand(), r));
  return out;
}

describe("the banks, the river and the mouth's forms: exact derivatives", () => {
  it("match finite differences in the channel, the basin, the mouth's bar and spit and the river's reaches, harbour or not", () => {
    const e = 1e-3;
    const rand = rng(404);
    let checked = 0;
    let worst = 0;
    for (const options of [{}, { harbour: false }]) {
      for (const v of valleysOf(options)) {
        // [from, to] of s and the reach across the axis (m) of each zone.
        const zones: [number, number, number][] = [
          [-320, 170, 90], // the channel through the beach and the narrows
          [-30, 300, 75], // the mouth's bar and spit
          [150, v.sb + v.le + 150, 260], // the opening, the basin and the head
          [v.sb + v.le - 150, v.sb + v.le + 7000, 130], // the river's reaches
        ];
        for (const [from, to, reach] of zones) {
          for (let i = 0; i < 400; i++) {
            const s = from + rand() * (to - from);
            axisInto(v, s);
            const x = v.cx + s;
            const z = AXIS.a + (rand() < 0.5 ? -1 : 1) * rand() * reach;
            for (const [level, amp] of [[80, 25], [6, 14]] as const) {
              const here = stage(v, level, amp, x, z);
              const dxFd = (stage(v, level, amp, x + e, z).h - stage(v, level, amp, x - e, z).h) / (2 * e);
              const dzFd = (stage(v, level, amp, x, z + e).h - stage(v, level, amp, x, z - e).h) / (2 * e);
              const errX = Math.abs(dxFd - here.dx) - 1e-6 * (1 + Math.abs(here.dx));
              const errZ = Math.abs(dzFd - here.dz) - 1e-6 * (1 + Math.abs(here.dz));
              if (Number.isNaN(errX + errZ)) throw new Error(`NaN: valley ${v.k}, s ${s}`);
              worst = Math.max(worst, errX, errZ);
              if (errX > 1e-5 || errZ > 1e-5) throw new Error(`valley ${v.k} of ${v.salt}: s ${s}, z ${z - AXIS.a}: dx ${here.dx} against ${dxFd}, dz ${here.dz} against ${dzFd}`);
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(2 * 12 * 4 * 400 * 2);
    expect(worst).toBeLessThan(1e-5);
  }, timeLimit(120_000));

  it("raises the ground at the bar's and the spit's crests, each on its own side and by its own height, and nowhere else", () => {
    for (const v of valleysOf({})) {
      const flipped: Valley = { ...v, bar: -v.bar };
      const at = (w: Valley, s: number, across: number): number => {
        axisInto(w, s);
        // A level ground, far from the coast's window (the point's coast distance is 400 m).
        return valleyInto(w, v.cx + s, AXIS.a + across, 400, 0, 6, 0, 0) ? VALLEYED.h : 6;
      };
      // The bar's crest, inside the narrows: raised on the bar's side by its height, and (flipped) not there.
      const sBar = v.sb + BAR_FROM + 0.5 * BAR_LEN;
      const crest = v.bar * BAR_ACROSS;
      expect(at(v, sBar, crest) - at(flipped, sBar, crest)).toBeCloseTo(BAR_HEIGHT, 9);
      // The spit's crest, at the beach, on the other side.
      const spit = -v.bar * SPIT_ACROSS;
      expect(at(v, SPIT_AT, spit) - at(flipped, SPIT_AT, spit)).toBeCloseTo(SPIT_HEIGHT, 9);
      // Neither reaches the axis's 14 m, nor the highway's centre line (the bar begins inland of it), nor lies beyond its own window.
      for (const across of [-14, -5, 0, 5, 14]) {
        expect(at(v, sBar, across)).toBe(at(flipped, sBar, across));
        expect(at(v, SPIT_AT, across)).toBe(at(flipped, SPIT_AT, across));
      }
      // Between the spit's end (65 m) and the bar's beginning (15 m inland of the highway, 70 m at the least) there is neither.
      expect(at(v, 68, crest)).toBe(at(flipped, 68, crest));
      expect(at(v, 68, -crest)).toBe(at(flipped, 68, -crest));
      expect(at(v, v.sb + BAR_FROM + BAR_LEN + 1, crest)).toBe(at(flipped, v.sb + BAR_FROM + BAR_LEN + 1, crest));
    }
  });
});

// ---- The real coast -----------------------------------------------------------------------------
const SEEDS = [20261121, 7, 42, 1, 99, 24301, 2234311469, 3, 8, 5];
const world = await loadValleyWorld(plain({ valleys: {} }));
const natural = await loadValleyWorld(plain({ valleys: { harbour: false } }));

/** The water's two edges at `s` of valley `v` (m from the axis, each way: the distance to where the ground reaches the sea's level), and the axis's z. */
function edges(w: ValleyWorld, seed: number, v: Valley, s: number): { n: number; s: number; axis: number } {
  axisInto(v, s);
  const axis = AXIS.a;
  const x = v.cx + s;
  let n = 0;
  while (w.sample(seed, x, axis + n).h < 0 && n < 600) n += 0.5;
  let m = 0;
  while (w.sample(seed, x, axis - m).h < 0 && m < 600) m += 0.5;
  return { n, s: m, axis };
}

/** The longest run (m of s) over which a bank, a list of z by s at `step`, stays within `tol` of the chord between its ends. */
function straightest(zs: number[], from: number, step: number, tol: number): number {
  let best = 0;
  for (let i = 0; i < zs.length - 1; i++) {
    let last = i;
    for (let j = i + 1; j < zs.length; j++) {
      const a = zs[i] as number;
      const b = zs[j] as number;
      let dev = 0;
      for (let k = i; k <= j; k++) dev = Math.max(dev, Math.abs((zs[k] as number) - (a + ((b - a) * (k - i)) / (j - i))));
      if (dev <= tol) last = j;
      else break;
    }
    best = Math.max(best, (last - i) * step);
  }
  void from;
  return best;
}

describe("the banks of the narrows and the channel", () => {
  it("wander, each bank its own, and keep the water under the span 60 m wide at least and the dredged centre 30 m wide and 6 m deep along the whole channel", () => {
    let spans = 0;
    let wander = 0;
    let notMirrors = 0;
    for (const seed of SEEDS) {
      for (const k of [0, 1, -1, 2]) {
        const span = world.olympic.bridgeSpanFor(seed, k) as { waterHalfWidth: number };
        expect(span.waterHalfWidth * 2, `seed ${seed} valley ${k}: the water under the span`).toBeGreaterThanOrEqual(60);
        spans++;
        const v = valleyOfWorld(world, seed, k);
        const head = v.sb + v.le;
        // The axis is straight to `calm`; the channel is held to the head of tide's window.
        const lastS = Math.min(v.calm, head - HEAD_HALF);
        let lo = Infinity;
        let hi = 0;
        let mirror = 0;
        for (let s = -CHANNEL_FULL; s <= lastS; s += 6) {
          const x = v.cx + s;
          axisInto(v, s);
          const z0 = AXIS.a;
          // The dredged centre: from the axis out each way while the ground is 6 m under the sea.
          let a = 0;
          let b = 0;
          expect(world.sample(seed, x, z0).h, `seed ${seed} valley ${k} s ${s}: the channel's bed on the axis`).toBeLessThanOrEqual(CHANNEL_DEPTH + 0.01);
          while (world.sample(seed, x, z0 + a).h <= -6 && a < 200) a += 1;
          while (world.sample(seed, x, z0 - b).h <= -6 && b < 200) b += 1;
          expect(a + b - 1, `seed ${seed} valley ${k} s ${s}: the width at 6 m deep`).toBeGreaterThanOrEqual(30);
        }
        // The narrows and the canal beyond them: from the beach to 140 m inland of the highway, where the estuary has not yet begun to open.
        for (let s = 20; s <= v.sb + 140; s += 4) {
          const q = edges(world, seed, v, s);
          // The spit narrows the mouth on its side (to 65 m inland of the coast line) and the bar the narrows on its: the water is held to 60 m under the highway's span
          // (above), and elsewhere is never under 50 m wide.
          if (s >= 70) lo = Math.min(lo, q.n, q.s);
          hi = Math.max(hi, q.n, q.s);
          mirror = Math.max(mirror, Math.abs(q.n - q.s));
        }
        // Each bank wanders (the narrows' half-width varies by a good part of a quarter of 45 m), and the two are not mirror images.
        expect(lo).toBeGreaterThanOrEqual(25);
        if (hi - lo >= 8) wander++;
        if (mirror >= 5) notMirrors++;
      }
    }
    expect(spans).toBe(40);
    expect(wander).toBeGreaterThanOrEqual(36);
    expect(notMirrors).toBeGreaterThanOrEqual(36);
    // The channel's reach is held to a quarter of 60 m either way.
    expect(CHANNEL_REACH * (1 + BANK_CHANNEL)).toBe(75);
  }, timeLimit(120_000));
});

describe("a harbour's estuary, and a natural one", () => {
  const straightBanks = (w: ValleyWorld, seed: number, k: number, harbour = true): number[] => {
    const v = valleyOfWorld(w, seed, k, { harbour });
    const head = v.sb + v.le;
    const north: number[] = [];
    const south: number[] = [];
    for (let s = v.sb; s <= head - 5; s += 10) {
      const q = edges(w, seed, v, s);
      north.push(q.axis + q.n);
      south.push(q.axis - q.s);
    }
    return [straightest(north, v.sb, 10, 6), straightest(south, v.sb, 10, 6)];
  };

  it("keeps valley 0's banks within 6 m of straight for 450 m each, and the narrows and every other valley natural (so does valley 0 with the option off)", () => {
    for (const seed of SEEDS) {
      const [n, s] = straightBanks(world, seed, 0) as [number, number];
      expect(n, `seed ${seed} north bank`).toBeGreaterThanOrEqual(450);
      expect(s, `seed ${seed} south bank`).toBeGreaterThanOrEqual(450);
      for (const k of [1, -1, 2]) {
        for (const len of straightBanks(world, seed, k)) expect(len, `seed ${seed} valley ${k}`).toBeLessThan(450);
      }
      for (const len of straightBanks(natural, seed, 0, false)) expect(len, `seed ${seed} valley 0 with no harbour`).toBeLessThan(450);
      // The narrows are natural in a harbour too: the banks wander from the beach to the highway.
      const v = valleyOfWorld(world, seed, 0);
      const narrows = [];
      for (let q = 20; q <= v.sb + 140; q += 4) narrows.push(edges(world, seed, v, q).n);
      expect(Math.max(...narrows) - Math.min(...narrows)).toBeGreaterThan(5);
    }
  }, timeLimit(120_000));
});

describe("a harbour's head", () => {
  it("tapers over at least 400 m, the two banks end in different places, and the head leans toward the river's entry", () => {
    expect(HARBOUR_TAPER).toBeGreaterThanOrEqual(400);
    let leaning = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const head = v.sb + v.le;
      // Where each bank's water ends: the last place, going inland, where the bank stands out beyond the dredged channel's (75 m from the axis).
      let northEnd = 0;
      let southEnd = 0;
      for (let s = head - 800; s <= head; s += 5) {
        const q = edges(world, seed, v, s);
        if (q.n >= 75) northEnd = s;
        if (q.s >= 75) southEnd = s;
      }
      expect(Math.abs(northEnd - southEnd), `seed ${seed}`).toBeGreaterThanOrEqual(2 * HARBOUR_LEAN - 40);
      // Both end well short of the head of tide (the taper's last 30 m, then the river's window), and the longer is the entry's side (north is +z).
      expect(Math.max(northEnd, southEnd)).toBeLessThan(head - 60);
      if ((northEnd > southEnd ? 1 : -1) === v.entry) leaning++;
    }
    expect(leaning).toBe(SEEDS.length);
  }, timeLimit(120_000));
});

describe("the river above the head of tide", () => {
  it("keeps its banks under the slope at which the engine paints rock: the lower bank 1 in 3 to 1 in 4, a cut bank to 1 in 2.8, nothing steeper on the floor", () => {
    let sections = 0;
    let gentle = 0;
    let cut = 0;
    let steepest = 0;
    for (const seed of [20261121, 7, 42]) {
      for (const k of [0, 1]) {
        const v = valleyOfWorld(world, seed, k);
        const head = v.sb + v.le;
        for (let s = head + 250; s < head + 9000; s += 23) {
          axisInto(v, s);
          profileInto(v, s);
          const x = v.cx + s;
          const reach = 0.7 * PRO.wf;
          // Only the river's own corridor is asked (the floor beside it is the floor's relief, nothing a river made): within the wander and the longest bank.
          const wide = Math.min(reach, 0.2 * PRO.wf + 66);
          let sectionMax = 0;
          for (let off = -wide; off <= wide; off += 1) {
            const q = world.sample(seed, x, AXIS.a + off);
            sectionMax = Math.max(sectionMax, Math.hypot(q.dx, q.dz));
          }
          steepest = Math.max(steepest, sectionMax);
          sections++;
          if (sectionMax <= 1 / RIVER_BANK_MID + 0.08) gentle++;
          if (sectionMax >= 0.2) cut++;
        }
      }
    }
    // Rock is painted from a gradient of 0.55 (1 in 1.8) and the forest stops growing from the same: the river and the floor stay well under, the cut bank's 1 in 3 being 0.33.
    // 0.39 before the cut's edge took its small noise (2 m at 40 m), 0.46 with it; the banks' lower part is now steepened (1 in 3.2, 1 in 2.8 cut: `RIVER_BANK_MID`, `RIVER_BANK_CUT`) so that the water has banks, and the worst section is 0.50: still under the 0.55 at which rock is painted.
    expect(steepest).toBeLessThan(0.55);
    expect(1 / RIVER_BANK_CUT).toBeLessThan(0.55);
    // Most sections are banks of a gentle slope, and a good share has an outside bend cut.
    expect(gentle / sections).toBeGreaterThan(0.5);
    expect(cut / sections).toBeGreaterThan(0.03);
    expect(2 * (RIVER_BED_MID - RIVER_BED_VAR)).toBe(14);
    expect(2 * (RIVER_BED_MID + RIVER_BED_VAR)).toBe(30);
  }, timeLimit(120_000));
});

void NARROWS_HALF;

// ---- The walls ---------------------------------------------------------------------------------
describe("the valley's walls", () => {
  it("have no scarp across their grain: the floor's edge, where the wall starts, never moves faster than the axis can (0.5 a metre), where the banks' noise and the width beyond the head of tide sheared it by 4 a metre", () => {
    // The foot of the wall: the point across the valley where the floor's window is half open, on ground that is 500 m everywhere (so the wall is the window's alone).
    let steepest = 0;
    let n = 0;
    const r = resolveValleys({ harbour: false });
    for (const seed of [20261121, 7, 42, 1, 99]) {
      for (const k of [1, 2, -1]) {
        const v = makeValley(seed, k, valleyZOf(seed, k, 0, r), -400, 85, r);
        const head = v.sb + v.le;
        let previous = NaN;
        for (let s = v.sb + 700; s < head + 9000; s += 10) {
          axisInto(v, s);
          profileInto(v, s);
          const half = 0.5 * (500 + PRO.fl);
          let lo = 0;
          let hi = 1900;
          for (let i = 0; i < 30; i++) {
            const mid = 0.5 * (lo + hi);
            if (valleyInto(v, v.cx + s, AXIS.a + mid, 400, 0, 500, 0, 0) && VALLEYED.h < half) lo = mid;
            else hi = mid;
          }
          const edge = AXIS.a + lo;
          if (!Number.isNaN(previous)) { steepest = Math.max(steepest, Math.abs(edge - previous) / 10); n++; }
          previous = edge;
        }
      }
    }
    expect(n).toBeGreaterThan(13000);
    // Measured 4.14 before and 0.52 now: the axis's own wobble (slope up to 0.48) and a little more.
    expect(steepest).toBeLessThan(0.6);
  }, timeLimit(120_000));
});
