/**
 * A river's and an estuary's water as a ribbon of triangles, pure and with no engine (`lite/riverMeshes.ts` streams and draws it): a flat surface at the water's level along a valley, in cells of fixed x, three levels of detail
 * (`RIBBON_LEVELS`). Its columns stand at fixed x (`ribbonStationX`) and its rows are offsets in z from the valley's line, so a cell's edge columns are bit-equal with the next cell's, whatever the level.
 *
 * - **What a vertex is.** A position (x, level + `RIBBON_LIFT`, z) and 28 floats (`RIBBON_FLOATS`): the cross-section's numbers (`riverSection.ts`: the ground's top and three carves over the water's level, the bar, the pool's
 *   scoop) and where the vertex stands in them (`o1` from the valley's axis, `o2` from the river's centre line moved by the cut's edge noise), the water's velocity, the riffle's and the pool's shares, the foam's age and the
 *   hand-over's weight. The shader finds the water's depth under each pixel from them, analytically, and where the water ends; the geometry only has to cover it: the waterline is found on the CPU (`sectionWaterline`) and a
 *   column stands on it and one `RIBBON_OVERHANG` beyond, so the surface runs under the bank and the ground cuts it, as it does in the world.
 * - **The estuary too** (from the narrows under the coast highway's bridge to the head of tide and on): the same ribbon at level 0, its columns along the banks (the waterline and its overhang, the basin's edge, the dredged channel's
 *   edge, the centre) and its section the channel's and the basin's carves; where the river's cut begins (`RIVER_CUT_FROM` short of the head of tide) the river's carve is laid over them, as the ground does.
 * - **Dry stretches.** A station where the water is not 2 cm deep at the centre is dropped (a divide's swale), and a cell with none makes no mesh.
 *
 * The valley's numbers are read through `RiverHooks` (`TerrainVariant.river`): registers read at once, so each is copied out before the next is asked. Render-side only: `Math.sqrt`, `Math.pow` and the rest are fine here.
 */
import type { EstuaryStation, RiverHooks, RiverStation, RiverValley } from "../sim/terrain.js";
import {
  BASIN_DEPTH, BASIN_RUN, CHANNEL_DEPTH, CHANNEL_FLAT, CHANNEL_REACH, CROSSFALL, CROSSFALL_SOFT, RIVER_STAGE,
} from "../sim/valleys.js";
import { newSection, sectionGround, sectionStep, type Section } from "./riverSection.js";
import { TREE_FLOATS, treesInto } from "./riverTrees.js";
import { finish, sliceDue, type Slices } from "./syncJobs.js";

/** A level of detail: the cell's length along x (m), the columns' spacing, and how many columns stand across the water either side of the centre. */
export type RibbonLevel = { readonly cell: number; readonly dx: number; readonly across: number };
export const RIBBON_LEVELS: readonly RibbonLevel[] = [
  { cell: 128, dx: 2, across: 5 },
  { cell: 512, dx: 8, across: 3 },
  { cell: 2048, dx: 32, across: 2 },
];
export type RibbonLod = 0 | 1 | 2;

/** How far over the water's level the surface stands (m): the ground at the waterline is the level, and a surface at it would fight with it. */
export const RIBBON_LIFT = 0.01;
/**
 * How far past the waterline the surface runs, by level (m): under the bank, where the ground cuts it. Where the estuary's basin or channel is the section's, the estuary's banks stand on the floor's
 * relief, which the section has no number for (a metre or two of it where the basin is opening, over a bank that climbs 1 in 2): they run farther, `RIBBON_OVERHANG_ESTUARY`.
 */
