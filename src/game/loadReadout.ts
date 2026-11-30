/**
 * The loading screen's readout, as data: which steps a visit shows, in what words, and how far along it is.
 *
 * Only work this visit really does is shown: a download with nothing to fetch, graphics that came from the
 * browser's own shader cache, or a check that returned at once leave no line. The page paints the result.
 *
 * What the readout is told comes from the engine as the load runs (`LoadFeed`, the end of this file): the
 * pipelines the session's renderer makes, and the world's parts.
 */
import type { LoadProgress } from "./loadProgress.js";

/** The steps of a load, in order. */
export type ReadoutStep = "check" | "download" | "graphics" | "build";

/** Whether a step is finished, running, or yet to start. */
export type StepState = "done" | "now" | "waiting";

/** What the readout is told. `name` is the game's short name, for the building step's label (`Building <name>`). */
export interface ReadoutInput {
  name: string;
  /** The download step's label, in the game's words ("Downloading the town"): the engine has none of its own. */
  downloadLabel: string;
  /** Whether the check for a newer version is still running. */
  checking: boolean;
  /** How long the check has taken, or took. A check under 500 ms is not worth a line. */
  checkMs: number;
  /** Bytes arrived of bytes to fetch; null when there is no manifest. */
  download: { loaded: number; total: number } | null;
  /**
   * The pipelines made so far. `total` is what an earlier visit remembered, or null. `done` says the
   * step is finished (the only way it finishes when no total is known). `estimate` is a pipeline count
   * the game supplies per tier, used only to move the bar while no real total is known, and never shown.
   * `skip` leaves the step out.
   */
  graphics: { made: number; total: number | null; done: boolean; estimate: number | null; skip: boolean };
  /**
   * The world's building: units done of units to do; null while its total is not yet known (`LoadFeed.built` tells
   * nothing before it is fixed). Null, the step is shown unfinished with no count and moves the bar not at all; it
   * keeps its place in the bar all the same (`createReadout`), so its share is filled in once the total comes.
   */
  build: { done: number; total: number } | null;
}

/** One line of the readout. */
export interface ReadoutLine {
  step: ReadoutStep;
  label: string;
  detail: string;
  state: StepState;
}

/** The readout: the lines to show and the bar's fill from 0 to 1. */
export interface Readout {
  lines: ReadoutLine[];
  bar: number;
}

/** A check shorter than this (milliseconds) shows no line. */
const CHECK_SHOWN_MS = 500;

/** The steps' shares of the bar before renormalising over those shown. */
const WEIGHTS = { download: 0.6, graphics: 0.15, build: 0.25 } as const;

/**
 * A size in megabytes as people read it: whole at 10 MB and above, one decimal below, with the unit.
 * One megabyte is 1,000,000 bytes, as download sizes are shown, not 2^20.
 */
export function megabytes(bytes: number): string {
  return `${megabyteNumber(bytes)} MB`;
}

function megabyteNumber(bytes: number): string {
  const mb = Math.max(0, bytes) / 1_000_000;
  // Round first, then pick the format, so 9.96 MB reads "10 MB" and never "10.0 MB".
  return Math.round(mb * 10) / 10 >= 10 ? String(Math.round(mb)) : mb.toFixed(1);
}

function fraction(done: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
}

/** The steps that carry weight in the bar. */
type WeightedStep = keyof typeof WEIGHTS;

