/**
 * The post chain's passes in WGSL, for Babylon Lite: the game's fragment
 * shaders (`farSoft.fragment.glsl`, `taa.fragment.glsl`,
 * `taaSharpen.fragment.glsl`, `paint.fragment.glsl`, `paintCompose.fragment.glsl`,
 * `halationExtract.fragment.glsl`, `grade.fragment.glsl`, `lens.fragment.glsl`)
 * statement for statement, and how a pass's uniforms are laid out from the
 * record `postFrame.ts` makes of them. The text of the passes is in
 * `shaders/post/`, imported with `?raw`, with a slot (`${name}`) where a
 * number or a piece is written in (`shaders/shaderText.ts`).
 *
 * What differs from the GLSL is where a pass reads and writes, never what
 * it computes:
 *
 * - **A pass computes in the game's coordinates**, `vUV` counting up the
 *   frame from its foot, and turns it over only where it reads a texture
 *   (`tx`): a texture's rows count down from its top.
 * - **The depth is the frame's own.** The game draws each pixel's distance
 *   along the view as a second target of its scene's pass, four samples a
 *   pixel, resolved to their mean, 0 where nothing was drawn. Here the
 *   scene's pass has one target, and its depth buffer is read instead: a
 *   pass of four reads a pixel (`DEPTH_RESOLVE`) turns each sample's depth
 *   into its distance (Lite's depth runs from 1 at the near plane to 0 where
 *   nothing was drawn) and writes their mean, which the far softening and
 *   the anti-aliasing then read as the game's passes read theirs.
 * - **The compose is the grade's first statement.** The game's compose
 *   writes a frame that only the grade reads, each pixel at its own place,
 *   so the two are one pass here (`gradeWgsl`), and on the tier with the
 *   halation the extract makes the composed frame's four texels under each
 *   of its own for itself (`HALATION_EXTRACT`), as the bilinear read of the
 *   game's does.
 * - **What a frame does not show is not worked out.** The grade's shade
 *   block (seventeen reads of the mask) runs only while a figure is in the
 *   mask, its stare block only while the darkness has closed at all and the
 *   chase's cast only while it is in; the halation is read only on the tier
 *   that makes it. In the GLSL each is multiplied by its gate.
 *
 * Loads nothing.
 */
import { HALATION_CAP, HALATION_THRESHOLD, PAINT_REACH } from "../postParams.js";
import postVertexSource from "../shaders/post/post.vertex.wgsl?raw";
import depthResolveFragmentSource from "../shaders/post/depthResolve.fragment.wgsl?raw";
import farSoftFragmentSource from "../shaders/post/farSoft.fragment.wgsl?raw";
import farSoftCloudMarchSource from "../shaders/post/farSoftCloudMarch.wgsl?raw";
import { AIR_LIGHTS_MOST, AIR_LIGHT_FLOATS } from "../airLights.js";
import airLightsSource from "../shaders/post/airLights.wgsl?raw";
import airCloudMarchSource from "../shaders/post/airCloudMarch.wgsl?raw";
import airCloudLitSource from "../shaders/post/airCloudLit.wgsl?raw";
import airCallSource from "../shaders/post/airCall.wgsl?raw";
import taaFragmentSource from "../shaders/post/taa.fragment.wgsl?raw";
import taaSharpenFragmentSource from "../shaders/post/taaSharpen.fragment.wgsl?raw";
import paintFragmentSource from "../shaders/post/paint.fragment.wgsl?raw";
import composeSource from "../shaders/post/compose.wgsl?raw";
import halationExtractFragmentSource from "../shaders/post/halationExtract.fragment.wgsl?raw";
import blurFragmentSource from "../shaders/post/blur.fragment.wgsl?raw";
import shadeHelpersSource from "../shaders/post/shadeHelpers.wgsl?raw";
import shadeBlockSource from "../shaders/post/shadeBlock.wgsl?raw";
import stareBlockSource from "../shaders/post/stareBlock.wgsl?raw";
import gradeHalationSource from "../shaders/post/gradeHalation.wgsl?raw";
import gradeHalationSmoothSource from "../shaders/post/gradeHalationSmooth.wgsl?raw";
import halationShrinkSource from "../shaders/post/halationShrink.fragment.wgsl?raw";
import gradeFragmentSource from "../shaders/post/grade.fragment.wgsl?raw";
import finishGradeSource from "../shaders/post/finishGrade.wgsl?raw";
import finishLineSource from "../shaders/post/finishLine.wgsl?raw";
import finishLineThroughSource from "../shaders/post/finishLineThrough.wgsl?raw";
import finishLineThroughCoreSource from "../shaders/post/finishLineThroughCore.wgsl?raw";
import lineOnlyThroughSource from "../shaders/post/lineOnlyThrough.wgsl?raw";
import lineOnlyFragmentSource from "../shaders/post/lineOnly.fragment.wgsl?raw";
import lineWaterCoreSource from "../shaders/post/lineWaterCore.wgsl?raw";
import finishLineWaterSource from "../shaders/post/finishLineWater.wgsl?raw";
import lineOnlyWaterSource from "../shaders/post/lineOnlyWater.wgsl?raw";
import lensFragmentSource from "../shaders/post/lens.fragment.wgsl?raw";
import { fill, wgsl } from "../shaders/shaderText.js";

