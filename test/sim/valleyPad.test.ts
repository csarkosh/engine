import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { SLOPE_LO } from "../../src/sim/vegetation.js";
import { PAD_CUT_MAX, PAD_CUT_SOFT } from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The pad of the bend where the road inland leaves the coast highway: the hill the two corridors leave between them is cut to a cone standing on the roads' grade and rising 1 in 3 from 58 m out of the
 * farther road. Over 200 valleys: nothing within 60 m of both centre lines stands more than 4 m over the higher road's grade, and the slope there is under the rock threshold;
 * except where the pad's depth limit acts: the cut is never deeper than `PAD_CUT_MAX` (90 m), so a wall that the cone would have cut deeper than that (in a canyon it was 254 m) is left
 * standing, and there the "4 m" and slope rules are the wall's own, and the rule is the limit: no point is cut more than 90 m. `PADDED.held` is how much of the cut the limit left standing; the rules are skipped
 * only where it is over a centimetre (the limit's soft margin begins at 85 m of cut), and the limit acts on a quarter of the valleys at most (at 35 m it acted on 157 of 200, and brought the bare mound back).
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const SEEDS = [20261121, 7, 42, 1, 99, 24301, 2234311469, 3, 8, 5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const KS = [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5];

function span(seed: number, k: number): { startX: number; startZ: number } {
  const sp = world.olympic.bridgeSpanFor(seed, k) as { xA: number; xB: number };
  const r = world.olympic.inlandRoadAt(seed, k, Math.max(sp.xA, sp.xB) + 1) as NonNullable<ReturnType<typeof world.olympic.inlandRoadAt>>;
  return { startX: r.startX, startZ: r.startZ };
}

describe("the pad where the road inland leaves the highway", () => {
  it("leaves nothing more than 4 m over the higher road's grade within 60 m of both centre lines, and a slope under the rock threshold", () => {
    let valleys = 0;
    let points = 0;
    let worstOver = -Infinity;
    let steepest = 0;
    let steepest150 = 0;
    let deepest = 0;
    let heldPoints = 0;
    let touched = 0;
    for (const seed of SEEDS) {
      for (const k of KS) {
        const { startX, startZ } = span(seed, k);
        valleys++;
        let valleyHeld = 0;
        for (let x = startX; x <= startX + 330; x += 5) {
          for (let z = startZ - 320; z <= startZ + 320; z += 5) {
            const hw = world.olympic.roadFrameAt(seed, x, z);
            const dH = Math.abs(hw.u) / Math.sqrt(1 + hw.uDz * hw.uDz);
            const fi = world.olympic.inlandRoadFrameAt(seed, x, z);
            if (fi === null) continue;
            const dI = Math.abs(fi.u);
            if (dH >= 150 || dI >= 150) continue;
            // The depth limit: how deep the pad cut the ground the valley made, and how much of the cut it left standing.
            const before = world.olympic.valleyGroundOver(seed, x, z, 0, 0, world.olympic.coastGround(seed, x, z).ground);
            const padded = world.olympic.valleyPadOver(seed, x, z, before);
            const held = padded === before ? 0 : world.valleys.PADDED.held;
            deepest = Math.max(deepest, before.h - padded.h);
            if (held > 0.01) { heldPoints++; valleyHeld = Math.max(valleyHeld, held); }
            const ground = world.sample(seed, x, z);
            const slope = Math.hypot(ground.dx, ground.dz);
            // Where the limit holds the ground up (more than a quarter metre of the cut left standing) the wall is the terrain's own (its slope there is the valley's, to the digit): the limit is the rule there.
            if (held > 0.01) continue;
            steepest150 = Math.max(steepest150, slope);
            if (dH >= 60 || dI >= 60) continue;
            const road = world.olympic.inlandRoadAt(seed, k, x) as NonNullable<ReturnType<typeof world.olympic.inlandRoadAt>>;
            const grade = Math.max(world.olympic.roadGradeAt(seed, z).h, road.grade);
            worstOver = Math.max(worstOver, ground.h - grade);
            // The corridors' own cut and fill slopes (30 m either side of a centre line) are theirs, as on the highway elsewhere: the pad's is the ground beyond both, on the pad itself, not the estuary's own banks below the roads' grade.
            if (dH > 31 && dI > 31 && ground.h > grade - 3) steepest = Math.max(steepest, slope);
            points++;
          }
        }
        if (valleyHeld > 0.5) touched++;
      }
    }
    expect(valleys).toBe(200);
    // The limit: never deeper than 35 m plus the soft margin, and it acts on a good share of the valleys (their pads would have been cut deeper).
    expect(deepest).toBeLessThanOrEqual(PAD_CUT_MAX + PAD_CUT_SOFT);
    expect(heldPoints).toBeGreaterThan(0);
    expect(touched).toBeLessThan(60);
    console.log(`valleyPad: the depth limit acts on ${touched} of ${valleys} valleys (${heldPoints} points held), the deepest cut ${deepest.toFixed(2)} m`);
    expect(points).toBeGreaterThan(20000);
    expect(worstOver).toBeLessThanOrEqual(4);
    expect(steepest).toBeLessThan(SLOPE_LO);
    // Over the whole bend (150 m of both roads) the corridors' own cut and fill slopes beside the roads are what is steep, as they are along the highway: a bound only, that the bend has no cliff of its own.
    expect(steepest150).toBeLessThan(4);
  }, timeLimit(300_000));

  it("has exact slopes in the sample across the pad's cone and its edge", () => {
    const rand = rng(77);
    const e = 1e-3;
    let checked = 0;
    let cut = 0;
    for (const seed of SEEDS.slice(0, 10)) {
      for (const k of [0, 1, -1, 2]) {
        const { startX, startZ } = span(seed, k);
        for (let i = 0; i < 400; i++) {
          const x = startX - 100 + rand() * 600;
          const z = startZ + (rand() - 0.5) * 700;
          const here = world.sample(seed, x, z);
          const dxFd = (world.sample(seed, x + e, z).h - world.sample(seed, x - e, z).h) / (2 * e);
          const dzFd = (world.sample(seed, x, z + e).h - world.sample(seed, x, z - e).h) / (2 * e);
          if (Math.abs(dxFd - here.dx) > 3e-5 * (1 + Math.abs(here.dx)) || Math.abs(dzFd - here.dz) > 3e-5 * (1 + Math.abs(here.dz))) {
            throw new Error(`seed ${seed} valley ${k} at ${x - startX}, ${z - startZ}: dx ${here.dx} against ${dxFd}, dz ${here.dz} against ${dzFd}`);
          }
          checked++;
          const c = world.olympic.coastGround(seed, x, z);
          if (world.olympic.valleyGroundOver(seed, x, z, c.u, c.uDz, c.ground).h - here.h > 5) cut++;
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
    expect(cut).toBeGreaterThan(100);
  }, timeLimit(120_000));

  it("does nothing beyond its reach: 600 m inland of the highway the sample is the ground the valley made", () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const { startX, startZ } = span(seed, 0);
      const x = startX + 600;
      for (const dz of [-250, -150, -60, 40, 130]) {
        const z = startZ + dz;
        const road = world.olympic.inlandRoadFrameAt(seed, x, z);
        if (road !== null && Math.abs(road.u) < 31) continue;
        const c = world.olympic.coastGround(seed, x, z);
        expect(world.sample(seed, x, z).h).toBe(world.olympic.valleyGroundOver(seed, x, z, c.u, c.uDz, c.ground).h);
      }
    }
  });
});
