/**
 * The look a game gives the engine's frame: how far the painted frame
 * replaces the rendered one, how wide the far softening blurs, what the
 * weather's exposure is multiplied by, the palette the grade wears, and the
 * weather and the hour a session starts under, a finish over the picture, and the grade by the sun's height. A game hands the part it
 * changes (`SessionGame.look`); `gameLook` fills in the rest from the
 * engine's own, which is what Day Hike renders with.
 *
 * Loads no engine.
 */
import { PAINT_OILS, mixPalette, type PaintPalette } from "./gradeParams.js";
import { SWARD_FLOOR, SWARD_MAX } from "./groundHexParams.js";
import { FAR_SOFT_RADIUS } from "./postFrame.js";
import { PAINT_STRENGTH } from "./postParams.js";
import { RAIN_FADE_NEAR } from "./rainParams.js";
import { sunPositionAt } from "./sky.js";
import { DEFAULT_HOUR } from "./skyWait.js";
import { DEFAULT_WEATHER, WEATHER_PRESETS, type WeatherParams, type WeatherPresetName } from "./weather.js";

/**
 * A finish over the picture. The line is drawn on every tier: in the far softening where there is a post chain (medium and high), and on
 * the low tier by its own pass after the scene's (`lite/lineOnly.ts`). The grain, the edge and the bands are the chain's grade's, and the low
 * tier draws none of them. With every strength 0 the passes' shaders and uniforms are the engine's own and the low tier adds nothing.
 */
export type LookFinish = {
  /** Film grain: the noise's amplitude in the shown picture's units (0: none). A sister game uses 0.028. */
  readonly grain: number;
  /** A darker edge to the frame, over the grade's own vignette: how much is taken at the corners (0: none). 0.14. */
  readonly edge: number;
  /** A line drawn where one thing ends and another begins, found from the scene's depth: its strength, 0 to 1 (0: none). 0.6. */
  readonly line: number;
  /** What the line multiplies the picture by where it is full. [0.16, 0.17, 0.22]. */
  readonly lineColour: readonly [number, number, number];
  /**
   * How deep a step must be to be drawn, as a share of the distance to what is behind it: the line begins at `lineFrom` and is full at
   * `lineTo` (`LINE_FROM` and `LINE_TO`, 0.01 and 0.05: a step of a metre is drawn out to 100 m and full within 20). Lower, shallower
   * relief is drawn and from further off, and so is anything laid a few centimetres off a wall; the depth the line reads is kept to
   * about one part in two thousand, so a `lineFrom` much under 0.005 speckles a flat wall.
   */
  readonly lineFrom: number;
  readonly lineTo: number;
  /**
   * How the line thins out with distance, as a draughtsman lifts the pen (all four optional; where they are not said the line is the
   * same at every distance, as it always was). `lineNear` and `lineFar` are two distances in metres: within `lineNear` the line is as
   * it is above, and it eases over the way to `lineFar`, measured in the logarithm of the distance, so that a long reach is a long
   * ease and there is no ring. At `lineFar` and beyond, a step must be `lineFarBand` times deeper to draw (1 or more: the small steps
   * of a far forest or a fold in a slope stop being drawn, and the few that carry the shape stay), and what is drawn is `lineFarWeight`
   * of the line's strength (0 to 1: lighter than near ones). Defaults `LINE_NEAR`, `LINE_FAR`, 1 and 1.
   */
  readonly lineNear?: number;
  readonly lineFar?: number;
  readonly lineFarBand?: number;
  readonly lineFarWeight?: number;
  /**
   * The line is drawn on what shows through a surface that says how much of the lines behind it it hides (optional; where it is not said the
   * line is drawn from the depth alone, as it always was). It takes effect only on a tier that keeps the frame (`RenderTaskBreak`: the chain's, or the scene's pass on the tier with no chain, where the game's side asks, `RenderSide.keepsFrame`):
   * a surface drawn after the break that writes its own depth (a pane of glass, the water) and writes into the frame's alpha how much it hides
   * of what is behind it, 0 to 1. A line is then drawn behind such a surface by the depth the first half left, and is lighter by that alpha at
   * the nearest thing it is drawn on: a thing out of focus behind a pane has no outline, one at the glass keeps its own. The tier with no chain
   * draws it in its own pass (`lite/lineOnly.ts`), by the same rule; where it keeps no frame it draws the line from the depth alone, as it always did.
   */
  readonly lineThrough?: boolean;
  /**
   * The line on what stands in the water goes only a little way under its surface (optional; where it is not said the line is drawn under the
   * water as above it, as it always was). It takes effect on the tiers whose water is blended over what stands in it and writes no depth (all but
   * the high tier, whose water is opaque over the frame kept behind it and hides the lines there already): below the level of the body nearest
   * the eye (the wet line's, the sea or a lake), a line is kept less the deeper it lies, gone some 15 to 45 cm down by slow waves over the water,
   * and is read from a pixel or so beside its place, swaying with the depth and the time, so what shows through the water is not drawn in ink.
   */
  readonly lineWater?: boolean;
  /** How far the picture's light is gathered into five soft bands, 0 to 1 (0: none). 0.25. */
  readonly bands: number;
};

