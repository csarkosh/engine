import { clamp01, type Rgb } from "./colour.js";
import { sunPositionAt } from "./sky.js";
import { STARE_LENS_REST, stareShadeUnder, type StareLens, type StareShade } from "./stareLens.js";
import {
  dreadLensUnder, dreadWorldUnder, exposureUnder, moodUnder, saturationUnder, vignetteWeightUnder,
  GRADE_SHADOW_HUE, GRADE_SHADOW_DENSITY, GRADE_SHADOW_SATURATION,
  GRADE_MIDTONE_HUE, GRADE_MIDTONE_DENSITY, GRADE_MIDTONE_SATURATION,
  GRADE_HIGHLIGHT_HUE, GRADE_HIGHLIGHT_DENSITY, GRADE_HIGHLIGHT_SATURATION,
  type WeatherParams,
} from "./weather.js";

/**
 * The pure arithmetic of the grade pass. Babylon-free and on the architecture
 * test's BABYLON_FREE_FILES list; `lite/postChain.ts` binds it. Matrices are
 * column-major in GLSL order, so a `Mat3` uploads with setMatrix3x3 unchanged.
 */

export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];
export type Tint = { r: number; g: number; b: number; density: number; saturation: number };

export type GradeRecord = {
  exposure: number;
  whitePoint: Mat3;
  purkinje: Mat3;
  purkinjeThreshold: number;
  purkinjeStrength: number;
  shadows: Tint;
  midtones: Tint;
  highlights: Tint;
  /** The colour the shadows lift toward: `c = lift + c·(1 − lift)`. Black at clear. */
  lift: Rgb;
  /** Global saturation as the pass's −1..0 uniform (Babylon's −100..0 over 100). 0 at clear. */
  saturation: number;
  vignetteWeight: number;
  vignetteColour: Rgb;
  /** The stare's darkness (stareLens.ts): at reach 0 the pass draws none. */
  stare: StareShade;
  /** The chase's cast, 0 to 1: the frame pulled toward burgundy, sky, rain and ground alike. */
  chase: number;
  halationStrength: number;
  /** The painted base this frame (`PaintPalette`), under the weather's bands. */
  paint: PaintPalette;
};

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// ---- The painted palette (2026-10-17). ----

/**
 * The painted base: the tonal identity every frame wears under the
 * weather's own split-tone, after the manner of a landscape in oils. A
 * record the game drives, not a constant of the shader, so a scene, a
 * weather, a place or an event can set the atmosphere and fade between
 * palettes (`Post.setPalette`, `/palette`). The three bands' tints are the
 * colours the shadows, the midtones and the highlights are pulled toward,
 * each by its density (in the grade's band units, `SPLIT_TONE_DENSITY_SCALE`
 * of it the mix) with its saturation eased; then the whole drained by
 * `saturation` (−1..0), its lit values widened by `contrast` round `pivot`
 * (the deep shadow left as rendered), and its blacks lifted toward `lift`.
 * `keepWarm` (0..1, absent 0) is how far a saturated warm colour (red over
 * green and blue) is kept out of all of that: at 1 a pure red passes the
 * paint step as it entered it, at 0 it is pulled like any other colour.
 * `warmSaturation` (0 and up, absent 0) is how much more saturated a warm
 * colour is made after the paint step, by the same warmth: a red that the
 * frame has paled toward pink (a lit window behind glass that reflects a
 * cool sky) is taken back toward red, and a colour with no warmth is left.
 * `keepRed` (0..1, absent 0) is how far a red the air has mixed with the
 * palette's blue (red the largest channel, blue at or above green) is graded
 * as red over that blue: its red over the larger of green and blue is taken
 * out before the pull, the rest pulled as any colour, and the red laid back
 * on after the lift, before `warmSaturation`. So a red glow fading into a
 * blue fog dims to the fog through a darker red, not through magenta. A
 * colour whose green is well over its blue (orange, amber, a warm white)
 * is left as it was (`RED_HUE_FROM`, `RED_HUE_TO`); at 0 every colour is.
 */
export type PaintPalette = {
  shadows: Tint;
  midtones: Tint;
  highlights: Tint;
  saturation: number;
  contrast: number;
  pivot: number;
  lift: Rgb;
  keepWarm?: number;
  warmSaturation?: number;
  keepRed?: number;
};

