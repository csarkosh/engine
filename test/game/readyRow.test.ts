import { describe, expect, it } from "vitest";
import { readyRow } from "../../src/game/loadTimes.js";

const base = { ms: 4000, playMs: 3500, netMB: 12.5, files: 9, cached: 2 };
const told = { dlBytes: 12_400_000, heldBytes: 3_100_000, compiles: 17, compileSkipped: false };

describe("the ready row", () => {
  it("adds what the readout showed only when the opening tells it", () => {
    expect(readyRow(base, undefined)).toEqual(base);
    expect(readyRow(base, null)).toEqual(base);
    expect(readyRow(base, told)).toEqual({ ...base, ...told });
  });
  it("gives the readout's sizes in whole bytes, beside the session's own megabytes", () => {
    const row = readyRow(base, { ...told, dlBytes: 12_400_000.6, heldBytes: 0.4 });
    expect([row.dlBytes, row.heldBytes]).toEqual([12_400_001, 0]);
    expect(row).not.toHaveProperty("dlMB");
    expect(row).not.toHaveProperty("heldMB");
  });
});
