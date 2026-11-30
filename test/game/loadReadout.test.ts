import { describe, expect, it } from "vitest";
import {
  QUICK_COMPILE_MS,
  compileKey,
  compileMemory,
  createReadout,
  megabytes,
  readoutView,
  type ReadoutInput,
} from "../../src/game/loadReadout.js";

const base = (): ReadoutInput => ({
  name: "Port Ashton",
  checking: false,
  checkMs: 2000,
  download: { loaded: 0, total: 117_000_000 },
  graphics: { made: 0, total: null, done: false, estimate: null, skip: false },
  build: { done: 0, total: 10 },
});
const steps = (i: ReadoutInput) => readoutView(i).lines.map((l) => l.step);

describe("readout", () => {
  it("names the steps in plain words", () => {
    expect(readoutView(base()).lines.map((l) => l.label)).toEqual([
      "Checking what's new",
      "Downloading the town",
      "Preparing the graphics",
      "Building Port Ashton",
    ]);
  });
  it("writes sizes as people read them", () => {
    expect(megabytes(48_200_000)).toBe("48 MB");
    expect(megabytes(4_820_000)).toBe("4.8 MB");
    expect(megabytes(9_960_000)).toBe("10 MB");
    expect(megabytes(9_940_000)).toBe("9.9 MB");
    const i = { ...base(), download: { loaded: 48_200_000, total: 117_000_000 } };
    expect(readoutView(i).lines.find((l) => l.step === "download")?.detail).toBe("48 of 117 MB");
  });
  it("leaves out a step with nothing to do", () => {
    expect(steps({ ...base(), download: { loaded: 0, total: 0 } })).not.toContain("download");
    expect(steps({ ...base(), download: null })).not.toContain("download");
    expect(steps({ ...base(), graphics: { made: 0, total: null, done: false, estimate: null, skip: true } })).not.toContain("graphics");
    expect(steps({ ...base(), checkMs: 100 })).not.toContain("check");
    expect(steps({ ...base(), checking: true, checkMs: 100 })).not.toContain("check");
    expect(steps({ ...base(), checking: true, checkMs: 600 })).toContain("check");
  });
  it("marks the first unfinished step now and the rest waiting", () => {
    const i = { ...base(), download: { loaded: 117_000_000, total: 117_000_000 } };
    expect(readoutView(i).lines.map((l) => l.state)).toEqual(["done", "done", "now", "waiting"]);
    expect(readoutView({ ...base(), checking: true }).lines.map((l) => l.state)).toEqual(["now", "waiting", "waiting", "waiting"]);
  });
  it("gives the graphics step a count with no total until one is remembered", () => {
    const g = (total: number | null) =>
      readoutView({ ...base(), graphics: { made: 140, total, done: false, estimate: null, skip: false } }).lines.find((l) => l.step === "graphics")?.detail;
    expect(g(null)).toBe("140 prepared");
    expect(g(310)).toBe("140 of 310");
  });
  it("moves the bar forward only, weighted by the steps shown, and reaches 1 only when all are done", () => {
    const read = createReadout();
    expect(read(base()).bar).toBe(0);
    const half = read({ ...base(), download: { loaded: 58_500_000, total: 117_000_000 } }).bar;
    expect(half).toBeCloseTo(0.3 / 1, 5);
    expect(read({ ...base(), download: { loaded: 10_000_000, total: 117_000_000 } }).bar).toBe(half);
    const full = {
      ...base(),
      download: { loaded: 117_000_000, total: 117_000_000 },
      graphics: { made: 310, total: 310, done: false, estimate: null, skip: false },
    };
    expect(read(full).bar).toBeLessThan(1);
    expect(read({ ...full, build: { done: 10, total: 10 } }).bar).toBe(1);
    // without download and graphics the build alone carries the bar
    const only = { ...base(), download: null, graphics: { made: 0, total: null, done: false, estimate: null, skip: true }, build: { done: 5, total: 10 } };
    expect(readoutView(only).bar).toBeCloseTo(0.5, 5);
  });
  it("finishes graphics by `done` when no total is known, or by reaching a known total", () => {
    const st = (g: Partial<ReadoutInput["graphics"]>) =>
      readoutView({ ...base(), download: null, graphics: { ...base().graphics, ...g } }).lines.find((l) => l.step === "graphics")?.state;
    expect(st({ made: 500 })).toBe("now");
    expect(st({ made: 500, done: true })).toBe("done");
    expect(st({ made: 310, total: 310 })).toBe("done");
    expect(st({ made: 100, total: 310 })).toBe("now");
  });
  it("clamps the shown graphics count to the total, and counts a build of nothing as done", () => {
    const i = { ...base(), graphics: { made: 320, total: 310, done: false, estimate: null, skip: false }, build: { done: 0, total: 0 } };
    const lines = readoutView(i).lines;
    expect(lines.find((l) => l.step === "graphics")?.detail).toBe("310 of 310");
    expect(lines.find((l) => l.step === "build")?.state).toBe("done");
  });
  it("fills first-visit graphics by the estimate, capped, and shows only the count", () => {
    const at = (made: number, estimate: number | null) =>
      readoutView({ ...base(), download: null, build: { done: 0, total: 10 }, graphics: { made, total: null, done: false, estimate, skip: false } });
    // weights renormalise to graphics 0.15 / 0.4 with no download
    expect(at(100, 200).bar).toBeCloseTo((0.15 * 0.5) / 0.4, 5);
    expect(at(500, 200).bar).toBeCloseTo((0.15 * 0.95) / 0.4, 5);
    expect(at(100, null).bar).toBe(0);
    expect(at(100, 200).lines.find((l) => l.step === "graphics")?.detail).toBe("100 prepared");
  });
  it("does not jump or move back when a step appears or leaves mid-load", () => {
    const read = createReadout();
    const first = read({ ...base(), download: null, build: { done: 5, total: 10 } }).bar;
    // download appears: carries no weight
    const withDownload = read({ ...base(), download: { loaded: 0, total: 117_000_000 }, build: { done: 5, total: 10 } }).bar;
    expect(withDownload).toBe(first);
    // graphics skip flips on: the step counts as complete, so the bar only moves forward
    const skipped = read({ ...base(), download: null, graphics: { ...base().graphics, skip: true }, build: { done: 5, total: 10 } }).bar;
    expect(skipped).toBeGreaterThanOrEqual(first);
    expect(skipped).toBeCloseTo((0.15 + 0.25 * 0.5) / 0.4, 5);
  });
});

