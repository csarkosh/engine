import { describe, expect, it } from "vitest";
import { COVERED_UPLOAD_BUDGET_BYTES, UPLOAD_BUDGET_BYTES, createFrameUploads } from "../../../src/game/lite/frameUploads.js";
import { sourceText } from "../../helpers/source.js";

const MIB = 1024 * 1024;

describe("a frame's streamed uploads under a cover", () => {
  it("share a frame up to the cover's larger budget, and to the open one again once it lifts", () => {
    const uploads = createFrameUploads();
    expect(uploads.budget).toBe(UPLOAD_BUDGET_BYTES);
    uploads.stream("instances", 1.5 * MIB);
    expect(uploads.fits(1 * MIB)).toBe(false);
    uploads.widen(true);
    expect(uploads.budget).toBe(COVERED_UPLOAD_BUDGET_BYTES);
    expect(uploads.fits(1 * MIB)).toBe(true);
    expect(uploads.fits(COVERED_UPLOAD_BUDGET_BYTES)).toBe(false);
    uploads.widen(false);
    expect(uploads.fits(1 * MIB)).toBe(false);
  });

  it("a hold waits no frame under the cover where the hand-overs fit together", () => {
    const uploads = createFrameUploads();
    uploads.widen(true);
    uploads.stream("instances", 1.9 * MIB);
    const hold = uploads.hold(1.9 * MIB);
    expect(hold.next().done).toBe(true);
  });

  it("is widened by the renderer only for a frame under a cover with no film playing", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("      uploads.widen(still === true);");
    expect(renderer).not.toContain("uploads.widen(asks");
  });
});
