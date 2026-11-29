import type { Vec3 } from "./core.js";
import { activeTerrainVariant, elevationSampleAt, type TerrainVariant } from "./terrain.js";
import { GROUND_NORMAL_Y, ROCK_STAND_NORMAL_Y } from "./constants.js";
import { GROUND_DEPTH, ROCK_LAYER, rockLayerInto, rockPaintAt, rockRiseAt, trailClearAt } from "./rockSurface.js";
import type { TrailGraph } from "./trail.js";

/**
 * The ground the simulation collides with: the active variant's continuous
 * elevation field — the same field `game/clipmap.ts` draws.
 *
 * This exists because those two used to be different surfaces. Collision ran
 * against a lattice of flat-topped 1 m columns quantized to HEIGHT_QUANTUM
 * (`chunkGrid.ts`), while the renderer sampled the analytic field. A player
 * walking downhill therefore strolled along a flat column top, walked off its
 * edge, fell under gravity, and landed on the next one — measured at 196
 * airborne ticks in 240, five landings a second, with the hull sitting a median
 * 0.57 m above the ground it could see. That is the whole of what "walking
 * feels jagged" was.
 *
 * Props (trunks) are still boxes and still collide as boxes: they genuinely are
 * box-shaped, and a heightfield cannot represent them. Only the ground moved.
 *
 * Since 2026-10-13 the field carries the walkable rock's layer
 * (`rockSurface.ts`, off the trail's bed by the graph given): where the surface paints rock, the renderer draws
 * fractured plates up to a metre out of the ground, and the player stands
 * on their walking twin, smooth to walk and one surface with the drawn rock
 * on a plate's top. Nothing is added where the paint is not rock, exactly,
 * so the ground there is the elevation field's own doubles.
 */
export type GroundField = {
  /** Surface height in metres at (x, z). */
  heightAt(x: number, z: number): number;
  /**
   * Upward unit normal at (x, z), written into `out` to keep the per-tick path
   * allocation-free. Exact, not estimated: the variant reports analytic
   * ∂h/∂x and ∂h/∂z, so no finite differencing is involved.
   */
  normalAt(x: number, z: number, out: Vec3): void;
  /**
   * The least upward normal the player can stand on at (x, z): GROUND_NORMAL_Y,
   * or ROCK_STAND_NORMAL_Y where the walkable rock's layer stands, a scramble
   * over the plates' ramps. Absent, GROUND_NORMAL_Y everywhere (the synthetic
   * fields of the tests).
   */
  standNormalY?(x: number, z: number): number;
  /**
   * Whether the point (x, y, z) is above the surface: `y - heightAt(x, z) > 0`,
   * and the same answer to the bit, got without the walkable rock's layer
   * (five to nine ground samples a point) wherever the point is under the
   * bare ground or clears it by more than the layer can rise. What a ray
   * asks at every step of its march (`raycastGround`): a sight line's cost
   * was the layer's, read 160 times over 80 m. Absent, `heightAt` is asked.
   */
  above?(x: number, y: number, z: number): boolean;
};

/** Metres over the layer's greatest rise at which a point is taken as clear
 * of it without asking: far over any rounding of the heights compared. */
const ABOVE_MARGIN = 1e-6;

/** The steepest gradient a foot holds at a least normal `normalY`: the
 * inverse of the normal's rule, `sqrt(1 / normalY² − 1)`. */
export function walkableGradientFor(normalY: number): number {
  return Math.sqrt(1 / (normalY * normalY) - 1);
}

/**
 * Steepest gradient magnitude that still counts as walkable, derived from
 * GROUND_NORMAL_Y rather than restated alongside it.
 *
 * For a surface y = h(x, z) the upward normal is (−h_x, 1, −h_z)/L with
 * L = sqrt(1 + |∇h|²), so n_y = 1/L. Requiring n_y >= GROUND_NORMAL_Y is
 * therefore exactly |∇h| <= sqrt(1/GROUND_NORMAL_Y² − 1), which is this.
 */
export const MAX_WALKABLE_GRADIENT = walkableGradientFor(GROUND_NORMAL_Y);

/** How many of its last answers each of a field's functions keeps. */
export const GROUND_KEPT = 8;

/** Whether two keys are the very same double, the sign of zero included; a not-a-number key is never the same. */
function sameKey(a: number, b: number): boolean {
  return a === b && (a !== 0 || 1 / a === 1 / b);
}

/**
 * The last `GROUND_KEPT` answers of a function of (x, z) that gives `width` numbers, kept per
 * distinct key and replaced round-robin. An answer is kept only for the very same key
 * (`sameKey`), and a hit gives the numbers the function gave, so the store changes what a call
 * costs and never what it returns. The keys start as NaN, which matches nothing. The answers
 * are the store's own: `read` hands them on by number, never as an object. They are forgotten
 * when another terrain variant is active, whose samples differ.
 */
