import { describe, expect, it } from "vitest";
import { CLUTTER_STRIP_INTS, clutterCellKey, type ClutterAnswer } from "../../../src/game/clutterWire.js";
import { CLUTTER_LEAD_MAX_M, CLUTTER_LEAD_S, CLUTTER_OWN_ASK_MIN, CLUTTER_WAIT_MS, askAhead, askThenRebuild, clutterLead, fillThenAskAhead, type ClutterAsking } from "../../../src/game/lite/clutterJob.js";
import { createRebuilds, cellOrigin } from "../../../src/game/lite/rebuildJobs.js";
import { SLICE_WAITS, createSyncJobs, nextCrossing, type Slices } from "../../../src/game/syncJobs.js";

/** The cells a place needs: three in a row, from `x * 10` (the place is `x` cells along). */
const needed = (x: number): number[] => [x * 10, x * 10 + 1, x * 10 + 2];
const keyOf = (cx: number): number => clutterCellKey(0, cx, 0);
const stripsOf = (cells: number[]): Int32Array => Int32Array.from(cells.flatMap((cx) => [0, cx, cx, 0, 0]));

/** A stand-in for the worker's client, the page's memory and the lists' rebuild, on a clock the test moves. */
function world() {
  const clock = { now: 0 };
  const known = new Set<number>();
  const asked = new Set<number>();
  const posted: { set: number; cells: number[] }[] = [];
  const waiting: { strips: Int32Array; answer: ClutterAnswer }[] = [];
  const strips = new Map<number, Int32Array>();
  const behind = { value: false };
  const state = { last: 0, through: 0, failed: false, disposed: false, out: 0 };
  const lookedHere: number[] = [];
  const shown: number[] = [];
  const waited: number[] = [];
  const filledSets: number[] = [];
  const takeOpts = { yields: 0, refuse: false, cost: 0 };
  const work: ClutterAsking["work"] = {
    ask(s) {
      if (state.failed || s.length < CLUTTER_STRIP_INTS || state.out >= 2) return 0;
      const set = ++state.last;
      state.out++;
      const cells: number[] = [];
      for (let i = 0; i < s.length; i += CLUTTER_STRIP_INTS) {
        cells.push(s[i + 1] as number);
        asked.add(keyOf(s[i + 1] as number));
      }
      posted.push({ set, cells });
      strips.set(set, s.slice());
      return set;
    },
    asked: (key) => asked.has(key),
    newestFor(s) {
      let newest = 0;
      for (let i = 0; i < s.length; i += CLUTTER_STRIP_INTS) {
        for (const p of posted) if (p.set > newest && !filledSets.includes(p.set) && p.cells.includes(s[i + 1] as number)) newest = p.set;
      }
      return newest;
    },
    get last() {
      return state.last;
    },
    get through() {
      return state.failed ? state.last : state.through;
    },
    take: () => waiting.shift() ?? null,
    filled(set) {
      filledSets.push(set);
      for (const c of posted.find((p) => p.set === set)?.cells ?? []) asked.delete(keyOf(c));
    },
    get failed() {
      return state.failed;
    },
  };
  const unknown = (x: number, _z: number, isAsked: (key: number) => boolean): Int32Array =>
    stripsOf(needed(x).filter((cx) => !known.has(keyOf(cx)) && !isAsked(keyOf(cx))));
  // `ownAskMin` is 0 unless a test gives one: every ask is then posted, whatever its size, as before the minimum.
  const asking = (ahead: { x: number; z: number } | null = null, ownAskMin = 0): ClutterAsking => ({
    work,
    unknown,
    ownAskMin,
    *take(s): Slices<boolean> {
      for (let n = 0; n < takeOpts.yields; n++) {
        clock.now += takeOpts.cost;
        yield;
      }
      if (takeOpts.refuse) return false;
      for (let i = 0; i < s.length; i += CLUTTER_STRIP_INTS) known.add(keyOf(s[i + 1] as number));
      return true;
    },
    *rebuild(x): Slices {
      for (const cx of needed(x)) {
        if (known.has(keyOf(cx))) continue;
        lookedHere.push(cx);
        known.add(keyOf(cx));
      }
      yield;
      shown.push(x);
    },
    ahead,
    behind,
    now: () => clock.now,
    disposed: () => state.disposed,
    waited: (ms) => waited.push(ms),
  });
  /** The worker answers set `set`: its answer reaches the page. */
  const answer = (set: number): void => {
    state.through = Math.max(state.through, set);
    state.out--;
    waiting.push({ strips: strips.get(set) as Int32Array, answer: { set } as unknown as ClutterAnswer });
  };
  return { clock, behind, known, posted, state, lookedHere, shown, waited, asking, answer, work, filledSets, takeOpts, isAsked: (cx: number) => asked.has(keyOf(cx)) };
}

