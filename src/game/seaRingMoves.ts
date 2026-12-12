/**
 * How the sea's seven rings follow the world's centre (`lite/seaMeshes.ts`), apart from the meshes they are drawn
 * with, which need a GPU.
 *
 * With no client of the world's worker (`seaRingWork.ts`), or once it has failed, each frame moves every ring whose
 * snapped origin differs on this thread (`updateWaterRingSamples`), as the sea always did.
 *
 * With one, the page samples nothing: a frame on which a ring would move for the centre, and no set is out, asks
 * the worker for the samples that enter the rings that move, the set naming each and where it stands. Until the
 * reply the rings stay where they are, a few frames behind the centre (the finest ring is 128 m across). The frame
 * the reply arrives commits every ring of the set in one step, each ring's kept samples copied from its own by index
 * shift (`waterRingKeptInto`) into the array the worker filled with the entered ones, so the rings are always one
 * set for one camera place: each ring's hole is cut for the finer ring's origin (`waterHoleCellsFor`). The same frame
 * asks again where a ring would still move. A set the client lost (stopped from outside, by another sea sharing the
 * session's client) is asked again, and while another's set is out the frame moves its rings on this thread.
 */
import type { SeaRingMove } from "./seaRingWire.js";
import type { SeaRingWork } from "./seaRingWork.js";
import { WATER_RING_COUNT, commitWaterRingMove, updateWaterRingSamples, waterRingKeptInto, waterRingMove, type WaterRingSamples } from "./water.js";

export type SeaRingMover = {
  /** Moves the rings for a frame centred at (centreX, centreZ), or asks for their move: `moved[level]` says which moved this frame. */
  step(centreX: number, centreZ: number, moved: boolean[]): void;
  /** Drops the set this mover has out, if any: its reply is never committed. */
  stop(): void;
  /** Whether this mover has a set out and waits for its reply. */
  readonly waiting: boolean;
};

export function createSeaRingMover(rings: WaterRingSamples[], seed: number, work: SeaRingWork | null): SeaRingMover {
  /** The set this mover asked and has not committed, 0 for none, and the moves it named. */
  let mine = 0;
  let asked: SeaRingMove[] = [];

  const here = (centreX: number, centreZ: number, moved: boolean[]): void => {
    for (let level = 0; level < WATER_RING_COUNT; level++) moved[level] = updateWaterRingSamples(rings[level] as WaterRingSamples, seed, centreX, centreZ);
  };

  /** Commits a reply's rings, all of them, where each still stands where the set named it; false, committing none, where one does not. */
  const commit = (got: NonNullable<ReturnType<SeaRingWork["take"]>>, moved: boolean[]): boolean => {
    if (got.rings.length !== asked.length) return false;
    for (let i = 0; i < asked.length; i++) {
      const move = asked[i] as SeaRingMove;
      const ring = rings[move.level];
      if (ring === undefined || got.rings[i]?.level !== move.level || ring.originX !== move.fromX || ring.originZ !== move.fromZ) return false;
    }
    for (const entered of got.rings) {
      const ring = rings[entered.level] as WaterRingSamples;
      const to = { originX: entered.originX, originZ: entered.originZ };
      commitWaterRingMove(ring, to, waterRingKeptInto(ring, to, entered.h));
      moved[entered.level] = true;
    }
    return true;
  };

  return {
    get waiting() {
      return mine !== 0;
    },
    step(centreX, centreZ, moved) {
      moved.fill(false);
      if (work === null || work.failed) {
        mine = 0;
        here(centreX, centreZ, moved);
        return;
      }
      if (mine !== 0) {
        const got = work.take();
        if (got !== null && got.set === mine) {
          if (!commit(got, moved)) {
            // Rings that no longer stand where the set named them: this frame moves them here.
            mine = 0;
            here(centreX, centreZ, moved);
            return;
          }
          mine = 0;
        } else if (work.last !== mine || !work.out) {
          // The set was lost: asked again below.
          mine = 0;
        } else return;
      }
      const moves: SeaRingMove[] = [];
      for (let level = 0; level < WATER_RING_COUNT; level++) {
        const ring = rings[level] as WaterRingSamples;
        if (waterRingMove(ring, centreX, centreZ) !== null) moves.push({ level, fromX: ring.originX, fromZ: ring.originZ });
      }
      if (moves.length === 0) return;
      if (work.out) {
        // Another's set is out: this frame moves the rings here.
        here(centreX, centreZ, moved);
        return;
      }
      const set = work.ask({ camX: centreX, camZ: centreZ, moves });
      if (set === 0) {
        // The ask failed, and the client with it: this frame moves the rings here.
        here(centreX, centreZ, moved);
        return;
      }
      mine = set;
      asked = moves;
    },
    stop() {
      if (mine !== 0 && work !== null && work.out && work.last === mine) work.stop();
      mine = 0;
      asked = [];
    },
  };
}