function compute(input: ReadoutInput, latched: readonly WeightedStep[] | null): Readout {
  const rows: { step: ReadoutStep; label: string; detail: string; finished: boolean; share: number }[] = [];
  if (input.checkMs >= CHECK_SHOWN_MS) {
    rows.push({ step: "check", label: "Checking what's new", detail: "", finished: !input.checking, share: 0 });
  }
  const dl = input.download;
  if (dl !== null && dl.total > 0) {
    const finished = dl.loaded >= dl.total;
    rows.push({
      step: "download",
      label: input.downloadLabel,
      detail: `${megabyteNumber(Math.min(dl.loaded, dl.total))} of ${megabytes(dl.total)}`,
      finished,
      share: finished ? 1 : fraction(dl.loaded, dl.total),
    });
  }
  const g = input.graphics;
  if (!g.skip) {
    const finished = g.done || (g.total !== null && g.made >= g.total);
    const shown = g.total === null ? g.made : Math.min(g.made, g.total);
    let share = 0;
    if (finished) share = 1;
    else if (g.total !== null) share = fraction(g.made, g.total);
    else if (g.estimate !== null && g.estimate > 0) share = Math.min(g.made / Math.max(g.estimate, g.made), 0.95);
    rows.push({
      step: "graphics",
      label: "Preparing the graphics",
      detail: g.total === null ? `${shown} prepared` : `${shown} of ${g.total}`,
      finished,
      share,
    });
  }
  const b = input.build;
  const buildDone = b !== null && (b.total <= 0 || b.done >= b.total);
  rows.push({
    step: "build",
    label: `Building ${input.name}`,
    detail: b === null ? "" : `${b.total > 0 ? Math.min(b.done, b.total) : b.done} of ${b.total}`,
    finished: buildDone,
    share: b === null ? 0 : buildDone ? 1 : fraction(b.done, b.total),
  });

  let nowSet = false;
  const lines: ReadoutLine[] = rows.map((r) => {
    let state: StepState = "done";
    if (!r.finished) {
      state = nowSet ? "waiting" : "now";
      nowSet = true;
    }
    return { step: r.step, label: r.label, detail: r.detail, state };
  });

  // The steps the bar is weighted by: those shown now, or, once latched, those shown when loading began.
  const weighted: readonly WeightedStep[] = latched ?? rows.map((r) => r.step).filter((s): s is WeightedStep => s !== "check");
  let weight = 0;
  let sum = 0;
  for (const step of weighted) {
    weight += WEIGHTS[step];
    // A latched step that has since left the readout counts as complete.
    const row = rows.find((r) => r.step === step);
    sum += WEIGHTS[step] * (row === undefined || row.finished ? 1 : Math.min(row.share, 0.999));
  }
  const allDone = rows.every((r) => r.finished);
  const bar = allDone ? 1 : Math.min(0.999, weight > 0 ? sum / weight : 0);
  return { lines, bar };
}

/** The readout for `input`, with no memory: its bar is weighted by the steps shown in this very input. See `createReadout`. */
export function readoutView(input: ReadoutInput): Readout {
  return compute(input, null);
}

/**
 * A readout that remembers. The steps its bar is weighted by, and their shares, are fixed by its first
 * call, so a line appearing or vanishing mid-load never makes the bar jump (a fixed step that leaves
 * counts as complete; a step that was not there at first carries no weight). The bar never moves back.
 * The building step is always among them, its total known or not: one still null at the first call holds
 * its fixed share at nothing done, and fills it as its count comes, so no share is renormalised after.
 */
export function createReadout(): (input: ReadoutInput) => Readout {
  let bar = 0;
  let latched: WeightedStep[] | null = null;
  return (input) => {
    latched ??= compute(input, null).lines
      .map((l) => l.step)
      .filter((s): s is WeightedStep => s !== "check");
    const view = compute(input, latched);
    bar = Math.max(bar, view.bar);
    return { lines: view.lines, bar };
  };
}

/**
 * A graphics step that took less than this many milliseconds in total (all its pipelines) was served from
 * the browser's own shader cache, so it is not worth a line: a cold compile of a few hundred pipelines
 * takes several seconds, and 1.5 s is well under that and well over a cache hit.
 */
export const QUICK_COMPILE_MS = 1500;

/** The storage key under which one engine version's compile on one graphics adapter is remembered. */
export function compileKey(engineVersion: string, adapter: string): string {
  const clean = (s: string) => String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
  return `engine.compiles.${clean(engineVersion)}.${clean(adapter)}`;
}

/** What an earlier visit's compile made and took, read and written without ever throwing. */
export interface CompileMemory {
  /** The remembered count of pipelines and milliseconds, or null if none, or the stored value is no such record. */
  read(): { count: number; ms: number } | null;
  /** Remembers a compile; a storage that refuses is ignored. */
  write(count: number, ms: number): void;
}

