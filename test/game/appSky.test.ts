import { describe, it, expect } from "vitest";
import { sourceText } from "../helpers/source.js";

/**
 * `app.ts` builds the peer-to-peer networking and a WebGPU renderer, so nothing
 * here can start a hike under Node: the sky's wiring is read from the source, as
 * `wildlifeAudio.test.ts` reads the audio's.
 */
const src = sourceText("app.ts");

describe("the hike's sky", () => {
  it("makes one source for the hike's life, from the hour the script starts it at", () => {
    expect(src.match(/\bstartSkySource\(/g)).toHaveLength(1);
    expect(src).toContain('  const timeEntry = lastEntry(view, "time");');
    expect(src).toContain('  const startHour = typeof timeValue === "number" ? timeValue : look.hour;');
    expect(src).toContain("  const skySource = startSkySource(sunAltitudeDeg(startHour));");
  });

  it("stops it with a start that throws, and on dispose after the renderer", () => {
    expect(src).toContain("  made(() => skySource.dispose());");
    const dispose = src.slice(src.lastIndexOf("    dispose() {\n      disposed = true;"));
    expect(dispose.indexOf("renderer.dispose();")).toBeGreaterThan(0);
    expect(dispose.indexOf("skySource.dispose();")).toBeGreaterThan(dispose.indexOf("renderer.dispose();"));
  });

  it("hands its table to every renderer it builds: the first, and a swap's", () => {
    // Through the one way the page has to a renderer, the game's maker (`game.renderer`, Day Hike's `createHikeRenderer`:
    // `hikeGame.test.ts`), which hands it over as the hike holds it.
    expect(src.match(/\bgame\.renderer\(/g)).toHaveLength(2);
    expect(src).not.toMatch(/\bcreateHikeRenderer\(/);
    expect(src).not.toMatch(/\bcreateRenderer\(/);
    expect(src).toContain(
      // The first renderer is also told where the hike starts (`start`), so its first terrain and water are built
      // there, handed what the world's worker sampled there (`prepared`, taken once), and given the loader of first
      // builds a start under a film has (`firstBuilds`). Every renderer is given the game's look (`look`, `gameLook.ts`)
      // and the session's client of the world's worker for its rock faces (`patchWork`) and its client for the rings (`ringWork`), its client for the clutter (`clutterWork`) and the read of the workers (`worldRead`), the same ones to each in turn.
      // The first alone may start on the device the session before kept for it (`usesKeptDevice`, `keptDevice.ts`).
      "game.renderer(next, level, forest, { tier: at, look, deferClipmap: options.deferClipmap, start, prepared: options.takePrepared?.() ?? null, patchWork: options.patchWork, ringWork: options.ringWork, clutterWork: options.clutterWork, worldRead: options.worldRead, firstBuilds, skyTable: skySource.table, gpuTime: parseGpuTime(location.search), paced: isMobile(navigator), usesKeptDevice: true, ...(options.film ? { clock: sessionClock, jobClock: sessionClock } : {}) }),",
    );
    expect(src).toContain(
      "build: (next, target) => game.renderer(next, level, forest, { tier: target, look, patchWork: options.patchWork, ringWork: options.ringWork, clutterWork: options.clutterWork, worldRead: options.worldRead, skyTable: skySource.table, gpuTime: parseGpuTime(location.search), paced: isMobile(navigator), ...(options.film ? { clock: sessionClock, jobClock: sessionClock } : {}) }),",
    );
  });

  it("moves the hour and the weather in one apply, in the escalation's sync and in a swap's restore: the engine's half", () => {
    const restore = src.slice(src.indexOf("  function restoreView(r: R): void {"), src.indexOf("  const swapBindings: SwapBindings<R> = {"));
    expect(restore).toContain("    r.setView(appliedHour, appliedWeather);");
    expect(restore).not.toMatch(/r\.set(?:Hour|Weather)\(/);
  });

  it("starts the loop, and so shows the world, only once the clipmap stands and the sky's first slices are in, on either start", () => {
    expect(src).toContain(
      "  const skyHeld = whenStandingSkyHeld(() => renderer, nextSwap);\n",
    );
    expect(src).toContain(
      "  const firstBuild = Promise.all([clipmapBuilt, skyHeld]).then(() => {\n    // A film draws when its recorder asks (`GameHandle.film`), never on the page's frames.\n    if (!disposed && !broken && renderer === built && !options.film) {\n      built.runLoop(loop);\n      readyMarks.mark(\"loopStarted\");\n    }\n  });",
    );
    // A swap meanwhile hands the wait to the renderer it builds: it is told, once, as the renderer changes.
    expect(src).toContain("      renderer = got.renderer;\n      for (const tell of swapListeners) tell();\n      swapListeners.clear();");
    expect(src.match(/\brenderer = got\.renderer;/g)).toHaveLength(1);
    // The first build's, and the governor's restart after it times the idle
    // frames; a swap's own runs in `rendererSwap.ts`.
    expect(src.match(/\.runLoop\(loop\)/g)).toHaveLength(2);
    expect(src).toContain("  const ready = firstBuild.then(() =>");
  });
});
