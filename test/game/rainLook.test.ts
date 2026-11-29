import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { ENGINE_LOOK, ENGINE_RAIN_LOOK, gameLook, lookRain } from "../../src/game/gameLook.js";
import { LENS } from "../../src/game/lensParams.js";
import { lensStrengthUnder } from "../../src/game/lensParams.js";
import { RAIN_WGSL, rainVertexWgsl } from "../../src/game/lite/rain.js";
import { LENS_WGSL } from "../../src/game/lite/postWgsl.js";
import { lensUniforms } from "../../src/game/postFrame.js";
import { createRainField, emptyRainStageUniforms, rainLit } from "../../src/game/rainField.js";
import { RAIN_BOX, RAIN_CLASSES, RAIN_FADE_NEAR, RAIN_FOLD_S, rainFadeNearAt, rainSpeedsUnder } from "../../src/game/rainParams.js";
import { WEATHER_PRESETS } from "../../src/game/weather.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The rain's and the lens's text and records as they were before `GameLook.rain` was added (taken from the code before it). */
const DIGESTS = {
  vertex: "cac251ce7514550049ab90d8643162c38d5e5f781f5dc90aa5a45078517f2ec1",
  covered: "65ffb93a0741af5ff67232565be0814cc22eb277b3d63117034e3eb3433b0b77",
  fragment: "3740c46a73dcf086a04a63e24c27eb918cf053a05a916b85ebe37cee9e612274",
  uniforms: "b43d3952a4c4b0b0a57201e4de1812beffad204ec8a91baf9a0033fdf2f59893",
  lens: "afe3aebfc0ffdcb64cc66ca2d66039b70da5389e002a3450d671e8853c9f471c",
  lensUniforms: "fbfc04f94f7264c023c7ff28c8ca083236de56b8c146c6f8c29e88ef133553da",
};

describe("a look with no rain of its own", () => {
  it("has none, and every number at the engine's own is none", () => {
    expect(ENGINE_LOOK.rain).toBeUndefined();
    expect(gameLook({ exposure: 1.2 }).rain).toBeUndefined();
    expect(lookRain(undefined)).toBeNull();
    expect(lookRain({})).toBeNull();
    expect(lookRain({ speed: 1, light: 0, near: 0.6, lens: 1 })).toBeNull();
    expect(lookRain({ speed: Number.NaN })).toBeNull();
  });

  it("leaves the rain's stages, records and the lens's text exactly as they were", () => {
    expect(sha(RAIN_WGSL.vertex)).toBe(DIGESTS.vertex);
    expect(sha(RAIN_WGSL.vertexCovered)).toBe(DIGESTS.covered);
    expect(sha(RAIN_WGSL.fragment)).toBe(DIGESTS.fragment);
    expect(sha(JSON.stringify(emptyRainStageUniforms()))).toBe(DIGESTS.uniforms);
    expect(sha(LENS_WGSL)).toBe(DIGESTS.lens);
    expect(sha(JSON.stringify(lensUniforms(0.3, 5, 100, 50)))).toBe(DIGESTS.lensUniforms);
  });

  it("gives the stage's own text for a null look or the engine's own start", () => {
    expect(rainVertexWgsl(false, null)).toBe(RAIN_WGSL.vertex);
    expect(rainVertexWgsl(true, null)).toBe(RAIN_WGSL.vertexCovered);
    expect(rainVertexWgsl(true, { ...ENGINE_RAIN_LOOK, speed: 0.5, light: 0.5, near: 0.6, lens: 2, alpha: 0.5, ripples: 1, splashes: 40, lensFloor: 0.3 })).toBe(RAIN_WGSL.vertexCovered);
  });

  it("steps a field the same with a null look and with none", () => {
    const run = (field: ReturnType<typeof createRainField>) => {
      const lamp = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, intensity: 0, angle: 1, r: 1, g: 1, b: 1 };
      field.step({ x: 1, y: 2, z: 3 }, 0.4, { ...WEATHER_PRESETS.rain, rain: 0.6 }, { dirX: 1, dirZ: 0, speed: 0.5 } as never, 1 / 60, lamp, { r: 0.1, g: 0.2, b: 0.3 }, null);
      return JSON.stringify({ s: field.streaks, m: field.milk });
    };
    expect(run(createRainField("high", null))).toBe(run(createRainField("high")));
    expect(run(createRainField("high", { speed: 1, light: 0 }))).toBe(run(createRainField("high")));
  });

  it("leaves the lens's strength as it was", () => {
    for (const pitch of [-1, 0, 0.3, 1]) expect(lensStrengthUnder(0.7, pitch, 1)).toBe(lensStrengthUnder(0.7, pitch));
  });
});

