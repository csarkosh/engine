/**
 * Calm water in a valley: what the sea's shader and its CPU twins read of a coast with valleys (`CoastOverlay.valleys`). The sea is
 * drawn wherever the ground lies under its level, and its swell, its breaking and its foam are tables in the coast distance `d`, so
 * water inland of the coast line (an estuary) would be drawn as flat water under white foam. These are the numbers that make it calm,
 * in one place for the shader (written into its text as constants) and for the twins.
 *
 * They shape no ground, so none is a tunable and none is part of the level id. A coast with no valleys has no mouth
 * (`TerrainVariant.valleyMouth`), and the sea is then drawn as it always was, to the character.
 *
 * Pure arithmetic: `+ - * /`, `abs`, `min`, `max`.
 */
import { BANK_CHANNEL, CHANNEL_REACH } from "./valleys.js";

/** Water this far inland of the coast line (m) keeps all the swell until `CALM_LO`, and none from `CALM_HI`: a window between. */
export const CALM_LO = 30;
export const CALM_HI = 50;
/** What the wind sea keeps (a share of its amplitude) at `CALM_HI` and beyond: a light chop by the wind alone. */
export const CALM_CHOP = 0.25;
/**
 * The mouth's channel, a band of z about the cove (valley 0 is pinned at the cove's z): inside `MOUTH_FULL` of it the sea's depth is the
 * real bed's alone and no run-up lifts the surface; the band fades out over `MOUTH_FADE` more. The dredged channel's reach wanders by `BANK_CHANNEL` of
 * its 60 m either way, bank by bank (`valleys.ts`), and its water stands within three quarters of the reach of its axis (the bank crosses the sea's level there:
 * 56 m at the widest), so the band, full to the widest reach less 10 m, holds all of it with a margin and ends where the ground is dry.
 */
export const MOUTH_FULL = CHANNEL_REACH * (1 + BANK_CHANNEL) - 10;
export const MOUTH_FADE = 20;
export const MOUTH_HALF = MOUTH_FULL + MOUTH_FADE;
/**
 * And inland of the beach, where the estuary opens (its water, up to 170 m of half-width, outgrows the band and stands in the cove's own
 * span of z, where the cove's profile is dry): from `MOUTH_IN_LO` to `MOUTH_IN_HI` m of coast distance the gate leaves the real bed alone
 * whatever z is. A natural estuary's water outgrows the band 440 m inland at the least (measured on the ground of six seeds); a harbour's, which opens over 450 m
 * instead of 600 (`valleys.ts`), 325 m inland (on seed 20261121; it was held to the band by a window that opened at 250 to 350 m, and a point of its water at 325 m
 * was outside it by 1.7 m), so the window now stands at 200 to 300 m. The swash's run-up and the cove's profile have nothing to say there.
 */
export const MOUTH_IN_LO = 200;
export const MOUTH_IN_HI = 300;

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** The share of the swell water keeps at coast distance `d` (positive inland): 1 to `CALM_LO`, 0 from `CALM_HI`. */
export function calmKeepAt(d: number): number {
  return 1 - smoothstep(CALM_LO, CALM_HI, d);
}

/** The share of the wind sea water keeps at coast distance `d`: 1 to `CALM_LO`, `CALM_CHOP` from `CALM_HI`. */
export function calmChopAt(d: number): number {
  return 1 - (1 - CALM_CHOP) * smoothstep(CALM_LO, CALM_HI, d);
}

/** How much of the channel's band z lies in, for a mouth at `z0`: 1 within `MOUTH_FULL`, 0 from `MOUTH_HALF`. */
export function channelAt(z: number, z0: number): number {
  return 1 - smoothstep(MOUTH_FULL, MOUTH_HALF, Math.abs(z - z0));
}

/**
 * How far the sea's depth is the real bed's alone at coast distance `d` and world z, for a mouth at `z0`: the channel's band, or
 * inland of the beach. 1 where the cove's gate (its profile's depth, its run-up) is let go entirely, 0 where it stands as it was.
 */
export function mouthAt(z: number, d: number, z0: number): number {
  return 1 - (1 - channelAt(z, z0)) * (1 - smoothstep(MOUTH_IN_LO, MOUTH_IN_HI, d));
}
