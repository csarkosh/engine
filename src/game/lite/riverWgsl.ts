/**
 * The river's and the estuary's water in WGSL (`riverPlugin.ts` hands it to Lite's PBR material, as the lakes' is, `waterWgsl.ts`): the text is in `shaders/river/`, imported with `?raw`, and every number the text and the CPU share is
 * written into it from here (the section's from `riverSection.ts`, the chop's from `riverWaves.ts`), so that the two cannot drift; `test/game/riverShading.test.ts` holds the text to them.
 *
 * - **The depth is analytic.** Each pixel finds the ground's height across the water from the section's numbers its vertices carry (`riverGround`, the sim's carves) and the water's depth from it: no depth is interpolated across
 *   a triangle, so the colour has no facets at a bank, and in a river the water ends where the ground is the level, to the millimetre. In the estuary, whose banks stand on the floor's relief, the ground's own triangles end the water
 *   (the surface runs `RIBBON_OVERHANG_ESTUARY` past the section's edge) and the section gives the colour.
 * - **The flow** advects the ripple picture along the water's velocity in two phases of `RIVER_FLOW_PERIOD` s, blended by a triangle so that the reset never shows, its phase roughened by a noise; the standing wave of a riffle is a
 *   stationary ripple across the flow; the foam is whitewater on a riffle, a trail below it and a seam along the banks.
 * - **The reflection** is the probe's, cut by the bank's tree line where the reflected ray looks across the river (`compose.wgsl`): the opposite bank's height over its distance, in the shade colour.
 * - **The vertex stage** moves each vertex toward the eye by a twentieth of the terrain's spacing there, so that where the ground's own triangles do not resolve the cut the water is still the surface.
 *
 * Loads nothing.
 */
import { LAKE_RIPPLES_WGSL } from "./waterWgsl.js";
import { WATER_F0 } from "../waterShading.js";
import { riverChopWgsl } from "../riverWaves.js";
import { SECTION_BAR_AT, SECTION_BAR_HALF, SECTION_SOFT } from "../riverSection.js";
import { RIBBON_DRY } from "../riverRibbon.js";
import { TREE_BIN_AT } from "../riverTrees.js";
import { FRAME_BLOCK, FRAME_PROJECTION_NAME } from "./frameBlock.js";
import defsSource from "../shaders/river/defs.wgsl?raw";
import vertexSource from "../shaders/river/vertex.wgsl?raw";
import lightsSource from "../shaders/river/lights.wgsl?raw";
import composeSource from "../shaders/river/compose.wgsl?raw";
import splitSource from "../shaders/water/split.wgsl?raw";
import { fill, wgsl } from "../shaders/shaderText.js";

/** Babylon.js's dielectric F0 at an F0 factor of 1: water's F0 is the factor's share of it. */
const PBR_DIELECTRIC_F0 = 0.04;
/** The two phases of the flow's advection last this long (s), and the ripple picture's tiles (m): the big and the fine. */
export const RIVER_FLOW_PERIOD = 1.7;
export const RIVER_TILE_BIG = 4;
export const RIVER_TILE_FINE = 1.3;
/** A riffle's standing wave's wavelength across the flow (m). */
export const RIVER_STAND_LAMBDA = 1.1;
/** The hills' height over an estuary's banks (m), and how far behind the bank's top they stand (m): an estuary's line is the one analytic line. A river's is its banks' own trees (`riverTrees.ts`). */
export const RIVER_TREE_ESTUARY = 45;
export const RIVER_TREE_SETBACK = 6;
/**
 * A river's tree mass: its edge is soft by this share of its own tangent (the ripples' slopes break it further), and its colour is the bank's shade colour (`riverShade`, a share of the horizon's) times this: the forest
 * is dark against the sky it stands under, and reads in clear air and under cloud, by day, at dusk and at night.
 */
