import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { STAGES, counts, reset } from "../helpers/costCounters.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/**
 * Where a terrain sample's cost goes, by region of the ground and stage of the sample, over the two routes of the valleys' drive (`tools/frame-budget/valley-routes.json`) and over a band of the ground a
 * camera on each makes the world build. Counted, not timed (the engine has no timed tests, and nothing timed on a loaded machine means anything): gradient octaves, 1-D line noises, and the river lattice's
 * evaluations, at the functions that make them (`test/helpers/costCounters.ts`). `VALLEY_COST_OUT=<file>` writes the table as JSON (`tools/frame-budget/valley-route-counts.json` is made so).
 *
 * The regions are exclusive, in this order: `pad` (under the junction's pad), `road` (in the road inland's corridor; told apart by whether the valley's floor is whole there), `cut` (the river's cut),
 * `estuary` (seaward of the head of tide), `floor` (the floor's weight is exactly 1), `side` (the blend between the floor and the mountain), `reach` (inside a valley's reach, where it touches nothing),
 * and `outside` (outside every valley's reach: `valleyNear` answers none).
 */
vi.mock("../../src/sim/field.js", async (original) => (await import("../helpers/costCounters.js")).fieldMock(await original()));
vi.mock("../../src/sim/montane.js", async (original) => (await import("../helpers/costCounters.js")).montaneMock(await original()));
vi.mock("../../src/sim/valleys.js", async (original) => (await import("../helpers/costCounters.js")).valleysMock(await original()));

type Routes = { seed: number; step: number; routes: Record<string, { pts: [number, number][]; length: number }> };
const routes = JSON.parse(readFileSync(new URL("../../tools/frame-budget/valley-routes.json", import.meta.url), "utf8")) as Routes;
const SEED = routes.seed;

const on = await loadValleyWorld(plain({ valleys: {} }));
const off = await loadValleyWorld(plain());
const look = on.variant.valleyLook as (seed: number, x: number, z: number) => { floor: number; cut: number } | null;

type Row = { n: number; dense: number; denseOct: number; valleyOct: number; lines: number; lattice: number; padOct: number; roadOct: number; coastOct: number; octBy: Record<string, number>; offDenseOct: number; offOct: number; onOct: number };
const newRow = (): Row => ({ n: 0, dense: 0, denseOct: 0, valleyOct: 0, lines: 0, lattice: 0, padOct: 0, roadOct: 0, coastOct: 0, octBy: {}, offDenseOct: 0, offOct: 0, onOct: 0 });
const REGIONS = ["outside", "reach", "side", "floor", "cut", "estuary", "road(floor)", "road(side)", "pad"] as const;
type Region = (typeof REGIONS)[number];

/** The region of the last sample taken in `on`, from the counters. */
function regionOf(x: number, z: number): Region {
  const c = counts();
  if (c.touched.pad) return "pad";
  const l = look(SEED, x, z);
  if (c.touched.road) return l !== null && l.floor >= 1 ? "road(floor)" : "road(side)";
  if (!c.entered.valley) return "outside";
  if (!c.touched.valley) return "reach";
  if (l !== null && l.cut > 0) return "cut";
  const v = c.v;
  if (v !== null && c.s < v.sb + v.le) return "estuary";
  if (l !== null && l.floor >= 1) return "floor";
  return "side";
}

/** The octaves a sample takes in `off`, by stage (dense and the rest). */
function offCounts(x: number, z: number): { dense: number; total: number } {
  reset();
  off.sample(SEED, x, z);
  const c = counts();
  const total = STAGES.reduce((a, s) => a + c.oct[s], 0);
  return { dense: c.oct.dense, total };
}

function takeRows(points: Float64Array): Map<Region, Row> {
  const rows = new Map<Region, Row>();
  const n = points.length / 2;
  // Warm: every valley's record made, the lattice and the cove, so that the builds (once per valley) are not a sample's.
  for (let i = 0; i < n; i += 7) { on.sample(SEED, points[2 * i] as number, points[2 * i + 1] as number); off.sample(SEED, points[2 * i] as number, points[2 * i + 1] as number); }
  for (let i = 0; i < n; i++) {
    const x = points[2 * i] as number;
    const z = points[2 * i + 1] as number;
    const o = offCounts(x, z);
    reset();
    on.sample(SEED, x, z);
    const c = counts();
    const octOn = STAGES.reduce((a, s) => a + c.oct[s], 0);
    const linesOn = STAGES.reduce((a, s) => a + c.lines[s], 0);
    const lattice = c.latticeEvals;
    const touched = { ...c.touched };
    const entered = { ...c.entered };
    const snap = { dense: c.calls.dense, denseOct: c.oct.dense, valleyOct: c.oct.valley, padOct: c.oct.pad, roadOct: c.oct.road, coastOct: c.oct.coast, octBy: { ...c.octBy } };
    const region = regionOf(x, z);
    void touched;
    void entered;
    const r = rows.get(region) ?? newRow();
    rows.set(region, r);
    r.n++;
    r.dense += snap.dense;
    r.denseOct += snap.denseOct;
    r.valleyOct += snap.valleyOct;
    r.padOct += snap.padOct;
    r.roadOct += snap.roadOct;
    r.coastOct += snap.coastOct;
    r.lines += linesOn;
    r.lattice += lattice;
    for (const [k, v] of Object.entries(snap.octBy)) r.octBy[k] = (r.octBy[k] ?? 0) + v;
    r.offDenseOct += o.dense;
    r.offOct += o.total;
    r.onOct += octOn;
  }
  return rows;
}

/** The route's points `step` m apart (as the page's sampleCost walks them), as x, z pairs. */
function routePoints(name: string, step: number): Float64Array {
  const route = routes.routes[name] as Routes["routes"][string];
  const at = [0];
  for (let i = 1; i < route.pts.length; i++) at.push((at[i - 1] as number) + Math.hypot((route.pts[i] as number[])[0]! - (route.pts[i - 1] as number[])[0]!, (route.pts[i] as number[])[1]! - (route.pts[i - 1] as number[])[1]!));
  const out: number[] = [];
  let j = 0;
  const total = at[at.length - 1] as number;
  for (let s = 0; s <= total; s += step) {
    while (j < at.length - 2 && (at[j + 1] as number) <= s) j++;
    const a = route.pts[j] as [number, number];
    const b = route.pts[j + 1] as [number, number];
    const t = ((s - (at[j] as number)) / ((at[j + 1] as number) - (at[j] as number)));
    out.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
  }
  return Float64Array.from(out);
}

/** A band `half` m either side of the route, a grid `cell` m apart along and across it. */
function bandPoints(name: string, half: number, cell: number): Float64Array {
  const route = routes.routes[name] as Routes["routes"][string];
  const centre = routePoints(name, cell);
  const out: number[] = [];
  const n = centre.length / 2;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    let tx = (centre[2 * b] as number) - (centre[2 * a] as number);
    let tz = (centre[2 * b + 1] as number) - (centre[2 * a + 1] as number);
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    for (let o = -half; o <= half; o += cell) out.push((centre[2 * i] as number) - tz * o, (centre[2 * i + 1] as number) + tx * o);
  }
  void route;
  return Float64Array.from(out);
}