export const RIBBON_OVERHANG: readonly number[] = [1.5, 2, 4];
export const RIBBON_OVERHANG_ESTUARY: readonly number[] = [5, 6, 8];
/** Where the water is shallower than this at the centre (m), the station is dropped. */
export const RIBBON_DRY = 0.02;
/** The hand-over at the narrows: the weight ramps from 0 to 1 over this many metres inland of the highway. */
export const RIBBON_HANDOVER = 10;
/** The floats of a vertex's record (ten vec4s: the section, the water, then the trees along each bank, `riverTrees.ts`), and its first fields' places. */
export const RIBBON_FLOATS = 40;
/** Where the trees' floats begin in a vertex's record. */
export const RIBBON_TREES_AT = 28;
/** The most the water may reach from the valley's line (m): the estuary's basin and its banks. */
export const RIBBON_REACH = 480;
/** The speed's bounds (m/s), and Manning's roughness. */
export const RIBBON_SPEED_MAX = 3.5;
export const RIBBON_MANNING = 0.04;
/** The least slope of the water the speed is worked out at: a reach over a flat bed still runs. */
export const RIBBON_SLOPE_MIN = 6e-4;

/** What a cell is made of, in the arrays a mesh takes. */
export type RibbonArrays = {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  /** The plugin's per-vertex record (`RIBBON_FLOATS` floats a vertex). */
  data: Float32Array;
  vertices: number;
  triangles: number;
  /** The cell's bounds: centre and radius. */
  bounds: { x: number; y: number; z: number; radius: number };
};

/** The x of station `j` of cell `i` at level `lod`. */
export function ribbonStationX(lod: RibbonLod, i: number, j: number): number {
  const level = RIBBON_LEVELS[lod] as RibbonLevel;
  return i * level.cell + j * level.dx;
}

/** The stations of a cell: `cell / dx + 1`. */
export function ribbonStations(lod: RibbonLod): number {
  const level = RIBBON_LEVELS[lod] as RibbonLevel;
  return level.cell / level.dx + 1;
}

/** The columns across a cell's width: either side of the centre, `across` and the centre's own for each side. */
export function ribbonColumns(lod: RibbonLod): number {
  return 2 * (RIBBON_LEVELS[lod] as RibbonLevel).across;
}

/** Everything the sim says of one station, copied out of its registers. */
type Station = {
  x: number;
  level: number;
  axis: number;
  fl: number;
  zb: number;
  zc: number;
  zcD: number;
  hasRiver: boolean;
  /** The sections either side (index 0 the -z side, 1 the +z side), with the riverside numbers they need. */
  sections: [Section, Section];
  /** Each side's basin half-width and channel reach: where the columns along the banks stand. */
  wb: [number, number];
  reach: [number, number];
  hw: number;
  velocity: [number, number];
  riffle: number;
  pool: number;
  foam: number;
  slack: number;
  wet: boolean;
  /** The ground's height at the centre over the level, and the metres of water over it at the river's centre. */
  centre: number;
  fade: number;
  /** Where the waterline stood last (the search's start), per side. */
  ow: [number, number];
};

function newStation(): Station {
  return {
    x: 0, level: 0, axis: 0, fl: 0, zb: 0, zc: 0, zcD: 0, hasRiver: false, sections: [newSection(), newSection()], wb: [0, 0], reach: [0, 0], hw: 0,
    velocity: [0, 0], riffle: 0, pool: 0, foam: 0, slack: 1, wet: false, centre: 0, fade: 1, ow: [0, 0],
  };
}

/** The ground's top over the water's level at the distance `vv` from the valley's axis: the floor and its crossfall. */
function topAt(fl: number, vv: number): number {
  return fl + CROSSFALL * (Math.sqrt(vv * vv + CROSSFALL_SOFT * CROSSFALL_SOFT) - CROSSFALL_SOFT);
}

