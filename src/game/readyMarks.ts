/**
 * When each step of a session's wait for its world came, for a measuring tool to name the slow one.
 *
 * A session is ready (`GameHandle.ready`) once its first build stands (the clipmap's rings, the sky's
 * first slices, the render loop started), its scenery is in (the forest's first lists, the ground
 * clutter, the cliffs and the game's own parts: `Renderer.whenReady`), a frame has been drawn with no
 * pipeline asked for or compiling (`drawnSettle.ts`), and a start's stepped first builds have drained.
 * The forest's and the clutter's first lists in a frame drawn are marked too (`forestDrawn`, `clutterDrawn`).
 * Each of those is marked here the first time it comes in a session, by the page's clock
 * (`performance.now()`), with how many frames the settling looked at and what kept it waiting.
 *
 * The record is the page's, one session at a time: `beginReadyMarks` starts a new one as a session
 * starts, and what a renderer of an earlier session (or a tier check's, made before it) marks after
 * that goes to its own session's record, which nothing reads. A page reads it as
 * `globalThis.__engineReady()`, a copy. Nothing is written to the console, and nothing of it is sent.
 */
import type { Makes } from "./deviceMakes.js";
import { KEPT_FOR_NEXT, type KeptUsed } from "./keptForNext.js";
import { KEPT_DEVICE, type DeviceKeptUsed } from "./keptDevice.js";

/** The steps marked, in the order the wait reaches them. */
export const READY_MARKS = [
  "clipmapBuilt",
  "skyHeld",
  "loopStarted",
  "forestReady",
  "clutterReady",
  "cliffsReady",
  "sideReady",
  "forestDrawn",
  "clutterDrawn",
  "sceneryReady",
  "drawnSettled",
  "firstSynced",
  "drained",
  "gate",
  "ready",
] as const;

export type ReadyMark = (typeof READY_MARKS)[number];

/**
 * What the session found made ahead of it, by kind: the forest's first cells from the world made ahead
 * (`preparedScenery.ts`) or, where a few of them sampled again on the page were not what it found, their refusal
 * (`forestBandsRejected`: none of them was used), the clutter's first answer from it, the billboards' pictures, the rocks' cuts, the skinned
 * models' clip tables and the model files a session before kept for it (`keptForNext.ts`), and the ground's images decoded on a worker
 * (`groundDecode.ts`).
 */
export const AHEAD_KINDS = ["forestBands", "forestBandsRejected", "clutter", "impostors", "rockCuts", "clipTables", "modelFiles", "groundWorker"] as const;

export type AheadKind = (typeof AHEAD_KINDS)[number];

/** What a frame the settling looked at was kept waiting by: a shader module asked for, a pipeline asked for or landed, or pipelines still compiling. */
export type SettleWait = "modules" | "pipelines" | "makes";

export type ReadyRecord = {
  /** The page's count of sessions begun: 1 for the first. */
  session: number;
  /** When this session's record began (its start), by `performance.now()`. */
  began: number;
  /** When each step first came, by `performance.now()`; null where it has not (or, for `drained`, where no first builds were stepped). */
  marks: Record<ReadyMark, number | null>;
  /** The settling's frames: how many it looked at, how many of them each wait kept it from settling on, and the last one's. */
  settle: { tries: number; waits: Record<SettleWait, number>; last: SettleWait | null };
  /** Whether the session used what was made ahead of it, by kind (`AHEAD_KINDS`): false until it does. */
  ahead: Record<AheadKind, boolean>;
  /** What the session started last used of what the one before kept for it: how many things, their bytes, and why none where so (`keptForNext.ts`). */
  kept: KeptUsed;
  /** Pipelines its renderers made (`DeviceMakes.made`), every renderer of the session counted. */
  compiles: number;
  /** Whether it started on the device the session before let go of, and why not, with what that carried (`keptDevice.ts`). */
  device: DeviceKeptUsed;
};

export type ReadyMarks = {
  /** Marks `name` now, where this session has not marked it yet. */
  mark(name: ReadyMark): void;
  /** A frame the settling looked at: what kept it waiting, or null where it settled. */
  settleTry(wait: SettleWait | null): void;
  /** The session used something of `kind` made ahead of it. */
  used(kind: AheadKind): void;
  /** A renderer of the session counts its pipelines by `made`: the record's `compiles` sums every one handed. */
  countCompiles(made: () => number): void;
  /** A copy of the record. */
  read(): ReadyRecord;
};