/** Compile memory in `storage` under `key`. */
export function compileMemory(storage: Pick<Storage, "getItem" | "setItem">, key: string): CompileMemory {
  return {
    read() {
      try {
        const text = storage.getItem(key);
        if (text === null) return null;
        const v: unknown = JSON.parse(text);
        if (typeof v !== "object" || v === null) return null;
        const { count, ms } = v as { count?: unknown; ms?: unknown };
        if (typeof count !== "number" || typeof ms !== "number") return null;
        if (!Number.isFinite(count) || !Number.isFinite(ms) || count < 0 || ms < 0) return null;
        return { count, ms };
      } catch {
        return null;
      }
    },
    write(count, ms) {
      try {
        storage.setItem(key, JSON.stringify({ count, ms }));
      } catch {
        // A private window may refuse; the next visit simply remembers nothing.
      }
    },
  };
}

/**
 * What an opening hears of the load it plays over, for its readout (`Opening.readout`). Each listener is told
 * where its count stands as it is added, where there is one yet, and the function returned stops it.
 */
export interface LoadFeed {
  /** The pipelines the session's renderer has made so far, each time the count rises. */
  compiled(fn: (made: number) => void): () => void;
  /** Once, as the load's pipelines have settled (the world is in): how long the device spent making them, in milliseconds. */
  compileSettled(fn: (ms: number) => void): () => void;
  /**
   * The world's parts made of all it has to make: the world stage's items (the trail, the level check, the
   * clipmap's rings, the forest's bakes, the first fills) and the game's own parts and files. The total is fixed
   * at the first moment it is wholly known, and never changes during the load: the world stage's total and the
   * game's parts in all, once its side says (`RenderSide.parts`), else, from a side that does not say, what it
   * still had to make as the renderer stood. Nothing is told before it is fixed; the first call comes then.
   */
  built(fn: (done: number, total: number) => void): () => void;
  /** The graphics adapter the tier was decided on, as `adapterName` names it: what a compile is remembered under (`compileKey`). */
  readonly adapter: string;
  /** The engine's version, the other half of that key. */
  readonly engineVersion: string;
}

/** What of the session's renderer a feed watches (`WorldRenderer`'s own). */
export interface LoadWatched {
  onShaderCompiled(fn: (made: number) => void): () => void;
  onFrameEnd(fn: () => void): () => void;
  readonly whenMade?: Promise<boolean>;
  partsWaiting?(): number;
  partsTotal?(): number | null | undefined;
  compileMs?(): number;
}

/** The engine's half of a feed: what the shell and the session tell it, and the feed the opening was handed. */
export interface LoadFeedSource {
  readonly feed: LoadFeed;
  /** The load's progress, with the world stage's items counted on their way to `inner`, which is told everything as before. */
  tap(inner: LoadProgress): LoadProgress;
  /**
   * Watches the session's renderer for the load: its pipelines, and the game's parts, read as the renderer stands
   * and at the end of each frame after, until their total is known and they are made. `ready` is the world in: the
   * compiles settle, every part counts (a total still unknown is fixed then, with what the side says or nothing),
   * and nothing is watched after. The function returned stops it all.
   *
   * Only `renderer` is watched, the session's first: one that replaces it during the load (a switch of tier from
   * the pause screen's Settings) is not, and the counts stand where the first one left them.
   */
  watch(renderer: LoadWatched, ready: Promise<unknown>): () => void;
}

/** A graphics adapter's name as a load remembers it: the adapter's own words, else the WebGL renderer's, else "unknown". */
export function adapterName(
  signals: { adapter: { vendor: string; architecture: string; device: string; description: string } | null; renderer: string | null } | null,
): string {
  const a = signals?.adapter ?? null;
  const words = a === null ? "" : [a.vendor, a.architecture, a.device, a.description].map((w) => String(w ?? "").trim()).filter((w) => w !== "").join(" ");
  return words || (signals?.renderer ?? "").trim() || "unknown";
}

/**
 * Runs one of the game's hooks inside an engine path (an opening's `readout`, `tierDecided` or `told`, a feed's
 * listener), giving what it returns, or undefined where it throws: a hook's failure is the game's own, and the
 * engine's path (the build, the `ready` row, the other listeners) carries on without it.
 */
export function gameHook<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** A set of listeners, each told the last value as it is added, where there is one. One that throws stops no other. */
function channel<A extends unknown[]>(): { on(fn: (...args: A) => void): () => void; tell(...args: A): void } {
  const heard = new Set<(...args: A) => void>();
  let last: A | null = null;
  return {
    on(fn) {
      heard.add(fn);
      const told = last;
      if (told !== null) gameHook(() => fn(...told));
      return () => void heard.delete(fn);
    },
    tell(...args) {
      last = args;
      for (const fn of [...heard]) gameHook(() => fn(...args));
    },
  };
}

