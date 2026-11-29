import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { loadValleyWorld, plain, rng, type ValleyWorld } from "../helpers/valleyWorld.js";

/**
 * A coast with no `valleys` is the coast it always was, to the bit, and its level id is what it was. `kernelDigest.test.ts` pins
 * that for the coast with no place at all; this holds it for a place, point by point against the coast with none, over every
 * way the world asks the ground a question.
 */

const SEEDS = [20261121, 1, 7, 2234311469];
const POINTS_PER_SEED = 10_000;

/** Places over the coast: the sea, the shore, the road, the blend and the massif, with a share drawn in close to the road and the cove. */
function places(seed: number, n: number, world: ValleyWorld, each: (x: number, z: number) => void): void {
  const r = rng(seed ^ 0x7a11e5);
  for (let i = 0; i < n; i++) {
    const kind = i % 5;
    const z = kind === 4 ? (r() - 0.5) * 900 : (r() - 0.5) * 24000;
    const coast = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
    const x = kind === 0 ? coast + (r() - 0.5) * 120 : kind === 1 ? (world.variant.roadCenterX as (s: number, z: number) => number)(seed, z) + (r() - 0.5) * 80 : coast - 400 + r() * 5000;
    each(x, z);
  }
}

describe("a coast with no valleys", () => {
  it("gives the ground, the grade, the corridor and every hook of the plain coast, to the bit, over tens of thousands of points", async () => {
    const none = await loadValleyWorld(null);
    const place = await loadValleyWorld(plain());
    const explicit = await loadValleyWorld(plain({ valleys: undefined }));
    const same = (a: number, b: number, what: string): void => {
      if (!Object.is(a, b)) throw new Error(`${what}: ${a} against ${b}`);
    };
    let count = 0;
    for (const seed of SEEDS) {
      const roadFrame = (w: ValleyWorld, x: number, z: number): { u: number; uDz: number } => w.olympic.roadFrameAt(seed, x, z);
      places(seed, POINTS_PER_SEED, none, (x, z) => {
        for (const other of [place, explicit]) {
          const a = none.sample(seed, x, z);
          const b = other.sample(seed, x, z);
          same(a.h, b.h, `h ${seed} ${x} ${z}`);
          same(a.dx, b.dx, `dx ${seed} ${x} ${z}`);
          same(a.dz, b.dz, `dz ${seed} ${x} ${z}`);
          const ga = none.olympic.roadGradeAt(seed, z);
          const gb = other.olympic.roadGradeAt(seed, z);
          same(ga.h, gb.h, "grade h");
          same(ga.dz, gb.dz, "grade dz");
          const fa = roadFrame(none, x, z);
          const fb = roadFrame(other, x, z);
          same(fa.u, fb.u, "u");
          same(fa.uDz, fb.uDz, "uDz");
          const ca = none.olympic.coastGround(seed, x, z);
          const cb = other.olympic.coastGround(seed, x, z);
          same(ca.ground.h, cb.ground.h, "coast h");
          same(ca.ground.dx, cb.ground.dx, "coast dx");
          same(ca.ground.dz, cb.ground.dz, "coast dz");
          const ra = none.olympic.roadCorridorOverD(seed, z, ca.u, ca.uDz, ca.ground);
          const rb = other.olympic.roadCorridorOverD(seed, z, cb.u, cb.uDz, cb.ground);
          same(ra.h, rb.h, "corridor h");
          same(ra.dx, rb.dx, "corridor dx");
          same(ra.dz, rb.dz, "corridor dz");
          same(none.olympic.roadCenterX(seed, z), other.olympic.roadCenterX(seed, z), "road centre");
          same(none.olympic.duneD(seed, x, z, fa.u, fa.uDz, a).h, other.olympic.duneD(seed, x, z, fb.u, fb.uDz, b).h, "dune");
          for (const hook of ["coastDistance", "roadDistance", "coveMask"] as const) {
            same(
              (none.variant[hook] as (s: number, x: number, z: number) => number)(seed, x, z),
              (other.variant[hook] as (s: number, x: number, z: number) => number)(seed, x, z),
              hook,
            );
          }
          count++;
        }
      });
    }
    expect(count).toBe(SEEDS.length * POINTS_PER_SEED * 2);
  }, timeLimit(180_000));

  it("adds no key to the coast's tunables, and keeps the level id", async () => {
    const none = await loadValleyWorld(null);
    const place = await loadValleyWorld(plain());
    const explicit = await loadValleyWorld(plain({ valleys: undefined }));
    for (const w of [none, place, explicit]) {
      expect(Object.keys(w.variant.tunables).filter((k) => k.startsWith("VALLEYS_"))).toEqual([]);
    }
    expect(Object.keys(place.variant.tunables).sort()).toEqual(Object.keys(none.variant.tunables).sort());
    for (const seed of SEEDS) {
      // A place with no tunables of its own is the plain coast: the very same level.
      expect(place.levelId(seed)).toBe(none.levelId(seed));
      expect(explicit.levelId(seed)).toBe(none.levelId(seed));
    }
  }, timeLimit(60_000));

  it("is a different level, and a different one for each of its numbers, once valleys are asked for", async () => {
    const none = await loadValleyWorld(plain());
    const on = await loadValleyWorld(plain({ valleys: {} }));
    const spaced = await loadValleyWorld(plain({ valleys: { spacing: 12000 } }));
    const deck = await loadValleyWorld(plain({ valleys: { deck: 11 } }));
    const again = await loadValleyWorld(plain({ valleys: {} }));
    expect(Object.keys(on.variant.tunables).filter((k) => k.startsWith("VALLEYS_")).length).toBeGreaterThan(5);
    for (const seed of SEEDS) {
      const ids = [none, on, spaced, deck].map((w) => w.levelId(seed));
      expect(new Set(ids).size).toBe(4);
      expect(again.levelId(seed)).toBe(on.levelId(seed));
      expect(on.levelId(seed)).toBe(on.levelId(seed));
      expect(on.passHash(seed)).not.toBe(none.passHash(seed));
    }
    expect(on.variant.tunables.VALLEYS_SPACING).toBe(9000);
    expect(spaced.variant.tunables.VALLEYS_SPACING).toBe(12000);
  }, timeLimit(60_000));
});
