#!/usr/bin/env node
// The valleys' drive measurement: the empty game's camera carried along a route at a constant speed (30 m/s) with valleys on and off, its frames timed.
// It drives a Chrome (a rig's, behind its DevTools port, or one started here for the dry run) over the Chrome DevTools Protocol, opening the empty game's page
// with `?valleys=1` (or not) and `?drive=<m/s>` (`empty/src/measure.ts`), the route injected before the page's own scripts as `globalThis.__driveRoute`.
//
//   node tools/frame-budget/drive.mjs --base <https://.../emptyvalleys/> --out <dir> [--routes tools/frame-budget/valley-routes.json]
//        [--remote 9222] [--route hwy,inland] [--valleys on,off] [--light day,night] [--runs 3] [--speed 30] [--settle 90] [--tier high]
//        [--engine webgpu] [--any-os] [--weather default|clear] [--pace engine|wrapper|none] [--warm | --warm-only]
//        [--stills <dir> [--still-every 12]]       the dry run: not timed
//
//   --base <url>      the build's address, ending in the folder it is published under (required)
//   --out <dir>       where the rows and the frames go (required): rows.jsonl, frames/<run>.json, summary.json
//   --routes <file>   the routes (`valley-routes.mts`'s); the kit's copy by default
//   --remote <port>   a Chrome already running (the rig's, 9222 on the rig itself); refused unless it says Windows NT (--any-os lifts that, for the dry run on a Mac)
//   --route, --valleys, --light   which of the routes (hwy, inland), valleys on and off, and light (day: 12 h, night: 23 h) are run; all by default
//   --runs <n>        runs of each (route, valleys, light), taken round by round so a drift of the machine falls on all of them (3)
//   --speed <m/s>     the camera's speed along the route (30)
//   --settle <s>      seconds the camera is held at the route's start before it moves, the world standing up meanwhile (90)
//   --weather <w>     default: the game's own weather for the hour (what a player meets); clear: `weather clear` (default: default)
//   --pace <how>      how the page is held to the bar's 60 Hz (the rig's Chrome runs with the frame cap off): `engine` (the default) is the engine's own frame pace in the page (`?pace=60`: the renderer reads the
//                     display's refresh from the frames the browser asks for and draws every Nth, as a phone's does and as Port Ashton's `?rushpace`); `none` leaves the page as fast as it goes (`--no-pace`);
//                     `wrapper` is the pacer this script had to 2026-11-30, which swallowed the page's requestAnimationFrame callbacks until 16 ms had passed since the last (it halved the rig's frames: see the README)
//   --warm-only       the warm-up alone (one untimed run, valleys on, a minute of the first route), then exit: the first step of a rig job
//   --warm            first one untimed run (valleys on, the first route, a minute of it): the first run of a build on a rig is an outlier
//   --smoke <m>       the first <m> metres of each route, timed, on whatever Chrome (a Mac's too): to see that a run's row is made. Its numbers are void and its rows say `smoke: true`
//   --stills <dir>    the dry run: valleys as `--valleys` says (on only by default), one run of each route, a still every `--still-every` seconds of the drive saved as a JPEG
//                     in <dir>; the frames are NOT timed and no row is written (the stills cost frames)
//
// Per run a row of rows.jsonl: the frames over the drive (n, mean, median, p95, p99, max, how many over 16.7, 33 and 100 ms and their shares), the same by 500 m of route,
// the world workers' busy share (the replies' summed milliseconds of the rings, the clutter and the rock faces over the drive's wall time), the scheduler's job and
// upload totals (`window.__syncJobs()` and `__frameUploads()` of every frame, summed), what a terrain sample cost along the route in nanoseconds (`sampleCost`, read after the drive), every frame over 33 ms (the first 300) with where it was and what the frame before ran,
// and the page's own record of where the camera was (`__drive`). The frame times themselves go to frames/<run>.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { attachChrome, closeStrayPages, evaluate, launchChrome, openPage, version } from "./lib/cdp.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const COUNTS_FILE = join(HERE, "valley-route-counts.json");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (text) => process.stdout.write(`${text}\n`);

