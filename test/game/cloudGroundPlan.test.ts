import { describe, expect, it } from "vitest";
import {
  CLOUD_GROUND_REBUILD_M, CLOUD_MARCH_FLOOR, cloudDensityNow, cloudFor, cloudGroundDue, cloudGroundPlanStep, cloudMarchSteps, newCloudGroundPlan, type CloudGroundPlan, noCloud,
} from "../../src/game/cloudParams.js";

/**
 * The ground map is read only where the cloud is marched (`atmCloudSteps` above 0.5 gates `atmCloudDepth` in
 * cloudFog.wgsl and farSoft.fragment.wgsl, and `cloudMarchSteps` is 0 at a density of `CLOUD_MARCH_FLOOR` or less), so it is built
 * only on a frame that marches, for the centre the 16 m rule (`cloudGroundDue` on every frame, or the way's path coming or going) chose, with the path and the trail as they stood on the frame that chose it.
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

type Path = { frame: number };
type Trail = { frame: number };
const newPlan = (): CloudGroundPlan<Path, Trail> => newCloudGroundPlan<Path, Trail>();
/** A path record of its own each frame, so which frame's record the plan keeps shows. */
const pathOf = (way: boolean, f: number): Path | null => (way ? { frame: f } : null);

describe("the ground map's plan", () => {
  it("builds only on frames that march, each for the centre the 16 m rule had chosen at that frame, and has that map on every such frame", () => {
    // The 16 m rule, on every frame: the centres a map is built at when every frame draws mist.
    let at: { x: number; z: number } | null = null;
    let wayBuilt = false;
    const plan = newPlan();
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
      const build = cloudGroundPlanStep(plan, x, z, pathOf(way, f), () => ({ frame: f }), misty);
      if (build) {
        newBuilds++;
        expect(misty).toBe(true);
        builtFor = { x: (plan.at as { x: number }).x, z: (plan.at as { z: number }).z, way: plan.way };
      }
      if (plan.at !== before) expect(plan.at).toEqual({ x, z });
      if (misty) {
        mistyFrames++;
        // The map this frame draws is the one the 16 m rule gives it: same centre, same path state.
        expect(builtFor).toEqual({ x: (at as { x: number }).x, z: (at as { z: number }).z, way: wayBuilt });
      }
    }
    expect(mistyFrames).toBeGreaterThan(1500);
    expect(oldBuilds).toBeGreaterThan(newBuilds);
    // Mist for two stretches only: its builds are far fewer than a build every 16 m of a 4,500 m day.
    expect(oldBuilds).toBeGreaterThan(Math.floor(4000 / FPS * SPEED / CLOUD_GROUND_REBUILD_M) - 5);
  });

  it("builds nothing while there is no mist, however far the eye goes, and builds once the mist begins, at the centre of the 16 m rule", () => {
    const plan = newPlan();
    for (let f = 0; f < 600; f++) expect(cloudGroundPlanStep(plan, f * 0.5, 0, null, () => ({ frame: f }), false)).toBe(false);
    expect(plan.builtAt).toBeNull();
    // The rule's centre is the eye's place at the last 16 m step it took, not the eye.
    const centre = plan.at;
    expect(centre).not.toBeNull();
    expect(Math.hypot(299.5 - (centre as { x: number }).x, 0)).toBeLessThanOrEqual(CLOUD_GROUND_REBUILD_M);
    expect(cloudGroundPlanStep(plan, 300, 0, null, () => ({ frame: 600 }), true)).toBe(true);
    expect(plan.builtAt).toBe(centre);
    expect(cloudGroundPlanStep(plan, 300.1, 0, null, () => ({ frame: 601 }), true)).toBe(false);
  });

  it("the way's path changing while there is no mist is the rule's too: the first misty frame has the centre, the way and the path and trail the rule chose", () => {
    // Eye walking 0.5 m a frame; a path stands for frames 100 to 249 and again from 330; no mist until frame 400.
    const wayAt = (f: number): boolean => (f >= 100 && f < 250) || f >= 330;
    const plan = newPlan();
    let at: { x: number; z: number } | null = null;
    let wayHeld = false;
    let chosen = -1;
    let trailAsked = 0;
    let chosenCount = 0;
    for (let f = 0; f < 401; f++) {
      const x = f * 0.5;
      const z = 3;
      const due = cloudGroundDue(at, x, z) || wayAt(f) !== wayHeld;
      if (due) {
        at = { x, z };
        wayHeld = wayAt(f);
        chosen = f;
        chosenCount++;
      }
      const build = cloudGroundPlanStep(plan, x, z, pathOf(wayAt(f), f), () => {
        trailAsked++;
        return { frame: f };
      }, f === 400);
      expect(build).toBe(f === 400);
    }
    // The way came and went three times before the mist; the trail's distance was asked once at each centre chosen, and no other time.
    expect(chosenCount).toBeGreaterThan(5);
    expect(trailAsked).toBe(chosenCount);
    expect(plan.at).toEqual(at);
    expect(plan.way).toBe(wayHeld);
    expect(wayHeld).toBe(true);
    expect(plan.over).toEqual({ frame: chosen });
    expect(plan.trailAt).toEqual({ frame: chosen });
    expect(plan.builtAt).toBe(plan.at);
    // A frame later, the same path standing and the eye near, nothing is built and nothing is asked again.
    expect(cloudGroundPlanStep(plan, 200.1, 3, { frame: 401 }, () => { throw new Error("asked"); }, true)).toBe(false);
    expect(plan.over).toEqual({ frame: chosen });
  });

  it("a path gone while there is no mist builds, on the first misty frame, over the trail the rule chose, not over the path of the frames before", () => {
    const plan = newPlan();
    const trail: Trail = { frame: 77 };
    cloudGroundPlanStep(plan, 0, 0, { frame: 1 }, () => trail, false);
    expect(plan.over).toEqual({ frame: 1 });
    // The path goes at frame 5, the eye where it was: the centre is chosen again, over no path.
    cloudGroundPlanStep(plan, 0.1, 0, null, () => trail, false);
    expect(plan.over).toBeNull();
    expect(plan.trailAt).toBe(trail);
    expect(plan.way).toBe(false);
    expect(cloudGroundPlanStep(plan, 0.2, 0, null, () => trail, true)).toBe(true);
    expect(plan.over).toBeNull();
    expect(plan.builtAt).toBe(plan.at);
  });

  it("the density that marches is the one the frame draws with: held by the console, or the night's by how far the mist is in", () => {
    expect(mistyAt(cloudDensityNow(null, 0, 0, 0, 1))).toBe(false);
    expect(mistyAt(cloudDensityNow(null, 1, 0, 0, 0))).toBe(false);
    expect(mistyAt(cloudDensityNow(null, 1, 0, 0, 1))).toBe(true);
    expect(mistyAt(cloudDensityNow(0.5, 0, 0, 0, 0))).toBe(true);
    expect(mistyAt(cloudDensityNow(0, 1, 1, 1, 1))).toBe(false);
  });
});
