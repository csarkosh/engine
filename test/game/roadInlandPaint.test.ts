import { describe, expect, it } from "vitest";
import { ROAD_NONE, ROAD_TABLE_N, ROAD_TABLE_RECENTRE, ROAD_TABLE_STEP, roadTableZ0 } from "../../src/game/roadPaint.js";
import { followRoadCentre, roadCentreTable } from "../../src/game/terrainTables.js";
import { emptyTerrainUniforms, terrainUniforms } from "../../src/game/terrainUniforms.js";

/** The road inland's row of the road's table: a second row, filled from the variant's hook, following the eye in x and the nearest valley's index. */
const hook = (_seed: number, k: number, x: number): number | null => (x < 100 ? null : 1000 * k + 0.5 * x);
const nearest = (_seed: number, z: number): number => Math.round(z / 1000);
const inland = { nearest, centreZ: hook };

describe("the road inland's row", () => {
  it("is a second row beside the highway's, ROAD_NONE before the road's start", () => {
    const t = roadCentreTable(1, () => 0, inland);
    expect(t.height).toBe(2);
    expect(t.data.length).toBe(2 * ROAD_TABLE_N);
    const x0 = roadTableZ0(0);
    for (const i of [0, 10, 700, 1400, 2559]) {
      const x = x0 + i * ROAD_TABLE_STEP;
      expect(t.data[ROAD_TABLE_N + i]).toBe(Math.fround(x < 100 ? ROAD_NONE : 0.5 * x));
    }
  });

  it("is only the highway's single row where the world has no road inland", () => {
    const t = roadCentreTable(1, () => 0);
    expect(t.height).toBe(1);
    expect(t.data.length).toBe(ROAD_TABLE_N);
    expect(terrainUniforms({ eye: null, wetness: 0, rain: 0, seconds: 0, sward: false, swardLook: undefined as never, relief: true, road: t, trail: null, features: null }, emptyTerrainUniforms()).roadInland).toEqual([0, 0, 0, 0]);
  });

  it("follows the eye in x and changes with the valley the eye is nearest, and tells the uniforms where it stands", () => {
    const t = roadCentreTable(1, () => 0, inland);
    expect(followRoadCentre(t, 10, 20)).toBe(false);
    expect(followRoadCentre(t, 10, ROAD_TABLE_RECENTRE + 5)).toBe(true);
    expect(t.inlandX).toBe(ROAD_TABLE_RECENTRE + 5);
    const x0 = roadTableZ0(t.inlandX);
    expect(t.data[ROAD_TABLE_N + 2000]).toBe(Math.fround(0.5 * (x0 + 2000 * ROAD_TABLE_STEP)));
    expect(followRoadCentre(t, 2400, ROAD_TABLE_RECENTRE + 5)).toBe(true);
    expect(t.inlandK).toBe(2);
    expect(t.data[ROAD_TABLE_N + 2000]).toBe(Math.fround(2000 + 0.5 * (x0 + 2000 * ROAD_TABLE_STEP)));
  });
});
