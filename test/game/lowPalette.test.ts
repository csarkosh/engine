import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { PluginUniformBlock, Texture2D } from "@babylonjs/lite";
import { emptyAtmosphereUniforms } from "../../src/game/atmosphereParams.js";
import type { Rgb } from "../../src/game/colour.js";
import { ENGINE_LOOK, gameLook, type GameLook } from "../../src/game/gameLook.js";
import {
  PAINT_AMBER, PAINT_ASH, PAINT_NONE, PAINT_OILS, RED_HUE_FROM, RED_HUE_TO, SPLIT_TONE_DENSITY_SCALE, SPLIT_TONE_SATURATION_SCALE, agx, paintStep, type PaintPalette,
} from "../../src/game/gradeParams.js";
import { lightningPalette } from "../../src/game/lightning.js";
import {
  emptyMaterialGradeUniforms, emptyMaterialPaletteUniforms, lookPaletteNow, materialPaintStep, materialPaletteUniforms,
} from "../../src/game/materialGrade.js";
import { atmospherePlugin } from "../../src/game/lite/atmospherePlugin.js";
import { DISPLAY_CURVE_WGSL, MATERIAL_GRADE_WGSL, MATERIAL_PALETTE_WGSL, materialGradeWgsl, onColourPath } from "../../src/game/lite/displayCurve.js";
import { FRAME_FIELDS, FRAME_PALETTE_FIELDS, blockCarriesPalette, frameFields, inFrameBlock } from "../../src/game/lite/frameBlock.js";
import { gradeWgsl } from "../../src/game/lite/postWgsl.js";
import { shadeMaskPlugin } from "../../src/game/lite/shadeMask.js";
import { SKY_DOME_WGSL } from "../../src/game/lite/skyDome.js";
import { sourceText } from "../helpers/source.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * The material path's shader text and the frame's block as they were before a look could ask for its palette there (engine 0.2.54),
 * pinned by digest: a look that does not ask must draw with exactly these.
 */
const DIGESTS = {
  grade: "45d134b5cbc770bfcf5c8e23ec9cf97cf1ea5e38eb83edf91e1cbf664c323d63",
  air: "800a3de308c22545749365b580c2a83604ce6d9747c696daf48faff5f2728a36",
  airCurve: "97e5c003a1f31cc4e2e47816056e61299b809570fbaad483db5ce40a5a7c626c",
  sky: "a8e2eee566bb931fe95f11678222546e52e65a429d8179bf468f633bcb572b4a",
  mask: "6076da3467406d5375a46c2b209eea7d0c74da51f6e3b0dc3c833c73499e52b5",
  stage: "1d5a548b222ea89d5964070f55d31760f0332747227c03afa6d983c14b3d7009",
  fields: "09d7170f7a61847eff02460c8ed0e4614a47a9c38df817cf5a6e088288d43048",
};

/** A frame's block as the renderer lays it out (only its fields' names matter here): for a look that does not ask, and for one that does. */
const blockOf = (palette: boolean): PluginUniformBlock =>
  ({ name: "hikeFrame", offsets: new Map(frameFields(palette).map((field, i) => [field.name, i * 16])) }) as unknown as PluginUniformBlock;
const SHARED = blockOf(false);
const ASKED = blockOf(true);
const MAP = {} as unknown as Texture2D;
type Plugin = ReturnType<typeof atmospherePlugin>;
const fragmentCode = (plugin: Plugin): string => JSON.stringify({ c: plugin.getCustomCode?.("fragment" as never), d: plugin.defines });
/** A stage of the hike's own that ends with the display curve, as small as one can be. */
const STAGE = `fn f()->vec3<f32>{return displayColour(vec3<f32>(1.0),1.0,1.0);}\n${DISPLAY_CURVE_WGSL}fn g(){}\n`;

