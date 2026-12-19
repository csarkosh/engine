import { describe, expect, it } from "vitest";
import { MoveButton } from "../../src/sim/core.js";
import { createPadSource, joinSources, Pad, PAD_TUNING, stick, type PadFrame } from "../../src/game/gamepad.js";
import { createRepeat, nextIndex, REPEAT, stepOption, wayOf } from "../../src/game/padMenu.js";

const INTERACT = 1 << 6;

function frame(axes: number[] = [0, 0, 0, 0], held: number[] = []): PadFrame {
  const down = Array.from({ length: 17 }, (_, i) => held.includes(i));
  return { id: "test pad", mapping: "standard", axes, down };
}

function rig() {
  let now: PadFrame | null = frame();
  const keys: string[] = [];
  const pad = createPadSource({
    actions: { interact: INTERACT },
    read: () => now,
    sendKey: (code, _key, down, shift) => keys.push(`${down ? "+" : "-"}${code}${shift ? "^" : ""}`),
  });
  return { pad, keys, set: (f: PadFrame | null) => { now = f; } };
}

describe("a controller as a source of play input", () => {
  it("takes a round dead zone out of a stick and stretches the rest", () => {
    expect(stick(0.1, 0.1, 0.18).size).toBe(0);
    expect(stick(1, 0, 0.18)).toEqual({ x: 1, y: 0, size: 1 });
    const half = stick(0.59, 0, 0.18);
    expect(half.x).toBeCloseTo(0.5, 5);
  });

  it("moves with the left stick, forward being up, and turns with the right by the time passed", () => {
    const { pad, set } = rig();
    pad.tick(0, true);
    set(frame([1, -1, 1, 1]));
    pad.tick(20, true);
    expect(pad.moveX).toBeGreaterThan(0.6);
    expect(pad.moveZ).toBeGreaterThan(0.6);
    const look = pad.takeLook();
    // A full push along the diagonal: both rates scaled by 1/sqrt 2, over 20 ms.
    expect(look.yaw).toBeCloseTo(PAD_TUNING.yawRate * Math.SQRT1_2 * 0.02, 5);
    expect(look.pitch).toBeCloseTo(PAD_TUNING.pitchRate * Math.SQRT1_2 * 0.02, 5);
    expect(pad.takeLook()).toEqual({ yaw: 0, pitch: 0 });
  });

  it("never turns by more than one capped step after a stalled frame", () => {
    const { pad, set } = rig();
    pad.tick(0, true);
    set(frame([0, 0, 1, 0]));
    pad.tick(5000, true);
    expect(pad.takeLook().yaw).toBeCloseTo(PAD_TUNING.yawRate * (PAD_TUNING.maxStepMs / 1000), 5);
  });

  it("reads nothing while play does not have the controls, but knows the controller was used", () => {
    const { pad, keys, set } = rig();
    set(frame([1, 0, 1, 0], [Pad.South, Pad.R2]));
    pad.tick(0, false);
    pad.tick(16, false);
    expect(pad.moveX).toBe(0);
    expect(pad.takeLook()).toEqual({ yaw: 0, pitch: 0 });
    expect(pad.takeButtons()).toBe(0);
    expect(keys).toEqual([]);
    expect(pad.used).toBe(true);
  });

  it("does not take the Cross that pressed Resume for a jump: a button counts once it has been let go", () => {
    const { pad, keys, set } = rig();
    set(frame([0, 0, 0, 0], [Pad.South]));
    pad.tick(0, false);
    pad.tick(16, true);
    pad.tick(32, true);
    expect(keys).toEqual([]);
    set(frame());
    pad.tick(48, true);
    set(frame([0, 0, 0, 0], [Pad.South]));
    pad.tick(64, true);
    expect(keys).toEqual(["+Space"]);
    set(frame());
    pad.tick(80, true);
    expect(keys).toEqual(["+Space", "-Space"]);
  });

  it("sends the keys the games read themselves, and the interaction as its bit", () => {
    const { pad, keys, set } = rig();
    pad.tick(0, true);
    set(frame([0, 0, 0, 0], [Pad.East, Pad.North, Pad.R2]));
    pad.tick(16, true);
    expect(keys).toEqual(["+KeyC", "+KeyF"]);
    expect(pad.takeButtons()).toBe(INTERACT);
    set(frame([0, 0, 0, 0], [Pad.West]));
    pad.tick(32, true);
    expect(keys).toEqual(["+KeyC", "+KeyF", "-KeyC", "-KeyF"]);
    expect(pad.takeButtons()).toBe(INTERACT);
  });

  it("sprints from a press of the left stick until the stick comes back to rest", () => {
    const { pad, keys, set } = rig();
    pad.tick(0, true);
    set(frame([0, -1, 0, 0], [Pad.L3]));
    pad.tick(16, true);
    expect(pad.sprinting).toBe(true);
    expect(pad.takeButtons() & MoveButton.Sprint).toBe(MoveButton.Sprint);
    set(frame([0, -1, 0, 0]));
    pad.tick(32, true);
    expect(pad.sprinting).toBe(true);
    set(frame());
    pad.tick(48, true);
    expect(pad.sprinting).toBe(false);
    expect(keys).toEqual(["+ShiftLeft^", "-ShiftLeft"]);
  });

  it("says Options once, and lets every key go when play loses the controls", () => {
    const { pad, keys, set } = rig();
    pad.tick(0, true);
    set(frame([0, 0, 0, 0], [Pad.Options, Pad.East]));
    expect(pad.tick(16, true).pause).toBe(true);
    expect(pad.tick(32, true).pause).toBe(false);
    pad.tick(48, false);
    expect(keys).toEqual(["+KeyC", "-KeyC"]);
  });

  it("is quiet with no controller", () => {
    const { pad, set } = rig();
    set(null);
    expect(pad.tick(0, true)).toEqual({ pause: false, share: false });
    expect(pad.used).toBe(false);
  });

  it("joins two sources: axes added and held, looks added, buttons joined", () => {
    const a = { moveX: 0.8, moveZ: 0, sprinting: false, takeLook: () => ({ yaw: 1, pitch: 0 }), takeButtons: () => 1 };
    const b = { moveX: 0.8, moveZ: -0.5, sprinting: true, takeLook: () => ({ yaw: 0.5, pitch: 2 }), takeButtons: () => 4 };
    const both = joinSources(a, b);
    expect(both.moveX).toBe(1);
    expect(both.moveZ).toBe(-0.5);
    expect(both.sprinting).toBe(true);
    expect(both.takeLook()).toEqual({ yaw: 1.5, pitch: 2 });
    expect(both.takeButtons()).toBe(5);
  });
});

