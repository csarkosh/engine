import { describe, expect, it } from "vitest";
import { RIBBON_FLOATS } from "../../src/game/riverRibbon.js";
import { RIVER_ATTRIBUTES, emptyRiverUniforms } from "../../src/game/lite/riverPlugin.js";
import {
  RIVER_COMPOSE_WGSL, RIVER_DEFS_WGSL, RIVER_EDGE_SOFT, RIVER_FLOW_PERIOD, RIVER_LIGHTS_WGSL, RIVER_SPLIT_WGSL, RIVER_TILE_BIG, RIVER_TILE_FINE, RIVER_VERTEX_WGSL,
} from "../../src/game/lite/riverWgsl.js";
import { SECTION_BAR_AT, SECTION_BAR_HALF, SECTION_SOFT, sectionGround, sectionPos, sectionStep, newSection } from "../../src/game/riverSection.js";
import {
  RIVER_CHOP_AMP, RIVER_CHOP_CALM, RIVER_CHOP_LAMBDA, RIVER_CHOP_PHASE, RIVER_CHOP_TURN, riverChop, riverChopK, riverChopOmega, riverChopWgsl,
} from "../../src/game/riverWaves.js";
import { WATER_ROWS } from "../../src/game/waterShading.js";
import { RIVER_DEEP_FROM, RIVER_DEEP_TO, RIVER_FAR_FROM, RIVER_FAR_RIPPLE, RIVER_FAR_TO, RIVER_FOAM_AMOUNT, RIVER_FOAM_SCALE, RIVER_OPACITY_K, RIVER_SEA_SKY, RIVER_WET_LINE } from "../../src/game/lite/riverWgsl.js";

/**
 * The river's shader and its CPU twins: the section's and the chop's constants are written into the WGSL from the modules the CPU reads, and the text says so (a number changed on one side and not the other fails here); the plugin's text
 * is pinned (a change to it is a different look, and is made on purpose); and the chop's slope is the height's derivative.
 */
const hash = (text: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};
const f6 = (v: number): string => v.toFixed(6);