/** Where a line begins and where it is full, where a game's finish does not say: a step of 1 and of 5 parts in a hundred of the distance behind it. */
export const LINE_FROM = 0.01;
export const LINE_TO = 0.05;

/** Where the line's thinning begins and ends, in metres, where a finish does not say: it then does not thin (band 1, weight 1), so the distances matter to nothing. */
export const LINE_NEAR = 40;
export const LINE_FAR = 600;

/** No finish: every strength 0. */
export const NO_FINISH: LookFinish = { grain: 0, edge: 0, line: 0, lineColour: [1, 1, 1], lineFrom: LINE_FROM, lineTo: LINE_TO, bands: 0 };

/** Whether the finish's line is drawn: in the far softening, or on the low tier by its own pass (`lite/lineOnly.ts`). */
export function finishDrawsLine(finish: LookFinish): boolean {
  return finish.line > 0;
}

/** Whether the line is drawn on what shows through marked surfaces, in the far softening or the no-chain tier's line pass: the finish asks for it (`LookFinish.lineThrough`), draws a line, and the tier keeps the frame (`keeps`). */
export function finishDrawsLineThrough(finish: LookFinish, keeps: boolean): boolean {
  return keeps && finish.lineThrough === true && finishDrawsLine(finish);
}

/** Whether the line goes only a little way under the water (`LookFinish.lineWater`): the finish asks for it and draws a line. */
export function finishDrawsLineWater(finish: LookFinish): boolean {
  return finish.lineWater === true && finishDrawsLine(finish);
}

/** Whether the grade lays the finish's bands, grain or edge over the picture. */
export function finishDrawsInGrade(finish: LookFinish): boolean {
  return finish.grain > 0 || finish.edge > 0 || finish.bands > 0;
}

/** The far softening's `finishLineBand` uniform: where the line begins and where it is full. */
export function finishLineBandUniform(finish: LookFinish): [number, number] {
  return [finish.lineFrom, finish.lineTo];
}

/**
 * The `finishLineFar` uniform: `lineNear`, `lineFar` (kept apart, so the shader never divides by nothing), the multiple of the band at
 * `lineFar` (not under 1) and the share of the strength left there (0 to 1).
 */
export function finishLineFarUniform(finish: LookFinish): [number, number, number, number] {
  const near = Math.max(finish.lineNear ?? LINE_NEAR, 0.01);
  const far = Math.max(finish.lineFar ?? LINE_FAR, near * 1.01);
  return [near, far, Math.max(finish.lineFarBand ?? 1, 1), Math.min(Math.max(finish.lineFarWeight ?? 1, 0), 1)];
}

/** The far softening's `finishLine` uniform: the line's colour, then its strength. */
export function finishLineUniform(finish: LookFinish): [number, number, number, number] {
  return [finish.lineColour[0], finish.lineColour[1], finish.lineColour[2], finish.line];
}

/** The grade's `finishGrade` uniform: the grain's amplitude, the edge's share, the bands' strength. */
export function finishGradeUniform(finish: LookFinish): [number, number, number] {
  return [finish.grain, finish.edge, finish.bands];
}

