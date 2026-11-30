import { describe, expect, it } from "vitest";
import { seaBedDepths } from "../../src/game/seaLattice.js";
import { waterRingGeometry, type WaterRingSamples } from "../../src/game/water.js";

/**
 * The sea's ring vertices carry a signed bed depth (negative where the ground is over the level) so that, outside the bed texture, the fragment's interpolated depth crosses 0 at the
 * waterline instead of at the next dry vertex. What that moves is only the cells that hold a waterline: where all three vertices of a triangle are wet the depth is what it was, and where all are
 * dry the fragment is discarded as before.
 */
const SIDE = 129;

function ring(level: number, ground: (x: number, z: number) => number): WaterRingSamples {
  const spacing = 2 ** level;
  const r: WaterRingSamples = { level, spacing, originX: -64 * spacing, originZ: -64 * spacing, h: new Float32Array(SIDE * SIDE) };
  for (let iz = 0; iz < SIDE; iz++) for (let ix = 0; ix < SIDE; ix++) r.h[iz * SIDE + ix] = ground(r.originX + ix * spacing, r.originZ + iz * spacing);
  return r;
}

describe("the sea's signed bed depth", () => {
  it("is the level minus the ground, signed, and the upload's table is the geometry's", () => {
    for (const level of [0, 2, 4]) {
      const r = ring(level, (x, z) => 3 - 0.05 * x + 2 * Math.sin(z / 40));
      const g = waterRingGeometry(r, null, 0.5);
      const table = seaBedDepths(r, 0.5, new Float32Array(SIDE * SIDE));
      let negative = 0;
      let positive = 0;
      for (let i = 0; i < SIDE * SIDE; i++) {
        expect(g.bedDepth[i]).toBe(Math.fround(0.5 - (r.h[i] as number)));
        expect(table[i]).toBe(g.bedDepth[i]);
        if ((g.bedDepth[i] as number) < 0) negative++;
        else positive++;
      }
      expect(negative).toBeGreaterThan(1000);
      expect(positive).toBeGreaterThan(1000);
    }
  });

  it("changes the fragment's interpolated depth only in triangles that have a dry vertex, and only downward; and discards the same triangles where all three are dry", () => {
    const r = ring(3, (x, z) => 1 + 0.02 * x + 1.5 * Math.sin(x / 30) * Math.cos(z / 50));
    const g = waterRingGeometry(r, null, 0);
    let wet = 0;
    let mixed = 0;
    let dry = 0;
    for (let iz = 0; iz < SIDE - 1; iz += 2) {
      for (let ix = 0; ix < SIDE - 1; ix += 2) {
        const a = g.bedDepth[iz * SIDE + ix] as number;
        const b = g.bedDepth[iz * SIDE + ix + 1] as number;
        const c = g.bedDepth[(iz + 1) * SIDE + ix] as number;
        for (const [u, v] of [[0.2, 0.3], [0.5, 0.1], [0.1, 0.8]] as const) {
          const signed = a + u * (b - a) + v * (c - a);
          const clamped = Math.max(0, a) + u * (Math.max(0, b) - Math.max(0, a)) + v * (Math.max(0, c) - Math.max(0, a));
          if (a > 0 && b > 0 && c > 0) { wet++; expect(signed).toBe(clamped); }
          else if (a <= 0 && b <= 0 && c <= 0) { dry++; expect(signed).toBeLessThanOrEqual(0); expect(clamped).toBe(0); }
          else { mixed++; expect(signed).toBeLessThanOrEqual(clamped + 1e-12); }
        }
      }
    }
    expect(wet).toBeGreaterThan(500);
    expect(dry).toBeGreaterThan(500);
    expect(mixed).toBeGreaterThan(20);
  });
});