/** The canvas sizes the frame-budget tools measure at (`lib/views.mjs`), repeated so this file needs nothing of the previews. */
const TIER_SIZES = { medium: { width: 1470, height: 956 }, high: { width: 1512, height: 982 } };
const LIGHTS = { day: 12, night: 23 };
const STALL_MS = 33;
const STALL_KEEP = 300;
const READY_MAX_S = 240;
const WALK_WAIT_S = 120;
/** Frames over this long are counted as hitches in the row's tallies. */
const OVER = [16.7, 33, 100];
const BUCKET_M = 500;

/** The world workers' and the page's counters, read once (at the drive's start and end). */
const LOOK_FN = `() => {
  const g = globalThis;
  const copy = (f) => { try { return typeof f === "function" ? JSON.parse(JSON.stringify(f())) : null; } catch { return null; } };
  return { now: performance.now(), drive: g.__drive ? { ...g.__drive } : null, ringWork: copy(g.__ringWork), clutterWork: copy(g.__clutterWork), patchWork: copy(g.__patchWork), worldWork: copy(g.__worldWork), gpuTime: copy(g.__gpuTime) };
}`;

/**
 * The wrapper pace (`--pace wrapper`, no longer the default): the page's requestAnimationFrame callbacks, the game's and the recorder's together, are delivered on one frame at most every 16 ms.
 * On the rig (Chrome with the frame cap off, 60 Hz when it is drawing) a native frame that comes under 16 ms after the last delivered is swallowed, and a frame nothing was drawn in comes at the display's
 * next tick, so a page whose frames run 13 to 15 ms is delivered every second frame at about 30 ms (`valleys-drive`'s baseline: median 30 ms, none over 36). Kept to reproduce that, not to measure with.
 */
const PACER = `(() => {
  const native = window.requestAnimationFrame.bind(window);
  let queue = [], last = -1e9, id = 0, armed = false;
  const arm = () => { if (!armed) { armed = true; native(pump); } };
  const pump = (t) => {
    armed = false;
    if (t - last >= 16.0) { last = t; const q = queue; queue = []; for (const e of q) e[1](t); }
    if (queue.length > 0) arm();
  };
  window.requestAnimationFrame = (cb) => { queue.push([++id, cb]); arm(); return id; };
  window.cancelAnimationFrame = (i) => { queue = queue.filter((e) => e[0] !== i); };
})()`;

