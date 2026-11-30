import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { bayPlace, loadValleyWorld, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * The river in the ground's own paint beyond the ribbon's reach (`waterGroundAt`'s `far`, `classifySurface`): ground whose vertices stand 16 m apart or more shows a dark water-coloured strip where the river is, as wide as the
 * vertices' own spacing at least, so that a river 20 to 50 m across is never lost between them.
 */
const world = await loadValleyWorld(bayPlace({ valleys: {} }));
const surface = await import("../../src/game/terrainSurface.js");
const ground = await import("../../src/game/waterGround.js");
const SEEDS = [20261121, 7, 42];

describe("the far river's strip", () => {
  it("comes in with the vertices' spacing, is whole at the river's centre and gone beyond its fade", () => {
    expect(ground.farRiver(0, 20, 4)).toBe(0);
    expect(ground.farRiver(0, 20, ground.FAR_SPACING_LO)).toBe(0);
    for (const s of [16, 32, 64, 128]) {
      expect(ground.farRiver(0, 20, s)).toBeCloseTo(1, 12);
      // Whole as far as the spacing's half and the water's own, gone a fade beyond it.
      const half = Math.max(20, ground.FAR_HALF * s);
      expect(ground.farRiver(half, 20, s)).toBeCloseTo(1, 12);
      expect(ground.farRiver(half + ground.FAR_FADE * s, 20, s)).toBe(0);
      let prev = 1;
      for (let ao = 0; ao < half + ground.FAR_FADE * s; ao += s / 16) {
        const k = ground.farRiver(ao, 20, s);
        expect(k).toBeLessThanOrEqual(prev + 1e-12);
        prev = k;
      }
    }
    // Between the two spacings it is part of the way.
    const mid = ground.farRiver(0, 20, 0.5 * (ground.FAR_SPACING_LO + ground.FAR_SPACING_HI));
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
  });

  it("is a strip with a vertex on it in every row of a lattice 16 to 128 m apart, along the valley, and is no paint of the near rings", () => {
    let rows = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const head = v.cx + v.sb + v.le;
      for (const spacing of [16, 32, 64, 128]) {
        for (let s = 1200; s < 6000; s += spacing * 5) {
          const x = Math.floor((head + s) / spacing) * spacing;
          const station = world.variant.river!.station(seed, 0, x);
          if (station === null || station.stage < 0.99) continue;
          let best = 0;
          let wide = 0;
          for (let z = Math.floor((station.zc - 3 * spacing) / spacing) * spacing; z < station.zc + 3 * spacing; z += spacing) {
            const h = world.sample(seed, x, z).h;
            const w = ground.waterGroundAt(seed, x, z, h, spacing);
            best = Math.max(best, w.far ?? 0);
            if ((w.far ?? 0) > 0.05) wide++;
          }
          expect(best, `seed ${seed} spacing ${spacing} x ${x}`).toBeGreaterThan(0.5);
          // The strip is a few vertices wide, not a field.
          expect(wide).toBeLessThanOrEqual(5);
          rows++;
          // The near rings (1, 2 and 4 m) have none of it.
          const h = world.sample(seed, x, station.zc).h;
          for (const near of [0, 1, 2, 4]) expect(ground.waterGroundAt(seed, x, station.zc, h, near).far).toBeUndefined();
        }
      }
    }
    expect(rows).toBeGreaterThan(30);
  }, timeLimit(120_000));

  it("paints it dark and water-coloured over the cobble, not as a lawn", () => {
    const seed = SEEDS[0] as number;
    const v = valleyOfWorld(world, seed, 0);
    const head = v.cx + v.sb + v.le;
    const x = Math.floor((head + 2500) / 32) * 32;
    const st = world.variant.river!.station(seed, 0, x)!;
    const h = world.sample(seed, x, st.zc).h;
    const w = ground.waterGroundAt(seed, x, st.zc, h, 32);
    expect(w.far).toBeGreaterThan(0.9);
    const c = surface.classifySurface(seed, x, st.zc, h, 0, 0, 0, w);
    expect(c.albedo.r + c.albedo.g + c.albedo.b).toBeLessThan(0.3);
    expect(c.albedo.b).toBeGreaterThan(c.albedo.r);
    expect(c.weights.grass + c.weights.forestFloor).toBeLessThan(0.1);
    // 200 m off the river there is none.
    const away = ground.waterGroundAt(seed, x, st.zc + 250, world.sample(seed, x, st.zc + 250).h, 32);
    expect(away.far).toBeUndefined();
  }, timeLimit(60_000));
});
