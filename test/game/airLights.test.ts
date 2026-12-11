import { describe, it, expect } from "vitest";
import { sourceText } from "../helpers/source.js";
import {
  AIR_LIGHT_BEHIND, AIR_LIGHT_FLOATS, AIR_LIGHTS_MOST, airLightCap, airLightScratch, keepAirLights, type AirLight,
} from "../../src/game/airLights.js";

const EYE = { x: 0, y: 0, z: 0 };
const FWD = { x: 0, y: 0, z: 1 };

function light(z: number, over: Partial<AirLight> = {}): AirLight {
  return { x: 0, y: 0, z, nx: 0, ny: 0, nz: 0, radius: 1, r: 1, g: 1, b: 1, strength: 1, ...over };
}
function keep(lights: readonly AirLight[] | null, cap: number, eye = EYE, forward = FWD) {
  const out = new Float32Array(AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS);
  const n = keepAirLights(lights, eye, forward, cap, out, airLightScratch());
  return { n, out };
}

describe("the lights a frame keeps", () => {
  it("keeps 16 on high, 8 on medium and none on low", () => {
    expect(airLightCap("high")).toBe(16);
    expect(airLightCap("medium")).toBe(8);
    expect(airLightCap("low")).toBe(0);
  });

  it("keeps none for no list, an empty list, or a cap of 0", () => {
    expect(keep(null, 8).n).toBe(0);
    expect(keep([], 8).n).toBe(0);
    expect(keep([light(3)], 0).n).toBe(0);
  });

  it("packs a facing light with a width and a height as a shaft, by half its size, and any other light with none", () => {
    const shaft = light(2, { nx: 1, width: 1.2, height: 2 });
    const noFacing = light(4, { width: 1.2, height: 2 });
    const halfGiven = light(6, { nx: 1, width: 1.2 });
    const bad = light(8, { nx: 1, width: -1, height: NaN });
    const { n, out } = keep([shaft, noFacing, halfGiven, bad], 8);
    expect(n).toBe(4);
    expect(Array.from(out.subarray(12, 16))).toEqual([expect.closeTo(0.6, 6), 1, 0, 0]);
    for (let k = 1; k < 4; k++) expect(Array.from(out.subarray(k * AIR_LIGHT_FLOATS + 12, k * AIR_LIGHT_FLOATS + 16))).toEqual([0, 0, 0, 0]);
  });

  it("packs each light's place, size, facing, colour and strength, uncut when fewer than the cap plus one are given", () => {
    const a = light(2, { x: 1, y: 2, radius: 0.1, nx: 0, ny: 1, nz: 0, r: 0.5, g: 0.6, b: 0.7, strength: 3 });
    const b = light(4, { radius: 2 });
    const c = light(6);
    const { n, out } = keep([a, b, c], 8);
    expect(n).toBe(3);
    expect(Array.from(out.subarray(0, 12))).toEqual([1, 2, 2, 0.25, 0, 1, 0, 1, expect.closeTo(0.5, 5), expect.closeTo(0.6, 5), expect.closeTo(0.7, 5), 3]);
    expect(out[AIR_LIGHT_FLOATS + 3]).toBe(2);
    expect(out[AIR_LIGHT_FLOATS + 7]).toBe(0);
    expect(out[AIR_LIGHT_FLOATS + 11]).toBe(1);
    expect(out[2 * AIR_LIGHT_FLOATS + 11]).toBe(1);
  });

  it("keeps the eight nearest of twenty equal lights, the eighth dimmer than the first", () => {
    const lights = [] as AirLight[];
    for (let d = 20; d >= 1; d--) lights.push(light(d));
    const { n, out } = keep(lights, 8);
    expect(n).toBe(8);
    for (let k = 0; k < 8; k++) expect(out[k * AIR_LIGHT_FLOATS + 2]).toBe(k + 1);
    expect(out[7 * AIR_LIGHT_FLOATS + 11]).toBeLessThan(out[11]!);
  });

  it("changes no packed strength much when a light crosses into the kept set, and a light that just entered is nearly out", () => {
    // Cap 2 of three lights: the third is the cut. Moving it from just behind the second to just ahead of it swaps who is kept.
    const slots = (thirdZ: number) => {
      const { n, out } = keep([light(5), light(6), light(thirdZ)], 2);
      expect(n).toBe(2);
      return { z: [out[2]!, out[AIR_LIGHT_FLOATS + 2]!], s: [out[11]!, out[AIR_LIGHT_FLOATS + 11]!] };
    };
    const outside = slots(6.001);
    const inside = slots(5.999);
    expect(outside.z[1]).toBe(6);
    expect(inside.z[1]).toBeCloseTo(5.999, 4);
    for (let k = 0; k < 2; k++) expect(Math.abs(outside.s[k]! - inside.s[k]!)).toBeLessThan(0.05);
    expect(inside.s[1]).toBeLessThan(0.05);
    expect(outside.s[1]).toBeLessThan(0.05);
  });

  it("fades a kept light from nothing at the cut to full strength at one and a half times the cut", () => {
    // Both at z 1, radius 1: scores are strength / 2. The second light is the cut.
    const at = (strength: number) => keep([light(1, { strength }), light(1, { strength: 1 })], 1).out[11]!;
    expect(at(1)).toBeCloseTo(0, 5);
    expect(at(1.5)).toBeCloseTo(1.5, 4);
    expect(at(1.25)).toBeCloseTo(1.25 * 0.5, 4);
  });

  it("scores a light behind the eye a quarter of the same light in front", () => {
    // Behind at distance d scores like a light in front at distance 2d (d2 = 4x, ignoring the size).
    const ahead = keep([light(2, { radius: 0.25 }), light(-1, { radius: 0.25 })], 1);
    expect(ahead.out[2]).toBe(2);
    // Same distance, one in front and one behind: the one in front is kept first.
    const pair = keep([light(-3), light(3)], 1);
    expect(pair.out[2]).toBe(3);
  });

  it("scores a light straight behind the eye exactly a quarter of the same light straight ahead", () => {
    const score = (z: number): number => {
      const scratch = airLightScratch();
      keepAirLights([light(z)], EYE, FWD, 8, new Float32Array(AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS), scratch);
      return scratch.score[0]!;
    };
    expect(score(-3)).toBe(0.25 * score(3));
  });

  it("changes no light's packed strength much as the eye turns across the lights, however it is turned", () => {
    // Two lights, one kept: the kept one fades by how far it is above the other. One lies ahead, one behind; turning the eye
    // through a whole circle in small steps carries each across the plane the old step sat on.
    const lights = [light(5), light(-2.7)];
    const strengths = (angle: number): number[] => {
      const forward = { x: Math.sin(angle), y: 0, z: Math.cos(angle) };
      const out = new Float32Array(AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS);
      const n = keepAirLights(lights, EYE, forward, 1, out, airLightScratch());
      const byLight = [0, 0];
      for (let k = 0; k < n; k++) byLight[out[k * AIR_LIGHT_FLOATS + 2]! === 5 ? 0 : 1] = out[k * AIR_LIGHT_FLOATS + 11]!;
      return byLight;
    };
    const steps = 1440;
    let worst = 0;
    let before = strengths(0);
    for (let i = 1; i <= steps; i++) {
      const now = strengths((i / steps) * 2 * Math.PI);
      for (let k = 0; k < 2; k++) worst = Math.max(worst, Math.abs(now[k]! - before[k]!));
      before = now;
    }
    expect(worst).toBeLessThan(0.05);
  });

  it("packs a facing as a unit vector, and a zero facing as zero and not facing", () => {
    const { out } = keep([light(3, { ny: 3, nz: 4 }), light(4)], 8);
    expect(Array.from(out.subarray(4, 8))).toEqual([0, expect.closeTo(0.6, 6), expect.closeTo(0.8, 6), 1]);
    expect(Array.from(out.subarray(AIR_LIGHT_FLOATS + 4, AIR_LIGHT_FLOATS + 8))).toEqual([0, 0, 0, 0]);
  });

  it("packs no colour channel below zero", () => {
    const { out } = keep([light(3, { r: -2, g: 0.5, b: -0.1 })], 8);
    expect(Array.from(out.subarray(8, 11))).toEqual([0, 0.5, 0]);
  });

  it("packs a finite strength where the score and the cut both overflow", () => {
    const { n, out } = keep([light(1, { radius: 0.25, r: 1e38, strength: 1e38 }), light(1, { radius: 0.25, r: 1e38, strength: 1e38 })], 1);
    expect(n).toBe(1);
    expect(Number.isFinite(out[11])).toBe(true);
    expect(out[11]).toBeGreaterThanOrEqual(0);
  });

  it("writes only finite floats for a light at the eye, of no size, or with NaN, and never keeps the NaN light", () => {
    const { n, out } = keep([light(0, { radius: 0 }), light(1, { x: NaN })], 8);
    expect(n).toBe(1);
    for (let i = 0; i < n * AIR_LIGHT_FLOATS; i++) expect(Number.isFinite(out[i])).toBe(true);
    expect(out[3]).toBe(0.25);
  });

  it("gives the same answer for 1,500 lights as for the nine best alone, and allocates nothing", () => {
    const lights = [] as AirLight[];
    for (let i = 0; i < 1500; i++) lights.push(light(1 + ((i * 7919) % 1500) / 10, { x: (i % 13) - 6, strength: 1 + (i % 5) }));
    const scratch = airLightScratch();
    const out = new Float32Array(AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS);
    const n = keepAirLights(lights, EYE, FWD, 8, out, scratch);
    const best = lights
      .map((l) => ({ l, s: (l.strength / (l.x * l.x + l.z * l.z + 1)) * (AIR_LIGHT_BEHIND + (1 - AIR_LIGHT_BEHIND) * (0.5 + 0.5 * (l.z / Math.hypot(l.x, l.z)))) }))
      .sort((p, q) => q.s - p.s)
      .slice(0, 9)
      .map((p) => p.l);
    const alone = keep(best, 8);
    expect(n).toBe(alone.n);
    expect(Array.from(out.subarray(0, n * AIR_LIGHT_FLOATS))).toEqual(Array.from(alone.out.subarray(0, n * AIR_LIGHT_FLOATS)));

    const scoreBefore = scratch.score;
    const outBefore = out;
    for (let i = 0; i < 100; i++) keepAirLights(lights, EYE, FWD, 8, out, scratch);
    expect(scratch.score).toBe(scoreBefore);
    expect(out).toBe(outBefore);

    const text = sourceText("game/airLights.ts");
    const start = text.indexOf("): number {", text.indexOf("export function keepAirLights"));
    const body = text.slice(start);
    expect(body).not.toContain("new ");
    expect(body).not.toContain("[]");
  });
});
