/**
 * The atmosphere as a material plugin on Babylon Lite: the air between the
 * eye and a surface, drawn by the surface's own material (`atmosphereParams.ts`
 * has the arithmetic and says what the air is; `cloudParams.ts` the ground
 * cloud). The WGSL is in `shaders/atmosphere/`, imported with `?raw`. Where
 * it goes in:
 *
 * - The fog is applied to the lit colour at the point before the final
 *   colour is composed, ahead of the display curve. Lite's scene fog stays
 *   off.
 * - The distance fog's density is a uniform of the plugin's
 *   (`atmBaseDensity`).
 * - With `atmOn` under a half the lit colour passes as it is, with no air at
 *   all. `atmOn` is 0 only while there is no record to draw the air by
 *   (`atmosphereUniforms`): before the sky's first slices are held
 *   (`lite/worldLight.ts`), or before the renderer's first frame is
 *   written. The hike's loop starts only once the sky is held
 *   (`Renderer.skyReady`), so no frame a player sees is drawn that way.
 *   The record's numbers are all 0 then, and the haze, whose constants are
 *   not, would darken the colour were it not for the early return.
 * - The uniforms are read as `material.<name>`, under the names
 *   `atmosphereUniforms` gives them; or, given the frame's block
 *   (`frameBlock.ts`), from the block, for the air is the same for every
 *   material and moves with the frame.
 * - The ground cloud is marched here only where the plugin is asked to
 *   (`cloud`): where a post chain marches it once a pixel, as the game's
 *   does (`postChain.ts`), a material draws none, and carries neither the
 *   march nor the cloud's map.
 */
import type { MaterialPlugin, PluginUniformBlock, Texture2D } from "@babylonjs/lite";
import { HAZE, type AtmosphereUniforms } from "../atmosphereParams.js";
import { DISPLAY_ENCODE_WGSL, GRADE_BLOCK, materialGradeWgsl } from "./displayCurve.js";
import { blockCarriesPalette, frameReads } from "./frameBlock.js";
import { uniformFields, writeUniforms } from "./pluginUniforms.js";
import cloudFogSource from "../shaders/atmosphere/cloudFog.wgsl?raw";
import fogSource from "../shaders/atmosphere/fog.wgsl?raw";
import cloudSource from "../shaders/atmosphere/cloud.wgsl?raw";
import foggedColourSource from "../shaders/atmosphere/foggedColour.wgsl?raw";
import gradeSource from "../shaders/atmosphere/grade.wgsl?raw";
import { fill, wgsl } from "../shaders/shaderText.js";

/** The ground haze's density as the shader text has it: the engine's `HAZE.density` times the look's multiple, a WGSL f32 literal (always with a decimal point). */
export function hazeDensityText(haze = 1): string {
  const text = (HAZE.density * haze).toFixed(9).replace(/0+$/, "");
  return text.endsWith(".") ? `${text}0` : text;
}

const atmWgsl = (cloud: boolean, haze = 1): string =>
  fill(wgsl(fogSource), { hazeDensity: hazeDensityText(haze), cloudDefs: cloud ? ATM_CLOUD_WGSL : "", cloudFog: cloud ? wgsl(cloudFogSource) : "return fogged;" });

/** The ground cloud's march, as the far softening's pass has it too (`postWgsl.ts`). */
const ATM_CLOUD_WGSL = wgsl(cloudSource);

/** The plugin's place among a material's: after every plugin that shades the surface. */
export const ATMOSPHERE_PRIORITY = 900;

/**
 * The plugin, drawing the air by `uniforms`: one record, filled in place
 * every frame (`atmosphereUniforms`) and read whenever the material's
 * uniforms are written. `cloudMap` is the ground cloud's map
 * (`cloudNoiseMap`), repeating, read bilinearly. Given `shared`, the frame's
 * block, the air is read from it and the material carries none of it: the
 * renderer writes the block once a frame from the same record. `cloud`
 * false leaves the ground cloud to a post chain: the material marches none
 * and binds no map. `grade`: the tier has no post chain, and the material
 * grades its own colour as Babylon.js's image processing does there
 * (`displayCurve.ts`): the vignette on the fogged colour ahead of the tone
 * map, the colour curves and the dither after Lite's display curve.
 * `curve`: Lite's materials do not end with that curve (the page has
 * drawn a tier with a chain, and Lite's linear output is the whole page's
 * from then), so the plugin encodes the colour for the display itself,
 * ahead of the curves. `keep`: the share of the air laid over the
 * surface, 0 to 1 (a game's look thins the air over its sea alone:
 * `LookWater.haze`); absent or 1, all of it, and the text is as it was.
 * `haze`: the look's multiple of the ground haze's density (`GameLook.haze`, absent: 1), formed into the fog's text as its constant.
 * Where `grade` and the frame's block carries a look's palette
 * (`blockCarriesPalette`, `GameLook.paletteOnLow`), the palette is laid on
 * in that grade (`materialGradeWgsl`); where it carries none, the text and
 * the defines are as they were.
 */
export function atmospherePlugin(
  uniforms: AtmosphereUniforms, cloudMap: Texture2D, shared?: PluginUniformBlock, cloud = true, grade = false, curve = false, keep?: number, haze?: number,
): MaterialPlugin {
  if (grade && shared === undefined) throw new Error("the material path's grade is read from the frame's block");
  if (curve && !grade) throw new Error("the display curve is laid on by the material path's grade");
  const palette = grade && blockCarriesPalette(shared);
  const fog = "atmosphereFog(color,input.worldPos,scene.vEyePosition.xyz)";
  const thinned = keep !== undefined && keep !== 1;
  const fogged = thinned ? `mix(color,${fog},${keep.toFixed(4)})` : fog;
  const definitions = `${shared === undefined ? atmWgsl(cloud, haze) : frameReads(atmWgsl(cloud, haze))}${grade ? materialGradeWgsl(palette) : ""}${curve ? DISPLAY_ENCODE_WGSL : ""}`;
  return {
    name: "Atmosphere",
    priority: ATMOSPHERE_PRIORITY,
    getCustomCode: (stage) =>
      stage === "fragment"
        ? {
          CUSTOM_FRAGMENT_DEFINITIONS: definitions,
          CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: fill(wgsl(foggedColourSource), { fogged, vignette: grade ? "color=gradeVignette(color,input.clipPos.xy);" : "" }),
          // After Lite's own display curve, last in the fragment.
          ...(grade ? { CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: fill(wgsl(gradeSource), { encode: curve ? `color=displayEncoded(color,${GRADE_BLOCK}.frameContrast);` : "" }) } : {}),
        }
        : null,
    ...(shared === undefined
      ? {
        getUniforms: () => ({ ubo: uniformFields(uniforms) }),
        writeUbo(data: Float32Array, offsets: ReadonlyMap<string, number>) {
          writeUniforms(data, offsets, uniforms);
        },
      }
      : { getUniformBlocks: () => [shared] }),
    ...(cloud
      ? {
        getSamplers: () => [{ texture: "atmCloudMap", sampler: "atmCloudMapSampler" }],
        bindTextures(out: { texture: Texture2D }[]) {
          out.push({ texture: cloudMap });
        },
        getActiveTextures(out: Texture2D[]) {
          out.push(cloudMap);
        },
      }
      : {}),
    // A material that marches no cloud is another program: the two are told apart.
    defines: { cloud, grade, curve, ...(thinned ? { airKeep: keep } : {}), ...(palette ? { palette } : {}) },
  };
}
