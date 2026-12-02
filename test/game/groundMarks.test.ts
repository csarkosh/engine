import { describe, expect, it } from "vitest";
import {
  MARK_BYTES, PRESS_SECONDS, SWEEP_SECONDS, TORN_SECONDS, centreMarks, createGroundMarks, fadeMarks, marksAt, marksHold, stampMarks, takeDirty,
  type GroundMarks,
} from "../../src/game/groundMarks.js";

/** A field of 64 cells of a quarter metre (16 m a side), its window round (x, z). */
function field(x = 0, z = 0): GroundMarks {
  const m = createGroundMarks(64, 0.25);
  centreMarks(m, x, z);
  return m;
}

/** How many cells hold a mark, counted from the bytes. */
function counted(m: GroundMarks): number {
  let n = 0;
  for (let i = 0; i < m.data.length; i += MARK_BYTES) if (m.data[i] !== 0 || m.data[i + 1] !== 0) n++;
  return n;
}

/** The area the dirty rectangles cover, cells, and whether each lies inside the field. */
function dirtyArea(m: GroundMarks): number {
  let area = 0;
  for (const r of takeDirty(m)) {
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(m.size);
    expect(r.y + r.h).toBeLessThanOrEqual(m.size);
    area += r.w * r.h;
  }
  return area;
}

