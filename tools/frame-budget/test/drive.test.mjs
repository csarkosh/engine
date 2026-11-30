import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { busyShare, byDistance, countsFor, gapStats, pacingOf, pageUrl, parseOptions, planRuns, summarise } from "../drive.mjs";
import { jobProblems } from "../lib/rigJob.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FRAME_BUDGET = join(HERE, "..");
const BASE = "https://example.test/emptyvalleys/";

describe("drive.mjs", () => {
  it("plans the matrix round by round, valleys on and off alternating in order from round to round", () => {
    const o = parseOptions(["--base", BASE, "--out", "/tmp/x"]);
    const plan = planRuns(o);
    expect(plan).toHaveLength(2 * 2 * 2 * 3);
    expect(plan.slice(0, 4).map((r) => r.id)).toEqual(["hwy-day-on-1", "hwy-day-off-1", "inland-day-on-1", "inland-day-off-1"]);
    expect(plan.filter((r) => r.round === 2).slice(0, 2).map((r) => r.id)).toEqual(["hwy-day-off-2", "hwy-day-on-2"]);
    for (const route of ["hwy", "inland"]) for (const light of ["day", "night"]) for (const v of ["on", "off"]) expect(plan.filter((r) => r.route === route && r.light === light && r.valleys === v)).toHaveLength(3);
  });

  it("opens the page with the switch only for valleys on, the drive's speed and settle, and the hour", () => {
    const o = parseOptions(["--base", BASE, "--out", "/tmp/x"]);
    const on = pageUrl(o, { token: "valleyrun" }, { route: "hwy", light: "night", valleys: "on" });
    const off = pageUrl(o, { token: "valleyrun" }, { route: "hwy", light: "day", valleys: "off" });
    // The engine's own frame pace is the default (`?pace=60`, the empty game's `measure.ts`); `--pace none` leaves the page as fast as it goes.
    expect(on).toBe(`${BASE}game/valleyrun?cmd=time%2023&tier=high&telemetry=off&gpuTime&pace=60&drive=30&drivewait=90&valleys=1`);
    const none = parseOptions(["--base", BASE, "--out", "/tmp/x", "--pace", "none"]);
    expect(pageUrl(none, { token: "valleyrun" }, { route: "hwy", light: "night", valleys: "on" })).toBe(`${BASE}game/valleyrun?cmd=time%2023&tier=high&telemetry=off&gpuTime&drive=30&drivewait=90&valleys=1`);
    expect(pageUrl(parseOptions(["--base", BASE, "--out", "/tmp/x", "--pace", "wrapper"]), { token: "valleyrun" }, { route: "hwy", light: "night", valleys: "on" })).not.toContain("pace=60");
    expect(off).not.toContain("valleys=1");
    expect(off).toContain("time%2012");
    expect(pageUrl(parseOptions(["--base", BASE, "--out", "/x", "--weather", "clear"]), { token: "t" }, { light: "day", valleys: "off" })).toContain("cmd=weather%20clear;time%2012");
  });

  it("refuses what it does not know, and wants a base and an out", () => {
    expect(() => parseOptions(["--out", "/x"])).toThrow(/--base and --out/);
    expect(() => parseOptions(["--base", BASE, "--out", "/x", "--route", "sea"])).toThrow(/--route/);
    expect(() => parseOptions(["--base", BASE, "--out", "/x", "--tier", "low"])).toThrow(/--tier/);
    expect(() => parseOptions(["--base", BASE, "--out", "/x", "--runs", "0"])).toThrow(/--runs/);
  });

  it("takes the pace from --pace (the engine's by default), and --no-pace is --pace none", () => {
    expect(parseOptions(["--base", BASE, "--out", "/x"]).pace).toBe("engine");
    expect(parseOptions(["--base", BASE, "--out", "/x", "--no-pace"]).pace).toBe("none");
    expect(parseOptions(["--base", BASE, "--out", "/x", "--pace", "wrapper"]).pace).toBe("wrapper");
    expect(() => parseOptions(["--base", BASE, "--out", "/x", "--pace", "fast"])).toThrow(/--pace/);
    expect(() => parseOptions(["--base", BASE, "--out", "/x", "--pace", "engine", "--no-pace"])).toThrow(/different things/);
  });

  it("says how a run was paced and whether its median frame holds the display's rate, so that a baseline at half of it is seen at once", () => {
    const settle = Array.from({ length: 600 }, (_, i) => [1000 + i * 100, 16.6 + (i % 3) * 0.1]);
    const good = pacingOf("engine", [16.7, 16.6, 16.8], settle, summarise(Array.from({ length: 100 }, () => 16.7)));
    expect(good).toMatchObject({ mode: "engine", holds60: true, refreshIntervalMs: 16.7, medianMs: 16.7, idle: { p50: 16.7, n: 3 } });
    expect(good.settle.n).toBeLessThan(600);
    // The pacer that halved the rig's frames: a median of 30 ms is 1.8 frames of 60 Hz.
    const half = pacingOf("wrapper", [3, 3.1, 3], settle, summarise(Array.from({ length: 100 }, (_, i) => (i % 10 === 0 ? 16.8 : 30.4))));
    expect(half.holds60).toBe(false);
    expect(half.medianOverBar).toBeCloseTo(1.82, 2);
    expect(half.verdict).toMatch(/NOT AT THE DISPLAY'S RATE/);
    expect(gapStats([])).toBeNull();
    expect(pacingOf("none", [], [], { n: 0 }).verdict).toBe("no frames");
  });

  it("carries a route's evaluation counts, on and off, into the row", () => {
    const counts = { seed: 1, routes: { hwy: { on: { totals: { octaves: 2 } }, off: { totals: { octaves: 1 } }, evaluationsOnOverOff: 2 } } };
    expect(countsFor(counts, "hwy", "on")).toMatchObject({ valleys: "on", other: "off", totals: { octaves: 2 }, otherTotals: { octaves: 1 }, evaluationsOnOverOff: 2 });
    expect(countsFor(counts, "inland", "on")).toBeNull();
    expect(countsFor(null, "hwy", "on")).toBeNull();
  });

  it("summarises frames: counts over 16.7, 33 and 100 ms and the quantiles", () => {
    const gaps = Array.from({ length: 1000 }, (_, i) => (i < 990 ? 10 : i < 998 ? 40 : 120));
    const s = summarise(gaps);
    expect(s.n).toBe(1000);
    expect(s.over33).toBe(10);
    expect(s.over100).toBe(2);
    expect(s.over33Share).toBe(0.01);
    expect(s.median).toBe(10);
    expect(s.max).toBe(120);
  });

  it("buckets the frames by 500 m of route", () => {
    const b = byDistance([10, 10, 50, 10], [10, 400, 600, 1200]);
    expect(b[0]).toMatchObject({ fromM: 0, frames: 2, over33: 0 });
    expect(b[1]).toMatchObject({ fromM: 500, frames: 1, over33: 1, maxMs: 50 });
    expect(b[2]).toMatchObject({ fromM: 1000, frames: 1 });
  });

  it("takes the workers' busy share from the replies' milliseconds over the drive's wall time, by the worker each kind is on", () => {
    const a = { now: 1000, ringWork: { workerMs: 100 }, clutterWork: { workerMs: 50 }, patchWork: { workerMs: 10 }, worldWork: { routes: { rings: 0, clutter: 1, patches: 0 } } };
    const b = { now: 11000, ringWork: { workerMs: 4100 }, clutterWork: { workerMs: 2050 }, patchWork: { workerMs: 510 }, worldWork: { routes: { rings: 0, clutter: 1, patches: 0 } } };
    const share = busyShare(a, b);
    expect(share.wallMs).toBe(10000);
    expect(share.share).toEqual({ rings: 0.4, clutter: 0.2, patches: 0.05 });
    expect(share.worker0).toBe(0.45);
    expect(share.worker1).toBe(0.2);
    // A kind on the page's thread (-1) belongs to neither worker; a record the build lacks is null.
    const one = busyShare({ ...a, clutterWork: null }, { ...b, clutterWork: null, worldWork: { routes: { rings: 0, clutter: -1, patches: 0 } } });
    expect(one.share.clutter).toBeNull();
    expect(one.worker1).toBe(0);
  });
});

describe("the valleys' drive job", () => {
  const job = JSON.parse(readFileSync(join(FRAME_BUDGET, "jobs", "valleys-drive.json"), "utf8"));

  it("is a valid job whose kit files exist and whose steps run drive.mjs with options it accepts", () => {
    expect(jobProblems(job)).toEqual([]);
    for (const file of job.files) expect(() => readFileSync(join(FRAME_BUDGET, "..", "..", file.from))).not.toThrow();
    expect(job.steps.map((s) => s.name)).toEqual(["warm", "hwy-day", "hwy-night", "inland-day", "inland-night"]);
    for (const step of job.steps) {
      expect(step.run.slice(0, 2)).toEqual(["{node}", "tools/frame-budget/drive.mjs"]);
      const args = step.run.slice(2).map((a) => a.replace("{port}", "9222").replace("{out}", "/tmp/out"));
      const o = parseOptions(args);
      expect(o.remote).toBe(9222);
      if (step.name !== "warm") expect(planRuns(o)).toHaveLength(6);
    }
  });

  it("covers each route in each light with valleys on and off, three runs each", () => {
    const plans = job.steps.slice(1).flatMap((s) => planRuns(parseOptions(s.run.slice(2).map((a) => a.replace("{port}", "9222").replace("{out}", "/tmp/out")))));
    expect(plans).toHaveLength(24);
    for (const route of ["hwy", "inland"]) for (const light of ["day", "night"]) for (const v of ["on", "off"]) expect(plans.filter((r) => r.route === route && r.light === light && r.valleys === v)).toHaveLength(3);
  });
});

describe("the valleys' highway job", () => {
  const job = JSON.parse(readFileSync(join(FRAME_BUDGET, "jobs", "valleys-hwy.json"), "utf8"));
  const drive = JSON.parse(readFileSync(join(FRAME_BUDGET, "jobs", "valleys-drive.json"), "utf8"));

  it("is the drive's warm step and its hwy-day step with five rounds, and nothing else", () => {
    expect(jobProblems(job)).toEqual([]);
    expect(job.files).toEqual(drive.files);
    expect(job.steps.map((s) => s.name)).toEqual(["warm", "hwy-day"]);
    expect(job.steps[0]).toEqual(drive.steps[0]);
    const args = (step) => step.run.slice(2).map((a) => a.replace("{port}", "9222").replace("{out}", "/tmp/out"));
    const plan = planRuns(parseOptions(args(job.steps[1])));
    expect(plan).toHaveLength(10);
    for (const v of ["on", "off"]) expect(plan.filter((r) => r.route === "hwy" && r.light === "day" && r.valleys === v)).toHaveLength(5);
    // Otherwise as the drive's own step (the page, the settle, the speed).
    const own = drive.steps[1].run.map((a, i, all) => (all[i - 1] === "--runs" ? "5" : a));
    expect(job.steps[1].run).toEqual(own);
    expect(job.name).not.toBe(drive.name);
  });
});

describe("the routes", () => {
  const routes = JSON.parse(readFileSync(join(FRAME_BUDGET, "valley-routes.json"), "utf8"));

  it("are a 6 km highway run with the bridge span in its middle and an 8 km run up the road inland, 25 m apart", () => {
    expect(routes.token).toBe("valleyrun");
    const { hwy, inland } = routes.routes;
    expect(hwy.length).toBeGreaterThan(6000);
    expect(inland.length).toBeGreaterThan(8000);
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    for (const r of [hwy, inland]) for (let i = 1; i < r.pts.length; i++) expect(dist(r.pts[i - 1], r.pts[i])).toBeLessThan(40);
    // The span lies inside the highway run, about its middle.
    expect(hwy.pts[0][1]).toBeLessThan(routes.valley.zA - 2900);
    expect(hwy.pts[hwy.pts.length - 1][1]).toBeGreaterThan(routes.valley.zB + 2900);
    // The road inland starts at the junction and goes inland (+x).
    expect(inland.pts[0][0]).toBeGreaterThan(inland.junction[0]);
    expect(inland.pts[inland.pts.length - 1][0] - inland.pts[0][0]).toBeGreaterThan(7900);
    expect(hwy.y).toBe("grade");
    expect(inland.y).toBe("ground");
  });
});
