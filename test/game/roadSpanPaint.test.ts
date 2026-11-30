import { describe, expect, it } from "vitest";
import { ROAD_SPAN_FADE, ROAD_TABLE_N, ROAD_TABLE_RECENTRE, ROAD_TABLE_STEP, roadSpanWeight, roadTableZ0 } from "../../src/game/roadPaint.js";
import { followRoadCentre, roadCentreTable } from "../../src/game/terrainTables.js";
import { emptyTerrainUniforms, terrainUniforms } from "../../src/game/terrainUniforms.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/** The highway's paint over a bridge span: the table's third row, 1 on the road and 0 under a span, with a short fade inside each end. */
const SPAN = { zA: -300, zB: 200 };
const spans = (_seed: number, z0: number, z1: number): readonly { zA: number; zB: number }[] => (SPAN.zB >= z0 && SPAN.zA <= z1 ? [SPAN] : []);
const inland = { nearest: () => 0, centreZ: () => 0, spans };
const inputs = (road: ReturnType<typeof roadCentreTable>) => ({ eye: null, wetness: 0, rain: 0, seconds: 0, sward: false, swardLook: undefined as never, relief: true, road, trail: null, features: null });

describe("the paint's weight over a span", () => {
  it("is 1 clear of the span and at its ends, 0 inside but the fades, and ramps between over ROAD_SPAN_FADE m", () => {
    expect(roadSpanWeight(-1000, [SPAN])).toBe(1);
    expect(roadSpanWeight(SPAN.zA, [SPAN])).toBe(1);
    expect(roadSpanWeight(SPAN.zB, [SPAN])).toBe(1);
    expect(roadSpanWeight(SPAN.zB + 40, [SPAN])).toBe(1);
    expect(roadSpanWeight(SPAN.zA + ROAD_SPAN_FADE, [SPAN])).toBe(0);
    expect(roadSpanWeight(SPAN.zB - ROAD_SPAN_FADE, [SPAN])).toBe(0);
    expect(roadSpanWeight(0, [SPAN])).toBe(0);
    let last = 1;
    for (let z = SPAN.zA; z <= SPAN.zA + ROAD_SPAN_FADE; z += 1) {
      const w = roadSpanWeight(z, [SPAN]);
      expect(w).toBeLessThanOrEqual(last);
      last = w;
    }
    expect(roadSpanWeight(SPAN.zA + 0.5 * ROAD_SPAN_FADE, [SPAN])).toBeCloseTo(0.5, 12);
    expect(roadSpanWeight(SPAN.zB - 3, [SPAN])).toBe(roadSpanWeight(SPAN.zA + 3, [SPAN]));
    expect(roadSpanWeight(0, [])).toBe(1);
  });
});

describe("the road's table with spans", () => {
  it("has a third row holding the weight at each texel, refilled when the table recentres, and says so in the uniforms", () => {
    const t = roadCentreTable(1, () => 0, inland);
    expect(t.height).toBe(3);
    expect(t.data.length).toBe(3 * ROAD_TABLE_N);
    const z0 = roadTableZ0(0);
    let under = 0;
    for (let i = 0; i < ROAD_TABLE_N; i++) {
      const w = t.data[2 * ROAD_TABLE_N + i] as number;
      expect(w).toBe(Math.fround(roadSpanWeight(z0 + i * ROAD_TABLE_STEP, [SPAN])));
      if (w === 0) under++;
    }
    expect(under).toBeGreaterThan(100);
    expect(terrainUniforms(inputs(t), emptyTerrainUniforms()).roadInland[3]).toBe(2);
    expect(followRoadCentre(t, ROAD_TABLE_RECENTRE + 10, 0)).toBe(true);
    const z1 = roadTableZ0(t.centreZ);
    for (const i of [0, 700, 1300, 1900, 2559]) expect(t.data[2 * ROAD_TABLE_N + i]).toBe(Math.fround(roadSpanWeight(z1 + i * ROAD_TABLE_STEP, [SPAN])));
  });

  it("is the two rows it was where the world has no spans, and the uniform is as it was", () => {
    const t = roadCentreTable(1, () => 0, { nearest: () => 0, centreZ: () => 0 });
    expect(t.height).toBe(2);
    expect(terrainUniforms(inputs(t), emptyTerrainUniforms()).roadInland[3]).toBe(1);
  });

  it("takes the spans of a world with valleys from the variant, and none from one without", async () => {
    const off = await loadValleyWorld(plain());
    expect(off.variant.roadSpans).toBeUndefined();
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const hook = world.variant.roadSpans as NonNullable<typeof world.variant.roadSpans>;
    for (const seed of [20261121, 7]) {
      const b = world.olympic.bridgeSpanFor(seed, 0) as NonNullable<ReturnType<typeof world.olympic.bridgeSpanFor>>;
      const got = hook(seed, b.zA - 50, b.zB + 50).filter((s) => s.zA === b.zA);
      expect(got).toHaveLength(1);
      expect(got[0]?.zB).toBe(b.zB);
      expect(hook(seed, b.zB + 4000, b.zB + 5000).some((s) => s.zA === b.zA)).toBe(false);
      expect(roadSpanWeight(0.5 * (b.zA + b.zB), got)).toBe(0);
    }
  });
});
