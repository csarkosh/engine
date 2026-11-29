/**
 * The sea's waves and shading in WGSL, statement for statement the game's
 * GLSL: what `oceanSurface.glsl`, `oceanSwash.glsl`,
 * `oceanDisplace.vertex.glsl`, `oceanShade.fragment.glsl`, the rain's rings of
 * `water.fragment.glsl` and the sea's halves of `waterLights.fragment.glsl` and
 * `waterCompose.fragment.glsl` say of the sea on the tiers that blend their
 * water over what lies under it (`seaPlugin.ts` hands these to Lite's PBR
 * material; the stages named are the recorded ones the tests hold them to).
 * The water's own definitions are `waterWgsl.ts`'s, which a lake reads too.
 * The text is in `shaders/sea/`, imported with `?raw`.
 *
 * What is written differently, and why:
 *
 * - **Uniforms** are read as `material.<name>` under the GLSL's names; the
 *   ones that move with the frame are the frame's (`frameBlock.ts`), and the
 *   plugin turns their reads to the block. Three of them are the sea's
 *   under names of their own, since a lake's material reads the same GLSL
 *   names with other values: its clock (`seaTime` for `waterTime`), the
 *   wind's direction integrated over the run (`seaWindTime` for
 *   `waterWindTime`) and the bump's drift (`seaBumpOffset`). The swell's
 *   components and the rings' records are arrays, which Lite lays out as
 *   vec4s of bits and the stage casts back.
 * - **The tables** (the swell's atlas, the swash's row) are 32-bit floats
 *   the GLSL reads at a texel's centre with a nearest sampler: here
 *   `textureLoad` at that texel.
 * - **A function's several results** are a struct it returns, where the
 *   GLSL writes them through `out` parameters.
 * - **A vertex is placed by the stage itself.** On Babylon.js a ring's mesh
 *   is made again when the ring moves and its vertices carry their place,
 *   their stitch to the coarser ring and the depth of water under them. Here
 *   the rings are one lattice made once (`seaLattice.ts`): a vertex carries
 *   its column, its row and its ring, the stage reads where the ring and
 *   its hole stand from the frame's block and works out the place and the
 *   stitch as `water.ts` does (`seaVertexAt` is the same arithmetic, held to
 *   `waterRingGeometry` by the tests), and the depth is read from a table a
 *   ring. A cell of the hole's frame that the finer ring covers is drawn as
 *   nothing: its four vertices are put at one point.
 * - **The first ripple octave** on the tier that draws the wind sea with it
 *   is the PBR material's own bump on Babylon.js. Here the plugin reads the
 *   same picture at the lattice's coordinate plus the drift and turns it on
 *   the frame Babylon.js derives from the screen's derivatives of the place
 *   and the coordinate about the ring's own normal, which is up
 *   (`SEA_BUMP_WGSL`), for the side seen from above.
 * - **The wind sea's field** is read only on the tiers that draw one: the
 *   loop's branch where the field is the baked loop, and before it the three
 *   cascades' branch on the tier whose field is computed each frame, which
 *   falls back to the loop where that cannot be had (`windSeaField.ts`). The
 *   cascades' slopes are read through the displacement's sampler, which is
 *   set as theirs is. Where no field is drawn its displacement and its
 *   slopes are nothing in the GLSL, and the statements that only scale them
 *   are left out.
 * - **The skin** is off on the sea (its share is 0), and its statements are
 *   left out; the roughness the GLSL writes over Babylon.js's own line is
 *   set where the sea's statements end, before Lite derives anything from
 *   it.
 * - **`mod`** is written out as `x - y * floor(x / y)`: WGSL's `%`
 *   truncates.
 *
 * - **The read of the frame behind the surface**, on the tier that draws
 *   its sea opaque over it, is `waterWgsl.ts`'s (`waterThroughWgsl`), in the
 *   place of the one alpha, in a look that reads `through`.
 * - **A game's look may ask for a sea that catches the light**
 *   (`GameLook.water`): its numbers are written into the text as constants
 *   (`look.wgsl`), with three statements after the game's: the wind sea's
 *   steepness from its ripples lifted (`lookSteep.wgsl`), the roughness cut
 *   (`lookGloss.wgsl`) and the sky's reflection raised (`lookReflect.wgsl`);
 *   and the pixel the wind sea's slopes are faded by made smaller, so its
 *   short waves stay on the normal further off (`SEA_LOOK_KEEP`).
 *   With none the text is the game's, statement for statement, as above.
 * - **A game's look may hold the waves to the real depth of water under
 *   them** (`LookWater.bed`, `SeaLook.bed`): the vertex stage reads the
 *   depth from its ring's table before the waves and hands it to the
 *   swell's sum, which holds the drawn swell to Weggel's index times it
 *   (`bedHold.wgsl`, `bedHeldScale`), and the wind sea takes what is left
 *   (`surfaceChopBed.wgsl`, `surfaceLoopBed.wgsl`, `windBedKeep`). With
 *   none, the default, the text is the game's, as above.
 * - **A world with valleys has calm water inland** (`SeaLook.calm`, set from the
 *   ocean's field, which takes it from `TerrainVariant.valleyMouth`): the swell's
 *   shelter is held by a window in the coast distance, 1 to 30 m inland and 0
 *   from 50 m, so water inland of that takes no swell, does not break and
 *   carries no foam; the wind sea there is a quarter of what it was
 *   (`oceanCalmChop`); and where a valley's mouth lets the sea's depth be the
 *   real bed's alone (`oceanMouth`: a band of z about the cove, which holds the
 *   channel dredged through the beach, and inland of the beach, which holds the
 *   estuary) the cove's gate and the swash's run-up are let go. The numbers are
 *   `valleyCalm.ts`'s, written into the text as constants. With none, the text
 *   is the game's, as above.
 *
 * Loads nothing.
 */