describe("the marks left on the ground", () => {
  it("is a power of two of cells, and refuses another size or a cell of no length", () => {
    expect(() => createGroundMarks(100, 0.1)).toThrow();
    expect(() => createGroundMarks(8, 0.1)).toThrow();
    expect(() => createGroundMarks(64, 0)).toThrow();
    const m = createGroundMarks(64, 0.25);
    expect(m.data.length).toBe(64 * 64 * MARK_BYTES);
    expect(m.marked).toBe(0);
  });

  it("holds nothing before its window is placed, and then the square of its size round the eye", () => {
    const m = createGroundMarks(64, 0.25);
    expect(marksHold(m, 0, 0)).toBe(false);
    stampMarks(m, 0, 0, 1, 0, 0.2, 1, 1);
    expect(m.marked).toBe(0);
    centreMarks(m, 100, -40);
    expect(marksHold(m, 100, -40)).toBe(true);
    expect(marksHold(m, 107.9, -47.9)).toBe(true);
    expect(marksHold(m, 108.1, -40)).toBe(false);
    expect(marksHold(m, 100, -31.9)).toBe(false);
    expect(marksHold(m, 107, -40, 2)).toBe(false);
  });

  it("stamps a mark along a segment: full under it, softer at its sides, nothing beyond", () => {
    const m = field();
    stampMarks(m, -2, 0.2, 2, 0.2, 0.25, 0.8, 0.4);
    // Under the line.
    expect(marksAt(m, 0, 0.2).pressed).toBeCloseTo(0.8, 2);
    expect(marksAt(m, 0, 0.2).torn).toBeCloseTo(0.4, 2);
    // Two cells out, its middle past the half width and inside the soft edge.
    const edge = marksAt(m, 0, 0.6).pressed;
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(0.8);
    // Well clear, and past the ends.
    expect(marksAt(m, 0, 1.2).pressed).toBe(0);
    expect(marksAt(m, 3, 0.2).pressed).toBe(0);
    expect(m.marked).toBe(counted(m));
    expect(m.marked).toBeGreaterThan(30);
  });

  it("keeps the stronger of what a cell held and what a stamp gives it", () => {
    const m = field();
    stampMarks(m, 0, 0, 1, 0, 0.2, 0.9, 0.1);
    stampMarks(m, 0, 0, 1, 0, 0.2, 0.3, 0.6);
    expect(marksAt(m, 0.5, 0.1).pressed).toBeCloseTo(0.9, 2);
    expect(marksAt(m, 0.5, 0.1).torn).toBeCloseTo(0.6, 2);
    const before = m.marked;
    takeDirty(m);
    // A weaker stamp over the same ground changes nothing, and so asks for no upload.
    stampMarks(m, 0, 0, 1, 0, 0.2, 0.2, 0.2);
    expect(m.marked).toBe(before);
    expect(takeDirty(m).length).toBe(0);
    // Nor does a stamp of no strength, or one outside the window.
    stampMarks(m, 0, 0, 1, 0, 0.2, 0, 0);
    stampMarks(m, 50, 50, 51, 50, 0.2, 1, 1);
    expect(takeDirty(m).length).toBe(0);
  });

  it("says what changed as rectangles inside the field: a stamp's own box, split where it crosses the field's edge", () => {
    const m = field();
    stampMarks(m, 0.6, 0.6, 1.1, 0.6, 0.25, 1, 0);
    // A few cells, not the field.
    const small = dirtyArea(m);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(80);
    expect(takeDirty(m).length).toBe(0);
    // The window round the origin holds columns -32 to 31: world x = 0 is the field's column 0, so a stamp across it wraps.
    stampMarks(m, -0.6, 3, 0.6, 3, 0.25, 1, 0);
    const rects = takeDirty(m);
    expect(rects.length).toBe(2);
    expect(rects.some((r) => r.x === 0)).toBe(true);
    expect(rects.some((r) => r.x + r.w === m.size)).toBe(true);
  });

  it("clears what the window gains as the eye moves, so a mark left behind does not come back on the other side", () => {
    const m = field();
    stampMarks(m, -7, 0, -6, 0, 0.25, 1, 1);
    expect(marksAt(m, -6.5, 0).pressed).toBe(1);
    takeDirty(m);
    // Three metres on: the mark is out of the window, and the cells that hold it are the window's new right side.
    centreMarks(m, 3, 0);
    expect(m.marked).toBe(0);
    expect(counted(m)).toBe(0);
    expect(marksAt(m, 9.5, 0).pressed).toBe(0);
    expect(dirtyArea(m)).toBeGreaterThan(0);
    // A mark that stays in the window stays.
    const n = field();
    stampMarks(n, 0, 0, 1, 0, 0.25, 1, 1);
    centreMarks(n, 3, 2);
    expect(marksAt(n, 0.5, 0.1).pressed).toBe(1);
    expect(n.marked).toBe(counted(n));
    // Moving by less than a cell, or with no marks, clears and uploads nothing.
    takeDirty(n);
    centreMarks(n, 3.1, 2.1);
    expect(takeDirty(n).length).toBe(0);
  });

  it("clears everything when the eye is put a field's width away", () => {
    const m = field();
    stampMarks(m, 0, 0, 2, 2, 0.25, 1, 1);
    centreMarks(m, 400, -300);
    expect(m.marked).toBe(0);
    expect(counted(m)).toBe(0);
  });

  it("fades by itself: pressed grass is up again in its time, torn earth long after, and then nothing is left to fade", () => {
    const m = field();
    stampMarks(m, -1, 0, 1, 0, 0.25, 1, 1);
    const frames = (seconds: number): void => {
      for (let t = 0; t < seconds; t += 1 / 60) fadeMarks(m, 1 / 60);
    };
    frames(PRESS_SECONDS / 2);
    const half = marksAt(m, 0, 0.1);
    expect(half.pressed).toBeGreaterThan(0.35);
    expect(half.pressed).toBeLessThan(0.65);
    expect(half.torn).toBeGreaterThan(0.8);
    frames(PRESS_SECONDS / 2 + 2 * SWEEP_SECONDS);
    expect(marksAt(m, 0, 0.1).pressed).toBe(0);
    expect(marksAt(m, 0, 0.1).torn).toBeGreaterThan(0.6);
    expect(m.marked).toBe(counted(m));
    frames(TORN_SECONDS);
    expect(m.marked).toBe(0);
    expect(counted(m)).toBe(0);
    // With nothing left, fading costs no upload.
    takeDirty(m);
    frames(5);
    expect(takeDirty(m).length).toBe(0);
  });

  it("uploads only the rows the fading reached that hold a mark", () => {
    const m = field();
    stampMarks(m, 0, 2, 1, 2, 0.1, 1, 1);
    takeDirty(m);
    // One whole turn of the fading: every marked row once, no other.
    fadeMarks(m, SWEEP_SECONDS);
    const rects = takeDirty(m);
    expect(rects.length).toBeGreaterThan(0);
    expect(rects.length).toBeLessThan(8);
    for (const r of rects) {
      expect(r.w).toBe(m.size);
      expect(r.h).toBe(1);
    }
  });

  it("joins many changes into one box rather than keeping a long list", () => {
    const m = field();
    for (let i = 0; i < 60; i++) stampMarks(m, -7 + i * 0.2, -7 + i * 0.2, -7 + i * 0.2 + 0.1, -7 + i * 0.2, 0.1, 1, 0);
    expect(takeDirty(m).length).toBeLessThan(26);
  });
});