/** The title's palette as Port Ashton gives it: everything pulled hard to teal, a red kept out of the pull and taken back to its hue. */
const TEAL: PaintPalette = {
  shadows: { r: 0.01, g: 0.04, b: 0.05, density: 2.6, saturation: 0 },
  midtones: { r: 0.12, g: 0.4, b: 0.42, density: 2.6, saturation: 0 },
  highlights: { r: 1, g: 1, b: 1, density: 0.1, saturation: 0 },
  saturation: 0,
  contrast: 1.6,
  pivot: 0.18,
  lift: { r: 0.003, g: 0.004, b: 0.005 },
  keepWarm: 1,
  warmSaturation: 3,
};

/**
 * Port Ashford's title palette since 2026-11-28 (`client/src/titleLook.ts`): everything pulled hard to a deep blue, a red kept out of the
 * pull and taken back to its hue, and (with `keepRed`) a red the blue air has mixed in graded as red over the blue.
 */
const DEEP_BLUE: PaintPalette = {
  shadows: { r: 0.006, g: 0.014, b: 0.05, density: 2.6, saturation: 0 },
  midtones: { r: 0.05, g: 0.14, b: 0.38, density: 2.6, saturation: 0 },
  highlights: { r: 1, g: 1, b: 1, density: 0.1, saturation: 0 },
  saturation: 0,
  contrast: 1.6,
  pivot: 0.18,
  lift: { r: 0.003, g: 0.004, b: 0.005 },
  keepWarm: 1,
  warmSaturation: 3,
  keepRed: 1,
};

/** The paint step as it was before `keepRed` (engine 0.2.72), statement for statement: at `keepRed` 0 the step must be exactly this. */
function paintStepBefore(c: Rgb, p: PaintPalette): Rgb {
  const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
  const smooth = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const luma = (v: Rgb): number => 0.2126 * v.r + 0.7152 * v.g + 0.0722 * v.b;
  const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
  const band = (v: Rgb, mask: number, t: PaintPalette["shadows"]): Rgb => {
    const l = luma(v);
    const tinted = mix(v, { r: t.r * l, g: t.g * l, b: t.b * l }, t.density * SPLIT_TONE_DENSITY_SCALE);
    const g = luma(tinted);
    return mix(v, mix({ r: g, g, b: g }, tinted, 1 + t.saturation * SPLIT_TONE_SATURATION_SCALE), mask);
  };
  const l = luma(c);
  const shadowMask = 1 - smooth(0, 0.35, l);
  const highlightMask = smooth(0.55, 1, l);
  const midMask = 1 - shadowMask - highlightMask;
  const warm = smooth(0.08, 0.45, c.r - Math.max(c.g, c.b));
  const kept = 1 - (p.keepWarm ?? 0) * warm;
  let v = band(c, shadowMask * kept, p.shadows);
  v = band(v, midMask * kept, p.midtones);
  v = band(v, highlightMask * kept, p.highlights);
  const grey = luma(v);
  v = mix({ r: grey, g: grey, b: grey }, v, 1 + p.saturation * kept);
  const pl = luma(v);
  const lit = smooth(0.02, 0.25, pl) * (1 - smooth(0.55, 0.9, pl));
  const curve = (x: number): number => clamp01(x + (x - p.pivot) * (p.contrast - 1) * lit * kept);
  v = { r: curve(v.r), g: curve(v.g), b: curve(v.b) };
  v = { r: p.lift.r + v.r * (1 - p.lift.r), g: p.lift.g + v.g * (1 - p.lift.g), b: p.lift.b + v.b * (1 - p.lift.b) };
  const wl = luma(v);
  const ws = (p.warmSaturation ?? 0) * warm;
  return { r: Math.max(v.r + (v.r - wl) * ws, 0), g: Math.max(v.g + (v.g - wl) * ws, 0), b: Math.max(v.b + (v.b - wl) * ws, 0) };
}