function memory(): Pick<Storage, "getItem" | "setItem"> & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return { raw, getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v) };
}

describe("compile memory", () => {
  it("remembers the count and time under the engine version and the graphics adapter", () => {
    const store = memory();
    const key = compileKey("0.2.46", "apple metal-3");
    expect(key.startsWith("engine.compiles.")).toBe(true);
    expect(key).not.toContain(" ");
    compileMemory(store, key).write(310, 4200);
    expect(compileMemory(store, key).read()).toEqual({ count: 310, ms: 4200 });
  });
  it("reads nothing for another adapter or version", () => {
    const store = memory();
    compileMemory(store, compileKey("0.2.46", "apple")).write(310, 4200);
    expect(compileMemory(store, compileKey("0.2.46", "nvidia")).read()).toBeNull();
    expect(compileMemory(store, compileKey("0.2.47", "apple")).read()).toBeNull();
  });
  it("reads a broken stored value as null, and never throws", () => {
    const store = memory();
    for (const bad of ["{", "null", "[]", '{"count":"x","ms":1}', '{"count":-1,"ms":1}']) {
      store.raw.set("k", bad);
      expect(compileMemory(store, "k").read()).toBeNull();
    }
    const angry = {
      getItem: () => { throw new Error("no"); },
      setItem: () => { throw new Error("no"); },
    };
    expect(compileMemory(angry, "k").read()).toBeNull();
    expect(() => compileMemory(angry, "k").write(1, 1)).not.toThrow();
  });
  it("makes a key from a missing adapter without throwing", () => {
    expect(() => compileKey("0.2.46", undefined as unknown as string)).not.toThrow();
    expect(compileKey("0.2.46", "").startsWith("engine.compiles.")).toBe(true);
  });
  it("has a quick-compile threshold", () => {
    expect(QUICK_COMPILE_MS).toBeGreaterThan(0);
  });
});
