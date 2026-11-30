/**
 * The highway's paint, evaluated per fragment. The
 * centerline x is a pure function of z (the olympic variant's `roadCenterX`
 * hook), so it is baked into a 1-D table over the drawn extent and the
 * terrain fragment shader computes the signed road offset u per pixel. The
 * bands are the ones `classifySurface` used to bake into vertex colours,
 * now exact at every distance: verge tint, gravel shoulder over the pebble
 * texture, asphalt over its own texture in the road's (u, z) frame, and a
 * dashed centerline with per-dash wear. Asphalt also takes its own slice
 * (layer index 5) of the ground's relief arrays (`lite/groundTextures.ts`) — normal
 * perturbation, roughness and F0 — mixed
 * into the `normalW`/`terrainRough`/`terrainF0` locals the ground blend
 * already wrote, so a road never reverts to flat asphalt where the ground
 * layers around it show relief.
 *
 * Pure and Babylon-free (architecture test): the bands' constants and a
 * TypeScript mirror of the arithmetic the terrain's fragment stage runs
 * after its ground blend (`lite/terrainPlugins.ts`, the road's block), so
 * the tests can pin the bands.
 *
 * Renderer-only by construction: nothing here is a tunable. `ROAD_PAINT_END`
 * mirrors sim/road.ts's ROAD_CORRIDOR_HALF (30) — retune both together or
 * the paint band desyncs from the earthworks.
 */
import { clamp01, mixRgb, type Rgb } from "./colour.js";

export const ROAD_PAINT_END = 30;
export const ROAD_ASPHALT_HALF = 3.5;
export const ROAD_SHOULDER_HALF = 5.5;
export const ROAD_LINE_HALF = 0.15;
export const ROAD_DASH_PERIOD = 12;
export const ROAD_DASH_ON = 3;
/** Fraction of dashes that survived the years. */
export const ROAD_DASH_KEEP = 0.65;
/** Design soft-edge half-widths (m). The shader widens each to the fragment
 * derivative of |u| so the band does not alias at range, never narrower. */
export const ROAD_ASPHALT_EDGE = 0.4;
export const ROAD_LINE_EDGE = 0.2;
export const ROAD_LINE_STRENGTH = 0.55;
export const ROAD_VERGE_STRENGTH = 0.5;

export const ASPHALT: Rgb = { r: 0.14, g: 0.14, b: 0.15 };
export const CENTERLINE: Rgb = { r: 0.42, g: 0.36, b: 0.18 };
export const GRAVEL: Rgb = { r: 0.3, g: 0.28, b: 0.24 };
export const VERGE: Rgb = { r: 0.17, g: 0.14, b: 0.1 };

/** Centerline table: 2560 texels at 4 m, ±5120 m about a centre, recentred
 * after 768 m of drift. Ring 6 reaches 4096 + 128 m from the camera, so
 * 768 + 4224 = 4992 m stays inside the half span with 128 m to spare. */
export const ROAD_TABLE_N = 2560;
export const ROAD_TABLE_STEP = 4;
export const ROAD_TABLE_HALF_SPAN = (ROAD_TABLE_N / 2) * ROAD_TABLE_STEP;
export const ROAD_TABLE_RECENTRE = 768;

export type RoadCenterX = (seed: number, z: number) => number;

/** World z of texel 0 for a table centred on `centreZ`. */
export function roadTableZ0(centreZ: number): number {
  return centreZ - ROAD_TABLE_HALF_SPAN;
}

/** Fill (or refill) the table: texel i holds the hook at z0 + i·step. */
export function buildRoadTable(seed: number, centreZ: number, centerX: RoadCenterX, out?: Float32Array): Float32Array {
  const table = out ?? new Float32Array(ROAD_TABLE_N);
  const z0 = roadTableZ0(centreZ);
  for (let i = 0; i < ROAD_TABLE_N; i++) table[i] = centerX(seed, z0 + i * ROAD_TABLE_STEP);
  return table;
}

export function roadTableStale(centreZ: number, camZ: number): boolean {
  return Math.abs(camZ - centreZ) > ROAD_TABLE_RECENTRE;
}

/**
 * The road inland's table (the second row of the road's texture): texel i holds the road's centre z at
 * `roadTableZ0(centreX) + i * ROAD_TABLE_STEP` in x, of the valley `k` the eye is nearest, or `ROAD_NONE` (far past every band) where it has no road
 * there (before its start). The fragment stage reads the signed offset across it as `(z - zc) / sqrt(1 + zc'^2)`, with the slope from two texels.
 */
export const ROAD_NONE = 1e9;

export type InlandCentreZ = (seed: number, k: number, x: number) => number | null;

/** Fill (or refill) the inland row: texel i the hook of valley `k` at `x0 + i * step`, or `ROAD_NONE`. */
export function buildInlandTable(seed: number, k: number, centreX: number, hook: InlandCentreZ, out: Float32Array, at = 0): Float32Array {
  const x0 = roadTableZ0(centreX);
  for (let i = 0; i < ROAD_TABLE_N; i++) {
    const z = hook(seed, k, x0 + i * ROAD_TABLE_STEP);
    out[at + i] = z === null ? ROAD_NONE : z;
  }
  return out;
}

