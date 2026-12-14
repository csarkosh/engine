/**
 * The grade on the material colour path, with no engine: what the tiers
 * with no post chain grade their frame with inside every material, after
 * the manner of Babylon.js's image processing there. The colour curves that
 * carry the weather's split-tone and the chase's cast, the vignette, and the
 * dither, each as the numbers a shader reads, worked out as Babylon.js works
 * them out from its own settings (`ColorCurves`, `ImageProcessingConfiguration`).
 *
 * The renderer reads the vectors (`lite/displayCurve.ts`).
 *
 * A look that asks (`GameLook.paletteOnLow`) has its painted palette laid on there too, as the chain's grade lays it on: the numbers
 * (`materialPaletteUniforms`), the palette of the frame (`lookPaletteNow`) and the reference of the shader's arithmetic
 * (`materialPaintStep`).
 */
import type { Rgb } from "./colour.js";
import { lookGradeAt, type GameLook } from "./gameLook.js";
import { CHASE_SHADOW_DENSITY, CHASE_SHADOW_HUE, VIGNETTE_COLOUR, paintStep, type GradeRecord, type PaintPalette, type Tint } from "./gradeParams.js";
import { lightningPalette } from "./lightning.js";
import { gradeUnder, saturationUnder, type WeatherParams } from "./weather.js";

/** One band of the curves, on Babylon.js's own scales: a hue in degrees, a density and a saturation each within -100 to 100. */
export type CurveBand = { hue: number; density: number; saturation: number };

/** The colour curves' settings: the three bands and the whole frame's saturation, as Babylon.js's `ColorCurves` holds them. */
export type CurveSettings = { globalSaturation: number; shadows: CurveBand; midtones: CurveBand; highlights: CurveBand };

/** The hue a band stands at where it is given none: Babylon.js's own default. */
export const CURVE_DEFAULT_HUE = 30;

/**
 * The curves' settings under a weather and the chase's cast (0 to 1): the
 * weather's split-tone, the whole frame's saturation, and under the chase
 * the shadows turned toward burgundy and deepened.
 */
export function curveSettingsUnder(weather: WeatherParams, chase: number): CurveSettings {
  const g = gradeUnder(weather);
  return {
    globalSaturation: saturationUnder(weather),
    shadows: { hue: g.shadowsHue + (CHASE_SHADOW_HUE - g.shadowsHue) * chase, density: g.shadowsDensity + CHASE_SHADOW_DENSITY * chase, saturation: g.shadowsSaturation },
    midtones: { hue: g.midtonesHue, density: g.midtonesDensity, saturation: g.midtonesSaturation },
    highlights: { hue: g.highlightsHue, density: g.highlightsDensity, saturation: g.highlightsSaturation },
  };
}

type V4 = [number, number, number, number];

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** Babylon.js's slider curve: the square of a share of a hundred, its sign kept. */
function sliderNonlinear(value: number): number {
  const v = value / 100;
  let x = Math.abs(v);
  x = Math.pow(x, 2);
  if (v < 0) x *= -1;
  return x * 100;
}

/** A colour from a hue (degrees), a saturation and a brightness (each of a hundred), as Babylon.js converts one. */
function fromHsb(hue: number, saturation: number, brightness: number, out: V4): void {
  let h = clamp(hue, 0, 360);
  const s = clamp(saturation / 100, 0, 1);
  const v = clamp(brightness / 100, 0, 1);
  if (s === 0) {
    out[0] = v;
    out[1] = v;
    out[2] = v;
  } else {
    h /= 60;
    const i = Math.floor(h);
    const f = h - i;
    const p = v * (1 - s);
    const q = v * (1 - s * f);
    const t = v * (1 - s * (1 - f));
    const [r, g, b] = i === 0 ? [v, t, p] : i === 1 ? [q, v, p] : i === 2 ? [p, v, t] : i === 3 ? [p, q, v] : i === 4 ? [t, p, v] : [v, p, q];
    out[0] = r as number;
    out[1] = g as number;
    out[2] = b as number;
  }
  out[3] = 1;
}

/** One band's curve: the filter colour doubled, and one plus a hundredth of the saturation in its fourth place. */
function bandCurve(hue: number, density: number, saturation: number, exposure: number, out: V4): V4 {
  let h = clamp(hue, 0, 360);
  let d = clamp(density, -100, 100);
  const s = clamp(saturation, -100, 100);
  const e = sliderNonlinear(clamp(exposure, -100, 100));
  // The density's slider is curved, and halved so the fullest filter is half a control.
  d = sliderNonlinear(d) * 0.5;
  if (d < 0) {
    d *= -1;
    h = (h + 180) % 360;
  }
  fromHsb(h, d, 50 + 0.25 * e, out);
  out[0] *= 2;
  out[1] *= 2;
  out[2] *= 2;
  out[3] = 1 + 0.01 * s;
  return out;
}

