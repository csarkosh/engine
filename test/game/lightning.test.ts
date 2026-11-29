import { describe, expect, it } from "vitest";
import { FLASH_SECONDS, lightningLevelAt } from "../../src/game/lightning.js";

/** The level every 5 ms across the first flash of a film at 14 s. */
function sample(strength: number, at: readonly number[] = [14]): number[] {
  const out: number[] = [];
  for (let i = 0; i <= 70; i++) out.push(lightningLevelAt({ at, strength }, 14 + i * 0.005));
  return out;
}

describe("lightningLevelAt", () => {
  it("is 0 with no flashes, and between them", () => {
    expect(lightningLevelAt(undefined, 14)).toBe(0);
    const f = { at: [14], strength: 1 };
    expect(lightningLevelAt(f, 13.99)).toBe(0);
    expect(lightningLevelAt(f, 14 + FLASH_SECONDS + 0.01)).toBe(0);
  });

  it("flickers twice, the second brighter", () => {
    const s = sample(1);
    const peaks: number[] = [];
    const dips: number[] = [];
    for (let i = 1; i < s.length - 1; i++) {
      if (s[i]! > s[i - 1]! && s[i]! >= s[i + 1]!) peaks.push(i);
      if (s[i]! < s[i - 1]! && s[i]! <= s[i + 1]!) dips.push(i);
    }
    expect(peaks).toHaveLength(2);
    const [a, b] = peaks as [number, number];
    expect(s[b]!).toBeGreaterThan(s[a]!);
    expect(Math.min(...s.slice(a, b + 1))).toBeLessThan(s[a]! / 2);
    expect(Math.max(...s)).toBeCloseTo(1, 9);
  });

  it("scales with strength and is never negative", () => {
    const full = sample(1);
    const half = sample(0.5);
    full.forEach((v, i) => {
      expect(half[i]!).toBeCloseTo(v / 2, 12);
      expect(v).toBeGreaterThanOrEqual(0);
    });
  });

  it("adds overlapping flashes no higher than the strength", () => {
    for (const v of sample(1, [14, 14.1])) expect(v).toBeLessThanOrEqual(1);
  });
});