export type GameLook = {
  /** How far the painted frame replaces the rendered one, 0 to 1. At 0 the paint pass is not drawn. */
  readonly paint: number;
  /** The far softening's radius, pixels. At 0 the far frame is left sharp; the ground cloud is still marched. */
  readonly farSoft: number;
  /** What the weather's exposure is multiplied by. */
  readonly exposure: number;
  /** The palette the grade wears until one is set by name. */
  readonly palette: PaintPalette;
  /** The weather a session starts under. */
  readonly weather: WeatherParams;
  /** The engine's preset that weather stands for where a preset is read by name (the lakes' calm). */
  readonly weatherName: WeatherPresetName;
  /** The hour a session starts at. */
  readonly hour: number;
  /** A finish over the picture: bands, grain, an edge and a line from depth. A game gives a whole one or none. The low tier draws only its line. */
  readonly finish: LookFinish;
  /**
   * The grade by the sun's height, for a game whose day is long: in ascending order of `sun`. Where there are any, the palette and the
   * exposure's gain are theirs at every hour (`lookGradeAt`), and `palette` and `exposure` are not read. Empty: the one palette and the one gain.
   */
  readonly grades: readonly LookGrade[];
  /** The ground under the grass (`LookSward`). */
  readonly sward: LookSward;
  /**
   * A deeper sand (`LookSand`): the terrain's sand and pebble layers drawn with their texture's repeat broken, colour that varies at three
   * scales, tide lines, darker hollows, ripples at the waterline and a graded, ragged wet edge. Absent, the default: the terrain's shader text
   * and uniforms are the engine's own and nothing is added to what a sand pixel costs.
   */
  readonly sand?: LookSand;
  /**
   * A glow (`LookGlow`): the halation chain made a setting, so that lit windows throw a soft halo. Absent, the default: the halation is the
   * tier's own (high has it, medium does not) and its threshold, strength and reach are the engine's constants. Set, medium has the same
   * three passes as high.
   */
  readonly glow?: LookGlow;
  /**
   * How the air answers the lights a game sets (`LookAir`). Absent, the default: no light is drawn in the air.
   */
  readonly air?: LookAir;
  /**
   * The ground haze's density as a multiple of the engine's own (absent: 1). Read where the ground haze is drawn.
   */
  readonly haze?: number;
  /**
   * A sea that catches the light (`LookWater`): a glossier surface, more of the wind sea's ripples on its normal and a brighter
   * reflection of the sky, for a dark graded frame in which the engine's own sea reads as one flat sheet. Absent, the default: the
   * sea's shader text and uniforms are the engine's own. Written into the sea's shader text when the renderer is made, so it is
   * fixed for a session, as the sand is.
   */
  readonly water?: LookWater;
  /**
   * A rain that reads another way (`LookRain`): slower, paler, none close to the eye, and more on the lens. Absent, the default: the
   * rain's and the lens's shader text, defines and uniforms are the engine's own. Written into the rain's shader text and uniforms when
   * the renderer is made, so it is fixed for a session, as the sea's is. It looks at the weather's `rain` as it always did; it changes
   * how the drops read, not how many.
   */
  readonly rain?: LookRain;
  /**
   * The palette on the tier with no post chain (low, or a device with no post chain): `true` and the painted palette this frame wears
   * on medium and high (the look's `palette`, its `grades` by the hour, `setPalette`'s fades and a flash of lightning, as the chain's
   * grade chooses it) is laid on in every material's grade there too, with the chain's arithmetic: the band tints, the saturation, the
   * contrast round the pivot, the lift, `keepWarm` and `warmSaturation`. The strokes, the halation and the lens stay the chain's.
   * Absent or false, the default: the low tier wears no palette, and its shader text, uniforms and frame's block are the engine's own.
   * Written into the materials' shader text when the renderer is made (the frame's block is laid out with the palette, and every
   * material that grades lays it on where its block carries it: `lite/frameBlock.ts`, `blockCarriesPalette`), so it is fixed for a
   * session, as the sand is. A look that asks pays, on that tier, the paint step's arithmetic in every fragment (about a hundred
   * vector instructions, three square roots and no other transcendental: the way to linear light and back is a square and a root, a
   * gamma of 2, within about 6 levels of an 8-bit channel of the chain's), and no texture read. The shades' mask is never painted: its
   * colour is data.
   */
  readonly paletteOnLow?: boolean;
};

/**
 * What a game asks of the rain's look, four numbers, each optional and each the engine's own where it is not said (speed 1, light 0,
 * near the engine's 0.6 m, lens 1). The weather's `rain` (0 to 1) still sets how many streaks there are, how much fog and how hard
 * the lens works; these set what each streak looks like. Under a strong teal grade at dusk the engine's streaks read as dark smears
 * and, near the eye, as big fast ones; these let the rain be pale, slow and kept away from the lens.
 */