/** A spread of display-linear colours: a deep shadow, a shadow, a mid grey, a lit grey, a highlight, a sky blue, a foliage green, a saturated red, a red paled toward pink. */
const SPREAD: readonly Rgb[] = [
  { r: 0.005, g: 0.006, b: 0.008 }, { r: 0.04, g: 0.04, b: 0.04 }, { r: 0.18, g: 0.18, b: 0.18 }, { r: 0.45, g: 0.45, b: 0.45 },
  { r: 0.85, g: 0.86, b: 0.88 }, { r: 0.3, g: 0.45, b: 0.7 }, { r: 0.12, g: 0.2, b: 0.06 }, { r: 0.8, g: 0.02, b: 0.02 }, { r: 0.6, g: 0.32, b: 0.34 },
];

const clamp = (c: Rgb): Rgb => ({ r: Math.min(1, Math.max(0, c.r)), g: Math.min(1, Math.max(0, c.g)), b: Math.min(1, Math.max(0, c.b)) });
/**
 * The worst differences from the chain's exact step, in 8-bit levels, just above what the square and the root give (`gradePalette`) on
 * `SPREAD` under oils, ash, amber and the title's teal: 6.01 (the teal's mid grey) and, for the red the frame has paled, 9.68 (the teal's).
 */
const OTHER_BOUND = 6.1;
const PALED_BOUND = 9.8;
const encode = (c: Rgb): Rgb => ({ r: Math.pow(c.r, 1 / 2.2), g: Math.pow(c.g, 1 / 2.2), b: Math.pow(c.b, 1 / 2.2) });
const close = (a: Rgb, b: Rgb, digits = 12): void => {
  expect(a.r).toBeCloseTo(b.r, digits);
  expect(a.g).toBeCloseTo(b.g, digits);
  expect(a.b).toBeCloseTo(b.b, digits);
};

describe("a look that does not ask for its palette on the tier with no post chain", () => {
  it("has no such field, and the engine's look gives none", () => {
    expect(ENGINE_LOOK.paletteOnLow).toBeUndefined();
    expect(gameLook({ exposure: 1.2 }).paletteOnLow).toBeUndefined();
  });

  it("draws every material on that tier with the shader text it always had", () => {
    expect(materialGradeWgsl(false)).toBe(MATERIAL_GRADE_WGSL);
    expect(sha(MATERIAL_GRADE_WGSL)).toBe(DIGESTS.grade);
    expect(sha(fragmentCode(atmospherePlugin(emptyAtmosphereUniforms(), MAP, SHARED, true, true, false)))).toBe(DIGESTS.air);
    expect(sha(fragmentCode(atmospherePlugin(emptyAtmosphereUniforms(), MAP, SHARED, false, true, true, 0.5)))).toBe(DIGESTS.airCurve);
    expect(sha(SKY_DOME_WGSL.fragmentGraded)).toBe(DIGESTS.sky);
    const mask = shadeMaskPlugin(SHARED, false);
    expect(sha(JSON.stringify({ c: mask.getCustomCode?.("fragment" as never), d: mask.defines }))).toBe(DIGESTS.mask);
    expect(sha(onColourPath(STAGE, false))).toBe(DIGESTS.stage);
    expect(onColourPath(STAGE, false, false)).toBe(onColourPath(STAGE, false));
  });

  it("adds no uniform to the material path's grade or to the frame's block", () => {
    expect(Object.keys(emptyMaterialGradeUniforms())).toEqual([
      "gradeCurveNeutral", "gradeCurvePositive", "gradeCurveNegative", "gradeVignette1", "gradeVignette2", "gradeScreen",
    ]);
    expect(frameFields(false)).toBe(FRAME_FIELDS);
    expect(blockCarriesPalette(SHARED)).toBe(false);
    expect(blockCarriesPalette(undefined)).toBe(false);
    expect(sha(JSON.stringify(FRAME_FIELDS))).toBe(DIGESTS.fields);
    for (const field of FRAME_PALETTE_FIELDS) expect(FRAME_FIELDS.map((f) => f.name)).not.toContain(field.name);
  });

  it("is given no palette in the renderer: the palette's fade, its uniforms and its variants are made only for a look that asks", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("const materialPalette = !chained && look.paletteOnLow === true;");
    expect(renderer).toContain("const materialFade = materialPalette ? createPaletteFade(clock, look.palette) : null;");
    expect(renderer).toContain("createPluginUniformBlock(engine, FRAME_BLOCK, [...frameFields(materialPalette)], \"vertex-fragment\")");
    // The record the no-chain frame is graded from is today's, with no palette, unless the look asks.
    expect(renderer).toContain(
      "const record = gradeRecordUnder(light.weather, light.hour, light.sky?.night ?? 0, side.look.unsettle, (clock() - madeAt) / 1000, shownStare, side.look.cast, materialFade === null ? undefined : lookPaletteNow(look, light.hour, light.weather.cloudCover, materialFade.now(), lightning), lookGain());",
    );
    expect(renderer).toContain("if (materialFade !== null) frameValues.palette = materialPaletteUniforms(record.paint, paletteValues);");
  });
});

