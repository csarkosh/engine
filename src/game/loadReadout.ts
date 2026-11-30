/**
 * The loading screen's readout, as data: which steps a visit shows, in what words, and how far along it is.
 *
 * Only work this visit really does is shown: a download with nothing to fetch, graphics that came from the
 * browser's own shader cache, or a check that returned at once leave no line. The page paints the result.
 */

/** The steps of a load, in order. */
export type ReadoutStep = "check" | "download" | "graphics" | "build";

/** Whether a step is finished, running, or yet to start. */
export type StepState = "done" | "now" | "waiting";

/** What the readout is told. `name` is the game's short name, for the building step's label. */
export interface ReadoutInput {
  name: string;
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
  /** The world's building: units done of units to do. */
  build: { done: number; total: number };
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
      label: "Downloading the town",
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
  const buildDone = b.total <= 0 || b.done >= b.total;
  rows.push({
    step: "build",
    label: `Building ${input.name}`,
    detail: `${b.total > 0 ? Math.min(b.done, b.total) : b.done} of ${b.total}`,
    finished: buildDone,
    share: buildDone ? 1 : fraction(b.done, b.total),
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
