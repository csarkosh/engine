/**
 * The next session's world, made before Play is pressed.
 *
 * A session's world is made off the page's thread by the world's worker
 * (`worldPrep.ts`), and the session's build waits for it: nothing of the
 * session is fetched, compiled or built until it is in. Started at Play, that
 * wait was the first two to seven seconds of every start (a laptop, a rented
 * rig), with the film playing and nothing loading under it. But the world
 * depends on two things only, its seed and its terrain, and the seed is the
 * token Play gives the session, which can be made any time.
 *
 * So while the landing page stands, the page makes the token the next Play
 * will use and starts that world's worker; where the tier a start would be
 * given is known with no check (`tierAhead`), the session's first scene at
 * that tier is asked of the worker too. A player who looks at the landing
 * page for a few seconds presses Play on a world already made, and the build
 * begins as soon as the renderer's canvas is up.
 *
 * `take` hands the world over to the session at that token, once, when its
 * address still names the same seed and terrain; any other session (a lobby
 * followed, a link opened, an address edited) ends what was made ahead and
 * starts its own, as it always did. Nothing here is the worker's or the
 * shell's own: both are handed in, so the rule is tested with fakes.
 *
 * A session can also be followed by another at its own address: a game whose
 * first session hands the page to a second (a cold open, then the drive in)
 * renders the same address again. That world is made for the token the address
 * already names (`warmFor`), while the first session plays, when the game asks
 * for it: the landing page never mints that token, so Play is never handed it
 * (`token`), and the landing page's own warm ends it and mints its own. Where
 * what was made for the address failed (its worker, or its scene), `take` ends
 * it and hands nothing, so the session starts its own worker as it would have.
 * The game can name its ask's worker by a key (where it starts, say), so that
 * a corrected ask makes the world again, and can withdraw an ask (`endFor`).
 */
import type { PreparedScene } from "./preparedScene.js";
import type { QualityTier } from "./quality.js";
import type { WorldPrep } from "./worldPrep.js";

/** What a world is made from (`worldInputs.ts`). */
export type WorldMadeFrom = { seed: number; variant: string };

/** A world made ahead, as the session it was made for takes it. */
export type WorldTaken = {
  /** Whom it was made for: the landing page's next Play (`warm`), or the session at an address it already named (`warmFor`). */
  kind: "landing" | "address";
  prep: WorldPrep;
  /** The session's first scene: the tier it was asked at, and its promise; null where none was asked. */
  first: { tier: QualityTier; made: Promise<PreparedScene | null> } | null;
};

export type WorldAhead = {
  /**
   * Makes the world of the session the page will start next at the address it is at now, whose token is `token`, at
   * the address's query `search`, and asks its first scene at `tier` where one is given, of a worker made by `worker`
   * where one is given (else the one `start` makes by default), named by `key` (absent: none). Again with the same
   * token, query, tier and key does nothing; a new key (a worker told another start) makes it again. What was held for
   * any other token (the landing page's, or another address's) is ended first: one world is made ahead at a time.
   */
  warmFor(token: string, search: string, tier: QualityTier | null, worker?: () => Worker, key?: string): void;
  /** Ends what was made for an address's own token (`warmFor`), and keeps what the landing page made. */
  endFor(): void;
  /**
   * Makes a world for the session the next Play starts, at the address's query `search`, and asks its first scene
   * at `tier` where one is given. Again with nothing changed does nothing. Where the tier or the query has changed,
   * what was made is ended and made again for the same token: the world the page already holds is not made twice
   * (`worldPrep.ts`), only what differs.
   */
  warm(search: string, tier: QualityTier | null): void;
  /** The token Play starts its session at: the one a world is being made for, else a new one. */
  token(): string;
  /**
   * The world made ahead for the session at `token`, whose world is made from `from`: handed over once, and null
   * where none was made for it. What was made for any other session is ended.
   */
  take(token: string, from: WorldMadeFrom): WorldTaken | null;
  /**
   * Resolves once the world being made now has been (its request to the worker over, however it ended), and at once
   * where none is being made: what should not share the machine with the worker's work waits for this.
   */
  whenMade(): Promise<void>;
  /** Ends whatever is being made. */
  dispose(): void;
};