/** What the page records from its first frame: every frame's gap, the route's distance at it, and each walk frame's scheduler records. Installed before the page's scripts. */
const RECORDER = `(() => {
  if (window.__rec) return;
  window.__driveLook = (${LOOK_FN});
  const r = (window.__rec = { n: 0, on: false, done: false, start: null, end: null, ts: [], s: [], stalls: [], load: [], settle: [], gpu: [], jobs: { frames: 0, ms: 0, lateMs: 0, overdueMs: 0, slices: 0, owners: {}, atOnce: {}, atOnceMs: {} }, up: { frames: 0, streamed: 0, held: 0, heldFrames: 0, over2MB: 0, byKind: {} }, errors: [] });
  const add = (into, from) => { if (from) for (const k in from) into[k] = (into[k] || 0) + from[k]; };
  const copy = (f) => { try { return typeof f === "function" ? JSON.parse(JSON.stringify(f())) : null; } catch { return null; } };
  let prev = null;
  const tick = (t) => {
    const d = globalThis.__drive;
    // The drive's walk is recorded from its first frame to its end, whenever the script gets to look: the counters are read here, on the frame.
    if (!r.on && !r.done && d && d.phase === "walk") { r.on = true; r.start = window.__driveLook(); }
    if (r.on && d && d.phase === "end") { r.on = false; r.done = true; r.end = window.__driveLook(); }
    if (r.on && d && d.phase === "walk" && prev !== null) {
      const gap = t - prev;
      r.ts.push(Math.round(gap * 100) / 100);
      r.s.push(Math.round(d.s));
      // The records are those of the frame before: this callback is the first of each frame's, so what it reads is the work the gap was.
      const j = typeof globalThis.__syncJobs === "function" ? globalThis.__syncJobs() : null;
      const u = typeof globalThis.__frameUploads === "function" ? globalThis.__frameUploads() : null;
      if (j) {
        const q = r.jobs;
        q.frames++; q.ms += j.ms || 0; q.lateMs += j.lateMs || 0; q.overdueMs += j.overdueMs || 0; q.slices += j.slices || 0;
        add(q.owners, j.owners); add(q.atOnce, j.atOnce); add(q.atOnceMs, j.atOnceMs);
      }
      if (u) {
        const q = r.up;
        q.frames++; q.streamed += u.streamed || 0; q.held += u.held || 0;
        if (u.held > 0) q.heldFrames++;
        if (u.streamed > 2097152) q.over2MB++;
        add(q.byKind, u.byKind);
      }
      if (gap > ${STALL_MS} && r.stalls.length < ${STALL_KEEP}) {
        r.stalls.push({ ms: Math.round(gap * 10) / 10, s: Math.round(d.s), x: Math.round(d.x), z: Math.round(d.z), jobsMs: j ? Math.round(j.ms * 10) / 10 : null, lateMs: j ? Math.round(j.lateMs * 10) / 10 : null, overdueMs: j ? Math.round(j.overdueMs * 10) / 10 : null, owners: j ? j.owners : null, streamed: u ? u.streamed : null, held: u ? u.held : null });
      }
    }
    // The settle's frames (the camera held at the route's start, the world standing up), kept with their times: the last seconds of them are the page's own pace at rest, the refresh the row reports.
    if (prev !== null && d && d.phase === "settle" && r.settle.length < 20000) r.settle.push([Math.round(t), Math.round((t - prev) * 100) / 100]);
    // The first minute of the page's life (performance.now() counts from its navigation), kept apart: every build is janky in it.
    if (prev !== null && t < 60000) r.load.push(Math.round((t - prev) * 100) / 100);
    // The GPU's time of the frame (the readout of ?gpuTime), every sixth frame of the walk, with the metres along the route.
    if (r.on && d && d.phase === "walk" && ++r.n % 6 === 0 && typeof globalThis.__gpuTime === "function") { const g = globalThis.__gpuTime(); if (g && g.supported) r.gpu.push([Math.round(d.s), g.frameMs, g.mainMs]); }
    prev = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.addEventListener("error", (e) => { if (r.errors.length < 20) r.errors.push(String(e.message)); });
  window.addEventListener("unhandledrejection", (e) => { if (r.errors.length < 20) r.errors.push("rejection: " + String(e.reason)); });
})()`;

const ENV = `(async () => {
  let adapter = null;
  try {
    const a = await navigator.gpu?.requestAdapter();
    const i = a && a.info;
    if (i) adapter = { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description };
  } catch {}
  const c = document.querySelector("canvas");
  return { hardwareConcurrency: navigator.hardwareConcurrency ?? null, deviceMemory: navigator.deviceMemory ?? null, adapter, canvas: c ? [c.width, c.height] : null, screen: [screen.width, screen.height], userAgent: navigator.userAgent };
})()`;

const round = (x, dp = 2) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);

/** The frames' summary: counts and quantiles of the gaps (ms). */
export function summarise(gaps) {
  const n = gaps.length;
  if (n === 0) return { n: 0 };
  const sorted = [...gaps].sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(n - 1, Math.floor(p * n))];
  const mean = gaps.reduce((a, b) => a + b, 0) / n;
  const out = { n, mean: round(mean), median: round(q(0.5)), p95: round(q(0.95)), p99: round(q(0.99)), max: round(sorted[n - 1]) };
  for (const limit of OVER) {
    const count = gaps.reduce((c, g) => c + (g > limit ? 1 : 0), 0);
    out[`over${limit}`] = count;
    out[`over${limit}Share`] = round(count / n, 5);
  }
  return out;
}

/** A blank page's frames for a few seconds, nothing drawn: the browser's refresh as it gives it to a page with no work (the display's 60 Hz, or the frame cap's absence). */
const REFRESH_PROBE = `(async () => {
  const gaps = [];
  let prev = null;
  await new Promise((done) => {
    const tick = (t) => {
      if (prev !== null) gaps.push(Math.round((t - prev) * 100) / 100);
      prev = t;
      if (gaps.length >= 240) done();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(done, 5000);
  });
  return gaps;
})()`;

