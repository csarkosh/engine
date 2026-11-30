import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { RIBBON_LIFT } from "../../src/game/riverRibbon.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/**
 * The ribbon's surface as the CPU reads it (`riverSurface.ts`): the drawn surface is flat at the level with the chop carried by the normal, so the read is the level, the chop's height and
 * the level's slope; inland of the narrows the ribbon's water is read and seaward of them the sea's;
 */
const SEED = 20261121;
const WIND = { dirX: 0.6, dirZ: 0.8, speed: 0.5 };

describe("the ribbon's surface", () => {
  it("is read in the estuary and the river and not seaward of the narrows: the level plus the chop, the slope the level's and the chop's", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const { createRiverSurface } = await import("../../src/game/riverSurface.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    const surface = createRiverSurface(hooks, SEED);
    const point = { height: 0, slopeX: 0, slopeZ: 0 };
    let inEstuary = 0;
    let inRiver = 0;
    let seaward = 0;
    let slopes = 0;
    for (const k of [0, 1, 2]) {
      const v = hooks.valley(SEED, k);
      const sh = v.cx + v.sb + v.le;
      // Seaward of the narrows there is none, over the axis or beside it.
      for (const dx of [-300, -80, -5]) if (!surface.at(v.cx + v.sb + dx, v.z, 10, WIND, point)) seaward++;
      // In the estuary over its axis: the level is the sea's (0), plus the lift and the chop's few centimetres.
      const est = hooks.estuary(SEED, k, v.cx + v.sb + 400);
      expect(est).not.toBeNull();
      const za = (est as { a: number }).a;
      expect(surface.at(v.cx + v.sb + 400, za, 12.5, WIND, point)).toBe(true);
      expect(Math.abs(point.height - RIBBON_LIFT)).toBeLessThan(0.06);
      inEstuary++;
      // In the river over its centre line: the level the river has there.
      const r = hooks.station(SEED, k, sh + 2500) as NonNullable<ReturnType<typeof hooks.station>>;
      const level = r.level;
      const zc = r.zc;
      expect(surface.at(sh + 2500, zc, 12.5, WIND, point)).toBe(true);
      expect(Math.abs(point.height - level - RIBBON_LIFT)).toBeLessThan(0.06);
      if (Math.abs(point.slopeX - r.levelD) < 0.5) slopes++;
      inRiver++;
      // On the floor 300 m from the river the water is not the ribbon's.
      expect(surface.at(sh + 2500, zc + 300, 12.5, WIND, point)).toBe(false);
    }
    expect(inEstuary).toBe(3);
    expect(inRiver).toBe(3);
    expect(seaward).toBe(9);
    expect(slopes).toBe(3);
    expect(surface.activity).toBeLessThan(0.06);
  }, timeLimit(60_000));
});
