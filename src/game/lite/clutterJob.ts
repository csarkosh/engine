/**
 * The clutter's rebuild as a job that asks the world's worker for the cells it lacks, waits for the answers, and
 * fills the page's memory from them before the lists are rebuilt (`ClutterLists.rebuild`, unchanged). The rebuild
 * still looks up whatever was not answered, so nothing drawn depends on the worker; a job only gains the time the
 * worker saved it.
 *
 * The wait costs no slice: a turn that has nothing to take yields `SLICE_WAITS`, and the scheduler tries again the
 * next frame. It ends when the newest set out that holds a cell this job lacks is answered (`ClutterWork.newestFor`:
 * a look-ahead set that holds none of them is not waited for, and a job whose cells are in no set out does not wait), when the client has failed (a
 * failed client's `through` is its `last`), or `CLUTTER_WAIT_MS` after the job began, by the clock handed in.
 * A job whose own ask names fewer than `CLUTTER_OWN_ASK_MIN` cells posts nothing for it and does not wait for it: the
 * rebuild looks those cells up, as it does any cell it lacks. A job whose own ask of that many cells or more was refused
 * (two sets already out) does not wait: it takes what has arrived and rebuilds at once. The clutter is behind once a wait ends at the bound, and stops being behind when a job begins
 * with nothing lacking at its place, or with everything asked already answered (`through` has reached `last`), or
 * when a wait ends with its set answered. While it is behind a job asks as usual and does not wait, so a worker that
 * has fallen behind costs one bound, not one per job.
 * This runs only for a crossing judged "later" (`rebuildJobs.ts`), never on a path `finish` runs.
 */
import type { ClutterWork } from "../clutterWork.js";
import { stripCells, type ClutterAnswer } from "../clutterWire.js";
import { SLICE_WAITS, type Slices } from "../syncJobs.js";

/** How far ahead of the view the look-ahead asks (s of travel at the view's speed). */
export const CLUTTER_LEAD_S = 0.4;

/** The farthest the look-ahead asks (m). */
export const CLUTTER_LEAD_MAX_M = 16;

/**
 * The place to ask ahead for: (x, z) moved along the unit heading (hx, hz) by `speed * CLUTTER_LEAD_S`, at most
 * `CLUTTER_LEAD_MAX_M`; or `crossing` (the next crossing of the clutter's grid on the heading) where that is further
 * from (x, z) than the lead, or the speed is 0. Null where there is no heading and no crossing. At a standstill, after a
 * jump and at a walk it is the one crossing.
 */
export function clutterLead(
  x: number,
  z: number,
  hx: number,
  hz: number,
  speed: number,
  crossing: { x: number; z: number } | null,
): { x: number; z: number } | null {
  if (hx === 0 && hz === 0) return crossing;
  const d = Math.min(Math.max(speed * CLUTTER_LEAD_S, 0), CLUTTER_LEAD_MAX_M);
  if (!(speed > 0) || (crossing !== null && Math.hypot(crossing.x - x, crossing.z - z) > d)) return crossing;
  return { x: x + hx * d, z: z + hz * d };
}

/**
 * The fewest cells a job's own ask names for the job to post it. A few cells cost the page less than a frame of
 * waiting; and on a heading that is not along an axis a few corner cells of a job's own square window are in no window
 * asked ahead, so every job lacks some, and asking for them would make every job wait.
 */
export const CLUTTER_OWN_ASK_MIN = 64;

/** The longest a job waits for the worker's answers (ms). */
export const CLUTTER_WAIT_MS = 250;

export type ClutterAsking = {
  work: Pick<ClutterWork, "ask" | "asked" | "newestFor" | "last" | "through" | "take" | "filled" | "failed">;
  /** An own ask naming fewer cells than this is not posted: the rebuild looks them up (`CLUTTER_OWN_ASK_MIN`). */
  ownAskMin: number;
  /** Strips of the cells the lists lack at (x, z) that `asked` does not name (`ClutterLists.unknown`). */
  unknown(x: number, z: number, asked: (key: number) => boolean): Int32Array;
  /** Fills the page's memory from an answer (`ClutterLists.take`); false for one that did not fit, dropped whole. */
  take(strips: Int32Array, answer: ClutterAnswer, x: number, z: number): Slices<boolean>;
  /** The lists' own rebuild, which looks up whatever is still unknown. */
  rebuild(x: number, z: number): Slices;
  /**
   * Whether the worker is behind: one object for the renderer's life, shared by every job. A wait that ends at the
   * bound sets it; one that ends with its set answered clears it, and so does a job that begins with nothing lacking.
   * A job that begins while it is set asks as usual and does not wait.
   */
  behind: { value: boolean };
  /** The look-ahead place (`clutterLead`), or null for none. */
  ahead: { x: number; z: number } | null;
  /** The clock (ms). */
  now(): number;
  /** Whether the meshes are gone. */
  disposed(): boolean;
  /** Told each time a wait ended at the bound. */
  bounds?(): void;
  /** Told how long the job waited, when it waited at least a frame. */
  waited?(ms: number): void;
};