export type LookRain = {
  /**
   * What every class's fall speed is multiplied by, 0.1 to 3 (1: the engine's 4.5 to 9 m/s). 0.5 is half as fast. The streaks' length
   * follows the speed (it is the motion blur of a frame), so a slower rain is also shorter. A class's speed is rounded to the nearest
   * half metre a second, which keeps the vertical fold exact (`rainSpeedsUnder`). The drips under a canopy are not changed.
   */
  readonly speed?: number;
  /**
   * How bright a streak reads, 0 to 1 (0: the engine's). The streak's colour is the fog colour lifted a little; at dusk that is a dark
   * teal and the streak a dark smear on a lighter sky. This takes the colour that share of the way to white before the scene's fog is
   * mixed in, so a near streak reads as pale water and a far one still goes to the air's colour. The alpha is not touched. The splashes
   * on the ground take the same colour.
   */
  readonly light?: number;
  /**
   * The distance from the eye, in metres, where streaks begin to show, 0 to 8 (the engine's 0.6). No streak is drawn nearer than this,
   * and it fades in over the next 0.9 m, as the engine's does over 0.6 to 1.5. At 3 the big smears close to the frame are gone.
   */
  readonly near?: number;
  /**
   * What the lens's strength is multiplied by, 0 to 3 (1: the engine's). The lens takes `LENS.ahead` (0.6) of the rain value looking
   * level and the rest looking up, so 1.5 makes it 0.9 looking level, and above 1.67 it is past full there. The drops on the glass
   * are more refraction and more mist on the frame, and the pass runs when the strength is over its floor.
   */
  readonly lens?: number;
  /**
   * How much longer every streak is drawn, 1 to 8 (1: the engine's). A streak is the motion blur of a frame, at most half a metre;
   * this stretches both, so at 3 a fast drop is a line about a metre and a half long. Rain the eye reads as rain is long thin lines,
   * not dashes: pair it with `width` and `alpha` below 1, so the longer line is no heavier.
   */
  readonly length?: number;
  /**
   * What every streak's width is multiplied by, 0.1 to 2 (1: the engine's 12 to 30 mm). Where it is set, a streak is also drawn at
   * least a pixel wide and fainter by the share it is under that (`RAIN_MIN_PIXELS`), so a thin streak far off stays a faint line
   * and does not break into crawling dashes.
   */
  readonly width?: number;
  /** What every streak's alpha is multiplied by, 0 to 2 (1: the engine's 0.45 to 0.75 by the drop's size). */
  readonly alpha?: number;
  /**
   * The rain's rings on the sea seen from afar, 0 to 3 (0: the engine's, whose rings are a few centimetres and gone in a pixel past
   * a few metres). Where it is set the rings go on past that in cells grown with the distance, a ring a few pixels across wherever
   * it is (`SEA_RAIN_FAR`), so the far water is dimpled by rings that come and go; the number is how hard they tilt the surface.
   * The sea only: a lake's rings are its own.
   */
  readonly ripples?: number;
  /**
   * How far the splashes reach, metres, 0 or 12 to 150 (0: the engine's, a disc of 10 m round the eye). Where it is set the rings
   * are thrown over the ground in the view's wedge out to this far, as many more as keep the engine's per square metre (to
   * `SPLASH_LOOK.most` times the tier's), grown with the distance so a ring far off is still a few pixels; and the cover map they
   * land on is grown and moved ahead of the eye to hold the whole wedge with room for a film's drift, so it is not placed again
   * mid-shot and no splash pops in (`splashCoverMap`: 336 m a side at 1024 texels for a reach of 150, against the engine's 96 at 512).
   */
  readonly splashes?: number;
  /**
   * The lens's least strength while it rains, 0 to 1 (0: the engine's, which takes less looking level than looking up). The
   * strength is the larger of this and what the pitch and `lens` give, eased in over the first tenth of the rain value, so drops
   * on the glass show in a level shot.
   */
  readonly lensFloor?: number;
  /**
   * How bright the splashes read, 0 to 1, as `light` is for the streaks (absent: they follow `light`, as they always did). The
   * splashes take the streaks' colour; at a dark grade's `light` they sink into the wet street, so this lets the streaks stay dark
   * while the splashes still read.
   */
  readonly splashLight?: number;
  /**
   * How thick the splashes lie past `SPLASH_LOOK.near` (20 m) under a reach, 0.02 to 1, as a share of the engine's per square metre
   * (1: the engine's all the way out, as they always were). Within the near radius they keep the engine's spread; past it they are
   * this much as thick, and as many fewer are drawn (`splashLookGain`). A far ring is grown to a few pixels, so at the engine's
   * spread out to 150 m the rings overlap on every far street and the town reads as flooded; at a tenth to a quarter it reads as rain.
   */
  readonly splashFar?: number;
  /**
   * How far past `SPLASH_LOOK.near` (20 m) a splash under a reach is drawn at half its strength, metres, 0 or 1 to 150 (0: none,
   * every ring as strong out to the reach as near the eye, as they always were). A ring `d` metres past the near radius is drawn
   * `1 / (1 + (d / fade)²)` as strong, so the near splashes are untouched and the far ones, each grown to a few pixels
   * (`SPLASH_LOOK.minPixels`), fade toward nothing instead of lying over every far street as a speckle as strong as the nearest.
   */
  readonly splashFade?: number;
};

