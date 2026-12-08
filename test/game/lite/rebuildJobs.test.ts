import { describe, expect, it } from "vitest";
import { createDrawnFrames, whenListedDrawn } from "../../../src/game/drawnSettle.js";
import { createFirstBuilds } from "../../../src/game/firstBuilds.js";
import { cellOrigin, createRebuilds, type Rebuilds } from "../../../src/game/lite/rebuildJobs.js";
import { SYNC_LATE_FRAMES_MAX, createSyncJobs, type Slices, type SyncJobs } from "../../../src/game/syncJobs.js";
import { whenWorldIn } from "../../../src/game/worldWait.js";

const CELL = 3;

/**
 * A shell's stand-in: its rebuild is `slices` slices of `ms` each on the
 * test's clock, and what it shows is the view the last whole rebuild was
 * for. `half` is what a frame would draw if a rebuild showed as it went.
 */
function shell(options: { jobs?: SyncJobs; firstBuilds?: ReturnType<typeof createFirstBuilds>; slices?: number; ms?: number } = {}) {
  const clock = { now: 0 };
  const jobs = options.jobs;
  const shown: { x: number; z: number }[] = [];
  const begun: { x: number; z: number }[] = [];
  const ahead: { x: number; z: number; hx: number; hz: number; speed: number }[] = [];
  let idled = 0;
  const rebuilds: Rebuilds = createRebuilds({
    name: "stand-in",
    cell: CELL,
    origin: cellOrigin(CELL),
    *rebuild(x, z): Slices {
      begun.push({ x, z });
      for (let i = 0; i < (options.slices ?? 8); i++) {
        clock.now += options.ms ?? 1;
        yield;
      }
      shown.push({ x, z });
    },
    *ahead(x, z, hx, hz, speed): Slices {
      ahead.push({ x, z, hx, hz, speed });
      yield;
      idled++;
    },
    jobs,
    firstBuilds: options.firstBuilds,
  });
  return { rebuilds, shown, begun, ahead, clock, idled: () => idled };
}

/** A scheduler on a clock the test advances, and a frame of it: the clock a sixtieth of a second on, then its share. */
function scheduler() {
  const time = { now: 0 };
  const jobs = createSyncJobs(() => time.now);
  const frame = (): void => {
    time.now += 1000 / 60;
    jobs.run();
  };
  return { jobs, frame, time };
}

