/**
 * What passes between the page and the world's worker about the sea's rings: a set of moves for one camera
 * place, and the samples that enter each moved ring, whose buffers are transferred, never copied. Pure functions over
 * arrays; the module imports types only, so the page's client reaches no terrain at run time.
 */

/** A ring that moves: its level (0 is the finest) and where it stands now. Where it moves to is the set's camera place snapped to its spacing. */
export type SeaRingMove = { level: number; fromX: number; fromZ: number };

/**
 * A moved ring as the worker sends it: its level, its new origin, and its heights there with only the cells that
 * entered it written (`waterRingEnteredInto`). The cells the ring keeps are left 0, for the page to copy from its own
 * (`waterRingKeptInto`).
 */
export type SeaRingEntered = { level: number; originX: number; originZ: number; h: Float32Array };

/**
 * The sea's rings that move for a camera place, of one world: one set, `set` numbering the page's asks and returned in
 * the reply. `stop` drops the set in hand and is answered with nothing.
 */
export type WorldSeaRingsRequest = {
  id: number; kind: "seaRings"; seed: number; variant: string; set: number;
  camX: number; camZ: number; moves: SeaRingMove[];
  stop?: boolean;
};

/** A set's reply: every ring the set moved, in the order asked, and the time the worker's sampling took. */
export type SeaRingsAnswer = { set: number; rings: SeaRingEntered[]; ms: number };

/** The buffers of a reply's rings, each once, for a post that transfers them. */
export function seaRingsTransfer(rings: readonly SeaRingEntered[]): ArrayBuffer[] {
  return [...new Set(rings.map((ring) => ring.h.buffer as ArrayBuffer))];
}