export function createWorldAhead(deps: {
  /** A new session's token. */
  mint(): string;
  /** What the world of the session at `token` is made from, at the address's query `search`. */
  from(token: string, search: string): WorldMadeFrom;
  /** Starts the world's worker for it (`startWorldPrep`), made by `worker` where one is given. */
  start(from: WorldMadeFrom, worker?: () => Worker): WorldPrep;
}): WorldAhead {
  /**
   * What is being made, and for whom: `minted` where the token is this page's own, made for the landing page's next
   * Play (`warm`); else it is an address's (`warmFor`), and `failed` turns true once its world or its scene has come
   * to nothing.
   */
  let held: {
    token: string; search: string; from: WorldMadeFrom; tier: QualityTier | null; taken: WorldTaken; minted: boolean; failed: boolean;
    /** The key the address's ask named its worker by; null for none, and for the landing page's. */
    key: string | null;
  } | null = null;

  function make(token: string, search: string, tier: QualityTier | null, minted: boolean, worker?: () => Worker, key: string | null = null): void {
    const from = deps.from(token, search);
    const prep = worker === undefined ? deps.start(from) : deps.start(from, worker);
    const kind = minted ? "landing" : "address";
    const made: NonNullable<typeof held> = { token, search, from, tier, minted, key, failed: false, taken: { kind, prep, first: tier === null ? null : { tier, made: minted ? prep.scene(tier) : withScenery(prep, tier) } } };
    held = made;
    const fail = (): void => {
      made.failed = true;
    };
    if (minted) return;
    // An address's world that comes to nothing is not handed over: the session starts its own worker (`take`).
    void prep.ready.then((outcome) => {
      if (outcome.why !== "done" && outcome.why !== "cached") fail();
    }, fail);
    void made.taken.first?.made.then((scene) => {
      if (scene === null) fail();
    }, fail);
  }

  function end(): void {
    held?.taken.prep.dispose();
    held = null;
  }

  return {
    warm(search, tier) {
      if (held !== null && held.minted && held.search === search && held.tier === tier) return;
      // What was made for an address is no Play's: the landing page's next session has a token of its own.
      const token = held !== null && held.minted ? held.token : deps.mint();
      end();
      make(token, search, tier, true);
    },
    warmFor(token, search, tier, worker, key) {
      const named = key ?? null;
      if (held !== null && !held.minted && held.token === token && held.search === search && held.tier === tier && held.key === named) return;
      end();
      make(token, search, tier, false, worker, named);
    },
    endFor() {
      if (held !== null && !held.minted) end();
    },
    token: () => (held !== null && held.minted ? held.token : deps.mint()),
    take(token, from) {
      if (held === null) return null;
      if (held.token !== token || held.from.seed !== from.seed || held.from.variant !== from.variant || held.failed) {
        end();
        return null;
      }
      const { taken } = held;
      held = null;
      return taken;
    },
    whenMade: () => (held === null ? Promise.resolve() : held.taken.prep.ready.then(() => undefined, () => undefined)),
    dispose: end,
  };
}

/**
 * An address's first scene, and once it is in, the scenery round its start asked of the same worker (`worldPrep.ts`
 * `scenery`): carried on the scene the session takes as a promise (`PreparedScene.sceneryAhead`), so the scene comes
 * as soon as it is made and the scenery, late or never, costs it nothing.
 */
export function withScenery(prep: Pick<WorldPrep, "scene" | "scenery">, tier: QualityTier): Promise<PreparedScene | null> {
  return prep.scene(tier).then((scene) => (scene === null ? null : { ...scene, sceneryAhead: prep.scenery(tier, scene.start) }));
}

/**
 * The tier an address's ask makes the next session's first scene at: the tier asked; for `"session"`, the tier the next
 * start would be given with no check (`ahead`, `tierAhead`, as the landing page's warm asks it), else, where that needs a
 * check, the tier the session is drawn at now (`session`); null for none.
 */
export function askedTier(asked: QualityTier | "session" | null, ahead: () => QualityTier | null, session: () => QualityTier): QualityTier | null {
  if (asked !== "session") return asked;
  return ahead() ?? session();
}
