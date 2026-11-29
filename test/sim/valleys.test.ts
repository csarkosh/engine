import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  VALLEY_JITTER, VALLEY_SPACING, resolveValleys, valleyIndexOf, valleyTunables, valleyZOf,
} from "../../src/sim/valleys.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * Valleys (`sim/valleys.ts`): where they are, what a place may ask for and how it reaches the level id. The ground each makes
 * is held by the tests that follow in this file.
 */

const SEEDS = [20261121, 1, 7, 42, 2234311469, 24301];

describe("placement", () => {
  const r = resolveValleys({});

  it("puts valley 0 at the cove's z and the others a spacing apart, a jitter either way", async () => {
    const { olympic } = await loadValleyWorld(plain({ valleys: {} }));
    const { coveFor, valleyZAt } = olympic;
    for (const seed of SEEDS) {
      expect(valleyZAt(seed, 0)).toBe(coveFor(seed).z0);
      expect(valleyZAt(seed, -0)).toBe(coveFor(seed).z0);
      let last = -Infinity;
      for (let k = -40; k <= 40; k++) {
        const z = valleyZAt(seed, k) as number;
        expect(Math.abs(z - k * VALLEY_SPACING)).toBeLessThanOrEqual(VALLEY_JITTER);
        expect(z).toBeGreaterThan(last);
        // At least a spacing less two jitters from its neighbour.
        if (k > -40) expect(z - last).toBeGreaterThanOrEqual(VALLEY_SPACING - 2 * VALLEY_JITTER);
        last = z;
      }
    }
    // Different seeds put the mouths in different places; the same seed always in the same.
    expect(valleyZAt(1, 3)).not.toBe(valleyZAt(7, 3));
    expect(valleyZAt(1, 3)).toBe(valleyZAt(1, 3));
    const off = await loadValleyWorld(plain());
    expect(off.olympic.valleyZAt(1, 3)).toBeNull();
  });

  it("finds a point's valley by one division: no point lies in the reach of two, or of any but the nearest index", () => {
    const rand = rng(77);
    for (const seed of SEEDS) {
      for (let i = 0; i < 20000; i++) {
        const z = (rand() - 0.5) * 400000;
        const k0 = valleyIndexOf(z, r.spacing);
        const reaching: number[] = [];
        for (let k = k0 - 3; k <= k0 + 3; k++) {
          if (Math.abs(z - valleyZOf(seed, k, 0, r)) < r.reach) reaching.push(k);
        }
        expect(reaching.length).toBeLessThanOrEqual(1);
        if (reaching.length === 1) expect(reaching[0] === k0).toBe(true);
      }
    }
  });

  it("refuses a spacing too tight for its jitter and reach, and clamps what is out of range", () => {
    expect(() => resolveValleys({ spacing: 8000 })).toThrow(/two valleys/);
    expect(() => resolveValleys({ jitter: 4000 })).toThrow();
    expect(() => resolveValleys({ spacing: 20000, jitter: 3000 })).not.toThrow();
    const wild = resolveValleys({ spacing: 1e9, jitter: -5, wobble: NaN, flats: 100, deck: -3 });
    expect(wild.spacing).toBe(60000);
    expect(wild.jitter).toBe(0);
    expect(wild.wobble).toBe(350);
    expect(wild.flats).toBe(6);
    expect(wild.deck).toBe(5);
    // The reach the placement relies on is what the inequality is made of.
    expect(r.reach).toBe(350 + 600 + 840);
    expect((2 * r.jitter + 2 * r.reach) / r.spacing).toBeLessThan(1);
  });

  it("puts every option, constant and salt in the tunables, so that a retune moves the level id", () => {
    const base = valleyTunables(r);
    const keys = Object.keys(base);
    expect(keys.every((k) => k.startsWith("VALLEYS_"))).toBe(true);
    expect(keys.length).toBeGreaterThan(5);
    expect(valleyTunables(resolveValleys({ spacing: 12000 })).VALLEYS_SPACING).toBe(12000);
    for (const [name, options] of [["VALLEYS_JITTER", { jitter: 1000 }], ["VALLEYS_WOBBLE", { wobble: 200 }], ["VALLEYS_FLATS", { flats: 4 }], ["VALLEYS_DECK", { deck: 12 }]] as const) {
      expect(valleyTunables(resolveValleys(options))[name]).not.toBe(base[name]);
    }
  }, timeLimit(10_000));
});
