import { afterEach, describe, expect, it } from "vitest";
import type { Makes } from "../../src/game/deviceMakes.js";
import { READY_MARKS, beginReadyMarks, createReadyMarks, readyMarksNow, settleRow, settleWaitOf, stallRow, type ReadyRecord } from "../../src/game/readyMarks.js";
import type { BlockSummary, BlockWatch } from "../../src/game/mainBlocks.js";
import type { CompileTimes } from "../../src/game/deviceMakes.js";
import { sourceText } from "../helpers/source.js";

const page = globalThis as { __engineReady?: () => ReadyRecord };

afterEach(() => {
  delete page.__engineReady;
});

describe("when each step of a session's wait for its world came", () => {
  it("names every step, in the order the wait reaches them", () => {
    expect([...READY_MARKS]).toEqual([
      "clipmapBuilt", "skyHeld", "loopStarted", "forestReady", "clutterReady", "cliffsReady", "sideReady", "forestDrawn", "clutterDrawn", "sceneryReady", "drawnSettled", "firstSynced", "drained", "gate", "ready",
    ]);
  });

  it("marks each step once, the first time it comes, by the clock it is given", () => {
    let clock = 100;
    const marks = createReadyMarks(3, () => clock);
    clock = 120;
    marks.mark("clipmapBuilt");
    clock = 180;
    marks.mark("clipmapBuilt");
    marks.mark("forestReady");
    const read = marks.read();
    expect(read.session).toBe(3);
    expect(read.began).toBe(100);
    expect(Object.keys(read.marks)).toEqual([...READY_MARKS]);
    expect(read.marks.clipmapBuilt).toBe(120);
    expect(read.marks.forestReady).toBe(180);
    expect(read.marks.ready).toBeNull();
    expect(read.settle).toEqual({ tries: 0, waits: { modules: 0, pipelines: 0, makes: 0 }, last: null });
    expect(read.ahead).toEqual({ forestBands: false, forestBandsRejected: false, clutter: false, impostors: false, rockCuts: false, clipTables: false, modelFiles: false, groundWorker: false });
    marks.used("impostors");
    marks.used("impostors");
    expect(marks.read().ahead).toEqual({ forestBands: false, forestBandsRejected: false, clutter: false, impostors: true, rockCuts: false, clipTables: false, modelFiles: false, groundWorker: false });
  });

  it("counts the frames the settling looked at, what kept each waiting, and the last wait", () => {
    const marks = createReadyMarks(1, () => 0);
    marks.settleTry("modules");
    marks.settleTry("pipelines");
    marks.settleTry("pipelines");
    marks.settleTry("makes");
    marks.settleTry(null);
    expect(marks.read().settle).toEqual({ tries: 5, waits: { modules: 1, pipelines: 2, makes: 1 }, last: "makes" });
  });

  it("hands a copy: what the page reads is not the record", () => {
    const marks = createReadyMarks(1, () => 5);
    const read = marks.read();
    read.marks.ready = 1;
    read.settle.waits.modules = 9;
    expect(marks.read().marks.ready).toBeNull();
    expect(marks.read().settle.waits.modules).toBe(0);
  });

  it("tells a frame's wait from the device's count: a module, else a pipeline asked or landed, else pipelines still out", () => {
    const at = (modules: number, pipelines: number, pipelinesAsync: number): Makes => ({ modules, pipelines, pipelinesAsync });
    expect(settleWaitOf(at(1, 1, 1), at(2, 2, 1), true, 0)).toBe("modules");
    expect(settleWaitOf(at(1, 1, 1), at(1, 1, 2), true, 1)).toBe("pipelines");
    expect(settleWaitOf(at(1, 1, 1), at(1, 1, 1), true, 0)).toBe("pipelines");
    expect(settleWaitOf(at(1, 1, 1), at(1, 1, 1), false, 2)).toBe("makes");
    expect(settleWaitOf(at(1, 1, 1), at(1, 1, 1), false, 0)).toBeNull();
  });

  it("begins a record a session, the page's to read from then on; an earlier session's renderer marks into its own", () => {
    let clock = 10;
    const first = beginReadyMarks(() => clock);
    expect(readyMarksNow()).toBe(first);
    first.mark("skyHeld");
    expect(page.__engineReady?.().marks.skyHeld).toBe(10);
    clock = 50;
    const second = beginReadyMarks(() => clock);
    expect(second.read().session).toBe(first.read().session + 1);
    // The first session's renderer, still standing, marks after the second began: the page does not read it.
    first.mark("ready");
    const read = page.__engineReady!();
    expect(read.began).toBe(50);
    expect(read.marks.skyHeld).toBeNull();
    expect(read.marks.ready).toBeNull();
  });

  it("is marked at each step of the wait, by the session and by its renderer", () => {
    const app = sourceText("app.ts");
    expect(app).toContain("  const readyMarks = beginReadyMarks();\n");
    for (const name of ["clipmapBuilt", "skyHeld", "loopStarted", "firstSynced", "drained", "gate", "ready"]) {
      expect(app.split(`readyMarks.mark("${name}")`).length - 1, name).toBe(1);
    }
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("  const readyMarks = readyMarksNow();\n");
    for (const name of ["forestReady", "clutterReady", "cliffsReady", "sideReady"]) expect(renderer, name).toContain(`"${name}")`);
    expect(renderer).toContain('readyMarks.mark("sceneryReady");');
    // The forest's and the clutter's first lists round the start, in a frame drawn, are part of the scenery's being in.
    expect(renderer).toContain('firstDrawn(standing?.forest?.firstListed, "forestDrawn"), firstDrawn(standing?.clutter?.firstListed, "clutterDrawn"),');
    expect(renderer).toContain("    whenListedDrawn(drawnFrames, listed).then(() => readyMarks.mark(name));");
    expect(renderer).toContain('return whenDrawnSettled(drawnFrames, () => makes.pending, whenPbrPipelinesIdle, settleLooked).then(() => readyMarks.mark("drawnSettled"));');
    // Nothing of it is said on the console.
    expect(sourceText("game/readyMarks.ts")).not.toMatch(/console\./);
  });

  it("sums the pipelines every renderer of the session made, and says what it had of a kept device", () => {
    let a = 3;
    let b = 0;
    const device = { kept: true, off: null, maps: 4, mapsBytes: 2048, leftover: null };
    const marks = createReadyMarks(1, () => 0, undefined, () => device);
    expect(marks.read().compiles).toBe(0);
    marks.countCompiles(() => a);
    marks.countCompiles(() => b);
    a = 5;
    b = 2;
    expect(marks.read().compiles).toBe(7);
    expect(marks.read().device).toEqual(device);
    // With no kept device to read, none.
    expect(createReadyMarks(1, () => 0).read().device).toEqual({ kept: false, off: null, maps: 0, mapsBytes: 0, leftover: null });
  });

  it("puts the wait after the build on the ready row, from the launch: scenery in, settled, what held the settling, compiles", () => {
    let clock = 100;
    const marks = createReadyMarks(1, () => clock);
    marks.countCompiles(() => 59);
    marks.settleTry("modules");
    marks.settleTry("pipelines");
    marks.settleTry("pipelines");
    marks.settleTry("makes");
    marks.settleTry(null);
    // Neither come yet: no time is said.
    expect(settleRow(marks.read(), 40)).toEqual({ waitModules: 1, waitPipelines: 2, waitMakes: 1, compiles: 59 });
    clock = 7440.4;
    marks.mark("sceneryReady");
    clock = 9142.6;
    marks.mark("drawnSettled");
    expect(settleRow(marks.read(), 40)).toEqual({ sceneryMs: 7400, settledMs: 9103, waitModules: 1, waitPipelines: 2, waitMakes: 1, compiles: 59 });
  });

  it("is counted by each renderer of the session, and read on the ready row", () => {
    expect(sourceText("game/lite/renderer.ts")).toContain("  const readyMarks = readyMarksNow();\n  // The pipelines this renderer makes, for the session's `compiles`, and each one's making time, for its `stall`.\n  readyMarks.countCompiles(() => makes.made, () => makes.compile);");
    expect(sourceText("game/readyMarks.ts")).toContain("current = createReadyMarks(++sessions, now, () => KEPT_FOR_NEXT.used(), () => KEPT_DEVICE.used(), blocks());");
  });

  it("says what a stall was made of: the pipelines' times over every renderer, the last of all, and the main thread's blocks", () => {
    let clock = 1000;
    const windows: [number | null, number | null][] = [];
    let stops = 0;
    const blocks: BlockWatch = {
      by: "longtask",
      read(from, to): BlockSummary {
        windows.push([from, to]);
        return { blockMs: 900, blockMaxMs: 400, settleBlockMs: 600, blockBy: "longtask" };
      },
      stop: () => void stops++,
    };
    const marks = createReadyMarks(1, () => clock, undefined, undefined, blocks);
    const first: CompileTimes = { sumMs: 300.4, maxMs: 120, last: "sky", lastAt: 5000 };
    const second: CompileTimes = { sumMs: 1000, maxMs: 450.6, last: "pbr opaque thin", lastAt: 8500.2 };
    marks.countCompiles(() => 3, () => first);
    marks.countCompiles(() => 9, () => second);
    // Neither mark yet: no window.
    expect(marks.read().stall).toEqual({
      compileMs: 1300, compileMaxMs: 451, compileLast: "pbr opaque thin", compileLastMs: 7500, blockMs: 900, blockMaxMs: 400, settleBlockMs: 600, blockBy: "longtask",
    });
    expect(windows.at(-1)).toEqual([null, null]);
    clock = 7400;
    marks.mark("sceneryReady");
    marks.read();
    expect(windows.at(-1)).toEqual([7400, Infinity]);
    clock = 9100;
    marks.mark("drawnSettled");
    marks.read();
    expect(windows.at(-1)).toEqual([7400, 9100]);
    // The watch stops at the ready, once.
    expect(stops).toBe(0);
    marks.mark("ready");
    marks.mark("ready");
    expect(stops).toBe(1);
    // On the ready row, the last pipeline's time is from the launch.
    expect(stallRow(marks.read(), 940)).toEqual({
      compileMs: 1300, compileMaxMs: 451, compileLast: "pbr opaque thin", compileLastMs: 7560, blockMs: 900, blockMaxMs: 400, settleBlockMs: 600, blockBy: "longtask",
    });
  });

  it("leaves out the last pipeline where none came, and says no blocks with no watch", () => {
    const marks = createReadyMarks(1, () => 0);
    marks.countCompiles(() => 0, () => ({ sumMs: 0, maxMs: 0, last: null, lastAt: null }));
    expect(marks.read().stall).toEqual({ compileMs: 0, compileMaxMs: 0, blockMs: 0, blockMaxMs: 0, settleBlockMs: 0, blockBy: "frames" });
    expect(stallRow(marks.read(), 0)).not.toHaveProperty("compileLastMs");
  });

  it("watches the main thread one session at a time: a record begun stops the one before", () => {
    let stopped = 0;
    const watch = (): BlockWatch => ({ by: "frames", read: () => ({ blockMs: 0, blockMaxMs: 0, settleBlockMs: 0, blockBy: "frames" }), stop: () => void stopped++ });
    const first = beginReadyMarks(() => 0, watch);
    expect(stopped).toBe(0);
    beginReadyMarks(() => 0, watch);
    expect(stopped).toBe(1);
    // A session that goes before its ready stops its own.
    first.stop();
    expect(stopped).toBe(2);
  });

  it("is started at the launch, stopped as the session goes, and read on the ready row", () => {
    expect(sourceText("app.ts")).toContain("  const readyMarks = beginReadyMarks();\n  // Its watch on the page's main thread stops at its ready, or here as the session goes before it.\n  made(() => readyMarks.stop());");
    expect(sourceText("shell.ts")).toContain("          ...stallRow(readyMarksNow().read(), launchedAt),");
  });
});
