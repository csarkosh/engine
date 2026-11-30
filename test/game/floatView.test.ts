import { describe, expect, it } from "vitest";
import {
  BOB_PERIOD, BOB_ROLL, BOB_Y, BOB_Y2, EASE_S, EYE_CLEARANCE, FOLLOW_S, TILT_MAX, bobShare, createFloatView, floatBody, type FloatFrame,
} from "../../src/game/floatView.js";
import type { SeaSurface, SurfacePoint } from "../../src/game/seaSurface.js";

const LEVEL = 0;
const EYE = LEVEL + 0.3;

/** A stand-in sea: a wave of `amp` metres and `period` s along x, its slope the wave's own. */
function wave(amp: number, period: number, activity: number): SeaSurface {
  const k = 0.1;
  return {
    frame() {},
    activity,
    at(x, _z, seconds, _ex, _ez, out: SurfacePoint) {
      const w = (2 * Math.PI) / period;
      out.height = LEVEL + amp * Math.sin(k * x - w * seconds);
      out.slopeX = amp * k * Math.cos(k * x - w * seconds);
      out.slopeZ = 0;
      return out;
    },
  };
}

const frame = (over: Partial<FloatFrame>): FloatFrame => ({ afloat: true, x: 0, z: 0, yaw: Math.PI / 2, speed: 0, eyeY: EYE, seconds: 0, dt: 1 / 60, ...over });

describe("the view of a walker afloat", () => {
  it("eases in over EASE_S and out again", () => {
    const view = createFloatView(wave(0, 8, 0), LEVEL);
    let t = 0;
    for (; t < EASE_S / 2; t += 1 / 60) view.step(frame({ seconds: t }));
    expect(view.weight).toBeGreaterThan(0.4);
    expect(view.weight).toBeLessThan(0.6);
    for (; t < EASE_S + 0.1; t += 1 / 60) view.step(frame({ seconds: t }));
    expect(view.weight).toBe(1);
    for (let i = 0; i < 60; i++) view.step(frame({ afloat: false, seconds: t + i / 60 }));
    expect(view.weight).toBe(0);
    expect(view.step(frame({ afloat: false }))).toEqual({ dy: 0, pitch: 0, roll: 0 });
  });

  it("is the gentle bob on the calmest sea: 6 cm at a 2.4 s period, a roll under 0.6 degrees, and never a loop", () => {
    const view = createFloatView(wave(0, 8, 0), LEVEL);
    let top = 0;
    let rollTop = 0;
    const seen: number[] = [];
    for (let i = 0; i < 60 * 120; i++) {
      const o = view.step(frame({ seconds: i / 60 }));
      if (i > 60) {
        top = Math.max(top, Math.abs(o.dy));
        rollTop = Math.max(rollTop, Math.abs(o.roll));
      }
      if (i % 60 === 0) seen.push(Math.round(o.dy * 1e4));
    }
    expect(top).toBeLessThanOrEqual(BOB_Y + BOB_Y2 + 1e-9);
    expect(top).toBeGreaterThan(0.04);
    expect(rollTop).toBeLessThanOrEqual(BOB_ROLL + 1e-9);
    expect(rollTop).toBeGreaterThan(0.005);
    expect(BOB_PERIOD).toBe(2.4);
    // No visible repeat: the second wave's period is no rational partner of the first within two minutes.
    expect(new Set(seen).size).toBeGreaterThan(100);
  });

  it("rides the waves of a strong sea, the eye always over the drawn surface, smoothly", () => {
    const sea = wave(2.2, 9, 4);
    const view = createFloatView(sea, LEVEL);
    const out = { height: 0, slopeX: 0, slopeZ: 0 };
    let prev = 0;
    let step = 0;
    let lowest = Infinity;
    let rose = -Infinity;
    for (let i = 0; i < 60 * 90; i++) {
      const t = i / 60;
      const o = view.step(frame({ seconds: t, x: 3 }));
      const eye = EYE + o.dy;
      sea.at(3, 0, t, 3, 0, out);
      if (i > 60) {
        lowest = Math.min(lowest, eye - out.height);
        rose = Math.max(rose, o.dy);
        step = Math.max(step, Math.abs(o.dy - prev));
      }
      prev = o.dy;
      expect(Math.abs(o.pitch)).toBeLessThanOrEqual(TILT_MAX + 1e-12);
      expect(Math.abs(o.roll)).toBeLessThanOrEqual(TILT_MAX + 0.0105 + 1e-12);
    }
    expect(lowest).toBeGreaterThanOrEqual(EYE_CLEARANCE - 1e-9);
    // It rises and falls with the waves: most of their height.
    expect(rose).toBeGreaterThan(1.5);
    expect(step).toBeLessThan(0.08);
    // The bob is mostly gone in a big sea.
    expect(bobShare(4)).toBe(0);
    expect(bobShare(0.3)).toBe(1);
  });

  it("follows a step of the surface as a critically damped spring of FOLLOW_S", () => {
    let height = 0;
    const sea: SeaSurface = { frame() {}, activity: 9, at: (_x, _z, _s, _a, _b, out) => { out.height = height; out.slopeX = 0; out.slopeZ = 0; return out; } };
    const view = createFloatView(sea, LEVEL);
    for (let i = 0; i < 60; i++) view.step(frame({ seconds: i / 60 }));
    height = 1;
    // The eye is held high so the least clearance does not come into it.
    let o = view.step(frame({ eyeY: 50 }));
    for (let i = 1; i < FOLLOW_S * 60; i++) o = view.step(frame({ eyeY: 50 }));
    // x(t) = 1 − (1 + ωt) e^{−ωt}, ω = 2 / FOLLOW_S, at t = FOLLOW_S.
    expect(o.dy).toBeCloseTo(1 - 3 * Math.exp(-2), 1);
  });

  it("caps the tilt at 3 degrees on a steep face", () => {
    const sea: SeaSurface = { frame() {}, activity: 9, at: (_x, _z, _s, _a, _b, out) => { out.height = 0; out.slopeX = 0.8; out.slopeZ = 0.8; return out; } };
    const view = createFloatView(sea, LEVEL);
    let o = view.step(frame({}));
    for (let i = 0; i < 120; i++) o = view.step(frame({ yaw: 0.3 }));
    expect(Math.abs(o.pitch)).toBeCloseTo(TILT_MAX, 6);
  });

  it("draws a body with its feet a draft under the surface and the same bob", () => {
    const o = { dy: 0, pitch: 0, roll: 0 };
    floatBody({ height: 1.5, slopeX: 0, slopeZ: 0 }, 0, 0, 1.3, o);
    expect(o.dy).toBeCloseTo(1.5 - 1.3 + BOB_Y2 * Math.sin(1.1), 9);
  });
});
