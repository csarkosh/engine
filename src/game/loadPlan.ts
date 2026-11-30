/**
 * What one visit downloads, and how much of it has arrived.
 *
 * The load manifest lists the files a visit at each quality tier fetches. A device that already holds some
 * of them (in the browser's cache or the service worker's) downloads less, so the plan counts only what is
 * missing. Videos are never counted: they stream and are not part of the wait. Nor are the texture decoder's
 * files: a visit fetches only those its GPU's format needs, and the Lite renderer fetches them from workers whose
 * requests the page never sees, so a count that waited on them all would never finish.
 */
import type { LoadManifest } from "./loadManifest.js";
import type { QualityTier } from "./quality.js";

/** The files this visit downloads, each with its size in bytes, and the sum of those sizes. */
export interface LoadPlan {
  files: ReadonlyMap<string, number>;
  total: number;
}

/** The tier's load files that `held` does not name, in the manifest's order, with their built sizes; videos, the texture decoder's files and paths the manifest has no size for are left out. */
export function loadPlan(manifest: LoadManifest, tier: QualityTier, held: ReadonlySet<string>): LoadPlan {
  const files = new Map<string, number>();
  let total = 0;
  for (const path of manifest.load[tier]) {
    const file = manifest.files[path];
    if (file === undefined || file.kind === "video" || file.kind === "decoder" || held.has(path) || files.has(path)) continue;
    files.set(path, file.bytes);
    total += file.bytes;
  }
  return { files, total };
}

/** Counts the bytes of a plan's files as they arrive. Its functions may be called detached (`link.onBytes(meter.received)`). */
export interface DownloadMeter {
  /** Records that `bytes` of the file at `path` have arrived so far (a running total, not a step); ignored for a path outside the plan, capped at the file's size, and never moves back. */
  received(path: string, bytes: number): void;
  /** Marks the file at `path` fully received, for a stream whose counted bytes fall short of its built size. */
  complete(path: string): void;
  /** The bytes arrived over all the plan's files, and the plan's total. */
  view(): { loaded: number; total: number };
}

/** A meter over `plan`. */
export function createDownloadMeter(plan: LoadPlan): DownloadMeter {
  const got = new Map<string, number>();
  let loaded = 0;
  // Closures, not methods: the page hands them on detached (`link.onDone(meter.complete)`).
  const received = (path: string, bytes: number): void => {
    const size = plan.files.get(path);
    if (size === undefined || !(bytes > 0)) return;
    const next = Math.min(bytes, size);
    const before = got.get(path) ?? 0;
    if (next <= before) return;
    got.set(path, next);
    loaded += next - before;
  };
  const complete = (path: string): void => {
    const size = plan.files.get(path);
    if (size !== undefined) received(path, size);
  };
  return { received, complete, view: () => ({ loaded, total: plan.total }) };
}
