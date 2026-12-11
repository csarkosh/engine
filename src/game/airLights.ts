import type { QualityTier } from "./quality.js";

/**
 * The lights in the air: a game hands the renderer a list of lights, and each
 * frame the engine keeps the few that matter most from the camera and packs
 * them for the post chain's shader. This is the pure half, choosing and
 * packing; it is Babylon-free and on the architecture test's
 * BABYLON_FREE_FILES list.
 */

/** One light in the air: where it is, which way it faces, how big it is and what colour. */
export type AirLight = {
  readonly x: number; readonly y: number; readonly z: number;
  /** The way it faces, a unit vector, or all zero for a light that shines all round. */
  readonly nx: number; readonly ny: number; readonly nz: number;
  /** Its soft size, metres. */
  readonly radius: number;
  readonly r: number; readonly g: number; readonly b: number;
  readonly strength: number;
  /**
   * A shaft: with both given (metres, over 0) and a facing, the light is the air in front of an upright rectangle of this width and height
   * centred on its place, thrown straight out along the facing as far as the look's reach, and its `radius` is not read.
   */
  readonly width?: number;
  readonly height?: number;
};

/** The most lights a frame ever keeps, whatever the tier. */
export const AIR_LIGHTS_MOST = 16;
/** Floats a kept light takes in the buffer: place + radius, facing + whether it faces, colour + strength, a shaft's half width and half height + two spare. */
export const AIR_LIGHT_FLOATS = 16;
/** The smallest soft size, metres, so a light at the eye or of no size stays finite. */
export const AIR_LIGHT_RADIUS_LEAST = 0.25;
/** How far above the cut (as a share of it) a light's score must be to shine at full strength. */
export const AIR_LIGHT_FADE = 0.5;
/** What a light behind the eye scores, as a share of the same light in front. */
export const AIR_LIGHT_BEHIND = 0.25;

/** How many lights a tier keeps: high 16, medium 8, low none. */
export function airLightCap(tier: QualityTier): number {
  if (tier === "high") return AIR_LIGHTS_MOST;
  if (tier === "medium") return 8;
  return 0;
}

/** The working space `keepAirLights` sorts in, made once and reused every frame. */
export type AirLightScratch = { readonly score: Float32Array; readonly index: Int32Array };

/** Makes the working space, one slot more than the most lights kept (the one past the last gives the cut). */
export function airLightScratch(): AirLightScratch {
  return { score: new Float32Array(AIR_LIGHTS_MOST + 1), index: new Int32Array(AIR_LIGHTS_MOST + 1) };
}

/**
 * Packs the lights that matter most from `eye` into `out` (AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS floats) and returns how many. A light's score
 * is its strength times its brightest colour channel over its squared distance plus its squared size, scaled by where it lies to the eye's
 * look (the whole of it straight ahead, a quarter straight behind, the cosine between). The lights kept fade in by how far their score is
 * above the first one left out, so a light never pops in or out as the camera moves. A light with a non-finite field, or no strength, is
 * never kept. Rows past the returned count are left as they were. It allocates nothing.
 */
export function keepAirLights(
  lights: readonly AirLight[] | null, eye: { x: number; y: number; z: number }, forward: { x: number; y: number; z: number },
  cap: number, out: Float32Array, scratch: AirLightScratch,
): number {
  if (lights === null || cap <= 0 || lights.length === 0) return 0;
  const limit = cap < AIR_LIGHTS_MOST ? cap : AIR_LIGHTS_MOST;
  const slots = limit + 1;
  const score = scratch.score;
  const index = scratch.index;
  let count = 0;
  for (let i = 0; i < lights.length; i++) {
    const l = lights[i]!;
    if (!(Number.isFinite(l.x) && Number.isFinite(l.y) && Number.isFinite(l.z) && Number.isFinite(l.nx) && Number.isFinite(l.ny) && Number.isFinite(l.nz)
      && Number.isFinite(l.radius) && Number.isFinite(l.r) && Number.isFinite(l.g) && Number.isFinite(l.b) && Number.isFinite(l.strength))) continue;
    if (l.strength <= 0) continue;
    const dx = l.x - eye.x;
    const dy = l.y - eye.y;
    const dz = l.z - eye.z;
    const radius = l.radius > AIR_LIGHT_RADIUS_LEAST ? l.radius : AIR_LIGHT_RADIUS_LEAST;
    const r = l.r > 0 ? l.r : 0;
    const g = l.g > 0 ? l.g : 0;
    const b = l.b > 0 ? l.b : 0;
    const bright = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const d2 = dx * dx + dy * dy + dz * dz;
    let s = (l.strength * bright) / (d2 + radius * radius);
    // A light's share by the angle between the way the eye looks and the way to it: all of it straight ahead, AIR_LIGHT_BEHIND of it straight
    // behind, and between by the cosine, so no light jumps as the eye turns.
    const cos = d2 > 0 ? (forward.x * dx + forward.y * dy + forward.z * dz) / Math.sqrt(d2) : 1;
    s *= AIR_LIGHT_BEHIND + (1 - AIR_LIGHT_BEHIND) * (0.5 + 0.5 * cos);
    if (!(s > 0) || !Number.isFinite(s)) continue;
    if (count === slots && s <= score[slots - 1]!) continue;
    let j = count < slots ? count : slots - 1;
    while (j > 0 && score[j - 1]! < s) {
      score[j] = score[j - 1]!;
      index[j] = index[j - 1]!;
      j--;
    }
    score[j] = s;
    index[j] = i;
    if (count < slots) count++;
  }
  const kept = count > limit ? limit : count;
  const cut = count > limit ? score[limit]! : 0;
  for (let k = 0; k < kept; k++) {
    const l = lights[index[k]!]!;
    const facing = l.nx !== 0 || l.ny !== 0 || l.nz !== 0;
    let fade = 1;
    if (cut > 0 && Number.isFinite(cut)) {
      fade = (score[k]! / cut - 1) / AIR_LIGHT_FADE;
      fade = fade >= 0 ? (fade > 1 ? 1 : fade) : 0;
    }
    const o = k * AIR_LIGHT_FLOATS;
    out[o] = l.x; out[o + 1] = l.y; out[o + 2] = l.z;
    out[o + 3] = l.radius > AIR_LIGHT_RADIUS_LEAST ? l.radius : AIR_LIGHT_RADIUS_LEAST;
    const along = facing ? 1 / Math.sqrt(l.nx * l.nx + l.ny * l.ny + l.nz * l.nz) : 0;
    out[o + 4] = l.nx * along; out[o + 5] = l.ny * along; out[o + 6] = l.nz * along;
    out[o + 7] = facing ? 1 : 0;
    out[o + 8] = l.r > 0 ? l.r : 0; out[o + 9] = l.g > 0 ? l.g : 0; out[o + 10] = l.b > 0 ? l.b : 0;
    out[o + 11] = l.strength * fade;
    const shaft = facing && l.width !== undefined && l.height !== undefined && l.width > 0 && l.height > 0 && Number.isFinite(l.width) && Number.isFinite(l.height);
    out[o + 12] = shaft ? l.width / 2 : 0; out[o + 13] = shaft ? l.height / 2 : 0; out[o + 14] = 0; out[o + 15] = 0;
  }
  return kept;
}
