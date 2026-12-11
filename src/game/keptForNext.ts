/**
 * What a session makes that the next session on the page would make again the same way, kept for it.
 *
 * A game that hands the page from one session to the next at the same address (a cold open, then the drive in)
 * has the second remake what the first made. Four things of it depend on neither the world's seed nor the hour, and
 * are kept here where the game asks (`PageHost.keepForNext`), the CPU's copy (the same ask keeps the GPU device too,
 * for one hand-off: `keptDevice.ts`), for the next session to use in place of making them:
 *
 * - `clipTable`: a skinned model's clips baked into tables of bone matrices (`skinnedModels.ts`), a few frames' work
 *   at a time while the model waits; of the file's clips and the rows a second asked of each.
 * - `impostor`: a far tree's billboard pictures, baked on the GPU, read back and made into distance fields
 *   (`forestMeshes.ts`); of its model, its bark and its pose, unlit, at the tier's level of detail.
 * - `rockCut`: a rock's cut (`clutterMeshes.ts`), of its model's vertices.
 * - `modelFile`: a model's file as it came (`forestModels.ts`, `skinnedModels.ts`), which the next session would ask
 *   the browser's cache for again, in turn behind a film.
 *
 * A billboard's pictures and a rock's cut are of the tier; a clip table and a file are of no tier.
 *
 * The rules: nothing is kept unless the game asked, during the session that makes it; one tier at a time (a thing of a
 * tier kept at another tier is let go of when one at a new tier is put; the things of no tier stay); a session that
 * starts stops the keeping (it is asked again for the next) but may read what was kept for it; and what is held goes
 * when the keeping is turned off: the landing page shown, the ask withdrawn, the visitor turned away, or the session
 * that started is ready without having asked again (`shell.ts`).
 *
 * What is held is bounded (`keptBudget`): 160 MiB on the low tier or a touch device, 320 MiB elsewhere. Over it the
 * kinds that save the most are kept first (`KEPT_KINDS`' order: a clip table, a billboard, a cut, a file), a thing of a
 * kind that saves less let go of to make room, and one that does not fit is not kept. The shell refuses an ask on a
 * device that says it has under 4 GB (`keepRefusal`).
 *
 * A session reads what it used (`used`): how many things, their bytes, and why nothing was kept where so.
 *
 * No engine: the values are plain arrays, held by a key a kind.
 */
import type { QualityTier } from "./quality.js";

/** What is kept, the kind that saves the most first: over the budget it is the last let go of. */
export const KEPT_KINDS = ["clipTable", "impostor", "rockCut", "modelFile"] as const;

export type KeptKind = (typeof KEPT_KINDS)[number];

/** The kinds of no tier: what is held of them stays when one of a new tier is put, and is read at any tier. */
const TIERLESS: ReadonlySet<KeptKind> = new Set<KeptKind>(["clipTable", "modelFile"]);

/** A mebibyte. */
const MIB = 1024 * 1024;
/** The most held on the low tier or a touch device: a phone's model files (about 95 MiB on low) with room for the rest. */
export const KEPT_BUDGET_LEAN = 160 * MIB;
/** The most held elsewhere. */
export const KEPT_BUDGET = 320 * MIB;
/** Under this much memory, as the browser says it (`navigator.deviceMemory`, GB), nothing is kept. */
export const KEPT_MEMORY_GB = 4;

/** The most held at `tier` (null: none put yet) on a device that is touch or not. */
export function keptBudget(tier: QualityTier | null, lean: boolean): number {
  return lean || tier === "low" ? KEPT_BUDGET_LEAN : KEPT_BUDGET;
}

/**
 * Why a session used nothing, or not all there was, from the keep:
 * - `unasked`: the session before did not ask to keep (or there was none);
 * - `refused`: the shell refused its ask off a session's address, for a follower or under a verdict that is not "can";
 * - `memory`: the device says it has under `KEPT_MEMORY_GB`;
 * - `dropped`: what was kept was let go of before this session (the ask withdrawn, the landing page);
 * - `budget`: something made was not kept, over the budget;
 * - `empty`: the keeping was on and nothing was made for it;
 * - `missed`: things were kept and this session asked for none of them (another tier, other models).
 */
export type KeptOff = "unasked" | "refused" | "memory" | "dropped" | "budget" | "empty" | "missed";

/** What the session started last used from the keep: how many things and their bytes, and why it used none, or not all. */
export type KeptUsed = { hits: number; bytes: number; off: KeptOff | null };