describe("the river's shader constants", () => {
  it("are the section's: the carve's soft margin, the bar's place and half-width, the flow's period and tiles", () => {
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_SOFT:f32=${SECTION_SOFT.toFixed(4)};`);
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_BAR_AT:f32=${SECTION_BAR_AT.toFixed(4)};`);
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_BAR_HALF:f32=${SECTION_BAR_HALF.toFixed(4)};`);
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_FLOW_PERIOD:f32=${RIVER_FLOW_PERIOD.toFixed(4)};`);
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_TILE_BIG:f32=${RIVER_TILE_BIG.toFixed(4)};`);
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_TILE_FINE:f32=${RIVER_TILE_FINE.toFixed(4)};`);
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_EDGE_SOFT:f32=${RIVER_EDGE_SOFT.toFixed(4)};`);
  });

  it("are the look's: the far ripples' filter, the body's depths and opacity, the foam's patches, the wet line, the estuary's share of the sky", () => {
    for (const [name, value] of [["FAR_RIPPLE", RIVER_FAR_RIPPLE], ["FAR_FROM", RIVER_FAR_FROM], ["FAR_TO", RIVER_FAR_TO], ["DEEP_FROM", RIVER_DEEP_FROM], ["DEEP_TO", RIVER_DEEP_TO], ["OPACITY_K", RIVER_OPACITY_K], ["FOAM_SCALE", RIVER_FOAM_SCALE], ["FOAM_AMOUNT", RIVER_FOAM_AMOUNT], ["WET_LINE", RIVER_WET_LINE], ["SEA_SKY", RIVER_SEA_SKY]] as const) {
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_${name}:f32=${value.toFixed(4)};`);
    }
    // The opacity by depth: about 0.45 at 0.3 m, 0.86 at 1 m, 0.98 at 2 m (it was 0.35, 0.75 and 0.95: the shallows over the pale cobbles read as bare gravel, so the water is a little more opaque).
    expect(1 - Math.exp(-RIVER_OPACITY_K * 0.3)).toBeCloseTo(0.45, 1);
    expect(1 - Math.exp(-RIVER_OPACITY_K * 1)).toBeCloseTo(0.86, 1);
    expect(1 - Math.exp(-RIVER_OPACITY_K * 2)).toBeCloseTo(0.98, 1);
  });

  it("are the chop's: every wave's wavenumber, frequency, amplitude, turn and phase, as the CPU reads them", () => {
    for (let i = 0; i < RIVER_CHOP_LAMBDA.length; i++) {
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_K${i}:f32=${f6(riverChopK(i))};`);
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_OMEGA${i}:f32=${f6(riverChopOmega(i))};`);
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_AMP${i}:f32=${f6(RIVER_CHOP_AMP[i] as number)};`);
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_COS${i}:f32=${f6(Math.cos(RIVER_CHOP_TURN[i] as number))};`);
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_SIN${i}:f32=${f6(Math.sin(RIVER_CHOP_TURN[i] as number))};`);
      expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_PHASE${i}:f32=${f6(RIVER_CHOP_PHASE[i] as number)};`);
    }
    expect(RIVER_DEFS_WGSL).toContain(`const RIVER_CHOP_CALM:f32=${f6(RIVER_CHOP_CALM)};`);
    expect(RIVER_DEFS_WGSL).toContain(riverChopWgsl());
  });

  it("has a chop whose slope is the derivative of its height, and whose height is a few centimetres at the most", () => {
    const a = { h: 0, dx: 0, dz: 0 };
    const b = { h: 0, dx: 0, dz: 0 };
    const c = { h: 0, dx: 0, dz: 0 };
    let tallest = 0;
    for (const [x, z, t, wind] of [[10, 20, 3, 1], [-400, 77, 12.5, 0.4], [3000, -1500, 99, 0], [5, 5, 1, 0.8]] as const) {
      riverChop(x, z, t, 0.6, 0.8, wind, a);
      riverChop(x + 1e-4, z, t, 0.6, 0.8, wind, b);
      riverChop(x, z + 1e-4, t, 0.6, 0.8, wind, c);
      expect(Math.abs((b.h - a.h) / 1e-4 - a.dx)).toBeLessThan(2e-3);
      expect(Math.abs((c.h - a.h) / 1e-4 - a.dz)).toBeLessThan(2e-3);
      tallest = Math.max(tallest, Math.abs(a.h));
    }
    expect(tallest).toBeLessThan(0.05);
    // No water is glass: even in no wind the chop moves.
    riverChop(7, 9, 4, 1, 0, 0, a);
    expect(Math.abs(a.dx) + Math.abs(a.dz)).toBeGreaterThan(0);
  });

  it("has a section twin whose carve is the sim's: a soft maximum, a smootherstep, and a bar that is a bump across the bank", () => {
    expect(sectionPos(-1, 0.5)).toBe(0);
    expect(sectionPos(2, 0.5)).toBe(2);
    expect(sectionPos(0, 0.5)).toBeCloseTo(0.09375, 12);
    expect(sectionStep(0.5)).toBeCloseTo(0.5, 12);
    const s = newSection();
    s.top = 2;
    s.carves[2] = { bed: -1, a: 5, r: 10, w: 1 };
    // Flat over the bed (the soft margin of the carve apart), up to the floor past the bank.
    expect(sectionGround(s, 0, 0)).toBeLessThan(-0.99);
    expect(sectionGround(s, 20, 20)).toBe(2);
    s.bar = 1;
    const noBar = sectionGround({ ...s, bar: 0 }, 8, 8);
    expect(sectionGround(s, 8, 8) - noBar).toBeGreaterThan(0.5);
  });

  it("has the water's row of colours, clear and green, and a vertex record of ten vec4s", () => {
    const k = WATER_ROWS.river.kd;
    expect(k[1]).toBeLessThan(k[0]);
    expect(k[1]).toBeLessThan(k[2]);
    expect(RIBBON_FLOATS).toBe(4 * RIVER_ATTRIBUTES.length);
    expect(Object.keys(emptyRiverUniforms()).sort()).toEqual(["riverBody", "riverBodySea", "riverKd", "riverKdSea", "riverRain", "riverReach", "riverShade", "riverShadeOn", "riverShallow", "riverTime", "riverWind", "riverWindSpeed"]);
  });

  it("is pinned, text for text: the plugin's definitions, vertex stage, lights, split and compose", () => {
    const got = { defs: hash(RIVER_DEFS_WGSL), vertex: hash(RIVER_VERTEX_WGSL), lights: hash(RIVER_LIGHTS_WGSL), split: hash(RIVER_SPLIT_WGSL), compose: hash(RIVER_COMPOSE_WGSL) };
    console.log(`riverShading pins: ${JSON.stringify(got)}`);
    expect(got).toEqual(PIN);
  });
});

/**
 * Pinned when the shader was made; re-pinned (defs, vertex, compose; lights and split are as they were) when the far bank's reflection came from the banks' own trees: ten vec4s a vertex, the tree bins' table, the
 * tree mass's edge, darkness and calm, the far body's share and the ripples' nearer far damping; again (defs, lights) when the water faded out over the last stretch of the ribbon's reach into the ground's own paint
 * of the river (`RIVER_REACH_FADE`, the `riverReach` uniform); and again (defs, compose) when the tree line's edge was softened, an estuary's line and a river's were blended by the vertex's share of a river, and the
 * water's opacity rose (`RIVER_OPACITY_K` 1.4 to 2.0).
 */
const PIN = { defs: "fe056ae6", vertex: "7648daa5", lights: "e8f5a8a6", split: "1ca0e99c", compose: "b78a1c6d" };