/** Fills `out` with the station at `x` of valley `k`; false where the valley's water has not begun (short of the narrows). */
function stationInto(hooks: RiverHooks, seed: number, v: RiverValley, x: number, out: Station): boolean {
  const s = x - v.cx;
  if (s < v.sb) return false;
  const river: RiverStation | null = hooks.station(seed, v.k, x);
  let level = 0;
  let zc = 0;
  let zcD = 0;
  let cut = 0;
  let bed = 0;
  let riffleRise = 0;
  let slot = 0;
  let poolAmp = 0;
  let poolSk = 1;
  let hq = 1;
  let hw = 0;
  let runP = 0;
  let runM = 0;
  let barP = 0;
  let barM = 0;
  let flow = -1;
  let slack = 1;
  let riffle = 0;
  let pool = 0;
  let foam = 300;
  let levelD = 0;
  let stage = 1;
  let axis: number;
  let fl: number;
  if (river !== null) {
    level = river.level;
    levelD = river.levelD;
    zc = river.zc;
    zcD = river.zcD;
    cut = river.cut;
    bed = river.bed;
    riffleRise = river.riffleRise;
    slot = river.slot;
    poolAmp = river.poolAmp;
    poolSk = river.poolSk;
    hq = river.hq;
    hw = river.bedHalf;
    runP = river.runP;
    runM = river.runM;
    barP = river.barP;
    barM = river.barM;
    flow = river.flow;
    slack = river.slack;
    riffle = river.riffle;
    pool = river.pool;
    foam = river.foamAge;
    stage = river.stage;
    axis = river.axis;
    fl = river.fl;
  } else {
    axis = 0;
    fl = 0;
  }
  const est: EstuaryStation | null = hooks.estuary(seed, v.k, x);
  if (est === null) return false;
  if (river === null) {
    axis = est.a;
    fl = est.fl;
    zc = est.a;
  }
  out.x = x;
  out.level = level;
  out.axis = axis;
  out.fl = fl;
  out.hasRiver = river !== null;
  out.zc = zc;
  out.zcD = river !== null ? zcD : est.aD;
  // The columns' base line: the axis, drawn to the river's centre as its carve comes in.
  out.zb = axis + cut * (zc - axis);
  // The velocity: Manning's at the reach's normal depth, continuity from it (pools slow, riffles fast, a slough still); inland-draining or toward the sea.
  const depthC = Math.max(level - (bed + riffleRise - slot), 0.05);
  const normal = Math.max(RIVER_STAGE * stage, 0.05);
  const speed = river === null ? 0 : Math.min(RIBBON_SPEED_MAX, (1 / RIBBON_MANNING) * Math.pow(normal, 2 / 3) * Math.sqrt(Math.max(Math.abs(levelD), RIBBON_SLOPE_MIN)) * (normal / depthC) * (1 - slack));
  const norm = Math.sqrt(1 + out.zcD * out.zcD);
  out.velocity[0] = (flow * speed) / norm;
  out.velocity[1] = (flow * speed * out.zcD) / norm;
  out.riffle = riffle;
  out.pool = pool;
  out.foam = foam;
  out.slack = river === null ? 1 : slack;
  out.hw = hw;
  out.fade = 1;
  const runs = [runM, runP];
  const bars = [barM, barP];
  const wbs = [est.wbM, est.wbP];
  const kcs = [est.kcM, est.kcP];
  for (let i = 0; i < 2; i++) {
    const sec = out.sections[i] as Section;
    sec.top = 0;
    sec.bar = river !== null ? (bars[i] as number) : 0;
    sec.poolAmp = river !== null ? poolAmp : 0;
    sec.poolSk = poolSk;
    sec.hq = hq;
    const kc = kcs[i] as number;
    const channel = sec.carves[0];
    channel.bed = CHANNEL_DEPTH - level;
    channel.a = CHANNEL_FLAT * kc;
    channel.r = (CHANNEL_REACH - CHANNEL_FLAT) * kc;
    channel.w = est.chan;
    const basin = sec.carves[1];
    basin.bed = BASIN_DEPTH - level;
    basin.a = wbs[i] as number;
    basin.r = BASIN_RUN;
    basin.w = est.basin;
    const rc = sec.carves[2];
    rc.bed = bed + riffleRise - slot - level;
    rc.a = hw;
    rc.r = runs[i] as number;
    rc.w = river !== null ? cut : 0;
    out.wb[i] = basin.w > 0 ? basin.a : 0;
    out.reach[i] = channel.w > 0 ? channel.a + channel.r : 0;
  }
  return true;
}