/** A scheduler on the world's clock, and a frame of it. */
function scheduler(clock: { now: number }) {
  const jobs = createSyncJobs(() => clock.now);
  const frame = (): void => {
    clock.now += 1000 / 60;
    jobs.run();
  };
  return { jobs, frame };
}

describe("the clutter's rebuild that asks the worker and waits", () => {
  it("does not wait when the answer is in at once: the page looks nothing up", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    // The first slice posts the ask; the answer is in before the next frame.
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    expect(w.posted).toEqual([{ set: 1, cells: [10, 11, 12] }]);
    w.answer(1);
    frame();
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([]);
    expect(jobs.pending(owner)).toBe(false);
  });

  it("an answer in before the job begins is taken without a wait", () => {
    const w = world();
    // The cells are asked and answered already by an earlier set; nothing is lacking beyond them.
    w.work.ask(stripsOf(needed(1)));
    w.answer(1);
    const job = askThenRebuild(w.asking(), 1, 0);
    const steps: (number | void)[] = [];
    for (let s = job.next(); s.done !== true; s = job.next()) steps.push(s.value);
    expect(steps).not.toContain(SLICE_WAITS);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([]);
  });

  it("frames spent waiting cost no slice, and nothing is shown until the rebuild ends", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    frame();
    expect(jobs.last.waits).toBe(1);
    frame();
    expect(jobs.last.waits).toBe(1);
    expect(jobs.last.slices).toBe(0);
    expect(w.shown).toEqual([]);
    w.answer(1);
    frame();
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([]);
    expect(w.waited).toHaveLength(1);
    expect(w.waited[0]).toBeGreaterThan(0);
  });

  it("goes on at once when the client fails while it waits", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    frame();
    expect(w.shown).toEqual([]);
    w.state.failed = true;
    frame();
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
  });

  it("rebuilds without asking when the client has failed already", () => {
    const w = world();
    w.state.failed = true;
    const job = askThenRebuild(w.asking(), 1, 0);
    for (let s = job.next(); s.done !== true; s = job.next()) expect(s.value).not.toBe(SLICE_WAITS);
    expect(w.posted).toEqual([]);
    expect(w.shown).toEqual([1]);
  });

  it("goes on after CLUTTER_WAIT_MS without an answer, and the late answer is taken by the next job", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    for (let n = 0; n < 30 && w.shown.length === 0; n++) frame();
    expect(w.clock.now).toBeGreaterThanOrEqual(CLUTTER_WAIT_MS);
    expect(w.clock.now).toBeLessThan(CLUTTER_WAIT_MS + 100);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
    // The answer comes late: the next job fills it, and the cells it names are remembered already, so nothing is replaced.
    w.answer(1);
    jobs.begin(owner, askThenRebuild(w.asking(), 2, 0), false, "clutter");
    frame();
    expect(w.known.has(keyOf(10))).toBe(true);
    expect(w.filledSets).toContain(1);
    expect(w.isAsked(10)).toBe(false);
    expect(w.posted.map((p) => p.set)).toEqual([1, 2]);
    // The late answer had come before the job began, so the clutter was not behind: the job asked and waited.
    expect(w.lookedHere).toEqual([10, 11, 12]);
  });

  it("holds a newer crossing behind the job that waits, and runs it after", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    frame();
    jobs.begin(owner, askThenRebuild(w.asking(), 2, 0), false, "clutter");
    frame();
    expect(w.shown).toEqual([]);
    w.answer(1);
    frame();
    expect(w.shown).toEqual([1]);
    frame();
    w.answer(2);
    frame();
    frame();
    expect(w.shown).toEqual([1, 2]);
  });

  it("does not rebuild when the meshes go while it waits", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    frame();
    w.state.disposed = true;
    w.answer(1);
    frame();
    frame();
    expect(w.shown).toEqual([]);
    expect(jobs.pending(owner)).toBe(false);
  });

  it("asks for the next crossing too, and the job after asks nothing for its own cells", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking({ x: 2, z: 0 }), 1, 0), false, "clutter");
    frame();
    expect(w.posted).toEqual([{ set: 1, cells: [10, 11, 12] }, { set: 2, cells: [20, 21, 22] }]);
    // Only its own set is waited for.
    w.answer(1);
    frame();
    expect(w.shown).toEqual([1]);
    w.answer(2);
    jobs.begin(owner, askThenRebuild(w.asking(), 2, 0), false, "clutter");
    frame();
    expect(w.posted).toHaveLength(2);
    expect(w.shown).toEqual([1, 2]);
    expect(w.lookedHere).toEqual([]);
  });

  it("with two sets out that do not name its cells, its ask is refused, it does not wait, and rebuilds in the frame it begins", () => {
    const w = world();
    w.work.ask(stripsOf([90]));
    w.work.ask(stripsOf([91]));
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    expect(w.posted).toHaveLength(2);
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
    expect(w.clock.now).toBeLessThan(CLUTTER_WAIT_MS);
    // A refusal is not the worker being behind.
    expect(w.behind.value).toBe(false);
  });

  it("with two sets out that name its cells, its own ask is empty, it waits for them, and goes on at the bound", () => {
    const w = world();
    w.work.ask(stripsOf([10, 11]));
    w.work.ask(stripsOf([12]));
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    expect(w.posted).toHaveLength(2);
    expect(w.shown).toEqual([]);
    for (let n = 0; n < 30 && w.shown.length === 0; n++) frame();
    expect(w.clock.now).toBeGreaterThanOrEqual(CLUTTER_WAIT_MS);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
    expect(w.behind.value).toBe(true);
  });

  it("with two sets out that name its cells, goes on as soon as what is out is answered", () => {
    const w = world();
    w.work.ask(stripsOf([10, 11]));
    w.work.ask(stripsOf([12]));
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    frame();
    expect(w.shown).toEqual([]);
    w.answer(1);
    w.answer(2);
    frame();
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([]);
    expect(w.behind.value).toBe(false);
  });

  it("a wait that ends at the bound sets behind; the next job asks and rebuilds without waiting; one with nothing lacking clears it; the one after waits again", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    for (let n = 0; n < 30 && w.shown.length === 0; n++) frame();
    expect(w.shown).toEqual([1]);
    expect(w.behind.value).toBe(true);
    // The next job, at another place, asks for its cells and does not wait.
    jobs.begin(owner, askThenRebuild(w.asking(), 2, 0), false, "clutter");
    frame();
    expect(w.posted.map((p) => p.set)).toEqual([1, 2]);
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1, 2]);
    expect(w.behind.value).toBe(true);
    // A job that begins with nothing lacking: the worker has caught up.
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    expect(w.shown).toEqual([1, 2, 1]);
    expect(w.behind.value).toBe(false);
    // And the job after waits again when it must (the late answers have come, so its ask is not refused).
    w.answer(1);
    w.answer(2);
    jobs.begin(owner, askThenRebuild(w.asking(), 3, 0), false, "clutter");
    frame();
    frame();
    expect(w.shown).toEqual([1, 2, 1]);
    expect(jobs.last.waits).toBe(1);
    w.answer(3);
    frame();
    expect(w.shown).toEqual([1, 2, 1, 3]);
    expect(w.behind.value).toBe(false);
  });

  it("after a bound, a late answer arrives: the next job, with a cell never asked, is not behind, asks and waits, and ends on its answer", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    for (let n = 0; n < 30 && w.shown.length === 0; n++) frame();
    expect(w.behind.value).toBe(true);
    w.answer(1);
    jobs.begin(owner, askThenRebuild(w.asking(), 2, 0), false, "clutter");
    frame();
    expect(w.behind.value).toBe(false);
    expect(w.posted.map((p) => p.set)).toEqual([1, 2]);
    frame();
    expect(jobs.last.waits).toBe(1);
    expect(w.shown).toEqual([1]);
    w.answer(2);
    frame();
    expect(w.shown).toEqual([1, 2]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
    expect(w.behind.value).toBe(false);
  });

  it("after a bound, with a request still unanswered when the next job begins, that job is still behind and does not wait", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    for (let n = 0; n < 30 && w.shown.length === 0; n++) frame();
    expect(w.behind.value).toBe(true);
    jobs.begin(owner, askThenRebuild(w.asking(), 2, 0), false, "clutter");
    frame();
    expect(w.behind.value).toBe(true);
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1, 2]);
  });

  it("askAhead asks only for cells not asked already", () => {
    const w = world();
    askAhead(w.asking(), 2, 0);
    askAhead(w.asking(), 2, 0);
    expect(w.posted).toEqual([{ set: 1, cells: [20, 21, 22] }]);
  });

  it("never waits on a path run to its end: the shell's rebuild is not the scheduled one", () => {
    const w = world();
    const scheduledCalls: number[] = [];
    const rebuilt: number[] = [];
    const clock = { now: 0 };
    const jobs = createSyncJobs(() => clock.now);
    const rebuilds = createRebuilds({
      name: "clutter",
      cell: 3,
      origin: cellOrigin(3),
      *rebuild(x): Slices {
        rebuilt.push(x);
        yield;
      },
      *scheduled(x, z): Slices {
        scheduledCalls.push(x);
        yield* askThenRebuild(w.asking(), 1, z);
      },
      jobs,
    });
    // A first build runs `rebuild`, which has no wait to throw on.
    expect(rebuilds.update(2.9, 0)).toBe("now");
    expect(rebuilt).toEqual([2.9]);
    expect(scheduledCalls).toEqual([]);
  });

  it("a later job whose answer has arrived runs the same frame and waits no frame", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    w.work.ask(stripsOf(needed(1)));
    w.answer(1);
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([]);
  });

  it("releases an answer taken when the job is cancelled while the take is suspended", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    const owner = {};
    w.takeOpts.yields = 5;
    // Each slice of the take spends the frame's share, so the job is suspended inside it when the frame ends.
    w.takeOpts.cost = 50;
    jobs.begin(owner, askThenRebuild(w.asking(), 1, 0), false, "clutter");
    frame();
    w.answer(1);
    frame();
    expect(w.filledSets).toEqual([]);
    jobs.cancel(owner);
    expect(w.filledSets).toEqual([1]);
    expect(w.isAsked(10)).toBe(false);
  });
});

