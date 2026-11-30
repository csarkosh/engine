/**
 * Terrain variant registry. A variant is a named elevation pipeline —
 * `/terrain <name>` swaps between registrations at runtime, because comparing
 * candidates side by side is how terrain actually gets tuned.
 *
 * The active variant is module state, set once per world initialisation by
 * `app.ts` before `createForest` runs. It is part of world identity: the name
 * goes into the level id directly, and the variant's tunables reach the level
 * id through the elevation pass (see `passes/elevation.ts`), so peers on
 * different variants or constants refuse each other instead of desyncing.
 */

import type { TrailGraph } from "./trail.js";
import type { Landmark, LandmarkMask } from "./landmarks.js";
import type { FeatureMask, Lobe } from "./features.js";
import type { LakeShape } from "./lakeShape.js";
import type { BeachOptions } from "./beach.js";

export type TerrainSample = {
  /** Height in metres. */
  h: number;
  /** Exact analytic ∂h/∂x — the montane pipeline guarantees exactness. */
  dx: number;
  /** Exact analytic ∂h/∂z. */
  dz: number;
};

/** A lake, as the renderer, the clutter field, the ground paint and the
 * wading read it: the pond feature's level, its centre (its shape's), murk
 * and marsh, and its shape, which every reader of its shore asks through
 * `lakeShoreInto`, with the shape's bound. It has no radius: a reader of its
 * extent asks the shape (spec §10.1). */
export type LakeSource = {
  kind: "lake"; level: number; x: number; z: number; murk: number; lobe: Lobe | null;
  shape: LakeShape; bound: number;
};
/** Every body of water in a world: the sea at the variant's level, then its lakes. */
export type WaterBodySource = { kind: "sea"; level: number } | LakeSource;

/** A river's station at one x (`riverProfileInto`'s record): the centre line, the level and the bed, and the cross-section's numbers either side. Read at once. */
export type RiverStation = {
  readonly s: number; readonly zc: number; readonly zcD: number; readonly axis: number; readonly fl: number; readonly cut: number; readonly window: number; readonly riffleRise: number; readonly poolAmp: number; readonly poolSk: number; readonly hq: number; readonly level: number; readonly levelD: number;
  readonly bed: number; readonly bedD: number; readonly bedHalf: number; readonly slot: number; readonly top: number; readonly stage: number;
  readonly runP: number; readonly runM: number; readonly bankP: number; readonly bankM: number; readonly barP: number; readonly barM: number;
  readonly riffle: number; readonly pool: number; readonly depth: number; readonly slack: number; readonly flow: number; readonly reach: number; readonly kind: number; readonly foamAge: number;
};
/** An estuary's station at one x (`estuaryProfileInto`'s record). Read at once. */
export type EstuaryStation = {
  readonly s: number; readonly a: number; readonly aD: number; readonly fl: number; readonly basin: number; readonly chan: number;
  readonly wbP: number; readonly wbM: number; readonly kcP: number; readonly kcM: number; readonly river: number;
};
/** A valley's own numbers, for a ribbon: its x at the coast line, the highway's and the head of tide's distance inland of it, and where it meets the coast. */
export type RiverValley = { readonly k: number; readonly cx: number; readonly z: number; readonly sb: number; readonly le: number; readonly harbour: boolean; readonly side: number };
/** `TerrainVariant.river`. */
export type RiverHooks = {
  /** The index of the valley nearest `z`. */
  valleyAt(seed: number, z: number): number;
  valley(seed: number, k: number): RiverValley;
  station(seed: number, k: number, x: number): RiverStation | null;
  estuary(seed: number, k: number, x: number): EstuaryStation | null;
  /** How far the cut's edge is moved at (x, z) of valley `k` (m). */
  edge(seed: number, k: number, x: number, z: number): number;
};