const summary = (rows: Map<Region, Row>): Record<string, unknown> => {
  const total = newRow();
  const out: Record<string, unknown> = {};
  for (const region of REGIONS) {
    const r = rows.get(region);
    if (r === undefined) continue;
    const m = (v: number): number => Math.round((v / r.n) * 1000) / 1000;
    out[region] = { n: r.n, denseCalls: m(r.dense), denseOct: m(r.denseOct), valleyOct: m(r.valleyOct), padOct: m(r.padOct), roadOct: m(r.roadOct), coastOct: m(r.coastOct), octBy: Object.fromEntries(Object.entries(r.octBy).map(([k, v]) => [k, m(v)])), lines: m(r.lines), lattice: m(r.lattice), onOct: m(r.onOct), offOct: m(r.offOct), offDenseOct: m(r.offDenseOct) };
    total.n += r.n; total.dense += r.dense; total.denseOct += r.denseOct; total.valleyOct += r.valleyOct; total.padOct += r.padOct; total.roadOct += r.roadOct; total.coastOct += r.coastOct; total.lines += r.lines; total.lattice += r.lattice; total.onOct += r.onOct; total.offOct += r.offOct; total.offDenseOct += r.offDenseOct;
    for (const [k, v] of Object.entries(r.octBy)) total.octBy[k] = (total.octBy[k] ?? 0) + v;
  }
  const t = (v: number): number => Math.round((v / total.n) * 1000) / 1000;
  out.all = { n: total.n, denseCalls: t(total.dense), denseOct: t(total.denseOct), valleyOct: t(total.valleyOct), padOct: t(total.padOct), roadOct: t(total.roadOct), coastOct: t(total.coastOct), octBy: Object.fromEntries(Object.entries(total.octBy).map(([k, v]) => [k, t(v)])), lines: t(total.lines), lattice: t(total.lattice), onOct: t(total.onOct), offOct: t(total.offOct), offDenseOct: t(total.offDenseOct) };
  return out;
};