/** The 60 Hz the bar names, in ms. */
export const BAR_FRAME_MS = 1000 / 60;
/** A median frame within this many frames' worth of the bar's is a page that holds 60 Hz; over it, the baseline is not at the display's rate. */
export const HOLDS_60_FACTOR = 1.2;
/** The seconds at the end of the settle the page's pace at rest is read from. */
const SETTLE_TAIL_S = 15;

const quantile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

/** Quantiles of a list of frame gaps (ms), or null where there are none. */
export function gapStats(gaps) {
  if (gaps.length === 0) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  return { n: gaps.length, p10: round(quantile(sorted, 0.1)), p50: round(quantile(sorted, 0.5)), p90: round(quantile(sorted, 0.9)), min: round(sorted[0]), max: round(sorted[sorted.length - 1]) };
}

/**
 * How the run was paced and what the display gave it, for the row: the `--pace` used, the browser's refresh on a blank page (`idle`), the page's own pace at rest over the last seconds of the settle (`settle`: its p50 is
 * `refreshIntervalMs`), and whether the walk's frames hold the bar's 60 Hz (`holds60`: the median frame within `HOLDS_60_FACTOR` of 16.7 ms) with a plain-words `verdict`, so a baseline that runs at half the display's rate is seen at
 * once. `settleRec` is the recorder's `[page ms, gap ms]` pairs of the settle; `frames` is `summarise`'s of the walk.
 */
export function pacingOf(mode, idleGaps, settleRec, frames) {
  const last = settleRec.length > 0 ? settleRec[settleRec.length - 1][0] : 0;
  const tail = settleRec.filter(([t]) => t >= last - SETTLE_TAIL_S * 1000).map(([, g]) => g);
  const idle = gapStats(idleGaps);
  const settle = gapStats(tail);
  const refreshIntervalMs = settle?.p50 ?? idle?.p50 ?? null;
  const median = frames?.median ?? null;
  const holds60 = median !== null && median <= HOLDS_60_FACTOR * BAR_FRAME_MS;
  let verdict;
  if (median === null) verdict = "no frames";
  else if (holds60) verdict = `holds 60 Hz: the median frame is ${median} ms`;
  else verdict = `NOT AT THE DISPLAY'S RATE: the median frame is ${median} ms (${round(median / BAR_FRAME_MS, 2)} frames of 60 Hz); the over-33 ms share is the pacing's, not the build's`;
  return { mode, targetMs: round(BAR_FRAME_MS), idle, settle, refreshIntervalMs, refreshHz: refreshIntervalMs === null ? null : round(1000 / refreshIntervalMs, 1), medianMs: median, medianOverBar: median === null ? null : round(median / BAR_FRAME_MS, 2), holds60, verdict };
}

/** The same by `BUCKET_M` metres of route: for each bucket the frames in it, their mean and the count over 33 ms. */
export function byDistance(gaps, along) {
  const buckets = [];
  for (let i = 0; i < gaps.length; i++) {
    const b = Math.floor((along[i] ?? 0) / BUCKET_M);
    const k = (buckets[b] ??= { fromM: b * BUCKET_M, frames: 0, ms: 0, over33: 0, max: 0 });
    k.frames++;
    k.ms += gaps[i];
    if (gaps[i] > STALL_MS) k.over33++;
    if (gaps[i] > k.max) k.max = gaps[i];
  }
  return buckets.map((k) => (k === undefined ? null : { fromM: k.fromM, frames: k.frames, meanMs: round(k.ms / k.frames), over33: k.over33, maxMs: round(k.max, 1) }));
}

/**
 * The worker's busy share over the drive: the replies' summed milliseconds of each kind over the wall time, from the counters read at its start and end.
 * `worker0` and `worker1` are the shares of the workers the kinds are on (`worldWork.routes`: the index of the link of each kind, -1 where it has none), so a kind on the page's thread is in neither.
 */
