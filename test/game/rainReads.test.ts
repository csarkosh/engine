import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { PluginUniformBlock, Texture2D, Texture2DArray } from "@babylonjs/lite";
import { ENGINE_RAIN_LOOK, lookRain, type RainLook } from "../../src/game/gameLook.js";
import { LENS_FLOOR_RAIN, lensStrengthUnder } from "../../src/game/lensParams.js";
import { RAIN_FRAME_READS, RAIN_WGSL, rainVertexWgsl } from "../../src/game/lite/rain.js";
import { SPLASH_FRAME_READS, SPLASH_WGSL, splashWgsl } from "../../src/game/lite/rainSplash.js";
import { stageReads } from "../../src/game/lite/frameBlock.js";
import { seaPlugin } from "../../src/game/lite/seaPlugin.js";
import { SEA_RAIN_FAR, seaLightsWgsl, seaRainLookDefsWgsl, type SeaLook } from "../../src/game/lite/seaWgsl.js";
import { createRainField } from "../../src/game/rainField.js";
import {
  RAIN_BOX, RAIN_CLASSES, RAIN_LENGTH, RAIN_MAP, RAIN_STRETCH, SPLASH, SPLASH_LOOK, SPLASH_MAP, SPLASH_TIERS, RAIN_MAP_SIZE, splashCountUnder, splashCoverMap, splashLookGain,
} from "../../src/game/rainParams.js";
import { emptySeaUniforms } from "../../src/game/seaUniforms.js";
import { splashInstances, splashesDrawn } from "../../src/game/splashField.js";
import { WEATHER_PRESETS } from "../../src/game/weather.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The splashes' stages as they were before a look could throw them further (taken from the code before `LookRain.splashes`), the
 * vertex stage's since a ring lands on the plane through its texel and not over an edge (`plane.wgsl`). */
const SPLASH_DIGESTS = {
  vertex: "c291cdfaa368bc78979da2d26f10b571a3ba4d3c0caf6887ad8c1e896713ae1b",
  fragment: "e1d63e40b5dba76790d75f53b3cfdf8680b4dcbe0c40353da4e8a958526054be",
};

const look = (over: Partial<RainLook>): RainLook => ({ ...ENGINE_RAIN_LOOK, ...over });

describe("a look's rain with none of the four", () => {
  it("is none where every number is the engine's", () => {
    expect(lookRain({ length: 1, width: 1, alpha: 1, ripples: 0, splashes: 0, lensFloor: 0 })).toBeNull();
    // A reach inside the engine's disc is no reach.
    expect(lookRain({ splashes: 8 })).toBeNull();
  });

  it("leaves the splashes' stages, their count and the map's place as they were", () => {
    expect(sha(SPLASH_WGSL.vertex)).toBe(SPLASH_DIGESTS.vertex);
    expect(sha(SPLASH_WGSL.fragment)).toBe(SPLASH_DIGESTS.fragment);
    expect(splashWgsl(0)).toBe(SPLASH_WGSL);
    expect(splashLookGain(0)).toBe(1);
    expect(splashCoverMap(0)).toBe(RAIN_MAP_SIZE);
    expect(RAIN_MAP_SIZE).toEqual({ texels: RAIN_MAP.texels, extent: RAIN_MAP.extent, step: RAIN_MAP.step, ahead: 0 });
    expect(splashInstances("high").count).toBe(SPLASH_TIERS.high);
    expect(splashCountUnder(0.45, "high", 1)).toBe(splashCountUnder(0.45, "high"));
  });

  it("leaves the streaks' text for a look that moves none of near, length and width", () => {
    expect(rainVertexWgsl(true, look({ speed: 0.5, alpha: 0.4, ripples: 2, splashes: 90, lensFloor: 0.7 }))).toBe(RAIN_WGSL.vertexCovered);
  });

  it("leaves the sea's text where it asks for no ripples", () => {
    const tier: SeaLook = { bump: false, loop: true };
    expect(seaLightsWgsl({ ...tier, ripples: 0 })).toBe(seaLightsWgsl(tier));
    expect(seaRainLookDefsWgsl(tier)).toBe("");
  });

  it("leaves the lens's strength as it was at a floor of 0", () => {
    for (const pitch of [-1, 0, 0.5]) expect(lensStrengthUnder(0.45, pitch, 1.5, 0)).toBe(lensStrengthUnder(0.45, pitch, 1.5));
  });
});

describe("the numbers", () => {
  it("are held to their ranges", () => {
    expect(lookRain({ length: 20, width: 0, alpha: 9, ripples: -1, splashes: 900, lensFloor: 4 })).toEqual(
      look({ length: 8, width: 0.1, alpha: 2, ripples: 0, splashes: 150, lensFloor: 1 }),
    );
  });
});

