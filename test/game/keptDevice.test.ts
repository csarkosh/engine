import { describe, expect, it } from "vitest";
import { KEPT_DEVICE, KEPT_MAPS_BUDGET, KEPT_MAPS_BUDGET_LOW, createKeptDevice, deviceKeptRow, keepDeviceRefusal, keptMapsBudget, type DeviceToKeep } from "../../src/game/keptDevice.js";
import { KEPT_FOR_NEXT, createKeptForNext } from "../../src/game/keptForNext.js";
import type { HeldCounts } from "../../src/game/deviceHeld.js";
import type { QualityTier } from "../../src/game/quality.js";
import { hearErrorScopes } from "../../src/game/gpuFaults.js";
import { sourceText } from "../helpers/source.js";

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A device handed over: what was done to it is written down, and its loss is the test's to cause. */
function handed(name: string, tier: QualityTier = "low", leftover: HeldCounts | null = null): {
  kept: DeviceToKeep<string>; log: string[]; lose: () => void;
} {
  const log: string[] = [];
  let lose = (): void => undefined;
  const lost = new Promise<unknown>((resolve) => {
    lose = () => resolve({ reason: "unknown" });
  });
  return {
    kept: {
      device: name, tier, lost, maps: 3, mapsBytes: 1024, leftover,
      destroy: () => log.push(`destroy ${name}`),
      letGo: () => log.push(`letGo ${name}`),
    },
    log,
    lose,
  };
}