describe("the chain's paint step, as a reference", () => {
  it("leaves a colour as it is under no palette", () => {
    for (const c of SPREAD) close(paintStep(c, PAINT_NONE), c);
  });

  it("pulls the shadows and the midtones toward the palette's tints", () => {
    // Oils: umber shadows, olive midtones; ash: blue-grey.
    const shadow = paintStep({ r: 0.04, g: 0.04, b: 0.04 }, PAINT_OILS);
    expect(shadow.r).toBeGreaterThan(shadow.b);
    const mid = paintStep({ r: 0.18, g: 0.18, b: 0.18 }, PAINT_OILS);
    expect(mid.r).toBeGreaterThan(mid.b);
    const ash = paintStep({ r: 0.04, g: 0.04, b: 0.04 }, PAINT_ASH);
    expect(ash.b).toBeGreaterThan(ash.r);
    // The title's teal: a grey goes teal.
    const teal = paintStep({ r: 0.18, g: 0.18, b: 0.18 }, TEAL);
    expect(teal.g).toBeGreaterThan(teal.r * 1.25);
    expect(teal.b).toBeGreaterThan(teal.r * 1.25);
  });

  it("keeps a saturated red out of the pull, lifting it as the blacks are lifted, and takes a paled red back toward its hue", () => {
    const red = { r: 0.8, g: 0.02, b: 0.02 };
    const lift = PAINT_AMBER.lift;
    close(paintStep(red, { ...PAINT_AMBER, keepWarm: 1 }), { r: lift.r + red.r * (1 - lift.r), g: lift.g + red.g * (1 - lift.g), b: lift.b + red.b * (1 - lift.b) });
    const pink = { r: 0.6, g: 0.32, b: 0.34 };
    const plain = paintStep(pink, { ...PAINT_NONE, warmSaturation: 0 });
    const taken = paintStep(pink, { ...PAINT_NONE, warmSaturation: 3 });
    expect(taken.r - taken.g).toBeGreaterThan(plain.r - plain.g);
    // The title's red window stays red under its teal.
    const window = paintStep(red, TEAL);
    expect(window.r).toBeGreaterThan(0.75);
    expect(window.g).toBeLessThan(0.05);
  });
});