function lastAnswers(
  width: number,
  compute: (x: number, z: number, into: Float64Array) => void,
): (x: number, z: number) => Float64Array {
  const kx = new Float64Array(GROUND_KEPT).fill(Number.NaN);
  const kz = new Float64Array(GROUND_KEPT).fill(Number.NaN);
  const kept = new Float64Array(GROUND_KEPT * width);
  const fresh = new Float64Array(width);
  let next = 0;
  let variant: TerrainVariant | null = null;
  return (x, z) => {
    const now = activeTerrainVariant();
    if (now !== variant) {
      variant = now;
      kx.fill(Number.NaN);
      kz.fill(Number.NaN);
    }
    for (let i = 0; i < GROUND_KEPT; i++) {
      if (sameKey(kx[i] as number, x) && sameKey(kz[i] as number, z)) {
        for (let k = 0; k < width; k++) fresh[k] = kept[i * width + k] as number;
        return fresh;
      }
    }
    compute(x, z, fresh);
    // A key that is not a number never hits: it takes no slot, so it drops no answer that can.
    if (x !== x || z !== z) return fresh;
    kx[next] = x;
    kz[next] = z;
    for (let k = 0; k < width; k++) kept[next * width + k] = fresh[k] as number;
    next = (next + 1) % GROUND_KEPT;
    return fresh;
  };
}

/**
 * A ground field over one world seed.
 *
 * Pure in (seed, x, z) exactly as `elevationAt` is, which is what keeps peers
 * agreeing: there is no stored state to diverge and no generation order to
 * depend on. Two peers on the same seed resolve the same sweep against the same
 * surface without exchanging anything.
 *
 * `heightAt`, `normalAt` and `standNormalY` keep their last `GROUND_KEPT` answers
 * (`lastAnswers`): a walker or a car asks the same few points again within a tick and on
 * the next. The store belongs to the field it was made in, and is never read or written
 * from outside it. `keep` false makes a field without them, which answers every ask by
 * working it out: what a test compares the kept field with. `above` keeps none: a ray asks
 * a new point at every step.
 */
export function createGroundField(seed: number, trail: TrailGraph | null = null, rock = true, keep = true): GroundField {
  if (!rock) return bareGroundField(seed);
  const heightOf = (x: number, z: number): number => {
    // The rise alone: the layer's gradient is the normal's to read.
    const s = elevationSampleAt(seed, x, z);
    const rise = rockRiseAt(seed, x, z, s, trail);
    return rise === 0 ? s.h : s.h + rise;
  };
  const normalInto = (x: number, z: number, out: { x: number; y: number; z: number }): void => {
    const s = elevationSampleAt(seed, x, z);
    const layer = rockLayerInto(seed, x, z, s, trail);
    const dx = s.dx + (layer ? ROCK_LAYER.dx : 0);
    const dz = s.dz + (layer ? ROCK_LAYER.dz : 0);
    // Math.sqrt only — Math.hypot is banned in sim/ (architecture.test.ts):
    // it is implementation-approximated and would let two engines disagree.
    const inv = 1 / Math.sqrt(1 + dx * dx + dz * dz);
    out.x = -dx * inv;
    out.y = inv;
    out.z = -dz * inv;
  };
  const standOf = (x: number, z: number): number => {
    // The paint and the trail's clearance alone say whether the layer can stand here.
    return rockPaintAt(seed, x, z) === 0 || trailClearAt(trail, x, z) === 0 ? GROUND_NORMAL_Y : ROCK_STAND_NORMAL_Y;
  };
  const heightKept = keep ? lastAnswers(1, (x, z, into) => { into[0] = heightOf(x, z); }) : null;
  const normalScratch: Vec3 = { x: 0, y: 0, z: 0 };
  const normalKept = keep
    ? lastAnswers(3, (x, z, into) => {
      normalInto(x, z, normalScratch);
      into[0] = normalScratch.x;
      into[1] = normalScratch.y;
      into[2] = normalScratch.z;
    })
    : null;
  const standKept = keep ? lastAnswers(1, (x, z, into) => { into[0] = standOf(x, z); }) : null;
  return {
    heightAt(x, z) {
      return heightKept === null ? heightOf(x, z) : (heightKept(x, z)[0] as number);
    },
    normalAt(x, z, out) {
      if (normalKept === null) {
        normalInto(x, z, out);
        return;
      }
      const n = normalKept(x, z);
      out.x = n[0] as number;
      out.y = n[1] as number;
      out.z = n[2] as number;
    },
    above(x, y, z) {
      const s = elevationSampleAt(seed, x, z);
      const over = y - s.h;
      // The layer never sinks the ground, and rises it by `mask · depth · sqrt(1 + g²) · (v + 1) / 2`
      // at most GROUND_DEPTH · sqrt(1 + g²): the mask and (v + 1) / 2 are in [0, 1], the depth under GROUND_DEPTH.
      if (over <= 0) return false;
      if (over > GROUND_DEPTH * Math.sqrt(1 + s.dx * s.dx + s.dz * s.dz) + ABOVE_MARGIN) return true;
      const rise = rockRiseAt(seed, x, z, s, trail);
      return y - (rise === 0 ? s.h : s.h + rise) > 0;
    },
    standNormalY(x, z) {
      return standKept === null ? standOf(x, z) : (standKept(x, z)[0] as number);
    },
  };
}

/** The elevation field alone, without the walkable rock's layer: what the
 * ground was before 2026-10-13, kept for the cliff modules' gate tests,
 * whose modules stand on it (no module stands in the game, `CLIFF_DENSITY`
 * 0, and one that returned would have to stand on the layer). */
function bareGroundField(seed: number): GroundField {
  return {
    heightAt(x, z) {
      return elevationSampleAt(seed, x, z).h;
    },
    normalAt(x, z, out) {
      const s = elevationSampleAt(seed, x, z);
      const inv = 1 / Math.sqrt(1 + s.dx * s.dx + s.dz * s.dz);
      out.x = -s.dx * inv;
      out.y = inv;
      out.z = -s.dz * inv;
    },
  };
}