import { HOLE_CELLS } from "../clipmap.js";
import { WATER_RING_CELLS, WATER_RING_COUNT, WATER_UV_SCALE } from "../water.js";
import { waterThroughWgsl } from "./waterWgsl.js";
import fftConstsSource from "../shaders/sea/fftConsts.wgsl?raw";
import cascadesBranchSource from "../shaders/sea/cascadesBranch.wgsl?raw";
import surfaceCascadesSource from "../shaders/sea/surfaceCascades.wgsl?raw";
import surfaceLoopSource from "../shaders/sea/surfaceLoop.wgsl?raw";
import surfaceChopSource from "../shaders/sea/surfaceChop.wgsl?raw";
import surfaceSource from "../shaders/sea/surface.wgsl?raw";
import ringSource from "../shaders/sea/ring.wgsl?raw";
import holeSource from "../shaders/sea/hole.wgsl?raw";
import vertexSource from "../shaders/sea/vertex.wgsl?raw";
import lipShapeSource from "../shaders/sea/lipShape.wgsl?raw";
import lipVertexSource from "../shaders/sea/lipVertex.wgsl?raw";
import restVertexSource from "../shaders/sea/restVertex.wgsl?raw";
import rainSource from "../shaders/sea/rain.wgsl?raw";
import shadeCascadesSource from "../shaders/sea/shadeCascades.wgsl?raw";
import shadeLoopSource from "../shaders/sea/shadeLoop.wgsl?raw";
import shadeBumpSource from "../shaders/sea/shadeBump.wgsl?raw";
import shadeSource from "../shaders/sea/shade.wgsl?raw";
import bumpSource from "../shaders/sea/bump.wgsl?raw";
import albedoSource from "../shaders/sea/albedo.wgsl?raw";
import lightsWindSource from "../shaders/sea/lightsWind.wgsl?raw";
import lightsCapSource from "../shaders/sea/lightsCap.wgsl?raw";
import lightsSource from "../shaders/sea/lights.wgsl?raw";
import composeSource from "../shaders/sea/compose.wgsl?raw";
import lookSource from "../shaders/sea/look.wgsl?raw";
import lookSteepSource from "../shaders/sea/lookSteep.wgsl?raw";
import lookGlossSource from "../shaders/sea/lookGloss.wgsl?raw";
import lookReflectSource from "../shaders/sea/lookReflect.wgsl?raw";
import lookSkylineSource from "../shaders/sea/lookSkyline.wgsl?raw";
import lookDeepSource from "../shaders/sea/lookDeep.wgsl?raw";
import lookDeepThroughSource from "../shaders/sea/lookDeepThrough.wgsl?raw";
import lookDeepBlendSource from "../shaders/sea/lookDeepBlend.wgsl?raw";
import rainNormalSource from "../shaders/sea/rainNormal.wgsl?raw";
import lookRainNormalSource from "../shaders/sea/lookRainNormal.wgsl?raw";
import lookRainSource from "../shaders/sea/lookRain.wgsl?raw";
import bedHoldSource from "../shaders/sea/bedHold.wgsl?raw";
import surfaceChopBedSource from "../shaders/sea/surfaceChopBed.wgsl?raw";
import surfaceLoopBedSource from "../shaders/sea/surfaceLoopBed.wgsl?raw";
import vertexBedSource from "../shaders/sea/vertexBed.wgsl?raw";
import calmDefsSource from "../shaders/sea/calmDefs.wgsl?raw";
import type { SeaWaterLook } from "../gameLook.js";
import { fill, wgsl } from "../shaders/shaderText.js";
import { CALM_CHOP, CALM_HI, CALM_LO, MOUTH_FULL, MOUTH_HALF, MOUTH_IN_HI, MOUTH_IN_LO } from "../../sim/valleyCalm.js";