export type TerrainVariant = {
  name: string;
  /** Every constant steering the pipeline, by name — the level-id contract. */
  tunables: Readonly<Record<string, number>>;
  /** Sea level in metres for worlds built on this variant; absent = no water
   * anywhere. `world.ts` copies it onto `World.waterLevel` at creation. */
  waterLevel?: number;
  /** The world's water: the sea first, then each lake. Derived from the
   * bowl's features, cached per seed; absent on a variant with no water. */
  waterBodies?: (seed: number) => readonly WaterBodySource[];
  /** The cove in front of the trailhead: its weight at (x, z), 0 to 1. Absent
   * on a variant with no cove. */
  coveMask?: (seed: number, x: number, z: number) => number;
  /** Signed distance to the coastline in metres, positive inland — the same d
   * the variant's own sample uses. Absent = no coast (treated as infinitely
   * inland by consumers). Pure and deterministic like sample. */
  coastDistance?: (seed: number, x: number, z: number) => number;
  /** Absolute distance to the road centerline in metres (the |u| coordinate
   * the road math uses). Absent = no road (treated as infinitely far by
   * consumers). Pure and deterministic like sample. */
  roadDistance?: (seed: number, x: number, z: number) => number;
  /** World x of the road centerline at z — the point where `roadDistance`
   * is zero (x_r = coastlineX(z) + d_r(z)). Absent = no
   * road. Pure and deterministic like sample. A function, not a tunable, so
   * it never enters the level id. */
  roadCenterX?: (seed: number, z: number) => number;
  /**
   * Where the coast highway runs on a bridge, as spans along z (`zA < zB`): those meeting [z0, z1], in order. The renderer paints no road over them (the game draws its own deck there).
   * Absent where the coast has no valleys. Pure and deterministic; a function, so no part of the level id.
   */
  roadSpans?: (seed: number, z0: number, z1: number) => readonly { zA: number; zB: number }[];
  /** The index of the valley whose road inland is nearest `z` (a place with valleys), or absent. Pure and deterministic. */
  inlandRoadValley?: (seed: number, z: number) => number;
  /** The road inland of valley `k`'s centre z at world `x`, or null where it has none there (before its start). With `inlandRoadValley`, what the paint's table is made of. */
  inlandRoadCentreZ?: (seed: number, k: number, x: number) => number | null;
  /** Distance (m) to the nearest trail edge, or absent = no trail (consumers
   * treat as Infinity). Pure and deterministic like sample. */
  trailDistance?: (seed: number, x: number, z: number) => number;
  /** The seeded trail graph for this world, memoized per seed. */
  trailGraph?: (seed: number) => TrailGraph;
  /** The two scenery landmarks (the stand, the talus) beside the trail.
   * Absent = none. */
  sceneryLandmarks?: (seed: number) => readonly Landmark[];
  /** Per-point multipliers and floors carved landmarks apply to tree and
   * boulder density; identity (`{1, 1, 0, 0}`) where nothing is carved. */
  landmarkMask?: (seed: number, x: number, z: number) => LandmarkMask;
  /** Per-point mask from the made features (the peak, the loop features):
   * tree/clutter multipliers, the meadow and bare flags. `h`, the ground
   * height AFTER the feature stage, is needed for the peak's treeline (a
   * height, not a radius) — a caller that already holds it should pass it;
   * the hook samples the composed field itself only when it is omitted. */
  featureMask?: (seed: number, x: number, z: number, h?: number) => FeatureMask;
  /** What the variant works out once for a seed and every hook then reads
   * (on olympic the bowl: the trail graph, the landmarks, the features). Plain
   * data, so it survives a structured clone to another thread. Absent on a
   * variant with nothing of the kind. */
  prepare?: (seed: number) => unknown;
  /** Takes a value `prepare` made for `seed`, here or in another thread of
   * the same build, as this thread's own, so the hooks read it without making
   * theirs. False, and nothing taken, where the seed already has one: what was
   * handed out from the first must stay what the hooks hold. */
  install?: (seed: number, prepared: unknown) => boolean;
  /** Whether this thread already holds the seed's prepared value, without
   * making it: what a caller asks before having another thread make one. */
  isPrepared?: (seed: number) => boolean;
  /**
   * A strip in which the shore's rules read the ground higher than it is, so that what grows
   * inland grows down to the road there: its weight at a place (0 outside it, 1 at its heart),
   * the metres the weight lifts the height the rules read, and the least forest density the
   * weight stands for. The ground's own heights are never changed by it. Absent where a
   * terrain has no such strip. `h`, where given, is the ground's own height at `(x, z)`, so the
   * weight need not sample the terrain for it; a weight that ignores it answers the same.
   */
  shoreStrip?: { lift: number; forestFloor: number; at(seed: number, x: number, z: number, h?: number): number };
  /**
   * A clearing nothing that stands tall grows in: the place along z it is centred on, and its
   * centre's x for a seed, asked only of a place within the clearing's reach of that z. The
   * reach is the clutter's own (`TRAILHEAD_CLEARING`). `z` is a number, or a function of the
   * seed where the place's start stands somewhere the seed decides (on a valley's bank, say); a
   * function must be pure and cheap, for it is asked of every clutter candidate.
   */
  clearing?: { z: number | ((seed: number) => number); x(seed: number): number };
  /**
   * Whether an animal of a species (the wildlife field's own numbering) may be anchored at, or
   * walk over, a place. It is asked only of places the terrain's own rules already allow for
   * that animal: the forest's ground, clear of the road. Absent, every such place is allowed.
   * It is the renderer's alone: the simulation never reads it, and it is no part of the
   * tunables or the level id.
   */
  wildlifeGround?(seed: number, species: number, x: number, z: number): boolean;
  /**
   * Whether a piece of ground cover of a class (the clutter field's own numbering) may stand at
   * a place: asked of each instance at its own jittered position, after the density at its
   * cell's centre has let it be. A cell's centre cannot resolve a wall or a path narrower than
   * the cell, so a place that must keep a class off one says so here, by the instance. Absent,
   * every instance stands. It is the simulation's (a boulder is solid): a place that sets it
   * declares what shapes it in its tunables.
   */
  clutterStands?(seed: number, cls: number, x: number, z: number): boolean;
  /**
   * What lies on the beach, from the models the engine ships: the wrack at the tide lines, cobbles, small
   * driftwood and dune grass (`beach.ts`), a density each, 0 for none. Absent, nothing of the kind is placed
   * or drawn and the world is what it was. A place that sets it adds its densities to its tunables, which are
   * part of the level id (`beachTunables`).
   */
  beach?: BeachOptions;
  /**
   * The ground the game draws itself: the metres from a place to it, nothing or less on it. The terrain's patches of
   * finer rock (`game/facePatches.ts`) make no triangle on it, nor leave their relief standing near it, so the
   * game's own surface there is not drawn over by the engine's. It is ground the game keeps level, so the patches
   * add nothing there. The value may be a lower bound of the distance but must not change faster than one metre a
   * metre. Absent, no ground is the game's and the patches are as they were. It is the renderer's alone: the
   * simulation never reads it, and it is no part of the tunables or the level id.
   */
  pavedGround?(seed: number, x: number, z: number): number;
  /**
   * Where a valley's mouth meets the sea of a world with valleys: its z (valley 0 stands at the cove's) and the half-width of the band
   * of z the sea's depth is the real bed's alone in, so that the channel dredged through the beach holds water. Its presence is also what
   * makes the sea calm inland of the coast line (`valleyCalm.ts`). Absent where the coast has no valleys, and the sea is as it was. A
   * function, so no part of the level id.
   */
  valleyMouth?(seed: number): { z: number; half: number } | null;
  /**
   * What a world with valleys is at a place, for the paint and the growth (`sim/valleys.ts` `lookInto`): the floor's weight, the river's cut and bar and the bed's centre as shares, the metres to
   * the top of its bank, the river's water level there and the bar's side's share. Null where no valley reaches the place; the answer is read at once (a shared record). Absent where the coast has no valleys: nothing of paint or growth is then asked, and the
   * world is what it was. A function, so no part of the level id.
   */
  valleyLook?(seed: number, x: number, z: number): { floor: number; cut: number; bar: number; core: number; top: number; river: number; level?: number; inner?: number; ao?: number; water?: number } | null;
  /**
   * The level (m over the sea) of a river's water at a place in a river's corridor (its cut and a margin beyond it), or null outside every river's corridor (`sim/valleys.ts` `riverPointInto`): where a world with valleys has a
   * river above its head of tide. The walker and a car read it through `waterLevelAt` before any lake's, so that they wade in a river as they do in the sea. The river's level is the sea's (0) over its tidal head, rises
   * with its bed inland and is flat over a slough. Present only where valleys are; a function of the world, no part of the level id.
   */
  riverLevel?(seed: number, x: number, z: number): number | null;
  /**
   * What the renderer draws a world with valleys' rivers and estuaries from (`sim/valleys.ts` `riverProfileInto`, `estuaryProfileInto`): per valley, the river's station at a world x, the estuary's, and the shift the cut's edge has at a point.
   * Each record is read at once (a shared register). Present only where valleys are; functions of the world, no part of the level id.
   */
  river?: RiverHooks;
  /**
   * The valley's lift of the shore's rules (`valleyStrip.lift` m, by the weight `at`), read beside `shoreStrip` and added to it: where a valley's floor and flats stand the shore's rules read the ground
   * `lift * at` higher, so that they paint as soil and grass and carry trees where a floor 3 m over the sea would be sand. A function of the world: its numbers are in the tunables.
   */
  /** The strip of alder along a valley's river at a place, in [0, 1] (`valleyLook`'s own): read by the alder habitat. Present where `valleyLook` is. */
  valleyAlder?(seed: number, x: number, z: number, h: number): number;
  valleyStrip?: { lift: number; at(seed: number, x: number, z: number, h: number): number };
  sample(worldSeed: number, x: number, z: number): TerrainSample;
};

