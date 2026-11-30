import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The sea that yields to the ribbon (`seaGround.ts`): the sea's ground is `elevationAt` to the bit where there is no ribbon (a world with no valleys: the bed's bake and the rings' samples are the same grids with the option off), and
 * under the ribbon's water inland of the narrows it is raised to the level, by the share the hand-over gives the ribbon.
 */
const SEED = 20261121;

describe("the sea's ground", () => {
  it("is elevationAt itself to the bit where the world has no valleys, bed and rings alike", async () => {
    const off = await loadValleyWorld(plain());
    const { seaGroundAt } = await import("../../src/game/seaGround.js");
    const rand = rng(5);
    for (let i = 0; i < 4000; i++) {
      const x = (rand() - 0.5) * 6000;
      const z = (rand() - 0.5) * 20000;
      expect(seaGroundAt(SEED, x, z)).toBe(off.sample(SEED, x, z).h);
    }
    expect(off.variant.river).toBeUndefined();
  }, timeLimit(60_000));

  it("is raised to the sea's level under the ribbon's water in the estuary and the river's join, by the hand-over's share, and unmoved seaward of the narrows and on land", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const { seaGroundAt, ribbonOwns } = await import("../../src/game/seaGround.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    const rand = rng(6);
    let raised = 0;
    let before = 0;
    let land = 0;
    for (const k of [0, 1, 2, -1]) {
      const v = hooks.valley(SEED, k);
      for (let i = 0; i < 1600; i++) {
        const s = v.sb - 300 + rand() * (v.le + 900);
        const x = v.cx + s;
        const est = hooks.estuary(SEED, k, x);
        if (est === null) continue;
        const z = est.a + (rand() - 0.5) * 360;
        const h = world.sample(SEED, x, z).h;
        const g = seaGroundAt(SEED, x, z);
        const w = ribbonOwns(hooks, SEED, x, z);
        if (s < v.sb) {
          expect(g).toBe(h);
          expect(w).toBe(0);
          before++;
        } else if (h >= 0) {
          expect(g).toBe(h);
          land++;
        } else {
          // Under the sea's level inland of the narrows, at every depth: raised toward 0 by the share the ribbon owns it.
          expect(g).toBeCloseTo(h + w * (0 - h), 9);
          expect(g).toBeGreaterThanOrEqual(h);
          if (w === 1) {
            expect(g).toBe(0);
            raised++;
          }
        }
      }
    }
    expect(raised).toBeGreaterThan(100);
    expect(before).toBeGreaterThan(100);
    expect(land).toBeGreaterThan(100);
  }, timeLimit(120_000));
});

describe("the sea's ground under the ribbon", () => {
  it("is at or over the level at every point of the owned area more than 20 m inland of the narrows, deep water included, with no step in it across the bank", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const { seaGroundAt, ribbonOwns } = await import("../../src/game/seaGround.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    const rand = rng(7);
    let owned = 0;
    let deep = 0;
    let worstStep = 0;
    for (const seed of [SEED, 7, 42]) {
      for (const k of [0, 1, 2, -1]) {
        const v = hooks.valley(seed, k);
        for (let i = 0; i < 1500; i++) {
          const s = v.sb + 20 + rand() * (v.le + 600);
          const x = v.cx + s;
          const est = hooks.estuary(seed, k, x);
          if (est === null) continue;
          const z = est.a + (rand() - 0.5) * 300;
          if (ribbonOwns(hooks, seed, x, z) === 0) continue;
          owned++;
          if (world.sample(seed, x, z).h < -1.5) deep++;
          expect(seaGroundAt(seed, x, z)).toBeGreaterThanOrEqual(0);
        }
        // Across the bank at a fixed s the sea's ground never steps: it is the level where the ribbon owns the water and the ground beside it.
        const x = v.cx + v.sb + 0.5 * v.le;
        const est = hooks.estuary(seed, k, x);
        if (est === null) continue;
        let last = seaGroundAt(seed, x, est.a);
        for (let t = 0.25; t < 200; t += 0.25) {
          const g = seaGroundAt(seed, x, est.a + t);
          worstStep = Math.max(worstStep, Math.abs(g - last));
          last = g;
        }
      }
    }
    expect(owned).toBeGreaterThan(5000);
    expect(deep).toBeGreaterThan(500);
    // A quarter metre across, the real ground itself moves at most its own slope: no 1.5 m cliff.
    expect(worstStep).toBeLessThan(0.6);
  }, timeLimit(120_000));

  it("rises across the narrows monotonically and without a kink: 0 at the narrows' hand-over, 1 over its span", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const { seaGroundAt } = await import("../../src/game/seaGround.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    for (const seed of [SEED, 7]) {
      const v = hooks.valley(seed, 0);
      // Along the valley's axis, where the ground is the basin's floor: the raise's own window.
      const along = (s: number): number => {
        const x = v.cx + s;
        return seaGroundAt(seed, x, (hooks.estuary(seed, 0, x) as { a: number }).a);
      };
      let last = along(v.sb - 5);
      const first = last;
      let kink = 0;
      let prevD = 0;
      for (let s = v.sb - 4.9; s < v.sb + 40; s += 0.1) {
        const g = along(s);
        expect(g).toBeGreaterThanOrEqual(last - 1e-9);
        const d = g - last;
        if (s > v.sb - 4.7) kink = Math.max(kink, Math.abs(d - prevD));
        prevD = d;
        last = g;
      }
      expect(first).toBeLessThan(-1);
      expect(last).toBe(0);
      // The slope of the raise changes by well under a tenth of a metre a decimetre step: C1.
      expect(kink).toBeLessThan(0.1);
    }
  }, timeLimit(60_000));
});