export type KeptForNext = {
  /** Whether what is made now is kept. */
  keeping(): boolean;
  /** Turns the keeping on (`lean`: on a touch device, the smaller budget); off lets go of everything held too. */
  keep(on: boolean, lean?: boolean): void;
  /** Whether the session's ask asks for the GPU device too (`PageHost.keepForNext`'s `device`), granted or not. */
  keepDevice(on: boolean): void;
  /** Whether the session's ask asked for the device, granted or not; false once the keeping is turned off or a session starts. */
  deviceAsked(): boolean;
  /** Whether the GPU device is kept for the next session: the keeping on, and the device asked for (`keptDevice.ts`). */
  keepsDevice(): boolean;
  /** The shell refused the session's ask, for `why`: said to the next session as its `off`. */
  refused(why: "refused" | "memory"): void;
  /** What is held of `kind` at `tier` under `key`, or undefined; a kind of no tier is read at any tier. */
  get<T>(kind: KeptKind, tier: QualityTier | null, key: string): T | undefined;
  /**
   * Keeps `value` (`bytes` of it) where the keeping is on: one of a tier at another tier than what is held lets that
   * go first; over the budget a kind that saves less is let go of to make room, or this is not kept.
   */
  put(kind: KeptKind, tier: QualityTier | null, key: string, value: unknown, bytes: number): void;
  /** A session starts: what is made from now on is kept only if it asks again; what is held stays for it to read. Returns its number. */
  sessionStarts(): number;
  /**
   * The session numbered `session` is ready: what is held goes, unless the keeping is on, or it was kept in this very
   * session or a later one (a late ready of the session that kept it lets nothing go).
   */
  sessionReady(session: number): void;
  /** What the session started last used from the keep. */
  used(): KeptUsed;
  /** Lets go of everything held. */
  drop(): void;
  /**
   * Why the keeping is off for the session that makes things now: `unasked`, or the shell's refusal (`refused`, `memory`);
   * null while it is on. What else is kept for the next session (its device, `keptDevice.ts`) follows the same ask.
   */
  why(): "unasked" | "refused" | "memory" | null;
  /** Calls `fn` each time the keeping is turned off (`keep(false)`): what is kept beside the keep goes with it. Returns the unsubscribe. */
  onLetGo(fn: () => void): () => void;
  /** The bytes held. */
  bytes(): number;
  /** How many things are held. */
  readonly size: number;
};

type Held = { kind: KeptKind; value: unknown; bytes: number };