export const DEFAULT_TERRAIN_VARIANT = "olympic";

const VARIANTS = new Map<string, TerrainVariant>();
let activeName = DEFAULT_TERRAIN_VARIANT;

export function registerTerrainVariant(variant: TerrainVariant): void {
  if (VARIANTS.has(variant.name)) {
    throw new Error(`terrain variant "${variant.name}" is already registered`);
  }
  VARIANTS.set(variant.name, variant);
}

export function terrainVariantNames(): readonly string[] {
  return [...VARIANTS.keys()];
}

export function terrainVariant(name: string): TerrainVariant | undefined {
  return VARIANTS.get(name);
}

export function setActiveTerrainVariant(name: string): void {
  if (!VARIANTS.has(name)) throw new Error(`unknown terrain variant "${name}"`);
  activeName = name;
}

export function activeTerrainVariantName(): string {
  return activeName;
}

export function activeTerrainVariant(): TerrainVariant {
  const v = VARIANTS.get(activeName);
  if (v === undefined) {
    throw new Error(`terrain variant "${activeName}" is not registered — import sim/passes/index.js first`);
  }
  return v;
}

/** The active terrain's rivers' hooks (`TerrainVariant.river`), or undefined where it has none or none is registered. */
export function activeRiverHooks(): RiverHooks | undefined {
  return VARIANTS.get(activeName)?.river;
}

