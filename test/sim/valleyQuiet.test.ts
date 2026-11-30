import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/**
 * A sample of the coast highway inside a valley's reach, where none of the valley's stages can touch it, takes the coast's own way: it asks the valley's stages nothing. That was the overhead the evaluation counts did not see
 * (a rig run, valleys on against off, the highway route: 1.008 of the plain coast's evaluations and +13 to +22 percent of the time, +10 to +30 percent where no noise was added): every point in reach went through the stage's frame
 * table, its callback, the pad's and the road's tests and the grade's raise, to answer false. Time on a loaded machine means nothing, so it is held as the calls a sample makes: counted at the functions of `sim/valleys.ts` the
 * sample calls, over the route of the valleys' drive, and held to zero outside the band of z the bridge, the pad and the stage can reach. The answer of every point is the plain coast's, to the bit, there; and with the early
 * exits off, the whole stages run and answer what the exits answered, everywhere.
 */
type Calls = { lazy: number; pad: number; road: number; raise: number; fill: number };
const calls = (): Calls => ((globalThis as { __quietCalls?: Calls }).__quietCalls ??= { lazy: 0, pad: 0, road: 0, raise: 0, fill: 0 });
const total = (c: Calls): number => c.lazy + c.pad + c.road + c.raise + c.fill;
const zero = (): void => { Object.assign(calls(), { lazy: 0, pad: 0, road: 0, raise: 0, fill: 0 }); };

vi.mock("../../src/sim/valleys.js", async (original) => {
  const o = await original<typeof import("../../src/sim/valleys.js")>();
  return {
    ...o,
    valleyLazyInto: (...a: Parameters<typeof o.valleyLazyInto>) => { (globalThis as unknown as { __quietCalls: Calls }).__quietCalls.lazy++; return o.valleyLazyInto(...a); },
    padInto: (...a: Parameters<typeof o.padInto>) => { (globalThis as unknown as { __quietCalls: Calls }).__quietCalls.pad++; return o.padInto(...a); },
    roadStageInto: (...a: Parameters<typeof o.roadStageInto>) => { (globalThis as unknown as { __quietCalls: Calls }).__quietCalls.road++; return o.roadStageInto(...a); },
    gradeRaiseInto: (...a: Parameters<typeof o.gradeRaiseInto>) => { (globalThis as unknown as { __quietCalls: Calls }).__quietCalls.raise++; return o.gradeRaiseInto(...a); },
    fillRemovalInto: (...a: Parameters<typeof o.fillRemovalInto>) => { (globalThis as unknown as { __quietCalls: Calls }).__quietCalls.fill++; return o.fillRemovalInto(...a); },
  };
});

type Routes = { seed: number; routes: Record<string, { pts: [number, number][]; length: number }> };
const routes = JSON.parse(readFileSync(new URL("../../tools/frame-budget/valley-routes.json", import.meta.url), "utf8")) as Routes;
const SEED = routes.seed;
calls();