describe("a shell's rebuilds on the renderer's scheduler", () => {
  it("snaps a view to its grid's lines", () => {
    const out = new Float64Array(2);
    cellOrigin(3)(7.5, -0.5, out);
    expect([...out]).toEqual([6, -3]);
  });

  it("builds every crossing at once, in the call, when it is given no scheduler", () => {
    const s = shell();
    expect(s.rebuilds.update(1, 1)).toBe("now");
    expect(s.rebuilds.update(1.05, 1)).toBe("none");
    expect(s.rebuilds.update(3.05, 1)).toBe("now");
    expect(s.shown).toEqual([{ x: 1, z: 1 }, { x: 3.05, z: 1 }]);
    expect(s.rebuilds.pending()).toBe(false);
  });

  it("builds the first view at once and a crossing at a walk as a job, shown whole some frames later", () => {
    const { jobs, frame } = scheduler();
    const s = shell({ jobs, slices: 8, ms: 0 });
    expect(s.rebuilds.update(2.9, 0)).toBe("now");
    expect(s.shown).toHaveLength(1);
    frame();
    expect(s.rebuilds.update(2.95, 0)).toBe("none");
    frame();
    // A walk: a twentieth of a metre a frame across the line at 3 m.
    expect(s.rebuilds.update(3.0, 0)).toBe("later");
    expect(s.rebuilds.pending()).toBe(true);
    expect(s.shown).toHaveLength(1);
    frame();
    expect(s.shown).toEqual([{ x: 2.9, z: 0 }, { x: 3.0, z: 0 }]);
    expect(s.rebuilds.pending()).toBe(false);
  });

  it("shows nothing of a rebuild before its last slice, however many frames it takes", () => {
    const time = { now: 0 };
    const jobs = createSyncJobs(() => time.now);
    const shown: number[] = [];
    let slicesRun = 0;
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: CELL,
      origin: cellOrigin(CELL),
      *rebuild(x): Slices {
        // Twelve slices of 1.5 ms: a frame's share of 4 ms runs three of them.
        for (let i = 0; i < 12; i++) {
          time.now += 1.5;
          slicesRun++;
          yield;
        }
        shown.push(x);
      },
      jobs,
    });
    rebuilds.update(2.9, 0);
    expect(shown).toEqual([2.9]);
    slicesRun = 0;
    time.now += 16;
    jobs.run();
    rebuilds.update(3.0, 0);
    const seen: number[] = [];
    for (let f = 0; f < 4; f++) {
      time.now += 16;
      jobs.run();
      seen.push(shown.length);
    }
    // Three slices a frame: after four frames the twelve have run, and the list was the old one whole until the last.
    expect(slicesRun).toBe(12);
    expect(seen).toEqual([1, 1, 1, 1]);
    time.now += 16;
    jobs.run();
    expect(shown).toEqual([2.9, 3.0]);
  });

  it("gives a rebuild the late share once it is as late as the game lets a job be, and shows it after", () => {
    const time = { now: 0 };
    const jobs = createSyncJobs(() => time.now);
    const shown: number[] = [];
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: CELL,
      origin: cellOrigin(CELL),
      *rebuild(x): Slices {
        // A hundred slices of 2 ms: two a frame's share, so the budget alone would take fifty frames.
        for (let i = 0; i < 100; i++) {
          time.now += 2;
          yield;
        }
        shown.push(x);
      },
      jobs,
    });
    rebuilds.update(2.9, 0);
    time.now += 1;
    jobs.run();
    rebuilds.update(3.0, 0);
    const late: number[] = [];
    while (shown.length < 2 && late.length < 40) {
      // The frames come a millisecond apart, so the bound in frames is the one reached.
      time.now += 1;
      jobs.run();
      late.push(jobs.last.late);
    }
    // Two slices a frame for the six frames, then the late share's four: 88 slices and the one that shows them, 23 frames.
    expect(late.slice(0, SYNC_LATE_FRAMES_MAX)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(late.slice(SYNC_LATE_FRAMES_MAX, SYNC_LATE_FRAMES_MAX + 3)).toEqual([4, 4, 4]);
    expect(late.length).toBe(SYNC_LATE_FRAMES_MAX + 23);
    expect(Math.max(...late)).toBe(4);
  });

  it("replaces a rebuild still pending and not started with the one for the newer view, and never shows the stale one", () => {
    const { jobs, frame, time } = scheduler();
    const shown: number[] = [];
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: 1,
      origin: cellOrigin(1),
      *rebuild(x): Slices {
        for (let i = 0; i < 4; i++) {
          time.now += 3;
          yield;
        }
        shown.push(x);
      },
      jobs,
    });
    rebuilds.update(0.98, 0.98);
    frame();
    // Another shell's job ahead of it takes the whole of the next frame's share, so the first crossing's rebuild has not started.
    jobs.begin({}, (function* () {
      time.now += 4;
    })());
    // A walk along a diagonal: an x line, then a z line a frame later, before the first crossing's rebuild has shown.
    expect(rebuilds.update(1.0, 0.99)).toBe("later");
    frame();
    expect(rebuilds.update(1.02, 1.0)).toBe("later");
    frame();
    // It took the first one's place: nothing was held behind it.
    expect(jobs.last.held).toBe(0);
    for (let f = 0; f < SYNC_LATE_FRAMES_MAX + 1; f++) frame();
    expect(shown).toEqual([0.98, 1.02]);
  });

  it("shows a rebuild that has started, then the newest view's, and never begins one asked for between", () => {
    const { jobs, frame, time } = scheduler();
    const begun: number[][] = [];
    const shown: number[][] = [];
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: 1,
      origin: cellOrigin(1),
      *rebuild(x, z): Slices {
        begun.push([x, z]);
        // Eight slices of 3 ms: two a frame's share.
        for (let i = 0; i < 8; i++) {
          time.now += 3;
          yield;
        }
        shown.push([x, z]);
      },
      jobs,
    });
    rebuilds.update(0.98, 0.98);
    frame();
    // A walk that crosses a line, then two more while that rebuild runs: an x line, a z line, an x line back.
    expect(rebuilds.update(1.0, 0.99)).toBe("later");
    frame();
    expect(rebuilds.update(1.02, 1.0)).toBe("later");
    frame();
    expect(rebuilds.update(0.99, 1.01)).toBe("later");
    expect(rebuilds.pending()).toBe(true);
    for (let f = 0; f < 2 * SYNC_LATE_FRAMES_MAX && rebuilds.pending(); f++) frame();
    expect(shown).toEqual([[0.98, 0.98], [1.0, 0.99], [0.99, 1.01]]);
    expect(begun).toEqual(shown);
    expect(rebuilds.pending()).toBe(false);
  });

  it("builds a view that moves faster than any travel at once, and drops the rebuild it overtakes", () => {
    const { jobs, frame } = scheduler();
    const s = shell({ jobs, slices: 40, ms: 0 });
    // 150 m/s from the first view: 2.5 m a sixtieth, so the window holds a fifteenth of a second of it by 3 m.
    for (const x of [-9.5, -7.0, -4.5, -2.0, 0.5]) {
      s.rebuilds.update(x, 0);
      frame();
    }
    expect(s.rebuilds.update(3.0, 0)).toBe("now");
    frame();
    expect(s.rebuilds.update(3.05, 0)).toBe("none");
    frame();
    // 6.45 m in one frame of a sixtieth of a second: no travel is that fast.
    expect(s.rebuilds.update(9.5, 0)).toBe("now");
    expect(s.shown.at(-1)).toEqual({ x: 9.5, z: 0 });
    expect(s.rebuilds.pending()).toBe(false);
    frame();
    // Over 60 m/s across the window: the free camera's boost.
    expect(s.rebuilds.update(12.0, 0)).toBe("now");
    expect(s.shown.at(-1)).toEqual({ x: 12.0, z: 0 });
  });

  it("reckons the step a slow frame makes up against that slow frame, so a drive's crossing after it is a job", () => {
    const { jobs, frame, time } = scheduler();
    const s = shell({ jobs, slices: 4, ms: 0 });
    s.rebuilds.update(0.5, 0);
    frame();
    // 12 m/s at 60 frames a second: 0.2 m a frame.
    s.rebuilds.update(0.7, 0);
    frame();
    s.rebuilds.update(0.9, 0);
    frame();
    // This frame's draw takes 400 ms, after its share: the scheduler's clock as that share began does not hold it.
    time.now += 400;
    // The simulation makes up a quarter of a second: 3 m, across a line of the 3 m grid.
    expect(s.rebuilds.update(3.9, 0)).toBe("later");
    frame();
    // And across two lines after the next slow frame: still travel, still a job.
    time.now += 400;
    expect(s.rebuilds.update(10.9, 0)).toBe("later");
    expect(s.rebuilds.pending()).toBe(true);
  });

  it("aims its idle work once while the view holds its cell, and again when the view turns or a rebuild has shown", () => {
    const { jobs, frame } = scheduler();
    const s = shell({ jobs, slices: 2, ms: 0 });
    s.rebuilds.update(0.5, 0.5);
    frame();
    s.rebuilds.update(0.55, 0.5);
    s.rebuilds.update(0.6, 0.5);
    expect(s.ahead).toHaveLength(0);
    frame();
    // Idle work runs with what the jobs leave: its first slice names where it was aimed from, and on which heading.
    expect(s.ahead).toEqual([{ x: 0.55, z: 0.5, hx: 1, hz: 0, speed: 0 }]);
    frame();
    expect(s.idled()).toBe(1);
    s.rebuilds.update(0.65, 0.5);
    frame();
    expect(s.ahead).toHaveLength(1);
    // The view turns back: the lines its next crossings are on changed.
    s.rebuilds.update(0.6, 0.5);
    frame();
    expect(s.ahead).toHaveLength(2);
    expect(s.ahead[1]?.hx).toBeLessThan(0);
    // A rebuild shown: the idle work is aimed again from the new place.
    s.rebuilds.update(-0.02, 0.5);
    frame();
    frame();
    s.rebuilds.update(-0.04, 0.5);
    frame();
    expect(s.ahead).toHaveLength(3);
  });

  it("hands a build that cannot wait to the loader of first builds while it is open, and prepares nothing ahead of it", () => {
    const { jobs, frame } = scheduler();
    const turns: (() => void)[] = [];
    const firstBuilds = createFirstBuilds({ now: () => 0, later: (run) => void turns.push(run) });
    const s = shell({ jobs, firstBuilds, slices: 3, ms: 0 });
    expect(s.rebuilds.update(0.5, 0.5)).toBe("now");
    expect(s.shown).toHaveLength(0);
    expect(s.rebuilds.pending()).toBe(true);
    s.rebuilds.update(0.55, 0.5);
    frame();
    expect(s.ahead).toHaveLength(0);
    // A new place before the loader has stepped the first: the build it held is dropped for this one's.
    expect(s.rebuilds.update(20, 0.5)).toBe("now");
    expect(firstBuilds.pending()).toBe(1);
    firstBuilds.close();
    expect(s.shown).toEqual([{ x: 20, z: 0.5 }]);
    // The first place's build never began: the loader had not stepped it.
    expect(s.begun).toEqual([{ x: 20, z: 0.5 }]);
    // Closed, the loader runs a build whole in the call, as a shell with none does.
    expect(s.rebuilds.update(40, 0.5)).toBe("now");
    expect(s.shown.at(-1)).toEqual({ x: 40, z: 0.5 });
  });

  it("ends what is pending when the shell goes, and shows nothing after", () => {
    const { jobs, frame } = scheduler();
    const s = shell({ jobs, slices: 50, ms: 0 });
    s.rebuilds.update(2.98, 0);
    frame();
    s.rebuilds.update(3.0, 0);
    expect(s.rebuilds.pending()).toBe(true);
    s.rebuilds.dispose();
    expect(s.rebuilds.pending()).toBe(false);
    for (let f = 0; f < 10; f++) frame();
    expect(s.shown).toEqual([{ x: 2.98, z: 0 }]);
  });
});