/**
 * The highway's paint over a bridge span (`TerrainVariant.roadSpans`): the third row of the road's table holds, at the highway's texels, the paint's weight, 1 on the road and 0 under a span
 * (the game draws its own deck there, and the ground under it shows as it is), fading over `ROAD_SPAN_FADE` m inside each end of the span. Read by the fragment stage only where the world has a road inland (a world with valleys).
 */
export const ROAD_SPAN_FADE = 12;
export type RoadSpan = { readonly zA: number; readonly zB: number };
export type RoadSpans = (seed: number, z0: number, z1: number) => readonly RoadSpan[];

/** The paint's weight at world `z` of the highway: 1 clear of every span, 0 inside one but its two fades. */
export function roadSpanWeight(z: number, spans: readonly RoadSpan[]): number {
  let under = 0;
  for (const s of spans) {
    if (z <= s.zA || z >= s.zB) continue;
    const a = smoothstep(s.zA, s.zA + ROAD_SPAN_FADE, z);
    const b = 1 - smoothstep(s.zB - ROAD_SPAN_FADE, s.zB, z);
    const inside = a * b;
    if (inside > under) under = inside;
  }
  return 1 - under;
}

/** Fill (or refill) the span row for a table centred on `centreZ`: texel i the weight at z0 + i * step. */
export function buildSpanTable(seed: number, centreZ: number, spans: RoadSpans, out: Float32Array, at: number): Float32Array {
  const z0 = roadTableZ0(centreZ);
  const near = spans(seed, z0 - ROAD_TABLE_STEP, z0 + (ROAD_TABLE_N + 1) * ROAD_TABLE_STEP);
  for (let i = 0; i < ROAD_TABLE_N; i++) out[at + i] = roadSpanWeight(z0 + i * ROAD_TABLE_STEP, near);
  return out;
}

/**
 * Per-dash wear: does dash `dashIndex` (floor(z / 12)) survive? The same
 * 32-bit unsigned multiply/xor-shift the shader runs — `Math.imul` and `>>>`
 * reproduce uint arithmetic exactly, including the two's-complement wrap of
 * a negative index. Cosmetic and seedless: nothing in sim/ consumes it.
 */
export function dashKeeps(dashIndex: number): boolean {
  let h = Math.imul(dashIndex | 0, 2654435761) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return (h & 0xffff) / 65536 < ROAD_DASH_KEEP;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export type RoadBands = { verge: number; gravel: number; asphalt: number; line: number };

/**
 * Band weights at signed offset `u` (m) and world `z`. `aa` is the fragment
 * footprint in u (the shader's fwidth), 0 for the analytic answer. Mirrors
 * the road's block of the terrain's fragment stage (`lite/terrainPlugins.ts`).
 */
export function roadBands(u: number, z: number, aa = 0): RoadBands {
  const au = Math.abs(u);
  if (au >= ROAD_PAINT_END) return { verge: 0, gravel: 0, asphalt: 0, line: 0 };
  const verge = ROAD_VERGE_STRENGTH * (1 - smoothstep(ROAD_SHOULDER_HALF, ROAD_PAINT_END, au));
  const gravel = 1 - smoothstep(ROAD_ASPHALT_HALF, ROAD_SHOULDER_HALF, au);
  const e = Math.max(ROAD_ASPHALT_EDGE, aa);
  const asphalt = 1 - smoothstep(ROAD_ASPHALT_HALF - e, ROAD_ASPHALT_HALF + e, au);
  const phase = ((z % ROAD_DASH_PERIOD) + ROAD_DASH_PERIOD) % ROAD_DASH_PERIOD;
  const on = phase < ROAD_DASH_ON && dashKeeps(Math.floor(z / ROAD_DASH_PERIOD));
  const le = Math.max(ROAD_LINE_EDGE, aa);
  const line = on ? ROAD_LINE_STRENGTH * (1 - smoothstep(ROAD_LINE_HALF, ROAD_LINE_HALF + le, au)) : 0;
  return { verge, gravel, asphalt, line };
}

const WHITE: Rgb = { r: 1, g: 1, b: 1 };

function mulRgb(a: Rgb, b: Rgb): Rgb {
  return { r: a.r * b.r, g: a.g * b.g, b: a.b * b.b };
}

/** The composition order classifySurface used: verge tint, then gravel,
 * asphalt and the line replace in turn. Textures multiply their own layer. */
export function roadAlbedo(ground: Rgb, bands: RoadBands, asphaltTex: Rgb = WHITE, gravelTex: Rgb = WHITE): Rgb {
  let c = mixRgb(ground, VERGE, bands.verge);
  c = mixRgb(c, mulRgb(GRAVEL, gravelTex), bands.gravel);
  c = mixRgb(c, mulRgb(ASPHALT, asphaltTex), bands.asphalt);
  return mixRgb(c, CENTERLINE, bands.line);
}