/** The route's points `step` m apart, as x, z pairs, as the page's sampleCost walks them. */
function routePoints(name: string, step: number): [number, number][] {
  const route = routes.routes[name] as Routes["routes"][string];
  const at = [0];
  for (let i = 1; i < route.pts.length; i++) at.push((at[i - 1] as number) + Math.hypot((route.pts[i] as number[])[0]! - (route.pts[i - 1] as number[])[0]!, (route.pts[i] as number[])[1]! - (route.pts[i - 1] as number[])[1]!));
  const out: [number, number][] = [];
  let j = 0;
  for (let s = 0; s <= route.length; s += step) {
    while (j < at.length - 2 && (at[j + 1] as number) <= s) j++;
    const a = route.pts[j] as [number, number];
    const b = route.pts[j + 1] as [number, number];
    const t = (s - (at[j] as number)) / ((at[j + 1] as number) - (at[j] as number));
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

const on = await loadValleyWorld(plain({ valleys: {} }));
const off = await loadValleyWorld(plain());
const same = (a: { h: number; dx: number; dz: number }, b: { h: number; dx: number; dz: number }): boolean => Object.is(a.h, b.h) && Object.is(a.dx, b.dx) && Object.is(a.dz, b.dz);

describe("a sample the valley cannot touch asks the valley nothing", () => {
  it("makes no call to the stage, the pad, the road's stage, the grade's raise or the bridge's fill outside the band they reach, and answers the plain coast's ground to the bit", () => {
    const pts = routePoints("hwy", 2);
    const span = on.olympic.bridgeSpansIn(SEED, -4000, 4000)[0];
    expect(span).toBeDefined();
    const zA = (span as { zA: number }).zA;
    const zB = (span as { zB: number }).zB;
    // The bands the stages reach along the highway: the grade's bump (440 m either side of the span), the stage at the narrows (a few hundred metres either side of the axis), the pad (about 300 m round the bend at the span's end).
    const lo = zA - 460 - 300;
    const hi = zB + 460 + 300;
    let outside = 0;
    let inside = 0;
    let calling = 0;
    // Warm: every record, the lattices.
    for (let i = 0; i < pts.length; i += 5) { on.sample(SEED, (pts[i] as number[])[0] as number, (pts[i] as number[])[1] as number); }
    for (const [x, z] of pts) {
      zero();
      const got = on.sample(SEED, x, z);
      const c = { ...calls() };
      if (z < lo || z > hi) {
        outside++;
        if (total(c) !== 0) throw new Error(`at ${x}, ${z}: ${JSON.stringify(c)} calls of the valley's stages, outside every band they reach`);
        const want = off.sample(SEED, x, z);
        if (!same(got, want)) throw new Error(`at ${x}, ${z}: ${JSON.stringify(got)} against the plain coast's ${JSON.stringify(want)}`);
      } else {
        inside++;
        if (total(c) > 0) calling++;
      }
    }
    // Over 5 km of the route is outside the bands (and over half of those points are inside a valley's reach); inside them the stages are asked.
    expect(outside).toBeGreaterThan(2000);
    expect(inside).toBeGreaterThan(300);
    expect(calling).toBeGreaterThan(300);
  }, timeLimit(120_000));

  it("asks the stages under a call a sample over the whole of the highway route", () => {
    const pts = routePoints("hwy", 2);
    for (let i = 0; i < pts.length; i += 5) { on.sample(SEED, (pts[i] as number[])[0] as number, (pts[i] as number[])[1] as number); }
    zero();
    for (const [x, z] of pts) on.sample(SEED, x, z);
    const c = calls();
    const per = total(c) / pts.length;
    // The mouth, the bridge's span and the bend are the whole of it: about 1 000 m of the 6 km route, a few calls each there (the raise and the fill on every sample in their windows, the pad's own test for the bend's 300 m): 0.79 a sample.
    // Every point in a valley's reach (60 percent of the route) asked the stage, the pad, the road's stage, the fill and the raise twice before: 3.6 a sample.
    expect(per).toBeLessThan(1);
    expect(per).toBeGreaterThan(0.1);
  }, timeLimit(60_000));

  it("answers, with the early exits off and on, the same bits at every point of the highway and across it, at several seeds", () => {
    const seeds = [SEED, 7, 42, 1, 99];
    for (const seed of seeds) {
      const z0 = on.olympic.valleyZAt(seed, 0) as number;
      const pts: [number, number][] = [];
      for (let z = z0 - 1400; z <= z0 + 1400; z += 3.7) {
        const cx = on.olympic.roadCenterX(seed, z);
        for (const across of [0, 11, -23, 60, 150, -400]) pts.push([cx + across, z]);
      }
      // And along the road inland, which leaves the highway at the bridge's end (the pad's and the road's own band of z, bucket by bucket of x).
      for (let k = -1; k <= 1; k++) {
        for (let x = on.olympic.roadCenterX(seed, z0) - 40; x <= on.olympic.roadCenterX(seed, z0) + 900; x += 9.3) {
          const zc = on.olympic.inlandRoadCentreZ(seed, k, x);
          const zk = on.olympic.valleyZAt(seed, k) as number;
          for (const across of [0, 7, -19, 55, -120, 230, -290]) pts.push([x, (zc ?? zk + 100) + across]);
        }
      }
      on.valleys.valleyEarlyExits(false);
      const without = pts.map(([x, z]) => on.sample(seed, x, z));
      on.valleys.valleyEarlyExits(true);
      pts.forEach(([x, z], i) => {
        const got = on.sample(seed, x, z);
        const want = without[i] as typeof got;
        if (!same(got, want)) throw new Error(`seed ${seed} at ${x}, ${z}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
      });
    }
    expect(on.valleys.valleyEarlyExits(true)).toBe(true);
  }, timeLimit(120_000));
});