describe("long, thin, faint streaks", () => {
  it("stretch the length and its cap by `length`, and keep its floor", () => {
    const text = rainVertexWgsl(true, look({ length: 3 }));
    expect(text).toContain(`*${(RAIN_STRETCH * 3).toFixed(1)},${RAIN_LENGTH[0]},${(RAIN_LENGTH[1] * 3).toFixed(1)})`);
    expect(text).not.toContain("rThin");
  });

  it("are drawn at least a pixel across under `width`, fainter by the share, the pixel from the frame's height", () => {
    const text = stageReads(rainVertexWgsl(true, look({ width: 0.4 })), RAIN_FRAME_READS);
    expect(text).toContain("let rThinW=max(rWidth,");
    expect(text).toContain("rRight*(input.position.x*rThinW)");
    expect(text).toContain("rCover*rThin*(");
    expect(text).toContain("hikeFrame.fadeRows");
  });

  it("multiply the streaks' widths and alphas, and not the drips'", () => {
    const field = createRainField("high", { speed: 1, light: 0, width: 0.4, alpha: 0.5 });
    field.streaks.rainWidths.forEach((w, i) => expect(w).toBeCloseTo(RAIN_CLASSES[i]!.width * 0.4, 10));
    field.streaks.rainAlphas.forEach((a, i) => expect(a).toBeCloseTo(RAIN_CLASSES[i]!.alpha * 0.5, 10));
    expect(field.drips?.rainWidths).toEqual(RAIN_CLASSES.map((c) => c.width));
    const own = createRainField("high", { speed: 1, light: 0 });
    expect(own.streaks.rainWidths).toEqual(RAIN_CLASSES.map((c) => c.width));
  });
});

describe("rings on the far sea", () => {
  const tier: SeaLook = { bump: false, loop: true, fft: true };

  it("go on past the game's in cells grown with the distance, taking the game's out as they come in", () => {
    const text = seaLightsWgsl({ ...tier, ripples: 2 });
    expect(text).toContain("seaRainFarLod(sqrt(length(wRainDx)*length(wRainDy)))");
    expect(text).toContain("waterRainSlope(input.worldPos.xz)*(1.0-smoothstep(0.0,1.0,wRainLod))");
    expect(seaRainLookDefsWgsl({ ...tier, ripples: 2 })).toContain(`SEA_RAIN_FAR_GAIN:f32=${(2 * SEA_RAIN_FAR.tilt).toFixed(4)}`);
  });

  it("are a define of the sea's plugin, so its text is never taken for the engine's", () => {
    const picture = {} as Texture2D;
    const layers = {} as Texture2DArray;
    const textures = { atlas: picture, swash: picture, ringBeds: layers, bed: picture, bump: null, windDisp: layers, windSlope: layers, behind: null };
    const plugin = seaPlugin(emptySeaUniforms(), textures, {} as PluginUniformBlock, { ...tier, ripples: 1.5 });
    expect(plugin.defines).toMatchObject({ rainRipples: 1.5 });
    const code = plugin.getCustomCode?.("fragment") as Record<string, string>;
    expect(code.CUSTOM_FRAGMENT_DEFINITIONS).toContain("fn seaRainFarSlope(");
  });

  it("run on lives the sea's fold of an hour holds whole, in whole 64-life cycles", () => {
    const lives = 3600 / SEA_RAIN_FAR.life;
    expect(Number.isInteger(lives)).toBe(true);
    expect(lives % 64).toBe(0);
  });
});

