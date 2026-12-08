/**
 * What a session makes that the next session on the page would make again the same way, kept for it.
 *
 * A game that hands the page from one session to the next at the same address (a cold open, then the drive in)
 * has the second remake what the first made: the far trees' billboards, baked on the GPU, read back and made into
 * distance fields (`forestMeshes.ts`), and the rocks' cuts (`clutterMeshes.ts`). Neither depends on the world's seed
 * or the hour: a billboard's pictures are of its model, its bark and its pose, unlit, at the tier's level of detail;
 * a cut is of its model's vertices. So where the game asks (`PageHost.keepForNext`), what the session makes of them
 * is kept here, the CPU's copy only (every session has a device of its own), and the next session takes it in place
 * of making it.
 *
 * The rules: nothing is kept unless the game asked, during the session that makes it; nothing on the low tier; one
 * tier at a time (a thing kept at another tier is let go of when one at a new tier is put); a session that starts
 * stops the keeping (it is asked again for the next) but may read what was kept for it; and what is held goes when
 * the keeping is turned off: the landing page shown, the ask withdrawn, the visitor turned away, or the session that
 * started is ready without having asked again (`shell.ts`).
 *
 * No engine: the values are plain arrays, held by a key a kind.
 */
import type { QualityTier } from "./quality.js";

/** What is kept: a billboard's pictures, or a rock's cut. */
export type KeptKind = "impostor" | "rockCut";

export type KeptForNext = {
  /** Whether what is made now is kept. */
  keeping(): boolean;
  /** Turns the keeping on; off lets go of everything held too. */
  keep(on: boolean): void;
  /** What is held of `kind` at `tier` under `key`, or undefined. */
  get<T>(kind: KeptKind, tier: QualityTier, key: string): T | undefined;
  /** Keeps `value` (`bytes` of it) where the keeping is on and the tier is not low; one at another tier than what is held lets that go first. */
  put(kind: KeptKind, tier: QualityTier, key: string, value: unknown, bytes: number): void;
  /** A session starts: what is made from now on is kept only if it asks again; what is held stays for it to read. Returns its number. */
  sessionStarts(): number;
  /**
   * The session numbered `session` is ready: what is held goes, unless the keeping is on, or it was kept in this very
   * session or a later one (a late ready of the session that kept it lets nothing go).
   */
  sessionReady(session: number): void;
  /** Lets go of everything held. */
  drop(): void;
  /** The bytes held. */
  bytes(): number;
  /** How many things are held. */
  readonly size: number;
};

export function createKeptForNext(): KeptForNext {
  let on = false;
  let tier: QualityTier | null = null;
  /** Sessions started, and the number of the one in which what is held was last kept. */
  let sessions = 0;
  let keptIn = 0;
  const held = new Map<string, { value: unknown; bytes: number }>();
  let bytes = 0;
  const drop = (): void => {
    held.clear();
    bytes = 0;
    tier = null;
  };
  return {
    keeping: () => on,
    keep(next) {
      on = next;
      if (!next) drop();
    },
    get<T>(kind: KeptKind, at: QualityTier, key: string): T | undefined {
      if (tier !== at) return undefined;
      return held.get(`${kind}|${key}`)?.value as T | undefined;
    },
    put(kind, at, key, value, size) {
      if (!on || at === "low") return;
      if (tier !== at) drop();
      tier = at;
      const name = `${kind}|${key}`;
      bytes -= held.get(name)?.bytes ?? 0;
      held.set(name, { value, bytes: size });
      bytes += size;
      keptIn = sessions;
    },
    sessionStarts() {
      on = false;
      return ++sessions;
    },
    sessionReady(session) {
      if (!on && held.size > 0 && session > keptIn) drop();
    },
    drop,
    bytes: () => bytes,
    get size() {
      return held.size;
    },
  };
}

/**
 * Whether the shell refuses a session's ask to keep (`PageHost.keepForNext(true)`): off a session's address (the
 * landing page shown), on a touch device (as a game keeps its own heavier things), under a verdict that is not "can",
 * and for a follower, whose next session is the host's to name.
 */
export function keepRefused(at: { sessionAddress: boolean; touch: boolean; canPlay: boolean; follower: boolean }): boolean {
  return !at.sessionAddress || at.touch || !at.canPlay || at.follower;
}

/** The page's own: one for the page's life, which every session's renderer reads and writes. */
export const KEPT_FOR_NEXT: KeptForNext = createKeptForNext();