export function busyShare(a, b) {
  const wall = b.now - a.now;
  const ms = (rec, key) => (rec && a[rec] !== null && b[rec] !== null ? (b[rec][key] ?? 0) - (a[rec][key] ?? 0) : null);
  const kinds = { rings: ms("ringWork", "workerMs"), clutter: ms("clutterWork", "workerMs"), patches: ms("patchWork", "workerMs") };
  const routes = b.worldWork?.routes ?? { rings: 0, clutter: 1, patches: 0 };
  const perWorker = [0, 0];
  for (const [kind, v] of Object.entries(kinds)) {
    const w = routes[kind];
    if (v !== null && (w === 0 || w === 1)) perWorker[w] += v;
  }
  const share = (v) => round(v / wall, 4);
  return { wallMs: round(wall, 0), workerMs: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, round(v)])), share: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v === null ? null : share(v)])), worker0: share(perWorker[0]), worker1: share(perWorker[1]), routes };
}

/**
 * The evaluation counts of a route's samples (`valley-route-counts.json`, made by `test/sim/valleyCostTable.test.ts`): gradient octaves, 1-D line noises and the mountain field's calls, per stage of the sample and by 500 m
 * stretch of the route, for the run's own setting (`valleys`) and the other's, so a row carries what the run's samples were made of beside what they cost in nanoseconds (`sampleCost`). Null where the file or the route is not there.
 */
export function countsFor(counts, route, valleys) {
  const r = counts?.routes?.[route];
  if (r === undefined || r[valleys] === undefined) return null;
  return { file: "valley-route-counts.json", seed: counts.seed, route, valleys, ...r[valleys], other: valleys === "on" ? "off" : "on", otherTotals: r[valleys === "on" ? "off" : "on"]?.totals ?? null, evaluationsOnOverOff: r.evaluationsOnOverOff ?? null };
}

const HELP = `Usage: node tools/frame-budget/drive.mjs --base <url> --out <dir> [options]   (see the header of this file)`;