/**
 * Why a frame the settling looked at did not settle it: the device's count before and after the frame (`DeviceMakes.total`),
 * whether the frame asked or something landed by it, and how many pipelines were still out. Null where it settled.
 */
export function settleWaitOf(before: Readonly<Makes>, after: Readonly<Makes>, asked: boolean, compiling: number): SettleWait | null {
  if (after.modules !== before.modules) return "modules";
  if (asked) return "pipelines";
  return compiling > 0 ? "makes" : null;
}

/** Nothing used from the keep. */
const NOTHING_USED: KeptUsed = { hits: 0, bytes: 0, off: null };
/** No kept device. */
const NO_DEVICE: DeviceKeptUsed = { kept: false, off: null, maps: 0, mapsBytes: 0, leftover: null };

/** A record for one session, by the clock `now`; `kept` reads what it used from the keep, `device` what it had of a kept device. */
export function createReadyMarks(session: number, now: () => number, kept: () => KeptUsed = () => NOTHING_USED, device: () => DeviceKeptUsed = () => NO_DEVICE): ReadyMarks {
  const began = now();
  const marks = Object.fromEntries(READY_MARKS.map((name) => [name, null])) as Record<ReadyMark, number | null>;
  const waits: Record<SettleWait, number> = { modules: 0, pipelines: 0, makes: 0 };
  const ahead = Object.fromEntries(AHEAD_KINDS.map((kind) => [kind, false])) as Record<AheadKind, boolean>;
  let tries = 0;
  let last: SettleWait | null = null;
  const compiled: (() => number)[] = [];
  return {
    mark(name) {
      if (marks[name] === null) marks[name] = now();
    },
    settleTry(wait) {
      tries++;
      if (wait === null) return;
      waits[wait]++;
      last = wait;
    },
    used(kind) {
      ahead[kind] = true;
    },
    countCompiles(made) {
      compiled.push(made);
    },
    read: () => ({
      session, began, marks: { ...marks }, settle: { tries, waits: { ...waits }, last }, ahead: { ...ahead }, kept: { ...kept() },
      compiles: compiled.reduce((sum, made) => sum + made(), 0), device: device(),
    }),
  };
}

/** Marks nothing: what a renderer made with no session begun (a tier check's, a staged scene's) marks into. */
const NO_MARKS: ReadyMarks = {
  mark: () => undefined,
  settleTry: () => undefined,
  used: () => undefined,
  countCompiles: () => undefined,
  read: () => createReadyMarks(0, () => 0).read(),
};

let sessions = 0;
let current: ReadyMarks = NO_MARKS;

/** Begins a session's record, the page's from now on, and lets the page read it (`globalThis.__engineReady`). */
export function beginReadyMarks(now: () => number = () => performance.now()): ReadyMarks {
  current = createReadyMarks(++sessions, now, () => KEPT_FOR_NEXT.used(), () => KEPT_DEVICE.used());
  const own = current;
  (globalThis as { __engineReady?: () => ReadyRecord }).__engineReady = () => own.read();
  return own;
}

/** The record of the session begun last: what a renderer made now marks into for its whole life. */
export function readyMarksNow(): ReadyMarks {
  return current;
}

/**
 * The session's wait for its world, for its `ready` row, in milliseconds from `launchedAt` (the row's clock): when its
 * scenery was in (`sceneryMs`) and when a frame was first drawn with no pipeline asked for or compiling (`settledMs`),
 * each left out where it has not come; the frames the settling looked at that a shader module (`waitModules`), a
 * pipeline asked for or landed (`waitPipelines`) or pipelines still out (`waitMakes`) kept from settling; and the
 * pipelines its renderers made (`compiles`).
 */
export function settleRow(record: ReadyRecord, launchedAt: number): {
  sceneryMs?: number; settledMs?: number; waitModules: number; waitPipelines: number; waitMakes: number; compiles: number;
} {
  const at = (mark: number | null): number | undefined => (mark === null ? undefined : Math.round(mark - launchedAt));
  const scenery = at(record.marks.sceneryReady);
  const settled = at(record.marks.drawnSettled);
  return {
    ...(scenery === undefined ? {} : { sceneryMs: scenery }),
    ...(settled === undefined ? {} : { settledMs: settled }),
    waitModules: record.settle.waits.modules,
    waitPipelines: record.settle.waits.pipelines,
    waitMakes: record.settle.waits.makes,
    compiles: record.compiles,
  };
}
