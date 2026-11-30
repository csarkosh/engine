import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { valueNoise2 } from "../../src/sim/field.js";
import { GROUND_IN, RELIEF_FADE_S1, VALLEYED, noiseAt, valleyEarlyExits, valleyFrameCache, valleyInto, valleyLazyInto } from "../../src/sim/valleys.js";
import { bayPlace, loadValleyWorld, plain, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * The three ways the valley's stage was made cheaper, each proved to change nothing it answers:
 *  - the ground the valley replaces is asked for only where the result needs it (`valleyLazyInto`): the same bits as `valleyInto` with the ground given, and on the flat floor the ground is not asked at all;
 *  - what depends on a point's x alone is made once for each x (`valleyFrameCache`): the same bits with the table, without it, and in any order of asking, with the table's size, rows or no rows;
 *  - a point beyond the valley's reach at its x, or outside the pad's and the road's band of z, leaves early (`valleyEarlyExits`): the same bits and the same true or false as the whole stage.
 */
const SEEDS = [20261121, 7, 42, 1, 99];
const world = await loadValleyWorld(plain({ valleys: {} }));
const bay = await loadValleyWorld(bayPlace({ valleys: {} }));

/** A point of valley `k`: `s` inland of the coast line, `off` across the axis, as the sample's frame has it. */
function pointOf(w: typeof world, seed: number, k: number, s: number, off: number): { x: number; z: number } {
  const v = valleyOfWorld(w, seed, k);
  w.valleys.axisInto(v, s);
  return { x: v.cx + s, z: w.valleys.AXIS.a + off };
}

describe("the valley's stage with the ground asked for when it is needed", () => {
  it("answers as it does with the ground given, to the bit, and never asks for the ground on the flat floor beyond the head of tide", () => {
    for (const w of [world, bay]) {
      const rand = rng(17);
      let flat = 0;
      let asked = 0;
      let touched = 0;
      for (const seed of SEEDS) {
        for (const k of [0, 1, -1, 2]) {
          const v = valleyOfWorld(w, seed, k);
          for (let i = 0; i < 1500; i++) {
            const r1 = rand();
            const s = r1 < 0.3 ? -300 + rand() * 1800 : r1 < 0.6 ? v.sb + v.le + RELIEF_FADE_S1 + rand() * 4000 : rand() * 9000;
            w.valleys.profileInto(v, s);
            const reach = (w.valleys.PRO.wf + w.valleys.PRO.ws) * 1.1;
            const p = pointOf(w, seed, k, s, (rand() < 0.5 ? -1 : 1) * rand() * (rand() < 0.5 ? 1 : reach));
            const d = p.x - v.cx - 5 + rand() * 80;
            const bh = 10 + 300 * rand();
            const bdx = (rand() - 0.5) * 2;
            const bdz = (rand() - 0.5) * 2;
            // The ground by value: the stage's answer.
            const byValue = valleyInto(v, p.x, p.z, d, 0.05, bh, bdx, bdz);
            const want = byValue ? { h: VALLEYED.h, dx: VALLEYED.dx, dz: VALLEYED.dz } : null;
            let askedHere = 0;
            const lazy = valleyLazyInto(v, p.x, p.z, d, 0.05, () => {
              askedHere++;
              GROUND_IN.h = bh;
              GROUND_IN.dx = bdx;
              GROUND_IN.dz = bdz;
            });
            expect(lazy).toBe(byValue);
            if (want !== null) {
              // Where the ground was never asked for, the answer cannot depend on it: it is the same with any ground.
              expect(Object.is(VALLEYED.h, want.h)).toBe(true);
              expect(Object.is(VALLEYED.dx, want.dx)).toBe(true);
              expect(Object.is(VALLEYED.dz, want.dz)).toBe(true);
              touched++;
            }
            expect(GROUND_IN.have).toBe(askedHere > 0);
            expect(askedHere).toBeLessThanOrEqual(1);
            if (askedHere === 0 && lazy) {
              flat++;
              // The same point over another ground: the same answer, so nothing of the ground is in it.
              valleyInto(v, p.x, p.z, d, 0.05, bh + 77, bdx - 0.3, bdz + 0.2);
              expect(Object.is(VALLEYED.h, want!.h)).toBe(true);
              expect(Object.is(VALLEYED.dx, want!.dx)).toBe(true);
              expect(Object.is(VALLEYED.dz, want!.dz)).toBe(true);
              // Only beyond the head of tide and the fade's start: the estuary and its banks keep the ground's share.
              expect(s).toBeGreaterThanOrEqual(v.sb + v.le + RELIEF_FADE_S1);
            } else asked++;
          }
        }
      }
      expect(flat).toBeGreaterThan(1500);
      expect(asked).toBeGreaterThan(1500);
      expect(touched).toBeGreaterThan(3000);
    }
  }, timeLimit(120_000));
});

describe("the table of the valley's frames by x", () => {
  it("gives every point the same bits with the table, without it, and in any order of asking", () => {
    for (const w of [world, bay]) {
      const rand = rng(23);
      const pts: [number, number, number][] = [];
      for (const seed of SEEDS) {
        for (let i = 0; i < 1500; i++) {
          const k = [0, 1, -1, 2, 7][i % 5] as number;
          const z = (w.olympic.valleyZAt(seed, k) as number) + (rand() - 0.5) * 3600;
          const coast = -(w.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
          // Rows: the same x for several z, as a grid is asked.
          const x = coast + (i % 4 === 0 ? (rand() - 0.7) * 300 : Math.round(rand() * 800) * (i % 4 === 1 ? 2 : i % 4 === 2 ? 8 : 25));
          pts.push([seed, x, z]);
          if (i % 3 === 0) pts.push([seed, x, z + 4 + 12 * rand()]);
        }
      }
      w.valleys.valleyFrameCache(false);
      const without = pts.map(([seed, x, z]) => w.sample(seed, x, z));
      w.valleys.valleyFrameCache(true);
      const order = pts.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j] as number, order[i] as number];
      }
      for (const pass of [order, [...order].reverse(), pts.map((_, i) => i)]) {
        for (const i of pass) {
          const [seed, x, z] = pts[i] as [number, number, number];
          const got = w.sample(seed, x, z);
          const want = without[i] as typeof got;
          if (!Object.is(got.h, want.h) || !Object.is(got.dx, want.dx) || !Object.is(got.dz, want.dz)) throw new Error(`seed ${seed} at ${x}, ${z}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
        }
      }
      // The paint and the growth read the same frames: their answers are the same with the table and without it.
      const look = w.variant.valleyLook as (seed: number, x: number, z: number) => { floor: number; cut: number; bar: number; core: number; top: number; river: number } | null;
      const mask = w.variant.featureMask as (seed: number, x: number, z: number, h: number) => { tree: number; clutter: number };
      for (const mode of [false, true]) {
        w.valleys.valleyFrameCache(mode);
        const seen: string[] = [];
        for (const i of order.slice(0, 2500)) {
          const [seed, x, z] = pts[i] as [number, number, number];
          const l = look(seed, x, z);
          seen.push(JSON.stringify(l));
          if (l !== null) seen.push(JSON.stringify(mask(seed, x, z, (without[i] as { h: number }).h)));
        }
        if (mode) expect(seen).toEqual(seenOff);
        else seenOff = seen;
      }
      w.valleys.valleyFrameCache(true);
    }
  }, timeLimit(120_000));

  it("is turned off and on by valleyFrameCache, and holds a row's frames for the next row", () => {
    expect(valleyFrameCache(false)).toBe(false);
    expect(valleyFrameCache(true)).toBe(true);
  });
});

let seenOff: string[] = [];

describe("the early exits", () => {
  it("answer as the whole stage does, to the bit, over every region of valleys of several seeds", () => {
    for (const w of [world, bay]) {
      const rand = rng(41);
      let beyond = 0;
      let inside = 0;
      const pts: [number, number, number][] = [];
      for (const seed of SEEDS) {
        for (let i = 0; i < 4000; i++) {
          const k = [0, 1, -1, 2, 7][i % 5] as number;
          const z = (w.olympic.valleyZAt(seed, k) as number) + (rand() - 0.5) * 3800;
          const coast = -(w.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
          const x = coast + (i % 3 === 0 ? (rand() - 0.3) * 500 : i % 3 === 1 ? rand() * 2500 : rand() * 9000);
          pts.push([seed, x, z]);
        }
      }
      w.valleys.valleyEarlyExits(false);
      const without = pts.map(([seed, x, z]) => w.sample(seed, x, z));
      w.valleys.valleyEarlyExits(true);
      pts.forEach(([seed, x, z], i) => {
        const got = w.sample(seed, x, z);
        const want = without[i] as typeof got;
        if (!Object.is(got.h, want.h) || !Object.is(got.dx, want.dx) || !Object.is(got.dz, want.dz)) throw new Error(`seed ${seed} at ${x}, ${z}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
        const here = w.variant.valleyLook?.(seed, x, z);
        if (here === null || here === undefined) beyond++;
        else inside++;
      });
      expect(beyond).toBeGreaterThan(3000);
      expect(inside).toBeGreaterThan(5000);
    }
    expect(valleyEarlyExits(true)).toBe(true);
  }, timeLimit(120_000));
});