/**
 * The hue `keepRed` takes, by a red's blue over its green as a share of its chroma ((b − g) / (r − min(g, b))): none at
 * `RED_HUE_FROM` and under (green over blue by a tenth of the chroma and more: toward orange), all of it at `RED_HUE_TO` and over (a red
 * with blue at or over its green: a pure red, or one the blue air has turned toward magenta).
 */
export const RED_HUE_FROM = -0.1;
export const RED_HUE_TO = 0.02;

/** A landscape in oils: umber shadows, olive-sage midtones, cream lights. The default. */
export const PAINT_OILS: PaintPalette = {
  shadows: { r: 0.30, g: 0.25, b: 0.19, density: 1.0, saturation: -0.2 },
  midtones: { r: 0.60, g: 0.58, b: 0.44, density: 0.7, saturation: -0.15 },
  highlights: { r: 0.98, g: 0.94, b: 0.84, density: 0.7, saturation: -0.3 },
  saturation: -0.12,
  contrast: 1.22,
  pivot: 0.18,
  lift: { r: 0.006, g: 0.0055, b: 0.005 },
};
/** Ash: a cold, drained palette for a dead place, blue-grey shadows and chalk lights. */
export const PAINT_ASH: PaintPalette = {
  shadows: { r: 0.22, g: 0.23, b: 0.27, density: 1.0, saturation: -0.4 },
  midtones: { r: 0.52, g: 0.54, b: 0.53, density: 0.8, saturation: -0.4 },
  highlights: { r: 0.90, g: 0.92, b: 0.95, density: 0.7, saturation: -0.5 },
  saturation: -0.32,
  contrast: 1.15,
  pivot: 0.18,
  lift: { r: 0.010, g: 0.011, b: 0.013 },
};
/** Amber: an evening in oils, the light gone to gold and the shadows to a warm brown. */
export const PAINT_AMBER: PaintPalette = {
  shadows: { r: 0.32, g: 0.24, b: 0.16, density: 0.7, saturation: -0.15 },
  midtones: { r: 0.66, g: 0.57, b: 0.40, density: 0.5, saturation: -0.1 },
  highlights: { r: 1.0, g: 0.93, b: 0.76, density: 0.5, saturation: -0.25 },
  saturation: -0.1,
  contrast: 1.12,
  pivot: 0.18,
  lift: { r: 0.008, g: 0.006, b: 0.004 },
};
/** None: the render as the tone map leaves it, for comparison. */
export const PAINT_NONE: PaintPalette = {
  shadows: { r: 1, g: 1, b: 1, density: 0, saturation: 0 },
  midtones: { r: 1, g: 1, b: 1, density: 0, saturation: 0 },
  highlights: { r: 1, g: 1, b: 1, density: 0, saturation: 0 },
  saturation: 0,
  contrast: 1,
  pivot: 0.18,
  lift: { r: 0, g: 0, b: 0 },
};
export const PAINT_PALETTES = Object.freeze({ oils: PAINT_OILS, ash: PAINT_ASH, amber: PAINT_AMBER, none: PAINT_NONE });
export type PaintPaletteName = keyof typeof PAINT_PALETTES;
export const PAINT_PALETTE_NAMES = Object.freeze(Object.keys(PAINT_PALETTES)) as readonly PaintPaletteName[];
export const DEFAULT_PAINT_PALETTE: PaintPaletteName = "oils";
/** Seconds a palette fades over when none is given. */
export const PAINT_FADE_SECONDS = 3;

function mixTint(a: Tint, b: Tint, t: number): Tint {
  return {
    r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t,
    density: a.density + (b.density - a.density) * t, saturation: a.saturation + (b.saturation - a.saturation) * t,
  };
}

/** The palette `t` of the way from `a` to `b`, every value linearly: at 0 `a` itself, at 1 `b` itself. */
export function mixPalette(a: PaintPalette, b: PaintPalette, t: number): PaintPalette {
  const k = clamp01(t);
  if (k === 0) return a;
  if (k === 1) return b;
  return {
    shadows: mixTint(a.shadows, b.shadows, k),
    midtones: mixTint(a.midtones, b.midtones, k),
    highlights: mixTint(a.highlights, b.highlights, k),
    saturation: a.saturation + (b.saturation - a.saturation) * k,
    contrast: a.contrast + (b.contrast - a.contrast) * k,
    pivot: a.pivot + (b.pivot - a.pivot) * k,
    keepWarm: (a.keepWarm ?? 0) + ((b.keepWarm ?? 0) - (a.keepWarm ?? 0)) * k,
    warmSaturation: (a.warmSaturation ?? 0) + ((b.warmSaturation ?? 0) - (a.warmSaturation ?? 0)) * k,
    keepRed: (a.keepRed ?? 0) + ((b.keepRed ?? 0) - (a.keepRed ?? 0)) * k,
    lift: { r: a.lift.r + (b.lift.r - a.lift.r) * k, g: a.lift.g + (b.lift.g - a.lift.g) * k, b: a.lift.b + (b.lift.b - a.lift.b) * k },
  };
}

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const luma = (c: Rgb): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });

/** The grade's `gradeBand`: `c` pulled toward the band's tint times its own luminance, its saturation eased, by `mask`. */
function paintBand(c: Rgb, mask: number, t: Tint): Rgb {
  const l = luma(c);
  const tinted = mixRgb(c, { r: t.r * l, g: t.g * l, b: t.b * l }, t.density * SPLIT_TONE_DENSITY_SCALE);
  const g = luma(tinted);
  const sat = mixRgb({ r: g, g, b: g }, tinted, 1 + t.saturation * SPLIT_TONE_SATURATION_SCALE);
  return mixRgb(c, sat, mask);
}

/**
 * The TS reference of the chain's paint step (`grade.fragment.wgsl`, from the luminance after the rods' blend to the warm colour's
 * saturation): `c`, a tone-mapped colour in linear light, 0 to 1, under the palette `p`. The bands by the colour's luminance, each kept
 * off a warm colour by `keepWarm`; the whole frame's saturation; the contrast round the pivot on the lit values; the lift; and the warm
 * colour's saturation. A red's lead taken out first by `keepRed` is laid back on with the lift. The material path's grade lays the same on (`materialGrade.ts`, `materialPaintStep`).
 */
export function paintStep(input: Rgb, p: PaintPalette): Rgb {
  const l = luma(input);
  const shadowMask = 1 - smoothstep(0, 0.35, l);
  const highlightMask = smoothstep(0.55, 1, l);
  const midMask = 1 - shadowMask - highlightMask;
  const warm = smoothstep(0.08, 0.45, input.r - Math.max(input.g, input.b));
  const red = (p.keepRed ?? 0) * smoothstep(RED_HUE_FROM, RED_HUE_TO, (input.b - input.g) / Math.max(input.r - Math.min(input.g, input.b), 1e-5))
    * Math.max(input.r - Math.max(input.g, input.b), 0);
  const c = { r: input.r - red, g: input.g, b: input.b };
  const kept = 1 - (p.keepWarm ?? 0) * smoothstep(0.08, 0.45, c.r - Math.max(c.g, c.b));
  let v = paintBand(c, shadowMask * kept, p.shadows);
  v = paintBand(v, midMask * kept, p.midtones);
  v = paintBand(v, highlightMask * kept, p.highlights);
  const grey = luma(v);
  v = mixRgb({ r: grey, g: grey, b: grey }, v, 1 + p.saturation * kept);
  const pl = luma(v);
  const lit = smoothstep(0.02, 0.25, pl) * (1 - smoothstep(0.55, 0.9, pl));
  const curve = (x: number): number => clamp01(x + (x - p.pivot) * (p.contrast - 1) * lit * kept);
  v = { r: curve(v.r), g: curve(v.g), b: curve(v.b) };
  v = { r: p.lift.r + v.r * (1 - p.lift.r) + red, g: p.lift.g + v.g * (1 - p.lift.g), b: p.lift.b + v.b * (1 - p.lift.b) };
  const wl = luma(v);
  const ws = (p.warmSaturation ?? 0) * warm;
  return { r: Math.max(v.r + (v.r - wl) * ws, 0), g: Math.max(v.g + (v.g - wl) * ws, 0), b: Math.max(v.b + (v.b - wl) * ws, 0) };
}

// ---- AgX. Column-major, mirrored in the grade's stage (`lite/postWgsl.ts`). ----
// The AgX tone map is ported from three.js, MIT License, Copyright 2010-2024 three.js authors
// (src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js): its
// constants are copied verbatim, and the lockstep test pins the stage to these.
export const SRGB_TO_REC2020: Mat3 = [0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956];
export const REC2020_TO_SRGB: Mat3 = [1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187];
export const AGX_INSET: Mat3 = [
  0.856627153315983, 0.137318972929847, 0.11189821299995,
  0.0951212405381588, 0.761241990602591, 0.0767994186031903,
  0.0482516061458583, 0.101439036467562, 0.811302368396859,
];
export const AGX_OUTSET: Mat3 = [
  1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
  -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
  -0.016493938717834573, -0.016493938717834257, 1.2519364065950405,
];
export const AGX_MIN_EV = -12.47393;
export const AGX_MAX_EV = 4.026069;