/** What a tier's sea is drawn with beside its swell. */
export type SeaLook = {
  /** A field of the wind sea is read: the baked loop's branch is in the stages. */
  loop: boolean;
  /** The three cascades computed each frame are read too, before the loop (the tier that computes them; never without `loop`). */
  fft?: boolean;
  /** The ripple bump draws the wind sea (the tier with no field of it). */
  bump: boolean;
  /** The surface is opaque and reads the frame behind it (the tier that keeps that frame), in the place of the one alpha. */
  through?: boolean;
  /** A game's sea that catches the light (`GameLook.water`, held to its ranges by `lookWater`); absent, the game's own text. */
  water?: SeaWaterLook;
  /** How hard the rain's far rings tilt the sea (`LookRain.ripples`, `SEA_RAIN_FAR`); absent or 0, the game's own text. */
  ripples?: number;
  /**
   * The waves held to the real depth of water under them (`LookWater.bed`): the swell's drawn height to Weggel's index times the
   * depth the rings' table holds, and the wind sea's to what that leaves. Absent or false, the game's own text: the swell is the
   * coast's profiles' alone.
   */
  bed?: boolean;
  /**
   * The sea calm inland of the coast line, and the channel dredged through the cove's beach holding water (a world with valleys:
   * `TerrainVariant.valleyMouth`, `valleyCalm.ts`): the swell is kept by a window in the coast distance, 1 to 30 m inland and 0 from
   * 50 m, so water inland of that takes no swell, does not break and carries no foam; the wind sea there is a light chop; and in a
   * band of z about the cove the cove's gate and the swash's run-up leave the real bed alone. Absent or false, the game's own text.
   */
  calm?: boolean;
};

/**
 * The rain's rings on the sea past where the game's are a pixel (`LookRain.ripples`): a lattice of cells `cell` metres wide where
 * the pixel is small, each holding one ring at a time, a ring living `life` seconds, its crest growing out to `radius` of its cell
 * and `rim` of a cell wide. Further off the cells double, an octave at a time, so a cell stays about `pixels` pixels wide (the
 * pixel the geometric mean of the screen's two steps over the water), the two octaves either side of that blended; and the game's
 * own rings are taken out over the first octave as these come in. A ring's place is new each life, in its cell; a share of
 * cells, more as it rains harder, has one. `life` divides the sea's clock's fold of 3600 s into a whole number of lives, and
 * that number of 64-life cycles, so the fold moves no ring.
 */
export const SEA_RAIN_FAR = { cell: 0.4, pixels: 40, life: 0.75, radius: 0.3, rim: 0.08, tilt: 6 } as const;

const mod = (x: string, y: string): string => `(${x}-${y}*floor((${x})/${y}))`;

/** The cascades' size and their tiles' lengths, metres (`oceanSpectrum.ts`). */
const FFT_CONSTS_WGSL = wgsl(fftConstsSource);

/**
 * The cascades' branch before the loop's, where the look reads them: `body`
 * while the wind sea's mode says the cascades are drawn, else the loop's
 * branch, which follows. Nothing where the look has no cascades.
 */
function cascadesBranch(look: SeaLook): (body: string) => string {
  return (body) => (look.fft === true ? fill(wgsl(cascadesBranchSource), { body }) : "");
}

/** A float literal for WGSL: `50` is `50.0`. */
const literal = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/** The calm window's and the channel band's constants and their two functions, among the surface's definitions; the numbers are the sim's (`valleyCalm.ts`). */
const CALM_DEFS_WGSL = `\n${fill(wgsl(calmDefsSource), { lo: literal(CALM_LO), hi: literal(CALM_HI), chop: literal(CALM_CHOP), full: literal(MOUTH_FULL), half: literal(MOUTH_HALF), inLo: literal(MOUTH_IN_LO), inHi: literal(MOUTH_IN_HI) })}`;