/** A look's rain as the rain's and the lens's code read it: every number said and held to its range. */
export type RainLook = {
  readonly speed: number; readonly light: number; readonly near: number; readonly lens: number;
  readonly length: number; readonly width: number; readonly alpha: number; readonly ripples: number; readonly splashes: number; readonly lensFloor: number;
  /** The splashes' own share to white, or null where they follow `light`. */
  readonly splashLight: number | null;
  /** The splashes' spread past the near radius, as a share of the engine's (1: the engine's). */
  readonly splashFar: number;
  /** The metres past the near radius at which a splash is at half its strength, or 0 for none. */
  readonly splashFade: number;
};

/** A look's rain with every number the engine's own: the start a test or a caller fills in. */
export const ENGINE_RAIN_LOOK: RainLook = { speed: 1, light: 0, near: RAIN_FADE_NEAR[0], lens: 1, length: 1, width: 1, alpha: 1, ripples: 0, splashes: 0, lensFloor: 0, splashLight: null, splashFar: 1, splashFade: 0 };

/** The rain's numbers of a look, held to their ranges; null where the look has none, or every number is the engine's own. */
export function lookRain(rain: LookRain | undefined): RainLook | null {
  if (rain === undefined) return null;
  const finite = (value: number | undefined, own: number): number => (value === undefined || !Number.isFinite(value) ? own : value);
  const speed = Math.min(Math.max(finite(rain.speed, 1), 0.1), 3);
  const light = Math.min(Math.max(finite(rain.light, 0), 0), 1);
  const near = Math.min(Math.max(finite(rain.near, RAIN_FADE_NEAR[0]), 0), 8);
  const lens = Math.min(Math.max(finite(rain.lens, 1), 0), 3);
  const length = Math.min(Math.max(finite(rain.length, 1), 1), 8);
  const width = Math.min(Math.max(finite(rain.width, 1), 0.1), 2);
  const alpha = Math.min(Math.max(finite(rain.alpha, 1), 0), 2);
  const ripples = Math.min(Math.max(finite(rain.ripples, 0), 0), 3);
  // A reach under the engine's disc is none: the rings stay round the eye.
  const reach = Math.min(Math.max(finite(rain.splashes, 0), 0), 150);
  const splashes = reach < 12 ? 0 : reach;
  const lensFloor = Math.min(Math.max(finite(rain.lensFloor, 0), 0), 1);
  const splashLight = rain.splashLight === undefined || !Number.isFinite(rain.splashLight) ? null : Math.min(Math.max(rain.splashLight, 0), 1);
  const splashFar = Math.min(Math.max(finite(rain.splashFar, 1), 0.02), 1);
  // A fade under a metre is none.
  const fade = Math.min(Math.max(finite(rain.splashFade, 0), 0), 150);
  const splashFade = fade < 1 ? 0 : fade;
  const look = { speed, light, near, lens, length, width, alpha, ripples, splashes, lensFloor, splashLight, splashFar, splashFade };
  const own = ENGINE_RAIN_LOOK as Record<string, number | null>;
  return Object.entries(look).every(([name, value]) => own[name] === value) ? null : look;
}

/**
 * What a game asks of the sea's surface, three numbers, each optional and each the engine's own where it is not said (gloss 0,
 * ripple 0, reflect 1). The sea's slopes are held to Cox and Munk's variance for its wind and shelter; the share its normal does
 * not draw is its roughness, and roughness, in a scene whose sky is one sharp level with no diffuse light (`skyCapture.ts`), dims
 * the sky's reflection rather than blurring it. These three let more of the light through.
 */
