import { describe, expect, it } from "vitest";
import { OCEAN_DRY_DEPTH } from "../../src/game/oceanTables.js";
import {
  bedHeldScale, coastRead, oceanFieldFor, swellAt, swellAtInto, swellPhases, swellScratch, weggelGamma, windBedKeep,
  type SwellSample,
} from "../../src/game/oceanWaves.js";
import { coveFor, registerOlympic } from "../../src/sim/olympic.js";
import { LIP_COLUMNS, LIP_SLOTS, LipTracker } from "../../src/game/oceanBreaker.js";
import { swashCoveFor } from "../../src/game/seaEdge.js";
import { lookWater, lookWaterBed } from "../../src/game/gameLook.js";
import { SEA_LIP_SHAPE_WGSL, SEA_VERTEX_WGSL, seaLightsWgsl, seaLipShapeWgsl, seaSurfaceWgsl, seaVertexWgsl, type SeaLook } from "../../src/game/lite/seaWgsl.js";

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

/** The tiers' looks, and each held to the bed (`LookWater.bed`). */
const TIERS: SeaLook[] = [{ bump: true, loop: false }, { bump: false, loop: true }, { bump: false, loop: true, fft: true }];

describe("the hold as a look's setting (`LookWater.bed`)", () => {
  it("is off unless the look says it, and is not a number of the sea's light", () => {
    expect(lookWaterBed(undefined)).toBe(false);
    expect(lookWaterBed({})).toBe(false);
    expect(lookWaterBed({ bed: false })).toBe(false);
    expect(lookWaterBed({ bed: true })).toBe(true);
    expect(lookWater({ bed: true })).toBeNull();
    expect(lookWater({ bed: true, gloss: 0.5 })?.gloss).toBe(0.5);
  });

  it("writes nothing of the hold into the sea's text when off", () => {
    for (const look of TIERS) {
      for (const text of [seaSurfaceWgsl(look), seaVertexWgsl(look), seaLightsWgsl(look), seaLipShapeWgsl(look)]) {
        expect(text).not.toContain("bed:f32");
        expect(text).not.toContain("seaBedHere");
        expect(text).not.toContain("oceanWindBedKeep");
        expect(text).not.toContain("vOceanSwellB.w");
        expect(text).not.toContain("room");
      }
      expect(seaVertexWgsl(look)).toBe(SEA_VERTEX_WGSL);
      expect(seaLipShapeWgsl(look)).toBe(SEA_LIP_SHAPE_WGSL);
    }
  });

  it("reads the bed before the waves and holds the swell and the wind sea to it when on", () => {
    for (const look of TIERS) {
      const held: SeaLook = { ...look, bed: true };
      const surface = seaSurfaceWgsl(held);
      expect(surface).toContain("fn oceanSwellSum(p:vec2<f32>,dpx:vec2<f32>,dpy:vec2<f32>,bed:f32)->OceanSwellSum{");
      expect(surface).toContain("scale=min(scale,bedRoom/max(unbroken,1.0e-6));");
      expect(surface).toContain("fn oceanDisplace(p:vec2<f32>,bed:f32)->OceanDisplaced{");
      expect(surface).toContain("o.wind=1.0;");
      const vertex = seaVertexWgsl(held);
      expect(vertex).toContain("let oceanVertex=oceanDisplace(positionUpdated.xz,seaBedHere+(seaBedCoarse-seaBedHere)*oceanMorph);");
      expect(vertex).toContain("length(oceanVertex.env),1.0-oceanVertex.wind);");
      expect(seaLipShapeWgsl(held)).toContain("oceanDisplace(o.xz,1.0e6);");
      if (look.loop) {
        expect(surface).toContain("o.wind=oceanWindBedKeep(sum.room,chop);");
        expect(seaLightsWgsl(held)).toContain("let wSurfaceHeight=wOceanHeight+wWind.y*wWindAmp*(1.0-input.vOceanSwellB.w);");
      }
    }
  });
});

describe("the breaker's crests held to the bed", () => {
  const cove = swashCoveFor(SEED);
  /** The profile's depth at a point, the bed the coast's own profiles say is there. */
  const still = swellPhases(field, 0);
  const profileDepth = (x: number, z: number): number => swellAt(field, still, x, z).depth;
  const STEPS = Array.from({ length: 300 }, (_, i) => i * 0.2);

  function run(tracker: LipTracker, each: (data: Float32Array, plunges: number) => void): void {
    for (const t of STEPS) {
      tracker.update(t, swellPhases(field, t), 0);
      each(tracker.state.data, tracker.plunges.count);
    }
  }

  function live(data: Float32Array, column: number): boolean {
    for (let s = 0; s < LIP_SLOTS; s++) if ((data[(s * LIP_COLUMNS + column) * 4 + 1] as number) > 0) return true;
    return false;
  }

  it("leaves every slot and plunge as the profile's where the bed is as deep as the profile or deeper (off: Day Hike's)", () => {
    const open = new LipTracker(field, cove);
    const deep = new LipTracker(field, cove, (x, z) => profileDepth(x, z) + 1);
    let slots = 0;
    let plunges = 0;
    for (const t of STEPS) {
      const phases = swellPhases(field, t);
      open.update(t, phases, 0);
      deep.update(t, phases, 0);
      expect(Array.from(deep.state.data)).toEqual(Array.from(open.state.data));
      expect(deep.plunges.count).toBe(open.plunges.count);
      for (let i = 0; i < LIP_COLUMNS; i++) if (live(open.state.data, i)) slots++;
      plunges += open.plunges.count;
    }
    // The run sees curls and plunges, so the sameness is not of nothing.
    expect(slots).toBeGreaterThan(0);
    expect(plunges).toBeGreaterThan(0);
  });

  it("gives no crest a slot and makes no plunge over made ground the profile takes for water", () => {
    const land = new LipTracker(field, cove, () => -2.3);
    run(land, (data, plunges) => {
      for (let i = 0; i < LIP_COLUMNS; i++) expect(live(data, i)).toBe(false);
      expect(plunges).toBe(0);
    });
  });

  it("frees the slots only in the columns over a quay, the rest as the profile's", () => {
    const quay = (z: number): boolean => Math.abs(z - cove.z0) <= 20;
    const open = new LipTracker(field, cove);
    const held = new LipTracker(field, cove, (x, z) => (quay(z) ? 0 : profileDepth(x, z) + 1));
    let kept = 0;
    for (const t of STEPS) {
      const phases = swellPhases(field, t);
      open.update(t, phases, 0);
      held.update(t, phases, 0);
      for (let i = 0; i < LIP_COLUMNS; i++) {
        const z = cove.z0 - LIP_COLUMNS / 2 + i;
        if (quay(z)) expect(live(held.state.data, i)).toBe(false);
        else {
          for (let s = 0; s < LIP_SLOTS; s++) {
            const o = (s * LIP_COLUMNS + i) * 4;
            expect(Array.from(held.state.data.subarray(o, o + 4))).toEqual(Array.from(open.state.data.subarray(o, o + 4)));
          }
          if (live(open.state.data, i)) kept++;
        }
      }
    }
    expect(kept).toBeGreaterThan(0);
  });
});