export const RIVER_TREE_EDGE = 0.45;
export const RIVER_TREE_DARK = 0.14;
/** The share of the shallows' lit body colour the far water keeps (it falls to it over the ripples' own distances, `RIVER_FAR_FROM` to `RIVER_FAR_TO`): the far water is the deep river's, dark. */
export const RIVER_BODY_FAR = 0.3;
/** The share of the ripples' slope taken off the surface the tree line is read along, from `RIVER_TREE_CALM_FROM` to `RIVER_TREE_CALM_TO` m of the eye: the far bank's mass stands whole in the water and its edge alone is broken. */
export const RIVER_TREE_CALM = 0.8;
export const RIVER_TREE_CALM_FROM = 8;
export const RIVER_TREE_CALM_TO = 40;
/** The tree line's softness (in the tangent of the ray's elevation) over an estuary, and the share of it the estuary has (the sea, which it joins, has none, so a hill's dark line is a faint one there). */
export const RIVER_TREE_SOFT = 0.28;
/** The share of the sky's light the estuary's reflection takes, so that the estuary and the sea it joins agree in brightness at the narrows (the sea's own reflection is the darker). */
export const RIVER_SEA_SKY = 0.55;
export const RIVER_TREE_ESTUARY_SHARE = 0.4;
/** The share of the ribbon's reach (the farthest cells' distance from the camera) over which the water fades out into the ground's own paint of the river: from this share to the whole. */
export const RIVER_REACH_FADE = 0.82;
/** The depth a pixel's water begins at (m): its alpha rises over it, so the edge is a soft lip, and the colour is never worked out under it. */
export const RIVER_EDGE_SOFT = 0.02;
export const RIVER_DEPTH_FLOOR = 0.04;
/** The metres of water added to the depth the alpha is made from: the water's own body scatters light back whatever lies under it. */
export const RIVER_SCATTER = 0.35;
/** How much of its ripples the water keeps far away: from `RIVER_FAR_FROM` to `RIVER_FAR_TO` m of the eye the ripples' slopes fall to this share, so the far water is a mirror and not a mush. */
export const RIVER_FAR_RIPPLE = 0.2;
export const RIVER_FAR_FROM = 8;
export const RIVER_FAR_TO = 50;
/** The body's colour goes from the shallows' to the deep's over these depths (m), and the opacity by depth is `1 - exp(-RIVER_OPACITY_K * depth)`: 0.45 at 0.3 m, 0.86 at 1 m, 0.98 at 2 m. */
export const RIVER_DEEP_FROM = 0.25;
export const RIVER_DEEP_TO = 1.6;
export const RIVER_OPACITY_K = 2.0;
/** The foam's patches: their scale (per metre, so 0.2 to 1 m across), the share of a crest that is foam, and its light. The bank's wet line is this deep (m). */
export const RIVER_FOAM_SCALE = 3.6;
export const RIVER_FOAM_AMOUNT = 0.45;
export const RIVER_FOAM_LIGHT = 1.0;
export const RIVER_WET_LINE = 0.09;
/** The vertex stage's bias: a twentieth of the terrain's spacing, which is a ring's of 128 cells and so the distance over 48 (`ringSpacing`), at most 64 m. */
export const RIVER_BIAS_SHARE = 0.05;
export const RIVER_SPACING_DIVIDE = 48;
/** A vertex nearer than this to the camera's plane (m of view depth) is not moved: the edge of a triangle that crosses the near plane must meet it where it would have (the offset is added to the clip's z, which clipping interpolates). */
export const RIVER_BIAS_FROM = 1;