describe("a shell's at-once builds and verdicts in the scheduler's read-out", () => {
  it("records a build made at once under the shell's name, with the first-build rule, and a job as no at-once build", () => {
    const { jobs, frame, time } = scheduler();
    jobs.watch(true);
    const s = shell({ jobs, slices: 4, ms: 1 });
    s.rebuilds.update(1, 1);
    frame();
    expect(jobs.last.atOnce).toEqual({ "stand-in": 1 });
    expect(jobs.last.atOnceMs["stand-in"]).toBeGreaterThanOrEqual(0);
    expect(jobs.last.crossings[0]).toMatchObject({ owner: "stand-in", kind: "now", rule: "first" });
    expect(jobs.last.crossingCount).toBe(1);
    // A crossing at a walk is a job: judged "later", and nothing built at once. The view is brought to the line over
    // a second, so the speed read over the window is about 2 m/s and not the move's.
    time.now += 1000;
    s.rebuilds.update(2.95, 1);
    frame();
    s.rebuilds.update(3.0375, 1);
    frame();
    expect(jobs.last.atOnce["stand-in"] ?? 0).toBe(0);
    expect(jobs.last.crossings[0]).toMatchObject({ owner: "stand-in", kind: "later", rule: "none" });
    // A teleport builds at once again.
    s.rebuilds.update(40, 1);
    frame();
    expect(jobs.last.atOnce).toMatchObject({ "stand-in": 1 });
    expect(jobs.last.crossings[0]).toMatchObject({ kind: "now", rule: "jump" });
  });

  it("records no at-once build and no verdict while the read-out is off", () => {
    const { jobs, frame } = scheduler();
    const s = shell({ jobs });
    s.rebuilds.update(1, 1);
    frame();
    expect(jobs.last.atOnce).toEqual({});
    expect(jobs.last.crossingCount).toBe(0);
  });

  it("does not count a build the loader of first builds takes as one made at once", () => {
    const { jobs, frame } = scheduler();
    jobs.watch(true);
    const firstBuilds = createFirstBuilds({ later: () => undefined });
    const s = shell({ jobs, firstBuilds });
    s.rebuilds.update(1, 1);
    frame();
    expect(jobs.last.atOnce).toEqual({});
    expect(jobs.last.crossings[0]).toMatchObject({ kind: "now", rule: "first" });
  });
});