export function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string" }, out: { type: "string" }, routes: { type: "string" }, remote: { type: "string" },
      route: { type: "string" }, valleys: { type: "string" }, light: { type: "string" }, runs: { type: "string" },
      speed: { type: "string" }, settle: { type: "string" }, tier: { type: "string" }, engine: { type: "string" },
      "any-os": { type: "boolean" }, "no-pace": { type: "boolean" }, pace: { type: "string" }, warm: { type: "boolean" }, "warm-only": { type: "boolean" }, weather: { type: "string" }, stills: { type: "string" }, smoke: { type: "string" }, "still-every": { type: "string" }, help: { type: "boolean" },
    },
    strict: true,
  });
  const list = (v, all, what) => {
    const got = v === undefined ? all : v.split(",").map((s) => s.trim()).filter((s) => s !== "");
    for (const g of got) if (!all.includes(g)) throw new Error(`${what}: ${g} is not one of ${all.join(", ")}`);
    return got;
  };
  const num = (v, dflt, what, lo, hi) => {
    const n = v === undefined ? dflt : Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${what} needs a number from ${lo} to ${hi}, got ${v}`);
    return n;
  };
  const o = {
    help: values.help === true,
    base: values.base, out: values.out, routesFile: values.routes ?? join(HERE, "valley-routes.json"),
    remote: values.remote === undefined ? undefined : num(values.remote, 0, "--remote", 1, 65535),
    route: list(values.route, ["hwy", "inland"], "--route"),
    stills: values.stills,
    smoke: values.smoke === undefined ? undefined : num(values.smoke, 0, "--smoke", 100, 100000),
    valleys: list(values.valleys, ["on", "off"], "--valleys"),
    light: list(values.light, ["day", "night"], "--light"),
    runs: num(values.runs, 3, "--runs", 1, 20),
    speed: num(values.speed, 30, "--speed", 1, 100),
    settle: num(values.settle, 90, "--settle", 0, 600),
    tier: values.tier ?? "high",
    engine: values.engine,
    anyOs: values["any-os"] === true,
    warm: values.warm === true || values["warm-only"] === true,
    pace: values["no-pace"] === true ? "none" : (values.pace ?? "engine"),
    warmOnly: values["warm-only"] === true,
    weather: values.weather ?? "default",
    stillEvery: num(values["still-every"], 12, "--still-every", 1, 600),
  };
  if (!Object.hasOwn(TIER_SIZES, o.tier)) throw new Error(`--tier is medium or high, not ${o.tier}`);
  if (!["engine", "wrapper", "none"].includes(o.pace)) throw new Error(`--pace is engine, wrapper or none, not ${o.pace}`);
  if (values["no-pace"] === true && values.pace !== undefined && values.pace !== "none") throw new Error("--no-pace and --pace say different things");
  if (o.weather !== "default" && o.weather !== "clear") throw new Error(`--weather is default or clear, not ${o.weather}`);
  if (o.engine !== undefined && o.engine !== "webgpu" && o.engine !== "webgl2") throw new Error(`--engine is webgpu or webgl2, not ${o.engine}`);
  if (!o.help && (o.base === undefined || o.out === undefined)) throw new Error("--base and --out are required");
  if (o.stills !== undefined && values.valleys === undefined) o.valleys = ["on"];
  return o;
}

/** The order the runs are taken in: round by round, and inside a round route, light, valleys on then off (alternating the order from round to round so a drift does not favour one). */
export function planRuns(o) {
  const plan = [];
  for (let r = 1; r <= o.runs; r++) {
    for (const light of o.light) {
      for (const route of o.route) {
        const order = r % 2 === 1 ? o.valleys : [...o.valleys].reverse();
        for (const valleys of order) plan.push({ round: r, route, light, valleys, id: `${route}-${light}-${valleys}-${r}` });
      }
    }
  }
  return plan;
}

export function pageUrl(o, routes, run) {
  const root = o.base.replace(/\/+$/, "");
  const cmd = encodeURIComponent(`${o.weather === "clear" ? "weather clear;" : ""}time ${LIGHTS[run.light]}`).replace(/%3B/g, ";");
  const q = [`cmd=${cmd}`, `tier=${o.tier}`, "telemetry=off", "gpuTime"];
  if (o.pace === "engine") q.push("pace=60");
  q.push(`drive=${o.speed}`, `drivewait=${o.settle}`);
  if (run.valleys === "on") q.push("valleys=1");
  if (o.engine) q.push(`engine=${o.engine}`);
  return `${root}/game/${routes.token}?${q.join("&")}`;
}

async function waitFor(what, test, maxS, pollMs = 500) {
  const start = Date.now();
  for (;;) {
    if (await test().catch(() => false)) return Math.round((Date.now() - start) / 100) / 10;
    if (Date.now() - start > maxS * 1000) throw new Error(`${what}: not within ${maxS} s`);
    await sleep(pollMs);
  }
}

/** The first `metres` of a route: its points that far and the length they make. */
export function shorten(route, metres, step) {
  const pts = route.pts.slice(0, Math.max(3, Math.ceil(metres / step) + 1));
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return { ...route, pts, length: Math.round(length * 100) / 100 };
}

/** One run: a fresh page, the route injected, the world ready, the camera held and then carried along the route; the frames timed (or, with `stillsDir`, a still taken every `stillEvery` s and nothing timed). */
async function runOne(session, o, routes, run, { timed, stillsDir, counts = null }) {
  let route = routes.routes[run.route];
  if (o.smoke !== undefined) route = shorten(route, o.smoke, routes.step);
  const url = pageUrl(o, routes, run);
  const opened = await openPage(session.browser, session.port, { origin: new URL(url).origin });
  const { page, close } = opened;
  try {
    const { width, height } = TIER_SIZES[o.tier];
    await page("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `globalThis.__driveRoute = ${JSON.stringify({ pts: route.pts, y: route.y, eye: routes.eye, length: route.length })};` });
    if (o.pace === "wrapper") await page("Page.addScriptToEvaluateOnNewDocument", { source: PACER });
    await page("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });
    // The browser's refresh on a blank page, before the game's: the display's 60 Hz, or its frame cap's absence.
    const idleGaps = await evaluate(page, REFRESH_PROBE).catch(() => []);
    const nav = await page("Page.navigate", { url });
    if (nav.errorText) throw new Error(`${url} did not load: ${nav.errorText}`);
    await waitFor("the canvas", () => evaluate(page, "!!document.querySelector('canvas')"), 120);
    const readyS = await waitFor("body.world-ready", () => evaluate(page, "document.body.classList.contains('world-ready')"), READY_MAX_S);
    await waitFor("the drive's walk (window.__drive.phase)", () => evaluate(page, "!!globalThis.__drive && globalThis.__drive.phase !== 'settle'"), o.settle + WALK_WAIT_S);
    const env = await evaluate(page, ENV);
    let shots = 0;
    let nextShot = Date.now() + o.stillEvery * 1000;
    const walkLimit = (route.length / o.speed + 120) * 1000;
    const began = Date.now();
    for (;;) {
      const d = await evaluate(page, "globalThis.__drive ? { phase: globalThis.__drive.phase, s: globalThis.__drive.s } : null");
      if (d === null) throw new Error("window.__drive went away during the run");
      if (d.phase === "end") break;
      if (Date.now() - began > walkLimit) throw new Error(`the drive did not finish in ${walkLimit / 1000} s (at ${Math.round(d.s)} m of ${route.length})`);
      if (stillsDir !== undefined && Date.now() >= nextShot) {
        nextShot += o.stillEvery * 1000;
        const shot = await page("Page.captureScreenshot", { format: "jpeg", quality: 72 });
        writeFileSync(join(stillsDir, `${run.id}-${String(++shots).padStart(3, "0")}-${String(Math.round(d.s)).padStart(5, "0")}m.jpg`), Buffer.from(shot.data, "base64"));
      }
      await sleep(250);
    }
    await waitFor("the recorder's end of the walk", () => evaluate(page, "window.__rec.done"), 30);
    const rec = await evaluate(page, "JSON.parse(JSON.stringify(window.__rec))");
    const { start, end } = rec;
    // What a terrain sample costs along this route on the page's thread (the same points, valleys on and off); the drive is over, so the frames are not the run's.
    const sampleCost = timed ? await evaluate(page, "typeof globalThis.__driveSampleCost === 'function' ? globalThis.__driveSampleCost(20, 2) : null").catch(() => null) : null;
    if (stillsDir !== undefined) {
      const shot = await page("Page.captureScreenshot", { format: "jpeg", quality: 72 });
      writeFileSync(join(stillsDir, `${run.id}-end-${String(Math.round(route.length)).padStart(5, "0")}m.jpg`), Buffer.from(shot.data, "base64"));
      return { run, timed: false, shots: shots + 1, readyS, path: { first: start?.drive ?? null, last: end?.drive ?? null } };
    }
    const wallS = (end.now - start.now) / 1000;
    return {
      run, timed, url, readyS, env,
      smoke: o.smoke !== undefined, paced: o.pace !== "none", pacing: pacingOf(o.pace, idleGaps, rec.settle, summarise(rec.ts)), route: { name: run.route, length: route.length, speed: o.speed, settleS: o.settle, wallS: round(wallS, 1), travelledM: round((end.drive?.s ?? NaN) - (start.drive?.s ?? 0), 1), meanSpeedMs: round(((end.drive?.s ?? NaN) - (start.drive?.s ?? 0)) / wallS, 2) },
      frames: summarise(rec.ts), load60: summarise(rec.load), walkStartedPageS: round(start.now / 1000, 1), gpuSeries: rec.gpu, byDistance: byDistance(rec.ts, rec.s),
      busy: busyShare(start, end), sampleCost, counts: countsFor(counts, run.route, run.valleys),
      jobs: rec.jobs, uploads: rec.up, stalls: rec.stalls, errors: rec.errors,
      gpuTime: { start: start.gpuTime, end: end.gpuTime },
      drive: { start: start.drive, end: end.drive },
      frameTimes: rec.ts, along: rec.s,
    };
  } finally {
    await close();
  }
}

async function main() {
  const o = parseOptions(process.argv.slice(2));
  if (o.help) return say(HELP);
  const routes = JSON.parse(readFileSync(resolve(o.routesFile), "utf8"));
  const counts = existsSync(COUNTS_FILE) ? JSON.parse(readFileSync(COUNTS_FILE, "utf8")) : null;
  const out = resolve(o.out);
  mkdirSync(join(out, "frames"), { recursive: true });
  const stillsDir = o.stills === undefined ? undefined : resolve(o.stills);
  if (stillsDir !== undefined) mkdirSync(stillsDir, { recursive: true });
  const remote = o.remote !== undefined;
  const session = remote ? await attachChrome(o.remote) : await launchChrome();
  const rowsFile = join(out, "rows.jsonl");
  const summary = [];
  let failures = 0;
  try {
    const about = await version(session.port);
    say(`browser: ${about.browser}\n  ${about.userAgent}`);
    if (remote && !o.anyOs && !about.userAgent.includes("Windows NT")) {
      throw new Error(`the browser on port ${o.remote} is not the rig's (no "Windows NT" in its user agent): a reading on the wrong machine is void (--any-os for the dry run)`);
    }
    if (!remote && stillsDir === undefined && o.smoke === undefined) throw new Error("nothing is timed on this machine: use --stills for the dry run, or --remote for the rig's Chrome");
    if (remote) {
      const strays = await closeStrayPages(session.port);
      if (strays.length > 0) say(`closed ${strays.length} page(s) an earlier run left open`);
    }
    const timed = stillsDir === undefined;
    if (o.smoke !== undefined && remote) throw new Error("--smoke is for a Chrome here, not the rig's: its numbers are void");
    if (o.warm && timed) {
      say("warm-up: one untimed run");
      const w = { round: 0, route: o.route[0], light: "day", valleys: "on", id: "warm" };
      const first = routes.routes[w.route];
      const short = { ...routes, routes: { ...routes.routes, [w.route]: { ...first, length: 60 * o.speed } } };
      await runOne(session, { ...o, settle: Math.min(o.settle, 20) }, short, w, { timed: false, stillsDir: undefined }).catch((e) => say(`  warm-up failed: ${e.message}`));
    }
    if (o.warmOnly) return;
    const plan = (timed ? planRuns(o) : planRuns({ ...o, runs: 1 })).filter((p) => (timed ? true : p.light === o.light[0]));
    for (const [i, run] of plan.entries()) {
      say(`[${i + 1}/${plan.length}] ${run.id}`);
      let result;
      try {
        result = await runOne(session, o, routes, run, { timed, stillsDir, counts });
      } catch (error) {
        say(`  FAILED: ${error.message}`);
        appendFileSync(rowsFile, `${JSON.stringify({ run, failed: error.message })}\n`);
        summary.push({ id: run.id, failed: error.message });
        failures++;
        continue;
      }
      if (!timed) {
        say(`  ${result.shots} stills, ready ${result.readyS} s`);
        summary.push({ id: run.id, stills: result.shots });
        continue;
      }
      const { frameTimes, along, ...row } = result;
      writeFileSync(join(out, "frames", `${run.id}.json`), JSON.stringify({ id: run.id, ts: frameTimes, s: along }));
      appendFileSync(rowsFile, `${JSON.stringify(row)}\n`);
      const f = row.frames;
      say(`  n ${f.n}  mean ${f.mean}  p95 ${f.p95}  p99 ${f.p99}  max ${f.max}  over33 ${f.over33} (${(100 * f.over33Share).toFixed(2)} %)  over100 ${f.over100}  worker0 ${row.busy.worker0}  worker1 ${row.busy.worker1}  ready ${row.readyS} s`);
      say(`  pace ${row.pacing.mode}: refresh ${row.pacing.refreshIntervalMs} ms at rest (blank page ${row.pacing.idle?.p50 ?? "?"} ms), median frame ${row.pacing.medianMs} ms: ${row.pacing.verdict}`);
      summary.push({ id: run.id, frames: f, pacing: { mode: row.pacing.mode, refreshIntervalMs: row.pacing.refreshIntervalMs, holds60: row.pacing.holds60 }, busy: { worker0: row.busy.worker0, worker1: row.busy.worker1 }, jobsMs: round(row.jobs.ms, 0), streamedMB: round(row.uploads.streamed / 1048576, 1) });
    }
  } finally {
    await session.close();
    writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 1));
  }
  // A run that failed is a step that failed: the job's retry runs it again.
  if (failures > 0) process.exit(1);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exit(1);
  });
}