/** The station's side section's ground over the level at the point `z` of the row (its `top` laid in: it depends on the point's own distance from the axis). */
function groundAtZ(hooks: RiverHooks, seed: number, v: RiverValley, st: Station, side: number, z: number): number {
  const sec = st.sections[side] as Section;
  const vv = z - st.axis;
  sec.top = topAt(st.fl, vv) - st.level;
  // The river's coordinate: from its centre line, moved by the cut's edge noise.
  const o2 = st.hasRiver ? z - st.zc + hooks.edge(seed, v.k, st.x, z) : vv;
  return sectionGround(sec, vv, o2);
}

/** The attribute record of one vertex into `data` at `at`: see `RIBBON_FLOATS`. */
function writeVertex(data: Float32Array, at: number, st: Station, side: number, o1: number, o2: number, top: number, fade: number, trees: Float32Array): void {
  const sec = st.sections[side] as Section;
  data[at] = o1;
  data[at + 1] = o2;
  data[at + 2] = top;
  data[at + 3] = sec.bar;
  for (let c = 0; c < 3; c++) {
    const carve = sec.carves[c as 0 | 1 | 2];
    data[at + 4 + 4 * c] = carve.bed;
    data[at + 5 + 4 * c] = carve.a;
    data[at + 6 + 4 * c] = carve.r;
    data[at + 7 + 4 * c] = carve.w;
  }
  data[at + 16] = sec.poolAmp;
  data[at + 17] = sec.poolSk;
  data[at + 18] = sec.hq;
  data[at + 19] = fade;
  data[at + 20] = st.velocity[0];
  data[at + 21] = st.velocity[1];
  data[at + 22] = st.riffle;
  data[at + 23] = st.pool;
  data[at + 24] = st.foam;
  data[at + 25] = st.slack;
  data[at + 26] = st.hasRiver ? 1 : 0;
  data[at + 27] = st.zcD;
  for (let i = 0; i < TREE_FLOATS; i++) data[at + RIBBON_TREES_AT + i] = trees[i] as number;
}

/**
 * Where the waterline stands on `side` (0 the -z side, 1 the +z side) of the station: the offset from `zb` of the first point, going outward, whose ground is at the level. Infinity where there is none within `RIBBON_REACH`.
 */
