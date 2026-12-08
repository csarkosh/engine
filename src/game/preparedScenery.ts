/**
 * The scenery round a session's start, made off the page's thread after its first scene where the world was made
 * ahead of it for its address (`worldAhead.ts` `warmFor`): the forest's cells a first collect at the start reads
 * (`forestCellsAt`), and the clutter's cells of every class's window at the start, as the world's worker answers a
 * page's ask for them (`clutterServe.ts`). The session's forest and clutter remember them before their first lists
 * (`forestMeshes.ts`, `clutterMeshes.ts`), so the lists round the start sample nothing on the page's thread; what
 * they hold is what the page would have found, to the bit (the forest checks a few cells before it trusts them).
 *
 * It is a request of its own, after the scene's, served by the worker a step at a time when it has nothing else to
 * do (`createSceneryServer`), with its own limit on the page (`worldPrep.ts`): a scenery that is late, fails or is
 * stopped costs only what it would have saved, and never holds or fails the scene.
 *
 * Loads no engine: it runs in the world's worker, the terrain of the world already active.
 */
import { CLUTTER_CLASS_COUNT } from "../sim/clutter.js";
import { clutterReachFor, clutterWindowAt } from "./clutterField.js";
import { createClutterServer } from "./clutterServe.js";
import { CLUTTER_STRIP_INTS, type ClutterAnswer } from "./clutterWire.js";
import { forestCellsSlices, nearRadiusFor, type ForestCellsAhead } from "./forestField.js";
import { treeInCell } from "../sim/vegetation.js";
import type { Slices } from "./syncJobs.js";
import type { WorldPrepReply } from "./worldWork.js";
import type { QualityTier } from "./quality.js";

/** The clutter's first answer: the strips asked (every class's window at the start) and the worker's answer to them. */
export type ClutterAhead = { strips: Int32Array; answer: ClutterAnswer };

export type PreparedScenery = {
  /** Where it was made for. */
  start: { x: number; z: number };
  forest: ForestCellsAhead | null;
  clutter: ClutterAhead | null;
};

/** Every class's window round (x, z) at the tier's reach, a strip a class (`CLUTTER_STRIP_INTS` ints: `cls, x0, x1, z0, z1`). */
export function clutterStripsAt(x: number, z: number, tier: QualityTier): Int32Array {
  const strips = new Int32Array(CLUTTER_CLASS_COUNT * CLUTTER_STRIP_INTS);
  const reach = clutterReachFor(tier);
  for (let cls = 0; cls < CLUTTER_CLASS_COUNT; cls++) {
    const w = clutterWindowAt(cls, x, z, reach);
    strips.set([cls, w.x0, w.x1, w.z0, w.z1], cls * CLUTTER_STRIP_INTS);
  }
  return strips;
}

/** The scenery round (x, z) of the world of `seed` and `variant` at `tier`: asked after the scene, on the same worker. */
export type WorldSceneryRequest = { id: number; kind: "scenery"; seed: number; variant: string; tier: QualityTier; x: number; z: number };
/** Stops the scenery request `id` where it is still served: the worker is being handed to a session. */
export type WorldSceneryStop = { id: number; kind: "sceneryStop" };

/** The longest one step of the scenery server works before it gives the worker back (ms). */
export const SCENERY_STEP_MS = 4;

export type SceneryServer = {
  ask(request: WorldSceneryRequest): void;
  /** Drops the request `id`, served or queued; nothing is posted for it. */
  stop(id: number): void;
  /** Works on the request at the head for up to `SCENERY_STEP_MS`, posting its scenery after its last step; false where none is queued. */
  step(): boolean;
  readonly working: boolean;
};

/**
 * The scenery requests' logic, apart from the worker's loop: the forest's cells walked a slice at a time, then the
 * clutter's windows served a step at a time, then one `scenery` reply with its buffers transferred. A request for a
 * world the worker has not made, or one that throws, is one `failed`, and the next is served.
 */
export function createSceneryServer(
  post: (reply: WorldPrepReply, transfer: ArrayBuffer[]) => void,
  madeFor: () => { seed: number; variant: string } | null,
  now: () => number = () => performance.now(),
): SceneryServer {
  const queue: WorldSceneryRequest[] = [];
  let run: {
    request: WorldSceneryRequest; forest: Slices<ForestCellsAhead> | null; cells: ForestCellsAhead | null;
    strips: Int32Array; clutter: ReturnType<typeof createClutterServer> | null; answer: ClutterAnswer | null;
  } | null = null;
  const leave = (): void => {
    run = null;
    queue.shift();
  };
  return {
    ask(request) {
      queue.push(request);
    },
    stop(id) {
      if (run !== null && run.request.id === id) run = null;
      const at = queue.findIndex((request) => request.id === id);
      if (at >= 0) queue.splice(at, 1);
    },
    step() {
      const head = queue[0];
      if (head === undefined) return false;
      const { id } = head;
      try {
        const made = madeFor();
        if (made === null || made.seed !== head.seed || made.variant !== head.variant) {
          throw new Error(`no world of seed ${head.seed} on terrain "${head.variant}" has been made`);
        }
        if (run === null) {
          const strips = clutterStripsAt(head.x, head.z, head.tier);
          run = {
            request: head, forest: forestCellsSlices((cx, cz) => treeInCell(head.seed, cx, cz), head.x, head.z, nearRadiusFor(head.tier)),
            cells: null, strips, clutter: null, answer: null,
          };
        }
        const current = run;
        const until = now() + SCENERY_STEP_MS;
        while (now() < until) {
          if (current.forest !== null) {
            const next = current.forest.next();
            if (next.done === true) {
              current.cells = next.value;
              current.forest = null;
              current.clutter = createClutterServer((reply) => {
                if (reply.kind === "clutterCells") current.answer = { set: reply.set, cells: reply.cells, values: reply.values, frames: reply.frames, framed: reply.framed, ms: reply.ms };
              }, () => ({ seed: head.seed, variant: head.variant }));
              current.clutter.ask({ id: 0, kind: "clutter", seed: head.seed, variant: head.variant, set: 0, strips: current.strips });
            }
            continue;
          }
          if (current.clutter !== null && current.clutter.step()) continue;
          const scenery: PreparedScenery = {
            start: { x: head.x, z: head.z },
            forest: current.cells,
            clutter: current.answer === null ? null : { strips: current.strips, answer: current.answer },
          };
          leave();
          post({ id, kind: "scenery", scenery }, sceneryTransfer(scenery));
          return true;
        }
        return true;
      } catch (error) {
        leave();
        try {
          post({ id, kind: "failed", message: error instanceof Error ? error.message : String(error) }, []);
        } catch {
          // Nothing more can be told of this request.
        }
        return true;
      }
    },
    get working() {
      return queue.length > 0;
    },
  };
}

/** The buffers of a scenery's arrays, to be transferred when it is posted. */
export function sceneryTransfer(scenery: PreparedScenery): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  if (scenery.forest !== null) out.push(scenery.forest.cells.buffer as ArrayBuffer, scenery.forest.has.buffer as ArrayBuffer, scenery.forest.trees.buffer as ArrayBuffer);
  if (scenery.clutter !== null) {
    const { answer } = scenery.clutter;
    out.push(scenery.clutter.strips.buffer as ArrayBuffer, answer.cells.buffer as ArrayBuffer, answer.values.buffer as ArrayBuffer, answer.frames.buffer as ArrayBuffer, answer.framed.buffer as ArrayBuffer);
  }
  return out;
}