/**
 * The feed for `opening`, on the graphics adapter `adapter` (`adapterName`) under the engine's version `version`,
 * handed to it at once (`readout`); or null where there is no opening or it shows no readout: then nothing is
 * tapped, watched or counted, and the load runs as it did.
 */
export function loadFeedFor(opening: { readout?: (feed: LoadFeed) => void } | null, adapter: string, version: string): LoadFeedSource | null {
  if (opening === null || opening.readout === undefined) return null;
  const compiled = channel<[number]>();
  const settledCh = channel<[number]>();
  const builtCh = channel<[number, number]>();
  let made = 0;
  let settled = false;
  /** The world stage's items done, by id, and its total as last told. */
  const worldDone = new Set<string>();
  let worldTotal = 0;
  /** The load's total, once fixed; the game's parts in it, and the most of them seen made. */
  let total: number | null = null;
  let parts = 0;
  let partsMade = 0;
  let told = -1;
  let finished = false;
  const tellBuilt = (): void => {
    if (total === null) return;
    const done = finished ? total : Math.min(total, Math.min(worldDone.size, total - parts) + partsMade);
    if (done <= told) return;
    told = done;
    builtCh.tell(done, total);
  };
  const feed: LoadFeed = {
    compiled: (fn) => compiled.on(fn),
    compileSettled: (fn) => settledCh.on(fn),
    built: (fn) => builtCh.on(fn),
    adapter,
    engineVersion: version,
  };
  const source: LoadFeedSource = {
    feed,
    tap: (inner) => ({
      total(stage, n) {
        if (stage === "world") worldTotal = n;
        inner.total(stage, n);
      },
      start: (stage, id, bytes) => inner.start(stage, id, bytes),
      bytes: (stage, id, loaded, all) => inner.bytes(stage, id, loaded, all),
      done(stage, id) {
        if (stage === "world" && !worldDone.has(id)) {
          worldDone.add(id);
          tellBuilt();
        }
        inner.done(stage, id);
      },
      gate: () => inner.gate(),
      view: () => inner.view(),
    }),
    watch(renderer, ready) {
      let stopped = false;
      let stood = false;
      let unframe: (() => void) | null = null;
      const uncompile = renderer.onShaderCompiled((n) => {
        if (n <= made) return;
        made = n;
        compiled.tell(n);
      });
      const waitingNow = (): number => Math.max(0, gameHook(() => renderer.partsWaiting?.()) ?? 0);
      /** Fixes the total with the game's `parts` in it. */
      const fix = (all: number): void => {
        parts = Math.max(0, all);
        total = worldTotal + parts;
      };
      /** The total, where it can be fixed now: true once it is. */
      const known = (): boolean => {
        if (total !== null) return true;
        // The game's side says it (`RenderSide.parts`); one that throws is taken for one that does not say.
        const said = gameHook(() => renderer.partsTotal?.());
        if (said === null) return false;
        // A side that does not say: what it still had to make as the renderer stood is the total.
        fix(said === undefined ? waitingNow() : said);
        return true;
      };
      const count = (): void => {
        const left = Math.min(parts, waitingNow());
        if (parts - left > partsMade) partsMade = parts - left;
      };
      const frame = (): void => {
        if (!known()) return;
        count();
        tellBuilt();
        if (partsMade >= parts) {
          unframe?.();
          unframe = null;
        }
      };
      const stand = (): void => {
        if (stopped || stood) return;
        stood = true;
        if (known()) {
          count();
          tellBuilt();
          if (partsMade >= parts) return;
        }
        unframe = renderer.onFrameEnd(frame);
      };
      const stop = (): void => {
        stopped = true;
        uncompile();
        unframe?.();
        unframe = null;
      };
      if (renderer.whenMade === undefined) stand();
      else void renderer.whenMade.then(stand, () => undefined);
      void ready.then(
        () => {
          if (stopped) return;
          stand();
          if (!known()) fix(0);
          finished = true;
          tellBuilt();
          if (!settled) {
            settled = true;
            settledCh.tell(renderer.compileMs?.() ?? 0);
          }
          stop();
        },
        () => undefined,
      );
      return stop;
    },
  };
  const readout = opening.readout;
  gameHook(() => readout(feed));
  return source;
}