export type LookWater = {
  /**
   * How much of the roughness is taken off, 0 to 0.95 (0: none): the shader's roughness is multiplied by `1 - gloss`. The sky's
   * reflection is brighter (less of it is lost to the roughness) and the sun's and the lamps' highlights on it are smaller and
   * hotter. 0.5 halves it.
   */
  readonly gloss?: number;
  /**
   * How far the wind sea's ripples are drawn on the normal where the engine draws less of them, 0 to 1, and past 1 steeper still
   * (0: as the engine draws them). The fetch from the coast and the lee of the headlands cut how much of the wind sea is drawn, which
   * in a harbour is almost none; at 1 the shading normal carries the whole wind sea, still held to Cox and Munk's slopes for the
   * wind (so its roughness falls to the floor), and past 1 its slopes are that many times steeper than those. Only the normal: the
   * surface's height, its depth and its whitecaps are the engine's. Drawn on the tiers that draw a field of the wind sea (medium and
   * high); the low tier's bump is as it was.
   */
  readonly ripple?: number;
  /** What the sky's reflection on the sea is multiplied by, 0 or more (1: the engine's own). The sun's and the lamps' highlights are not. */
  readonly reflect?: number;
  /**
   * How far the wind sea's short waves are kept on the normal past the size of a pixel, 0 to 1 (0: as the engine keeps them). The
   * engine fades each of the wind sea's fields once its shortest wave is finer than about two pixels; the field of the short waves
   * (0.2 to 6 m) is one, so a few tens of metres off, where a pixel spans a fifth of a metre of water seen low, the chop that makes
   * water read as water is gone and only the long waves' broad tilts are left. At 1 nothing is faded, and the frame's anti-aliasing
   * averages the waves finer than a pixel; between, the pixel the fade reads is that share smaller. Only the normal: the whitecaps'
   * crests and the surface's height keep the engine's fade. Drawn on the tier whose wind sea is the three fields (high), and on
   * the loop's (medium), whose one field is faded the same way.
   */
  readonly chop?: number;
  /**
   * The sine of the height above the horizon below which a reflection that looks toward the land sees the land and not the sky, 0 to
   * 1 (0: the engine's, every reflection the sky's). The sea reflects the sky alone, so a sea made dark by a low `reflect` is dark
   * evenly and its ripples are dimmed with it. Water off a waterfront is dark because flat water reflects the dark buildings, and
   * its ripples show as the facets that tilt to the sky above their roofs: with a skyline the reflection of a ray toward the land
   * (the engine's +x) below it is taken out, so the flat water is dark and a raised `reflect` lights only the facets that see the
   * sky. 0.5 is a roofline 30 degrees up.
   */
  readonly skyline?: number;
  /**
   * How far the water's own colour is taken toward black, 0 to 1 (0: the engine's): the light it scatters back from under its
   * surface, and the bed seen through it (or, on a tier that blends its water, what lies under it), which in a shallow harbour is
   * most of what a dark sea shows. The reflection, its ripples and the white water are not touched.
   */
  readonly deep?: number;
  /**
   * The share of the air laid over the sea that is kept, 0 to 1 (1: the engine's). The haze and the fog between the eye and the
   * water are what a dark sea shows when its own colour is gone; with less of them the water goes toward black. The sea's alone:
   * the air over everything else is the engine's.
   */
  readonly haze?: number;
  /**
   * The waves held to the real depth of water under them (absent or false: off, the engine's). The sea's swell is the engine's own
   * straight coast's profiles, which a world's ground may leave: a town's quay and made ground stand where they say there is three
   * metres of water, and the open swell is drawn over them. On, the drawn swell is held to Weggel's breaker index times the depth
   * the rings' table holds under each vertex and the wind sea's height to what that leaves (its slopes are kept), so at the
   * waterline and on land the surface lies at the still level; and the high tier's plunging lip and its spray are given no crest
   * where that hold lowers the swell under it. Where the bed is as deep as the profile or deeper nothing changes. Not a number of
   * the look's light: on alone, the sea's shading is the engine's (`lookWater` is null) and only its height is held.
   */
  readonly bed?: boolean;
};

/** Whether a look's sea is held to the real depth of water under it (`LookWater.bed`). */
export function lookWaterBed(water: LookWater | undefined): boolean {
  return water?.bed === true;
}

/** A look's sea as the sea's shader reads it: every number said and held to its range. */
export type SeaWaterLook = { readonly gloss: number; readonly ripple: number; readonly reflect: number; readonly chop: number; readonly skyline: number; readonly deep: number; readonly haze: number };

/** The most roughness `LookWater.gloss` takes off: a sea with none would have highlights of no size. */
export const WATER_GLOSS_MAX = 0.95;

/** The sea's numbers of a look, held to their ranges; null where the look has none, or every number is the engine's own. */
export function lookWater(water: LookWater | undefined): SeaWaterLook | null {
  if (water === undefined) return null;
  const finite = (value: number | undefined, own: number): number => (value === undefined || !Number.isFinite(value) ? own : value);
  const gloss = Math.min(Math.max(finite(water.gloss, 0), 0), WATER_GLOSS_MAX);
  const ripple = Math.max(finite(water.ripple, 0), 0);
  const reflect = Math.max(finite(water.reflect, 1), 0);
  const chop = Math.min(Math.max(finite(water.chop, 0), 0), 1);
  const skyline = Math.min(Math.max(finite(water.skyline, 0), 0), 1);
  const deep = Math.min(Math.max(finite(water.deep, 0), 0), 1);
  const haze = Math.min(Math.max(finite(water.haze, 1), 0), 1);
  return gloss === 0 && ripple === 0 && reflect === 1 && chop === 0 && skyline === 0 && deep === 0 && haze === 1
    ? null
    : { gloss, ripple, reflect, chop, skyline, deep, haze };
}