/** GLSL `mat3 * vec3` with a column-major matrix. */
export function mulMat3(m: Mat3, v: Rgb): Rgb {
  return {
    r: m[0] * v.r + m[3] * v.g + m[6] * v.b,
    g: m[1] * v.r + m[4] * v.g + m[7] * v.b,
    b: m[2] * v.r + m[5] * v.g + m[8] * v.b,
  };
}

/**
 * The AgX contrast sigmoid's seven coefficients, x^6 down to x^0, mirrored
 * verbatim in the WGSL `agxContrast` (`lite/postWgsl.ts`) and pinned there by a
 * lockstep test (`gradeShader.test.ts`).
 */
export const AGX_CONTRAST: readonly [number, number, number, number, number, number, number] =
  [15.5, -40.14, 31.96, -6.868, 0.4298, 0.1191, -0.00232];

function agxContrast(x: number): number {
  const x2 = x * x;
  const x4 = x2 * x2;
  const [c6, c5, c4, c3, c2, c1, c0] = AGX_CONTRAST;
  return c6 * x4 * x2 + c5 * x4 * x + c4 * x4 + c3 * x2 * x + c2 * x2 + c1 * x + c0;
}

/** The TS reference of `agxToneMap` in grade.fragment.glsl. Input linear sRGB with exposure already applied; output linear sRGB in [0, 1]. */
export function agx(c: Rgb): Rgb {
  let v = mulMat3(AGX_INSET, mulMat3(SRGB_TO_REC2020, c));
  const enc = (x: number) => clamp01((Math.log2(Math.max(x, 1e-10)) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV));
  v = { r: agxContrast(enc(v.r)), g: agxContrast(enc(v.g)), b: agxContrast(enc(v.b)) };
  v = mulMat3(AGX_OUTSET, v);
  const lin = (x: number) => Math.pow(Math.max(0, x), 2.2);
  v = mulMat3(REC2020_TO_SRGB, { r: lin(v.r), g: lin(v.g), b: lin(v.b) });
  return { r: clamp01(v.r), g: clamp01(v.g), b: clamp01(v.b) };
}

// ---- White point: Bradford chromatic adaptation between keyed illuminants. ----

const BRADFORD: Mat3 = [0.8951, -0.7502, 0.0389, 0.2664, 1.7135, -0.0685, -0.1614, 0.0367, 1.0296];
const BRADFORD_INV: Mat3 = [0.9869929, 0.4323053, -0.0085287, -0.1470543, 0.5183603, 0.0400428, 0.1599627, 0.0492912, 0.9684867];
const SRGB_TO_XYZ: Mat3 = [0.4124564, 0.2126729, 0.0193339, 0.3575761, 0.7151522, 0.1191920, 0.1804375, 0.0721750, 0.9503041];
const XYZ_TO_SRGB: Mat3 = [3.2404542, -0.9692660, 0.0556434, -1.5371385, 1.8760108, -0.2040259, -0.4985314, 0.0415560, 1.0572252];
/** D65, the sRGB white: the adaptation SOURCE, so the day is the identity. */
const WHITE_NOON = { x: 0.3127, y: 0.329 };
/** A cool night white (~8500 K): the image's adaptation in full night. */
export const WHITE_NIGHT = { x: 0.2920, y: 0.3020 };

function mulMat3Mat3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0);
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      out[col * 3 + row] = a[row]! * b[col * 3]! + a[3 + row]! * b[col * 3 + 1]! + a[6 + row]! * b[col * 3 + 2]!;
    }
  }
  return out as unknown as Mat3;
}

function xyToXyz(w: { x: number; y: number }): Rgb {
  return { r: w.x / w.y, g: 1, b: (1 - w.x - w.y) / w.y };
}

