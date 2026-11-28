import { describe, expect, it, vi } from "vitest";

// A cell holds nothing: the run is about which cells are asked and looked up, not what stands in them. The collector,
// its windows, its classes' cell sizes and reaches, and its `unknown` and `take` are the real ones.
vi.mock("../../../src/sim/clutter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/sim/clutter.js")>()),
  clutterInCell: () => null,
}));

import { CLUTTER_GRASS_CELL, clutterCell } from "../../../src/sim/clutter.js";
import { CLUTTER_RADII, CLUTTER_REACH, clutterCellKey, createClutterCollector } from "../../../src/game/clutterField.js";
import { CLUTTER_STRIP_INTS, stripCells, type ClutterAnswer } from "../../../src/game/clutterWire.js";
import {
  CLUTTER_OWN_ASK_MIN, askThenRebuild, clutterLead, fillThenAskAhead, type ClutterAsking,
} from "../../../src/game/lite/clutterJob.js";
import { cellOrigin, createRebuilds } from "../../../src/game/lite/rebuildJobs.js";
import { timeLimit } from "../../../testing/timeLimit.js";
import { SLICE_WAITS, createSyncJobs, nextCrossing, type Slices } from "../../../src/game/syncJobs.js";

/**
 * The look-ahead at a steady 30 m/s on a heading that is not along an axis, with every class's square window. The worker
 * answers 9 frames (150 ms) after an ask, a view moves 0.5 m a frame. A job's own window is a square, and so is each
 * window asked ahead: on an oblique heading a few corner cells of the job's own are in no window asked ahead, so every
 * job lacks a few cells. Those are looked up by the page and not waited for (`CLUTTER_OWN_ASK_MIN`).
 */
const ANSWER_FRAMES = 9;
const STEP = 0.5;
const FRAMES = 1400;
const WARM_FRAMES = 90;

const unit = (x: number, z: number): { x: number; z: number } => {
  const n = Math.hypot(x, z);
  return { x: x / n, z: z / n };
};

type JobRecord = { frame: number; own: number; waits: number; looked: number };