describe("the idle work that fills and asks ahead", () => {
  it("fills a taken answer whole in one step, however sliced the take is", () => {
    const w = world();
    w.takeOpts.yields = 3;
    w.work.ask(stripsOf(needed(1)));
    w.answer(1);
    const job = fillThenAskAhead(w.asking(), 0, 0, null);
    // The one step filled it and released it; the yield after it holds nothing.
    expect(job.next().done).toBe(false);
    expect(w.filledSets).toEqual([1]);
    expect(w.known.has(keyOf(10))).toBe(true);
    expect(job.next().done).toBe(true);
  });

  it("fills answers in arrival order with a yield between, then asks ahead once", () => {
    const w = world();
    w.work.ask(stripsOf(needed(1)));
    w.work.ask(stripsOf(needed(3)));
    w.answer(1);
    w.answer(2);
    const job = fillThenAskAhead(w.asking(), 0, 0, { x: 2, z: 0 });
    expect(job.next().done).toBe(false);
    expect(w.filledSets).toEqual([1]);
    expect(w.posted).toHaveLength(2);
    expect(job.next().done).toBe(false);
    expect(w.filledSets).toEqual([1, 2]);
    expect(w.posted).toHaveLength(2);
    expect(job.next().done).toBe(true);
    expect(w.posted.map((p) => p.cells)).toEqual([[10, 11, 12], [30, 31, 32], [20, 21, 22]]);
  });

  it("does nothing with nothing arrived and no look-ahead", () => {
    const w = world();
    const job = fillThenAskAhead(w.asking(), 0, 0, null);
    expect(job.next().done).toBe(true);
    expect(w.posted).toEqual([]);
    expect(w.filledSets).toEqual([]);
  });

  it("releases a refused answer all the same", () => {
    const w = world();
    w.takeOpts.refuse = true;
    w.work.ask(stripsOf(needed(1)));
    w.answer(1);
    const job = fillThenAskAhead(w.asking(), 0, 0, null);
    job.next();
    expect(w.filledSets).toEqual([1]);
    expect(w.known.size).toBe(0);
  });
});

