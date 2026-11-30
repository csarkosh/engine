/**
 * The bed height texture's contents: a square of terrain heights around the
 * camera, sampled from `elevationAt` (the same function the water rings and
 * the terrain clipmap sample, so the three agree), that the water material
 * reads per pixel for its depth (spec §4.1). Pure and Babylon-free;
 * `lite/waterBed.ts` uploads `heights` as one texture of 32-bit floats.
 *
 * Re-centred when the camera leaves the inner half of the square, snapped
 * to a quarter of the extent so consecutive bakes share their alignment.
 *
 * A rebake copies what the held grid already has and samples only the points
 * that are new. Origins are multiples of a quarter of the extent, 64 m on
 * every tier, so two origins differ by a whole number of cells (64 or 32), and
 * a texel's centre `origin + (k + 0.5) * spacing` is a multiple of half a cell
 * (spacing 1 or 2: every product and sum is exact below 2^52), so the same
 * point of the world has the same coordinates in both grids to the bit and
 * `elevationAt` there is the same pure function of the same numbers, stored
 * as the same 32-bit float. `axisOverlap` checks those two facts instead of
 * trusting them, and a bake that cannot rely on them samples everything.
 *
 * A whole-grid bake (`bakeBed`) fills synchronously in ~260–295 ms and cannot
 * run in a frame. For production, use the incremental API: `beginBake` starts
 * a bake into a spare grid, then `bakeRows` fills a few rows per frame (~1 ms
 * per row). The caller keeps the spare grid, swaps it in when `bakeRows` returns
 * true, then uses it as the spare for the next bake.
 */
import { elevationAt } from "../sim/terrain.js";
import { seaGroundAt } from "./seaGround.js";
import { lakeShoreInto, newLakeShore, type LakeShape } from "../sim/lakeShape.js";
import type { QualityTier } from "./quality.js";

export type BedGrid = {
  texels: number;
  /** Metres per texel. */
  spacing: number;
  /** World x and z of the grid's min corner. */
  originX: number;
  originZ: number;
  /** texels² heights, row-major by (iz, ix), each at its texel's centre. */
  heights: Float32Array;
};

/**
 * A bake in progress into a spare grid: the origin it is for, the next texel (row-major) to
 * visit, and the grid it may copy from. `held` is the grid the water reads, which the caller
 * leaves unchanged until the bake ends. The first `bakeSamples` finds what the two squares
 * share: `source` is `held` where they share texels and null where they share none;
 * `[x0, x1)` and `[z0, z1)` are the texels of the new square it also holds (copied then),
 * and `dx`, `dz` the cells to add to a new texel's index to name it in `source`.
 */
export type BedBake = {
  originX: number;
  originZ: number;
  next: number;
  held: BedGrid | null;
  planned: boolean;
  source: BedGrid | null;
  copied: boolean;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  dx: number;
  dz: number;
};

/** Spec §4.1's table. */
export const BED_GRID: Record<QualityTier, { texels: number; spacing: number }> = {
  high: { texels: 256, spacing: 1 },
  medium: { texels: 256, spacing: 1 },
  low: { texels: 128, spacing: 2 },
};

export function createBedGrid(texels: number, spacing: number): BedGrid {
  return { texels, spacing, originX: Number.NaN, originZ: Number.NaN, heights: new Float32Array(texels * texels) };
}

/** The min corner for a camera at `cam`: half an extent back, snapped down to a quarter extent. */
export function bedOriginFor(cam: number, texels: number, spacing: number): number {
  const extent = texels * spacing;
  const step = extent / 4;
  return Math.floor((cam - extent / 2) / step) * step;
}

/**
 * The texels `[from, to)` of a new square, along one axis, that a held square holds at
 * the very same coordinates, and the cells `shift` between their indices; null when the
 * origins differ by a part of a cell or no texel is shared.
 */
