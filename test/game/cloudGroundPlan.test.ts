import { describe, expect, it } from "vitest";
import {
  CLOUD_GROUND_REBUILD_M, CLOUD_MARCH_FLOOR, cloudDensityNow, cloudFor, cloudGroundDue, cloudGroundPlanStep, cloudMarchSteps, newCloudGroundPlan, noCloud,
} from "../../src/game/cloudParams.js";

/**
 * The ground map is read only where the cloud is marched (`atmCloudSteps` above 0.5 gates `atmCloudDepth` in
 * cloudFog.wgsl and farSoft.fragment.wgsl, and `cloudMarchSteps` is 0 at a density of `CLOUD_MARCH_FLOOR` or less), so it is built
 * only on a frame that marches, for the centre the old rule (`cloudGroundDue`, at every frame, as the way's path changes) chose.
 */

const FPS = 60;
const SPEED = 30;
const STEPS = 12;

/** A scripted day: 30 m/s along x, with a turn; density 0, rising, falling to 0 (and a stretch at the floor), rising again; a path for a while. */
function frame(f: number): { x: number; z: number; way: boolean; density: number } {
  const t = f / FPS;
  const x = f < 2400 ? SPEED * t : SPEED * (2400 / FPS);
  const z = f < 2400 ? 0 : SPEED * ((f - 2400) / FPS);
  const bump = (a: number, b: number, c: number): number => (f < a || f > c ? 0 : f < b ? (f - a) / (b - a) : (c - f) / (c - b));
  let density = 0.3 * bump(600, 900, 1500) + 0.7 * bump(2600, 3000, 3600);
  if (f >= 1500 && f < 1700) density = CLOUD_MARCH_FLOOR; // at the floor: not marched
  if (f >= 4000 && f < 4100) density = 0.0021;
  return { x, z, way: (f >= 700 && f < 1000) || (f >= 3100 && f < 3300), density };
}

function mistyAt(density: number): boolean {
  return cloudMarchSteps(cloudFor(noCloud(), density, STEPS, 0, 0, { r: 0, g: 0, b: 0 })) > 0;
}

describe("the ground map's plan", () => {
  it("builds only on frames that march, each for the centre the old rule had chosen at that frame, and has that map on every such frame", () => {
    // Today's rule: a build whenever due or the way changes, every frame (the centres a map would be built at).
    let at: { x: number; z: number } | null = null;
    let wayBuilt = false;
    const plan = newCloudGroundPlan();
    let builtFor: { x: number; z: number; way: boolean } | null = null;
    let oldBuilds = 0;
    let newBuilds = 0;
    let mistyFrames = 0;
    for (let f = 0; f < 5000; f++) {
      const { x, z, way, density } = frame(f);
      if (cloudGroundDue(at, x, z) || way !== wayBuilt) {
        at = { x, z };
        wayBuilt = way;
        oldBuilds++;
      }
      const misty = mistyAt(density);
      const before = plan.at;
      const build = cloudGroundPlanStep(plan, x, z, way, misty);
      if (build) {
        newBuilds++;
        expect(misty).toBe(true);
        builtFor = { x: (plan.at as { x: number }).x, z: (plan.at as { z: number }).z, way: plan.way };
      }
      if (plan.at !== before) expect(plan.at).toEqual({ x, z });
      if (misty) {
        mistyFrames++;
        // The map this frame draws is the one the old rule would have given it: same centre, same path state.
        expect(builtFor).toEqual({ x: (at as { x: number }).x, z: (at as { z: number }).z, way: wayBuilt });
      }
    }
    expect(mistyFrames).toBeGreaterThan(1500);
    expect(oldBuilds).toBeGreaterThan(newBuilds);
    // Mist for two stretches only: its builds are far fewer than a build every 16 m of a 4,500 m day.
    expect(oldBuilds).toBeGreaterThan(Math.floor(4000 / FPS * SPEED / CLOUD_GROUND_REBUILD_M) - 5);
  });

  it("builds nothing while there is no mist, however far the eye goes, and builds once the mist begins, at the centre of the old rule", () => {
    const plan = newCloudGroundPlan();
    for (let f = 0; f < 600; f++) expect(cloudGroundPlanStep(plan, f * 0.5, 0, false, false)).toBe(false);
    expect(plan.builtAt).toBeNull();
    // The old rule's centre is the last 16 m step it took, not the eye.
    const centre = plan.at;
    expect(centre).not.toBeNull();
    expect(Math.hypot(299.5 - (centre as { x: number }).x, 0)).toBeLessThanOrEqual(CLOUD_GROUND_REBUILD_M);
    expect(cloudGroundPlanStep(plan, 300, 0, false, true)).toBe(true);
    expect(plan.builtAt).toBe(centre);
    expect(cloudGroundPlanStep(plan, 300.1, 0, false, true)).toBe(false);
  });

  it("the density that marches is the one the frame draws with: held by the console, or the night's by how far the mist is in", () => {
    expect(mistyAt(cloudDensityNow(null, 0, 0, 0, 1))).toBe(false);
    expect(mistyAt(cloudDensityNow(null, 1, 0, 0, 0))).toBe(false);
    expect(mistyAt(cloudDensityNow(null, 1, 0, 0, 1))).toBe(true);
    expect(mistyAt(cloudDensityNow(0.5, 0, 0, 0, 0))).toBe(true);
    expect(mistyAt(cloudDensityNow(0, 1, 1, 1, 1))).toBe(false);
  });
});
