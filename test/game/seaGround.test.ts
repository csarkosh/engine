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
        } else if (h < -1.5) {
          // Deep water keeps the sea's own depth under the ribbon.
          expect(g).toBe(h);
        } else {
          // Under the sea's level inland of the narrows, in the shallows: raised toward 0 by the share the ribbon owns it.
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
