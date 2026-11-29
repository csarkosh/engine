import { describe, expect, it } from "vitest";
import { OCEAN_DRY_DEPTH } from "../../src/game/oceanTables.js";
import {
  bedHeldScale, coastRead, oceanFieldFor, swellAt, swellAtInto, swellPhases, swellScratch, weggelGamma, windBedKeep,
  type SwellSample,
} from "../../src/game/oceanWaves.js";
import { coveFor, registerOlympic } from "../../src/sim/olympic.js";

registerOlympic(null);

const SEED = 20261129;
const field = oceanFieldFor(SEED);
const COVE_Z = coveFor(SEED).z0;
/** Seconds across a few of the swell's periods. */
const TIMES = [0, 2, 4, 6, 8, 10, 13, 17];

/** The point `d` metres from the profile's coastline (negative at sea) on the cove's centre line. */
function at(d: number): [number, number] {
  return [coastRead(field.tables, COVE_Z)[0] + d, COVE_Z];
}

/** What a sample draws: its displacement, its slopes and its cap. */
function drawn(s: SwellSample): number[] {
  return [s.height, s.dx, s.dz, s.slopeX, s.slopeZ, s.normalY, s.scale];
}

describe("the swell held to the bed", () => {
  it("leaves the deep water's swell as the profile draws it", () => {
    for (const d of [-900, -600, -300, -150]) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = swellPhases(field, t);
        expect(drawn(swellAt(field, phases, x, z, 200))).toEqual(drawn(swellAt(field, phases, x, z)));
      }
    }
  });

  it("leaves the surf as it was where the bed is the profile's own (Day Hike's beaches)", () => {
    let surf = 0;
    for (let d = -400; d <= 0; d += 2) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = swellPhases(field, t);
        const open = swellAt(field, phases, x, z);
        if (open.depth < OCEAN_DRY_DEPTH) continue;
        if (open.broken) surf++;
        expect(drawn(swellAt(field, phases, x, z, open.depth))).toEqual(drawn(open));
      }
    }
    // The run crosses the break, where the profile's own cap is what holds the wave.
    expect(surf).toBeGreaterThan(0);
  });

  it("draws nothing at the waterline or on land, where the profile says there is water", () => {
    for (const d of [-150, -60, -20]) {
      const [x, z] = at(d);
      for (const t of TIMES) {
        const phases = swellPhases(field, t);
        expect(Math.abs(swellAt(field, phases, x, z).height)).toBeGreaterThan(0);
        for (const bed of [0, -2.5]) {
          const s = swellAt(field, phases, x, z, bed);
          for (const v of [s.height, s.dx, s.dz, s.slopeX, s.slopeZ]) expect(Math.abs(v)).toBe(0);
          expect(s.room).toBe(0);
        }
      }
    }
  });

  it("holds the drawn height to γ_b times a shallow bed, and leaves the wind sea the rest", () => {
    const scratch = swellScratch(field);
    for (const d of [-300, -150, -60]) {
      const [x, z] = at(d);
      for (const bed of [0.25, 0.5, 1, 2, 3, 4]) {
        for (const t of TIMES) {
          const s = swellAtInto(field, swellPhases(field, t), x, z, scratch, bed);
          const gamma = weggelGamma(s.unbroken, scratch.weggelA, scratch.weggelB, field.tp);
          expect(s.unbroken * s.scale).toBeLessThanOrEqual(gamma * bed * (1 + 1e-9));
          // The crest stands at most half the held height above the level: under γ_b/2 of the depth.
          expect(Math.abs(s.height)).toBeLessThanOrEqual(0.5 * gamma * bed * (1 + 1e-9));
          expect(s.room).toBeCloseTo(Math.max(gamma * bed - s.unbroken * s.scale, 0), 9);
        }
      }
    }
  });

  it("scales by the bed's room, and is the profile's scale where the bed leaves room", () => {
    expect(bedHeldScale(1, 2, 0.8, 10)).toBe(1);
    expect(bedHeldScale(0.6, 2, 0.8, 10)).toBe(0.6);
    expect(bedHeldScale(1, 2, 0.8, 1)).toBeCloseTo(0.4, 12);
    expect(bedHeldScale(1, 2, 0.8, 0)).toBe(0);
    expect(bedHeldScale(1, 2, 0.8, -3)).toBe(0);
  });

  it("gives the wind sea the room the swell leaves, and none where there is none", () => {
    expect(windBedKeep(2, 1)).toBe(1);
    expect(windBedKeep(0.5, 1)).toBe(0.5);
    expect(windBedKeep(0, 1)).toBe(0);
    expect(windBedKeep(Infinity, 1)).toBe(1);
  });
});
