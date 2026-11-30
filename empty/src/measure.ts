/**
 * The empty game's dev and measure switches, read on the page and, for the first, in its worker. Nothing here is on by default: with none of the query's words the
 * empty game is the plain coast it always was.
 *
 * `?valleys=1`: the coast is registered with valleys (`CoastOverlay.valleys`), on the page and in the world worker (the page names its worker `valleys`, which the worker reads as
 * its own name), so that a build can be measured with valleys on and off from one published copy (`tools/frame-budget/drive.mjs`).
 *
 * `?drive=<m/s>`: the local player is carried along the polyline the page was handed as `globalThis.__driveRoute` (`{ pts: [x, z][], y: "grade" | "ground", eye, length }`, put there by
 * the measuring script before the page's own scripts), facing along it, after `?drivewait=<s>` seconds held at its start. The eye stands `eye` metres over the highway's grade line
 * (`y: "grade"`) or over the ground the world has at that place (`y: "ground"`). The place is a pure function of the world's tick, so a client's copy lands where the host's does.
 * `globalThis.__drive` says where the player is and in what phase (`settle`, `walk`, `end`), for the script.
 *
 * `?pace=60`: the renderer draws at most sixty frames a second, evenly, the way the engine paces a phone (`framePace.ts`: it reads the display's refresh from the frames the browser asks for and draws every Nth), so that a
 * rig whose Chrome runs with the frame cap off is held to the bar's 60 Hz without the page's own frames being thrown away from outside (`tools/frame-budget/drive.mjs`, `--pace`).
 */
import { PLAYER_EYE_OFFSET, TICK_DT } from "@csarkosh/engine/sim/constants";
import type { InputCommand } from "@csarkosh/engine/sim/core";
import { roadGradeAt } from "@csarkosh/engine/sim/olympic";
import { elevationAt } from "@csarkosh/engine/sim/terrain";
import type { Walker, WalkWorld } from "./sim.js";

/** Whether this thread registers the coast with valleys: the page's query says `valleys=1`, or the worker's name is `valleys`. */
export function valleysOn(): boolean {
  if (typeof document === "undefined") return typeof self !== "undefined" && (self as { name?: string }).name === "valleys";
  return new URLSearchParams(location.search).get("valleys") === "1";
}

/** Whether the renderer is paced to 60 frames a second (`?pace=60`). */
export function paceOn(): boolean {
  return typeof document !== "undefined" && new URLSearchParams(location.search).get("pace") === "60";
}

/** The route the page was handed, as the script puts it in. */
export type DriveRoute = { pts: [number, number][]; y: "grade" | "ground"; eye: number; length: number };

/** The drive's own numbers from the query: its speed (m/s, 0 for no drive) and the seconds held at the start. */
function driveQuery(): { speed: number; wait: number } {
  if (typeof document === "undefined") return { speed: 0, wait: 0 };
  const q = new URLSearchParams(location.search);
  const speed = Number(q.get("drive"));
  const wait = Number(q.get("drivewait"));
  return { speed: Number.isFinite(speed) && speed > 0 ? speed : 0, wait: Number.isFinite(wait) && wait > 0 ? wait : 0 };
}

const DRIVE = driveQuery();
/** How far ahead of the camera the facing looks along the route (m). */
const LOOK_AHEAD = 30;

export type Path = { pts: [number, number][]; at: Float64Array; y: "grade" | "ground"; eye: number; length: number };
let path: Path | null | undefined;

/** A route with its cumulative lengths. */
export function makePath(route: DriveRoute): Path {
  const at = new Float64Array(route.pts.length);
  for (let i = 1; i < route.pts.length; i++) {
    const a = route.pts[i - 1] as [number, number];
    const b = route.pts[i] as [number, number];
    at[i] = (at[i - 1] as number) + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return { pts: route.pts, at, y: route.y, eye: route.eye, length: at[at.length - 1] as number };
}

/** The route the page was handed, made once; null where it was handed none. */
function routePath(): Path | null {
  if (path !== undefined) return path;
  const route = (globalThis as { __driveRoute?: DriveRoute }).__driveRoute;
  return (path = route === undefined || route.pts.length < 2 ? null : makePath(route));
}

/** The point `s` metres along the route (x, z), and the segment it is on. */
export function along(p: Path, s: number, out: { x: number; z: number }): void {
  let lo = 0;
  let hi = p.at.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((p.at[mid] as number) <= s) lo = mid;
    else hi = mid;
  }
  const a = p.pts[lo] as [number, number];
  const b = p.pts[hi] as [number, number];
  const span = (p.at[hi] as number) - (p.at[lo] as number);
  const t = span > 0 ? Math.min(Math.max((s - (p.at[lo] as number)) / span, 0), 1) : 0;
  out.x = a[0] + (b[0] - a[0]) * t;
  out.z = a[1] + (b[1] - a[1]) * t;
}

/** Where the drive has the player `seconds` after the world's first tick: the distance along the route, the phase, the place and the facing (along the route; at its end, the way the last stretch ran). */
export type Placed = { s: number; phase: "settle" | "walk" | "end"; x: number; z: number; yaw: number };

const AHEAD = { x: 0, z: 0 };
const BEHIND = { x: 0, z: 0 };

