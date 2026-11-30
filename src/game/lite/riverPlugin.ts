/**
 * The river's and the estuary's water as a material plugin on Babylon Lite: Lite's PBR with what the water of a valley is about spliced in (`riverWgsl.ts` has the WGSL): the water's depth under each pixel from the cross-section its
 * vertices carry, its edge, the flow's ripples, the standing wave and the foam on its normal, the one alpha it is blended by, and the shore's tree line in place of the sky's reflection where the ray looks across the river.
 *
 * - **Its numbers** are one record (`RiverUniforms`) in the material's buffer, written when one moves: the clock, the wind, the rain, the water's colour and the shade of the banks.
 * - **Its picture** is the ripple bump, repeating and filtered through its smaller levels (the lakes' and the sea's).
 * - **Its vertex data** is 40 floats a vertex (`RIBBON_FLOATS`: `riverRibbon.ts`), ten vec4s.
 */
import type { MaterialPlugin, PluginUniformBlock, Texture2D } from "@babylonjs/lite";
import { frameReads } from "./frameBlock.js";
import { RIBBON_FLOATS } from "../riverRibbon.js";
import { uniformFields, writeUniforms } from "./pluginUniforms.js";
import { RIVER_COMPOSE_WGSL, RIVER_DEFS_WGSL, RIVER_LIGHTS_WGSL, RIVER_SPLIT_WGSL, RIVER_VERTEX_WGSL } from "./riverWgsl.js";
import derivativeUniformitySource from "../shaders/diagnostic/derivativeUniformity.wgsl?raw";
import { wgsl } from "../shaders/shaderText.js";

/** The plugin's place among a material's: just after the lakes', before the air's. */
export const RIVER_PRIORITY = 231;

/** What the river's material reads that moves: filled in place, written when it moves. */
export type RiverUniforms = {
  riverTime: Float32Array;
  riverWind: Float32Array;
  riverWindSpeed: Float32Array;
  riverRain: Float32Array;
  riverKd: Float32Array;
  /** The estuary's water, the sea's colours: where the river's cut has not begun the water wears these (`riverKd` and the material's base colour are the river's). */
  riverKdSea: Float32Array;
  /** The river's deep water's albedo and its shallows' (the cobbles' amber-green): the body's colour goes from one to the other with the depth. */
  riverBody: Float32Array;
  riverShallow: Float32Array;
  riverBodySea: Float32Array;
  riverShade: Float32Array;
  riverShadeOn: Float32Array;
  /** The distance (m) of the ribbon's reach on this tier: the water fades out over its last stretch (`RIVER_REACH_FADE`), into the ground's own paint of the river. */
  riverReach: Float32Array;
};

export function emptyRiverUniforms(): RiverUniforms {
  return {
    riverTime: new Float32Array(1), riverWind: new Float32Array([1, 0]), riverWindSpeed: new Float32Array(1), riverRain: new Float32Array(1),
    riverKd: new Float32Array(3), riverKdSea: new Float32Array(3), riverBody: new Float32Array(3), riverShallow: new Float32Array(3), riverBodySea: new Float32Array(3), riverShade: new Float32Array(3), riverShadeOn: new Float32Array(1), riverReach: new Float32Array(1),
  };
}

/** The vertex record's ten vec4s, by their names in the vertex stage. */
export const RIVER_ATTRIBUTES = ["rA", "rB", "rC", "rD", "rE", "rF", "rG", "rH", "rI", "rJ"] as const;

export function riverPlugin(uniforms: RiverUniforms, bump: Texture2D, shared: PluginUniformBlock): MaterialPlugin {
  return {
    name: "RiverWater",
    priority: RIVER_PRIORITY,
    getFragmentDirectives: () => wgsl(derivativeUniformitySource),
    getCustomCode: (stage) =>
      stage === "fragment"
        ? {
          CUSTOM_FRAGMENT_DEFINITIONS: frameReads(RIVER_DEFS_WGSL),
          CUSTOM_FRAGMENT_BEFORE_LIGHTS: frameReads(RIVER_LIGHTS_WGSL + RIVER_SPLIT_WGSL),
          CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: frameReads(RIVER_COMPOSE_WGSL),
        }
        : { CUSTOM_VERTEX_MAIN_END: RIVER_VERTEX_WGSL },
    getVertexAttributes: () => RIVER_ATTRIBUTES.map((name, i) => ({ name, type: "vec4<f32>", format: "float32x4" as const, stride: RIBBON_FLOATS * 4, offset: i * 16 })),
    getVaryings: () => RIVER_ATTRIBUTES.map((name) => ({ name: `v${name.toUpperCase()}`, type: "vec4<f32>" as const })),
    getUniforms: () => ({ ubo: uniformFields(uniforms) }),
    getUniformBlocks: () => [shared],
    getSamplers: () => [{ texture: "waterBump", sampler: "waterBumpSampler" }],
    writeUbo(data, offsets) {
      writeUniforms(data, offsets, uniforms);
    },
    bindTextures(out) {
      out.push({ texture: bump });
    },
    getActiveTextures(out) {
      out.push(bump);
    },
  };
}