describe("clutterLead", () => {
  const crossing = { x: 3.001, z: 0 };
  it("is the crossing at a standstill, at a walk and at 2 m/s, then grows with speed up to the cap", () => {
    expect(CLUTTER_LEAD_S).toBe(0.4);
    expect(CLUTTER_LEAD_MAX_M).toBe(16);
    expect(clutterLead(1, 0, 1, 0, 0, crossing)).toBe(crossing);
    expect(clutterLead(1, 0, 1, 0, 2, crossing)).toBe(crossing);
    expect(clutterLead(1, 0, 1, 0, Number.NaN, crossing)).toBe(crossing);
    expect(clutterLead(0, 0, 1, 0, 15, crossing)).toEqual({ x: 6, z: 0 });
    expect(clutterLead(0, 0, 1, 0, 30, crossing)).toEqual({ x: 12, z: 0 });
    expect(clutterLead(0, 0, 1, 0, 60, crossing)).toEqual({ x: 16, z: 0 });
  });

  it("moves along the heading, whichever way it points", () => {
    expect(clutterLead(10, 20, 0, -1, 30, null)).toEqual({ x: 10, z: 8 });
    const p = clutterLead(0, 0, 0.6, 0.8, 30, { x: 0.1, z: 0.1 }) as { x: number; z: number };
    expect(p.x).toBeCloseTo(7.2, 9);
    expect(p.z).toBeCloseTo(9.6, 9);
  });

  it("is null with no heading and no crossing, and the crossing with no heading", () => {
    expect(clutterLead(1, 1, 0, 0, 30, null)).toBeNull();
    expect(clutterLead(1, 1, 0, 0, 30, crossing)).toBe(crossing);
  });
});