function axisOverlap(
  heldOrigin: number, newOrigin: number, texels: number, spacing: number,
): { from: number; to: number; shift: number } | null {
  const shift = (newOrigin - heldOrigin) / spacing;
  if (!Number.isInteger(shift)) return null;
  const from = Math.max(0, -shift);
  const to = Math.min(texels, texels - shift);
  if (from >= to) return null;
  for (let i = from; i < to; i++) {
    if (heldOrigin + (i + shift + 0.5) * spacing !== newOrigin + (i + 0.5) * spacing) return null;
  }
  return { from, to, shift };
}

/**
 * Starts a bake for a camera position: the origin the grid will have once the bake finishes.
 * With `held`, the grid the water reads (never `grid` itself, and of the same tier), the
 * points the two squares share are copied and not sampled; what they share is found by the
 * first `bakeSamples`, so a bake begun and dropped costs the origin alone. Only a finished
 * grid a caller has swapped in is passed, and it must not change until the bake ends.
 */
export function beginBake(grid: BedGrid, camX: number, camZ: number, held: BedGrid | null = null): BedBake {
  return {
    originX: bedOriginFor(camX, grid.texels, grid.spacing),
    originZ: bedOriginFor(camZ, grid.texels, grid.spacing),
    next: 0,
    held,
    planned: false,
    source: null,
    copied: false,
    x0: 0, x1: 0, z0: 0, z1: 0, dx: 0, dz: 0,
  };
}

/** Finds what `bake`'s square shares with its held grid, once. */
function planBake(grid: BedGrid, bake: BedBake): void {
  bake.planned = true;
  const held = bake.held;
  if (held === null || held === grid || held.texels !== grid.texels || held.spacing !== grid.spacing) return;
  const ax = axisOverlap(held.originX, bake.originX, grid.texels, grid.spacing);
  const az = axisOverlap(held.originZ, bake.originZ, grid.texels, grid.spacing);
  if (ax === null || az === null) return;
  bake.source = held;
  bake.x0 = ax.from;
  bake.x1 = ax.to;
  bake.dx = ax.shift;
  bake.z0 = az.from;
  bake.z1 = az.to;
  bake.dz = az.shift;
}

/**
 * Takes up to `samples` (a whole number, rounded down; none for 0, a negative or not a number)
 * of the new points of `bake`'s square into `target` (the first call copies the shared ones)
 * and returns true when the whole grid is filled. `target`'s own origin is written only on that
 * last call, so a reader of (origin, heights) never sees one changed without the other; the
 * caller keeps `target` as a spare and swaps it in when this returns true. About 3.8 µs a
 * sample, measured.
 */
export function bakeSamples(target: BedGrid, seed: number, bake: BedBake, samples: number): boolean {
  const n = target.texels;
  const total = n * n;
  const heights = target.heights;
  if (!bake.planned) planBake(target, bake);
  const source = bake.source;
  if (source !== null && !bake.copied) {
    for (let iz = bake.z0; iz < bake.z1; iz++) {
      const from = (iz + bake.dz) * n + bake.x0 + bake.dx;
      heights.set(source.heights.subarray(from, from + (bake.x1 - bake.x0)), iz * n + bake.x0);
    }
    bake.copied = true;
  }
  let cell = bake.next;
  let left = samples > 0 ? Math.floor(samples) : 0;
  while (cell < total) {
    const iz = Math.floor(cell / n);
    const ix = cell - iz * n;
    if (source !== null && iz >= bake.z0 && iz < bake.z1 && ix >= bake.x0 && ix < bake.x1) {
      cell += bake.x1 - ix;
      continue;
    }
    if (left <= 0) break;
    heights[cell] = seaGroundAt(seed, bake.originX + (ix + 0.5) * target.spacing, bake.originZ + (iz + 0.5) * target.spacing);
    cell++;
    left--;
  }
  bake.next = cell;
  if (cell < total) return false;
  target.originX = bake.originX;
  target.originZ = bake.originZ;
  return true;
}

/** `bakeSamples` with a budget of `rows` rows of samples (`rows * texels`). */
export function bakeRows(target: BedGrid, seed: number, bake: BedBake, rows: number): boolean {
  return bakeSamples(target, seed, bake, rows * target.texels);
}