/** A uniform's WGSL type by how many floats its record holds: nine are a 3 by 3 matrix, column by column. */
const TYPES: Readonly<Record<number, { type: string; align: number; size: number }>> = {
  1: { type: "f32", align: 4, size: 4 },
  2: { type: "vec2<f32>", align: 8, size: 8 },
  3: { type: "vec3<f32>", align: 16, size: 12 },
  4: { type: "vec4<f32>", align: 16, size: 16 },
  9: { type: "mat3x3<f32>", align: 16, size: 48 },
};

/** A pass's uniforms as WGSL lays them out: the struct's text, each field's offset in floats, and the struct's size in bytes. */
export type PassLayout = { readonly struct: string; readonly offsets: ReadonlyMap<string, number>; readonly bytes: number };

/** The layout of `record`'s fields, in the record's own order, as the struct `U`. */
export function passLayout(record: Readonly<Record<string, ArrayLike<number>>>): PassLayout {
  const offsets = new Map<string, number>();
  const fields: string[] = [];
  let at = 0;
  for (const [name, value] of Object.entries(record)) {
    const kind = TYPES[value.length];
    if (kind === undefined) throw new Error(`the uniform ${name} has ${value.length} floats, which no WGSL type holds`);
    at = Math.ceil(at / kind.align) * kind.align;
    offsets.set(name, at / 4);
    fields.push(`${name}:${kind.type}`);
    at += kind.size;
  }
  return { struct: `struct U{${fields.join(",")}}`, offsets, bytes: Math.max(16, Math.ceil(at / 16) * 16) };
}

/** Writes `record` into `data` from float `base` on, by `layout`: a matrix's columns three floats each, a column every four. */
export function writePass(data: Float32Array, base: number, layout: PassLayout, record: Readonly<Record<string, ArrayLike<number>>>): void {
  for (const name in record) {
    const offset = layout.offsets.get(name);
    if (offset === undefined) throw new Error(`no uniform ${name} in the pass's layout`);
    const value = record[name] as ArrayLike<number>;
    const at = base + offset;
    if (value.length === 9) {
      for (let column = 0; column < 3; column++) for (let row = 0; row < 3; row++) data[at + column * 4 + row] = value[column * 3 + row] as number;
    } else {
      for (let i = 0; i < value.length; i++) data[at + i] = value[i] as number;
    }
  }
}

/** The stage every pass shares: one triangle over the frame, `vUV` counting up from the frame's foot as the game's does. */
export const POST_VERTEX_WGSL = wgsl(postVertexSource);

/**
 * The depth's resolve: each of a pixel's samples as its distance along the
 * view, `depthTerms.y / (d - depthTerms.x)` with the projection's two depth
 * terms, 0 where nothing was drawn, and their mean. `samples` is how many
 * samples a pixel the scene's pass has.
 */
export function depthResolveWgsl(samples: number): string {
  return fill(wgsl(depthResolveFragmentSource), { samples });
}

/** The statement that marches the cloud's depth, as the far softening has it with no lights in the air. */
export const FAR_SOFT_CLOUD_MARCH = wgsl(farSoftCloudMarchSource);

/** The bytes of the lights-in-the-air uniform: a vec4 of the look's terms, then sixteen lights of three vec4s. */
export const AIR_LIGHTS_BYTES = AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS * 4 + 16;

