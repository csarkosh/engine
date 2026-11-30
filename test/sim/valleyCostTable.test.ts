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

describe("where a sample's cost goes along the drive's routes", () => {
  it("is tabulated by region and stage for the route's points and for the band beside them", () => {
    const table: Record<string, unknown> = {};
    for (const name of ["hwy", "inland"]) {
      table[`${name}.route`] = summary(takeRows(routePoints(name, 2)));
      table[`${name}.band`] = summary(takeRows(bandPoints(name, 1000, 20)));
    }
    if (process.env.VALLEY_COST_OUT !== undefined) writeFileSync(process.env.VALLEY_COST_OUT, JSON.stringify(table, null, 1));
    expect(Object.keys(table).length).toBe(4);
  }, timeLimit(300_000));
});