/** `oceanSurface.glsl` and `oceanSwash.glsl`: the swell's sum, the wind sea's field and the swash's sheet, for both stages. */
export function seaSurfaceWgsl(look: SeaLook): string {
  const cascades = cascadesBranch(look);
  const bed = look.bed === true;
  const loop = !look.loop ? "" : fill(wgsl(surfaceLoopSource), {
    fftConsts: look.fft === true ? FFT_CONSTS_WGSL : "", nextFrame: mod("(f0+1.0)", "LOOP_FRAMES"), cascadesDisplace: cascades(wgsl(surfaceCascadesSource)),
    windBedKeep: bed ? `${wgsl(surfaceLoopBedSource)}\n` : "",
  });
  const displace = look.loop
    ? wgsl(bed ? surfaceChopBedSource : surfaceChopSource)
    : `o.disp=sum.disp;`;
  // Held to the bed: the depth is the sum's last argument, the room it leaves the wind sea its last field, and the share of the
  // wind sea kept the displacement's. Each is nothing without it.
  const on = (text: string): string => (bed ? text : "");
  // Calm inland: each slot is nothing without it. The swell's shelter times the window in the coast distance; the wind sea's amplitude times
  // the chop's share; the cove's share times what the channel's band leaves; and the sheet's lift and the surface's rest the same.
  const calm = look.calm === true;
  const when = (text: string): string => (calm ? text : "");
  return fill(wgsl(surfaceSource), {
    foamPhase: mod("(-crestPhase)", "OCEAN_TWO_PI"), rollPhase: mod("crestPhase", "OCEAN_TWO_PI"), loop, displace,
    sumRoom: on(",room:f32"), bedParam: on(",bed:f32"), bedHold: on(`${wgsl(bedHoldSource)}\n`), bedRoom: on("  o.room=max(bedRoom-unbroken*scale,0.0);\n"),
    displacedWind: on(",wind:f32"), bedArg: on(",bed"), windInit: on("  o.wind=1.0;\n"),
    calmSwell: when("*(1.0-smoothstep(CALM_LO,CALM_HI,d))"), windOpen: when("("), windClose: when(")*oceanCalmChop(p)"),
    calmDefs: when(CALM_DEFS_WGSL), mouthShare: when("*(1.0-oceanMouth(p))"), liftKeep: when("*(1.0-oceanMouth(p))"),
  });
}

/** A lattice vertex's ring, where the ring and its hole stand, and the ring's spacing. */
const SEA_RING_WGSL = wgsl(ringSource);

/** A cell of the hole's frame that the finer ring covers, drawn as nothing: its four vertices at one point. */
const SEA_HOLE_WGSL = fill(wgsl(holeSource), { holeCells: HOLE_CELLS });

/**
 * The vertex stage's last step: the lattice's vertex placed on its ring
 * (`seaVertexAt`), then `oceanDisplace.vertex.glsl` on that place, and the
 * depth of water under it from its ring's table. Held to the bed
 * (`SeaLook.bed`), that depth, between the vertex's and the coarser ring's
 * where the two are stitched, is read first and handed to the waves, and the
 * share of the wind sea they kept goes on to the fragment stage.
 */
export function seaVertexWgsl(look: SeaLook): string {
  const bed = look.bed === true;
  return fill(wgsl(vertexSource), {
    ring: SEA_RING_WGSL, ringLast: WATER_RING_COUNT - 1, ringCells: WATER_RING_CELLS, ringMid: WATER_RING_CELLS / 2, holeCells: HOLE_CELLS, uvScale: WATER_UV_SCALE, hole: SEA_HOLE_WGSL,
    bedRead: bed ? `${wgsl(vertexBedSource)}\n` : "", bedHere: bed ? ",seaBedHere+(seaBedCoarse-seaBedHere)*oceanMorph" : "", windLeft: bed ? "1.0-oceanVertex.wind" : "0.0",
  });
}

/** The vertex stage's last step with the waves the coast's profiles' alone (`seaVertexWgsl`). */
export const SEA_VERTEX_WGSL = seaVertexWgsl({ bump: false, loop: false });