describe("a shell's scheduled rebuild", () => {
  /** A shell whose rebuild and scheduled rebuild each note the view they were begun for. */
  function scheduledShell(jobs: SyncJobs, withScheduled: boolean) {
    const rebuilt: { x: number; z: number }[] = [];
    const scheduled: { x: number; z: number; hx: number; hz: number; speed: number }[] = [];
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: CELL,
      origin: cellOrigin(CELL),
      *rebuild(x, z): Slices {
        yield;
        rebuilt.push({ x, z });
      },
      ...(withScheduled
        ? {
            *scheduled(x: number, z: number, hx: number, hz: number, speed: number): Slices {
              scheduled.push({ x, z, hx, hz, speed });
              yield;
            },
          }
        : {}),
      jobs,
    });
    return { rebuilds, rebuilt, scheduled };
  }

  it("begins a crossing at a walk with the view and its heading, and builds the first view and a jump with rebuild", () => {
    const { jobs, frame } = scheduler();
    const s = scheduledShell(jobs, true);
    expect(s.rebuilds.update(2.9, 0)).toBe("now");
    frame();
    expect(s.rebuilds.update(2.95, 0)).toBe("none");
    frame();
    expect(s.rebuilds.update(3.0, 0)).toBe("later");
    expect(s.scheduled).toEqual([]);
    frame();
    frame();
    expect(s.scheduled).toHaveLength(1);
    expect(s.scheduled[0]?.x).toBe(3.0);
    expect(s.scheduled[0]?.hx).toBe(1);
    expect(s.scheduled[0]?.speed).toBe(0);
    expect(s.scheduled[0]?.hz).toBe(0);
    expect(s.rebuilt).toEqual([{ x: 2.9, z: 0 }]);
    // A jump of 9 m in one frame is built at once, by rebuild.
    expect(s.rebuilds.update(12.0, 0)).toBe("now");
    expect(s.rebuilt.at(-1)).toEqual({ x: 12.0, z: 0 });
    expect(s.scheduled).toHaveLength(1);
  });

  it("begins a crossing at a walk with rebuild when it is given none", () => {
    const { jobs, frame } = scheduler();
    const s = scheduledShell(jobs, false);
    s.rebuilds.update(2.9, 0);
    frame();
    s.rebuilds.update(2.95, 0);
    frame();
    expect(s.rebuilds.update(3.0, 0)).toBe("later");
    frame();
    frame();
    expect(s.rebuilt).toEqual([{ x: 2.9, z: 0 }, { x: 3.0, z: 0 }]);
  });
});

