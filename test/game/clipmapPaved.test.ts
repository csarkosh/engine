import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerOlympic } from "../../src/sim/olympic.js";
import { HALF_SIDE, RING_CELLS, RING_COUNT, createRingSamples, createRingSamplesSlices, liftedHeight, updateRingSamples, type RingSamples } from "../../src/game/clipmap.js";
import { activeTerrainVariant, activeTerrainVariantName, registerTerrainVariant, setActiveTerrainVariant } from "../../src/sim/terrain.js";
import { finish } from "../../src/game/syncJobs.js";

registerOlympic(null);

/**
 * The terrain's paved ground lowers the ring's lift: a paved-side vertex stores its height less the chord's
 * greatest excess over the field (`sunkOf`), so the drawn surface over paved ground is at or below the field and
 * a game's own paving, laid a little over the field, is not come through. Elsewhere, and everywhere where no place
 * paves ground, the lift is the upper envelope it was.
 */

const SIDE = RING_CELLS + 1;
const SEED = 3;
/** `LIFT_DEADBAND` of clipmap.ts: under it a chord's excess is not corrected, in either direction. */
const DEADBAND = 1e-3;

/** A field with a crest and a hollow along each axis (values under 1.5 m, so a float32 holds them to 1.2e-7). */
const field = (x: number, z: number): number => 0.8 * Math.sin(x / 3) + 0.6 * Math.cos(z / 2.5) + 0.002 * Math.sin((x + z) / 1.3);
const fieldDx = (x: number, z: number): number => (0.8 / 3) * Math.cos(x / 3) + (0.002 / 1.3) * Math.cos((x + z) / 1.3);
const fieldDz = (x: number, z: number): number => (-0.6 / 2.5) * Math.sin(z / 2.5) + (0.002 / 1.3) * Math.cos((x + z) / 1.3);

/** A paved rectangle: the metres to it, nothing or less on it. One metre a metre at most. */
const RECT = { x0: -21, x1: 30, z0: -17, z1: 24 };
const pavedRect = (_seed: number, x: number, z: number): number => {
  const dx = Math.max(RECT.x0 - x, 0, x - RECT.x1);
  const dz = Math.max(RECT.z0 - z, 0, z - RECT.z1);
  const outside = Math.hypot(dx, dz);
  return outside > 0 ? outside : Math.max(RECT.x0 - x, x - RECT.x1, RECT.z0 - z, z - RECT.z1);
};

const original = activeTerrainVariantName();
const base = activeTerrainVariant();
registerTerrainVariant({ ...base, name: "paved-envelope", pavedGround: undefined, sample: (_seed, x, z) => ({ h: field(x, z), dx: fieldDx(x, z), dz: fieldDz(x, z) }) });
const variant = (): ReturnType<typeof activeTerrainVariant> => activeTerrainVariant();

beforeAll(() => setActiveTerrainVariant("paved-envelope"));
afterAll(() => setActiveTerrainVariant(original));

/** The upper envelope as it was before paved ground: the test's own copy, so it pins today's numbers independently. */
function oldLift(ring: RingSamples, ix: number, iz: number): number {
  const own = ring.h[iz * SIDE + ix] as number;
  let lift = DEADBAND;
  for (const [ex, ez] of [[1, 0], [-1, 0], [0, 1], [0, -1], [-1, 1], [1, -1]] as const) {
    const qx = ix + ex;
    const qz = iz + ez;
    if (qx < 0 || qx > RING_CELLS || qz < 0 || qz > RING_CELLS) continue;
    const mid = ring.hh[(2 * iz + ez) * HALF_SIDE + (2 * ix + ex)] as number;
    const excess = mid - (own + (ring.h[qz * SIDE + qx] as number)) / 2;
    if (excess > lift) lift = excess;
  }
  return lift > DEADBAND ? own + lift : own;
}

const withPaved = <T>(hook: typeof pavedRect | undefined, run: () => T): T => {
  const v = variant();
  const before = v.pavedGround;
  v.pavedGround = hook;
  try { return run(); } finally { v.pavedGround = before; }
};

