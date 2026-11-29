import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import { probeDigest, probePlace, type ProbeWorld } from "../helpers/valleyOffProbe.js";
import { loadValleyWorld } from "../helpers/valleyWorld.js";

/**
 * The coast with the valleys option off, for a place with a blend and a beach that has its own relief, pinned to the number the code of release 0.2.47 (`8f433bb`, before any valley
 * existed) gives. `valleyOff.test.ts` compares the off paths with the plain coast of the same code, so a regression the two shared would pass it; this holds the coast to a number taken
 * from outside it: `git archive 8f433bb src` into a folder away from the repository, and `probeDigest` (`test/helpers/valleyOffProbe.ts`, which imports nothing of the engine) run against that
 * code gave 25714b707044f8d4 over 480 000 numbers. The pin does not move.
 */
const PIN = { count: 480000, digest: "25714b707044f8d4" };

describe("a coast with a blend and a shaped beach, and no valleys", () => {
  it("is what release 0.2.47 made of it, to the bit", async () => {
    const w = await loadValleyWorld(probePlace() as unknown as CoastOverlay);
    const v = w.variant;
    const world: ProbeWorld = {
      sample: (s, x, z) => v.sample(s, x, z),
      roadCenterX: v.roadCenterX as ProbeWorld["roadCenterX"],
      coastDistance: v.coastDistance as ProbeWorld["coastDistance"],
      roadGradeAt: w.olympic.roadGradeAt,
      coastGround: w.olympic.coastGround,
      roadCorridorOverD: w.olympic.roadCorridorOverD,
    };
    expect(probeDigest(world)).toEqual(PIN);
    expect(Object.keys(v.tunables).filter((k) => k.startsWith("VALLEYS_"))).toEqual([]);
  }, timeLimit(120_000));
});
