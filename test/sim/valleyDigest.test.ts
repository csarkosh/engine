import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { AXIS, PRO, VALLEYED, axisInto, makeValley, profileInto, resolveValleys, valleyInto, valleyZOf } from "../../src/sim/valleys.js";
import { bayPlace, loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The ground of a coast with valleys, to the bit, pinned as the engine's terrain is in `kernelDigest.test.ts`: the digests below were taken from
 * the first implementation that passed its tests, and a valley's arithmetic, and its order, are the world's identity (two peers must agree on it).
 * `kernelDigest.test.ts` holds the coast with none; this holds the coast with `valleys: {}`. A digest that moves means the arithmetic moved:
 * put the arithmetic back, never the digest. They are not in `kernelDigest.test.ts` because its pins are the proof that the option off moves nothing.
 */

/** Folds doubles into 64 bits, by their own bits. */
class Digest {
  private a = 0x811c9dc5 | 0;
  private b = 0x01000193 | 0;
  private readonly f = new Float64Array(1);
  private readonly u = new Uint32Array(this.f.buffer);
  count = 0;
  add(n: number): void {
    this.f[0] = n;
    const lo = this.u[0] as number, hi = this.u[1] as number;
    this.a = Math.imul(this.a ^ lo, 0x01000193);
    this.a = Math.imul(this.a ^ hi, 0x01000193);
    this.b = Math.imul(this.b ^ hi, 0x85ebca6b) + lo | 0;
    this.b = (this.b << 13) | (this.b >>> 19);
    this.count++;
  }
  hex(): string {
    return (this.a >>> 0).toString(16).padStart(8, "0") + (this.b >>> 0).toString(16).padStart(8, "0");
  }
}

const SEEDS = [20261121, 1, 6, 24301];

/** What a valley's arithmetic is made of, on a ground of its own (no coast): the axis, the profile, the stage. */
function arithmetic(): { digest: string; count: number } {
  const d = new Digest();
  const r = resolveValleys({});
  const rand = rng(0x5a11);
  for (const seed of SEEDS) {
    for (const k of [0, 1, -2, 5]) {
      const v = makeValley(seed, k, valleyZOf(seed, k, 0, r), -400 + 30 * rand(), 60 + 70 * rand(), r);
      for (let i = 0; i < 400; i++) {
        const s = i < 250 ? -460 + rand() * 2500 : rand() * 26000;
        axisInto(v, s);
        profileInto(v, s);
        d.add(AXIS.a); d.add(AXIS.aD);
        for (const key of ["wf", "wfD", "ws", "wsD", "fl", "flD", "wS", "wEst", "wRiver", "wBasin", "wb", "wChan"] as const) d.add(PRO[key]);
        const z = AXIS.a + (rand() - 0.5) * 2 * (PRO.wf + PRO.ws);
        const x = v.cx + s;
        const bh = 20 + 0.04 * s + 30 * rand();
        if (valleyInto(v, x, z, x + 400, 0.1, bh, 0.04, 0.01)) { d.add(VALLEYED.h); d.add(VALLEYED.dx); d.add(VALLEYED.dz); } else d.add(bh);
      }
    }
  }
  return { digest: d.hex(), count: d.count };
}

describe("the pinned ground of a coast with valleys", () => {
  it("pins the valley's own arithmetic, the axis, the profile and the stage", () => {
    const got = arithmetic();
    expect(got.count).toBe(PIN.arithmetic.count);
    expect(got.digest).toBe(PIN.arithmetic.digest);
  });

  it("pins the sample of a place with valleys, to the bit, outside the road's corridor", async () => {
    for (const [name, place] of [["plain", plain({ valleys: {} })], ["bay", bayPlace({ valleys: {} })]] as const) {
      const world = await loadValleyWorld(place);
      const d = new Digest();
      for (const seed of SEEDS) {
        const rand = rng(seed ^ 0xd16e57);
        for (let i = 0; i < 2500; i++) {
          // Mostly inside a valley's reach, the first valleys of the coast and some of the rest.
          const k = [0, 1, -1, 2, 7][i % 5] as number;
          const z = (world.olympic.valleyZAt(seed, k) as number) + (rand() - 0.5) * 3600;
          const coast = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
          const x = coast + (i % 4 === 0 ? (rand() - 0.7) * 300 : rand() * (i % 4 === 1 ? 1600 : i % 4 === 2 ? 6000 : 22000));
          if (Math.abs(world.olympic.roadFrameAt(seed, x, z).u) < 40) continue;
          const g = world.sample(seed, x, z);
          d.add(g.h); d.add(g.dx); d.add(g.dz);
        }
      }
      expect({ name, count: d.count, digest: d.hex() }).toEqual({ name, ...PIN.sample[name] });
    }
  }, timeLimit(120_000));
});

describe("the pinned deck of a coast with valleys", () => {
  it("pins the bridge's spans, the raised grade line and the highway's ground over and about them, to the bit", async () => {
    for (const [name, place] of [["plain", plain({ valleys: {} })], ["bay", bayPlace({ valleys: {} })]] as const) {
      const world = await loadValleyWorld(place);
      const d = new Digest();
      for (const seed of SEEDS) {
        for (const k of [0, 1, -1, 2, -3, 5]) {
          const span = world.olympic.bridgeSpanFor(seed, k);
          if (span === null) throw new Error("no span");
          for (const key of ["zA", "zB", "xA", "xB", "gradeA", "gradeB", "deckH", "waterHalfWidth", "channelHalf", "narrowsS"] as const) d.add(span[key]);
          for (let i = 0; i < 90; i++) {
            const z = span.zA - 520 + ((span.zB - span.zA + 1040) * i) / 89;
            const g = world.olympic.roadGradeAt(seed, z);
            d.add(g.h); d.add(g.dz);
            for (const u of [0, 3, 12, 25]) {
              const s = world.sample(seed, world.olympic.roadCenterX(seed, z) + u, z);
              d.add(s.h); d.add(s.dx); d.add(s.dz);
            }
          }
        }
      }
      expect({ name, count: d.count, digest: d.hex() }).toEqual({ name, ...PIN.deck[name] });
    }
  }, timeLimit(120_000));
});

/**
 * Re-pinned for the look of round 1 (the unreleased branch; each moved on purpose), for round 2's walls (the floor's edge no longer sheared into scarps), its river (a wander of 0.32 of the floor's half-width
 * over 700 m, not 0.2 over 900) and its harbour's head (the estuary 660 m longer, its banks tapering over 480 m and ending in different places). Before and after, in order (round 0, round 1, the walls, the river, the head):
 * - arithmetic: 108244 numbers `a26d6da8a06087d8` -> 107726 `1da00e9ddb10d5a3` -> 107684 `09f9b61dd34f0fe8` -> 107684 `ecb6bef71cec5494` -> 107682 `0803726287231f5a` -> 107682 `80ce4dbf71c0de88` (round 3: the river's bed width and edge) -> `acc988d45c4f2252` (round 3: the river held off the road inland's side).
 * - sample, plain: `ef28113fee8d7fe3` -> `162088aec4428c6a` -> `d79592f36e822bcc` -> `9f8d60260ce1eb6e` -> `1a144b155a3291af` -> `ca19ea352b6dd616` -> `79644f924126f55a` (the road inland's corridor, and the river held off it) -> `6e2960b8f497708d` (round 4: the pad of the bend where the road inland leaves the highway); bay: `14d8ed6f89531398` -> `39dc35f228bc3f78` -> `cc3b0da6934f38eb` -> `b932ecf4b422e302` -> `dc31f253bcc835ce` -> `d0b61d83ae056c32` -> `42d18443e69e62e1` -> `8d7fd44656665499` (the same counts).
 * - deck, plain: `736d36fe2d9170a6` -> `a1adab19ad41e43b` -> `bba507178b8f74c3` (unmoved after round 1: neither the river nor the head is near the highway) -> `ad6224cdecdf7a4e` (round 3: the road inland leaves the highway at the end of the span, and its corridor is laid over the highway's ground for the first 30 m) -> `2a93083a97b32a5e` (round 4: the pad cuts the hill between the roads) -> `fd49a40cb34c8b82` (round 5: the pad's cut is held to 35 m); bay: `925774a2a44c836b` -> `5c8bd1eaafe85304` -> `8ff42cf75185f6c2` (unmoved after round 1) -> `c8d5c6f47eb64eda` (round 3, as plain) -> `e1d354d8b1357446` (round 4, as plain) -> `54746a7a008d2102` (round 5, as plain).
 * Round 6 (the river's bed, `riverBedInto`; the plateau's wavelength 7 km -> 18 km, so the floor and the river's divides are in different places): the arithmetic digest `acc988d45c4f2252` -> `61bbdbd517fcb266` (the same
 * count: the floor beyond the head of tide and the river's cut are both in it), the sample's `0af9140dff7ff9f3` -> `6bef1543ea12f022` (bay `0f379c3cd17469db` -> `3645c79a88aef7b0`); the deck's are unmoved (neither the river
 * nor the plateau is near the highway).
 * Round 7 (riffles and pools in the river's bed): the arithmetic digest `61bbdbd517fcb266` -> `1e4fe2a0330d7203` (the same count), the sample's `6bef1543ea12f022` -> `57226000682100c3` (bay `3645c79a88aef7b0` -> `6916dc6d3938cbe1`); the deck's
 * are unmoved. The bed's own pin (`riverBed.test.ts`) is unmoved: the riffles and pools are laid over the level, not in it.
 * Round 5 (the pad's depth limit, `PAD_CUT_MAX` 35 m): the arithmetic digest is unmoved (the pad is not in it); the sample's moved (`6e2960b8f497708d` -> `0af9140dff7ff9f3`, bay `8d7fd44656665499` -> `0f379c3cd17469db`) and the deck's, because
 * the pad's cut (254 m deep in a canyon) is now held to 35 m, and 157 of 200 valleys have ground standing in the bend that the cone would have cut away; the pad is under the highway's corridor and the sample's points here are in its reach.
 * Round 8 (the pad's depth limit reconsidered: `PAD_CUT_MAX` 35 m -> 90 m): the uncapped cut's deepest point per valley, over the 200 valleys, has p50 58 m, p75 90 m, p90 124 m, p95 143 m, max 254 m; at 35 m the limit
 * acted on 157 valleys and brought back the bare mound the pad was made to remove, at 90 m on 50 (25%: "fewer than 1 in 10" needs 125 m, over the 90 m the designer set as the most). The deck's digests return to round 4's
 * (`2a93083a97b32a5e`, bay `e1d354d8b1357446`: the highway's own points never meet a cut over 90 m), the sample's: `57226000682100c3` -> `b1fa98e54d685f72` (bay `6916dc6d3938cbe1` -> `1f765c447d14398c`).
 * Round 9 (a creek near a divide: the bed's half-width, the banks' 1 in k and the bars scale with the reach's stage factor, and the creek's bed is cut under the lattice's so that its water is 0.15 m deep at least): the arithmetic digest
 * `1e4fe2a0330d7203` -> `caf2cda42b628e4e` (the same count), the sample's `d07d33752168332d` -> `b1fa98e54d685f72` (bay `26cc27b8669ac1f0` -> `1f765c447d14398c`); the deck's are unmoved.
 * Round 10 (the river's banks: the lower bank steepened so that the water has banks, `RIVER_BANK_MID` 8 -> 3.2 (plus or minus 0.4), `RIVER_BANK_CUT` 3 -> 2.8, the creek's banks no longer steepened further): the arithmetic digest `caf2cda42b628e4e` -> `82c03fe6f1662e10`, the sample's
 * `b1fa98e54d685f72` -> `4bff988cd1610ec4` (bay `1f765c447d14398c` -> `d0350331191a72ad`); the deck's are unmoved. A bank steeper than 1 in 3 with the pools' scoop laid at its foot is over the rock threshold (0.55), which is why the straight bank is 1 in 3.2 and the cut one 1 in 2.8.
 * Round 11 (the cost round: a point on the flat floor up the valley no longer asks for the mountain ground it replaces, so the share of it the floor kept, up to 3 m, is faded out over the inner half of the side and gone on the flat floor from 600 m beyond
 * the head of tide, `RELIEF_FADE_FROM` and `RELIEF_FADE_S1`; the estuary and the banks below that keep it, bit for bit, as the deck's digests, the spans and every stage the game reads are unmoved): the arithmetic digest `82c03fe6f1662e10` -> `7c12680cb88f88ac`
 * (the same count), the sample's `4bff988cd1610ec4` -> `1b7b9f5cd1500198` (bay `d0350331191a72ad` -> `ba917e8f60a080d8`); the deck's are unmoved. Moved: only ground beyond the head of tide, by at most 3 m (valley 0 of seed 20261121: 2.95 m), where the floor sits.
 */
const PIN = {
  arithmetic: { count: 107682, digest: "7c12680cb88f88ac" },
  sample: { plain: { count: 28260, digest: "1b7b9f5cd1500198" }, bay: { count: 28260, digest: "ba917e8f60a080d8" } },
  deck: { plain: { count: 30480, digest: "2a93083a97b32a5e" }, bay: { count: 30480, digest: "e1d354d8b1357446" } },
} as {
  arithmetic: { count: number; digest: string };
  sample: Record<"plain" | "bay", { count: number; digest: string }>;
  deck: Record<"plain" | "bay", { count: number; digest: string }>;
};