describe("a look's rain numbers", () => {
  it("are held to their ranges", () => {
    expect(lookRain({ speed: 0, light: 5, near: 99, lens: 9 })).toEqual({ ...ENGINE_RAIN_LOOK, speed: 0.1, light: 1, near: 8, lens: 3 });
    expect(lookRain({ near: -1 })).toEqual({ ...ENGINE_RAIN_LOOK, near: 0 });
  });
});

describe("the fall speed", () => {
  it("is the classes' own at 1", () => {
    expect(rainSpeedsUnder(1)).toEqual(RAIN_CLASSES.map((c) => c.speed));
  });

  it("keeps the vertical fold exact at any multiplier: a whole number of box heights", () => {
    for (let m = 0.1; m <= 3; m += 0.07) {
      for (const speed of rainSpeedsUnder(m)) {
        const heights = (speed * RAIN_FOLD_S) / RAIN_BOX.y;
        expect(Number.isInteger(heights), `${m} ${speed}`).toBe(true);
        expect(speed).toBeGreaterThan(0);
      }
    }
  });

  it("is about the multiplier times the class's speed, and never in the wrong order", () => {
    const half = rainSpeedsUnder(0.5);
    half.forEach((s, i) => expect(Math.abs(s - (RAIN_CLASSES[i]!.speed * 0.5))).toBeLessThanOrEqual(0.25));
    expect([...half].sort((a, b) => a - b)).toEqual([...half]);
  });

  it("is the streaks' lanes of a field, and not the drips'", () => {
    const field = createRainField("high", { speed: 0.5, light: 0 });
    expect(field.streaks.rainSpeeds).toEqual([...rainSpeedsUnder(0.5)]);
    expect(field.drips?.rainSpeeds).toEqual(RAIN_CLASSES.map((c) => c.speed));
  });
});

describe("the near start", () => {
  it("moves the fade-in's start and keeps its width", () => {
    expect(rainFadeNearAt(0.6)).toBe(RAIN_FADE_NEAR);
    const [a, b] = rainFadeNearAt(3);
    expect(a).toBe(3);
    expect(b - a).toBeCloseTo(RAIN_FADE_NEAR[1] - RAIN_FADE_NEAR[0], 10);
  });

  it("is written into the vertex stage and nowhere else", () => {
    const own = rainVertexWgsl(true, null);
    const near = rainVertexWgsl(true, { ...ENGINE_RAIN_LOOK, near: 3 });
    expect(near).not.toBe(own);
    expect(near).toContain("smoothstep(3.0,3.9");
    expect(own).toContain("smoothstep(0.6,1.5");
  });
});

describe("the light", () => {
  it("takes the colour that share of the way to white", () => {
    expect(rainLit([0.2, 0.4, 0.6], 0)).toEqual([0.2, 0.4, 0.6]);
    expect(rainLit([0.2, 0.4, 0.6], 1)).toEqual([1, 1, 1]);
    const half = rainLit([0.2, 0.4, 0.6], 0.5);
    expect(half[0]).toBeCloseTo(0.6, 10);
    expect(half[1]).toBeCloseTo(0.7, 10);
    expect(half[2]).toBeCloseTo(0.8, 10);
  });

  it("lifts a field's colour and leaves the engine's where it is 0", () => {
    const lamp = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, intensity: 0, angle: 1, r: 1, g: 1, b: 1 };
    const milk = (light: number) => {
      const field = createRainField("medium", { speed: 1, light });
      field.step({ x: 0, y: 0, z: 0 }, 0, { ...WEATHER_PRESETS.rain, rain: 0.6 }, { dirX: 0, dirZ: 0, speed: 0 } as never, 1 / 60, lamp, { r: 0.05, g: 0.1, b: 0.12 }, null);
      return [...field.milk];
    };
    const dark = milk(0);
    const pale = milk(0.5);
    for (let i = 0; i < 3; i++) expect(pale[i]!).toBeGreaterThan(dark[i]!);
  });
});

describe("the lens's gain", () => {
  it("multiplies the strength, past 1 where it asks", () => {
    expect(lensStrengthUnder(0.8, 0, 1.5)).toBeCloseTo(lensStrengthUnder(0.8, 0) * 1.5, 10);
    expect(lensStrengthUnder(0.8, 0, 2)).toBeGreaterThan(LENS.ahead * 0.8);
    expect(lensStrengthUnder(0, 0, 3)).toBe(0);
  });
});