describe("the device a session lets go of, kept for the next", () => {
  it("is kept where the game asked and not refused, the device not lost and not handed to the renderer letting go", () => {
    expect(keepDeviceRefusal({ keeping: null, lost: false, handed: false })).toBeNull();
    expect(keepDeviceRefusal({ keeping: "unasked", lost: false, handed: false })).toBe("unasked");
    expect(keepDeviceRefusal({ keeping: "refused", lost: false, handed: false })).toBe("refused");
    expect(keepDeviceRefusal({ keeping: "memory", lost: false, handed: false })).toBe("refused");
    expect(keepDeviceRefusal({ keeping: null, lost: true, handed: false })).toBe("lost");
    // One hand-off only: a renderer handed its device destroys it, asked or not.
    expect(keepDeviceRefusal({ keeping: null, lost: false, handed: true })).toBe("none");
  });

  it("follows the keep's own ask: on, refused, under 4 GB, withdrawn", () => {
    const keep = createKeptForNext();
    keep.sessionStarts();
    expect(keep.why()).toBe("unasked");
    keep.keep(true);
    expect(keep.why()).toBeNull();
    keep.keep(false);
    expect(keep.why()).toBe("unasked");
    keep.refused("refused");
    expect(keep.why()).toBe("refused");
    keep.refused("memory");
    expect(keep.why()).toBe("memory");
    keep.keep(true);
    keep.sessionStarts();
    // A session that starts stops the keeping: its own device is not kept unless it asks again.
    expect(keep.why()).toBe("unasked");
  });

  it("hands the device to the next session's renderer at the same tier, once", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a");
    kept.hold(cold.kept);
    expect(kept.holding).toBe(true);
    kept.sessionStarts(2);
    expect(kept.used()).toEqual({ kept: false, off: null, maps: 3, mapsBytes: 1024, leftover: null });
    expect(kept.claim("low")).toBe("a");
    expect(kept.claim("low")).toBeNull();
    expect(kept.holding).toBe(false);
    expect(kept.used()).toEqual({ kept: true, off: null, maps: 3, mapsBytes: 1024, leftover: null });
    expect(cold.log).toEqual([]);
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: true });
  });

  it("is not claimed at another tier: it goes, and the session says why", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a", "medium");
    kept.hold(cold.kept);
    kept.sessionStarts(2);
    expect(kept.claim("low")).toBeNull();
    expect(cold.log).toEqual(["letGo a", "destroy a"]);
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: "tier" });
  });

  it("is not claimed in the session that kept it: a renderer switched there makes its own, and the held one goes", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a");
    kept.hold(cold.kept);
    expect(kept.claim("low")).toBeNull();
    expect(cold.log).toEqual(["letGo a", "destroy a"]);
    // The next session hears why.
    kept.sessionStarts(2);
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: "switch" });
  });

  it("goes when it is lost while held, and the next session falls back to its own", async () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a");
    kept.hold(cold.kept);
    cold.lose();
    await turn();
    expect(kept.holding).toBe(false);
    expect(cold.log).toEqual(["letGo a", "destroy a"]);
    kept.sessionStarts(2);
    expect(kept.claim("low")).toBeNull();
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: "lost" });
  });

  it("is lost after it was claimed: nothing of the holder's runs", async () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a");
    kept.hold(cold.kept);
    kept.sessionStarts(2);
    kept.claim("low");
    cold.lose();
    await turn();
    expect(cold.log).toEqual([]);
    expect(kept.used().kept).toBe(true);
  });

  it("says why the session before kept none: never asked, refused, lost, or a device it was handed", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: "unasked" });
    for (const why of ["unasked", "refused", "lost", "none"] as const) {
      kept.notHeld(why);
      kept.sessionStarts(2);
      expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: why });
    }
    // A session whose renderer let go of nothing says the session before asked nothing of it.
    kept.sessionStarts(3);
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: "unasked" });
  });

  it("lets go of what the claimed device carried at the ready of the session that claimed it, never at a late ready of the one that kept it", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const leftover: HeldCounts = { buffers: 9, bufferBytes: 900, textures: 4, textureBytes: 4000 };
    const cold = handed("a", "low", leftover);
    kept.hold(cold.kept);
    // The cold open's ready, rejected as it is disposed, comes after it let the device go: nothing goes.
    kept.sessionReady(1);
    expect(kept.holding).toBe(true);
    kept.sessionStarts(2);
    kept.claim("low");
    kept.sessionReady(1);
    expect(cold.log).toEqual([]);
    // The cold open's leaks and the maps the drive in used again, still alive at its ready, as they are counted then.
    leftover.buffers = 2;
    kept.sessionReady(2);
    expect(cold.log).toEqual(["letGo a"]);
    expect(kept.used().leftover).toEqual({ buffers: 2, bufferBytes: 900, textures: 4, textureBytes: 4000 });
    kept.sessionReady(2);
    expect(cold.log).toEqual(["letGo a"]);
  });

  it("lets go of a device kept for a session that did not claim it at that session's ready", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a");
    kept.hold(cold.kept);
    kept.sessionStarts(2);
    kept.sessionReady(2);
    expect(cold.log).toEqual(["letGo a", "destroy a"]);
    expect(deviceKeptRow(kept.used())).toEqual({ deviceKept: false, deviceKeptOff: "none" });
  });

  it("lets what a claimed device carried go when another session starts before that one was ready", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const cold = handed("a");
    kept.hold(cold.kept);
    kept.sessionStarts(2);
    kept.claim("low");
    kept.sessionStarts(3);
    expect(cold.log).toEqual(["letGo a"]);
  });

  it("holds one device at a time: a second let go in the same session replaces the first", () => {
    const kept = createKeptDevice<string>();
    kept.sessionStarts(1);
    const first = handed("a");
    const second = handed("b");
    kept.hold(first.kept);
    kept.hold(second.kept);
    expect(first.log).toEqual(["letGo a", "destroy a"]);
    kept.sessionStarts(2);
    expect(kept.claim("low")).toBe("b");
  });

  it("goes with the keep: the page's device is dropped when the keeping is turned off", () => {
    const cold = handed("page");
    KEPT_DEVICE.sessionStarts(101);
    KEPT_DEVICE.hold(cold.kept);
    KEPT_FOR_NEXT.keep(true);
    expect(KEPT_DEVICE.holding).toBe(true);
    // The landing page, an ask withdrawn, a visitor turned away: the shell turns the keeping off.
    KEPT_FOR_NEXT.keep(false);
    expect(KEPT_DEVICE.holding).toBe(false);
    expect(cold.log).toEqual(["letGo page", "destroy page"]);
    KEPT_DEVICE.sessionStarts(102);
    expect(deviceKeptRow(KEPT_DEVICE.used())).toEqual({ deviceKept: false, deviceKeptOff: "switch" });
  });

  it("calls whoever listens each time the keeping is turned off, and no more once unsubscribed", () => {
    const keep = createKeptForNext();
    let told = 0;
    const stop = keep.onLetGo(() => told++);
    keep.keep(true);
    expect(told).toBe(0);
    keep.keep(false);
    keep.keep(false);
    expect(told).toBe(2);
    stop();
    keep.keep(false);
    expect(told).toBe(2);
  });

  it("carries model maps up to a budget by tier: 96 MiB on low, 256 MiB elsewhere", () => {
    expect(KEPT_MAPS_BUDGET_LOW).toBe(96 * 1024 * 1024);
    expect(KEPT_MAPS_BUDGET).toBe(256 * 1024 * 1024);
    expect(keptMapsBudget("low")).toBe(KEPT_MAPS_BUDGET_LOW);
    expect(keptMapsBudget("medium")).toBe(KEPT_MAPS_BUDGET);
    expect(keptMapsBudget("high")).toBe(KEPT_MAPS_BUDGET);
  });
});