describe("the lift where the terrain has paved ground", () => {
  for (const spacing of [1, 2, 4]) {
    it(`draws the surface at or below the field at every half-lattice point on paved ground, at a spacing of ${spacing} m`, () => {
      const ring = withPaved(pavedRect, () => createRingSamples(SEED, 0, 4, 3, spacing));
      let checked = 0;
      let worst = -Infinity;
      for (let jz = 2; jz < HALF_SIDE - 2; jz++) {
        for (let jx = 2; jx < HALF_SIDE - 2; jx++) {
          const x = ring.originX + (jx * spacing) / 2;
          const z = ring.originZ + (jz * spacing) / 2;
          if (pavedRect(SEED, x, z) > 0) continue;
          const ix = jx >> 1;
          const iz = jz >> 1;
          let drawn: number;
          if ((jx & 1) === 0 && (jz & 1) === 0) drawn = liftedHeight(ring, ix, iz);
          else if ((jz & 1) === 0) drawn = (liftedHeight(ring, ix, iz) + liftedHeight(ring, ix + 1, iz)) / 2;
          else if ((jx & 1) === 0) drawn = (liftedHeight(ring, ix, iz) + liftedHeight(ring, ix, iz + 1)) / 2;
          else drawn = (liftedHeight(ring, ix + 1, iz) + liftedHeight(ring, ix, iz + 1)) / 2;
          worst = Math.max(worst, drawn - (ring.hh[jz * HALF_SIDE + jx] as number));
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(500);
      // The deadband is the slack the upper envelope has the other way: a chord's excess under it is left.
      expect(worst).toBeLessThanOrEqual(DEADBAND + 1e-6);
    });
  }

  it("does sink the surface somewhere, so the check above is not a plane's", () => {
    const ring = withPaved(pavedRect, () => createRingSamples(SEED, 0, 4, 3, 2));
    let sunk = 0;
    for (let i = 0; i < SIDE * SIDE; i++) if ((ring.lift[i] as number) < (ring.h[i] as number) - 0.01) sunk++;
    expect(sunk).toBeGreaterThan(100);
  });

  for (const spacing of [1, 2, 4]) {
    it(`keeps today's lift at every vertex none of whose edges can touch paved ground, and sinks the rest, at a spacing of ${spacing} m`, () => {
      const ring = withPaved(pavedRect, () => createRingSamples(SEED, 0, 4, 3, spacing));
      const d = (ix: number, iz: number): number => pavedRect(SEED, ring.originX + ix * spacing, ring.originZ + iz * spacing);
      let kept = 0;
      let sunk = 0;
      let nearKept = 0;
      for (let iz = 0; iz < SIDE; iz++) {
        for (let ix = 0; ix < SIDE; ix++) {
          let touching = false;
          for (const [ex, ez] of [[1, 0], [-1, 0], [0, 1], [0, -1], [-1, 1], [1, -1]] as const) {
            const qx = ix + ex;
            const qz = iz + ez;
            if (qx < 0 || qx > RING_CELLS || qz < 0 || qz > RING_CELLS) continue;
            if (d(ix, iz) + d(qx, qz) <= (ex !== 0 && ez !== 0 ? spacing * Math.SQRT2 : spacing)) touching = true;
          }
          const at = iz * SIDE + ix;
          if (!touching) {
            expect(Object.is(ring.lift[at], oldLift(ring, ix, iz))).toBe(true);
            kept++;
            if (d(ix, iz) <= spacing * Math.SQRT2) nearKept++;
          } else {
            // Never above its own height: it is lowered, or left where the sink is under the deadband.
            expect(ring.lift[at]).toBeLessThanOrEqual(ring.h[at] as number);
            sunk++;
          }
        }
      }
      expect(kept).toBeGreaterThan(1000);
      expect(sunk).toBeGreaterThan(100);
      // Paved-side vertices beside the paving whose edges all run away from it are today's too (the grass on the bank).
      expect(nearKept).toBeGreaterThan(0);
    });
  }

  it("is a ring a move made, to the bit, as one made fresh", () => {
    for (const [from, to] of [[[4, 3], [9, 5]], [[4, 3], [40, -30]], [[4, 3], [-300, 200]]] as const) {
      for (const spacing of [1, 2]) {
        withPaved(pavedRect, () => {
          const ring = createRingSamples(SEED, 0, from[0], from[1], spacing);
          expect(updateRingSamples(ring, SEED, to[0], to[1])).toBe(true);
          const fresh = createRingSamples(SEED, 0, to[0], to[1], spacing);
          expect(ring.originX).toBe(fresh.originX);
          for (const name of ["h", "hh", "lift"] as const) {
            const a = ring[name];
            const b = fresh[name];
            for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) throw new Error(`${name}[${i}] after a move to ${to}: ${a[i]} against ${b[i]}`);
          }
        });
      }
    }
  });

  it("is the sliced fill's, to the bit", () => {
    withPaved(pavedRect, () => {
      const whole = createRingSamples(SEED, 1, 4, 3, 1);
      const sliced = finish(createRingSamplesSlices(SEED, 1, 4, 3, 1));
      for (let i = 0; i < whole.lift.length; i++) expect(Object.is(whole.lift[i], sliced.lift[i])).toBe(true);
    });
  });
});

describe("the lift where no place paves ground", () => {
  it("is the upper envelope it was, to the bit, in every ring, with no hook and with one that reaches nothing", () => {
    for (const hook of [undefined, (): number => 1e9]) {
      withPaved(hook, () => {
        for (let level = 0; level < RING_COUNT; level++) {
          const ring = createRingSamples(SEED, level, 4, 3, 1);
          for (let iz = 0; iz < SIDE; iz++) {
            for (let ix = 0; ix < SIDE; ix++) {
              if (!Object.is(ring.lift[iz * SIDE + ix], oldLift(ring, ix, iz))) throw new Error(`level ${level} (${ix}, ${iz})`);
            }
          }
        }
      });
    }
  });

  it("is the same on the real terrain, where no ground is paved", () => {
    setActiveTerrainVariant(original);
    try {
      withPaved(undefined, () => {
        const ring = createRingSamples(1, 0, -300, -500, 2);
        for (let iz = 0; iz < SIDE; iz++) {
          for (let ix = 0; ix < SIDE; ix++) expect(Object.is(ring.lift[iz * SIDE + ix], oldLift(ring, ix, iz))).toBe(true);
        }
      });
    } finally {
      setActiveTerrainVariant("paved-envelope");
    }
  });
});