describe("a shell's heading and speed", () => {
  it("hands scheduled and ahead a unit heading and the speed the crossing was judged at", () => {
    const { jobs, frame } = scheduler();
    const scheduled: { hx: number; hz: number; speed: number }[] = [];
    const ahead: { hx: number; hz: number; speed: number }[] = [];
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: CELL,
      origin: cellOrigin(CELL),
      *rebuild(): Slices {
        yield;
      },
      *scheduled(_x: number, _z: number, hx: number, hz: number, speed: number): Slices {
        scheduled.push({ hx, hz, speed });
        yield;
      },
      *ahead(_x, _z, hx, hz, speed): Slices {
        ahead.push({ hx, hz, speed });
        yield;
      },
      jobs,
    });
    // 0.05 m a frame along a diagonal (3 m/s in all).
    let x = 0.1;
    let z = 0.1;
    rebuilds.update(x, z);
    frame();
    for (let n = 0; n < 100; n++) {
      x += 0.03;
      z += 0.04;
      rebuilds.update(x, z);
      frame();
    }
    expect(scheduled.length).toBeGreaterThan(0);
    const last = scheduled[scheduled.length - 1] as { hx: number; hz: number; speed: number };
    expect(last.hx).toBeCloseTo(0.6, 9);
    expect(last.hz).toBeCloseTo(0.8, 9);
    expect(last.speed).toBeCloseTo(3, 0);
    for (const c of scheduled) expect(c.speed).toBeCloseTo(3, 0);
    expect(ahead.length).toBeGreaterThan(0);
    for (const a of ahead) expect(Math.hypot(a.hx, a.hz)).toBeCloseTo(1, 9);
  });
});