describe("the error scopes heard on a device kept from one renderer to the next", () => {
  /** A device whose `popErrorScope` is on its prototype, as a browser's is, handing back `error`. */
  const device = (error: unknown): Record<string, unknown> =>
    Object.create({ popErrorScope: () => Promise.resolve(error) }) as Record<string, unknown>;

  it("are heard once: a second hearing removes the first, and the first's stop leaves the second", async () => {
    const gpu = device("oops");
    const first: unknown[] = [];
    const second: unknown[] = [];
    const stopFirst = hearErrorScopes(gpu, (error) => first.push(error));
    const stopSecond = hearErrorScopes(gpu, (error) => second.push(error));
    await (gpu.popErrorScope as () => Promise<unknown>)();
    await turn();
    expect(first).toEqual([]);
    expect(second).toEqual(["oops"]);
    stopFirst();
    expect(Object.keys(gpu)).toEqual(["popErrorScope"]);
    stopSecond();
    expect(Object.keys(gpu)).toEqual([]);
    expect(await (gpu.popErrorScope as () => Promise<unknown>)()).toBe("oops");
  });
});

describe("the device kept, as the renderer and the shell use it", () => {
  it("is let go of with the engine's other resources and held, or destroyed with the engine as before", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    const release = renderer.slice(renderer.indexOf("  function release(made: Standing): void {"), renderer.indexOf("  async function make(): Promise<void> {"));
    expect(release).toContain("    const refusal = keepDeviceRefusal({ keeping: KEPT_FOR_NEXT.why(), lost: deviceLost, handed });");
    // The maps and the pipeline cache are held before anything that holds them goes.
    expect(release.indexOf("      const maps = holdSharedTextures(made.engine);")).toBeLessThan(release.indexOf("    made.chain?.dispose();"));
    expect(release.indexOf("      const letCacheGo = keepPbrPipelineCache();")).toBeLessThan(release.indexOf("    disposeScene(made.scene);"));
    expect(release).toContain("      if (!within) maps.release();");
    expect(release).toContain("    if (carry === null) {\n      disposeEngine(made.engine);\n      KEPT_DEVICE.notHeld(refusal ?? \"none\");\n      return;\n    }");
    expect(release).toContain("    disposeEngine(made.engine, { keepDevice: true });\n    KEPT_DEVICE.hold({");
    expect(release).toContain("destroy: () => disposeDevice(device)");
    expect(release).toContain("      leftover: held.counted ? held.counts : null,");
  });

  it("is claimed by the session's first renderer alone, and given back to no one if its engine cannot be made", () => {
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("    const kept = options.usesKeptDevice === true ? (KEPT_DEVICE.claim(tier) as DeviceContext | null) : null;\n    handed = kept !== null;");
    expect(renderer).toContain("maxDevicePixelRatio: 1 / QUALITY[tier].hardwareScaling, device: kept })");
    expect(renderer).toContain("      if (kept !== null) disposeDevice(kept);\n      throw error;");
    // Counted where it may outlive the renderer, or did outlive the one before.
    expect(renderer).toContain("    } else if (handed || KEPT_FOR_NEXT.keeping()) {");
    const app = sourceText("app.ts");
    expect(app.split("usesKeptDevice: true").length - 1).toBe(1);
  });

  it("is numbered with the session, let go of at its ready, and said on its ready row", () => {
    const shell = sourceText("shell.ts");
    expect(shell).toContain("    keptSession = KEPT_FOR_NEXT.sessionStarts();\n");
    expect(shell).toContain("    KEPT_DEVICE.sessionStarts(keptSession);\n");
    expect(shell).toContain("    const letDeviceGo = (): void => KEPT_DEVICE.sessionReady(keptFor);\n    void handle.ready.then(letDeviceGo, letDeviceGo);");
    expect(shell).toContain("          ...settleRow(readyMarksNow().read(), launchedAt),\n          ...deviceKeptRow(KEPT_DEVICE.used()),");
    // The ready row is written before the session's ready lets anything go.
    expect(shell.indexOf("...deviceKeptRow(KEPT_DEVICE.used()),")).toBeLessThan(shell.indexOf("const letDeviceGo"));
  });
});