/** The 3x3 that adapts linear sRGB from D65 to `target`, in linear sRGB. */
export function bradfordMatrix(target: { x: number; y: number }): Mat3 {
  const src = mulMat3(BRADFORD, xyToXyz(WHITE_NOON));
  const dst = mulMat3(BRADFORD, xyToXyz(target));
  const scale: Mat3 = [dst.r / src.r, 0, 0, 0, dst.g / src.g, 0, 0, 0, dst.b / src.b];
  const cat = mulMat3Mat3(BRADFORD_INV, mulMat3Mat3(scale, BRADFORD));
  return mulMat3Mat3(XYZ_TO_SRGB, mulMat3Mat3(cat, SRGB_TO_XYZ));
}

/**
 * The identity while the sky's night factor (`SkyState.night`) is 0, as it is
 * by day: the sky itself carries the dusk's colour now, so a warm white point
 * on top would warm it twice. Cooler toward the night white as the factor
 * rises from sunset, and the night white itself at 1.
 */
export function whitePointMatrix(night: number): Mat3 {
  if (night === 0) return IDENTITY;
  return bradfordMatrix(lerpXy(WHITE_NOON, WHITE_NIGHT, night));
}

function lerpXy(a: { x: number; y: number }, b: { x: number; y: number }, t: number): { x: number; y: number } {
  const k = clamp01(t);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

// ---- Purkinje: an approximation, not Patry's opponent-space model. ----
// Below PURKINJE_THRESHOLD of pixel luma the colour blends toward a
// rod-weighted grey tinted blue: rods peak in the blue-green and see no red.
export const PURKINJE_THRESHOLD = 0.08;
export const PURKINJE_MAX = 0.8;
/** Column-major: each column is what one input channel contributes to (r, g, b). */
export const PURKINJE_MATRIX: Mat3 = [0.02, 0.03, 0.05, 0.35, 0.45, 0.60, 0.20, 0.25, 0.40];

// ---- Lens-side gains. Browser-tunable; `clear` identity is not. ----
export const HALATION_BASE = 0.04;
export const HALATION_DREAD_GAIN = 4;
export const VIGNETTE_COLOUR: Rgb = { r: 0.01, g: 0.02, b: 0.03 };
/** The vignette's breathing under dread: ±VIGNETTE_PULSE of its weight on a
 * VIGNETTE_PULSE_PERIOD-second cycle, scaled by the lens dread (Amnesia's
 * screen pulse). Zero amplitude at clear, so the vignette holds still there. */
export const VIGNETTE_PULSE = 0.12;
export const VIGNETTE_PULSE_PERIOD = 7;
/** Vignette weight the material path adds where the stare's darkness has
 * closed all the way, on top of the weather's: that path has Babylon's own
 * vignette to draw it with, moved off the Hollow, and no crawling edge. */
export const STARE_VIGNETTE = 3;
/** The share of the frame's exposure a full stare takes, everywhere. */
export const STARE_DIM = 0.3;
/**
 * The chase's cast at 1: what each channel is multiplied by, and what is
 * added, so the night turns toward red and stays dark. Two fifths of the
 * burgundy it was until 2026-11-14 ((1.2, 0.55, 0.7) and (0.02, 0, 0.006)),
 * each channel brought that far toward the cast's own weight on a grey, so
 * the frame is as dark as it was and less red.
 */
export const CHASE_TINT: Rgb = { r: 0.9, g: 0.64, b: 0.7 };
export const CHASE_LIFT: Rgb = { r: 0.0108, g: 0.0028, b: 0.0052 };
/** The material path's shadows under the chase: the hue the grade's shadow hue turns toward, and the density added. */
export const CHASE_SHADOW_HUE = 345;
export const CHASE_SHADOW_DENSITY = 50;

// ---- World-side sickness. Browser-tunable; `clear` identity is not. ----
/** The green-grey the shadows lift toward on the top dread plateau (the Alan
 * Wake 2 knob): blacks go faintly milky and wrong rather than black. These
 * are LINEAR values applied before the sRGB encode, so they are tiny: 0.011
 * linear is ~0.11 in display terms. A first pass at 0.04–0.07 turned the
 * whole night frame into a grey-green wash and erased the sky. */
export const LIFT_DREAD: Rgb = { r: 0.005, g: 0.011, b: 0.008 };

// ---- Split-tone response. Scales the ColorCurves-era densities/saturations
// onto the analytic bands; browser-tuned. ----
export const SPLIT_TONE_DENSITY_SCALE = 0.35;
export const SPLIT_TONE_SATURATION_SCALE = 0.5;

/** Pure hue to a unit-saturation RGB, HSB with S = B = 1. */
export function hueToRgb(hueDeg: number): Rgb {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const i = Math.floor(h);
  const f = h - i;
  const q = 1 - f;
  switch (i) {
    case 0: return { r: 1, g: f, b: 0 };
    case 1: return { r: q, g: 1, b: 0 };
    case 2: return { r: 0, g: 1, b: f };
    case 3: return { r: 0, g: q, b: 1 };
    case 4: return { r: f, g: 0, b: 1 };
    default: return { r: 1, g: 0, b: q };
  }
}

function tint(hue: number, density: number, saturation: number, mood: number): Tint {
  const c = hueToRgb(hue);
  // Babylon's curves take density 0..100 and saturation -100..100; the pass
  // takes 0..1 and -1..1 so the same constants keep their tuning.
  return { r: c.r, g: c.g, b: c.b, density: mood === 0 ? 0 : (density / 100) * mood, saturation: mood === 0 ? 0 : (saturation / 100) * mood };
}

/**
 * What a stare of 0 to 1 (the lens's level, stareLens.ts) leaves of the
 * frame's exposure: all of it at 0, all but STARE_DIM at 1. It never takes
 * the frame: the darkness that closes is the lens's shade, drawn over this.
 * The grade's record carries it on the post path, the lighting's exposure on
 * the material path (`Lighting.setStare`).
 */
export function sightUnder(stare: number): number {
  return 1 - STARE_DIM * clamp01(stare);
}

/**
 * The grade pass's record. `night` is the sky's night factor
 * (`SkyState.night`): the white point cools and the rods take over by it.
 * `timeSeconds` only drives the vignette's breath; it defaults to 0 so
 * callers that do not animate (and every identity test) see the resting
 * weight. `stare` is the local player's lens (stareLens.ts): it dims the
 * frame a little and carries the darkness the pass closes over it. `chase`
 * is the chase's cast (escalation.ts), 0 before the body is found. `gain` is
 * what the game's look multiplies the weather's exposure by.
 */
export function gradeRecordUnder(
  w: WeatherParams, hour: number, night: number, unsettle: number, timeSeconds = 0, stare: StareLens = STARE_LENS_REST, chase = 0,
  paint: PaintPalette = PAINT_OILS, gain = 1,
): GradeRecord {
  const altitude = sunPositionAt(hour).y;
  const lens = dreadLensUnder(w) * clamp01(unsettle);
  const world = dreadWorldUnder(w);
  const mood = moodUnder(w);
  // The resting weight, then the breath: at lens 0 the multiplier is exactly 1.
  const restingVignette = lens === 0 ? vignetteWeightUnder({ ...w, dread: 0 }) : vignetteWeightUnder({ ...w, dread: lens });
  const breath = lens === 0 ? 1 : 1 + VIGNETTE_PULSE * lens * Math.sin((2 * Math.PI * timeSeconds) / VIGNETTE_PULSE_PERIOD);
  return {
    exposure: exposureUnder(w, altitude) * gain * sightUnder(stare.level),
    whitePoint: whitePointMatrix(night),
    purkinje: PURKINJE_MATRIX,
    purkinjeThreshold: PURKINJE_THRESHOLD,
    purkinjeStrength: night === 0 ? 0 : PURKINJE_MAX * clamp01(night),
    shadows: tint(GRADE_SHADOW_HUE, GRADE_SHADOW_DENSITY, GRADE_SHADOW_SATURATION, mood),
    midtones: tint(GRADE_MIDTONE_HUE, GRADE_MIDTONE_DENSITY, GRADE_MIDTONE_SATURATION, mood),
    highlights: tint(GRADE_HIGHLIGHT_HUE, GRADE_HIGHLIGHT_DENSITY, GRADE_HIGHLIGHT_SATURATION, mood),
    lift: world === 0 ? { r: 0, g: 0, b: 0 } : { r: LIFT_DREAD.r * world, g: LIFT_DREAD.g * world, b: LIFT_DREAD.b * world },
    saturation: saturationUnder(w) / 100,
    // The dread share of the vignette is lens-side: at unsettle 0 the base weight stands.
    vignetteWeight: restingVignette * breath,
    vignetteColour: VIGNETTE_COLOUR,
    stare: stareShadeUnder(stare, timeSeconds),
    chase: clamp01(chase),
    halationStrength: lens === 0 ? HALATION_BASE : HALATION_BASE * (1 + HALATION_DREAD_GAIN * lens),
    paint,
  };
}