export function createKeptForNext(): KeptForNext {
  let on = false;
  let lean = false;
  let device = false;
  /** The tier of what is held of a tier; null while none is. */
  let tier: QualityTier | null = null;
  /** Sessions started, and the number of the one in which what is held was last kept. */
  let sessions = 0;
  let keptIn = 0;
  const held = new Map<string, Held>();
  let bytes = 0;
  /** The keeping session's course: why it kept nothing (null: it asked and was granted), and whether the budget turned anything away. */
  let off: KeptOff | null = "unasked";
  let overBudget = false;
  let putAny = false;
  /** What the session started last found: why, and whether anything was held for it; and what it used, by name. */
  let offered: { off: KeptOff | null; budget: boolean; any: boolean } = { off: "unasked", budget: false, any: false };
  const usedNow = new Map<string, number>();
  const letGo = new Set<() => void>();

  const forget = (name: string): void => {
    const was = held.get(name);
    if (was === undefined) return;
    held.delete(name);
    bytes -= was.bytes;
    if (![...held.values()].some((entry) => !TIERLESS.has(entry.kind))) tier = null;
  };
  const drop = (): void => {
    held.clear();
    bytes = 0;
    tier = null;
  };
  const rank = (kind: KeptKind): number => KEPT_KINDS.indexOf(kind);
  /** The names held of a kind that saves less than `kind`'s, the least saving first and, in a kind, the last put first. */
  const below = (kind: KeptKind): string[] =>
    [...held.entries()]
      .map(([name, entry], order) => ({ name, r: rank(entry.kind), order }))
      .filter((entry) => entry.r > rank(kind))
      .sort((a, b) => b.r - a.r || b.order - a.order)
      .map((entry) => entry.name);

  return {
    keeping: () => on,
    keep(next, small = false) {
      on = next;
      if (next) {
        lean = small;
        off = null;
      } else {
        if (held.size > 0 || off === null) off = "dropped";
        device = false;
        drop();
        for (const fn of [...letGo]) fn();
      }
    },
    keepDevice(next) {
      device = next;
    },
    keepsDevice: () => on && device,
    deviceAsked: () => device,
    refused(why) {
      off = why;
    },
    get<T>(kind: KeptKind, at: QualityTier | null, key: string): T | undefined {
      if (!TIERLESS.has(kind) && (at === null || tier !== at)) return undefined;
      const name = `${kind}|${key}`;
      const entry = held.get(name);
      if (entry === undefined) return undefined;
      usedNow.set(name, entry.bytes);
      return entry.value as T;
    },
    put(kind, at, key, value, size) {
      if (!on) return;
      const tiered = !TIERLESS.has(kind);
      if (tiered && at === null) return;
      putAny = true;
      if (tiered && tier !== null && tier !== at) {
        for (const [name, entry] of [...held.entries()]) if (!TIERLESS.has(entry.kind)) forget(name);
      }
      const name = `${kind}|${key}`;
      const cap = keptBudget(tiered ? at : tier, lean);
      const same = held.get(name)?.bytes ?? 0;
      const room = below(kind).reduce((sum, other) => sum + (other === name ? 0 : (held.get(other)?.bytes ?? 0)), 0);
      if (bytes - same + size - room > cap) {
        overBudget = true;
        return;
      }
      forget(name);
      if (tiered) tier = at;
      held.set(name, { kind, value, bytes: size });
      bytes += size;
      keptIn = sessions;
      // Room made from the kinds that save less, the least saving first.
      for (const other of below(kind)) {
        if (bytes <= cap) break;
        forget(other);
        overBudget = true;
      }
    },
    sessionStarts() {
      offered = { off: on ? null : off, budget: overBudget, any: held.size > 0 };
      if (on && !putAny && held.size === 0) offered.off = "empty";
      on = false;
      device = false;
      off = "unasked";
      overBudget = false;
      putAny = false;
      usedNow.clear();
      return ++sessions;
    },
    sessionReady(session) {
      if (!on && held.size > 0 && session > keptIn) drop();
    },
    used() {
      let sum = 0;
      for (const size of usedNow.values()) sum += size;
      const hits = usedNow.size;
      let why: KeptOff | null = null;
      if (hits === 0) why = offered.off ?? (offered.budget ? "budget" : offered.any ? "missed" : "empty");
      else if (offered.budget) why = "budget";
      return { hits, bytes: sum, off: why };
    },
    drop,
    why: () => (on ? null : off === "refused" || off === "memory" ? off : "unasked"),
    onLetGo(fn) {
      letGo.add(fn);
      return () => void letGo.delete(fn);
    },
    bytes: () => bytes,
    get size() {
      return held.size;
    },
  };
}

/**
 * Why the shell refuses a session's ask to keep (`PageHost.keepForNext(true)`), or null where it grants it: off a
 * session's address (the landing page shown), under a verdict that is not "can", for a follower, whose next session is
 * the host's to name (`refused`); and on a device that says it has under `KEPT_MEMORY_GB` (`memory`). A device that
 * says nothing of its memory (iOS, Firefox) is granted. A touch device is granted it, with the smaller budget (`keptBudget`).
 */
export function keepRefusal(at: { sessionAddress: boolean; canPlay: boolean; follower: boolean; memoryGb: number | undefined }): "refused" | "memory" | null {
  if (!at.sessionAddress || !at.canPlay || at.follower) return "refused";
  if (at.memoryGb !== undefined && at.memoryGb < KEPT_MEMORY_GB) return "memory";
  return null;
}

/** Whether the shell refuses a session's ask to keep (`keepRefusal`). */
export function keepRefused(at: { sessionAddress: boolean; canPlay: boolean; follower: boolean; memoryGb: number | undefined }): boolean {
  return keepRefusal(at) !== null;
}

/** What a session used from the keep, for its `ready` row: `keptHits`, `keptMB` (MiB, a tenth), and `keptOff` where it says why not. */
export function keptRow(used: KeptUsed): { keptHits: number; keptMB: number; keptOff?: KeptOff } {
  const row = { keptHits: used.hits, keptMB: Math.round((used.bytes / MIB) * 10) / 10 };
  return used.off === null ? row : { ...row, keptOff: used.off };
}

/** The page's own: one for the page's life, which every session's renderer reads and writes. */
export const KEPT_FOR_NEXT: KeptForNext = createKeptForNext();
