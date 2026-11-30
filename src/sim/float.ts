/**
 * Floating: a walking hull in water deeper than its body rides the surface with its head and shoulders above it.
 * The float line is a floor made of water, `FLOAT_DRAFT` below the level; a game turns it on with
 * `Rules.floatsInWater` (`tick.ts`). Where the bed rises over the line the hull stands and wades as it always has.
 *
 * "Afloat" is derived from the hull's place each tick (`isAfloat`), not kept in a record, so a snapshot carries
 * nothing new and a client's prediction and a replay derive it from the same numbers the host does.
 *
 * sim/ determinism rules: no trig, no Math.pow, no `**`, no hypot.
 */
import type { Vec3 } from "./core.js";
import type { GroundField } from "./ground.js";
import { WADE_FLOOR, WALK_SPEED } from "./constants.js";

/**
 * How far below the water's level the feet ride (m): the eye, 1.6 m above them, rides 0.3 m over still water. It is
 * also the depth at which wading's slowdown has saturated (`WADE_CHEST_DEPTH`), so the speed meets the wading's.
 */
export const FLOAT_DRAFT = 1.3;
/**
 * Top horizontal speed afloat, m/s, for walking and sprinting alike: what wading's floor comes to for a walk
 * (`WALK_SPEED` × `WADE_FLOOR`), so there is no seam in speed where the bed drops away under a wader.
 */
export const FLOAT_SPEED = WALK_SPEED * WADE_FLOOR;
/** Top speed in deep water, m/s: a floating body's, for a walk and a sprint alike. */
export const FLOAT_SPEED_DEEP = 1.2;
/** How far under the float line (m) the bed must lie for the deep speed to be whole. */
export const FLOAT_DEEP_RANGE = 0.6;
/** The acceleration toward the wish afloat, 1/s (the ground's is `GROUND_ACCEL`). */
export const FLOAT_ACCEL = 6;
/** Water's drag in place of ground friction, 1/s: the hull coasts a little, a third of a second to lose most of its speed. */
export const FLOAT_DRAG = 3;
/** Below this speed (m/s) a hull afloat with no wish is at rest. */
export const FLOAT_STOP = 0.02;
/** How far over the float line (m) the feet may be and still ride it. */
export const FLOAT_REACH = 0.01;

/** The height the feet ride at in water at `waterLevel`. */
export function floatLine(waterLevel: number): number {
  return waterLevel - FLOAT_DRAFT;
}

/**
 * Whether a hull centred at `pos` is afloat: the water's level is known, the bed under it lies below the float
 * line, and its feet are on that line (or under it, for a hull the line has not yet lifted).
 */
export function isAfloat(pos: Vec3, half: Vec3, ground: GroundField | null, waterLevel: number | null): boolean {
  if (waterLevel === null || ground === null) return false;
  const line = waterLevel - FLOAT_DRAFT;
  return pos.y - half.y <= line + FLOAT_REACH && ground.heightAt(pos.x, pos.z) < line;
}

/**
 * Whether a walker is seen floating, from what a snapshot carries (its place and whether it stands): in the air, its
 * feet on the float line. For whoever draws it (`game/floatView.ts`); the step itself uses `isAfloat`.
 */
export function isFloating(pos: Vec3, grounded: boolean, half: Vec3, waterLevel: number | null): boolean {
  if (waterLevel === null || grounded) return false;
  const feet = pos.y - half.y - (waterLevel - FLOAT_DRAFT);
  return feet <= FLOAT_REACH && feet >= -FLOAT_REACH * 5;
}

/**
 * The top speed afloat over a bed `below` metres under the float line: `FLOAT_SPEED` where the bed leaves the feet (so
 * wading hands over with no jump), easing by a smootherstep of the extra depth to `FLOAT_SPEED_DEEP` at `FLOAT_DEEP_RANGE`.
 */
export function floatTopSpeed(below: number): number {
  const t = below <= 0 ? 0 : below >= FLOAT_DEEP_RANGE ? 1 : below / FLOAT_DEEP_RANGE;
  return FLOAT_SPEED + (FLOAT_SPEED_DEEP - FLOAT_SPEED) * (t * t * t * (t * (t * 6 - 15) + 10));
}