/**
 * `oceanLipShape.vertex.glsl`: the plunging lip's strip, vertex definitions
 * after the sea's surface, on the strip's material alone. The crests the
 * strip draws (the tracker's state: a row a slot, a texel a column) and the
 * baked cross-section (a row a keyframe, a texel a vertex) are read at the
 * texel the GLSL's nearest read lands on.
 */
export function seaLipShapeWgsl(look: SeaLook): string {
  // Held to the bed, the strip's swell is read as the open water's (a depth past any the profile's cap reaches): the tracker gives
  // no crest a slot where the bed holds the swell under it (`LipTracker`'s bed), so a live slot's crest stands where the rings'
  // swell is the profile's.
  return fill(wgsl(lipShapeSource), { lipBed: look.bed === true ? ",1.0e6" : "" });
}

/** The lip's strip with the waves the coast's profiles' alone (`seaLipShapeWgsl`). */
export const SEA_LIP_SHAPE_WGSL = seaLipShapeWgsl({ bump: false, loop: false });

/**
 * The strip's vertex, `oceanLip.vertex.glsl`, in place of the lattice's on the
 * strip's material: its position carries the column's world z, the slot and
 * the section's vertex, and `oceanLipPlace` makes the place from them. The
 * swell goes on to the fragment stage as the lattice hands it on, so the
 * sea's shading draws the strip unchanged; the strip carries no depth of
 * its own, which the fragment stage reads from the bed's square.
 */
export const SEA_LIP_VERTEX_WGSL = wgsl(lipVertexSource);

/**
 * The lattice's vertex at rest: on its ring at `level`, no wave on it. What
 * the rain's cover map draws the sea as, as the game draws its rings there
 * with the map's own material.
 */
export function seaRestVertexWgsl(level: number): string {
  return fill(wgsl(restVertexSource), { ring: SEA_RING_WGSL, level: level.toFixed(4), hole: SEA_HOLE_WGSL });
}

/** The rain's rings of `water.fragment.glsl`, the puddles' own: the sea's. */
export const SEA_RAIN_WGSL = fill(wgsl(rainSource), { rainTime: mod("material.seaTime", "3600.0") });

/** `oceanShade.fragment.glsl`: the white water, the whitecaps, the wind sea's slopes and the plunging lip. */
export function seaShadeWgsl(look: SeaLook): string {
  const cascades = cascadesBranch(look);
  const loop = !look.loop ? "" : fill(wgsl(shadeLoopSource), { cascadesSlopes: cascades(wgsl(shadeCascadesSource)), crestKeepBranch: look.fft === true ? "if(material.oceanCoast.w>1.5){return oceanWindPixelKeep(FFT_CASCADE_1,FFT_N,pixel);}\n  " : "" });
  const bump = !look.bump ? "" : wgsl(shadeBumpSource);
  return fill(wgsl(shadeSource), { capCycle: mod("k", "OCEAN_CAP_CYCLES"), capClock: mod("material.seaTime", "(OCEAN_CAP_CYCLES*OCEAN_CAP_PERIOD)"), bump, loop, aheadPhase: mod("(crestPhase+0.5*OCEAN_TWO_PI)", "OCEAN_TWO_PI") });
}

/**
 * The first ripple octave under the sea that draws its wind sea with it:
 * the bump's picture at the lattice's coordinate plus the drift, turned on
 * the frame Babylon.js builds for a normal map with no tangents (the
 * screen's derivatives of the place and of the coordinate, about the ring's
 * own normal, which is up; a derivative down the screen taken the other way
 * round, as Babylon.js's are), and left as the lighting normal. The albedo
 * is taken back to the base colour, which is what Babylon.js hands that
 * point.
 */
export const SEA_BUMP_WGSL = wgsl(bumpSource);

/** Where no bump is read: the albedo taken back to the base colour alone. */
export const SEA_ALBEDO_WGSL = wgsl(albedoSource);

/**
 * The sea's half of `waterLights.fragment.glsl`, its water blended or read through as the look says, then the roughness of the slope
 * variance its normal leaves undrawn. A look's sea of its own (`SeaLook.water`) draws the wind sea's slopes from its ripples' share
 * (`lookSteep.wgsl`, on the tiers with a field), fades them by a pixel its chop makes smaller (`SEA_LOOK_KEEP`), takes the water's
 * own colour toward black (`lookDeep*.wgsl`) and cuts the roughness after (`lookGloss.wgsl`).
 */