/** Evaluations of a sample: gradient octaves and 1-D line noises (two hashes), each counted as one. */
const evaluations = (r: { onOct: number; lines: number }): number => r.onOct + r.lines;

/** The routes' own totals, and by 500 m stretch: the counts the drive's rows carry (`tools/frame-budget/valley-route-counts.json`). */
function routeCounts(name: string): { on: Record<string, unknown>; off: Record<string, unknown>; evaluationsOnOverOff: number } {
  const pts = routePoints(name, 2);
  const n = pts.length / 2;
  const total = { n: 0, octaves: 0, denseCalls: 0, denseOctaves: 0, valleyOctaves: 0, coastOctaves: 0, lines: 0 };
  const totalOff = { n: 0, octaves: 0, denseCalls: 0, denseOctaves: 0, coastOctaves: 0 };
  const stretches: { fromM: number; n: number; on: { octaves: number; lines: number; denseCalls: number }; off: { octaves: number; denseCalls: number } }[] = [];
  const per = Math.round(500 / 2);
  // Warm: the valley's record (its bridge's span is searched for once, 300 ground samples) and the coast's lattice, so that the builds, once a valley, are not a sample's.
  for (let i = 0; i < n; i += 3) { on.sample(SEED, pts[2 * i] as number, pts[2 * i + 1] as number); off.sample(SEED, pts[2 * i] as number, pts[2 * i + 1] as number); }
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i] as number;
    const z = pts[2 * i + 1] as number;
    reset();
    off.sample(SEED, x, z);
    const o = counts();
    const offOct = STAGES.reduce((a, st) => a + o.oct[st], 0);
    const offDense = o.calls.dense;
    const offDenseOct = o.oct.dense;
    const offCoast = o.oct.coast;
    reset();
    on.sample(SEED, x, z);
    const c = counts();
    const onOct = STAGES.reduce((a, st) => a + c.oct[st], 0);
    const lines = STAGES.reduce((a, st) => a + c.lines[st], 0);
    const k = Math.floor(i / per);
    const st = (stretches[k] ??= { fromM: k * 500, n: 0, on: { octaves: 0, lines: 0, denseCalls: 0 }, off: { octaves: 0, denseCalls: 0 } });
    st.n++;
    st.on.octaves += onOct; st.on.lines += lines; st.on.denseCalls += c.calls.dense;
    st.off.octaves += offOct; st.off.denseCalls += offDense;
    total.n++; total.octaves += onOct; total.denseCalls += c.calls.dense; total.denseOctaves += c.oct.dense; total.valleyOctaves += c.oct.valley + c.oct.pad + c.oct.road; total.coastOctaves += c.oct.coast; total.lines += lines;
    totalOff.n++; totalOff.octaves += offOct; totalOff.denseCalls += offDense; totalOff.denseOctaves += offDenseOct; totalOff.coastOctaves += offCoast;
  }
  const mean = (v: number, m: number): number => Math.round((v / m) * 1000) / 1000;
  const onT = { samplesPerStretchMean: mean(n, stretches.length), octaves: mean(total.octaves, n), lines: mean(total.lines, n), denseCalls: mean(total.denseCalls, n), denseOctaves: mean(total.denseOctaves, n), valleyOctaves: mean(total.valleyOctaves, n), coastOctaves: mean(total.coastOctaves, n) };
  const offT = { octaves: mean(totalOff.octaves, n), lines: 0, denseCalls: mean(totalOff.denseCalls, n), denseOctaves: mean(totalOff.denseOctaves, n), coastOctaves: mean(totalOff.coastOctaves, n) };
  const ratio = mean(total.octaves + total.lines, totalOff.octaves);
  const rows = (side: "on" | "off"): Record<string, unknown> => ({
    totals: side === "on" ? onT : offT,
    stretches: stretches.map((st) => ({ fromM: st.fromM, n: st.n, octaves: mean(st[side].octaves, st.n), lines: side === "on" ? mean(st.on.lines, st.n) : 0, denseCalls: mean(st[side].denseCalls, st.n) })),
    ...(side === "on" ? { byRegion: summary(takeRows(routePoints(name, 2))), byRegionBand: summary(takeRows(bandPoints(name, 1000, 20))) } : {}),
  });
  return { on: rows("on"), off: rows("off"), evaluationsOnOverOff: ratio };
}

