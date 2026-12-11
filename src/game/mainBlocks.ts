/**
 * How long the page's main thread was blocked while a session waited for its world: every block of 50 ms or more from
 * the session's launch to its ready, for its `ready` row (`blockMs`, `blockMaxMs`, `settleBlockMs`, `blockBy`).
 *
 * Where the browser offers long tasks (`PerformanceObserver`, `longtask`), each is a block, as the browser times it.
 * Elsewhere (Safari, Firefox) the gaps between animation frames are: a gap over 50 ms is a block of the gap less one
 * frame (16 ms), standing from that frame's end to the next frame. Either is an observer only: it draws nothing, holds
 * no frame, allocates nothing a frame (a block, which is rare, is kept as two numbers), and never throws into the page.
 *
 * One watch at a time for the page (`readyMarks.ts` starts one as a session's record begins and stops the one before),
 * stopped at the session's ready and when the session goes.
 */

/** A block shorter than this is no block. */
export const BLOCK_MIN_MS = 50;
/** A frame's own time, taken off a gap between frames to leave what blocked. */
export const FRAME_MS = 16;

/** What the watch reads the page through: under Node a test hands its own. */
export type BlockSource = {
  /** Whether the page reports long tasks. */
  longTasks(): boolean;
  /** Hears each long task (its start and duration, ms by `now`'s clock); returns what stops hearing. */
  observeLongTasks(heard: (start: number, duration: number) => void): () => void;
  /** Asks for `frame` at the next animation frame, with that frame's time. */
  frame(frame: (time: number) => void): number;
  cancelFrame(id: number): void;
};

export type BlockBy = "longtask" | "frames";

export type BlockSummary = {
  /** The blocks' sum and the longest, ms. */
  blockMs: number;
  blockMaxMs: number;
  /** The blocks' sum counted only between `from` and `to` (a block across either is counted for the part inside), ms. */
  settleBlockMs: number;
  blockBy: BlockBy;
};

export type BlockWatch = {
  readonly by: BlockBy;
  /** The blocks heard, summed whole and between `from` and `to` (both by the clock; null leaves that sum 0). */
  read(from: number | null, to: number | null): BlockSummary;
  /** Stops hearing: what was heard stays to read. Twice is harmless. */
  stop(): void;
};

/** The page's own source: long tasks where it has them, else animation frames; nothing at all where it has neither. */
export function pageBlockSource(): BlockSource {
  const page = globalThis as {
    PerformanceObserver?: { new (fn: (list: { getEntries(): { startTime: number; duration: number }[] }) => void): { observe(o: object): void; disconnect(): void }; supportedEntryTypes?: readonly string[] };
    requestAnimationFrame?: (fn: (time: number) => void) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  return {
    longTasks: () => {
      try {
        return page.PerformanceObserver?.supportedEntryTypes?.includes("longtask") === true;
      } catch {
        return false;
      }
    },
    observeLongTasks(heard) {
      const Observer = page.PerformanceObserver;
      if (Observer === undefined) return () => undefined;
      const observer = new Observer((list) => {
        for (const entry of list.getEntries()) heard(entry.startTime, entry.duration);
      });
      observer.observe({ type: "longtask", buffered: false });
      return () => observer.disconnect();
    },
    frame: (fn) => page.requestAnimationFrame?.(fn) ?? 0,
    cancelFrame: (id) => page.cancelAnimationFrame?.(id),
  };
}

/** Starts watching for blocks through `source`. Nothing it does throws: a source that fails leaves the watch empty. */
export function watchBlocks(source: BlockSource = pageBlockSource()): BlockWatch {
  // Each block as its start and end, kept in two growing lists: a block is rare, and nothing is made between them.
  const starts: number[] = [];
  const ends: number[] = [];
  let stopped = false;
  let stopHearing: () => void = () => undefined;
  let by: BlockBy = "frames";
  const note = (start: number, duration: number): void => {
    if (stopped || !(duration >= BLOCK_MIN_MS)) return;
    starts.push(start);
    ends.push(start + duration);
  };
  try {
    if (source.longTasks()) {
      by = "longtask";
      stopHearing = source.observeLongTasks(note);
    } else {
      let last = -1;
      let id = 0;
      // One function for every frame: nothing is made a frame.
      const frame = (time: number): void => {
        if (stopped) return;
        if (last >= 0 && time - last > BLOCK_MIN_MS) note(last + FRAME_MS, time - last - FRAME_MS);
        last = time;
        try {
          id = source.frame(frame);
        } catch {
          stopped = true;
        }
      };
      id = source.frame(frame);
      stopHearing = () => source.cancelFrame(id);
    }
  } catch {
    stopped = true;
  }
  return {
    get by() {
      return by;
    },
    read(from, to) {
      let sum = 0;
      let max = 0;
      let inside = 0;
      for (let i = 0; i < starts.length; i++) {
        const start = starts[i] as number;
        const end = ends[i] as number;
        const length = end - start;
        sum += length;
        if (length > max) max = length;
        if (from !== null && to !== null) inside += Math.max(0, Math.min(end, to) - Math.max(start, from));
      }
      return { blockMs: Math.round(sum), blockMaxMs: Math.round(max), settleBlockMs: Math.round(inside), blockBy: by };
    },
    stop() {
      if (stopped && stopHearing === noop) return;
      stopped = true;
      const stopNow = stopHearing;
      stopHearing = noop;
      try {
        stopNow();
      } catch {
        // An observer that cannot be disconnected hears nothing more of us: `stopped` drops what it sends.
      }
    },
  };
}

const noop = (): void => undefined;