export function seaLightsWgsl(look: SeaLook): string {
  const water = look.water ?? null;
  // The pixel the wind sea's slopes are faded by: the look's chop makes it smaller.
  const pixel = `max(length(wOceanDx),length(wOceanDy))${water !== null ? "*SEA_LOOK_KEEP" : ""}`;
  const wind = look.loop
    ? fill(wgsl(lightsWindSource), { pixel, windHeld: look.bed === true ? "*(1.0-input.vOceanSwellB.w)" : "" })
    : `let wSurfaceHeight=wOceanHeight;`;
  const steep = !look.loop ? "" : water !== null ? wgsl(lookSteepSource) : `let wWindSteep=wWindAmp*oceanWindSlopeLimit(material.oceanWindDir.z,wOceanChop,wWindDrawn*wWindAmp*wWindAmp);`;
  const extra = [
    ...(look.bump ? ["N.xz/max(N.y,0.05)*oceanBumpScale(wWindShare,wOceanFoam.y,wOceanChop)"] : []),
    ...(look.loop ? ["wWindSlope*wWindSteep"] : []),
  ].join("+") || "vec2<f32>(0.0)";
  const variance = look.loop ? "wOceanDrawn+wWindDrawn*wWindSteep*wWindSteep" : "wOceanDrawn";
  // The water's own colour taken toward black, where the look asks: the bed's light read through it, or what it lies over.
  const deep = water === null || water.deep === 0 ? "" : `\n${wgsl(lookDeepSource)}\n${wgsl(look.through === true ? lookDeepThroughSource : lookDeepBlendSource)}`;
  const cap = look.loop
    ? wgsl(lightsCapSource)
    : `wOceanCap=oceanCapCells(input.vOceanXZ,wOceanPixel,wWindShare);`;
  const ripples = look.ripples ?? 0;
  const rain = ripples > 0 ? fill(wgsl(lookRainNormalSource), { rainTime: mod("material.seaTime", "3600.0") }) : wgsl(rainNormalSource);
  return fill(wgsl(lightsSource), { mouthShare: look.calm === true ? "*(1.0-oceanMouth(input.vOceanXZ))" : "", rain, wind, steep, extra, variance, through: look.through === true ? waterThroughWgsl(false) : `
alpha=1.0-(1.0-wF)*exp(-2.0*wKdMean*wDepth);`, cap, transmit: look.through === true ? `
wTransmit*=1.0-wFoam;` : "", deep, gloss: water === null ? "" : `\n${wgsl(lookGlossSource)}` });
}

/**
 * `waterCompose.fragment.glsl` on the sea: the white water held matte; then
 * the lit colour summed again from its parts, which Lite has summed already
 * by this point; and, where the look asks for it, more of the sky's
 * reflection added, and with a skyline none of it where the reflection
 * looks toward the land below it (`lookSkyline.wgsl`).
 */
export function seaComposeWgsl(look: SeaLook): string {
  const water = look.water;
  const reflect = water === undefined ? "" : `\n${wgsl(water.skyline > 0 ? lookSkylineSource : lookReflectSource)}`;
  return fill(wgsl(composeSource), { reflect });
}

/** The far rings' constants and functions (`SEA_RAIN_FAR`), among the fragment's definitions after the game's rings; nothing where the look has no `ripples`. */
export function seaRainLookDefsWgsl(look: SeaLook): string {
  const ripples = look.ripples ?? 0;
  if (ripples <= 0) return "";
  const f = (value: number): string => value.toFixed(4);
  const far = SEA_RAIN_FAR;
  return fill(wgsl(lookRainSource), { cell: f(far.cell), pixels: f(far.pixels), life: f(far.life), radius: f(far.radius), rim: f(far.rim), gain: f(ripples * far.tilt) });
}

/**
 * The constants and the one function the look's statements read, among the
 * fragment's definitions; nothing where the look asks for no sea of its own.
 * `ripple` is two numbers: how far the ripples are lifted (up to 1) and how
 * much steeper they are drawn past that; `chop` is the share of the pixel
 * the wind sea's slopes are still faded by (`SEA_LOOK_KEEP`, 1 - chop).
 */
export function seaLookDefsWgsl(look: SeaLook): string {
  const water = look.water;
  if (water === undefined) return "";
  const f = (value: number): string => value.toFixed(4);
  return fill(wgsl(lookSource), { gloss: f(water.gloss), lift: f(Math.min(water.ripple, 1)), steeper: f(Math.max(water.ripple, 1)), reflect: f(water.reflect), keep: f(1 - water.chop), skyline: f(water.skyline), deep: f(water.deep) });
}