/**
 * How the air answers the lights a game sets (`setAirLights`), three numbers and a reach. Absent, the default: no light is drawn in the air and the far
 * softening's text is the engine's own.
 */
export type LookAir = {
  /** How strongly even air scatters a light to the eye. */
  readonly scatter: number;
  /** How strongly the ground cloud scatters it. */
  readonly fog: number;
  /** How far a facing light is thrown forward: 0 lights its whole side evenly, 1 falls off by the cosine from straight out. */
  readonly lobe: number;
  /**
   * How far a light reaches, metres: its strength falls to nothing there (its inverse square less what that is at the reach), so it lights
   * the air near it and none of the far frame. Absent or 0, no reach: the inverse square alone, as far as the ray goes. A shaft (a light
   * with a width and a height) goes as far as the reach, 20 m where there is none.
   */
  readonly reach?: number;
  /** How fast a shaft widens as it goes, metres a metre, 0 to 1. Absent, 0: it keeps its rectangle's size. */
  readonly spread?: number;
};

/** Whether a look gives the air its lights (`LookAir`). */
export function lookLightsAir(air: LookAir | undefined): air is LookAir {
  return air !== undefined;
}

/**
 * The look with the air's and the haze's numbers held to their ranges, as the GPU takes them: `scatter` and `fog` at least 0, `lobe` within 0 to
 * 1, `reach` at least 0 and `spread` within 0 to 1 where given (a number that is not finite is 0), `haze` at least 0 (not finite: 1). The look itself where every number already is, else a copy.
 */
export function lookChecked(look: GameLook): GameLook {
  const air = look.air;
  const hold = (value: number, least: number, most: number, own: number): number => (Number.isFinite(value) ? Math.min(Math.max(value, least), most) : own);
  const checked = air === undefined ? undefined
    : { scatter: hold(air.scatter, 0, Infinity, 0), fog: hold(air.fog, 0, Infinity, 0), lobe: hold(air.lobe, 0, 1, 0), ...(air.reach === undefined ? {} : { reach: hold(air.reach, 0, Infinity, 0) }), ...(air.spread === undefined ? {} : { spread: hold(air.spread, 0, 1, 0) }) };
  const haze = look.haze === undefined ? undefined : hold(look.haze, 0, Infinity, 1);
  const sameAir = air === undefined || (checked!.scatter === air.scatter && checked!.fog === air.fog && checked!.lobe === air.lobe && checked!.reach === air.reach && checked!.spread === air.spread);
  if (sameAir && haze === look.haze) return look;
  return { ...look, ...(checked === undefined ? {} : { air: checked }), ...(haze === undefined ? {} : { haze }) };
}

/** What a game asks of the glow: the halation's numbers, which the engine's constants give when the look has none. */
export type LookGlow = {
  /** Exposed linear luminance above which the halo is taken from the frame (the engine's own is 1: brighter than display white). */
  readonly threshold: number;
  /** The halo's gain in the grade (the engine's own is 0.04). */
  readonly strength: number;
  /** The blur's reach: 1 is the engine's own, 2 twice as far. The blur's step between taps is scaled, so no tap is added. */
  readonly radius: number;
  /** How far the weather's mist (0 to 1) widens the reach: the radius is `radius * (1 + mist * weather.mist)`. */
  readonly mist: number;
  /**
   * How far a saturated warm colour counts as bright for the halo, 0 to 1, absent 0: the measure the threshold reads is the larger of the
   * luminance and `warm` times the colour's warmth (its red over its green and blue). Luminance weighs red at a fifth, so a lit red window
   * glows only once a far paler sky would; with `warm` the window glows and the sky does not.
   */
  readonly warm?: number;
};

/**
 * What a game asks of the beach, six numbers, each 0 for off and 1 for the full strength `SAND_DEFAULT` gives it (a number past 1 is
 * stronger still). They are written into the terrain's shader text when the renderer is made, so a look is fixed for a session and a
 * number at 0 leaves its code out of the shader. Every one is drawn only where the ground is sand or pebble.
 */