function waterlineOf(hooks: RiverHooks, seed: number, v: RiverValley, st: Station, side: number): number {
  const sign = side === 0 ? -1 : 1;
  const at = (t: number): number => groundAtZ(hooks, seed, v, st, side, st.zb + sign * t);
  if (at(0) >= 0) return 0;
  let lo = 0;
  let hi = Infinity;
  // The first guess is the station's own (a river's bank a third of the way up its run, an estuary's basin's edge and a little way up its bank), so the search reads nothing of the station before it and a column is the same bits in any cell.
  const sec = st.sections[side] as Section;
  const guess = sec.carves[2].w > 0 && sec.carves[2].r > 0 ? sec.carves[2].a + 0.35 * sec.carves[2].r : sec.carves[1].w > 0 ? sec.carves[1].a + 0.55 * sec.carves[1].r : sec.carves[0].a + 0.4 * sec.carves[0].r;
  const a = Math.max(0, guess - 5);
  const b = guess + 5;
  if (at(a) < 0 && at(b) >= 0) {
    lo = a;
    hi = b;
  } else {
    // Scan outward in steps that grow with the distance, to find the first crossing.
    let step = 1;
    let t = 0;
    while (t < RIBBON_REACH) {
      const n = Math.min(RIBBON_REACH, t + step);
      if (at(n) >= 0) {
        lo = t;
        hi = n;
        break;
      }
      t = n;
      step = Math.min(8, step * 1.5);
    }
    if (!Number.isFinite(hi)) return Infinity;
  }
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    if (at(mid) >= 0) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * The cell `i` of valley `k` at level `lod`: its arrays, or null where the cell has no water (short of the narrows, or dry throughout). The surface stands over the level of the water at each station, so a river's slope is a slope
 * of the ribbon; where it passes a seam of cells the columns are the same bits.
 */
export function ribbonCell(hooks: RiverHooks, seed: number, k: number, lod: RibbonLod, i: number): RibbonArrays | null {
  return finish(ribbonCellSlices(hooks, seed, k, lod, i));
}

/** `ribbonCell` as a job's slices: a slice ends by the scheduler's clock between two stations. */
export function* ribbonCellSlices(hooks: RiverHooks, seed: number, k: number, lod: RibbonLod, i: number): Slices<RibbonArrays | null> {
  const v = hooks.valley(seed, k);
  const level = RIBBON_LEVELS[lod] as RibbonLevel;
  const stations = ribbonStations(lod);
  if (ribbonStationX(lod, i, stations - 1) < v.cx + v.sb) return null;
  const across = level.across;
  const columns = 2 * across;
  const st = newStation();
  const trees = new Float32Array(TREE_FLOATS);
  // The cell's stations first (the registers are read at once), the columns' offsets as they are found.
  const offsets = new Float64Array(stations * columns);
  const zs = new Float64Array(stations * columns);
  const wet = new Uint8Array(stations);
  const records: { data: Float32Array } = { data: new Float32Array(stations * columns * RIBBON_FLOATS) };
  const levels = new Float64Array(stations);
  const flows = new Float64Array(stations * 2);
  let any = false;
  let lastOw: [number, number] = [0, 0];
  for (let j = 0; j < stations; j++) {
    if (sliceDue(6)) yield;
    const x = ribbonStationX(lod, i, j);
    levels[j] = 0;
    if (!stationInto(hooks, seed, v, x, st)) continue;
    levels[j] = st.level;
    // Dry: the water at the river's centre is not 2 cm deep.
    st.centre = groundAtZ(hooks, seed, v, st, 1, st.zb);
    st.wet = st.centre < -RIBBON_DRY;
    // The hand-over at the narrows, which the shader roughens with a noise.
    const into = x - (v.cx + v.sb);
    st.fade = sectionStep(into / RIBBON_HANDOVER);
    if (!st.wet) continue;
    // The trees along the banks, for the water's reflection: a function of x alone (nodes every 8 m), read where the river is a river's.
    trees.fill(0);
    if (st.hasRiver) {
      treesInto(hooks, seed, k, x, trees, 0);
      if (sliceDue(20)) yield;
    }
    const ow: [number, number] = [0, 0];
    for (let side = 0; side < 2; side++) {
      const found = waterlineOf(hooks, seed, v, st, side);
      ow[side] = Number.isFinite(found) ? found : (lastOw[side] as number);
      st.ow[side] = ow[side] as number;
    }
    if (!Number.isFinite(ow[0]) || !Number.isFinite(ow[1])) continue;
    lastOw = ow;
    wet[j] = 1;
    any = true;
    flows[2 * j] = st.velocity[0];
    flows[2 * j + 1] = st.velocity[1];
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const w = ow[side] as number;
      const overhang = ((st.sections[side] as Section).carves[0].w > 0 || (st.sections[side] as Section).carves[1].w > 0 ? RIBBON_OVERHANG_ESTUARY : RIBBON_OVERHANG)[lod] as number;
      // The columns of this side, from the centre out: along the banks where the estuary has them (the channel's reach, the basin's edge), then the waterline and its overhang.
      const list = new Array<number>(across).fill(0);
      list[across - 1] = w + overhang;
      if (across >= 3) list[across - 2] = w;
      if (across >= 5) {
        const reach = st.reach[side] as number;
        const basin = st.wb[side] as number;
        list[1] = Math.min(w, reach > 0 ? reach : 0.4 * w);
        list[2] = Math.min(w, Math.max(list[1] as number, basin > 0 ? basin : 0.7 * w));
      }
      // The side's columns are ordered from the centre out, as they are stored: this side's centre first.
      for (let c = 0; c < across; c++) {
        const col = side === 0 ? across - 1 - c : across + c;
        const t = list[c] as number;
        offsets[j * columns + col] = sign * t;
        zs[j * columns + col] = st.zb + sign * t;
      }
      for (let c = 0; c < across; c++) {
        const col = side === 0 ? across - 1 - c : across + c;
        const z = zs[j * columns + col] as number;
        const vv = z - st.axis;
        const top = topAt(st.fl, vv) - st.level;
        const o2 = st.hasRiver ? z - st.zc + hooks.edge(seed, v.k, st.x, z) : vv;
        writeVertex(records.data, (j * columns + col) * RIBBON_FLOATS, st, side, vv, o2, top, st.fade, trees);
      }
    }
  }
  if (!any) return null;
  // The surface's arrays: a vertex a station and a column, a quad where both stations are wet and the two columns are on one side.
  const vertices = stations * columns;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let j = 0; j < stations; j++) {
    const x = ribbonStationX(lod, i, j);
    for (let c = 0; c < columns; c++) {
      const n = j * columns + c;
      const z = wet[j] === 1 ? (zs[n] as number) : 0;
      const y = (levels[j] as number) + RIBBON_LIFT;
      positions[3 * n] = x;
      positions[3 * n + 1] = y;
      positions[3 * n + 2] = z;
      normals[3 * n + 1] = 1;
      uvs[2 * n] = x * 0.1;
      uvs[2 * n + 1] = z * 0.1;
      if (wet[j] === 1) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const idx: number[] = [];
  for (let j = 0; j + 1 < stations; j++) {
    if (wet[j] !== 1 || wet[j + 1] !== 1) continue;
    for (let c = 0; c + 1 < columns; c++) {
      // The two centre columns belong to different sides: no triangle between them.
      if (c === across - 1) continue;
      const a = j * columns + c;
      const b = a + 1;
      const d = (j + 1) * columns + c;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  if (idx.length === 0) return null;
  const indices = Uint32Array.from(idx);
  const cx = 0.5 * (x0 + x1);
  const cz = 0.5 * (z0 + z1);
  const cy = 0.5 * (y0 + y1);
  const radius = 0.5 * Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0) + (z1 - z0) * (z1 - z0));
  void flows;
  void offsets;
  return { positions, normals, uvs, indices, data: records.data, vertices, triangles: indices.length / 3, bounds: { x: cx, y: cy, z: cz, radius } };
}

/** The ribbon's water at a place, read by a body afloat: the level there and its slope along x (the water's own, `levelD`), and the ground's height over the level. */
export type RibbonWater = { level: number; levelD: number; ground: number; river: boolean };

const WATER_STATION = newStation();
const WATER_OUT: RibbonWater = { level: 0, levelD: 0, ground: 0, river: false };

/**
 * The ground over the water's level at (x, z) of the valley nearest, by the section the ribbon's vertices carry (so the water is where the ribbon draws it), and the level there. Null seaward of the narrows (the sea's), or where the valley has
 * no water at x. The record is the same each time: read it at once.
 */
export function ribbonWaterAt(hooks: RiverHooks, seed: number, x: number, z: number): RibbonWater | null {
  const k = hooks.valleyAt(seed, z);
  const v = hooks.valley(seed, k);
  const st = WATER_STATION;
  if (!stationInto(hooks, seed, v, x, st)) return null;
  const side = z >= st.zb ? 1 : 0;
  const ground = groundAtZ(hooks, seed, v, st, side, z);
  const river = hooks.station(seed, k, x);
  WATER_OUT.level = st.level;
  WATER_OUT.levelD = river === null ? 0 : river.levelD;
  WATER_OUT.ground = ground;
  WATER_OUT.river = st.hasRiver;
  return WATER_OUT;
}
