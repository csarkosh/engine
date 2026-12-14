import { describe, expect, it } from "vitest";
import type { PaintPalette } from "../../src/game/gradeParams.js";
import { lightningLights, lightningPalette } from "../../src/game/lightning.js";
import type { SceneLights } from "../../src/game/sceneLights.js";

/** Lights a little after sunset: a dim warm sun at the horizon and a dim blue fill. */
function dusk(): SceneLights {
  return {
    sun: { direction: { x: -0.9, y: -0.05, z: 0.4 }, colour: { r: 1, g: 0.62, b: 0.38 }, intensity: 0.3, shadowDarkness: 0.4 },
    fill: {
      direction: { x: 0, y: 1, z: 0 },
      colour: { r: 0.22, g: 0.27, b: 0.38 },
      groundColour: { r: 0, g: 0, b: 0 },
      specular: { r: 1, g: 1, b: 1 },
      intensity: 0.6,
    },
    environmentIntensity: 0.4,
    air: { r: 0.05, g: 0.09, b: 0.1 },
  };
}

/** Sets every number of `o`, at every depth, to one no lights hold. */
function scramble(o: object): void {
  const r = o as Record<string, unknown>;
  for (const key of Object.keys(r)) {
    const v = r[key];
    if (typeof v === "object" && v !== null) scramble(v);
    else r[key] = -99;
  }
}

describe("lightningLights", () => {
  it("is the lights themselves with no lightning", () => {
    const l = dusk();
    expect(lightningLights(l, 0)).toEqual(dusk());
    expect(lightningLights(l, 0)).toBe(l);
  });

  it("lifts the fill toward a cold white-blue at a flash's height and leaves the sun alone", () => {
    const l = dusk();
    const lit = lightningLights(l, 1);
    expect(lit.fill.intensity).toBeGreaterThan(l.fill.intensity);
    expect(lit.fill.colour.b).toBeGreaterThanOrEqual(lit.fill.colour.r);
    // Paler than the dusk's fill: pulled toward white.
    expect(lit.fill.colour.r / lit.fill.colour.b).toBeGreaterThan(l.fill.colour.r / l.fill.colour.b);
    expect(lit.sun).toEqual(dusk().sun);
    // The sky's light, the far air and the image-based light are the grade's to lift (`lightningPalette`), not the scene's.
    expect(lit.environmentIntensity).toBe(l.environmentIntensity);
    expect(lit.air).toEqual(l.air);
    // The lights handed in are not written.
    expect(l).toEqual(dusk());
  });

  it("rises with the level", () => {
    const l = dusk();
    expect(lightningLights(l, 1).fill.intensity).toBeGreaterThan(lightningLights(l, 0.5).fill.intensity);
    expect(lightningLights(l, 0.5).fill.intensity).toBeGreaterThan(l.fill.intensity);
  });

  it("writes into the lights it is given to fill, and hands those back", () => {
    const l = dusk();
    // Every number of `out` set wrong, so a field the copy misses shows.
    const out = dusk();
    scramble(out);
    const lit = lightningLights(l, 1, out);
    expect(lit).toBe(out);
    expect(lit).toEqual(lightningLights(l, 1));
  });
});

/** A palette like the title film's: the shadows and the midtones pulled hard to a dark teal, red kept out. */
function teal(): PaintPalette {
  return {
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
}

/** Rec. 709 luma, as the grade weighs a colour. */
const luma = (c: { r: number; g: number; b: number }): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe("lightningPalette", () => {
  it("is the palette itself with no lightning", () => {
    const p = teal();
    expect(lightningPalette(p, 0)).toBe(p);
    expect(lightningPalette(p, -1)).toBe(p);
  });

  it("pulls the sky's band and the dark toward a brighter cold white-blue at a flash's height, the sky's the most", () => {
    const p = teal();
    const lit = lightningPalette(p, 1);
    const mid = lit.midtones;
    expect(luma(mid)).toBeGreaterThan(2 * luma(p.midtones));
    expect(mid.b).toBeGreaterThanOrEqual(mid.g);
    expect(mid.g).toBeGreaterThan(mid.r);
    // Whiter: red closer to blue than the teal's.
    expect(mid.r / mid.b).toBeGreaterThan(p.midtones.r / p.midtones.b);
    expect(luma(lit.shadows)).toBeGreaterThan(luma(p.shadows));
    expect(lit.shadows.b).toBeGreaterThanOrEqual(lit.shadows.r);
    expect(luma(mid) - luma(p.midtones)).toBeGreaterThan(luma(lit.shadows) - luma(p.shadows));
    // How hard each band is pulled, the highlights, the curve and the red kept out are as they were.
    expect(mid.density).toBe(p.midtones.density);
    expect(lit.shadows.density).toBe(p.shadows.density);
    expect(lit.highlights).toEqual(p.highlights);
    expect(lit.contrast).toBe(p.contrast);
    expect(lit.keepWarm).toBe(p.keepWarm);
    expect(lightningPalette({ ...p, keepRed: 0.5 }, 0.8).keepRed).toBe(0.5);
    // The red a flash pales is taken back harder.
    expect(lit.warmSaturation!).toBeGreaterThan(p.warmSaturation!);
    expect(p).toEqual(teal());
  });

  it("rises with the level, past 1 for a brighter flash", () => {
    const p = teal();
    const half = lightningPalette(p, 0.5);
    const full = lightningPalette(p, 1);
    const more = lightningPalette(p, 1.5);
    expect(luma(full.midtones)).toBeGreaterThan(luma(half.midtones));
    expect(luma(more.midtones)).toBeGreaterThan(luma(full.midtones));
    expect(luma(half.midtones)).toBeGreaterThan(luma(p.midtones));
  });
});