/** True when the camera is outside the inner half of the current square (or nothing is baked). */
export function bedNeedsRebake(grid: BedGrid, camX: number, camZ: number): boolean {
  if (Number.isNaN(grid.originX)) return true;
  const extent = grid.texels * grid.spacing;
  const q = extent / 4;
  const inX = camX >= grid.originX + q && camX < grid.originX + extent - q;
  const inZ = camZ >= grid.originZ + q && camZ < grid.originZ + extent - q;
  return !(inX && inZ);
}

/**
 * True when the camera is outside the square [origin, origin + extent) on
 * either axis: a bake for that square is then for somewhere the camera has
 * left, and is dropped. While the camera is inside it, even past its inner
 * half, the bake goes on: the bed it swaps in still holds the camera, and a
 * camera moving a quarter extent a bake would otherwise never finish one.
 */
export function bedOutsideSquare(
  originX: number,
  originZ: number,
  texels: number,
  spacing: number,
  camX: number,
  camZ: number,
): boolean {
  const extent = texels * spacing;
  const inX = camX >= originX && camX < originX + extent;
  const inZ = camZ >= originZ && camZ < originZ + extent;
  return !(inX && inZ);
}

/** Re-centres on the camera and fills the heights; false when no rebake was due. */
export function bakeBed(grid: BedGrid, seed: number, camX: number, camZ: number): boolean {
  if (!bedNeedsRebake(grid, camX, camZ)) return false;
  const bake = beginBake(grid, camX, camZ);
  bakeRows(grid, seed, bake, grid.texels);
  return true;
}

/** A lake as the bed needs it: its centre, its shape and how far its ground reaches. */
export type BedPond = { x: number; z: number; bound: number; shape: LakeShape };

/** How far past a lake's shore its surface reaches, metres (`lakeSurfaceGrid.ts`). */
export const LAKE_SURFACE_REACH = 3;
/** The lattice a lake's part of a square is read on (m), and the shore distance past the surface's reach a lattice point may stand and still answer for the square about it (m): 2√2 m to the nearest lattice point at a stretch of up to 1.6. */
const BED_LAKE_STEP = 4;
const BED_LAKE_SLACK = 5;

const BED_SHORE = newLakeShore();

/**
 * Whether any body can reach `bake`'s square: the sea where the terrain at one
 * of nine points (corners, edge midpoints, centre) is below `waterLevel`, or a
 * lake whose box overlaps the square and whose shore distance, on a
 * BED_LAKE_STEP lattice over the overlap, comes within LAKE_SURFACE_REACH and
 * BED_LAKE_SLACK of the shore. Nine points are 128 m apart on a 256 m square,
 * so a strip of sea between them can be missed; the caller then keeps its
 * current square, and the ring's per-vertex depth stands in outside it, so a
 * miss draws the water coarser, never not at all.
 */
export function bedSquareHasWater(
  bake: BedBake,
  grid: BedGrid,
  ponds: readonly BedPond[],
  waterLevel: number,
  seed: number,
): boolean {
  const extent = grid.texels * grid.spacing;
  const x0 = bake.originX;
  const z0 = bake.originZ;
  for (const p of ponds) {
    const ax = Math.max(x0, p.x - p.bound), bx = Math.min(x0 + extent, p.x + p.bound);
    const az = Math.max(z0, p.z - p.bound), bz = Math.min(z0 + extent, p.z + p.bound);
    if (ax > bx || az > bz) continue;
    for (let z = az; z <= bz; z += BED_LAKE_STEP) {
      for (let x = ax; x <= bx; x += BED_LAKE_STEP) {
        if (lakeShoreInto(BED_SHORE, p.shape, x, z).s > -(LAKE_SURFACE_REACH + BED_LAKE_SLACK)) return true;
      }
    }
  }
  for (let j = 0; j <= 2; j++) {
    for (let i = 0; i <= 2; i++) {
      if (elevationAt(seed, x0 + (i * extent) / 2, z0 + (j * extent) / 2) < waterLevel) return true;
    }
  }
  return false;
}