describe("the paint step's keepRed", () => {
  /** Every colour of a 0 to 1 grid, 21 steps a channel. */
  const GRID: Rgb[] = [];
  for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) for (let k = 0; k <= 20; k++) GRID.push({ r: i / 20, g: j / 20, b: k / 20 });

  it("at 0, or absent, is the step exactly as it was, under every palette", () => {
    for (const p of [PAINT_OILS, PAINT_ASH, PAINT_AMBER, TEAL, DEEP_BLUE]) {
      for (const c of GRID) {
        expect(paintStep(c, { ...p, keepRed: 0 })).toEqual(paintStepBefore(c, p));
        expect(paintStep(c, { ...p, keepRed: undefined })).toEqual(paintStepBefore(c, p));
      }
    }
  });

  it("leaves a colour as it was where green is over blue by a tenth of its chroma (orange, amber, a warm white), and one with no red lead", () => {
    let left = 0;
    for (const c of GRID) {
      const chroma = c.r - Math.min(c.g, c.b);
      if (c.r > Math.max(c.g, c.b) && (c.b - c.g) / chroma > RED_HUE_FROM) continue;
      expect(paintStep(c, DEEP_BLUE)).toEqual(paintStepBefore(c, DEEP_BLUE));
      left++;
    }
    expect(left).toBeGreaterThan(GRID.length * 0.8);
    // Port Ashford's cold open: home's white wash (1, 0.5036, 0.1234) and the beam's warm white (1, 0.72, 0.42), at every brightness
    // through the tone map, grade exactly as before.
    for (const source of [{ r: 1, g: 0.5036, b: 0.1234 }, { r: 1, g: 0.72, b: 0.42 }]) {
      for (let k = 0; k <= 12; k += 0.05) {
        const c = agx({ r: source.r * k, g: source.g * k, b: source.b * k });
        expect(paintStep(c, DEEP_BLUE)).toEqual(paintStepBefore(c, DEEP_BLUE));
      }
    }
    expect(RED_HUE_FROM).toBeLessThan(RED_HUE_TO);
  });

  it("grades a red glow fading into blue air as red over the air: the red kept, no bluer than before or the air, never magenta", () => {
    // The cold open's window, measured on the rig (244, 0, 16 shown) and the purple air near it (59, 51, 75), taken back through the
    // step: a glow is the air with more and more of the window's colour in it.
    const air = { r: 0.1483, g: 0.0951, b: 0.2299 };
    const core = { r: 0.4548, g: 0.1067, b: 0.1225 };
    const airShown = paintStep(air, DEEP_BLUE);
    expect(airShown).toEqual(paintStepBefore(air, DEEP_BLUE));
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const c = { r: air.r + (core.r - air.r) * t, g: air.g + (core.g - air.g) * t, b: air.b + (core.b - air.b) * t };
      const now = paintStep(c, DEEP_BLUE);
      const before = paintStepBefore(c, DEEP_BLUE);
      expect(now.r, `${t}`).toBeGreaterThanOrEqual(before.r - 1e-12);
      expect(now.b, `${t}`).toBeLessThanOrEqual(Math.max(before.b, airShown.b) + 1e-12);
      // Never more magenta than before (blue over red, linear); from half way in, the blue under a third of the red.
      expect(now.b / now.r, `${t}`).toBeLessThanOrEqual(before.b / before.r + 1e-12);
      if (t >= 0.5 - 1e-9) expect(now.b / now.r, `${t}`).toBeLessThan(0.34);
    }
    // Before: half way out, the glow was magenta (blue over a third of its red); now it is red over the air's blue.
    const half = { r: (air.r + core.r) / 2, g: (air.g + core.g) / 2, b: (air.b + core.b) / 2 };
    expect(paintStepBefore(half, DEEP_BLUE).b / paintStepBefore(half, DEEP_BLUE).r).toBeGreaterThan(0.5);
    expect(paintStep(half, DEEP_BLUE).b / paintStep(half, DEEP_BLUE).r).toBeLessThan(0.34);
    // The window itself stays a pure red.
    const window = paintStep(core, DEEP_BLUE);
    expect(window.r).toBeGreaterThan(0.85);
    expect(Math.max(window.g, window.b)).toBeLessThan(0.01);
  });
});

