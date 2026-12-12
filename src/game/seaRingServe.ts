/**
 * The sea's rings as the world's worker serves them (`worldWork.ts`): asked for the rings that move for a camera
 * place, it samples the cells that enter each (`waterRingEnteredInto`), a ring a step, and posts them all in one reply
 * after the last, each ring's heights transferred. It holds no rings: the page names where each stands, and copies
 * what each keeps itself (`seaRingMoves.ts`). The samples are the page's own function of the same place, so a ring
 * the page commits from them is the one it would have made on its own thread, to the bit. This module loads nothing
 * of the renderer.
 */
import { snapOrigin } from "./clipmap.js";
import { seaRingsTransfer, type SeaRingEntered, type WorldSeaRingsRequest } from "./seaRingWire.js";
import { WATER_RING_CELLS, WATER_RING_COUNT, waterRingEnteredInto, waterRingSpacing } from "./water.js";
import type { WorldPrepReply } from "./worldWork.js";

export { seaRingsTransfer } from "./seaRingWire.js";
export type { SeaRingEntered, SeaRingMove, WorldSeaRingsRequest } from "./seaRingWire.js";

const SIDE = WATER_RING_CELLS + 1;

export type SeaRingServer = {
  /** Makes `request` the set in hand: what is left of an older one is dropped, and a stop drops it and leaves none in hand. */
  ask(request: WorldSeaRingsRequest): void;
  /** Samples the next ring of the set in hand, posting the set's reply after its last; false where none is in hand. */
  step(): boolean;
  /** Whether a set is in hand. */
  readonly working: boolean;
};

/** The set in hand: its request, the rings sampled so far, and the time their sampling took. */
type SeaRun = { request: WorldSeaRingsRequest; rings: SeaRingEntered[]; ms: number };

/**
 * The sea's rings requests' logic, apart from the worker's loop. `madeFor` is the seed and variant of the world the
 * worker made, null before any: a set for another world is one `failed`, as is a level no ring has, or a step that
 * throws; the set ends with it. Any sea request, of any id, replaces the set in hand, so a worker serves one client
 * of the sea's rings. A set with no moves is answered at its first step, with no rings.
 */
export function createSeaRingServer(
  post: (reply: WorldPrepReply, transfer: ArrayBuffer[]) => void,
  madeFor: () => { seed: number; variant: string } | null,
  now: () => number = () => performance.now(),
): SeaRingServer {
  let run: SeaRun | null = null;

  const fail = (id: number, error: unknown): void => {
    run = null;
    post({ id, kind: "failed", message: error instanceof Error ? error.message : String(error) }, []);
  };
  const isMadeFor = (request: WorldSeaRingsRequest): boolean => {
    const world = madeFor();
    return world !== null && world.seed === request.seed && world.variant === request.variant;
  };

  return {
    get working() {
      return run !== null;
    },
    ask(request) {
      run = null;
      if (request.stop === true) return;
      if (!isMadeFor(request)) {
        fail(request.id, new Error(`no world of seed ${request.seed} on terrain "${request.variant}" has been made`));
        return;
      }
      run = { request, rings: [], ms: 0 };
    },
    step() {
      const current = run;
      if (current === null) return false;
      const { request } = current;
      const { id, set, seed, camX, camZ, moves } = request;
      try {
        const move = moves[current.rings.length];
        if (move !== undefined) {
          if (!isMadeFor(request)) throw new Error(`the world of seed ${seed} on terrain "${request.variant}" is no longer the one made`);
          const { level } = move;
          if (!Number.isInteger(level) || level < 0 || level >= WATER_RING_COUNT) throw new Error(`the sea has no ring of level ${level}`);
          const spacing = waterRingSpacing(level);
          const to = { originX: snapOrigin(camX, spacing), originZ: snapOrigin(camZ, spacing) };
          const start = now();
          const h = waterRingEnteredInto(seed, level, { originX: move.fromX, originZ: move.fromZ }, to, new Float32Array(SIDE * SIDE));
          current.ms += now() - start;
          current.rings.push({ level, originX: to.originX, originZ: to.originZ, h });
        }
        if (current.rings.length >= moves.length) {
          run = null;
          post({ id, kind: "seaRings", set, rings: current.rings, ms: current.ms }, seaRingsTransfer(current.rings));
        }
      } catch (error) {
        fail(id, error);
      }
      return true;
    },
  };
}
