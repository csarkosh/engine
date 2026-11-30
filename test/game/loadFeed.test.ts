import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { startSession, type StartupTier } from "../../src/game/frameProbe.js";
import type { LoadProgress } from "../../src/game/loadProgress.js";
import { adapterName, gameHook, loadFeedFor, type LoadFeed, type LoadWatched } from "../../src/game/loadReadout.js";
import { readyRow } from "../../src/game/loadTimes.js";

/**
 * What an opening hears of the load it plays over (`loadReadout.ts`): the tier as soon as it is decided, the
 * pipelines the session's renderer makes and the milliseconds they took, and the world's parts against a total
 * fixed at the build's start. A page with no opening, or an opening that shows no readout, is left as it was.
 */

const shell = readFileSync(new URL("../../src/shell.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../src/app.ts", import.meta.url), "utf8");

const FACTS = { adapter: "apple metal-3 apple m2", engineVersion: "0.2.51" };

/**
 * A renderer as the feed watches one: its compiles and its frames told by hand, its parts and its compile time set.
 * `saysParts` gives it a game's side that says its parts in all (`RenderSide.parts`), null until `said` is set.
 */
function fakeRenderer(saysParts = false): {
  renderer: LoadWatched;
  compile(made: number): void;
  frame(): void;
  stand(): Promise<void>;
  waiting: { now: number };
  said: { now: number | null };
  ms: { now: number };
  listening(): { compiles: number; frames: number };
} {
  const compiles = new Set<(made: number) => void>();
  const frames = new Set<() => void>();
  const waiting = { now: 0 };
  const said: { now: number | null } = { now: null };
  const ms = { now: 0 };
  let stood!: (yes: boolean) => void;
  const whenMade = new Promise<boolean>((resolve) => (stood = resolve));
  return {
    renderer: {
      onShaderCompiled(fn) {
        compiles.add(fn);
        return () => void compiles.delete(fn);
      },
      onFrameEnd(fn) {
        frames.add(fn);
        return () => void frames.delete(fn);
      },
      whenMade,
      partsWaiting: () => waiting.now,
      compileMs: () => ms.now,
      ...(saysParts ? { partsTotal: () => said.now } : {}),
    },
    compile: (made) => {
      for (const fn of [...compiles]) fn(made);
    },
    frame: () => {
      for (const fn of [...frames]) fn();
    },
    stand: async () => {
      stood(true);
      await whenMade;
      await turn();
    },
    waiting,
    said,
    ms,
    listening: () => ({ compiles: compiles.size, frames: frames.size }),
  };
}

/** A progress model that records what it is told. */
function recorded(): { progress: LoadProgress; told: string[] } {
  const told: string[] = [];
  return {
    told,
    progress: {
      total: (stage, n) => void told.push(`total ${stage} ${n}`),
      start: (stage, id) => void told.push(`start ${stage} ${id}`),
      bytes: (stage, id, loaded) => void told.push(`bytes ${stage} ${id} ${loaded}`),
      done: (stage, id) => void told.push(`done ${stage} ${id}`),
      gate: () => void told.push("gate"),
      view: () => ({ bar: 0.5, lines: ["x"], ready: false }),
    },
  };
}

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A feed for an opening that shows a readout, and the feed it was handed. */
function feedFor(): { source: NonNullable<ReturnType<typeof loadFeedFor>>; feed: LoadFeed } {
  let feed: LoadFeed | null = null;
  const source = loadFeedFor({ readout: (f) => (feed = f) }, FACTS.adapter, FACTS.engineVersion);
  if (source === null || feed === null) throw new Error("no feed");
  return { source, feed };
}