describe("a job waits only for a set that holds a cell it lacks", () => {
  it("with its cells in no set out while an unrelated one is out, does not wait", () => {
    const w = world();
    w.work.ask(stripsOf([90]));
    // Its cells are reported asked, but no set out holds them: nothing out could bring them.
    const asking = { ...w.asking(), work: { ...w.work, asked: () => true } } as ClutterAsking;
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(asking, 1, 0), false, "clutter");
    frame();
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
  });

  it("waits for an older set that holds its cells, though a newer look-ahead set is out and unanswered", () => {
    const w = world();
    w.work.ask(stripsOf(needed(1)));
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking({ x: 2, z: 0 }), 1, 0), false, "clutter");
    frame();
    expect(w.posted.map((p) => p.set)).toEqual([1, 2]);
    frame();
    expect(jobs.last.waits).toBe(1);
    // Answered the older set, which holds its cells: the newer, unanswered look-ahead is not waited for.
    w.answer(1);
    frame();
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([]);
  });

  it("after a turn, asks its own cells first and waits for that request only, though a look-ahead request is also out", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking({ x: 5, z: 0 }), 3, 0), false, "clutter");
    frame();
    // Its own set first, then the look-ahead's, which holds none of its cells.
    expect(w.posted).toEqual([{ set: 1, cells: [30, 31, 32] }, { set: 2, cells: [50, 51, 52] }]);
    frame();
    expect(jobs.last.waits).toBe(1);
    w.answer(1);
    frame();
    expect(w.shown).toEqual([3]);
    expect(w.lookedHere).toEqual([]);
    expect(w.isAsked(50)).toBe(true);
  });
});

