/**
 * The scenery round a session's start, made off the page's thread with its first scene where the world was made
 * ahead of it for its address (`worldAhead.ts` `warmFor`): the forest's cells a first collect at the start reads
 * (`forestCellsAt`), and the clutter's cells of every class's window at the start, as the world's worker answers a
 * page's ask for them (`clutterServe.ts`). The session's forest and clutter remember them before their first lists
 * (`forestMeshes.ts`, `clutterMeshes.ts`), so the lists round the start sample nothing on the page's thread; what
 * they hold is what the page would have found, to the bit.
 *
 * Loads no engine: it runs in the world's worker, the terrain of the world already active.
 */
import { CLUTTER_CLASS_COUNT } from "../sim/clutter.js";
import { clutterReachFor, clutterWindowAt } from "./clutterField.js";
import { createClutterServer } from "./clutterServe.js";
import { CLUTTER_STRIP_INTS, type ClutterAnswer } from "./clutterWire.js";
import { forestCellsAt, nearRadiusFor, type ForestCellsAhead } from "./forestField.js";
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

/** The clutter server's answer to `strips`, served at once for the world of `seed` and `variant`; null where it failed. */
export function clutterAnswerNow(seed: number, variant: string, strips: Int32Array): ClutterAnswer | null {
  let answer: ClutterAnswer | null = null;
  const server = createClutterServer((reply) => {
    if (reply.kind === "clutterCells") answer = { set: reply.set, cells: reply.cells, values: reply.values, frames: reply.frames, framed: reply.framed, ms: reply.ms };
  }, () => ({ seed, variant }));
  server.ask({ id: 0, kind: "clutter", seed, variant, set: 0, strips });
  while (server.step()) {
    // Served to the end.
  }
  return answer;
}

/** The scenery round `start` for the world of `seed` and `variant` (its terrain active) at `tier`. A part that throws is left out. */
export function prepareScenery(seed: number, variant: string, tier: QualityTier, start: { x: number; z: number }): PreparedScenery {
  let forest: ForestCellsAhead | null = null;
  try {
    forest = forestCellsAt(seed, start.x, start.z, nearRadiusFor(tier));
  } catch {
    forest = null;
  }
  let clutter: ClutterAhead | null = null;
  try {
    const strips = clutterStripsAt(start.x, start.z, tier);
    const answer = clutterAnswerNow(seed, variant, strips);
    clutter = answer === null ? null : { strips, answer };
  } catch {
    clutter = null;
  }
  return { start: { x: start.x, z: start.z }, forest, clutter };
}
