import { describe, expect, it } from "vitest";
import { lightningLights, lightningSkyGain } from "../../src/game/lightning.js";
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
    expect(lit.environmentIntensity).toBe(l.environmentIntensity);
    expect(lit.air.b).toBeGreaterThan(l.air.b);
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

describe("lightningSkyGain", () => {
  it("is 1 with no lightning and above 1 at a flash's height", () => {
    expect(lightningSkyGain(0)).toBe(1);
    expect(lightningSkyGain(1)).toBeGreaterThan(1);
    expect(lightningSkyGain(1)).toBeGreaterThan(lightningSkyGain(0.5));
  });
});