describe("a job whose own ask posted does not look for the newest set among its lacking cells", () => {
  it("waits for its own set without asking newestFor", () => {
    const w = world();
    let asks = 0;
    const counting = Object.create(w.work, {
      newestFor: {
        value: () => {
          asks++;
          return 0;
        },
      },
    }) as ClutterAsking["work"];
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild({ ...w.asking({ x: 5, z: 0 }), work: counting }, 3, 0), false, "clutter");
    frame();
    expect(w.posted[0]).toEqual({ set: 1, cells: [30, 31, 32] });
    frame();
    expect(jobs.last.waits).toBe(1);
    w.answer(1);
    frame();
    expect(w.shown).toEqual([3]);
    expect(asks).toBe(0);
  });
});

describe("a job's own ask under the minimum is not posted and not waited for", () => {
  it("is 64 cells", () => {
    expect(CLUTTER_OWN_ASK_MIN).toBe(64);
  });

  it("posts nothing for three cells, does not wait, and the rebuild looks them up", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking(null, CLUTTER_OWN_ASK_MIN), 1, 0), false, "clutter");
    frame();
    expect(w.posted).toEqual([]);
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
    expect(w.waited).toEqual([]);
    expect(w.behind.value).toBe(false);
  });

  it("still asks ahead, and the look-ahead's set is not waited for", () => {
    const w = world();
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking({ x: 2, z: 0 }, CLUTTER_OWN_ASK_MIN), 1, 0), false, "clutter");
    frame();
    expect(w.posted).toEqual([{ set: 1, cells: [20, 21, 22] }]);
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
  });

  it("waits for an older set that holds one of the cells it lacks, and only until that set is answered", () => {
    const w = world();
    w.work.ask(stripsOf([11]));
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking(null, CLUTTER_OWN_ASK_MIN), 1, 0), false, "clutter");
    frame();
    frame();
    expect(jobs.last.waits).toBe(1);
    expect(w.shown).toEqual([]);
    // Its own two cells (10 and 12) were not posted: the older set is the only one out.
    expect(w.posted).toEqual([{ set: 1, cells: [11] }]);
    w.answer(1);
    frame();
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 12]);
    expect(w.posted).toHaveLength(1);
  });

  it("does not wait for a newer set out that holds none of the cells it lacks", () => {
    const w = world();
    w.work.ask(stripsOf([90]));
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(w.asking({ x: 2, z: 0 }, CLUTTER_OWN_ASK_MIN), 1, 0), false, "clutter");
    frame();
    expect(w.posted.map((p) => p.set)).toEqual([1, 2]);
    expect(jobs.last.waits).toBe(0);
    expect(w.shown).toEqual([1]);
    expect(w.lookedHere).toEqual([10, 11, 12]);
  });

  /** A job that lacks the cells of `rects` (`x0, x1, z0, z1` each, class 0) as its own ask, and looks them up itself where it is not posted. */
  function rectsJob(rects: number[][], min: number) {
    const w = world();
    let known = false;
    const strips = Int32Array.from(rects.flatMap(([x0, x1, z0, z1]) => [0, x0, x1, z0, z1] as number[]));
    const base = w.asking(null, min);
    const asking: ClutterAsking = {
      ...base,
      // Lacking until it is looked up; once asked it is not lacking-and-unasked any more.
      unknown: (_x, _z, isAsked) => (known || isAsked(keyOf(rects[0]?.[0] as number)) ? new Int32Array(0) : strips),
      *take(): Slices<boolean> {
        known = true;
        return true;
      },
      *rebuild(): Slices {
        known = true;
        yield;
        w.shown.push(1);
      },
    };
    const { jobs, frame } = scheduler(w.clock);
    jobs.begin({}, askThenRebuild(asking, 1, 0), false, "clutter");
    frame();
    return { w, jobs };
  }

  it("counts the cells the strips name, not the strips: 63 in one strip is not posted, 64 is", () => {
    const sixtyThree = rectsJob([[0, 6, 0, 8]], CLUTTER_OWN_ASK_MIN);
    expect(sixtyThree.w.posted).toEqual([]);
    expect(sixtyThree.jobs.last.waits).toBe(0);
    expect(sixtyThree.w.shown).toEqual([1]);
    const sixtyFour = rectsJob([[0, 7, 0, 7]], CLUTTER_OWN_ASK_MIN);
    expect(sixtyFour.w.posted).toEqual([{ set: 1, cells: [0] }]);
    sixtyFour.w.behind.value = false;
  });

  it("counts the cells of every strip: two strips of 30 are not posted, two of 32 are", () => {
    const sixty = rectsJob([[0, 29, 0, 0], [100, 129, 0, 0]], CLUTTER_OWN_ASK_MIN);
    expect(sixty.w.posted).toEqual([]);
    expect(sixty.jobs.last.waits).toBe(0);
    const sixtyFour = rectsJob([[0, 31, 0, 0], [100, 131, 0, 0]], CLUTTER_OWN_ASK_MIN);
    expect(sixtyFour.w.posted).toHaveLength(1);
  });

  it("waits for its own set at 64 cells, as it did before the minimum", () => {
    const { w, jobs } = rectsJob([[0, 7, 0, 7]], CLUTTER_OWN_ASK_MIN);
    expect(w.shown).toEqual([]);
    expect(jobs.last.waits).toBe(1);
  });

  it("a minimum of 0 posts an ask of any size", () => {
    const { w } = rectsJob([[0, 0, 0, 0]], 0);
    expect(w.posted).toEqual([{ set: 1, cells: [0] }]);
  });
});

