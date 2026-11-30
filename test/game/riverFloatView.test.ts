import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/**
 * A floating walker's view rides the ribbon's surface where the ribbon owns the water (an estuary inland of the narrows, a river) and the sea's elsewhere (`floatView.ts`, `riverSurface.ts`): crossing the narrows and
 * the head of tide the eye's height has no jump (the spring that follows the surface carries it over the hand-over), and the surface read is the ribbon's where it owns the water.
 */
const SEED = 20261121;
const WIND = { dirX: 0.6, dirZ: 0.8, speed: 0.3 };

describe("a walker afloat across the ribbon's water", () => {
  it("rides the sea's surface seaward of the narrows and the ribbon's inland of them with no jump in the eye, and a river's level over the head of tide", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const { createRiverSurface } = await import("../../src/game/riverSurface.js");
    const { createFloatView } = await import("../../src/game/floatView.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    const river = createRiverSurface(hooks, SEED);
    // The sea's twin seaward of the narrows: a swell of a few centimetres, as the calm estuary's mouth has.
    const sea = {
      activity: 0.1,
      frame() {},
      at(x: number, _z: number, seconds: number, _ex: number, _ez: number, out: { height: number; slopeX: number; slopeZ: number }) {
        out.height = 0.04 * Math.sin(0.4 * x + seconds);
        out.slopeX = 0.016 * Math.cos(0.4 * x + seconds);
        out.slopeZ = 0;
        return out;
      },
    };
    let crossings = 0;
    for (const k of [0, 1, 2]) {
      const v = hooks.valley(SEED, k);
      const hwy = v.cx + v.sb;
      const view = createFloatView(sea as never, 0, river);
      const point = { height: 0, slopeX: 0, slopeZ: 0 };
      let prev = NaN;
      let worst = 0;
      let ribbonReads = 0;
      let seaReads = 0;
      let seconds = 0;
      // A float along the valley's axis from 120 m seaward of the narrows to 500 m inland of them, at the float's speed.
      for (let x = hwy - 120; x < hwy + 500; x += 1.2 / 60) {
        seconds += 1 / 60;
        const est = hooks.estuary(SEED, k, Math.max(x, hwy));
        const z = (est as { a: number }).a;
        const off = view.step({ afloat: true, x, z, yaw: Math.PI / 2, speed: 1.2, eyeY: 0.3, seconds, dt: 1 / 60, wind: WIND });
        if (river.at(x, z, seconds, WIND, point)) ribbonReads++;
        else seaReads++;
        if (!Number.isNaN(prev)) worst = Math.max(worst, Math.abs(off.dy - prev));
        prev = off.dy;
      }
      // The spring follows the surface across the narrows: no step in the eye's height a frame to the next, beyond the surface's own few millimetres a frame (a direct switch to the other surface would step by its few centimetres).
      expect(worst).toBeLessThan(0.008);
      expect(ribbonReads).toBeGreaterThan(1000);
      expect(seaReads).toBeGreaterThan(1000);
      crossings++;
    }
    expect(crossings).toBe(3);
  }, timeLimit(120_000));

  it("rides a river's own level where it is over the sea's: over the head of tide the ribbon's surface is the river's and the eye follows it", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const { createRiverSurface } = await import("../../src/game/riverSurface.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    const river = createRiverSurface(hooks, SEED);
    const v = hooks.valley(SEED, 0);
    const sh = v.cx + v.sb + v.le;
    const point = { height: 0, slopeX: 0, slopeZ: 0 };
    let last = NaN;
    let worst = 0;
    // Down the river's centre from the head of tide to 1.5 km above it: the surface rises with the river's level, continuous from the sea's.
    for (let s = -300; s < 1500; s += 1) {
      const r = hooks.station(SEED, 0, sh + s);
      if (r === null) continue;
      expect(river.at(sh + s, r.zc, 3, WIND, point)).toBe(true);
      const h = point.height - 0.01;
      if (!Number.isNaN(last)) worst = Math.max(worst, Math.abs(h - last));
      last = h;
    }
    expect(worst).toBeLessThan(0.08);
    expect(last).toBeGreaterThan(0.5);
  }, timeLimit(120_000));
});
