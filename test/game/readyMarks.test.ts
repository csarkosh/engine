import { afterEach, describe, expect, it } from "vitest";
import type { Makes } from "../../src/game/deviceMakes.js";
import { READY_MARKS, beginReadyMarks, createReadyMarks, readyMarksNow, settleWaitOf, type ReadyRecord } from "../../src/game/readyMarks.js";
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
});