/**
 * farSoft.fragment.glsl. `line`: the look's finish draws a line (`GameLook.finish.line`); without it the text is
 * the game's own, none of the line's code in it.
 *
 * The line is drawn here, from the depth this pass already reads, ahead of the anti-aliasing, which steadies it
 * (the depth is jittered a frame at a time, as the scene is). What it measures is the second difference, over the
 * four neighbours a texel of the depth texture away, of the inverse of the distance (affine across the screen on
 * any flat plane, so a wall seen at a glancing angle gives 0; the sky is about 0), divided by the largest of the
 * five readings: about the relative step in inverse distance, the same at any distance. The look's
 * `lineFrom` and `lineTo` (`finishLineBand`) ease it in, and `lineNear`, `lineFar`, `lineFarBand` and `lineFarWeight`
 * (`finishLineFar`) make the line need a deeper step, and draw lighter, the farther off the nearest of the five lies. The line multiplies the colour by `finishLine.xyz`, by
 * `finishLine.w` where it is full.
 *
 * `through` (with `line`): the chain keeps the frame and the look draws the line on what shows through the surfaces it
 * marks (`GameLook.finish.lineThrough`: the rule in `finishLineThroughCore.wgsl`, which the tier with no chain's pass runs too, and this pass's reads in `finishLineThrough.wgsl`): two textures more (bindings 6 and 7: the depth the first
 * half left and the scene's multisampled depth) and two uniforms more (`depthTerms`, `lineKept`). Without it the text is
 * what it always was. The tier with no chain has its own (`lineOnlyWgsl`).
 *
 * `water` (with `line`): the line goes only a little way under the water (`GameLook.finish.lineWater`: the rule in `lineWaterCore.wgsl`, a pixel's
 * place in `finishLineWater.wgsl`), read from beside its place by the sway and kept by the share the rule gives; one uniform more (`lineWater`).
 * Without it the text is what it was.
 *
 * `air`: the look has lights in the air (`airLights.wgsl`): their uniform at binding 8 when the line goes through marked surfaces, 6 otherwise,
 * the cloud's march gathering their light and the glow along each pixel's ray. Without it the text is what it was.
 */
export function farSoftWgsl(line: boolean, through = false, water = false, air = false): string {
  const seen = line && through;
  const under = line && water;
  const measure = seen ? "lineSeen" : "lineEdge";
  return fill(wgsl(farSoftFragmentSource), {
    airFunctions: air ? `\n${fill(wgsl(airLightsSource), { binding: seen ? 8 : 6, most: AIR_LIGHTS_MOST })}` : "",
    cloudMarch: air ? wgsl(airCloudMarchSource) : FAR_SOFT_CLOUD_MARCH,
    cloudLit: air ? `\n    ${wgsl(airCloudLitSource)}` : "",
    airCall: air ? `\n  ${wgsl(airCallSource)}` : "",
    lineFunctions: line ? `\n${wgsl(finishLineSource)}${seen ? `\n${wgsl(finishLineThroughCoreSource)}\n${wgsl(finishLineThroughSource)}` : ""}${under ? `\n${wgsl(lineWaterCoreSource)}\n${wgsl(finishLineWaterSource)}` : ""}` : "",
    lineCall: under
      ? `\n  let lineW=lineUnder(vUV);\n  col=mix(col,col*u.finishLine.xyz,${measure}(vUV+lineW.xy*u.texel)*lineW.z*u.finishLine.w);`
      : seen ? "\n  col=finishLineThrough(vUV,col);" : line ? "\n  col=finishLine(vUV,col);" : "",
  });
}

/**
 * The finish's line on the tier with no post chain (`lineOnly.ts`): the scene's colour and its multisampled depth read
 * as they stand, the line multiplied in. The measure is `finishLine.wgsl`'s, from the depth's own samples: no depth
 * resolve and no far softening stand between.
 *
 * `through`: the tier keeps the frame (`RenderSide.keepsFrame`) and the look draws the line on what shows through the surfaces the game marks
 * (`GameLook.finish.lineThrough`): the same rule as the chain's (`finishLineThroughCore.wgsl`) with this pass's reads (`lineOnlyThrough.wgsl`: the kept
 * depth as binding 3) and a `lineKept` uniform after the others. Without it the text is what it was.
 *
 * `water`: the line goes only a little way under the water (`GameLook.finish.lineWater`): the chain's rule (`lineWaterCore.wgsl`) with this pass's
 * place of a pixel (`lineOnlyWater.wgsl`), and five uniforms more (`lineWater` and the camera's eye and basis). Without it the text is what it was.
 */
export function lineOnlyWgsl(samples: number, through = false, water = false): string {
  const measure = through ? "lineSeen" : "lineEdge";
  return fill(wgsl(lineOnlyFragmentSource), {
    samples,
    lineThroughFunctions: `${through ? `\n${wgsl(finishLineThroughCoreSource)}\n${wgsl(lineOnlyThroughSource)}` : ""}${water ? `\n${wgsl(lineWaterCoreSource)}\n${wgsl(lineOnlyWaterSource)}` : ""}`,
    lineMeasure: water ? `${measure}(lineSwayAt(at))*lineKeepAt(at)` : `${measure}(at)`,
  });
}