export function placeAt(p: Path, speed: number, wait: number, seconds: number, out: Placed): Placed {
  const t = seconds - wait;
  const s = t <= 0 ? 0 : Math.min(speed * t, p.length);
  out.s = s;
  out.phase = t <= 0 ? "settle" : s >= p.length ? "end" : "walk";
  along(p, s, out);
  // The facing looks LOOK_AHEAD along the route, and at its end back along the stretch just run.
  if (s + LOOK_AHEAD <= p.length) {
    along(p, s + LOOK_AHEAD, AHEAD);
    out.yaw = Math.atan2(AHEAD.x - out.x, AHEAD.z - out.z);
  } else {
    along(p, p.length - LOOK_AHEAD, BEHIND);
    along(p, p.length, AHEAD);
    out.yaw = Math.atan2(AHEAD.x - BEHIND.x, AHEAD.z - BEHIND.z);
  }
  return out;
}

const BEGUN = new WeakMap<object, number>();
const PLACED: Placed = { s: 0, phase: "settle", x: 0, z: 0, yaw: 0 };

/**
 * `Rules.move` of the drive: carries the player along the route and faces it along it, or declines (false) where no drive was asked for. It sets the whole
 * move, so the engine's walking step, its grounding and its walls do nothing for this player: the place is the route's at this tick, the ground's height (or the grade line's) under it.
 */
export function driveMove(world: WalkWorld, player: Walker, cmd: InputCommand): boolean {
  void cmd;
  if (DRIVE.speed === 0) return false;
  const p = routePath();
  if (p === null) return false;
  let first = BEGUN.get(world);
  if (first === undefined) {
    first = world.state.tick;
    BEGUN.set(world, first);
  }
  const seconds = (world.state.tick - first) * TICK_DT;
  const here = placeAt(p, DRIVE.speed, DRIVE.wait, seconds, PLACED);
  const { s, phase, yaw } = here;
  const t = seconds - DRIVE.wait;
  const seed = world.forest.seed;
  const base = p.y === "grade" ? roadGradeAt(seed, here.z).h : world.ground === null ? 0 : world.ground.heightAt(here.x, here.z);
  player.pos.x = here.x;
  player.pos.z = here.z;
  player.pos.y = base + p.eye - PLAYER_EYE_OFFSET;
  player.vel.x = 0;
  player.vel.y = 0;
  player.vel.z = 0;
  player.yaw = yaw;
  player.pitch = 0;
  player.grounded = true;
  (globalThis as { __drive?: unknown }).__drive = { t, s, x: here.x, y: player.pos.y + PLAYER_EYE_OFFSET, z: here.z, yaw, phase, length: p.length, speed: DRIVE.speed, seed, tick: world.state.tick };
  return true;
}

/** The metres of route a stretch of `sampleCost`'s per-stretch cost is. */
const STRETCH_M = 500;

/**
 * `globalThis.__driveSampleCost(reps, step)`, for the measuring script: the mean cost of a terrain sample (`elevationAt`) along the route, in nanoseconds, on this thread: `reps` passes over the
 * route's points `step` metres apart, in route order (as a row of samples is asked), each pass timed whole; the cost is the pass's time over its points. The same points with valleys on and off,
 * so the difference is what the valleys cost a sample here. Each pass is also timed by stretch of `STRETCH_M` metres of route (`stretchNs`, the mean over the passes, with the points in each in `stretchPoints`), so that the
 * worst stretch is known where it is. Null before the drive has begun (the seed is the drive's).
 */
function sampleCost(reps = 20, step = 2): { points: number; reps: number; meanNs: number; medianNs: number; minNs: number; passesNs: number[]; stretchM: number; stretchNs: number[]; stretchPoints: number[] } | null {
  const p = routePath();
  const d = (globalThis as { __drive?: { seed: number } }).__drive;
  if (p === null || d === undefined) return null;
  const points: number[] = [];
  const at = { x: 0, z: 0 };
  for (let s = 0; s <= p.length; s += step) {
    along(p, s, at);
    points.push(at.x, at.z);
  }
  const n = points.length / 2;
  // The first point of each stretch, and one past the last.
  const stretches = Math.ceil(((n - 1) * step) / STRETCH_M);
  const first: number[] = [];
  for (let k = 0; k <= stretches; k++) first.push(Math.min(n, Math.ceil((k * STRETCH_M) / step)));
  const passes: number[] = [];
  const stretchMs = new Array<number>(stretches).fill(0);
  let sink = 0;
  for (let r = 0; r < reps + 2; r++) {
    const t0 = performance.now();
    let tk = t0;
    for (let k = 0; k < stretches; k++) {
      for (let i = first[k] as number; i < (first[k + 1] as number); i++) sink += elevationAt(d.seed, points[2 * i] as number, points[2 * i + 1] as number);
      const t1 = performance.now();
      if (r >= 2) stretchMs[k] = (stretchMs[k] as number) + (t1 - tk);
      tk = t1;
    }
    const ns = ((performance.now() - t0) * 1e6) / n;
    if (r >= 2) passes.push(ns);
  }
  void sink;
  const sorted = [...passes].sort((a, b) => a - b);
  const mean = passes.reduce((a, b) => a + b, 0) / passes.length;
  const stretchPoints = first.slice(0, stretches).map((f, k) => (first[k + 1] as number) - f);
  const stretchNs = stretchMs.map((ms, k) => Math.round((ms * 1e6) / reps / Math.max(1, stretchPoints[k] as number)));
  return { points: n, reps, meanNs: mean, medianNs: sorted[sorted.length >> 1] as number, minNs: sorted[0] as number, passesNs: passes, stretchM: STRETCH_M, stretchNs, stretchPoints };
}

if (DRIVE.speed > 0) (globalThis as { __driveSampleCost?: typeof sampleCost }).__driveSampleCost = sampleCost;