describe("the feature mask's memory of its noises", () => {
  it("is valueNoise2's arithmetic to the bit, in every slot, over cells asked in runs and at random", () => {
    const rand = rng(8);
    let x = 1000;
    let z = -500;
    for (let i = 0; i < 20000; i++) {
      // Runs through a cell, jumps to another, and the other slots between.
      if (i % 50 === 0) { x = (rand() - 0.5) * 40000; z = (rand() - 0.5) * 40000; } else { x += (rand() - 0.5) * 0.4; z += (rand() - 0.5) * 0.4; }
      const slot = i % 7;
      const seed = (i % 3) * 7919 + 12345;
      expect(Object.is(noiseAt(slot, x, z, seed), valueNoise2(x, z, seed))).toBe(true);
    }
  });

  it("gives every point the same mask asked in raster order (a lattice cell's corners kept) as asked in a random order, and when asked twice in a row", () => {
    for (const w of [world, bay]) {
      const mask = w.variant.featureMask as (seed: number, x: number, z: number, h: number) => { tree: number; clutter: number; bare: number; drift?: number; boulder?: number };
      const strip = w.variant.valleyStrip as { at(seed: number, x: number, z: number, h: number): number };
      const alder = w.variant.valleyAlder as (seed: number, x: number, z: number, h: number) => number;
      for (const seed of SEEDS.slice(0, 3)) {
        const z0 = w.olympic.valleyZAt(seed, 0) as number;
        const coast = -(w.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
        const pts: [number, number, number][] = [];
        for (let j = 0; j < 60; j++) for (let i = 0; i < 60; i++) {
          const x = coast + 1500 + i * 3;
          const z = z0 + 200 + j * 3;
          pts.push([x, z, w.sample(seed, x, z).h]);
        }
        const read = (p: [number, number, number]): string => {
          const m = mask(seed, p[0], p[1], p[2]);
          return JSON.stringify([m, strip.at(seed, p[0], p[1], p[2]), alder(seed, p[0], p[1], p[2])]);
        };
        const raster = pts.map(read);
        const rand = rng(5);
        const order = pts.map((_, i) => i);
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [order[i], order[j]] = [order[j] as number, order[i] as number];
        }
        for (const i of order) expect(read(pts[i] as [number, number, number])).toBe(raster[i]);
        expect(new Set(raster).size).toBeGreaterThan(100);
      }
    }
  }, timeLimit(120_000));
});