describe("the palette in the material path's grade", () => {
  it("is the chain's paint step, statement for statement, read from the frame's block", () => {
    const chain = gradeWgsl(false);
    const from = chain.indexOf("  let l=gradeLuma(c);", chain.indexOf("@fragment"));
    const to = chain.indexOf("  c=gradeBand(c,shadowMask,u.shadowTint,u.shadowAmount);");
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const ours = (line: string): string =>
      line.replace(/u\.paint/g, "paint").replace(/gradeLuma\(/g, "paletteLuma(").replace(/gradeBand\(/g, "paletteBand(")
        .replace(/SPLIT_TONE_DENSITY_SCALE/g, "PALETTE_DENSITY_SCALE").replace(/SPLIT_TONE_SATURATION_SCALE/g, "PALETTE_SATURATION_SCALE");
    // The rods' blend is the chain's alone (the material path has no Purkinje): every other statement of the paint step, in order.
    const steps = chain.slice(from, to).split("\n").filter((line) => line.trim() !== "" && !/rod|purkinje/.test(line));
    expect(steps.length).toBe(17);
    let at = 0;
    for (const step of steps) {
      const found = MATERIAL_PALETTE_WGSL.indexOf(ours(step), at);
      expect(found, ours(step)).toBeGreaterThan(at - 1);
      at = found + 1;
    }
    // The band, as the chain's grade has it.
    const band = chain.slice(chain.indexOf("fn gradeBand("), chain.indexOf("}", chain.indexOf("fn gradeBand(")) + 1);
    expect(MATERIAL_PALETTE_WGSL).toContain(ours(band));
    expect(MATERIAL_PALETTE_WGSL).toContain(`const PALETTE_DENSITY_SCALE:f32=${SPLIT_TONE_DENSITY_SCALE};`);
    expect(MATERIAL_PALETTE_WGSL).toContain(`const PALETTE_SATURATION_SCALE:f32=${SPLIT_TONE_SATURATION_SCALE};`);
  });

  it("works near the chain's space at the weak tier's cost: the shown colour squared to linear first and its root taken after, no pow and no texture", () => {
    expect(MATERIAL_PALETTE_WGSL).toContain("let shownNonNegative=max(shown,vec3<f32>(0.0));\n  var c=shownNonNegative*shownNonNegative;");
    expect(MATERIAL_PALETTE_WGSL).toContain("return sqrt(clamp(c,vec3<f32>(0.0),vec3<f32>(1.0)));");
    expect(MATERIAL_PALETTE_WGSL).not.toMatch(/\bpow\(|\bexp|\blog/);
    expect(MATERIAL_PALETTE_WGSL).not.toMatch(/texture/i);
  });

  it("is laid on first in the colour curves, after the display curve and before the weather's split-tone", () => {
    const graded = materialGradeWgsl(true);
    expect(graded).toContain(MATERIAL_PALETTE_WGSL);
    expect(graded).toContain("fn gradeCurves(input:vec3<f32>)->vec3<f32>{\n  var color=gradePalette(input);\n  let luma=");
    // Everything else of the grade is as it was.
    expect(graded.replace(`${MATERIAL_PALETTE_WGSL}\n`, "").replace("var color=gradePalette(input);", "var color=input;")).toBe(MATERIAL_GRADE_WGSL);
  });

  it("reads only the block's palette fields, which the block holds only where a look asks", () => {
    const reads = [...MATERIAL_PALETTE_WGSL.matchAll(/hikeFrame\.(\w+)/g)].map((match) => match[1] as string);
    const names = FRAME_PALETTE_FIELDS.map((field) => field.name);
    expect(new Set(reads)).toEqual(new Set(names));
    for (const name of names) expect(inFrameBlock(name)).toBe(true);
    const asked = frameFields(true);
    // Laid with what seldom moves, after it and before what a frame moves.
    const first = asked.findIndex((field) => field.name === names[0]);
    expect(asked.slice(first, first + names.length)).toEqual(FRAME_PALETTE_FIELDS);
    expect(asked.filter((field) => !names.includes(field.name))).toEqual(FRAME_FIELDS);
    expect(asked[first + names.length]?.name).toBe("wetSwash");
  });

  it("matches its reference: the chain's step on the shown colour squared, held to 0 to 1, and its root", () => {
    const root = (c: Rgb): Rgb => ({ r: Math.sqrt(c.r), g: Math.sqrt(c.g), b: Math.sqrt(c.b) });
    for (const p of [PAINT_OILS, PAINT_ASH, PAINT_AMBER, TEAL, DEEP_BLUE]) {
      for (const c of SPREAD) {
        const shown = encode(c);
        const step = paintStep({ r: shown.r * shown.r, g: shown.g * shown.g, b: shown.b * shown.b }, p);
        close(materialPaintStep(shown, p), root(clamp(step)), 12);
      }
    }
  });

  it("is within a few levels of the chain's exact step on the same colour, but a red the frame has paled", () => {
    // The square and the root stand for the display's gamma of 2.2: on the same tone-mapped colour, the material path's result and
    // the chain's (`encode(clamp(paintStep(x)))`) differ by at most these, in levels of an 8-bit channel.
    const worst = { paled: 0, other: 0 };
    for (const p of [PAINT_OILS, PAINT_ASH, PAINT_AMBER, TEAL]) {
      SPREAD.forEach((c, i) => {
        const ours = materialPaintStep(encode(c), p);
        const chain = encode(clamp(paintStep(c, p)));
        const levels = 255 * Math.max(Math.abs(ours.r - chain.r), Math.abs(ours.g - chain.g), Math.abs(ours.b - chain.b));
        const which = i === SPREAD.length - 1 ? "paled" : "other";
        worst[which] = Math.max(worst[which], levels);
      });
    }
    expect(worst.other).toBeLessThan(OTHER_BOUND);
    expect(worst.paled).toBeLessThan(PALED_BOUND);
  });

  it("packs this frame's palette into six vectors", () => {
    const out = materialPaletteUniforms(TEAL, emptyMaterialPaletteUniforms());
    expect(out).toEqual({
      gradePaintShadows: [0.01, 0.04, 0.05, 2.6],
      gradePaintMidtones: [0.12, 0.4, 0.42, 2.6],
      gradePaintHighlights: [1, 1, 1, 0.1],
      gradePaintSaturations: [0, 0, 0, 0],
      gradePaintCurve: [1.6, 0.18, 1, 3],
      gradePaintLift: [0.003, 0.004, 0.005, 0],
    });
    expect(Object.keys(out)).toEqual(FRAME_PALETTE_FIELDS.map((field) => field.name));
    // keepRed, where a palette sets it, in the lift's fourth.
    expect(materialPaletteUniforms(DEEP_BLUE).gradePaintLift).toEqual([0.003, 0.004, 0.005, 1]);
    expect(materialPaletteUniforms({ ...TEAL, keepRed: 0.6 }).gradePaintLift[3]).toBe(0.6);
    const oils = materialPaletteUniforms(PAINT_OILS);
    expect(oils.gradePaintSaturations).toEqual([-0.2, -0.15, -0.3, -0.12]);
    expect(oils.gradePaintCurve).toEqual([1.22, 0.18, 0, 0]);
  });

  it("is this frame's palette: the look's grades by the hour where it has them, else the fade's, lifted by a flash", () => {
    const own: GameLook = gameLook({ palette: TEAL, paletteOnLow: true });
    expect(lookPaletteNow(own, 18, 0.85, PAINT_ASH, 0)).toBe(PAINT_ASH);
    expect(lookPaletteNow(own, 18, 0.85, PAINT_ASH, 0.75)).toEqual(lightningPalette(PAINT_ASH, 0.75));
    const graded = gameLook({ grades: [{ sun: -1, palette: PAINT_AMBER, exposure: 1, overcast: 1 }], paletteOnLow: true });
    expect(lookPaletteNow(graded, 12, 0, PAINT_ASH, 0)).toBe(PAINT_AMBER);
  });
});

describe("every material that grades on the tier with no post chain carries the palette where a look asks", () => {
  it("the air's plugin (the terrain, the forest, the props, the water, the game's own parts)", () => {
    expect(blockCarriesPalette(ASKED)).toBe(true);
    const air = atmospherePlugin(emptyAtmosphereUniforms(), MAP, ASKED, true, true, false);
    expect(fragmentCode(air)).toContain(JSON.stringify(materialGradeWgsl(true)).slice(1, -1));
    expect(air.defines).toEqual({ cloud: true, grade: true, curve: false, palette: true });
    // Its text is the plain grade's with the palette's put in.
    const plain = atmospherePlugin(emptyAtmosphereUniforms(), MAP, SHARED, true, true, false);
    expect(fragmentCode(air).replace(JSON.stringify(materialGradeWgsl(true)).slice(1, -1), JSON.stringify(MATERIAL_GRADE_WGSL).slice(1, -1)).replace(',"palette":true', ""))
      .toBe(fragmentCode(plain));
    // A material that does not grade (a tier with a chain) lays on no palette, whatever the block.
    expect(fragmentCode(atmospherePlugin(emptyAtmosphereUniforms(), MAP, ASKED, false, false, false))).not.toContain("gradePalette");
  });

  it("the sky's dome and the hike's own stages (the mist, the motes, the rain, the splashes, the spray)", () => {
    expect(SKY_DOME_WGSL.fragmentPalette).toContain(materialGradeWgsl(true));
    expect(SKY_DOME_WGSL.fragmentPalette.replace(materialGradeWgsl(true), MATERIAL_GRADE_WGSL)).toBe(SKY_DOME_WGSL.fragmentGraded);
    expect(onColourPath(STAGE, false, true)).toContain(materialGradeWgsl(true));
    expect(onColourPath(STAGE, false, true).replace(materialGradeWgsl(true), MATERIAL_GRADE_WGSL)).toBe(onColourPath(STAGE, false));
    expect(() => onColourPath(STAGE, true, true)).toThrow(/chain/);
    // Each of the hike's own stages asks the block it is handed.
    for (const stage of ["mistMeshes", "motes", "rain", "rainSplash", "surfSpray"]) {
      expect(sourceText(`game/lite/${stage}.ts`)).toMatch(/fragmentSource: stageReads\(onColourPath\([\w.]+, linear, blockCarriesPalette\(frame\)\), [A-Z]+_FRAME_READS\)/);
    }
    expect(sourceText("game/lite/skyDome.ts")).toContain("const palette = blockCarriesPalette(frame);");
    expect(sourceText("game/lite/skyDome.ts")).toContain("linear ? SKY_DOME_WGSL.fragmentLinear : palette ? SKY_DOME_WGSL.fragmentPalette : SKY_DOME_WGSL.fragmentGraded");
  });

  it("but not the shades' mask: its colour is data the veil reads (strength, how far gone, the real thing), which the chain never paints", () => {
    const text = (shared: PluginUniformBlock): string => {
      const mask = shadeMaskPlugin(shared, false);
      return JSON.stringify({ c: mask.getCustomCode?.("fragment" as never), d: mask.defines });
    };
    expect(text(ASKED)).toBe(text(SHARED));
    expect(sha(text(ASKED))).toBe(DIGESTS.mask);
    expect(text(ASKED)).not.toContain("gradePalette");
    // On a chain's tier the mask is handed on linear, as it always was, whatever the block.
    expect(JSON.stringify(shadeMaskPlugin(ASKED, true).getCustomCode?.("fragment" as never))).not.toContain("gradeCurves");
  });

  it("is handed the one block by the renderer, laid out with the palette where the look asks, and the palette's fade", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    // One block for every material of the hike, and each of these is handed it.
    expect(renderer.split("createPluginUniformBlock(engine, FRAME_BLOCK,").length).toBe(2);
    for (const made of [
      "createLiteSkyDome(engine, scene, shared, chained)", "createLiteMistMeshes(engine, scene, forest.seed, tier, shared, uploads, chained)",
      "createLiteMotes(engine, scene, tier, shared, uploads, chained)", "createLiteRain(engine, scene, tier, rainMap, shared, uploads, chained, rainLook)",
      "createLiteShadeMask(engine, scene, { shared, linear: chained,", "createLiteSurfSpray(engine, scene, shared, uploads, chained)",
      "createLiteRainSplash(engine, scene, tier, rainMap, shared, uploads, chained,",
      "atmospherePlugin(airValues, cloudMap as NonNullable<typeof cloudMap>, shared, !chained && cloudSteps > 0, !chained, !chained && linearPage, keep, hazeMultiple)",
    ]) expect(renderer).toContain(made);
    expect(renderer).toContain("materialFade?.set(PAINT_PALETTES[name], fadeSeconds);");
  });
});