/** The curves as a shader reads them: the neutral curve, what is added toward the highlights and what is taken toward the shadows. */
export type CurveVectors = { gradeCurveNeutral: V4; gradeCurvePositive: V4; gradeCurveNegative: V4 };

export function emptyCurveVectors(): CurveVectors {
  return { gradeCurveNeutral: [1, 1, 1, 1], gradeCurvePositive: [0, 0, 0, 0], gradeCurveNegative: [0, 0, 0, 0] };
}

const scratch = { global: [0, 0, 0, 0] as V4, band: [0, 0, 0, 0] as V4, highlights: [0, 0, 0, 0] as V4, shadows: [0, 0, 0, 0] as V4 };

/**
 * The three vectors of `settings`, as Babylon.js's `ColorCurves` binds
 * them: each band's curve times the whole frame's; the midtones' is the
 * neutral, the highlights' less it the positive, and it less the shadows'
 * the negative.
 */
export function curveVectors(settings: CurveSettings, out: CurveVectors = emptyCurveVectors()): CurveVectors {
  const global = bandCurve(CURVE_DEFAULT_HUE, 0, settings.globalSaturation, 0, scratch.global);
  const times = (band: CurveBand, into: V4): V4 => {
    const own = bandCurve(band.hue, band.density, band.saturation, 0, scratch.band);
    for (let i = 0; i < 4; i++) into[i] = (own[i] as number) * (global[i] as number);
    return into;
  };
  const highlights = times(settings.highlights, scratch.highlights);
  const midtones = times(settings.midtones, out.gradeCurveNeutral);
  const shadows = times(settings.shadows, scratch.shadows);
  for (let i = 0; i < 4; i++) {
    out.gradeCurvePositive[i] = (highlights[i] as number) - (midtones[i] as number);
    out.gradeCurveNegative[i] = (midtones[i] as number) - (shadows[i] as number);
  }
  return out;
}

/** The field of view Babylon.js's vignette is shaped by where it is given none: its own, not the camera's. */
export const VIGNETTE_CAMERA_FOV = 0.5;
/** The dither's step either way where it is given none, of the display's range: Babylon.js's own default, a step of the 8-bit frame. */
export const DITHER_INTENSITY = 1 / 255;

/**
 * The vignette and the dither as a shader reads them: (the frame's reach
 * across and up from its centre, and the centre's offset), (the vignette's
 * colour and its power), and (one over the frame's width and height, half
 * the dither's step, unused).
 */
export type VignetteVectors = { gradeVignette1: V4; gradeVignette2: V4; gradeScreen: V4 };

export function emptyVignetteVectors(): VignetteVectors {
  return { gradeVignette1: [0, 0, 0, 0], gradeVignette2: [1, 1, 1, 0], gradeScreen: [0, 0, 0, 0] };
}

/**
 * The vignette at `weight` on a frame `width` by `height`, as Babylon.js's
 * image processing binds it: multiplied into the frame, centred, never
 * stretched, in the game's colour.
 */
export function vignetteVectors(weight: number, width: number, height: number, out: VignetteVectors = emptyVignetteVectors()): VignetteVectors {
  const scaleY = Math.tan(VIGNETTE_CAMERA_FOV * 0.5);
  const scaleX = scaleY * (width / height);
  out.gradeVignette1[0] = scaleX;
  out.gradeVignette1[1] = scaleY;
  out.gradeVignette1[2] = 0;
  out.gradeVignette1[3] = 0;
  out.gradeVignette2[0] = VIGNETTE_COLOUR.r;
  out.gradeVignette2[1] = VIGNETTE_COLOUR.g;
  out.gradeVignette2[2] = VIGNETTE_COLOUR.b;
  out.gradeVignette2[3] = -2.0 * weight;
  out.gradeScreen[0] = 1 / width;
  out.gradeScreen[1] = 1 / height;
  out.gradeScreen[2] = 0.5 * DITHER_INTENSITY;
  out.gradeScreen[3] = 0;
  return out;
}

/** The material path's grade, a frame: the curves' three vectors and the vignette's and the dither's three. */
export type MaterialGradeUniforms = CurveVectors & VignetteVectors;

export function emptyMaterialGradeUniforms(): MaterialGradeUniforms {
  return { ...emptyCurveVectors(), ...emptyVignetteVectors() };
}

/**
 * The material path's grade for a frame `width` by `height` under `weather`,
 * from the grade's `record` (its vignette's weight and the chase's cast).
 * Fills and returns `out`.
 */
