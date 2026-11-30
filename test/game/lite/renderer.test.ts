import { describe, expect, it } from "vitest";
import { sourceText } from "../../helpers/source.js";

describe("the hike's renderer on Babylon Lite, before its engine stands", () => {
  it("says nothing of the lake's life until a frame of its own has stepped it: the silent sound, which the hike's audio fades the old renderer's hums out by: the engine's half", () => {
    const text = sourceText("game/lite/renderer.ts");
    expect(text).toContain("      return heardLife !== null && waterLifeStepped ? heardLife.sound() : SILENT_WATER_LIFE;");
    expect(text).toContain("  let waterLifeStepped = false;");
    // Stepped in one place, by a frame that drew a lake's life; a frame that did not takes the word back.
    expect([...text.matchAll(/\bwaterLifeStepped = true;/g)].length).toBe(1);
    expect([...text.matchAll(/\bwaterLifeStepped = false;/g)].length).toBe(2);
  });

  it("says nothing of the surf until a frame of its own has stepped the sea: silence, never the last frame's record again: the engine's half", () => {
    const text = sourceText("game/lite/renderer.ts");
    expect(text).toContain("      return surfStepped ? surf : SILENT_SURF_SOUND;");
    // Stepped in one place, by a frame that stepped the sea's edge; every frame takes the word back first.
    expect([...text.matchAll(/\bsurfStepped = true;/g)].length).toBe(1);
    expect([...text.matchAll(/\bsurfStepped = false;/g)].length).toBe(2);
  });

  it("runs its sync jobs on the job clock alone, performance.now when none is given, whatever its own clock is", () => {
    const text = sourceText("game/lite/renderer.ts");
    expect(text).toContain("  const jobs = createSyncJobs(jobClockOf(options));");
    expect(text).not.toContain("createSyncJobs(clock)");
    expect(text).toContain("  const clock = options.clock ?? (() => performance.now());");
  });

  it("counts a rebuild job still pending, one waiting on its worker too, and a cover map owed a draw, as streaming: a film's settle waits for them", () => {
    const text = sourceText("game/lite/renderer.ts");
    expect(text).toContain("      return uploads.last.streamed > 0 || uploads.last.held > 0 || jobs.busy() || standing?.rainMap?.owed === true;");
  });

  it("counts the sea's loop and the forest's impostor bakes apart from the waiting items: play's loading and governor read those, a film's settle reads both", () => {
    const text = sourceText("game/lite/renderer.ts");
    expect(text).toContain("      return (standing?.forest?.baking() ?? 0) + (standing?.sea?.loopPending === true ? 1 : 0);");
    const waiting = text.slice(text.indexOf("    waitingItems() {"), text.indexOf("    baking() {"));
    expect(waiting).not.toContain("baking");
    expect(waiting).not.toContain("loopPending");
    expect(sourceText("game/film/filmDriver.ts")).toContain("view.waitingItems() > 0 || view.baking() > 0 || view.streaming()");
  });

  it("tells a film when the GPU has done its draws, and a film's stills and frames wait for it: play's loop never does", () => {
    const text = sourceText("game/lite/renderer.ts");
    expect(text).toContain("      return standing === null ? Promise.resolve() : waitForGpuIdle(standing.engine);");
    // Asked for in one place: the film's driver, from the session's start (`app.ts`), where its stills wait for it too.
    expect([...text.matchAll(/waitForGpuIdle\(/g)].length).toBe(1);
    const app = sourceText("app.ts");
    expect(app).toContain("      gpuDone: () => renderer.gpuDone(),");
    expect(app).toContain("    while (!done && !disposed && !broken) await at.still();");
    expect([...app.matchAll(/gpuDone\(\)/g)].length).toBe(1);
  });
});
