import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { counts, reset } from "../helpers/costCounters.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/**
 * What the ground cover costs on a valley's floor that the plain coast's does not, counted: the clutter job asks `clutterInCell` for each cell of each class within the class's radius of the camera, and each cell's
 * density reads the terrain at its centre, the feature mask (`lookInto` and `lookMaskInto`: the valley's floor, river and bank), the shore's strip and the forest's density. Over three stretches of the road inland (the estuary, the
 * floor with the river, the upper floor) the cells of every class (`CLUTTER_RADII` either side of the route, a stretch of 300 m) are asked in both worlds, and the instances found and the work done are counted, by class.
 * `VALLEY_CLUTTER_OUT=<file>` writes the table as JSON.
 */
vi.mock("../../src/sim/field.js", async (original) => (await import("../helpers/costCounters.js")).fieldMock(await original()));
vi.mock("../../src/sim/montane.js", async (original) => (await import("../helpers/costCounters.js")).montaneMock(await original()));
vi.mock("../../src/sim/valleys.js", async (original) => (await import("../helpers/costCounters.js")).valleysMock(await original()));

type Routes = { seed: number; routes: Record<string, { pts: [number, number][] }> };
const routes = JSON.parse(readFileSync(new URL("../../tools/frame-budget/valley-routes.json", import.meta.url), "utf8")) as Routes;
const SEED = routes.seed;
/** The scatter radii of `clutterField.ts` (`CLUTTER_RADII`), copied: the sim does not import the game. */
const RADII = [110, 110, 400, 110, 70, 110, 100, 50, 40, 70, 75, 160, 60, 60];
const NAMES = ["grass", "rock", "boulder", "driftwood", "fungus", "bush", "meadow", "flower", "litter", "fern", "shrub", "driftlog", "wetplant", "highplant"];
/** The stretches of the road inland (m from its start): the estuary, the floor with the river, the upper floor. */
const STRETCHES = [1000, 3000, 6000];
const LENGTH = 300;

// Each world is a module graph of its own: `clutterInCell` of a graph reads that graph's terrain, so it is taken straight after the graph is loaded.
const on = await loadValleyWorld(plain({ valleys: {} }));
const clutterOn = await import("../../src/sim/clutter.js");
const off = await loadValleyWorld(plain());
const clutterOff = await import("../../src/sim/clutter.js");

type Totals = { cells: number; instances: number; samples: number; grounded: number; look: number; mask: number; valueNoises: number; corners: number; octaves: number; lines: number; denseCalls: number };
const zero = (): Totals => ({ cells: 0, instances: 0, samples: 0, grounded: 0, look: 0, mask: 0, valueNoises: 0, corners: 0, octaves: 0, lines: 0, denseCalls: 0 });

/** The cells of class `cls` whose centres lie within the class's radius of the polyline `pts`. */
function cellsOf(cls: number, pts: [number, number][]): [number, number][] {
  const cell = clutterOn.clutterCell(cls);
  const r = Math.min(RADII[cls] as number, 160);
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  const out: [number, number][] = [];
  for (let cz = Math.floor((Math.min(...zs) - r) / cell); cz <= Math.floor((Math.max(...zs) + r) / cell); cz++) {
    for (let cx = Math.floor((Math.min(...xs) - r) / cell); cx <= Math.floor((Math.max(...xs) + r) / cell); cx++) {
      const x = (cx + 0.5) * cell;
      const z = (cz + 0.5) * cell;
      let best = Infinity;
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1] as [number, number];
        const [bx, bz] = pts[i] as [number, number];
        const dx = bx - ax;
        const dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
        const d = Math.sqrt((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2);
        if (d < best) best = d;
      }
      if (best <= r) out.push([cx, cz]);
    }
  }
  return out;
}

function run(world: typeof on, cls: number, cells: [number, number][]): Totals {
  const t = zero();
  const asked = world === on ? clutterOn.clutterInCell : clutterOff.clutterInCell;
  // Warm: the valley's record and lattice, the cove.
  for (let i = 0; i < Math.min(cells.length, 40); i++) asked(SEED, cls, (cells[i] as [number, number])[0], (cells[i] as [number, number])[1]);
  for (const [cx, cz] of cells) {
    reset();
    const inst = asked(SEED, cls, cx, cz);
    const c = counts();
    t.cells++;
    if (inst !== null) t.instances++;
    t.samples += c.samples;
    t.grounded += c.grounded;
    t.look += c.look;
    t.mask += c.mask;
    t.valueNoises += c.valueNoises;
    t.corners += c.corners;
    t.octaves += c.oct.coast + c.oct.dense + c.oct.valley + c.oct.pad + c.oct.road;
    t.lines += c.lines.coast + c.lines.dense + c.lines.valley + c.lines.pad + c.lines.road;
    t.denseCalls += c.calls.dense;
  }
  return t;
}

describe("what the ground cover costs on a valley's floor", () => {
  it("is tabulated by class over three stretches of the road inland, valleys on and off", () => {
    const route = (routes.routes.inland as { pts: [number, number][] }).pts;
    const table: Record<string, unknown> = {};
    for (const from of STRETCHES) {
      const pts = route.slice(Math.floor(from / 25), Math.floor((from + LENGTH) / 25) + 1);
      for (let cls = 0; cls < NAMES.length; cls++) {
        const cells = cellsOf(cls, pts);
        table[`${from}.${NAMES[cls]}`] = { on: run(on, cls, cells), off: run(off, cls, cells) };
      }
    }
    if (process.env.VALLEY_CLUTTER_OUT !== undefined) writeFileSync(process.env.VALLEY_CLUTTER_OUT, JSON.stringify(table, null, 1));
    expect(Object.keys(table).length).toBe(STRETCHES.length * NAMES.length);
    // What is asked of a cell, in all classes. Before the round (2026-11-30): 3.3 feature masks a cell with 11.8 value noises, the mountain field at every cell.
    for (const from of STRETCHES) {
      const all = { on: zero(), off: zero() };
      for (const name of NAMES) for (const side of ["on", "off"] as const) for (const k of Object.keys(all[side]) as (keyof Totals)[]) all[side][k] += ((table[`${from}.${name}`] as Record<string, Totals>)[side] as Totals)[k];
      const cells = all.on.cells;
      // The value noises of the mask (a value noise is four corners): under 2 a cell, with the corners of the last cell kept.
      expect(all.on.valueNoises + all.on.corners / 4).toBeLessThan(2 * cells);
      // One read of the valley a cell (the paint's), and the mask asked as often as before but answered from the last place's.
      expect(all.on.look).toBeLessThanOrEqual(cells);
      // The evaluations of the sample and the gates: far under the plain coast's on the floor, 1.25 of it at the estuary's stretch, where the ground is kept.
      expect(all.on.octaves / all.off.octaves).toBeLessThan(from === 1000 ? 1.25 : from === 3000 ? 0.62 : 0.4);
      // The instances found: more where the flats are (the estuary has grass where the coast has beach), fewer up the valley.
      expect(all.on.instances / all.off.instances).toBeLessThan(from === 1000 ? 1.6 : from === 3000 ? 1.25 : 1);
      expect(all.on.grounded).toBeLessThanOrEqual(all.on.samples);
      if (from === 6000) expect(all.on.grounded / all.on.samples).toBeLessThan(0.1);
    }
  }, timeLimit(600_000));
});
