/**
 * The marks left on the ground: where something heavy has pressed the grass down or torn the earth, as a field of
 * small cells that follows the eye. A game stamps a mark along the path a wheel (or anything else) took; the terrain
 * draws the ground darker and rutted under it and the grass lies down in it (`lite/groundMarksTexture.ts`, the
 * terrain's and the foliage's WGSL); and the marks fade by themselves, the pressed grass standing up again long
 * before torn earth heals. They are drawn only: nothing of the simulation reads them, and each screen keeps its own.
 *
 * The field is a square of `size` by `size` cells of `cell` metres, two strengths a cell (how pressed, how torn),
 * laid over the world like wallpaper: the cell of a place is its place in whole cells, wrapped by the size. So a
 * cell never moves, nothing is copied when the eye does, and a texture of it is read with a repeating sampler at the
 * place over the field's width. Only the window of `size` cells round the eye is real: what leaves it on one side
 * would come back on the other as a mark where none was made, so the cells the window gains as it moves are cleared.
 *
 * What changed is kept as rectangles (`takeDirty`), so a frame uploads the few cells a stamp touched, a strip the
 * window gained, or a row the fading reached, and nothing when nothing happened. Pure: no Babylon, no page.
 */

import { FOLIAGE_PUSHERS } from "./foliageUniforms.js";

/** Bytes a cell: red is how pressed, green how torn; the other two are kept zero (the texture is RGBA). */
export const MARK_BYTES = 4;
/** Seconds a fully pressed cell takes to stand up again, and a fully torn one to heal. */
export const PRESS_SECONDS = 40, TORN_SECONDS = 180;
/** Seconds the fading takes to go once round the field: each row is reached that often, and loses that much time's worth. */
export const SWEEP_SECONDS = 2;
/** How far past a stamp's half width its strength falls to nothing, in cells: the mark's soft edge. */
export const STAMP_EDGE = 1;
/** The most rectangles kept before they are joined into one: a frame of many stamps uploads one box and not a hundred. */
const DIRTY_MOST = 24;

/** A rectangle of cells, in the field's own columns and rows (never wrapped: one that crosses an edge is kept as two). */
export type MarkRect = { x: number; y: number; w: number; h: number };

export type GroundMarks = {
  readonly size: number;
  readonly cell: number;
  /** `size * size * MARK_BYTES` bytes, row by row. */
  readonly data: Uint8Array;
  /** How many cells of each row hold a mark: a row with none is not faded and not uploaded. */
  readonly live: Uint32Array;
  /** The window's first column and row, in whole cells of the world (not wrapped), once it has been placed. */
  col0: number;
  row0: number;
  placed: boolean;
  /** The row the fading reaches next, and the part of a row it is owed. */
  sweep: number;
  owed: number;
  /** What changed since `takeDirty` last took it. */
  dirty: MarkRect[];
  /** How many cells hold a mark. */
  marked: number;
};

/** A field of `size` cells a side (a power of two) of `cell` metres, with no marks and no place yet. */
export function createGroundMarks(size: number, cell: number): GroundMarks {
  if (!(size >= 16) || (size & (size - 1)) !== 0) throw new Error("the ground marks' size is a power of two, 16 or more");
  if (!(cell > 0)) throw new Error("the ground marks' cell is a length");
  return {
    size, cell, data: new Uint8Array(size * size * MARK_BYTES), live: new Uint32Array(size),
    col0: 0, row0: 0, placed: false, sweep: 0, owed: 0, dirty: [], marked: 0,
  };
}

/** `value` wrapped into [0, size), for a size that is a power of two. */
function wrap(value: number, size: number): number {
  return value & (size - 1);
}

/** Notes that the cells of `x`..`x + w` by `y`..`y + h` (unwrapped columns and rows of the world, at most the field's size each way) changed. */
function touch(m: GroundMarks, x: number, y: number, w: number, h: number): void {
  const size = m.size;
  const x0 = wrap(x, size);
  const y0 = wrap(y, size);
  const wide = Math.min(w, size);
  const high = Math.min(h, size);
  // Split at the field's edges: up to four rectangles.
  const xs: [number, number][] = x0 + wide <= size ? [[x0, wide]] : [[x0, size - x0], [0, x0 + wide - size]];
  const ys: [number, number][] = y0 + high <= size ? [[y0, high]] : [[y0, size - y0], [0, y0 + high - size]];
  for (const [rx, rw] of xs) for (const [ry, rh] of ys) m.dirty.push({ x: rx, y: ry, w: rw, h: rh });
  if (m.dirty.length > DIRTY_MOST) {
    let ax = size, ay = size, bx = 0, by = 0;
    for (const r of m.dirty) {
      ax = Math.min(ax, r.x);
      ay = Math.min(ay, r.y);
      bx = Math.max(bx, r.x + r.w);
      by = Math.max(by, r.y + r.h);
    }
    m.dirty.length = 0;
    m.dirty.push({ x: ax, y: ay, w: bx - ax, h: by - ay });
  }
}