/**
 * The continuous elevation field of the active variant, in metres. A pure
 * function of world coordinates, which is what makes chunk seams impossible:
 * neighbouring chunks evaluate this at the same coordinates and so agree.
 */
export function elevationAt(worldSeed: number, x: number, z: number): number {
  return activeTerrainVariant().sample(worldSeed, x, z).h;
}

/** Height plus its exact gradient — for normals, colours and spawn margins. */
export function elevationSampleAt(worldSeed: number, x: number, z: number): TerrainSample {
  return activeTerrainVariant().sample(worldSeed, x, z);
}

/** The valley's mouth the active terrain has at `seed` (its z and the half-width of its channel's band), or null where it has none or none is registered. */
export function valleyMouthOf(seed: number): { z: number; half: number } | null {
  return VARIANTS.get(activeName)?.valleyMouth?.(seed) ?? null;
}

/** The shore strip's weight at a place under the active terrain: 0 where it has no strip, or none is registered. */
export function shoreStrip(seed: number, x: number, z: number): number {
  return VARIANTS.get(activeName)?.shoreStrip?.at(seed, x, z) ?? 0;
}

/**
 * The height the shore's rules read at a place whose ground stands at `h`: the ground's own outside the strip.
 * `h` is the ground's own height at `(x, z)`, and is handed to the strip's weight as that. A caller whose `h` is not
 * the ground's own to the bit passes `handed` false: the weight is then asked without it, and reads the world itself.
 * Everything else is computed from `h` either way.
 */
export function shoreHeight(seed: number, x: number, z: number, h: number, handed = true): number {
  const variant = VARIANTS.get(activeName);
  const strip = variant?.shoreStrip;
  const valley = variant?.valleyStrip;
  if (valley !== undefined) {
    const lifted = valleyLifted(strip, valley, seed, x, z, h, handed);
    if (lifted !== h) return lifted;
  }
  if (strip === undefined) return h;
  const s = handed ? strip.at(seed, x, z, h) : strip.at(seed, x, z);
  return s === 0 ? h : h + strip.lift * s;
}

/** The height the shore's rules read at a place of a world with valleys: the higher of the place's strip's and the valley's. */
function valleyLifted(
  strip: TerrainVariant["shoreStrip"], valley: NonNullable<TerrainVariant["valleyStrip"]>, seed: number, x: number, z: number, h: number, handed: boolean,
): number {
  let best = h;
  if (strip !== undefined) {
    const s = handed ? strip.at(seed, x, z, h) : strip.at(seed, x, z);
    if (s !== 0) best = h + strip.lift * s;
  }
  const v = valley.at(seed, x, z, h);
  if (v !== 0) {
    const lifted = h + valley.lift * v;
    if (lifted > best) best = lifted;
  }
  return best;
}

/** The valley the active terrain has at a place, for the paint and the growth (`TerrainVariant.valleyLook`), or null where there is none or none is registered. Read at once. */
export function valleyLookOf(seed: number, x: number, z: number): ReturnType<NonNullable<TerrainVariant["valleyLook"]>> {
  return VARIANTS.get(activeName)?.valleyLook?.(seed, x, z) ?? null;
}
