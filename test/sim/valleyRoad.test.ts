import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { LOOK, lookInto } from "../../src/sim/valleys.js";
import { ROAD_CORRIDOR_HALF } from "../../src/sim/road.js";
import { bayPlace, loadValleyWorld, plain, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * The road inland (step 2 of the valleys' plan): one road a valley, on one bank, leaving the coast highway at the end of the bridge's span, at 0.7 of the floor's half-width plus 18 m from the axis, its grade
 * the floor's height plus 2.5 m, with its exact derivatives (slope correction included); and the river held off its side so that its cut never meets the road's corridor.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const bay = await loadValleyWorld(bayPlace({ valleys: {} }));
const off = await loadValleyWorld(plain());
const SEEDS = [20261121, 7, 42, 1, 99, 24301, 2234311469, 3, 8, 5];

describe("the road inland", () => {
  it("has exact slope, curvature and grade slope along the valley, from its start to the plateau", () => {
    const e = 0.01;
    let checked = 0;
    for (const seed of SEEDS) {
      for (const k of [0, 1, -1, 2]) {
        const start = world.olympic.inlandRoadAt(seed, k, -1e9);
        expect(start).toBeNull();
        const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, world.olympic.valleyZAt(seed, k) as number);
        for (let s = 0; s < 14000; s += 53.7) {
          const r = world.olympic.inlandRoadAt(seed, k, cx + s);
          if (r === null) continue;
          const lo = world.olympic.inlandRoadAt(seed, k, cx + s - e) as NonNullable<typeof r>;
          const hi = world.olympic.inlandRoadAt(seed, k, cx + s + e) as NonNullable<typeof r>;
          const pairs: [number, number, string][] = [
            [(hi.centreZ - lo.centreZ) / (2 * e), r.centreDz, "centre slope"],
            [(hi.centreDz - lo.centreDz) / (2 * e), r.centreDDz, "centre curvature"],
            [(hi.grade - lo.grade) / (2 * e), r.gradeDx, "grade slope"],
          ];
          for (const [fd, an, what] of pairs) {
            if (Math.abs(fd - an) > 1e-6 + 1e-5 * Math.abs(an)) throw new Error(`seed ${seed} valley ${k} s ${s}: ${what} ${an} against ${fd}`);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5000);
  }, timeLimit(120_000));

  it("has exact derivatives in the sample, across its corridor, over the start's fade and the junction's ease", () => {
    const rand = rng(61);
    const e = 1e-3;
    let checked = 0;
    for (const seed of SEEDS) {
      for (const k of [0, 1, -1]) {
        const z0 = world.olympic.valleyZAt(seed, k) as number;
        const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
        for (let i = 0; i < 300; i++) {
          const s = i < 150 ? 40 + rand() * 600 : 600 + rand() * 9000;
          const r = world.olympic.inlandRoadAt(seed, k, cx + s);
          if (r === null) continue;
          const z = r.centreZ + (rand() - 0.5) * 70;
          const x = cx + s;
          const here = world.sample(seed, x, z);
          const dxFd = (world.sample(seed, x + e, z).h - world.sample(seed, x - e, z).h) / (2 * e);
          const dzFd = (world.sample(seed, x, z + e).h - world.sample(seed, x, z - e).h) / (2 * e);
          if (Math.abs(dxFd - here.dx) > 2e-5 * (1 + Math.abs(here.dx)) || Math.abs(dzFd - here.dz) > 2e-5 * (1 + Math.abs(here.dz))) {
            throw new Error(`seed ${seed} valley ${k} s ${s} z ${z - r.centreZ}: dx ${here.dx} against ${dxFd}, dz ${here.dz} against ${dzFd}`);
          }
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
  }, timeLimit(120_000));

  it("lays its bed at the grade on the centre line, and begins on the coast highway at the end of the span on its bank", () => {
    for (const seed of SEEDS) {
      for (const k of [0, 1, -1, 2]) {
        const span = world.olympic.bridgeSpanFor(seed, k) as { zA: number; zB: number; xA: number; xB: number; gradeA: number; gradeB: number };
        const v = valleyOfWorld(world, seed, k);
        const xEnd = v.side > 0 ? span.xB : span.xA;
        const zEnd = v.side > 0 ? span.zB : span.zA;
        const gEnd = v.side > 0 ? span.gradeB : span.gradeA;
        const r = world.olympic.inlandRoadAt(seed, k, xEnd) as NonNullable<ReturnType<typeof world.olympic.inlandRoadAt>>;
        expect(r.startX).toBe(xEnd);
        expect(r.startZ).toBe(zEnd);
        expect(r.centreZ).toBeCloseTo(zEnd, 6);
        expect(r.grade).toBeCloseTo(gEnd, 6);
        expect(world.olympic.inlandRoadAt(seed, k, xEnd - 1)).toBeNull();
        // Inland, the bed is the grade line to the bit, on the centre line (the corridor's bed half-width is 5.5 m).
        for (const ds of [300, 1200, 3000, 7000]) {
          const q = world.olympic.inlandRoadAt(seed, k, xEnd + ds) as NonNullable<typeof r>;
          expect(world.sample(seed, xEnd + ds, q.centreZ).h).toBe(q.grade);
        }
      }
    }
  });

  it("is the nearer of the two roads in `roadDistance`, and the coast highway's alone where the place has no valleys", () => {
    const rand = rng(5);
    let nearer = 0;
    for (const seed of SEEDS) {
      for (let i = 0; i < 400; i++) {
        const k = [0, 1, -1][i % 3] as number;
        const z0 = world.olympic.valleyZAt(seed, k) as number;
        const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
        const x = cx + 300 + rand() * 8000;
        const r = world.olympic.inlandRoadAt(seed, k, x);
        if (r === null) continue;
        const f = world.olympic.inlandRoadFrameAt(seed, x, r.centreZ + 10) as NonNullable<ReturnType<typeof world.olympic.inlandRoadFrameAt>>;
        const rd = world.variant.roadDistance as (s: number, x: number, z: number) => number;
        const coast = Math.abs(world.olympic.roadFrameAt(seed, x, r.centreZ + 10).u);
        expect(rd(seed, x, r.centreZ + 10)).toBeCloseTo(Math.min(coast, Math.abs(f.u)), 9);
        if (Math.abs(f.u) < coast) nearer++;
      }
    }
    expect(nearer).toBeGreaterThan(500);
    const rdOff = off.variant.roadDistance as (s: number, x: number, z: number) => number;
    expect(rdOff(7, -200, 100)).toBe(Math.abs(off.olympic.roadFrameAt(7, -200, 100).u));
    expect(off.olympic.inlandRoadAt(7, 0, 1000)).toBeNull();
    expect(off.olympic.inlandRoadFrameAt(7, 1000, 0)).toBeNull();
  });

  it("never meets the river: the corridor's edge is 12 m or more from the cut's top, over 200 valleys, canyons included", () => {
    let valleys = 0;
    let worst = Infinity;
    let held = 0;
    for (const seed of [...SEEDS, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) {
      for (const k of [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5]) {
        if (seed > 5 && seed < 11) { /* the first ten seeds' valleys are the ones counted below */ }
        const v = valleyOfWorld(world, seed, k);
        const z0 = world.olympic.valleyZAt(seed, k) as number;
        const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
        const head = v.sb + v.le;
        valleys++;
        for (let s = head + 100; s < head + 12000; s += 37) {
          const r = world.olympic.inlandRoadAt(seed, k, cx + s);
          if (r === null) continue;
          // The corridor's inner edge: 30 m from the centre (perpendicular) toward the axis.
          const q = 1 / Math.sqrt(1 + r.centreDz * r.centreDz);
          const z = r.centreZ - v.side * (ROAD_CORRIDOR_HALF / q);
          if (!lookInto(v, cx + s, z, 400)) continue;
          if (LOOK.river <= 0) continue;
          // `top` is the metres from the cut's top to the point (negative inside the cut); it is read to the nearer of the river's two edges.
          worst = Math.min(worst, LOOK.top);
          if (LOOK.top < 60) held++;
        }
      }
    }
    expect(valleys).toBe(200);
    expect(worst).toBeGreaterThanOrEqual(12 - 1e-6);
    // The river was near enough for the hold to matter in many places.
    expect(held).toBeGreaterThan(100);
  }, timeLimit(240_000));
});

// The bay's coast is the same road: the ground of the sample is exact there too.
describe("the road inland on the bay's coast", () => {
  it("is cut into the ground of a place that has its own shape, with exact derivatives", () => {
    const seed = 20261121;
    const e = 1e-3;
    const z0 = bay.olympic.valleyZAt(seed, 0) as number;
    const cx = -(bay.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
    let n = 0;
    for (let s = 200; s < 6000; s += 97) {
      const r = bay.olympic.inlandRoadAt(seed, 0, cx + s);
      if (r === null) continue;
      for (const dz of [-14, -3, 0, 6, 20]) {
        const z = r.centreZ + dz;
        const here = bay.sample(seed, cx + s, z);
        const dxFd = (bay.sample(seed, cx + s + e, z).h - bay.sample(seed, cx + s - e, z).h) / (2 * e);
        expect(Math.abs(dxFd - here.dx)).toBeLessThan(2e-5 * (1 + Math.abs(here.dx)));
        n++;
      }
    }
    expect(n).toBeGreaterThan(200);
  });
});