describe("what an opening hears of its load", () => {
  it("tells the opening the tier as soon as it is decided, before the engine starts", async () => {
    // The shell tells it in the decision's own `.then`, before the start goes on to the opening's first wait.
    const decision = shell.indexOf("        ).then((decided) => {");
    const heard = shell.indexOf("          gameHook(() => opening?.tierDecided?.(decided.tier));");
    expect(decision).toBeGreaterThan(0);
    expect(heard).toBeGreaterThan(decision);
    expect(heard).toBeLessThan(shell.indexOf("opening.beforeEngine()"));
    expect(shell.match(/\.tierDecided\?\.\(/g)).toHaveLength(1);
    // And the start runs the decision's `.then` to its end before the opening's first wait.
    const order: string[] = [];
    const opening = {
      tierDecided: (tier: string) => void order.push(`tier ${tier}`),
      beforeEngine: () => (order.push("beforeEngine"), Promise.resolve()),
      beforeBuild: () => (order.push("beforeBuild"), Promise.resolve()),
    };
    const decided: StartupTier = { tier: "medium", source: "auto", cls: "integrated-modern" };
    await startSession<string>({
      signals: Promise.resolve({} as never),
      current: () => true,
      showLoading: () => ({ dispose: () => undefined }),
      decide: () =>
        Promise.resolve(decided).then((d) => {
          opening.tierDecided(d.tier);
          return d;
        }),
      before: () => opening.beforeEngine(),
      beforeBuild: () => opening.beforeBuild(),
      engine: () => (order.push("engine"), Promise.resolve("engine")),
      discard: () => undefined,
      build: () => void order.push("build"),
      fail: (error) => {
        throw error;
      },
    });
    expect(order).toEqual(["tier medium", "beforeEngine", "engine", "beforeBuild", "build"]);
  });

  it("counts the pipelines the load makes", async () => {
    const { source, feed } = feedFor();
    const fake = fakeRenderer();
    let settle!: () => void;
    const ready = new Promise<void>((resolve) => (settle = resolve));
    source.watch(fake.renderer, ready);
    const made: number[] = [];
    const settled: number[] = [];
    feed.compiled((n) => made.push(n));
    feed.compileSettled((ms) => settled.push(ms));
    fake.compile(3);
    fake.compile(5);
    // A count that does not rise tells nothing.
    fake.compile(5);
    fake.compile(9);
    expect(made).toEqual([3, 5, 9]);
    expect(settled).toEqual([]);
    fake.ms.now = 2140;
    settle();
    await turn();
    // Once the load's pipelines have settled, the time they took, once, and nothing more is listened to.
    expect(settled).toEqual([2140]);
    expect(fake.listening().compiles).toBe(0);
    fake.compile(12);
    expect(made).toEqual([3, 5, 9]);
    // A listener that comes late is told where the count stands.
    const late: number[] = [];
    feed.compiled((n) => late.push(n));
    feed.compileSettled((ms) => late.push(ms));
    expect(late).toEqual([9, 2140]);
    expect(feed.adapter).toBe(FACTS.adapter);
    expect(feed.engineVersion).toBe(FACTS.engineVersion);
  });

  it("counts the world's parts against a total fixed at the build's start", async () => {
    const { source, feed } = feedFor();
    const inner = recorded();
    const progress = source.tap(inner.progress);
    const built: [number, number][] = [];
    feed.built((done, total) => built.push([done, total]));
    // The build: the trail and the level check, then the world stage's total, as `app.ts` tells them.
    progress.done("world", "trail");
    progress.done("world", "check");
    progress.total("world", 11);
    const fake = fakeRenderer();
    let settle!: () => void;
    const ready = new Promise<void>((resolve) => (settle = resolve));
    source.watch(fake.renderer, ready);
    // Nothing is told before the renderer stands and the town's parts are read.
    expect(built).toEqual([]);
    fake.waiting.now = 3;
    await fake.stand();
    expect(built).toEqual([[2, 14]]);
    progress.start("world", "ring0");
    progress.done("world", "ring0");
    // Told again for an item already done: counted once.
    progress.done("world", "ring0");
    // The town finds more to make than it said at first: the total stands, and nothing it made counts until it is under it.
    fake.waiting.now = 40;
    fake.frame();
    fake.waiting.now = 2;
    fake.frame();
    fake.frame();
    fake.waiting.now = 0;
    fake.frame();
    for (let ring = 1; ring < 8; ring++) progress.done("world", `ring${ring}`);
    progress.done("world", "bakes");
    expect(built.every(([, total]) => total === 14)).toBe(true);
    expect(built.map(([done]) => done)).toEqual([2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    // Done, the frames are no longer read.
    expect(fake.listening().frames).toBe(0);
    settle();
    await turn();
    expect(built.at(-1)).toEqual([14, 14]);
    // Everything went on to the bar as it came.
    expect(inner.told).toEqual([
      "done world trail", "done world check", "total world 11", "start world ring0", "done world ring0", "done world ring0",
      ...Array.from({ length: 7 }, (_, i) => `done world ring${i + 1}`), "done world bakes",
    ]);
    expect(progress.view()).toEqual({ bar: 0.5, lines: ["x"], ready: false });
  });

  it("waits for a side that says its parts to know them, and fixes the total then", async () => {
    const { source, feed } = feedFor();
    const progress = source.tap(recorded().progress);
    const built: [number, number][] = [];
    feed.built((done, total) => built.push([done, total]));
    progress.done("world", "trail");
    progress.done("world", "check");
    progress.total("world", 6);
    const fake = fakeRenderer(true);
    source.watch(fake.renderer, new Promise<void>(() => undefined));
    // The town has begun and does not know its cells yet: nothing is told, however the world goes on.
    fake.waiting.now = 1;
    await fake.stand();
    fake.frame();
    progress.done("world", "ring0");
    fake.frame();
    expect(built).toEqual([]);
    expect(fake.listening().frames).toBe(1);
    // Its layout lands: 30 parts in all, every one still to make. The total is fixed now, with the world's 6.
    fake.said.now = 30;
    fake.waiting.now = 30;
    fake.frame();
    expect(built).toEqual([[3, 36]]);
    fake.waiting.now = 12;
    fake.frame();
    // What the side says after that moves nothing: the total stands.
    fake.said.now = 45;
    fake.waiting.now = 0;
    fake.frame();
    expect(fake.listening().frames).toBe(0);
    for (const id of ["ring1", "ring2", "bakes"]) progress.done("world", id);
    expect(built).toEqual([[3, 36], [21, 36], [33, 36], [34, 36], [35, 36], [36, 36]]);
  });

  it("fixes a total the side never said when the world is in, with none of its parts", async () => {
    const { source, feed } = feedFor();
    const progress = source.tap(recorded().progress);
    const built: [number, number][] = [];
    feed.built((done, total) => built.push([done, total]));
    progress.total("world", 4);
    const fake = fakeRenderer(true);
    let settle!: () => void;
    source.watch(fake.renderer, new Promise<void>((resolve) => (settle = resolve)));
    fake.waiting.now = 2;
    await fake.stand();
    fake.frame();
    expect(built).toEqual([]);
    settle();
    await turn();
    expect(built).toEqual([[4, 4]]);
    expect(fake.listening()).toEqual({ compiles: 0, frames: 0 });
  });

  it("takes a renderer without the counts for one with none to make, and its compiles for none", async () => {
    const { source, feed } = feedFor();
    source.tap(recorded().progress).total("world", 2);
    const { renderer } = fakeRenderer();
    const bare: LoadWatched = { onShaderCompiled: renderer.onShaderCompiled, onFrameEnd: renderer.onFrameEnd };
    let settle!: () => void;
    source.watch(bare, new Promise<void>((resolve) => (settle = resolve)));
    const told: string[] = [];
    feed.built((done, total) => told.push(`built ${done} of ${total}`));
    feed.compileSettled((ms) => told.push(`settled ${ms}`));
    expect(told).toEqual(["built 0 of 2"]);
    settle();
    await turn();
    expect(told).toEqual(["built 0 of 2", "built 2 of 2", "settled 0"]);
  });

  it("finishes the world's parts when the world is in, whatever the town still said", async () => {
    const { source, feed } = feedFor();
    const progress = source.tap(recorded().progress);
    const built: [number, number][] = [];
    feed.built((done, total) => built.push([done, total]));
    progress.total("world", 4);
    const fake = fakeRenderer();
    let settle!: () => void;
    source.watch(fake.renderer, new Promise<void>((resolve) => (settle = resolve)));
    fake.waiting.now = 1;
    await fake.stand();
    expect(built).toEqual([[0, 5]]);
    settle();
    await turn();
    expect(built).toEqual([[0, 5], [5, 5]]);
    expect(fake.listening()).toEqual({ compiles: 0, frames: 0 });
  });

  it("carries the load on past a game's hook that throws", async () => {
    // An opening whose `readout` throws still has its feed made, tapped and watched.
    const source = loadFeedFor(
      {
        readout: () => {
          throw new Error("the game's own");
        },
      },
      FACTS.adapter,
      FACTS.engineVersion,
    );
    expect(source).not.toBeNull();
    const { source: fed, feed } = feedFor();
    const fake = fakeRenderer(true);
    fake.renderer.partsTotal = () => {
      throw new Error("parts");
    };
    fake.renderer.partsWaiting = () => {
      throw new Error("waiting");
    };
    let settle!: () => void;
    fed.watch(fake.renderer, new Promise<void>((resolve) => (settle = resolve)));
    const made: number[] = [];
    const built: [number, number][] = [];
    // A listener that throws, as it is added and as it is told, stops neither the others nor the counts.
    fake.compile(2);
    feed.compiled(() => {
      throw new Error("listener");
    });
    feed.compiled((n) => made.push(n));
    feed.built(() => {
      throw new Error("listener");
    });
    feed.built((done, total) => built.push([done, total]));
    fake.compile(4);
    await fake.stand();
    settle();
    await turn();
    expect(made).toEqual([2, 4]);
    // The side that throws is taken for one that does not say, with nothing waiting: the total is fixed, and done.
    expect(built.at(-1)).toEqual([0, 0]);
    // The shell runs `tierDecided` and `told` through the same guard, and the `ready` row stands without what threw.
    expect(
      gameHook(() => {
        throw new Error("told");
      }),
    ).toBeUndefined();
    expect(gameHook(() => 3)).toBe(3);
    expect(readyRow({ ms: 1 }, gameHook((): never => { throw new Error("told"); }))).toEqual({ ms: 1 });
    expect(shell).toContain("gameHook(() => opening?.told?.())");
    expect(shell).toContain("gameHook(() => opening?.tierDecided?.(decided.tier));");
  });

  it("leaves a page with no opening exactly as it was", () => {
    // No opening, or one that shows no readout: no feed, and so nothing tapped and nothing watched.
    expect(loadFeedFor(null, FACTS.adapter, FACTS.engineVersion)).toBeNull();
    expect(loadFeedFor({}, FACTS.adapter, FACTS.engineVersion)).toBeNull();
    // The shell makes the feed in one place, taps the bar only through one, and hands the session what it made.
    expect(shell.match(/\bloadFeedFor\(/g)).toHaveLength(1);
    expect(shell).toContain("    const feeding = loadFeedFor(opening, adapterName(signals), __ENGINE_VERSION__);");
    expect(shell).toContain("    setLoadProgress(feeding === null ? timed.progress : feeding.tap(timed.progress));");
    expect(shell).toContain("      loadFeed: loadFeeding,");
    // And the session watches its renderer for the load only where it was handed a feed.
    expect(app.split("\n").filter((line) => /options\.loadFeed\b/.test(line))).toEqual(["  if (options.loadFeed != null) unsubscribe.push(options.loadFeed.watch(built, ready));"]);
  });

  it("names the adapter the tier was decided on, steadily", () => {
    const signals = { adapter: { vendor: "apple", architecture: "metal-3", device: "", description: "Apple M2", isFallbackAdapter: false }, renderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)" };
    expect(adapterName(signals)).toBe("apple metal-3 Apple M2");
    expect(adapterName(signals)).toBe(adapterName({ ...signals, adapter: { ...signals.adapter } }));
    // With no adapter read, the WebGL renderer's name; with neither, a word that says so.
    expect(adapterName({ adapter: null, renderer: "ANGLE (Intel)" })).toBe("ANGLE (Intel)");
    expect(adapterName({ adapter: null, renderer: null })).toBe("unknown");
    expect(adapterName(null)).toBe("unknown");
  });
});
