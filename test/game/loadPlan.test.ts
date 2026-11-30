import { describe, expect, it } from "vitest";
import type { LoadManifest } from "../../src/game/loadManifest.js";
import { createDownloadMeter, loadPlan } from "../../src/game/loadPlan.js";

const manifest = (): LoadManifest => ({
  version: 1,
  files: {
    a: { bytes: 10, kind: "code" },
    b: { bytes: 20, kind: "model" },
    c: { bytes: 30, kind: "texture" },
    v: { bytes: 9000, kind: "video" },
    d: { bytes: 700, kind: "decoder" },
  },
  load: { low: ["a"], medium: ["a", "b"], high: ["a", "b", "c", "v", "d"] },
});

describe("loadPlan", () => {
  it("counts only the tier's load files this device does not hold", () => {
    const plan = loadPlan({ ...manifest(), load: { low: [], medium: [], high: ["a", "b", "c"] } }, "high", new Set(["b"]));
    expect([...plan.files]).toEqual([["a", 10], ["c", 30]]);
    expect(plan.total).toBe(40);
  });
  it("is empty when everything is held", () => {
    const plan = loadPlan(manifest(), "medium", new Set(["a", "b"]));
    expect(plan.files.size).toBe(0);
    expect(plan.total).toBe(0);
  });
  it("never counts a video", () => {
    const plan = loadPlan(manifest(), "high", new Set());
    expect(plan.files.has("v")).toBe(false);
    expect(plan.total).toBe(60);
  });
  it("never counts a file of the texture decoder, which a visit fetches only in part and partly unseen", () => {
    const plan = loadPlan(manifest(), "high", new Set());
    expect(plan.files.has("d")).toBe(false);
    expect(plan.total).toBe(60);
  });
});

describe("download meter", () => {
  it("counts a file's bytes as they arrive, never past its size, and nothing outside the plan", () => {
    const meter = createDownloadMeter(loadPlan(manifest(), "medium", new Set()));
    expect(meter.view()).toEqual({ loaded: 0, total: 30 });
    meter.received("b", 5);
    meter.received("b", 12);
    expect(meter.view().loaded).toBe(12);
    meter.received("b", 999);
    expect(meter.view().loaded).toBe(20);
    meter.received("b", 3);
    expect(meter.view().loaded).toBe(20);
    meter.received("zzz", 50);
    meter.received("a", 10);
    expect(meter.view()).toEqual({ loaded: 30, total: 30 });
  });
  it("reaches the whole file when a stream is marked complete", () => {
    const meter = createDownloadMeter(loadPlan(manifest(), "medium", new Set()));
    meter.received("b", 7);
    meter.complete("b");
    meter.complete("nope");
    expect(meter.view().loaded).toBe(20);
  });
  it("counts through its functions handed on detached, as a link's listeners", () => {
    const meter = createDownloadMeter(loadPlan(manifest(), "medium", new Set()));
    const { received, complete, view } = meter;
    received("b", 4);
    expect(() => complete("a")).not.toThrow();
    expect(view()).toEqual({ loaded: 14, total: 30 });
    const listeners: ((path: string) => void)[] = [complete];
    listeners[0]!("b");
    expect(meter.view().loaded).toBe(30);
  });
});