/** Asks for the cells the lists lack at (x, z) that are not already asked; posts nothing when there are none or two sets are out. */
export function askAhead(p: Pick<ClutterAsking, "work" | "unknown">, x: number, z: number): void {
  p.work.ask(p.unknown(x, z, p.work.asked));
}

/** Takes every answer that has arrived and fills the page's memory from it; each set is marked filled even when the job is ended inside the fill. Returns how many were taken. */
export function* fillArrived(p: Pick<ClutterAsking, "work" | "take">, x: number, z: number): Slices<number> {
  let n = 0;
  for (let held = p.work.take(); held !== null; held = p.work.take()) {
    try {
      yield* p.take(held.strips, held.answer, x, z);
    } finally {
      p.work.filled(held.answer.set);
    }
    n++;
  }
  return n;
}

/**
 * The idle work: fills each arrived answer whole, with no yield between taking it and marking it filled (an answer is
 * a few thousand cells, a moment to remember, so it is not sliced), a yield after each, so none is held across one, then asks for the cells of
 * `ahead` (`clutterLead`), if any.
 */
export function* fillThenAskAhead(
  p: Pick<ClutterAsking, "work" | "unknown" | "take">,
  x: number,
  z: number,
  ahead: { x: number; z: number } | null,
): Slices {
  for (let held = p.work.take(); held !== null; held = p.work.take()) {
    try {
      // The fill is run to its end here; it does not wait.
      const fill = p.take(held.strips, held.answer, x, z);
      while (fill.next().done !== true);
    } finally {
      p.work.filled(held.answer.set);
    }
    yield;
  }
  if (ahead !== null) askAhead(p, ahead.x, ahead.z);
}

/**
 * Asks the worker for the cells this job lacks, waits for them (a bounded time, at no cost) where it should, fills
 * them, then rebuilds. The order at its start: with the client failed, rebuild and return; else take and fill every
 * arrived answer; clear `behind` where everything asked is answered; note whether any cell is lacking (none: the worker has caught up, `behind` is cleared); ask for the
 * cells not already asked (its own ask, posted only where it names `ownAskMin` cells or more), and for the look-ahead;
 * yield. It then waits only if cells were lacking, a set out holds one of them (its own set where it posted one, else the
 * newest set out that holds a cell it lacks, an older look-ahead's among them), its own ask was not refused, and the
 * clutter was not behind when it began. An own ask that was not posted for being small was not refused.
 */
export function* askThenRebuild(p: ClutterAsking, x: number, z: number): Slices {
  const { work } = p;
  if (work.failed) {
    yield* p.rebuild(x, z);
    return;
  }
  const began = p.now();
  yield* fillArrived(p, x, z);
  if (p.disposed()) return;
  // The worker has caught up when it has answered everything asked, or nothing is lacking at this place.
  if (work.through >= work.last) p.behind.value = false;
  const lackingStrips = p.unknown(x, z, () => false);
  const lacking = lackingStrips.length > 0;
  if (!lacking) p.behind.value = false;
  const wasBehind = p.behind.value;
  const own = p.unknown(x, z, work.asked);
  const posts = own.length > 0 && stripCells(own) >= p.ownAskMin;
  const mine = posts ? work.ask(own) : 0;
  const refused = posts && mine === 0;
  if (p.ahead !== null) askAhead(p, p.ahead.x, p.ahead.z);
  // The newest set out that holds a cell this job lacks, but not a look-ahead's that holds none. Where the job's own ask
  // posted, that is the own set (the look-ahead asked after it excludes asked cells, every other lacking cell is in an
  // older set); only where the own ask was empty or too small to post are the lacking cells looked for among the sets out.
  const waitFor = mine > 0 ? mine : work.newestFor(lackingStrips);
  yield;
  let waitedAFrame = false;
  if (lacking && !refused && !wasBehind && waitFor > 0) {
    for (;;) {
      const got = yield* fillArrived(p, x, z);
      if (p.disposed()) return;
      if (work.through >= waitFor) {
        p.behind.value = false;
        break;
      }
      if (work.failed) break;
      if (p.now() - began >= CLUTTER_WAIT_MS) {
        p.behind.value = true;
        p.bounds?.();
        break;
      }
      waitedAFrame = true;
      if (got > 0) yield;
      else yield SLICE_WAITS;
    }
  }
  if (p.disposed()) return;
  yield* fillArrived(p, x, z);
  if (waitedAFrame) p.waited?.(p.now() - began);
  yield* p.rebuild(x, z);
}