/** farSoft.fragment.glsl, with no finish. */
export const FAR_SOFT_WGSL = farSoftWgsl(false);

/** taa.fragment.glsl. */
export const TAA_WGSL = wgsl(taaFragmentSource);

/** taaSharpen.fragment.glsl. */
export const TAA_SHARPEN_WGSL = wgsl(taaSharpenFragmentSource);

/** paint.fragment.glsl: its eight sectors' sums as arrays, where the GLSL names each. */
export const PAINT_WGSL = fill(wgsl(paintFragmentSource), { paintReach: PAINT_REACH });

/**
 * paintCompose.fragment.glsl as a function of the place: `composed(uv)` is
 * the pixel the game's compose writes there, from the strokes
 * (`paintSampler`, the GLSL's `textureSampler`) and the frame they were
 * painted from (`sceneSampler`).
 */
const COMPOSE_WGSL = wgsl(composeSource);

/**
 * halationExtract.fragment.glsl, at a quarter of the frame on each axis. The
 * game's reads the composed frame once, bilinearly, at its own texel's
 * centre, which is the mean of the four composed texels round it; here
 * those four are composed in place (`texel` is the full frame's).
 */
export function halationExtractWgsl(threshold: number, cap: number, warm = 0): string {
  return fill(wgsl(halationExtractFragmentSource), { compose: COMPOSE_WGSL, threshold: wgslFloat(threshold), cap: wgslFloat(cap), warm: wgslFloat(warm) });
}

/** A number as a WGSL `f32` literal: a whole number with its `.0`. */
function wgslFloat(n: number): string {
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

/** The extract with the engine's own threshold and cap. */
export const HALATION_EXTRACT_WGSL = halationExtractWgsl(HALATION_THRESHOLD, HALATION_CAP);

/** The kernel Babylon.js's blur pass takes for the one it is asked for: the nearest odd one whose half is even, so its taps pair up either side of the centre. */
export function blurKernel(ideal: number): number {
  const v = Math.round(Math.max(ideal, 1));
  for (const k of [v, v - 1, v + 1, v - 2, v + 2]) {
    if (k % 2 !== 0 && Math.floor(k / 2) % 2 === 0 && k > 0) return Math.max(k, 3);
  }
  return Math.max(v, 3);
}

/** A blur's reads, in texels from the centre along its axis, and the weight of each, as Babylon.js's blur pass makes them for `kernel`. */
export function blurTaps(kernel: number): { offsets: number[]; weights: number[] } {
  // Babylon.js's `BlurPostProcess`: a Gaussian of sigma a third of the kernel's half-width, its weights summing to
  // one, neighbouring taps joined into one linear read each.
  const n = blurKernel(kernel);
  const centre = (n - 1) / 2;
  const gaussian = (x: number): number => {
    const sigma = 1 / 3;
    const denominator = Math.sqrt(2.0 * Math.PI) * sigma;
    const exponent = -((x * x) / (2.0 * sigma * sigma));
    return (1.0 / denominator) * Math.exp(exponent);
  };
  let offsets: number[] = [];
  let weights: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const w = gaussian(u * 2.0 - 1);
    offsets[i] = i - centre;
    weights[i] = w;
    total += w;
  }
  for (let i = 0; i < weights.length; i++) weights[i] = (weights[i] as number) / total;
  // Pairs either side of the centre become one read between them, by their weights.
  const linearOffsets: number[] = [];
  const linearWeights: number[] = [];
  const merged: [number, number][] = [];
  for (let i = 0; i <= centre; i += 2) {
    const j = Math.min(i + 1, Math.floor(centre));
    if (i === j) merged.push([offsets[i] as number, weights[i] as number]);
    else {
      const shared = j === centre;
      const weightLinear = (weights[i] as number) + (weights[j] as number) * (shared ? 0.5 : 1.0);
      const offsetLinear = (offsets[i] as number) + 1 / (1 + (weights[i] as number) / (weights[j] as number));
      if (offsetLinear === 0) {
        merged.push([offsets[i] as number, weights[i] as number]);
        merged.push([(offsets[i] as number) + 1, weights[i + 1] as number]);
      } else {
        merged.push([offsetLinear, weightLinear]);
        merged.push([-offsetLinear, weightLinear]);
      }
    }
  }
  for (const [o, w] of merged) {
    linearOffsets.push(o);
    linearWeights.push(w);
  }
  offsets = linearOffsets;
  weights = linearWeights;
  return { offsets, weights };
}

