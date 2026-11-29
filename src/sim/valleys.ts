/**
 * Valleys: where a river comes down to the sea. An option of the coast (`CoastOverlay.valleys`): a coast with none
 * is the coast it always was, to the bit, and no key of this module is in its level id.
 *
 * Valley `k` meets the coast at `Z_k = k * spacing + jitter(seed, k)`; valley 0 is pinned to the cove's z (the
 * world's origin). Its axis is a curve along +x, `z = Z_k + wobble(x)`, straight for the first 800 m inland of the coast
 * line; `s` is the distance inland along x from the coast line at `Z_k`, and `v = z - axis(x)` the offset across it.
 *
 * This module is pure arithmetic and imports nothing of `olympic.ts` (which hands it the numbers it needs of the coast), so
 * there is no cycle. It follows the simulation's rules: `+ - * /`, `floor`, `round`, `abs`, `min`, `max`, `sqrt`, `imul`; no
 * trigonometry, `pow`, `exp`, `hypot` or `**`; no collection walked; answers left in registers, read by number at once.
 */
import { hash3 } from "./field.js";

// ---- Placement ---------------------------------------------------------------
/** Metres between one valley's mouth and the next, along the coast, and how far (m, either way) a mouth may stand off its place. */
export const VALLEY_SPACING = 9000;
export const VALLEY_JITTER = 2500;
/** The axis's wobble inland: its amplitude (m) at most. Its wavelength, the straight stretch at the mouth and the rise to full wobble are constants below. */
export const WOBBLE_AMP = 350;
/** The widest the valley's floor and its sides get (m, half-widths), which with the wobble is how far from `Z_k` a valley reaches. */
export const WF_MAX = 600;
export const WS_BASE = 300;
export const WS_PER_WF = 0.9;
export const WS_MAX = WS_BASE + WS_PER_WF * WF_MAX;
/** Floor height of the flats (m over the sea) and the coast highway's deck over the narrows (m). */
export const VALLEY_FLATS = 3;
export const VALLEY_DECK = 9;
/** How far seaward of the coast line the dredged channel reaches before it fades out (m). */
export const CHANNEL_SEA = 450;

const SALT_PLACE = 0x7a11;

/** What a place may set of its valleys: plain numbers, each left out is the design's. `valleys: {}` turns them on. */
export type ValleyOptions = {
  /** Metres between mouths. */
  spacing?: number;
  /** How far a mouth may stand off its place, each way (m). */
  jitter?: number;
  /** The axis's wobble inland, its amplitude (m). */
  wobble?: number;
  /** The flats' height over the sea (m). */
  flats?: number;
  /** The coast highway's deck over the narrows (m over the sea). */
  deck?: number;
};

/** A place's valleys as the numbers they come to. */
export type ResolvedValleys = {
  spacing: number;
  jitter: number;
  wobble: number;
  flats: number;
  deck: number;
  /** How far from `Z_k` a valley's ground reaches (m): the wobble, and the widest floor and sides. */
  reach: number;
};

function clamp(value: number | undefined, fallback: number, lo: number, hi: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return value < lo ? lo : value > hi ? hi : value;
}

/**
 * A place's options as the numbers they come to, each clamped to what the design allows. Throws where two valleys could
 * both reach one point (a point lies in at most one valley's reach, which is what lets a sample find its valley by one
 * division): `2 * jitter + 2 * reach` must stay under the spacing.
 */
export function resolveValleys(options: ValleyOptions): ResolvedValleys {
  const spacing = clamp(options.spacing, VALLEY_SPACING, 3000, 60000);
  const jitter = clamp(options.jitter, VALLEY_JITTER, 0, spacing / 2);
  const wobble = clamp(options.wobble, WOBBLE_AMP, 0, 800);
  const flats = clamp(options.flats, VALLEY_FLATS, 1.5, 6);
  const deck = clamp(options.deck, VALLEY_DECK, 5, 20);
  const reach = wobble + WF_MAX + WS_MAX;
  if (2 * jitter + 2 * reach >= spacing) {
    throw new Error(`valleys: spacing ${spacing} is too tight for a jitter of ${jitter} and a reach of ${reach}: a point could lie in two valleys`);
  }
  return { spacing, jitter, wobble, flats, deck, reach };
}

/** The constants of the valleys that are not options: in the level id with the options, so a retune moves it. */
const CONSTANTS: Readonly<Record<string, number>> = {
  VALLEYS_SPACING_DEFAULT: VALLEY_SPACING,
  VALLEYS_JITTER_DEFAULT: VALLEY_JITTER,
  VALLEYS_WF_MAX: WF_MAX,
  VALLEYS_WS_BASE: WS_BASE,
  VALLEYS_WS_PER_WF: WS_PER_WF,
  VALLEYS_CHANNEL_SEA: CHANNEL_SEA,
  VALLEYS_SALT_PLACE: SALT_PLACE,
};

/**
 * What a place with valleys adds to its terrain's tunables, and so to the level id: its options as resolved, and every
 * constant of the valleys. A place without valleys adds nothing, and its level id is what it was.
 */
export function valleyTunables(r: ResolvedValleys): Record<string, number> {
  return {
    ...CONSTANTS,
    VALLEYS_SPACING: r.spacing,
    VALLEYS_JITTER: r.jitter,
    VALLEYS_WOBBLE: r.wobble,
    VALLEYS_FLATS: r.flats,
    VALLEYS_DECK: r.deck,
  };
}

/** The index of the valley nearest `z`: the only one whose reach can hold it. */
export function valleyIndexOf(z: number, spacing: number): number {
  return Math.round(z / spacing);
}

/**
 * Where valley `k` meets the coast along z: `k * spacing` and a jitter drawn from the seed; valley 0 stands at `coveZ`, the
 * cove's z, which a game plans its harbour on.
 */
export function valleyZOf(seed: number, k: number, coveZ: number, r: ResolvedValleys): number {
  if (k === 0) return coveZ;
  return k * r.spacing + (2 * hash3(k, 0, 0, seed ^ SALT_PLACE) - 1) * r.jitter;
}