describe("the look-ahead at a steady 30 m/s", () => {
  // The worker's answer comes 9 frames (150 ms) after the ask: longer than a crossing (3 m at 0.5 m a frame is 6 frames,
  // 100 ms), shorter than the 12 m lead (four crossings, 400 ms). Asking only one crossing ahead would wait for each
  // crossing's cells; asking 12 m ahead does not.
  const ANSWER_FRAMES = 9;
  it("after the first job no job waits, and no cell is asked twice", () => {
    const clock = { now: 0 };
    const jobs = createSyncJobs(() => clock.now);
    let frameNo = 0;
    const known = new Set<number>();
    const askedKeys = new Set<number>();
    const everAsked: number[] = [];
    type Out = { set: number; strips: Int32Array; due: number; cells: number[] };
    const live: Out[] = [];
    const arrived: Out[] = [];
    const out: Out[] = [];
    let last = 0;
    let through = 0;
    const cellsAt = (x: number): number[] => {
      const base = Math.floor(x);
      return [base - 1, base, base + 1, base + 2, base + 3, base + 4];
    };
    const work: ClutterAsking["work"] = {
      ask(strips) {
        if (strips.length < CLUTTER_STRIP_INTS || out.length >= 2) return 0;
        const cells: number[] = [];
        for (let i = 0; i < strips.length; i += CLUTTER_STRIP_INTS) cells.push(strips[i + 1] as number);
        const o = { set: ++last, strips: strips.slice(), due: frameNo + ANSWER_FRAMES, cells };
        live.push(o);
        out.push(o);
        for (const c of cells) {
          askedKeys.add(keyOf(c));
          everAsked.push(c);
        }
        return o.set;
      },
      asked: (key) => askedKeys.has(key),
      newestFor(strips) {
        let newest = 0;
        for (let i = 0; i < strips.length; i += CLUTTER_STRIP_INTS) {
          for (const o of live) if (o.set > newest && o.cells.includes(strips[i + 1] as number)) newest = o.set;
        }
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
        return o === undefined ? null : { strips: o.strips, answer: { set: o.set } as unknown as ClutterAnswer };
      },
      filled(set) {
        const at = live.findIndex((o) => o.set === set);
        if (at < 0) return;
        for (const c of live[at]?.cells ?? []) askedKeys.delete(keyOf(c));
        live.splice(at, 1);
      },
      failed: false,
    };
    const unknown = (x: number, _z: number, isAsked: (key: number) => boolean): Int32Array =>
      stripsOf(cellsAt(x).filter((c) => !known.has(keyOf(c)) && !isAsked(keyOf(c))));
    const behind = { value: false };
    const base = (): Pick<ClutterAsking, "work" | "unknown" | "take"> => ({
      work,
      unknown,
      *take(strips): Slices<boolean> {
        for (let i = 0; i < strips.length; i += CLUTTER_STRIP_INTS) known.add(keyOf(strips[i + 1] as number));
        return true;
      },
    });
    const next = new Float64Array(2);
    const lead = (x: number, z: number, hx: number, hz: number, speed: number) =>
      clutterLead(x, z, hx, hz, speed, nextCrossing(x, z, hx, hz, 3, next) ? { x: next[0] as number, z: next[1] as number } : null);
    const looked: number[] = [];
    function* rebuild(x: number): Slices {
      for (const c of cellsAt(x)) {
        if (known.has(keyOf(c))) continue;
        looked.push(c);
        known.add(keyOf(c));
      }
      yield;
    }
    const rebuilds = createRebuilds({
      name: "clutter",
      cell: 3,
      origin: cellOrigin(3),
      rebuild,
      *scheduled(x, z, hx, hz, speed): Slices {
        yield* askThenRebuild({ ...base(), ownAskMin: 0, rebuild, ahead: lead(x, z, hx, hz, speed), behind, now: () => clock.now, disposed: () => false }, x, z);
      },
      ahead: (x, z, hx, hz, speed) => fillThenAskAhead(base(), x, z, lead(x, z, hx, hz, speed)),
      jobs,
    });
    let x = 0;
    let waitsAfterFirst = 0;
    let jobsRun = 0;
    let lookedAtWarm = 0;
    for (let n = 0; n < 240; n++) {
      frameNo++;
      for (const o of [...out]) {
        if (o.due <= frameNo) {
          out.splice(out.indexOf(o), 1);
          through = Math.max(through, o.set);
          arrived.push(o);
        }
      }
      x += 0.5;
      rebuilds.update(x, 0);
      clock.now += 1000 / 60;
      jobs.run();
      if (n === 0) lookedAtWarm = looked.length;
      if (n > 40) {
        waitsAfterFirst += jobs.last.waits;
        jobsRun++;
      }
    }
    expect(jobsRun).toBeGreaterThan(100);
    expect(waitsAfterFirst).toBe(0);
    // Only the first job (frame 0) looked up cells itself: nothing was asked yet, and its own ask was answered after the
    // job's wait. Every later job, the first waiting ones included (frames 5 to 28, while the look-ahead catches up with
    // the 9 frame latency), found its cells in memory or got them from the worker; none looked one up.
    expect(looked.length).toBe(lookedAtWarm);
    expect(everAsked.length).toBe(new Set(everAsked).size);
    // The look-ahead got ahead of the view: the cells asked reach well past the view's own.
    expect(Math.max(...everAsked)).toBeGreaterThan(x + 8);
  });
});
