import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { PluginUniformBlock, Texture2D, Texture2DArray } from "@babylonjs/lite";
import { ENGINE_LOOK, WATER_GLOSS_MAX, gameLook, lookWater, type SeaWaterLook } from "../../src/game/gameLook.js";
import { seaPlugin, type SeaTextures } from "../../src/game/lite/seaPlugin.js";
import { seaComposeWgsl, seaLightsWgsl, seaLookDefsWgsl, type SeaLook } from "../../src/game/lite/seaWgsl.js";
import type { WaterBehind } from "../../src/game/lite/waterBehind.js";
import { emptySeaUniforms } from "../../src/game/seaUniforms.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

const picture = {} as Texture2D;
const layers = {} as Texture2DArray;
const behind = { colour: () => picture, depth: () => picture } as unknown as WaterBehind;
const shared = {} as PluginUniformBlock;

/** The tiers' looks: low, medium, high, and high read through. */
const LOOKS: Record<string, SeaLook> = {
  low: { bump: true, loop: false },
  medium: { bump: false, loop: true },
  high: { bump: false, loop: true, fft: true },
  through: { bump: false, loop: true, fft: true, through: true },
};

/**
 * The sea's plugin on each tier as it was written before the look's sea: its name, defines, uniforms and both stages' code, pinned
 * by digest (taken from the code before `GameLook.water` was added).
 */
const PLUGIN_DIGESTS: Record<string, string> = {
  low: "29c58686d94c2ea9de6ce71612660c995ce9d6ee42d2482bd2e1e5fe78862315",
  medium: "8226bdb2e3bf60660afc6a5b8db787153791b6d3b0c8d5b4ed8fef10ab495304",
  high: "dccc9dc940b168ef14d5019d6ebadec54fd24464bef09c755188e418e0633b20",
  through: "dbaaf9ef49fe98f9d3251f3a22fdf098020d61c8943c1d0d3b954e4036cb5203",
};

function texturesFor(look: SeaLook): SeaTextures {
  return {
    atlas: picture, swash: picture, ringBeds: layers, bed: picture,
    bump: look.bump ? picture : null, windDisp: look.loop ? layers : null, windSlope: look.fft === true ? layers : null,
    behind: look.through === true ? behind : null,
  };
}

function pluginOf(look: SeaLook) {
  return seaPlugin(emptySeaUniforms(), texturesFor(look), shared, look);
}

/** Everything the sea's plugin hands Lite that a look could move. */
function pluginText(look: SeaLook): string {
  const plugin = pluginOf(look);
  return JSON.stringify({
    name: plugin.name, defines: plugin.defines, ubo: plugin.getUniforms?.(),
    fragment: plugin.getCustomCode?.("fragment"), vertex: plugin.getCustomCode?.("vertex"),
  });
}

const FILM: SeaWaterLook = { gloss: 0.5, ripple: 1, reflect: 2.5, chop: 0, skyline: 0 };

describe("a look with no sea of its own", () => {
  it("has none, and the engine's look gives none", () => {
    expect(ENGINE_LOOK.water).toBeUndefined();
    expect(gameLook({ exposure: 1.2 }).water).toBeUndefined();
    expect(lookWater(undefined)).toBeNull();
    expect(lookWater({})).toBeNull();
    expect(lookWater({ gloss: 0, ripple: 0, reflect: 1 })).toBeNull();
    expect(lookWater({ gloss: 0, ripple: 0, reflect: 1, chop: 0, skyline: 0 })).toBeNull();
  });

  it("leaves the sea's plugin exactly as it was, on every tier", () => {
    for (const [name, look] of Object.entries(LOOKS)) expect(sha(pluginText(look)), name).toBe(PLUGIN_DIGESTS[name]);
  });

  it("adds no definitions, no statement and no define", () => {
    for (const look of Object.values(LOOKS)) {
      expect(seaLookDefsWgsl(look)).toBe("");
      expect(seaLightsWgsl(look)).not.toContain("SEA_LOOK");
      expect(seaComposeWgsl(look)).not.toContain("SEA_LOOK");
      expect(Object.keys(pluginOf(look).defines ?? {}).filter((name) => name.startsWith("water"))).toEqual([]);
    }
  });
});

