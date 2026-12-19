import { afterEach, describe, expect, it } from "vitest";
import { inputDevice, keyLabel, onInputDevice, padGlyph, padStyle, padStyleOf, useKeys, usePad } from "../../src/game/inputDevice.js";

const DUALSENSE = "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)";
const XBOX = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)";

afterEach(() => useKeys());

describe("the device in use, and what a key's cap reads on it", () => {
  it("tells a PlayStation controller by its name or its vendor, and takes any other for an Xbox one", () => {
    expect(padStyleOf(DUALSENSE)).toBe("playstation");
    expect(padStyleOf("054c-0ce6-Wireless Controller")).toBe("playstation");
    expect(padStyleOf(XBOX)).toBe("xbox");
    expect(padStyleOf("")).toBe("xbox");
  });

  it("reads a key as itself for a keyboard", () => {
    expect(inputDevice()).toBe("keys");
    for (const key of ["C", "Shift", "Esc", "M"]) expect(keyLabel(key)).toBe(key);
  });

  it("reads a key as the controller's button while a controller is in use, in the controller's style", () => {
    usePad(DUALSENSE);
    expect(inputDevice()).toBe("pad");
    expect(padStyle()).toBe("playstation");
    expect(keyLabel("C")).toBe("\u25CB");
    expect(keyLabel("Space")).toBe("\u2715");
    expect(keyLabel("Shift")).toBe("L3");
    expect(keyLabel("Click")).toBe("R2");
    usePad(XBOX);
    expect(keyLabel("C")).toBe("B");
    expect(keyLabel("Shift")).toBe("LS");
    expect(keyLabel("Click")).toBe("RT");
  });

  it("reads a key with no button as nothing, so its cap is not shown", () => {
    usePad(DUALSENSE);
    expect(keyLabel("M")).toBe("");
    expect(padGlyph("M")).toBeNull();
  });

  it("tells its listeners when the device or the controller's style changes, and not otherwise", () => {
    let told = 0;
    const off = onInputDevice(() => told++);
    usePad(DUALSENSE);
    usePad(DUALSENSE);
    expect(told).toBe(1);
    usePad(XBOX);
    expect(told).toBe(2);
    useKeys();
    useKeys();
    expect(told).toBe(3);
    off();
    usePad(DUALSENSE);
    expect(told).toBe(3);
  });
});