/** The section's, the chop's and the flow's constants and functions, with the lakes' ripple functions the rain's rings are read from. */
export const RIVER_DEFS_WGSL = LAKE_RIPPLES_WGSL + "\n" + fill(wgsl(defsSource), {
  splitRatio: (WATER_F0 / PBR_DIELECTRIC_F0).toFixed(4),
  soft: SECTION_SOFT.toFixed(4),
  barAt: SECTION_BAR_AT.toFixed(4),
  barHalf: SECTION_BAR_HALF.toFixed(4),
  flowPeriod: RIVER_FLOW_PERIOD.toFixed(4),
  tileBig: RIVER_TILE_BIG.toFixed(4),
  tileFine: RIVER_TILE_FINE.toFixed(4),
  standLambda: RIVER_STAND_LAMBDA.toFixed(4),
  reachFade: RIVER_REACH_FADE.toFixed(4),
  treeEdge: RIVER_TREE_EDGE.toFixed(4),
  treeDark: RIVER_TREE_DARK.toFixed(4),
  bodyFar: RIVER_BODY_FAR.toFixed(4),
  treeCalm: RIVER_TREE_CALM.toFixed(4),
  treeCalmFrom: RIVER_TREE_CALM_FROM.toFixed(4),
  treeCalmTo: RIVER_TREE_CALM_TO.toFixed(4),
  bin0: (TREE_BIN_AT[0] as number).toFixed(4),
  bin1: (TREE_BIN_AT[1] as number).toFixed(4),
  bin2: (TREE_BIN_AT[2] as number).toFixed(4),
  bin3: (TREE_BIN_AT[3] as number).toFixed(4),
  bin4: (TREE_BIN_AT[4] as number).toFixed(4),
  treeSetback: RIVER_TREE_SETBACK.toFixed(4),
  treeEstuary: RIVER_TREE_ESTUARY.toFixed(4),
  edgeSoft: RIVER_EDGE_SOFT.toFixed(4),
  depthFloor: RIVER_DEPTH_FLOOR.toFixed(4),
  scatter: RIVER_SCATTER.toFixed(4),
  seaSky: RIVER_SEA_SKY.toFixed(4),
  treeSoft: RIVER_TREE_SOFT.toFixed(4),
  treeEstuaryShare: RIVER_TREE_ESTUARY_SHARE.toFixed(4),
  farRipple: RIVER_FAR_RIPPLE.toFixed(4),
  farFrom: RIVER_FAR_FROM.toFixed(4),
  farTo: RIVER_FAR_TO.toFixed(4),
  deepFrom: RIVER_DEEP_FROM.toFixed(4),
  deepTo: RIVER_DEEP_TO.toFixed(4),
  opacityK: RIVER_OPACITY_K.toFixed(4),
  foamScale: RIVER_FOAM_SCALE.toFixed(4),
  foamAmount: RIVER_FOAM_AMOUNT.toFixed(4),
  foamLight: RIVER_FOAM_LIGHT.toFixed(4),
  wetLine: RIVER_WET_LINE.toFixed(4),
  chop: riverChopWgsl(),
});

/** The vertex stage: the record's varyings and the bias toward the eye (the depth a metre nearer is `P32 * b / (w * (w - b))` of the projection, added to the clip's z as the depth offsets of the patches are). */
export const RIVER_VERTEX_WGSL = fill(wgsl(vertexSource), {
  biasFrom: RIVER_BIAS_FROM.toFixed(1),
  spacingDivide: RIVER_SPACING_DIVIDE.toFixed(1),
  biasShare: RIVER_BIAS_SHARE.toFixed(4),
  frameBlock: FRAME_BLOCK,
  frameProjectionName: FRAME_PROJECTION_NAME,
});

/** The fragment's depth, normal, fresnel, foam and alpha. */
export const RIVER_LIGHTS_WGSL = wgsl(lightsSource);

/** What Babylon.js's own PBR does after the plugin's point and Lite's did before it: the split of the base colour by water's F0 (the lakes' text, unchanged). */
export const RIVER_SPLIT_WGSL = wgsl(splitSource);

/** The reflection cut by the bank's tree line, and the lit colour summed again from its parts. */
export const RIVER_COMPOSE_WGSL = wgsl(composeSource);

/** The depth below which a station is dropped, repeated for the text that reads it. */
export const RIVER_DRY = RIBBON_DRY;
