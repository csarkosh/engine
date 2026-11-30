/**
 * A river's and an estuary's cross-section, as the drawn water reads it: the ground's height across the water at one place, relative to the water's level, rebuilt from a few numbers a vertex of the ribbon carries
 * (`riverRibbon.ts`) so that the water's depth under each pixel, and where its edge stands, are analytic and not a depth interpolated across triangles. It is the arithmetic of the sim's own stage (`valleyInto`: the floor's
 * top, then the dredged channel's carve, the estuary basin's and the river's, each `h - m * pos(h - bed)`, and the gravel bar laid over the last), without the derivatives: the shader's text (`shaders/river/section.wgsl`) is
 * this function statement for statement, and `test/game/riverRibbon.test.ts` holds it to the sample's ground.
 *
 * - **Coordinates.** `o` is the signed distance across the section: from the river's centre line moved by the cut's edge noise where there is a river, from the valley's axis where there is none. Its sign is the side (+z positive).
 * - **Carves.** Three, applied in this order: the channel (`CHANNEL_DEPTH` m under the sea, flat to `CHANNEL_FLAT` and out to `CHANNEL_REACH`, each scaled by the bank's wander), the basin (`BASIN_DEPTH`, its half-width `wb`, banks of `BASIN_RUN`)
 *   and the river's cut (its bed, half-width and run). A carve is `bed` (m over the water's level), `a` (the flat half-width), `r` (the run) and `w` (its weight, 0 where it is not).
 * - **The river's bed** across: the level bed (riffles in it) and a pool's scoop of the bed's own width, centred half way to the outer bank (`poolAmp`, its side `poolSk`, its width scale `hq`).
 *
 * Loads nothing: the shader's constants are written into its text from here, and a test holds the two together.
 */
import { CARVE_SOFT, RIVER_BAR_AT, RIVER_BAR_HALF } from "../sim/valleys.js";

/** The soft margin of a carve (m), and the bar's place and half-width across the bank's run: the sim's, repeated in `section.wgsl`. */
export const SECTION_SOFT = CARVE_SOFT;
export const SECTION_BAR_AT = RIVER_BAR_AT;
export const SECTION_BAR_HALF = RIVER_BAR_HALF;

/** One carve of a section: its bed's height over the water's level, the half-width it is flat over, its run, and its weight. */
export type SectionCarve = { bed: number; a: number; r: number; w: number };

/** A cross-section at one place, as the vertices of the ribbon carry it. */
export type Section = {
  /** The ground's top over the water's level, before any carve. */
  top: number;
  /** The channel's, the basin's and the river's carves, in the order they are laid. */
  carves: [SectionCarve, SectionCarve, SectionCarve];
  /** The gravel bar's height, and the pool's scoop: its depth, its side (the sign of the bend) and the width it is cut over. */
  bar: number;
  poolAmp: number;
  poolSk: number;
  hq: number;
};

export function newSection(): Section {
  return {
    top: 0,
    carves: [{ bed: 0, a: 0, r: 0, w: 0 }, { bed: 0, a: 0, r: 0, w: 0 }, { bed: 0, a: 0, r: 0, w: 0 }],
    bar: 0,
    poolAmp: 0,
    poolSk: 1,
    hq: 1,
  };
}

/** Quintic smootherstep over [0, 1], clamped. */
export function sectionStep(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** The sim's softened `max(0, d)`: 0 below `-m`, `d` above `m`, a cubic between. */
export function sectionPos(d: number, m: number): number {
  if (d <= -m) return 0;
  if (d >= m) return d;
  const t = (d + m) / (2 * m);
  return m * t * t * t * (2 - t);
}

/**
 * The ground's height over the water's level across the section: the channel's and the basin's carves read `o1`, the distance across from the valley's axis, the river's carve, its bar and a pool's scoop read `o2`, the distance from
 * the river's centre line (moved by the cut's edge noise). Where there is no river `o2` is `o1` and the river's weight is 0.
 */
export function sectionGround(sec: Section, o1: number, o2: number): number {
  let h = sec.top;
  const a1 = o1 < 0 ? -o1 : o1;
  const a2 = o2 < 0 ? -o2 : o2;
  for (let i = 0; i < 3; i++) {
    const c = sec.carves[i] as SectionCarve;
    const ao = i === 2 ? a2 : a1;
    if (c.w <= 0 || c.r <= 0 || ao >= c.a + c.r) continue;
    let bed = c.bed;
    if (i === 2 && sec.poolAmp !== 0) {
      const w = -sec.poolSk * (o2 / sec.hq) - 0.5;
      bed -= sec.poolAmp * (1 - sectionStep(w < 0 ? -w : w));
    }
    const m = c.w * (1 - sectionStep((ao - c.a) / c.r));
    h -= m * sectionPos(h - bed, SECTION_SOFT);
  }
  const river = sec.carves[2];
  if (river.w > 0 && river.r > 0 && sec.bar !== 0) {
    const tau = (a2 - river.a) / river.r;
    if (tau < 1) {
      const p = (tau - SECTION_BAR_AT) / SECTION_BAR_HALF;
      h += sec.bar * (1 - sectionStep(p < 0 ? -p : p));
    }
  }
  return h;
}
