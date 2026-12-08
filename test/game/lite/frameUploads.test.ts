import { describe, expect, it } from "vitest";
import { createCoveredDraw } from "../../../src/game/coveredDraw.js";
import type { FilmFrames } from "../../../src/game/filmFrames.js";
import { COVERED_UPLOAD_BUDGET_BYTES, UPLOAD_BUDGET_BYTES, createFrameUploads } from "../../../src/game/lite/frameUploads.js";
import { createLoadPace } from "../../../src/game/loadPace.js";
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

  it("is the open budget again once the frame closes: the next frame has the larger one only if widened as it begins", () => {
    const uploads = createFrameUploads();
    uploads.widen(true);
    expect(uploads.budget).toBe(COVERED_UPLOAD_BUDGET_BYTES);
    uploads.close();
    expect(uploads.budget).toBe(UPLOAD_BUDGET_BYTES);
    uploads.stream("instances", 1.5 * MIB);
    expect(uploads.fits(1 * MIB)).toBe(false);
  });

  it("is widened by the renderer only at the start of a sync whose frame says a still cover shows, never by a draw", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    const sync = renderer.slice(renderer.indexOf("    sync(state, localId, alpha, frame = "), renderer.indexOf("    listener() {"));
    // Before any hand-over of the frame: the shells' updates and this frame's share of the jobs come after it.
    expect(sync).toContain("      if (disposed) return;\n      // Under a cover with no film playing");
    expect(sync.indexOf("      uploads.widen(frame.still === true);")).toBeGreaterThan(0);
    expect(sync.indexOf("      uploads.widen(frame.still === true);")).toBeLessThan(sync.indexOf("      jobs.run();"));
    expect(renderer.match(/uploads\.widen\(/g)).toHaveLength(1);
    const app = sourceText("app.ts");
    expect(app).toContain("    const still = filmDraw.still();\n    renderer.sync(state, live.localEntityId, accumulator.alpha, { dt, sprinting: input.sprinting, before: eyeBefore, still });");
    expect(app).toContain("renderer.drawFrame(filmDraw.asks());");
  });
});

describe("a frame's upload budget as the cover over the session changes", () => {
  const playing: FilmFrames = { playing: true, missed: 0, clock: 0, fed: true };
  const still: FilmFrames = { playing: false, missed: 0, clock: 0, fed: true };
  const MS = 1000 / 60;

  /**
   * The page's frames in the session's order (`app.ts` `frame`): the sync, which widens the budget by the cover
   * showing as it begins and hands a 1.5 MiB list and then a 1 MiB one over, closing the frame's record; then the
   * draw, due or not by the cover's pace. Each frame's `fits` for the second list says which budget it had.
   */
  function session() {
    const draw = createCoveredDraw();
    const uploads = createFrameUploads();
    let now = 0;
    const draws: boolean[] = [];
    const frame = (): boolean => {
      now += MS;
      uploads.widen(draw.still());
      uploads.stream("instances", 1.5 * MIB);
      const fits = uploads.fits(1 * MIB);
      uploads.close();
      draws.push(draw.due(now));
      return fits;
    };
    return { draw, frame, draws };
  }

  it("syncs the frame after the cover lifts with the open budget, though no draw came since the last covered one", () => {
    const s = session();
    const lift = s.draw.cover(createLoadPace(() => still));
    expect(s.frame()).toBe(true);
    expect(s.frame()).toBe(true);
    lift();
    // The first frame after the cut: its sync is budgeted as play is.
    expect(s.frame()).toBe(false);
    expect(s.frame()).toBe(false);
  });

  it("syncs a film begun under the same cover with the open budget from its first frame, between the cover's slow draws", () => {
    const s = session();
    let film: FilmFrames = still;
    s.draw.cover(createLoadPace(() => film));
    expect(s.frame()).toBe(true);
    film = playing;
    // At the floor's pace the draws are a quarter second apart: none of these frames draws, and none is widened.
    const fits = Array.from({ length: 10 }, () => s.frame());
    expect(fits.every((f) => !f)).toBe(true);
    expect(s.draws.slice(1).every((d) => !d)).toBe(true);
  });
});