describe("a look's sea of its own", () => {
  it("holds its numbers to their ranges, the ones not said the engine's own", () => {
    expect(lookWater({ gloss: 0.5 })).toEqual({ gloss: 0.5, ripple: 0, reflect: 1, chop: 0, skyline: 0 });
    expect(lookWater({ ripple: 1.5, reflect: 3 })).toEqual({ gloss: 0, ripple: 1.5, reflect: 3, chop: 0, skyline: 0 });
    expect(lookWater({ gloss: 2, ripple: -1, reflect: -1, chop: 2, skyline: 2 })).toEqual({ gloss: WATER_GLOSS_MAX, ripple: 0, reflect: 0, chop: 1, skyline: 1 });
    expect(lookWater({ gloss: Number.NaN, reflect: 2, chop: -1, skyline: -1 })).toEqual({ gloss: 0, ripple: 0, reflect: 2, chop: 0, skyline: 0 });
    expect(lookWater({ chop: 0.75 })).toEqual({ gloss: 0, ripple: 0, reflect: 1, chop: 0.75, skyline: 0 });
    expect(lookWater({ skyline: 0.5 })).toEqual({ gloss: 0, ripple: 0, reflect: 1, chop: 0, skyline: 0.5 });
    expect(gameLook({ water: { gloss: 0.4 } }).water).toEqual({ gloss: 0.4 });
  });

  it("writes its numbers as constants, the ripple's lift held to 1 and its steepening past it", () => {
    const defs = seaLookDefsWgsl({ ...LOOKS.high!, water: FILM });
    expect(defs).not.toContain("${");
    expect(defs).toContain("const SEA_LOOK_GLOSS:f32=0.5000;");
    expect(defs).toContain("const SEA_LOOK_LIFT:f32=1.0000;");
    expect(defs).toContain("const SEA_LOOK_STEEPER:f32=1.0000;");
    expect(defs).toContain("const SEA_LOOK_REFLECT:f32=2.5000;");
    expect(defs).toContain("const SEA_LOOK_KEEP:f32=1.0000;");
    expect(defs).toContain("const SEA_LOOK_SKYLINE:f32=0.0000;");
    expect(defs).toContain("fn seaLookSky(r:vec3<f32>)->f32{");
    expect(seaLookDefsWgsl({ ...LOOKS.high!, water: { ...FILM, chop: 0.75 } })).toContain("const SEA_LOOK_KEEP:f32=0.2500;");
    expect(defs).toContain("fn seaLookRipple(amp:f32,breaking:f32)->f32{");
    const steeper = seaLookDefsWgsl({ ...LOOKS.high!, water: { ...FILM, ripple: 1.5 } });
    expect(steeper).toContain("const SEA_LOOK_LIFT:f32=1.0000;");
    expect(steeper).toContain("const SEA_LOOK_STEEPER:f32=1.5000;");
    const half = seaLookDefsWgsl({ ...LOOKS.high!, water: { ...FILM, ripple: 0.5 } });
    expect(half).toContain("const SEA_LOOK_LIFT:f32=0.5000;");
    expect(half).toContain("const SEA_LOOK_STEEPER:f32=1.0000;");
  });

  it("draws the wind sea's slopes from the ripples' share on the tiers with a field, and cuts the roughness on every tier", () => {
    for (const [name, look] of Object.entries(LOOKS)) {
      const lights = seaLightsWgsl({ ...look, water: FILM });
      expect(lights, name).not.toContain("${");
      expect(lights, name).toContain("roughness=min(sqrt(sqrt(2.0*wOceanVar)),1.0);\nroughness*=1.0-SEA_LOOK_GLOSS;");
      expect(lights.endsWith("roughness*=1.0-SEA_LOOK_GLOSS;"), name).toBe(true);
      if (look.loop) {
        expect(lights, name).toContain("let wWindRipple=seaLookRipple(wWindAmp,wOceanFoam.y);");
        expect(lights, name).toContain(
          "let wWindSteep=wWindRipple*oceanWindSlopeLimit(material.oceanWindDir.z,wOceanChop,wWindDrawn*wWindRipple*wWindRipple)*SEA_LOOK_STEEPER;",
        );
        expect(lights, name).not.toContain("let wWindSteep=wWindAmp*");
        // The surface's height and depth keep the engine's share: only the normal is lifted.
        expect(lights, name).toContain("let wWindAmp=wWindShare*(1.0-wOceanFoam.y)*wOceanChop;");
        expect(lights, name).toContain("let wSurfaceHeight=wOceanHeight+wWind.y*wWindAmp;");
      } else {
        expect(lights, name).not.toContain("seaLookRipple");
      }
    }
  });

  it("keeps the wind sea's short waves on the normal past the pixel's limit by its chop, on the tiers with a field", () => {
    const plainPixel = "oceanWindSlopesAt(input.vOceanXZ,max(length(wOceanDx),length(wOceanDy)));";
    for (const [name, look] of Object.entries(LOOKS)) {
      const lit = seaLightsWgsl({ ...look, water: { ...FILM, chop: 0.75 } });
      if (look.loop) {
        expect(seaLightsWgsl(look), name).toContain(plainPixel);
        expect(lit, name).toContain("oceanWindSlopesAt(input.vOceanXZ,max(length(wOceanDx),length(wOceanDy))*SEA_LOOK_KEEP);");
        expect(lit, name).not.toContain(plainPixel);
        // The whitecaps' crests and the surface's height keep the engine's fade.
        expect(lit, name).toContain("oceanCrestKeep(wOceanPixel)");
        expect(lit, name).toContain("let wWind=oceanWindDisplace(input.vOceanXZ);");
      } else {
        expect(lit, name).not.toContain("SEA_LOOK_KEEP");
      }
    }
  });

  it("adds more of the sky's reflection after the lit colour is summed", () => {
    const compose = seaComposeWgsl({ ...LOOKS.medium!, water: FILM });
    expect(compose).toBe(`${seaComposeWgsl(LOOKS.medium!)}\ncolor+=wRadianceScaled*(SEA_LOOK_REFLECT-1.0);`);
  });

  it("takes the sky out of a reflection that looks toward the land below the skyline, only where the look has one", () => {
    const sky = "color+=wRadianceScaled*(SEA_LOOK_REFLECT*seaLookSky(reflect(-V,N))-1.0);";
    const plain = seaComposeWgsl(LOOKS.high!);
    expect(seaComposeWgsl({ ...LOOKS.high!, water: { ...FILM, skyline: 0.5 } })).toBe(`${plain}\n${sky}`);
    expect(seaComposeWgsl({ ...LOOKS.high!, water: FILM })).not.toContain("seaLookSky");
    expect(seaLookDefsWgsl({ ...LOOKS.high!, water: { ...FILM, skyline: 0.5 } })).toContain("const SEA_LOOK_SKYLINE:f32=0.5000;");
  });

  it("is in the plugin's fragment and defines on every tier, with no uniform and no vertex code added", () => {
    for (const [name, look] of Object.entries(LOOKS)) {
      const plain = pluginOf(look);
      const lit = pluginOf({ ...look, water: FILM });
      const fragment = lit.getCustomCode?.("fragment");
      expect(fragment?.CUSTOM_FRAGMENT_DEFINITIONS, name).toContain("const SEA_LOOK_REFLECT:f32=2.5000;");
      expect(fragment?.CUSTOM_FRAGMENT_BEFORE_LIGHTS, name).toContain("roughness*=1.0-SEA_LOOK_GLOSS;");
      expect(fragment?.CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION, name).toContain("color+=wRadianceScaled*(SEA_LOOK_REFLECT-1.0);");
      expect(lit.defines, name).toEqual({ ...plain.defines, waterGloss: 0.5, waterRipple: 1, waterReflect: 2.5, waterChop: 0, waterSkyline: 0 });
      expect(JSON.stringify(lit.getUniforms?.()), name).toBe(JSON.stringify(plain.getUniforms?.()));
      expect(lit.getCustomCode?.("vertex"), name).toEqual(plain.getCustomCode?.("vertex"));
    }
  });
});