export function materialGradeUniforms(
  weather: WeatherParams, record: Pick<GradeRecord, "vignetteWeight" | "chase">, width: number, height: number, out: MaterialGradeUniforms = emptyMaterialGradeUniforms(),
): MaterialGradeUniforms {
  curveVectors(curveSettingsUnder(weather, record.chase), out);
  vignetteVectors(record.vignetteWeight, width, height, out);
  return out;
}

// ---- The look's palette on the material path (`GameLook.paletteOnLow`). ----

/**
 * The painted palette as the material path's grade reads it from the frame's block, six vectors: each band's tint and density, the
 * three bands' saturations and the whole frame's, (contrast, pivot, keepWarm, warmSaturation), and (the lift, keepRed). Only a look that asks
 * for its palette on the tier with no post chain has them in its block (`frameBlock.ts`, `frameFields`).
 */
export type MaterialPaletteUniforms = {
  gradePaintShadows: V4; gradePaintMidtones: V4; gradePaintHighlights: V4; gradePaintSaturations: V4; gradePaintCurve: V4; gradePaintLift: V4;
};

export function emptyMaterialPaletteUniforms(): MaterialPaletteUniforms {
  return {
    gradePaintShadows: [0, 0, 0, 0], gradePaintMidtones: [0, 0, 0, 0], gradePaintHighlights: [0, 0, 0, 0],
    gradePaintSaturations: [0, 0, 0, 0], gradePaintCurve: [0, 0, 0, 0], gradePaintLift: [0, 0, 0, 0],
  };
}

function tintVector(t: Tint, out: V4): void {
  out[0] = t.r;
  out[1] = t.g;
  out[2] = t.b;
  out[3] = t.density;
}

/** The palette `p` as the material path's grade reads it. Fills and returns `out`. */
export function materialPaletteUniforms(p: PaintPalette, out: MaterialPaletteUniforms = emptyMaterialPaletteUniforms()): MaterialPaletteUniforms {
  tintVector(p.shadows, out.gradePaintShadows);
  tintVector(p.midtones, out.gradePaintMidtones);
  tintVector(p.highlights, out.gradePaintHighlights);
  out.gradePaintSaturations[0] = p.shadows.saturation;
  out.gradePaintSaturations[1] = p.midtones.saturation;
  out.gradePaintSaturations[2] = p.highlights.saturation;
  out.gradePaintSaturations[3] = p.saturation;
  out.gradePaintCurve[0] = p.contrast;
  out.gradePaintCurve[1] = p.pivot;
  out.gradePaintCurve[2] = p.keepWarm ?? 0;
  out.gradePaintCurve[3] = p.warmSaturation ?? 0;
  out.gradePaintLift[0] = p.lift.r;
  out.gradePaintLift[1] = p.lift.g;
  out.gradePaintLift[2] = p.lift.b;
  out.gradePaintLift[3] = p.keepRed ?? 0;
  return out;
}

/**
 * The TS reference of the material path's `gradePalette` (`shaders/displayCurve/palette.wgsl`): `shown`, a colour as the display curve
 * leaves it (encoded, 0 to 1), taken to linear light, given the chain's paint step (`paintStep`), held to 0 to 1 and encoded again, so
 * the weather's curves after it read a colour of the range they always read. The way to linear light and back is a square and a
 * square root, a gamma of 2 for the display's 2.2: the low tier is the weak machines', and two `pow`s a fragment are twelve
 * transcendentals there. On the same colour it is within a few 8-bit levels of the chain's exact step (`lowPalette.test.ts`).
 */
export function materialPaintStep(shown: Rgb, p: PaintPalette): Rgb {
  const decode = (x: number): number => Math.max(x, 0) * Math.max(x, 0);
  const c = paintStep({ r: decode(shown.r), g: decode(shown.g), b: decode(shown.b) }, p);
  const encode = (x: number): number => Math.sqrt(Math.min(Math.max(x, 0), 1));
  return { r: encode(c.r), g: encode(c.g), b: encode(c.b) };
}

/**
 * The palette a frame of `look` wears at `hour` under `cloud`, as the chain's grade chooses it (`postChain.ts`): the look's grades by the
 * sun's height where it has any, else `faded`, the palette of the moment (`createPaletteFade`, which `setPalette` moves); lifted by a
 * flash of sheet lightning at `lightning` above 0 (`lightningPalette`).
 */
export function lookPaletteNow(look: GameLook, hour: number, cloud: number, faded: PaintPalette, lightning: number): PaintPalette {
  const palette = lookGradeAt(look, hour, cloud)?.palette ?? faded;
  return lightning > 0 ? lightningPalette(palette, lightning) : palette;
}
