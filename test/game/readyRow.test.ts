import { describe, expect, it } from "vitest";
import { readyRow } from "../../src/game/loadTimes.js";

const base = { ms: 4000, playMs: 3500, netMB: 12.5, files: 9, cached: 2 };
const told = { dlMB: 12.4, heldMB: 3.1, compiles: 17, compileSkipped: false };

describe("the ready row", () => {
  it("adds what the readout showed only when the opening tells it", () => {
    expect(readyRow(base, undefined)).toEqual(base);
    expect(readyRow(base, null)).toEqual(base);
    expect(readyRow(base, told)).toEqual({ ...base, ...told });
  });
});