describe("a controller in the menus", () => {
  const box = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 30 });

  it("moves to the nearest control the way pressed, keeping to its column", () => {
    const from = box(100, 100);
    const rects = [box(100, 160), box(260, 140), box(100, 40), box(100, 400)];
    expect(nextIndex(rects, from, "down")).toBe(0);
    expect(nextIndex(rects, from, "up")).toBe(2);
    expect(nextIndex(rects, from, "right")).toBe(1);
    expect(nextIndex(rects, from, "left")).toBe(-1);
  });

  it("reads the D-pad first, then a stick pushed most of the way", () => {
    expect(wayOf(frame([0, 0, 0, 0], [Pad.Down]))).toBe("down");
    expect(wayOf(frame([0.9, 0.1, 0, 0]))).toBe("right");
    expect(wayOf(frame([0, -0.9, 0, 0]))).toBe("up");
    expect(wayOf(frame([0.3, 0.3, 0, 0]))).toBe(null);
  });

  it("walks a select's list one option at a time, over what cannot be chosen, and stops at its ends", () => {
    const disabled = [false, true, false, false];
    expect(stepOption(disabled, 0, 1)).toBe(2);
    expect(stepOption(disabled, 2, -1)).toBe(0);
    expect(stepOption(disabled, 0, -1)).toBe(0);
    expect(stepOption(disabled, 3, 1)).toBe(3);
    expect(stepOption([false, false, true], 1, 1)).toBe(1);
  });

  it("repeats a held direction after a wait, then steadily", () => {
    const repeat = createRepeat();
    expect(repeat("down", 0)).toBe("down");
    expect(repeat("down", 100)).toBe(null);
    expect(repeat("down", REPEAT.FIRST_MS)).toBe("down");
    expect(repeat("down", REPEAT.FIRST_MS + 10)).toBe(null);
    expect(repeat("down", REPEAT.FIRST_MS + REPEAT.NEXT_MS)).toBe("down");
    expect(repeat(null, 0)).toBe(null);
    expect(repeat("down", 2000)).toBe("down");
  });
});
