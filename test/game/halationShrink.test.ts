import { describe, it, expect } from "vitest";
import { glowParams, glowShrink, halationSizes, halationStep } from "../../src/game/postParams.js";
import { HALATION_KERNEL } from "../../src/game/postFrame.js";
import { blurTaps, gradeWgsl, halationShrinkWgsl } from "../../src/game/lite/postWgsl.js";
import type { LookGlow } from "../../src/game/gameLook.js";

/** The title film's and the cold open's glow, as the game sets it: a step of 3 between the blur's taps on the quarter-size target. */
const WIDE: LookGlow = { threshold: 0.5, strength: 3, radius: 3, mist: 1, warm: 1 };

/** The largest gap, in texels of the blur's target, between the stretches two neighbouring taps read (each a linear read of two texels). */
function largestGap(step: number): number {
  const { offsets } = blurTaps(HALATION_KERNEL);
  const sorted = [...offsets].sort((a, b) => a - b);
  let gap = 0;
  for (let i = 1; i < sorted.length; i++) gap = Math.max(gap, ((sorted[i] as number) - (sorted[i - 1] as number)) * step - 2);
  return gap;
}

describe("the halation's shrink for a wide glow", () => {
  it("is 1, today's quarter-size blur, for the engine's own glow and any reach of 1 or less, and the widest reach in whole texels past it", () => {
    expect(glowShrink(undefined)).toBe(1);
    expect(glowShrink({ ...WIDE, radius: 1, mist: 0 })).toBe(1);
    expect(glowShrink({ ...WIDE, radius: 0.6, mist: 0.5 })).toBe(1);
    expect(glowShrink(WIDE)).toBe(6);
    expect(glowShrink({ ...WIDE, radius: 2.5, mist: 0 })).toBe(3);
  });

  it("leaves no texel between the blur's taps unread, at every reach the glow takes in any mist", () => {
    // Today's step of 3 on the quarter (the cause of the boxes): four texels of every six are never read.
    expect(largestGap(3)).toBeGreaterThan(3.5);
    for (const radius of [0.5, 1, 1.5, 2, 3, 4.5, 8]) {
      for (const glowMist of [0, 0.5, 1, 2]) {
        const glow: LookGlow = { ...WIDE, radius, mist: glowMist };
        for (const mist of [0, 0.25, 0.5, 1]) {
          const reach = glowParams(glow, mist).radius;
          const stepInTexels = reach / glowShrink(glow);
          expect(stepInTexels).toBeLessThanOrEqual(1);
          expect(largestGap(stepInTexels)).toBeLessThanOrEqual(0);
        }
      }
    }
  });

  it("keeps the glow as wide on the screen: the step in UV is the reach in texels of the quarter, whatever the shrink", () => {
    const quarter: [number, number] = [480, 270];
    const narrow = halationSizes(quarter, 1);
    const wide = halationSizes(quarter, 6);
    const reach = glowParams(WIDE, 0).radius;
    // A quarter texel is 1 / 480 of the width; the shrunk target's texel is 6 of them, and the step is the reach over the shrink.
    expect(halationStep(reach, 6, wide.blur)[0]).toBeCloseTo(reach / 480, 9);
    expect(halationStep(reach, 6, wide.blur)[1]).toBeCloseTo(reach / 270, 9);
    // At a shrink of 1 the step is today's: the reach over the quarter's size.
    expect(halationStep(1, 1, narrow.blur)).toEqual([1 / 480, 1 / 270]);
  });

  it("sizes the extract to a whole number of shrinks, so each small texel is exactly a box of it, and both targets are the quarter at a shrink of 1", () => {
    expect(halationSizes([320, 180], 1)).toEqual({ extract: [320, 180], blur: [320, 180] });
    expect(halationSizes([320, 180], 6)).toEqual({ extract: [318, 180], blur: [53, 30] });
    expect(halationSizes([5, 3], 6)).toEqual({ extract: [6, 6], blur: [1, 1] });
  });
});

describe("the shrink's box", () => {
  /** The shader's own two functions (`halationShrink.fragment.wgsl`), as the test below finds them in its text: a pair's place and its weight. */
  const offset = (i: number, n: number): number => i - 0.5 * (n - 1) + (i + 1 < n ? 0.5 : 0);
  const weight = (i: number, n: number): number => (i + 1 < n ? 2 : 1) / n;

  it("is the shader's own loop, with only the shrink written in", () => {
    const text = halationShrinkWgsl(6);
    expect(text).toContain("const SHRINK:i32=6;");
    expect(text).not.toContain("${");
    expect(text).toContain("return f32(i)-0.5*f32(SHRINK-1)+select(0.0,0.5,i+1<SHRINK);");
    expect(text).toContain("return select(1.0,2.0,i+1<SHRINK)/f32(SHRINK);");
    expect(text).toContain("for(var y:i32=0;y<SHRINK;y+=2){");
    expect(text).toContain("for(var x:i32=0;x<SHRINK;x+=2){");
  });

  it("reads every texel of a box `shrink` wide once, in linear pairs, the weights summing to one", () => {
    for (const n of [2, 3, 4, 5, 6, 7]) {
      const covered: number[] = [];
      let sum = 0;
      for (let i = 0; i < n; i += 2) {
        sum += weight(i, n);
        // A read of two (a weight of 2 / n) is halfway between two texel centres; the odd one out is on its texel.
        if (i + 1 < n) covered.push(offset(i, n) - 0.5, offset(i, n) + 0.5);
        else covered.push(offset(i, n));
      }
      expect(sum).toBeCloseTo(1, 12);
      expect(covered.sort((p, q) => p - q)).toEqual(Array.from({ length: n }, (_, k) => k - (n - 1) / 2));
    }
  });
});

describe("the grade's halo for a wide glow", () => {
  it("is read through a cubic B-spline from the small target, and today's single read otherwise", () => {
    const smooth = gradeWgsl(true, false, true);
    expect(smooth).toContain("textureDimensions(halationSampler)");
    expect(smooth.match(/textureSampleLevel\(halationSampler/g)?.length).toBe(4);
    expect(gradeWgsl(true, false, false)).toBe(gradeWgsl(true));
    expect(gradeWgsl(true).match(/textureSampleLevel\(halationSampler/g)?.length).toBe(1);
  });

  it("weighs the four reads as the cubic B-spline does: the weights of the four texels sum to one at every place", () => {
    for (const f of [0, 0.1, 0.25, 0.5, 0.75, 0.99]) {
      const w0 = (-(f ** 3) + 3 * f ** 2 - 3 * f + 1) / 6;
      const w1 = (3 * f ** 3 - 6 * f ** 2 + 4) / 6;
      const w2 = (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) / 6;
      const w3 = f ** 3 / 6;
      expect(w0 + w1 + w2 + w3).toBeCloseTo(1, 12);
      // Each pair's linear read lands between its two texels.
      expect(w1 / (w0 + w1)).toBeGreaterThanOrEqual(0);
      expect(w1 / (w0 + w1)).toBeLessThanOrEqual(1);
      expect(w3 / (w2 + w3)).toBeGreaterThanOrEqual(0);
      expect(w3 / (w2 + w3)).toBeLessThanOrEqual(1);
    }
  });
});
