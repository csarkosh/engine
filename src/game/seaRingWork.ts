/**
 * The page's side of the sea's rings sampled off its thread: asks the world's worker for the samples that enter the
 * rings that move for a camera place (`WorldSeaRingsRequest`, served by `createSeaRingServer` in `seaRingServe.ts`)
 * and holds the reply until the sea commits it (`seaRingMoves.ts`).
 *
 * The client keeps one id and counts sets up from 1, one for each `ask` and each `stop`; a reply of any set but the
 * one out is dropped. A set is `out` from its `ask` until its reply arrives (or a `stop`, or a failure), and a second
 * `ask` while one is out throws. `take` gives the reply of the set asked last once, with the moves it was asked
 * with; asking again drops a reply left unread.
 *
 * The client fails for good when the worker answers `failed` to it or the link fails: it holds nothing, posts
 * nothing, `take` gives nothing and `ask` does nothing (a caller checks `failed`). A `failed` reply answers one request
 * and fails this client alone, of the clients on the link. `dispose` stops, releases the client's hold on the link,
 * which ends the worker once no hold is left.
 *
 * This module imports types only (and the wire's pure functions), so it reaches no terrain at run time.
 */
import type { SeaRingEntered, SeaRingMove, WorldSeaRingsRequest } from "./seaRingWire.js";
import type { WorldLink } from "./worldLink.js";

/** A set's reply as it arrived: its number, the moves it was asked with, and each moved ring's entered samples. */
export type SeaRingsArrived = { set: number; moves: SeaRingMove[]; rings: SeaRingEntered[] };

/** Counts since the client was made, for the read-out. `workerMs` is the worker's time over the replies kept. */
export type SeaRingWorkRecord = { sets: number; rings: number; workerMs: number; out: boolean; failed: boolean };

export type SeaRingWork = {
  /** True once the sea's rings' work has failed, for good: a `failed` reply of this client's id, or the link failed. */
  readonly failed: boolean;
  /** Whether a set is out and its reply has not arrived. */
  readonly out: boolean;
  /** The set asked last, 0 before any. */
  readonly last: number;
  /** Asks for the samples entering the rings `moves` names, for a camera place; returns the set's number, 0 where nothing was posted. Throws while a set is out. */
  ask(a: { camX: number; camZ: number; moves: SeaRingMove[] }): number;
  /** The reply of the set asked last, once, where it has arrived; null otherwise. */
  take(): SeaRingsArrived | null;
  /** Drops the set out and a reply left unread, and has the worker drop the set in hand. Late replies are dropped. */
  stop(): void;
  record(): SeaRingWorkRecord;
  /** Stops, releases the link, and fails. */
  dispose(): void;
};

export function createSeaRingWork(link: WorldLink, input: { seed: number; variant: string }): SeaRingWork {
  const id = link.nextId();
  let failed = false;
  let released = false;
  let out = false;
  let set = 0;
  let sets = 0;
  let ringsKept = 0;
  let workerMs = 0;
  let moves: SeaRingMove[] = [];
  let arrived: SeaRingsArrived | null = null;

  const letGo = (): void => {
    out = false;
    moves = [];
    arrived = null;
  };
  const fail = (): void => {
    failed = true;
    letGo();
  };
  const post = (request: WorldSeaRingsRequest): boolean => {
    if (link.post(request)) return true;
    fail();
    return false;
  };

  link.listen(id, (reply) => {
    if (failed) return;
    if (reply.kind === "failed") fail();
    else if (reply.kind === "seaRings") {
      if (!out || reply.set !== set) return;
      out = false;
      arrived = { set, moves, rings: reply.rings };
      ringsKept += reply.rings.length;
      workerMs += reply.ms;
    }
  });
  link.onFail(fail);
  const release = link.hold();

  const stop = (): void => {
    if (failed || (!out && arrived === null)) return;
    const wasOut = out;
    set += 1;
    letGo();
    if (wasOut) post({ id, kind: "seaRings", seed: input.seed, variant: input.variant, set, camX: 0, camZ: 0, moves: [], stop: true });
  };

  return {
    ask(a) {
      if (failed) return 0;
      if (out) throw new Error("seaRingWork: a set is out");
      set += 1;
      arrived = null;
      const request: WorldSeaRingsRequest = { id, kind: "seaRings", seed: input.seed, variant: input.variant, set, camX: a.camX, camZ: a.camZ, moves: a.moves };
      if (!post(request)) return 0;
      moves = a.moves;
      sets += 1;
      out = true;
      return set;
    },
    take() {
      const got = arrived;
      arrived = null;
      return failed ? null : got;
    },
    stop,
    get failed() {
      return failed;
    },
    get out() {
      return out;
    },
    get last() {
      return set;
    },
    record() {
      return { sets, rings: ringsKept, workerMs, out, failed };
    },
    dispose() {
      stop();
      fail();
      link.unlisten(id);
      if (released) return;
      released = true;
      release();
    },
  };
}