describe("a shell's rebuild that throws", () => {
  const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  /**
   * A shell's stand-in with a first-lists promise as the forest's and the clutter's keep (`firstListed`): told at its
   * rebuild's hand-over, or by `thrown`. Its rebuild at `breaks` throws in its second slice, before any hand-over.
   */
  function listingShell(options: { jobs?: SyncJobs; firstBuilds?: ReturnType<typeof createFirstBuilds>; breaks: (x: number) => boolean }) {
    let listed: () => void = () => undefined;
    const firstListed = new Promise<void>((resolve) => (listed = resolve));
    let told = 0;
    const shown: number[] = [];
    const rebuilds = createRebuilds({
      name: "stand-in",
      cell: CELL,
      origin: cellOrigin(CELL),
      *rebuild(x): Slices {
        yield;
        if (options.breaks(x)) throw new Error("a bad instance");
        yield;
        shown.push(x);
        listed();
      },
      thrown() {
        told++;
        listed();
      },
      jobs: options.jobs,
      firstBuilds: options.firstBuilds,
    });
    return { rebuilds, firstListed, shown, told: () => told };
  }

  it("lets a session's ready come at the next frame drawn under the film's loader, not at the wait's bound", async () => {
    const { jobs } = scheduler();
    const turns: (() => void)[] = [];
    const firstBuilds = createFirstBuilds({ now: () => 0, later: (run) => void turns.push(run) });
    const s = listingShell({ jobs, firstBuilds, breaks: () => true });
    const frames = createDrawnFrames();
    // The renderer's wait as it stands at the start: the first lists in a frame drawn, bounded by a minute.
    let ready = false;
    void whenWorldIn(whenListedDrawn(frames, s.firstListed), 60_000).then(() => {
      ready = true;
    });
    // A still car: one first build, no later crossing.
    expect(s.rebuilds.update(0.5, 0.5)).toBe("now");
    expect(turns).toHaveLength(1);
    // The loader's turn steps it, and it throws: the loader drops it and the error goes on to the page.
    expect(() => (turns.shift() as () => void)()).toThrow("a bad instance");
    expect(s.told()).toBe(1);
    expect(s.shown).toEqual([]);
    expect(s.rebuilds.pending()).toBe(false);
    await turn();
    expect(ready).toBe(false);
    // The next frame drawn lets the start go: the trees are lost, the start is on time.
    frames.drawn(false);
    await turn();
    expect(ready).toBe(true);
  });

  it("lets it go where the first build runs whole in the call, and where a job throws in the frame's share", async () => {
    const { jobs, frame } = scheduler();
    const atOnce = listingShell({ jobs, breaks: () => true });
    expect(() => atOnce.rebuilds.update(0.5, 0.5)).toThrow("a bad instance");
    expect(atOnce.told()).toBe(1);
    let listed = false;
    void atOnce.firstListed.then(() => (listed = true));
    await turn();
    expect(listed).toBe(true);
    // A crossing at a walk whose job throws in the frame's share is told too.
    const walking = listingShell({ jobs, breaks: (x) => x >= 3 });
    walking.rebuilds.update(2.9, 0);
    frame();
    walking.rebuilds.update(2.95, 0);
    frame();
    expect(walking.rebuilds.update(3.0, 0)).toBe("later");
    expect(walking.told()).toBe(0);
    expect(() => frame()).toThrow("a bad instance");
    expect(walking.told()).toBe(1);
  });

  it("is not told of a first build ended unfinished by a new place's: that one's hand-over lists", async () => {
    const turns: (() => void)[] = [];
    // A slice a turn: the first build is begun, not finished, when the new place comes.
    const firstBuilds = createFirstBuilds({ now: () => 0, later: (run) => void turns.push(run), sliceMs: 0 });
    const s = listingShell({ firstBuilds, breaks: () => false });
    let listed = false;
    void s.firstListed.then(() => (listed = true));
    s.rebuilds.update(0.5, 0.5);
    (turns.shift() as () => void)();
    expect(s.rebuilds.update(20, 0.5)).toBe("now");
    await turn();
    expect(s.told()).toBe(0);
    expect(listed).toBe(false);
    firstBuilds.close();
    expect(s.shown).toEqual([20]);
    await turn();
    expect(listed).toBe(true);
  });
});