export type LookSand = {
  /** Breaks the texture's repeat: sand and pebble are read with the hex tiling the grass has, for colour and normal. Any number above 0 is on (it is a switch); not drawn on the low tier. */
  readonly repeat: number;
  /** Colour variation from arithmetic noise in world space, at three scales: mottling at 0.5 m, damp patches at 5 m (slightly darker and less rough), broad drifts at 30 m (value, and a hue between warmer and greyer sand). Drawn at any distance. */
  readonly variation: number;
  /** Tide lines that follow the height above still sea level (`tideLines.ts`): a dark ragged wrack line, a fainter older one, and a storm line above which the sand is paler and coarser. */
  readonly tide: number;
  /** Cavity: the low parts of the grain and of the pebbles, read from the sand's own height map, are darkened (and the high parts lightened), which is the depth cue under an even sky. */
  readonly hollows: number;
  /** Fine ripples (crests 9 cm apart) along the shore from the waterline to half a metre above it, a tilt of the normal and darker troughs, faded out by 12 m from the eye. Not drawn on the low tier. */
  readonly ripples: number;
  /** The wet band's upper edge wanders with noise and fades from wet to damp to dry over a wider band, and the wettest part is glossier. */
  readonly wetEdge: number;
};

/** Every part of the deeper sand on, at the strength it was tuned at. A game spreads it: `sand: { ...SAND_DEFAULT, ripples: 0 }`. */
export const SAND_DEFAULT: LookSand = { repeat: 1, variation: 1, tide: 1, hollows: 1, ripples: 1, wetEdge: 1 };

/** Whether a look asks for any of the deeper sand. */
export function lookHasSand(sand: LookSand | undefined): sand is LookSand {
  return sand !== undefined && (sand.repeat > 0 || sand.variation > 0 || sand.tide > 0 || sand.hollows > 0 || sand.ripples > 0 || sand.wetEdge > 0);
}

/**
 * The ground under the grass. Inside the blade field's reach the terrain that carries a sward is pulled toward one colour, the shaded
 * thatch between the blades, so that ground seen between them, or before they are built round an eye that moves fast, reads as the
 * grass does. `floor` is that colour (linear albedo) and `pull` how far the ground is taken to it at full cover, 0 to 1. A look that
 * darkens the blades (a line drawn on every blade's edge does) wants a darker floor and a full pull, or bare ground shows pale.
 */
export type LookSward = { readonly floor: readonly [number, number, number]; readonly pull: number };

/** The grade where the sun stands at one height. */
export type LookGrade = {
  /** The sun's height as `sunPositionAt(hour).y` gives it: 1 overhead, 0 on the horizon, under 0 below it. */
  readonly sun: number;
  /** The palette the grade wears there. */
  readonly palette: PaintPalette;
  /** What the weather's exposure is multiplied by there, under a clear sky. */
  readonly exposure: number;
  /** The same under full cloud: the gain is between the two by the weather's cloud cover. */
  readonly overcast: number;
};

/** The engine's own look: the constants the frame is drawn with when a game changes none. */
export const ENGINE_LOOK: GameLook = {
  paint: PAINT_STRENGTH,
  farSoft: FAR_SOFT_RADIUS,
  exposure: 1,
  palette: PAINT_OILS,
  weather: WEATHER_PRESETS[DEFAULT_WEATHER],
  weatherName: DEFAULT_WEATHER,
  hour: DEFAULT_HOUR,
  finish: NO_FINISH,
  grades: [],
  sward: { floor: [SWARD_FLOOR.r, SWARD_FLOOR.g, SWARD_FLOOR.b], pull: SWARD_MAX },
};

/**
 * The palette and the exposure's gain of `look` at `hour` under `cloud` (the weather's cloud cover, 0 to 1), from its grades: the two
 * the sun stands between, mixed by where it stands, and the first or the last past either end. Null where the look has no grades,
 * and the caller reads the look's one palette and gain as it always has.
 */
export function lookGradeAt(look: GameLook, hour: number, cloud: number): { readonly palette: PaintPalette; readonly exposure: number } | null {
  const grades = look.grades;
  if (grades.length === 0) return null;
  const sun = sunPositionAt(hour).y;
  const c = Math.min(1, Math.max(0, cloud));
  const gain = (g: LookGrade): number => g.exposure + (g.overcast - g.exposure) * c;
  let below = grades[0] as LookGrade;
  if (sun <= below.sun) return { palette: below.palette, exposure: gain(below) };
  for (let i = 1; i < grades.length; i++) {
    const above = grades[i] as LookGrade;
    if (sun <= above.sun) {
      const t = (sun - below.sun) / (above.sun - below.sun);
      return { palette: mixPalette(below.palette, above.palette, t), exposure: gain(below) + (gain(above) - gain(below)) * t };
    }
    below = above;
  }
  return { palette: below.palette, exposure: gain(below) };
}

/** A game's look from the part it gives: the engine's own look itself where it gives none, else the engine's with its part over it. */
export function gameLook(own?: Partial<GameLook>): GameLook {
  return own === undefined ? ENGINE_LOOK : { ...ENGINE_LOOK, ...own };
}