describe("splashes thrown further", () => {
  it("are as many more as keep the engine's spread per square metre, to the most", () => {
    expect(splashLookGain(10)).toBe(1);
    expect(splashLookGain(20)).toBeCloseTo((SPLASH_LOOK.wedge * 400) / (Math.PI * SPLASH.radius * SPLASH.radius), 10);
    // The longest reach keeps the engine's spread too: the most is above it.
    expect(splashLookGain(150)).toBeCloseTo((SPLASH_LOOK.wedge * 150 * 150) / (Math.PI * SPLASH.radius * SPLASH.radius), 10);
    expect(splashLookGain(150)).toBeLessThanOrEqual(SPLASH_LOOK.most);
    const gain = splashLookGain(90);
    expect(splashInstances("high", gain).count).toBe(Math.round(SPLASH_TIERS.high * gain));
    expect(splashesDrawn({ ...WEATHER_PRESETS.rain, rain: 0.45 }, "high", true, gain)).toBe(Math.round(0.45 * Math.round(SPLASH_TIERS.high * gain)));
    expect(splashesDrawn({ ...WEATHER_PRESETS.rain, rain: 0.45 }, "high", false, gain)).toBe(0);
  });

  it("grow the cover map to hold the wedge out to the reach with slack all round, and step it only past the slack", () => {
    for (const reach of [12, 60, 90, 150]) {
      const map = splashCoverMap(reach);
      const half = map.extent / 2;
      const behind = RAIN_BOX.z / 2 - RAIN_BOX.forward;
      expect(map.extent).toBeGreaterThanOrEqual(RAIN_MAP.extent);
      // The streaks' box's near face, behind the eye, has the slack inside the map's near edge.
      expect(map.ahead - half).toBeLessThanOrEqual(-behind - SPLASH_MAP.slack + 1e-9);
      // The reach ahead, and the wedge's sides at it, have the slack inside the far edge and the sides.
      expect(map.ahead + half).toBeGreaterThanOrEqual(reach + SPLASH_MAP.slack);
      expect(half).toBeGreaterThanOrEqual(reach * Math.sin(SPLASH_LOOK.wedge) + SPLASH_MAP.slack);
      expect(map.step).toBe(SPLASH_MAP.slack);
      expect(Math.log2(map.texels) % 1).toBe(0);
      expect(map.texels).toBeLessThanOrEqual(SPLASH_MAP.most);
    }
    expect(splashCoverMap(150).texels).toBe(1024);
    expect(splashCoverMap(150).extent / splashCoverMap(150).texels).toBeLessThanOrEqual(SPLASH_MAP.texel);
  });

  it("read a grown map at its own texels, and the engine's text at the engine's", () => {
    expect(splashWgsl(90, 1024).vertex).toContain("*1024.0");
    expect(rainVertexWgsl(true, null, RAIN_MAP.texels)).toBe(RAIN_WGSL.vertexCovered);
    expect(rainVertexWgsl(true, null, 1024)).toContain("1023.0");
  });

  it("are thrown over the view's wedge, grown to a few pixels and drawn as soft specks far off", () => {
    const stages = splashWgsl(90);
    const vertex = stageReads(stages.vertex, SPLASH_FRAME_READS);
    expect(vertex).toContain("let sR=90.0*sqrt(sH.x);");
    expect(vertex).toContain(`(2.0*sH.y-1.0)*${SPLASH_LOOK.wedge.toFixed(1)}`);
    expect(vertex).toContain("hikeFrame.fadeRows");
    expect(vertex).toContain("*sIn*sGrow;");
    expect(stages.fragment).toContain("fwidth(sD)");
    expect(SPLASH_WGSL.vertex).not.toContain("sGrow");
  });

  it("take the wedge's heading from the yaw where the eye looks straight down, with no level forward to read", () => {
    const vertex = splashWgsl(90).vertex;
    // The heading is never atan2(0, 0): under a level forward of a hundredth it is the right axis's, turned a quarter.
    expect(vertex).toContain("let sYaw=vec2<f32>(-scene.viewProjection[2][0],scene.viewProjection[0][0]);");
    expect(vertex).toContain("let sAhead=select(sYaw/max(length(sYaw),0.0001),sFw/max(length(sFw),0.0001),length(sFw)>0.01);");
    // The right axis of a camera at yaw ψ (Babylon's: forward (sin ψ, 0, cos ψ)) is (cos ψ, 0, −sin ψ), at any pitch: turned, the forward's heading.
    for (const yaw of [0, 0.7, 2, -2.5]) {
      const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
      const heading = Math.atan2(right[0] as number, -(right[2] as number));
      expect(Math.cos(heading)).toBeCloseTo(Math.sin(yaw), 12);
      expect(Math.sin(heading)).toBeCloseTo(Math.cos(yaw), 12);
    }
    // The engine's disc reads no heading.
    expect(SPLASH_WGSL.vertex).not.toContain("sYaw");
  });
});

describe("the splashes' own light", () => {
  it("follows `light` where absent, and is its own share where said", () => {
    expect(lookRain({ light: 0.25 })?.splashLight).toBeNull();
    expect(lookRain({ light: 0.25, splashLight: 0.6 })?.splashLight).toBe(0.6);
    expect(lookRain({ splashLight: 4 })?.splashLight).toBe(1);
    expect(lookRain({ splashLight: Number.NaN })).toBeNull();
  });
});

describe("the lens's floor", () => {
  it("holds the strength up looking level while it rains, and leaves a dry frame's glass clear", () => {
    expect(lensStrengthUnder(0.45, 0, 1.5, 0.7)).toBe(0.7);
    expect(lensStrengthUnder(0.45, -1, 3, 0.7)).toBe(lensStrengthUnder(0.45, -1, 3));
    expect(lensStrengthUnder(0, 0, 1, 0.7)).toBe(0);
    expect(lensStrengthUnder(LENS_FLOOR_RAIN / 2, 0, 1, 0.8)).toBeCloseTo(0.4, 10);
  });
});