function run(heading: { x: number; z: number }, ownAskMin: number) {
  const clock = { now: 0 };
  const jobs = createSyncJobs(() => clock.now);
  let frameNo = 0;
  const collector = createClutterCollector(1, undefined, 1e9);
  type Out = { set: number; strips: Int32Array; keys: Set<number>; due: number };
  const live: Out[] = [];
  const out: Out[] = [];
  const arrived: Out[] = [];
  const askedTimes = new Map<number, number>();
  let last = 0;
  let through = 0;
  const keysOf = (strips: Int32Array): Set<number> => {
    const keys = new Set<number>();
    for (let s = 0; s + CLUTTER_STRIP_INTS <= strips.length; s += CLUTTER_STRIP_INTS) {
      for (let cx = strips[s + 1] as number; cx <= (strips[s + 2] as number); cx++) {
        for (let cz = strips[s + 3] as number; cz <= (strips[s + 4] as number); cz++) keys.add(clutterCellKey(strips[s] as number, cx, cz));
      }
    }
    return keys;
  };
  const work: ClutterAsking["work"] = {
    ask(strips) {
      if (strips.length < CLUTTER_STRIP_INTS || out.length >= 2) return 0;
      const o: Out = { set: ++last, strips: strips.slice(), keys: keysOf(strips), due: frameNo + ANSWER_FRAMES };
      live.push(o);
      out.push(o);
      for (const key of o.keys) askedTimes.set(key, (askedTimes.get(key) ?? 0) + 1);
      return o.set;
    },
    asked: (key) => live.some((o) => o.keys.has(key)),
    newestFor(strips) {
      const keys = keysOf(strips);
      let newest = 0;
      for (const o of live) if (o.set > newest && [...keys].some((key) => o.keys.has(key))) newest = o.set;
      return newest;
    },
    get last() {
      return last;
    },
    get through() {
      return through;
    },
    take() {
      const o = arrived.shift();
      const answer: ClutterAnswer = {
        set: 0, cells: new Int32Array(0), values: new Float64Array(0), frames: new Float32Array(0), framed: new Uint8Array(0), ms: 0,
      };
      return o === undefined ? null : { strips: o.strips, answer: { ...answer, set: o.set } };
    },
    filled(set) {
      const at = live.findIndex((o) => o.set === set);
      if (at >= 0) live.splice(at, 1);
    },
    failed: false,
  };
  const unknown = (x: number, z: number, asked: (key: number) => boolean): Int32Array => collector.unknown(x, z, CLUTTER_REACH, asked);
  /** The cells an answer named that `take` left out because they lay out of reach of the place it was filled at (`evictRadius`). */
  const leftOut = new Set<number>();
  const take: ClutterAsking["take"] = (strips, answer, x, z) => {
    for (let s2 = 0; s2 + CLUTTER_STRIP_INTS <= strips.length; s2 += CLUTTER_STRIP_INTS) {
      const cls = strips[s2] as number;
      const cell = clutterCell(cls);
      const ax = Math.floor(x / cell) * cell;
      const az = Math.floor(z / cell) * cell;
      const reach = (CLUTTER_RADII[cls] as number) + 8 * cell;
      for (let cx = strips[s2 + 1] as number; cx <= (strips[s2 + 2] as number); cx++) {
        for (let cz = strips[s2 + 3] as number; cz <= (strips[s2 + 4] as number); cz++) {
          const dx = Math.max(cx * cell - ax, 0, ax - (cx + 1) * cell);
          const dz = Math.max(cz * cell - az, 0, az - (cz + 1) * cell);
          if (dx * dx + dz * dz >= reach * reach) leftOut.add(clutterCellKey(cls, cx, cz));
        }
      }
    }
    return collector.take(strips, answer, x, z);
  };
  function* rebuild(x: number, z: number): Slices {
    yield* collector.collectSlices(x, z, CLUTTER_REACH);
  }
  const behind = { value: false };
  const next = new Float64Array(2);
  const lead = (x: number, z: number, hx: number, hz: number, speed: number) =>
    clutterLead(x, z, hx, hz, speed, nextCrossing(x, z, hx, hz, CLUTTER_GRASS_CELL, next) ? { x: next[0] as number, z: next[1] as number } : null);
  const records: JobRecord[] = [];
  function* scheduled(x: number, z: number, hx: number, hz: number, speed: number): Slices {
    const record: JobRecord = { frame: frameNo, own: 0, waits: 0, looked: 0 };
    const inner = askThenRebuild(
      {
        work,
        ownAskMin,
        // The job's own ask is the one asked of its own place with the client's `asked`.
        unknown(px, pz, asked) {
          const strips = unknown(px, pz, asked);
          if (px === x && pz === z && asked === work.asked) record.own = stripCells(strips);
          return strips;
        },
        take,
        *rebuild(px, pz): Slices {
          const before = collector.looked;
          yield* rebuild(px, pz);
          record.looked = collector.looked - before;
        },
        ahead: lead(x, z, hx, hz, speed),
        behind,
        now: () => clock.now,
        disposed: () => false,
      },
      x, z,
    );
    for (let step = inner.next(); step.done !== true; step = inner.next()) {
      if (step.value === SLICE_WAITS) record.waits++;
      yield step.value;
    }
    records.push(record);
  }
  const rebuilds = createRebuilds({
    name: "clutter",
    cell: CLUTTER_GRASS_CELL,
    origin: cellOrigin(CLUTTER_GRASS_CELL),
    rebuild,
    scheduled,
    ahead: (x, z, hx, hz, speed) => fillThenAskAhead({ work, unknown, take }, x, z, lead(x, z, hx, hz, speed)),
    jobs,
  });
  let x = 0.3;
  let z = 0.2;
  let waitsAfterWarm = 0;
  for (let n = 0; n < FRAMES; n++) {
    frameNo++;
    for (const o of [...out]) {
      if (o.due <= frameNo) {
        out.splice(out.indexOf(o), 1);
        through = Math.max(through, o.set);
        arrived.push(o);
      }
    }
    x += heading.x * STEP;
    z += heading.z * STEP;
    rebuilds.update(x, z);
    clock.now += 1000 / 60;
    jobs.run();
    if (n > WARM_FRAMES) waitsAfterWarm += jobs.last.waits;
  }
  const steady = records.filter((r) => r.frame > WARM_FRAMES);
  const own = steady.map((r) => r.own);
  return {
    steady,
    waitsAfterWarm,
    maxOwn: Math.max(...own),
    meanOwn: own.reduce((a, b) => a + b, 0) / own.length,
    waiting: steady.filter((r) => r.waits > 0).length,
    asked: askedTimes,
    leftOut,
  };
}