/** Clears the cells of `x`..`x + w` by `y`..`y + h` (unwrapped), and notes them where any held a mark. */
function clear(m: GroundMarks, x: number, y: number, w: number, h: number): void {
  const { size, data, live } = m;
  let any = false;
  for (let j = 0; j < h; j++) {
    const row = wrap(y + j, size);
    if (live[row] === 0) continue;
    for (let i = 0; i < w; i++) {
      const at = (row * size + wrap(x + i, size)) * MARK_BYTES;
      if (data[at] !== 0 || data[at + 1] !== 0) {
        data[at] = 0;
        data[at + 1] = 0;
        live[row] = (live[row] as number) - 1;
        m.marked--;
        any = true;
      }
    }
  }
  if (any) touch(m, x, y, w, h);
}

/**
 * Puts the window round (x, z), world metres: the eye's place. The cells the window gains are cleared of what they held
 * when they were last in it, on the other side. Moving less than a cell does nothing.
 */
export function centreMarks(m: GroundMarks, x: number, z: number): void {
  const size = m.size;
  const col0 = Math.floor(x / m.cell) - size / 2;
  const row0 = Math.floor(z / m.cell) - size / 2;
  if (!m.placed) {
    m.col0 = col0;
    m.row0 = row0;
    m.placed = true;
    return;
  }
  const dx = col0 - m.col0;
  const dz = row0 - m.row0;
  if (dx === 0 && dz === 0) return;
  if (m.marked > 0) {
    if (Math.abs(dx) >= size || Math.abs(dz) >= size) clear(m, 0, 0, size, size);
    else {
      // The columns gained on the side the window moved to, over the whole height; then the rows, over the whole width.
      if (dx > 0) clear(m, m.col0 + size, 0, dx, size);
      else if (dx < 0) clear(m, col0, 0, -dx, size);
      if (dz > 0) clear(m, 0, m.row0 + size, size, dz);
      else if (dz < 0) clear(m, 0, row0, size, -dz);
    }
  }
  m.col0 = col0;
  m.row0 = row0;
}

/** Whether (x, z) is in the window, with `margin` metres to spare. */
export function marksHold(m: GroundMarks, x: number, z: number, margin = 0): boolean {
  if (!m.placed) return false;
  const lo = margin / m.cell;
  const cx = x / m.cell - m.col0;
  const cz = z / m.cell - m.row0;
  return cx >= lo && cz >= lo && cx <= m.size - lo && cz <= m.size - lo;
}

/**
 * Stamps a mark along the segment from (x0, z0) to (x1, z1), world metres, `half` metres to each side of it: `pressed` and
 * `torn` (0 to 1) at its middle, falling to nothing over `STAMP_EDGE` cells past its sides. A cell keeps the stronger of
 * what it held and what the stamp gives, so going over a mark again deepens nothing but renews it. A stamp outside the
 * window, or before the window is placed, leaves nothing.
 */
export function stampMarks(m: GroundMarks, x0: number, z0: number, x1: number, z1: number, half: number, pressed: number, torn: number): void {
  if (!m.placed) return;
  const p = Math.round(Math.min(Math.max(pressed, 0), 1) * 255);
  const t = Math.round(Math.min(Math.max(torn, 0), 1) * 255);
  if (p === 0 && t === 0) return;
  const { size, cell, data, live } = m;
  const reach = half + STAMP_EDGE * cell;
  // The cells the stamp can touch, held to the window.
  const ca = Math.max(Math.floor((Math.min(x0, x1) - reach) / cell), m.col0);
  const cb = Math.min(Math.floor((Math.max(x0, x1) + reach) / cell), m.col0 + size - 1);
  const ra = Math.max(Math.floor((Math.min(z0, z1) - reach) / cell), m.row0);
  const rb = Math.min(Math.floor((Math.max(z0, z1) + reach) / cell), m.row0 + size - 1);
  if (ca > cb || ra > rb) return;
  const sx = x1 - x0;
  const sz = z1 - z0;
  const len2 = sx * sx + sz * sz;
  let any = false;
  for (let r = ra; r <= rb; r++) {
    const row = wrap(r, size);
    const pz = (r + 0.5) * cell;
    for (let c = ca; c <= cb; c++) {
      const px = (c + 0.5) * cell;
      // How far the cell's middle is from the segment.
      const along = len2 > 0 ? Math.min(Math.max(((px - x0) * sx + (pz - z0) * sz) / len2, 0), 1) : 0;
      const dx = px - (x0 + sx * along);
      const dz = pz - (z0 + sz * along);
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d >= reach) continue;
      const share = d <= half ? 1 : (reach - d) / (reach - half);
      const at = (row * size + wrap(c, size)) * MARK_BYTES;
      const was = data[at] !== 0 || data[at + 1] !== 0;
      const np = Math.round(p * share);
      const nt = Math.round(t * share);
      let changed = false;
      if (np > (data[at] as number)) {
        data[at] = np;
        changed = true;
      }
      if (nt > (data[at + 1] as number)) {
        data[at + 1] = nt;
        changed = true;
      }
      if (changed) {
        any = true;
        if (!was) {
          live[row] = (live[row] as number) + 1;
          m.marked++;
        }
      }
    }
  }
  if (any) touch(m, ca, ra, cb - ca + 1, rb - ra + 1);
}

