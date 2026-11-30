import { describe, expect, it } from "vitest";
import { TICK_DT } from "@csarkosh/engine/sim/constants";
import { driveMove, makePath, paceOn, placeAt, valleysOn, type Placed } from "../src/measure.js";

/** The drive's place along a route is a pure function of the seconds since the world's first tick: constant speed, held at the start, ended at the route's length, facing along it. */
const route = { pts: [[0, 0], [0, 100], [100, 100], [100, 300]] as [number, number][], y: "ground" as const, eye: 1.25, length: 0 };
const path = makePath(route);
const out = (): Placed => ({ s: 0, phase: "settle", x: 0, z: 0, yaw: 0 });

describe("the drive", () => {
  it("measures the route along its points", () => {
    expect(path.length).toBe(400);
  });

  it("holds at the start for the wait, then moves at the speed asked, exactly, tick by tick", () => {
    const p = out();
    placeAt(path, 30, 5, 3, p);
    expect(p).toMatchObject({ s: 0, phase: "settle", x: 0, z: 0 });
    placeAt(path, 30, 5, 5 + 2, p);
    expect(p.s).toBe(60);
    expect(p.phase).toBe("walk");
    expect(p.z).toBe(60);
    expect(p.yaw).toBeCloseTo(0, 12);
    // One tick moves the camera by speed times the tick: 30 m/s is 30 * TICK_DT m a step.
    const a = out();
    const b = out();
    placeAt(path, 30, 0, 1, a);
    placeAt(path, 30, 0, 1 + TICK_DT, b);
    expect(b.s - a.s).toBeCloseTo(30 * TICK_DT, 9);
  });

  it("turns with the route and faces along it", () => {
    const p = out();
    // At 80 m the look 30 m ahead is on the corner's far side: it faces between north and east.
    placeAt(path, 10, 0, 8, p);
    expect(p.yaw).toBeGreaterThan(0);
    expect(p.yaw).toBeLessThan(Math.PI / 2);
    // On the east stretch it faces east (+x), yaw pi/2.
    placeAt(path, 10, 0, 12, p);
    expect(p.x).toBeCloseTo(20, 9);
    expect(p.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it("ends at the route's end, facing the way the last stretch ran", () => {
    const p = out();
    placeAt(path, 30, 0, 1000, p);
    expect(p.phase).toBe("end");
    expect(p.s).toBe(400);
    expect(p.x).toBe(100);
    expect(p.z).toBe(300);
    expect(p.yaw).toBeCloseTo(0, 12);
  });

  it("declines to move anyone, and the valleys switch is off, where the query asks for neither", () => {
    expect(valleysOn()).toBe(false);
    expect(paceOn()).toBe(false);
    expect(driveMove({} as never, {} as never, {} as never)).toBe(false);
  });
});