const HEADINGS = [unit(0.2, 0.98), unit(0.45, 0.89), unit(0.71, 0.71)];

describe("the look-ahead at a steady 30 m/s on a heading that is not along an axis", () => {
  for (const heading of HEADINGS) {
    const name = `(${heading.x.toFixed(3)}, ${heading.z.toFixed(3)})`;
    it(`${name}: after warm-up no job waits, its own ask is under the minimum, the page looks up exactly those cells, and a cell is asked twice only where a fill left it out`, () => {
      const r = run(heading, CLUTTER_OWN_ASK_MIN);
      console.log(`oblique ${name} ownAskMin ${CLUTTER_OWN_ASK_MIN}: jobs ${r.steady.length}, own ask max ${r.maxOwn}, mean ${r.meanOwn.toFixed(2)}, jobs waiting ${r.waiting}`);
      expect(r.steady.length).toBeGreaterThan(100);
      expect(r.waitsAfterWarm).toBe(0);
      expect(r.steady.reduce((n, j) => n + j.waits, 0)).toBe(0);
      expect(r.maxOwn).toBeLessThan(CLUTTER_OWN_ASK_MIN);
      // Every job lacks a few corner cells; it is the corner cells it looked up, and nothing else.
      expect(r.meanOwn).toBeGreaterThan(0);
      for (const job of r.steady) expect(job.looked).toBe(job.own);
      // A cell is asked again only where the fill left it out for lying past `evictRadius` of the place it was filled at
      // (the far corner of a window asked ahead, on a diagonal): the page never looks one up for that.
      const twice = [...r.asked.entries()].filter(([, times]) => times > 1).map(([key]) => key);
      console.log(`  cells asked twice ${twice.length}, of them left out at a fill ${twice.filter((key) => r.leftOut.has(key)).length}`);
      expect(twice.filter((key) => !r.leftOut.has(key))).toEqual([]);
    }, timeLimit(60_000));
  }

  it("with every own ask posted (a minimum of 0), more than a third of the jobs wait on (0.45, 0.89)", () => {
    const heading = HEADINGS[1] as { x: number; z: number };
    const r = run(heading, 0);
    console.log(`oblique (0.45, 0.89) ownAskMin 0: jobs ${r.steady.length}, own ask max ${r.maxOwn}, mean ${r.meanOwn.toFixed(2)}, jobs waiting ${r.waiting}`);
    expect(r.steady.length).toBeGreaterThan(100);
    expect(r.waiting).toBeGreaterThan(r.steady.length / 3);
    for (const other of [HEADINGS[0], HEADINGS[2]] as { x: number; z: number }[]) {
      const o = run(other, 0);
      console.log(`oblique (${other.x.toFixed(2)}, ${other.z.toFixed(2)}) ownAskMin 0: jobs ${o.steady.length}, own ask max ${o.maxOwn}, mean ${o.meanOwn.toFixed(2)}, jobs waiting ${o.waiting}`);
    }
  }, timeLimit(60_000));
});