/**
 * Fades the marks by `dt` seconds: the fading goes round the field's rows once in `SWEEP_SECONDS`, and takes from each row it
 * reaches what that long is worth, so a pressed cell is gone in `PRESS_SECONDS` and a torn one in `TORN_SECONDS`. Rows with no
 * mark cost nothing.
 */
export function fadeMarks(m: GroundMarks, dt: number): void {
  const { size, data, live } = m;
  if (m.marked === 0 || !(dt > 0)) return;
  m.owed += size * Math.min(dt, SWEEP_SECONDS) / SWEEP_SECONDS;
  const rows = Math.min(Math.floor(m.owed), size);
  if (rows <= 0) return;
  m.owed -= rows;
  const lessP = Math.max(1, Math.round(255 * SWEEP_SECONDS / PRESS_SECONDS));
  const lessT = Math.max(1, Math.round(255 * SWEEP_SECONDS / TORN_SECONDS));
  for (let k = 0; k < rows; k++) {
    const row = m.sweep;
    m.sweep = wrap(m.sweep + 1, size);
    if (live[row] === 0) continue;
    let left = 0;
    for (let i = 0; i < size; i++) {
      const at = (row * size + i) * MARK_BYTES;
      const p = data[at] as number;
      const t = data[at + 1] as number;
      if (p === 0 && t === 0) continue;
      const np = p > lessP ? p - lessP : 0;
      const nt = t > lessT ? t - lessT : 0;
      data[at] = np;
      data[at + 1] = nt;
      if (np !== 0 || nt !== 0) left++;
    }
    m.marked -= (live[row] as number) - left;
    live[row] = left;
    m.dirty.push({ x: 0, y: row, w: size, h: 1 });
  }
  if (m.dirty.length > DIRTY_MOST) touch(m, 0, 0, 0, 0);
}

/** The rectangles that changed since this was last asked, which are then forgotten. The list is the caller's until the next call. */
export function takeDirty(m: GroundMarks, out: MarkRect[] = []): MarkRect[] {
  out.length = 0;
  for (const r of m.dirty) if (r.w > 0 && r.h > 0) out.push(r);
  m.dirty.length = 0;
  return out;
}

/** How pressed and how torn the ground is at (x, z), 0 to 1 each, at the cell's own value (no blend with its neighbours): what a test or a tool reads. */
export function marksAt(m: GroundMarks, x: number, z: number, out: { pressed: number; torn: number } = { pressed: 0, torn: 0 }): { pressed: number; torn: number } {
  out.pressed = 0;
  out.torn = 0;
  if (!marksHold(m, x, z)) return out;
  const at = (wrap(Math.floor(z / m.cell), m.size) * m.size + wrap(Math.floor(x / m.cell), m.size)) * MARK_BYTES;
  out.pressed = (m.data[at] as number) / 255;
  out.torn = (m.data[at + 1] as number) / 255;
  return out;
}

/** The field's cells a side and its cell's size in metres, by quality tier: the low tier keeps half the cells at a coarser size, a quarter of the bytes. */
export const GROUND_MARKS_LOW = { size: 512, cell: 0.125 } as const;
export const GROUND_MARKS_FULL = { size: 1024, cell: 0.1 } as const;

/**
 * What a game is handed to leave and read the ground's marks with, and to push foliage aside (`RenderMakeLate.marks`), over the
 * renderer's `field` and its `pushers`: `FOLIAGE_PUSHERS` of (x, z, radius, strength), which the renderer writes to the frame's
 * block each frame. What the game set stays until it sets it again; an index out of range is ignored.
 */
export function marksHandle(field: GroundMarks, pushers: Float32Array): {
  stamp(x0: number, z0: number, x1: number, z1: number, half: number, pressed: number, torn: number): void;
  at(x: number, z: number): { pressed: number; torn: number };
  push(index: number, x: number, z: number, radius: number, strength: number): void;
  pushNone(): void;
  readonly pushers: number;
} {
  return {
    stamp: (x0, z0, x1, z1, half, pressed, torn) => stampMarks(field, x0, z0, x1, z1, half, pressed, torn),
    at: (x, z) => marksAt(field, x, z),
    push: (index, x, z, radius, strength) => {
      if (!Number.isInteger(index) || index < 0 || index >= FOLIAGE_PUSHERS) return;
      pushers[index * 4] = x;
      pushers[index * 4 + 1] = z;
      pushers[index * 4 + 2] = radius;
      pushers[index * 4 + 3] = strength;
    },
    pushNone: () => {
      for (let i = 0; i < FOLIAGE_PUSHERS; i++) pushers[i * 4 + 2] = 0;
    },
    pushers: FOLIAGE_PUSHERS,
  };
}