describe("where a sample's cost goes along the drive's routes", () => {
  const out: Record<string, unknown> = {};
  const byRoute = { hwy: routeCounts("hwy"), inland: routeCounts("inland") };
  for (const name of ["hwy", "inland"] as const) out[name] = byRoute[name];

  it("keeps the sample's evaluations along each route within 6 percent of the plain coast's, and the inland route's far under it", () => {
    // The coast highway: 55 percent of its points are inside a valley's reach and pay the early exit (one test, two windows), 5 percent are the mouth and the bridge's span.
    expect(byRoute.hwy.evaluationsOnOverOff).toBeLessThan(1.06);
    expect(byRoute.hwy.evaluationsOnOverOff).toBeGreaterThan(1);
    // The road inland, on the floor all the way from 600 m beyond the head of tide: the mountain field is not evaluated there. It was 1.64 (6 and a half thousand against four, per 500 m).
    expect(byRoute.inland.evaluationsOnOverOff).toBeLessThan(0.75);
    expect(byRoute.inland.evaluationsOnOverOff).toBeGreaterThan(0.5);
    const inland = byRoute.inland.on as { totals: { denseCalls: number; octaves: number; valleyOctaves: number; lines: number } };
    expect(inland.totals.denseCalls).toBeLessThan(0.35);
    expect(inland.totals.valleyOctaves).toBeLessThan(4.5);
    expect(inland.totals.lines).toBeLessThan(3);
    const hwy = byRoute.hwy.on as { totals: { valleyOctaves: number; lines: number } };
    expect(hwy.totals.valleyOctaves).toBeLessThan(0.1);
    expect(hwy.totals.lines).toBeLessThan(0.3);
    // No 500 m stretch of the highway is over 10 percent (its worst, 8.9, is the mouth and the bridge's span: the valley's body and its channel for 200 m of it), the rest 1.000 to 1.008.
    for (const st of (byRoute.hwy.on as { stretches: { octaves: number; lines: number }[] }).stretches.map((s, k) => ({ on: s, off: (byRoute.hwy.off as { stretches: { octaves: number }[] }).stretches[k] as { octaves: number } }))) {
      expect((st.on.octaves + st.on.lines) / st.off.octaves).toBeLessThan(1.1);
    }
    const offStretches = (byRoute.inland.off as { stretches: { octaves: number }[] }).stretches;
    (byRoute.inland.on as { stretches: { octaves: number; lines: number }[] }).stretches.forEach((s, k) => {
      // The estuary's stretches and the 600 m beyond its head (to 2.5 km: 1.10 to 1.16) keep the ground and add the valley's arithmetic; the rest are at 0.37 to 0.51 of the plain coast's.
      expect((s.octaves + s.lines) / (offStretches[k] as { octaves: number }).octaves).toBeLessThan(k < 5 ? 1.2 : 0.55);
    });
  });

  it("makes the valley's own noises, in each region of the ground, no more than a few a sample, and asks for the mountain field only where the valley needs it", () => {
    const region = (route: string, key: "byRegion" | "byRegionBand", name: string): { n: number; denseCalls: number; valleyOct: number; lines: number; onOct: number; offOct: number } | undefined =>
      ((byRoute as Record<string, { on: Record<string, Record<string, unknown>> }>)[route] as { on: Record<string, Record<string, unknown>> }).on[key]?.[name] as never;
    // Outside every reach and beyond the sides (inside the reach, where the valley touches nothing): nothing at all, and the mountain field as the plain coast has it.
    for (const route of ["hwy", "inland"]) for (const key of ["byRegion", "byRegionBand"] as const) {
      for (const name of ["outside", "reach"]) {
        const r = region(route, key, name);
        if (r === undefined) continue;
        // Beyond the head of tide a point inside the reach but beyond the sides still makes the axis and the profile (a noise or two, kept for the row's next points by x: 3.04 octaves, 1.56 line noises, a first row's); short of it the exit costs one test.
        expect(r.valleyOct).toBeLessThan(route === "inland" && name === "reach" ? 3.1 : 1e-9);
        expect(r.onOct).toBeLessThanOrEqual(r.offOct + (route === "inland" && name === "reach" ? 3.1 : 1e-9));
        expect(r.lines).toBeLessThan(name === "outside" ? 1e-9 : route === "inland" ? 1.7 : 0.1);
      }
    }
    // The highway's reach: the early exit makes it a few hundredths of a noise.
    expect(region("hwy", "byRegion", "reach")!.lines).toBeLessThan(0.05);
    // On the sides (the blend) the mountain field is asked for, as it always was, and the valley adds its own noises: at most 5.2 octaves and 2.1 line noises.
    const side = region("inland", "byRegionBand", "side")!;
    expect(side.denseCalls).toBeGreaterThan(0.99);
    expect(side.valleyOct).toBeLessThan(5.2);
    expect(side.lines).toBeLessThan(2.1);
    // On the floor, in the river's cut and under the road: the mountain field is asked for at a small share of the points (the estuary's end, where the floor keeps its relief, and the junction), not at all beyond it.
    for (const name of ["floor", "cut"]) {
      const r = region("inland", "byRegionBand", name)!;
      expect(r.denseCalls).toBeLessThan(0.25);
      expect(r.onOct).toBeLessThan(r.offOct * 0.55);
    }
    expect(region("inland", "byRegion", "road(floor)")!.denseCalls).toBeLessThan(0.3);
    // The estuary keeps the ground and its relief, bit for bit: the mountain field is asked for at each point, and the valley adds a noise (the relief's).
    const estuary = region("inland", "byRegionBand", "estuary")!;
    expect(estuary.denseCalls).toBeGreaterThan(0.99);
    expect(estuary.valleyOct).toBeLessThan(1);
    // Under the pad of the junction: the ground, and a noise or none.
    expect(region("inland", "byRegionBand", "pad")!.valleyOct).toBeLessThan(1.001);
  });

  it("makes what depends on a point's x alone once for each x: a row's neighbours take the second row's frames from the table", () => {
    // A patch of the floor 300 m up the valley from the head of tide, rows at one z with x 4 m apart, row after row (the rings' order).
    const seed = SEED;
    const z0 = on.olympic.valleyZAt(seed, 0) as number;
    const coast = -(on.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
    const head = (on.olympic.estuaryProfileAt(seed, 0, coast + 1500) as { headX: number }).headX;
    const rows = (cacheOn: boolean): number[] => {
      on.valleys.valleyFrameCache(cacheOn);
      const perRow: number[] = [];
      for (let j = 0; j < 12; j++) {
        reset();
        for (let i = 0; i < 100; i++) on.sample(seed, head + 900 + i * 4, z0 + 120 + j * 4);
        const c = counts();
        perRow.push((c.oct.valley + c.oct.pad + c.oct.road) / 100 + (c.lines.valley + c.lines.pad + c.lines.road) / 100);
      }
      on.valleys.valleyFrameCache(true);
      return perRow;
    };
    const without = rows(false);
    const withTable = rows(true);
    // The first row makes every frame, the rows after take them from the table: a third of the noises or under, as the frame's share of them.
    out.rows = { without, withTable, note: "valley noises (gradient octaves and line noises) a sample, by row of 100 points 4 m apart on the floor 900 m beyond the head of tide" };
    expect(withTable[0]).toBeGreaterThan(3);
    expect(Math.max(...withTable.slice(1))).toBeLessThan(without[0]! * 0.45);
    expect(Math.min(...without)).toBeGreaterThan(3);
  });

  it("writes the routes' counts for the drive's rows where asked", () => {
    if (process.env.VALLEY_COST_OUT !== undefined) writeFileSync(process.env.VALLEY_COST_OUT, `${JSON.stringify({ note: "Made by test/sim/valleyCostTable.test.ts (VALLEY_COST_OUT=<this file>): evaluation counts of a terrain sample along the drive's routes, 2 m apart, valleys on and off: gradient octaves, 1-D line noises (two hashes each) and the mountain field's calls, per sample, in all and by 500 m stretch; `byRegion` is the same over the route's points by region of the ground, `byRegionBand` over a band 1 km either side of it. `evaluationsOnOverOff` is (octaves + line noises) on over octaves off. Counts, not times.", seed: SEED, routes: out }, null, 1)}\n`);
    expect(Object.keys(out)).toEqual(["hwy", "inland", "rows"]);
  }, timeLimit(300_000));
});
