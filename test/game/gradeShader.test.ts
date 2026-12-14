import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AGX_INSET, AGX_OUTSET, SRGB_TO_REC2020, REC2020_TO_SRGB, AGX_MIN_EV, AGX_MAX_EV,
  SPLIT_TONE_DENSITY_SCALE, SPLIT_TONE_SATURATION_SCALE, AGX_CONTRAST, RED_HUE_FROM, RED_HUE_TO, type Mat3,
} from "../../src/game/gradeParams.js";
import { DITHER_LSB, HALATION_THRESHOLD, HALATION_CAP } from "../../src/game/postParams.js";
import { HALATION_EXTRACT_WGSL, gradeWgsl, halationExtractWgsl } from "../../src/game/lite/postWgsl.js";

function wgslFloat(n: number): string {
  return Number.isInteger(n) ? `${n}.0` : `${n}`;
}
function wgslMat3(m: Mat3): string {
  return `mat3x3<f32>(${m.map(wgslFloat).join(",")})`;
}

/** The grade's stage as the chain compiles it, with the halation's glow and without. */
const STAGES = [gradeWgsl(true), gradeWgsl(false)];

describe("the grade's stage stays in lockstep with gradeParams.ts", () => {
  it("carries the AgX matrices and range verbatim", () => {
    for (const grade of STAGES) {
      expect(grade).toContain(`const AGX_INSET:mat3x3<f32>=${wgslMat3(AGX_INSET)};`);
      expect(grade).toContain(`const AGX_OUTSET:mat3x3<f32>=${wgslMat3(AGX_OUTSET)};`);
      expect(grade).toContain(`const SRGB_TO_REC2020:mat3x3<f32>=${wgslMat3(SRGB_TO_REC2020)};`);
      expect(grade).toContain(`const REC2020_TO_SRGB:mat3x3<f32>=${wgslMat3(REC2020_TO_SRGB)};`);
      expect(grade).toContain(`const AGX_MIN_EV:f32=${wgslFloat(AGX_MIN_EV)};`);
      expect(grade).toContain(`const AGX_MAX_EV:f32=${wgslFloat(AGX_MAX_EV)};`);
    }
  });
  it("carries the split-tone response scales verbatim", () => {
    for (const grade of STAGES) {
      expect(grade).toContain(`const SPLIT_TONE_DENSITY_SCALE:f32=${wgslFloat(SPLIT_TONE_DENSITY_SCALE)};`);
      expect(grade).toContain(`const SPLIT_TONE_SATURATION_SCALE:f32=${wgslFloat(SPLIT_TONE_SATURATION_SCALE)};`);
    }
  });
  it("keeps the MIT notice for the borrowed tone map, beside the constants copied from it", () => {
    const params = readFileSync(fileURLToPath(new URL("../../src/game/gradeParams.ts", import.meta.url)), "utf8");
    expect(params).toContain("three.js, MIT License, Copyright 2010-2024 three.js authors");
  });
  it("carries the AgX contrast polynomial's coefficients from AGX_CONTRAST, not a second copy", () => {
    const [c6, c5, c4, c3, c2, c1, c0] = AGX_CONTRAST;
    for (const grade of STAGES) {
      expect(grade).toContain(
        `return ${wgslFloat(c6)}*x4*x2-${wgslFloat(Math.abs(c5))}*x4*x+${wgslFloat(c4)}*x4-` +
        `${wgslFloat(Math.abs(c3))}*x2*x+${wgslFloat(c2)}*x2+${wgslFloat(c1)}*x-${wgslFloat(Math.abs(c0))};`,
      );
    }
  });
});

describe("the grade's stage and the halation's extract stay in lockstep with postParams.ts", () => {
  it("carries the dither amplitude and the halation threshold", () => {
    for (const grade of STAGES) expect(grade).toContain(`const DITHER_LSB:f32=${wgslFloat(DITHER_LSB)};`);
    expect(HALATION_EXTRACT_WGSL).toContain(`const HALATION_THRESHOLD:f32=${wgslFloat(HALATION_THRESHOLD)};`);
    expect(HALATION_EXTRACT_WGSL).toContain(`const HALATION_CAP:f32=${wgslFloat(HALATION_CAP)};`);
  });
});

describe("the halation's extract for a glow", () => {
  it("is the engine's own text with the engine's constants, and the look's threshold with a glow", () => {
    expect(halationExtractWgsl(HALATION_THRESHOLD, HALATION_CAP)).toBe(HALATION_EXTRACT_WGSL);
    const glow = halationExtractWgsl(0.8, HALATION_CAP);
    expect(glow).toContain("const HALATION_THRESHOLD:f32=0.8;");
    expect(glow).toContain(`const HALATION_CAP:f32=${wgslFloat(HALATION_CAP)};`);
    // A glow with no warmth measures by luminance alone, as the engine's own; with warmth a saturated red counts as bright.
    expect(HALATION_EXTRACT_WGSL).toContain("const HALATION_WARM:f32=0.0;");
    expect(halationExtractWgsl(0.8, HALATION_CAP, 0.9)).toContain("const HALATION_WARM:f32=0.9;");
    expect(HALATION_EXTRACT_WGSL).toContain("let l=max(halationLuma(exposed),HALATION_WARM*max(exposed.r-max(exposed.g,exposed.b),0.0));");
  });
});

describe("the grade's paint step keeps a warm colour out of the palette's pull", () => {
  it("gates every paint band, the saturation drain and the contrast curve on paintKeepWarm by the colour's warmth", () => {
    for (const grade of STAGES) {
      expect(grade).toContain("let warm=smoothstep(0.08,0.45,c.r-max(c.g,c.b));");
      // A red's lead over green and blue is taken out first by keepRed (none at 0: c minus 0 is c), and the warmth that keeps a colour
      // out of the pull is the rest's; the lead is laid back on with the lift, before the warm colour's saturation.
      expect(grade).toContain("let paintRed=u.paintKeepRed*smoothstep(RED_HUE_FROM,RED_HUE_TO,(c.b-c.g)/max(c.r-min(c.g,c.b),1.0e-5))*max(c.r-max(c.g,c.b),0.0);\n  c=c-vec3<f32>(paintRed,0.0,0.0);\n  let paintKept=1.0-u.paintKeepWarm*smoothstep(0.08,0.45,c.r-max(c.g,c.b));");
      expect(grade).toContain("c=u.paintLift+c*(1.0-u.paintLift)+vec3<f32>(paintRed,0.0,0.0);\n  c=max(c+(c-vec3<f32>(gradeLuma(c)))*(u.paintWarmSaturation*warm)");
      expect(grade).toContain(`const RED_HUE_FROM:f32=${RED_HUE_FROM};`);
      expect(grade).toContain(`const RED_HUE_TO:f32=${RED_HUE_TO};`);
      for (const band of ["Shadow", "Midtone", "Highlight"]) expect(grade).toMatch(new RegExp(`Mask\\*paintKept,u\\.paint${band}Tint`));
      expect(grade).toContain("u.paintSaturation*paintKept");
      expect(grade).toContain("*paintLit*paintKept");
      // A warm colour is made more saturated after the paint step by the same warmth; at 0 the frame is as it was.
      // Written as an addition so that at 0 the colour is exactly what it was (c + x*0 is c on every GPU; a mix at 1 is not always).
      expect(grade).toContain("c=max(c+(c-vec3<f32>(gradeLuma(c)))*(u.paintWarmSaturation*warm),vec3<f32>(0.0));");
    }
  });
});
