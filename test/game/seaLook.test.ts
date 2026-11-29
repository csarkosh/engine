import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { PluginUniformBlock, Texture2D, Texture2DArray } from "@babylonjs/lite";
import { ENGINE_LOOK, WATER_GLOSS_MAX, gameLook, lookWater, type SeaWaterLook } from "../../src/game/gameLook.js";
import { seaPlugin, type SeaTextures } from "../../src/game/lite/seaPlugin.js";
import { atmospherePlugin } from "../../src/game/lite/atmospherePlugin.js";
import { emptyAtmosphereUniforms } from "../../src/game/atmosphereParams.js";
import { seaComposeWgsl, seaLightsWgsl, seaLookDefsWgsl, type SeaLook } from "../../src/game/lite/seaWgsl.js";
import { seaAirKeep } from "../../src/game/lite/seaMeshes.js";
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
 * by digest (taken from the code before `GameLook.water` was added, and again when the waves were held to the bed under them).
 */
const PLUGIN_DIGESTS: Record<string, string> = {
  low: "5d529639cffdc11e5309495f51e02785c6ba3e5b34c800d662c460fd1039b50e",
  medium: "5c8b3a968da08f9900552a51525c9b8ac878c95cfa5b8cf254df00e8803c24d0",
  high: "97a3599387bed04b252f4e8d0705eda7b6d28c7127c5dba6b55e4ff3d56f3833",
  through: "017333981df12b8c6624a976b0e13035b92d12ce6ae9df8c36a55d5d647a276e",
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

const FILM: SeaWaterLook = { gloss: 0.5, ripple: 1, reflect: 2.5, chop: 0, skyline: 0, deep: 0, haze: 1 };

describe("a look with no sea of its own", () => {
  it("has none, and the engine's look gives none", () => {
    expect(ENGINE_LOOK.water).toBeUndefined();
    expect(gameLook({ exposure: 1.2 }).water).toBeUndefined();
    expect(lookWater(undefined)).toBeNull();
    expect(lookWater({})).toBeNull();
    expect(lookWater({ gloss: 0, ripple: 0, reflect: 1 })).toBeNull();
    expect(lookWater({ gloss: 0, ripple: 0, reflect: 1, chop: 0, skyline: 0, deep: 0, haze: 1 })).toBeNull();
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

/** The air's plugin as each tier makes it (cloud, grade, curve), pinned by digest from the code before a sea's air could be thinned. */
const AIR_DIGESTS: Record<string, string> = {
  "cloud-grade-curve": "32a5b0805bed41db12b515da07a44a8c3a3b2cdf160f8e04f285d1a40a3d6983",
  "cloud-grade": "36a01791021b0eee6827acbdac3c3bcaf8f57750484ac6c3d0c7990ea16147d6",
  "grade": "7d87e72ac1ebc13f51e8065b2efebd139fbc1c391d0852d858264800c07a7d77",
  "none": "06ab1c0ef08c96b825f96a80079c27906cdbedcbc512a89426fbc8334f96690a",
};
const AIR_FLAGS: Record<string, [boolean, boolean, boolean]> = {
  "cloud-grade-curve": [true, true, true], "cloud-grade": [true, true, false], "grade": [false, true, false], "none": [false, false, false],
};

function airText(flags: [boolean, boolean, boolean], keep?: number): string {
  const plugin = atmospherePlugin(emptyAtmosphereUniforms(), picture, shared, ...flags, keep);
  return JSON.stringify({ name: plugin.name, defines: plugin.defines, fragment: plugin.getCustomCode?.("fragment"), vertex: plugin.getCustomCode?.("vertex") });
}

describe("the air over a sea with no look of its own", () => {
  it("is the air's plugin exactly as it was, with every tier's flags", () => {
    for (const [name, flags] of Object.entries(AIR_FLAGS)) expect(sha(airText(flags)), name).toBe(AIR_DIGESTS[name]);
  });
});

describe("a look's sea of its own", () => {
  it("holds its numbers to their ranges, the ones not said the engine's own", () => {
    const plain = { gloss: 0, ripple: 0, reflect: 1, chop: 0, skyline: 0, deep: 0, haze: 1 };
    expect(lookWater({ gloss: 0.5 })).toEqual({ ...plain, gloss: 0.5 });
    expect(lookWater({ ripple: 1.5, reflect: 3 })).toEqual({ ...plain, ripple: 1.5, reflect: 3 });
    expect(lookWater({ gloss: 2, ripple: -1, reflect: -1, chop: 2, skyline: 2, deep: 2, haze: 2 })).toEqual({ gloss: WATER_GLOSS_MAX, ripple: 0, reflect: 0, chop: 1, skyline: 1, deep: 1, haze: 1 });
    expect(lookWater({ gloss: Number.NaN, reflect: 2, chop: -1, skyline: -1, deep: -1, haze: -1 })).toEqual({ ...plain, reflect: 2, haze: 0 });
    expect(lookWater({ chop: 0.75 })).toEqual({ ...plain, chop: 0.75 });
    expect(lookWater({ skyline: 0.5 })).toEqual({ ...plain, skyline: 0.5 });
    expect(lookWater({ deep: 0.8 })).toEqual({ ...plain, deep: 0.8 });
    expect(lookWater({ haze: 0.3 })).toEqual({ ...plain, haze: 0.3 });
    expect(lookWater({ haze: Number.NaN })).toBeNull();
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
        expect(lights, name).toContain("let wSurfaceHeight=wOceanHeight+wWind.y*wWindAmp*(1.0-input.vOceanSwellB.w);");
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

  it("darkens the water's own colour by its depth, before the white water, only where the look has one", () => {
    for (const [name, look] of Object.entries(LOOKS)) {
      const deep = seaLightsWgsl({ ...look, water: { ...FILM, deep: 0.8 } });
      expect(seaLightsWgsl({ ...look, water: FILM }), name).not.toContain("SEA_LOOK_DEEP");
      expect(deep, name).toContain("surfaceAlbedo*=1.0-SEA_LOOK_DEEP;");
      // Read through, the bed's light is cut; blended, the water hides more of what lies under it.
      if (look.through === true) {
        expect(deep, name).toContain("wTransmit*=1.0-SEA_LOOK_DEEP;");
        expect(deep, name).not.toContain("alpha=mix(alpha,1.0,SEA_LOOK_DEEP);");
      } else {
        expect(deep, name).toContain("alpha=mix(alpha,1.0,SEA_LOOK_DEEP);");
        expect(deep, name).not.toContain("wTransmit*=1.0-SEA_LOOK_DEEP;");
      }
      expect(deep.indexOf("SEA_LOOK_DEEP"), name).toBeLessThan(deep.indexOf("surfaceAlbedo=mix(surfaceAlbedo,vec3<f32>(wFoamWhite),wFoam);"));
    }
    expect(seaLookDefsWgsl({ ...LOOKS.high!, water: { ...FILM, deep: 0.8 } })).toContain("const SEA_LOOK_DEEP:f32=0.8000;");
  });

  it("thins the air over the sea alone, by its haze", () => {
    const flags = AIR_FLAGS["cloud-grade"]!;
    expect(airText(flags, 1)).toBe(airText(flags));
    const thin = atmospherePlugin(emptyAtmosphereUniforms(), picture, shared, ...flags, 0.3);
    expect(thin.getCustomCode?.("fragment")?.CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION).toBe(
      "color=mix(color,atmosphereFog(color,input.worldPos,scene.vEyePosition.xyz),0.3000);color=gradeVignette(color,input.clipPos.xy);",
    );
    expect(thin.defines).toEqual({ cloud: true, grade: true, curve: false, airKeep: 0.3 });
    expect(seaAirKeep({ ...FILM, haze: 0.3 })).toBe(0.3);
    expect(seaAirKeep(FILM)).toBeUndefined();
    expect(seaAirKeep(null)).toBeUndefined();
  });

  it("is in the plugin's fragment and defines on every tier, with no uniform and no vertex code added", () => {
    for (const [name, look] of Object.entries(LOOKS)) {
      const plain = pluginOf(look);
      const lit = pluginOf({ ...look, water: FILM });
      const fragment = lit.getCustomCode?.("fragment");
      expect(fragment?.CUSTOM_FRAGMENT_DEFINITIONS, name).toContain("const SEA_LOOK_REFLECT:f32=2.5000;");
      expect(fragment?.CUSTOM_FRAGMENT_BEFORE_LIGHTS, name).toContain("roughness*=1.0-SEA_LOOK_GLOSS;");
      expect(fragment?.CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION, name).toContain("color+=wRadianceScaled*(SEA_LOOK_REFLECT-1.0);");
      expect(lit.defines, name).toEqual({ ...plain.defines, waterGloss: 0.5, waterRipple: 1, waterReflect: 2.5, waterChop: 0, waterSkyline: 0, waterDeep: 0, waterHaze: 1 });
      expect(JSON.stringify(lit.getUniforms?.()), name).toBe(JSON.stringify(plain.getUniforms?.()));
      expect(lit.getCustomCode?.("vertex"), name).toEqual(plain.getCustomCode?.("vertex"));
    }
  });
});