/** A blur pass along `delta` (a texel along its axis): Babylon.js's kernel blur, its taps as `blurTaps` gives them. */
export function blurWgsl(kernel: number): string {
  const { offsets, weights } = blurTaps(kernel);
  // Eight decimals each, as Babylon.js writes them into its shader.
  const taps = offsets.map((o, i) => `  blend+=textureSampleLevel(textureSampler,postSampler,tx(vUV+u.delta*${o.toFixed(8)}),0.0)*${(weights[i] as number).toFixed(8)};`).join("\n");
  return fill(wgsl(blurFragmentSource), { taps });
}

/**
 * The reads of a box `shrink` texels a side around a small texel's centre, as offsets in the source's texels along one axis and a weight
 * each: the texels in linear pairs (a read halfway between two is their mean), and the last alone where `shrink` is odd. The weights
 * sum to one and every texel of the box counts the same.
 */
export function boxTaps(shrink: number): { offsets: number[]; weights: number[] } {
  const n = Math.max(1, Math.round(shrink));
  const offsets: number[] = [];
  const weights: number[] = [];
  for (let i = 0; i < n; i += 2) {
    const first = i - (n - 1) / 2;
    if (i + 1 < n) {
      offsets.push(first + 0.5);
      weights.push(2 / n);
    } else {
      offsets.push(first);
      weights.push(1 / n);
    }
  }
  return { offsets, weights };
}

/** The halation's extract averaged down to a target `shrink` times smaller a side (`halationShrink.fragment.wgsl`); `u.delta` is a source texel. */
export function halationShrinkWgsl(shrink: number): string {
  const { offsets, weights } = boxTaps(shrink);
  const reads: string[] = [];
  for (let y = 0; y < offsets.length; y++) {
    for (let x = 0; x < offsets.length; x++) {
      const w = (weights[x] as number) * (weights[y] as number);
      reads.push(`  blend+=textureSampleLevel(textureSampler,postSampler,tx(vUV+u.delta*vec2<f32>(${(offsets[x] as number).toFixed(8)},${(offsets[y] as number).toFixed(8)})),0.0)*${w.toFixed(8)};`);
    }
  }
  return fill(wgsl(halationShrinkSource), { taps: reads.join("\n") });
}

/** grade.fragment.glsl's blotches for the shades' going: one octave of value noise on a hash. */
export const SHADE_HELPERS_WGSL = wgsl(shadeHelpersSource);

/**
 * grade.fragment.glsl's shade block: the mask read back through its blur
 * (`shadeRead`, the reader's own) and the frame `c` darkened by the figure,
 * only while a figure is in the mask. The veil on the tiers with no chain
 * runs the same text (`shadeVeil.ts`), as the game's veil carries the
 * grade's block.
 */
export const SHADE_BLOCK_WGSL = wgsl(shadeBlockSource);

/** grade.fragment.glsl's stare block: the darkness closing on an open centre (`centred` the place from the frame's middle), only while it has closed at all. */
export const STARE_BLOCK_WGSL = wgsl(stareBlockSource);

/**
 * grade.fragment.glsl, the compose ahead of it. `halation`: the tier makes a
 * halation, read from `halationSampler`; without it the GLSL screens the
 * frame with black, which changes nothing, and nothing is read here. `finish`: the look's
 * bands, grain and edge (`GameLook.finish`), laid over the shown colour at the end, before the dither
 * and after the pixel's place is known; without it the text is the game's own. `smooth`: the halo is read from a target smaller than a
 * quarter of the frame (`glowShrink`), through a cubic B-spline (`gradeHalationSmooth.wgsl`), so its texels do not show.
 */
export function gradeWgsl(halation: boolean, finish = false, smooth = false): string {
  return fill(wgsl(gradeFragmentSource), { halationBinding: halation ? "@group(0)@binding(5)var halationSampler:texture_2d<f32>;" : "", compose: COMPOSE_WGSL, shadeHelpers: SHADE_HELPERS_WGSL, shadeBlock: SHADE_BLOCK_WGSL, halation: halation ? wgsl(smooth ? gradeHalationSmoothSource : gradeHalationSource) : "", stareBlock: STARE_BLOCK_WGSL, finish: finish ? `\n${wgsl(finishGradeSource)}` : "" });
}

/** lens.fragment.glsl. */
export const LENS_WGSL = wgsl(lensFragmentSource);
