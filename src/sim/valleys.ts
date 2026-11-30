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
import { fbm2dInto, hash2, hash3, NOISE } from "./field.js";
import { CORRIDOR, ROAD_CORRIDOR_HALF, corridorAcrossInto } from "./road.js";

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
/** The least the deck stands over the flats (m): a bridge needs room under it. */
export const DECK_CLEAR = 3;
/** How far seaward of the coast line the dredged channel reaches before it fades out (m): full from `CHANNEL_FULL`. */
export const CHANNEL_SEA = 450;
export const CHANNEL_FULL = 300;

// ---- The axis ----------------------------------------------------------------
/** The axis's wobble: its wavelength (m) and octaves, and the straight stretch inland of the coast line (m) and the run over which the wobble comes in. */
export const WOBBLE_WAVELENGTH = 2200;
export const WOBBLE_OCTAVES = 2;
export const WOBBLE_CALM = 800;
export const WOBBLE_RISE = 600;

// ---- Along the valley: the floor's half-width, its sides, its height ------------------
/** The floor's half-width at the narrows under the bridges (m), how far inland of the highway's centre line the narrows hold (m: the highway's x moves across a span), and the run over which the floor opens to the estuary's. */
export const WF_N = 60;
export const NARROWS_HALF = 75;
export const OPEN_LEN = 600;
/** The estuary's length from the highway to the head of tide (m), its floor's half-width and its water's half-width: each a draw between these. */
export const LE_MIN = 800;
export const LE_MAX = 1100;
export const WF_EST_MIN = 420;
export const WF_EST_MAX = 520;
export const WE_MIN = 110;
export const WE_MAX = 150;
/** Beyond the head of tide the floor's half-width is a slow noise between `WF_UP_MIN` and `WF_UP_MIN + WF_UP_SPAN`, of this wavelength, coming in over `WF_UP_BLEND`. */
export const WF_UP_MIN = 90;
export const WF_UP_SPAN = 510;
export const WF_UP_WAVELENGTH = 4500;
export const WF_UP_BLEND = 1500;
/** The octaves of the noises of the width (`WF_UP_OCTAVES`), the floor's height (`PLATEAU_OCTAVES`), the river's wander (`RIVER_OCTAVES`) and the floor's relief (`RELIEF_OCTAVES`). */
export const WF_UP_OCTAVES = 1;
export const PLATEAU_OCTAVES = 1;
export const RIVER_OCTAVES = 1;
export const RELIEF_OCTAVES = 1;
/** The sides' width is `WS_BASE + WS_PER_WF * Wf`, a tenth of it at the coast line and the whole of it from `SIDE_RISE` inland: a headland and a sea stack beside the mouth are not planed down. */
export const SIDE_SEA = 0.1;
export const SIDE_RISE = 400;
/** The floor stands at the flats' height to the head of tide, climbs at `FLOOR_GRADE` from it (its corner rounded over `FLOOR_KNEE` m), and eases over `PLATEAU_BLEND` m into a plateau of a slow noise, `PLATEAU_MID` plus or minus `PLATEAU_AMP`, of this wavelength. */
export const FLOOR_GRADE = 0.005;
export const FLOOR_KNEE = 100;
export const PLATEAU_MID = 55;
export const PLATEAU_AMP = 25;
export const PLATEAU_WAVELENGTH = 18000;
export const PLATEAU_BLEND = 8000;
/** Where the body of the valley begins along its axis, as a window rising from `sb - BODY_FROM` to `sb - BODY_TO` (m from the coast line, `sb` the highway's offset). */
export const BODY_FROM = 100;
export const BODY_TO = 60;
/** The body's window in the sample's own coast distance (m): the coast's warp puts the real coast line up to 250 m off the valley's. */
export const BODY_D_LO = 10;
export const BODY_D_HI = 40;
/**
 * The dredged channel: a trench `CHANNEL_DEPTH` m under the sea, `CHANNEL_FLAT` m of half-width at the bed and rising to the
 * flats by `CHANNEL_REACH` (the narrows' half-width, 60 m): seaward through the beach and landward through the estuary.
 */
export const CHANNEL_DEPTH = -7;
export const CHANNEL_FLAT = 20;
export const CHANNEL_REACH = 60;
/** The estuary's basin: its bed `BASIN_DEPTH` m under the sea, the banks rising over `BASIN_RUN` m beyond its water's half-width. */
export const BASIN_DEPTH = -5;
export const BASIN_RUN = 32;
/**
 * The river's channel above the head of tide: a cut carved down to the river's own bed (`riverBedInto`: `RIVER_DEPTH` m under the floor, its swale `RIVER_SWALE` m at a divide), wandering by `RIVER_WANDER` of the floor's half-width
 * across it with a noise of this wavelength. Its bed's half-width is `RIVER_BED_MID` plus or minus `RIVER_BED_VAR` m by a noise of `RIVER_BED_WAVELENGTH` m,
 * and its banks rise 1 in `RIVER_BANK_MID` at their steepest (plus or minus `RIVER_BANK_VAR`, the wider bed the steeper: 3.2, so that the water has banks; a pool's scoop at the foot of a bank steepens it by half again, so none is steeper than the rock threshold): the outside of a bend, where the wander's curvature
 * (a bend of `RIVER_BEND` per metre is a full one) turns that bank's side, is cut to 1 in `RIVER_BANK_CUT`, and the inside lies back to 1 in
 * `RIVER_BANK_BAR` with a gravel bar `RIVER_BAR_HEIGHT` m high, whose crest stands `RIVER_BAR_AT` of a bank's run out from the bed's edge and whose half-width is
 * `RIVER_BAR_HALF` of the run. The run of a bank is its depth times its 1 in k times `RIVER_PEAK` (the steepest slope of a smootherstep over its mean).
 * Every slope is under the one at which the engine paints rock (0.55), which is 1 in 1.8.
 */
export const RIVER_DEPTH = 2.2;
export const RIVER_WANDER = 0.32;
export const RIVER_WAVELENGTH = 700;
export const RIVER_BED_MID = 11;
export const RIVER_BED_VAR = 4;
export const RIVER_BED_WAVELENGTH = 300;
export const RIVER_BANK_MID = 3.2;
export const RIVER_BANK_VAR = 0.4;
export const RIVER_BANK_CUT = 2.8;
export const RIVER_BANK_BAR = 12;
export const RIVER_BEND = 0.0012;
export const RIVER_BAR_HEIGHT = 1;
export const RIVER_BAR_AT = 0.35;
export const RIVER_BAR_HALF = 0.45;
export const RIVER_PEAK = 1.875;
/** The bed's width takes the banks' saturating share (`bankShareInto`, gain `RIVER_BED_GAIN`) so that pools (30 m) and riffles (14 m) are common, not extremes; and the cut's edge is moved by a gradient noise of `RIVER_EDGE_AMP` m at `RIVER_EDGE_WAVELENGTH` m, so that its two edges are not parallel lines. */
export const RIVER_BED_GAIN = 2.2;
export const RIVER_EDGE_AMP = 2;
export const RIVER_EDGE_WAVELENGTH = 40;
/** The farthest a river's cut reaches from its own centre line (m): the widest bed and the longest bank's run. */
/** The wander's second derivative in `s` per unit of `t`, over a full bend's: the factor `kap` is scaled by. */
const BEND_K = 1 / (RIVER_WAVELENGTH * RIVER_WAVELENGTH * RIVER_BEND);
/**
 * The river's bed is a level of its own (`riverBedInto`), so the cut's depth under the floor is not `RIVER_DEPTH` everywhere: where the bed has been carried through a hump of the floor it is deeper (by up to the
 * hump's height, `RIVER_DIVIDE_MIN`), and a bank's run follows its depth (never under `RIVER_RUN_DEPTH_MIN` m of it, softly over `RIVER_RUN_SOFT`), but is held to `RIVER_RUN_MAX` m (softly, over `RIVER_RUN_LEN_SOFT`)
 * so that the cut's reach is bounded: a bank whose run is held is steeper than its 1 in k, by less than the rock threshold at the depth the floor allows.
 * The wander is held to the axis at the head of tide: its share of the floor's half-width is `RIVER_WANDER_HEAD` there and `RIVER_WANDER` from `RIVER_HOLD` m inland of it. The floor's relief returns to
 * the banks over `RIVER_RELIEF_RETURN` m outside them (so that the carve stands on the floor's smooth body; it is under `RIVER_HOLD_EXTRA`, so that the river's reach holds it).
 */
export const RIVER_WANDER_HEAD = 0.04;
export const RIVER_HOLD = 600;
export const RIVER_RUN_DEPTH_MIN = 0.3;
export const RIVER_RUN_SOFT = 0.4;
export const RIVER_RUN_MAX = 60;
export const RIVER_RUN_LEN_SOFT = 4;
export const RIVER_RELIEF_RETURN = 36;
/** The scan: from `RIVER_SCAN_FROM` m inland of the head of tide, every `RIVER_SCAN` m, a cell being `RIVER_CELL_STEPS` of them. */
export const RIVER_SCAN = 50;
export const RIVER_SCAN_FROM = 300;
/** The halvings with which an extremum is found between two steps of the scan. */
export const RIVER_BISECT = 40;
/** The drop (m) an extremum of the floor must have to be a divide or a sink; the plateau wavelengths either side of an extremum that its persistence reads; the most cells the search for the next one goes on for. */
export const RIVER_DIVIDE_MIN = 4;
export const RIVER_PERSIST_CELLS = 4;
export const RIVER_CELLS_MAX = 16;
const RIVER_CELL_STEPS = Math.floor(PLATEAU_WAVELENGTH / RIVER_SCAN);
/** The lattice: its spacing (m), how many points it has under the head of tide, and its block's size. */
export const RIVER_LATTICE = 40;
export const RIVER_LATTICE_BACK = 10;
export const RIVER_BLOCK = 128;
/** The river's depth under the floor at a divide (a swale, m) and the metres of floor under the divide at which it has its full `RIVER_DEPTH`. */
export const RIVER_SWALE = 0.4;
export const RIVER_CHANNEL_HEAD = 1.5;
/** The head's join: in R0 the bed's ceiling is a line that rises `RIVER_JOIN_GRADE` per metre to `RIVER_JOIN_BED` m (under the sea) at `HEAD_HALF` m inland of the head of tide, and inland of that the bed stands the extra depth under the floor that this leaves there, fading over `RIVER_JOIN_LEN` m. */
export const RIVER_JOIN_BED = -1.2;
export const RIVER_JOIN_GRADE = 0.01;
export const RIVER_JOIN_LEN = 500;
/** The river's carve begins this many metres short of the head of tide (the bed's lattice begins 8 points before it) and is whole from `RIVER_CUT_WHOLE` m short of it. */
export const RIVER_CUT_FROM = (RIVER_LATTICE_BACK - 2) * RIVER_LATTICE;
export const RIVER_CUT_WHOLE = 200;

/**
 * Riffles and pools in the bed: a riffle (the bed `RIVER_RIFFLE_RISE` m higher) stands where the bend crosses over (a bend of under `RIVER_RIFFLE_BEND` of a full one) and a noise of `RIVER_RIFFLE_WAVELENGTH` m is
 * between `RIVER_RIFFLE_LO` and `RIVER_RIFFLE_HI`; a pool (the bed up to `RIVER_POOL_SCOUR` m lower) at the apex of a bend, from a bend of `RIVER_POOL_BEND` of a full one to a full one, a scoop of the bed's own width centred half way to the outer bank. Both are weighted by the reach's stage factor (`riverReachInto`: 0 at a divide, 1 from `RIVER_HEAD_DROP` m of bed under it) and by the river's window above the head of tide, so
 * that the water is never shallower than the riffle leaves it nor the bed under the river's own stage more than the scour deep: a riffle's water is 0.3 to 0.9 m deep (the stage `RIVER_STAGE` less the rise), and a pool's up to
 * `RIVER_STAGE` plus the scour (2.1 m; 2.4 m in a slough, whose stage is `RIVER_POOL_STAGE`).
 */
export const RIVER_RIFFLE_RISE = 0.6;
export const RIVER_POOL_SCOUR = 1.2;
export const RIVER_RIFFLE_BEND = 0.35;
export const RIVER_POOL_BEND = 0.4;
export const RIVER_RIFFLE_WAVELENGTH = 160;
export const RIVER_RIFFLE_LO = -0.05;
export const RIVER_RIFFLE_HI = 0.3;
export const RIVER_HEAD_DROP = 2;
/**
 * The river's level `L(s)` (`riverLevelInto`): the water is `RIVER_STAGE` m over the bed in a flowing reach, less toward a divide (its stage factor), where the bed has not risen above the sea; in the reach to the sea it is at least
 * the sea's level (0), and in a reach that drains to a sink it is at least the sink's level, the sink's bed and `RIVER_POOL_STAGE` m: a slack slough, flat, where the two reaches meet. The maximum is softened over `RIVER_LEVEL_SOFT` m. A point is
 * in the river's corridor within `RIVER_CORRIDOR_MARGIN` m of the cut's top. `riverProfileInto` finds the foam's age by looking `RIVER_FOAM_SCAN` m upstream, every `RIVER_FOAM_STEP`, for a riffle of `RIVER_FOAM_CREST` or more of a full one.
 */
export const RIVER_STAGE = 0.9;
export const RIVER_POOL_STAGE = 1.2;
export const RIVER_LEVEL_SOFT = 0.15;
export const RIVER_CORRIDOR_MARGIN = 10;
export const RIVER_FOAM_SCAN = 300;
export const RIVER_FOAM_STEP = 15;
export const RIVER_FOAM_CREST = 0.5;
/**
 * Near a divide the channel narrows with the reach's stage factor `H` (`LEVEL.h`): from `RIVER_CREEK_W0` to `RIVER_CREEK_W1` of it the bed's half-width goes from `RIVER_CREEK_HALF` m (a creek 2 to 4 m wide) to the
 * river's own, the banks' 1 in k from `RIVER_CREEK_BANK` of the river's to the river's, and the gravel bar and the bend's lie-back come in; below `RIVER_CREEK_PRESENT` of `H` the creek's width and depth go
 * to nothing, to the swale of the divide where there is no water. Wherever the creek is whole the water at its centre is at least `RIVER_CREEK_DEPTH` m deep (the bed is cut under the lattice's bed by the shortfall, softly over `RIVER_CREEK_SOFT` m), never a film.
 */
export const RIVER_CREEK_HALF = 1.2;
export const RIVER_CREEK_W0 = 0.25;
export const RIVER_CREEK_W1 = 0.75;
export const RIVER_CREEK_BANK = 1;
export const RIVER_CREEK_PRESENT = 0.12;
export const RIVER_CREEK_DEPTH = 0.15;
export const RIVER_CREEK_SOFT = 0.05;
const RIVER_REACH_MAX = RIVER_BED_MID + RIVER_BED_VAR + RIVER_RUN_MAX + 2 * RIVER_EDGE_AMP;
/**
 * The banks: each bank of the valley wanders by its own noise along the valley (one-dimensional: a value noise of `lineNoiseInto`, cheap, with exact derivatives). The
 * dredged channel's reach and flat, and the estuary basin's half-width, take a noise whose lattice is `BANK_CHANNEL_WAVELENGTH` m (its waves 300 and 150 m long, two octaves) of
 * `BANK_CHANNEL` and `BANK_BASIN` of their value; the floor's half-width takes one of lattice `BANK_FLOOR_WAVELENGTH` m (waves of 3200 and 1600 m: its foot is a valley wall's, and a short wave shears the wall into scarps) of `BANK_FLOOR` of its value, never more than it was.
 * The channel's reach stays within `BANK_CHANNEL` of 60 m either way, and the channel's flat bed with it: never under 30 m wide.
 */
export const BANK_CHANNEL_WAVELENGTH = 150;
export const BANK_FLOOR_WAVELENGTH = 1600;
export const BANK_OCTAVES = 2;
export const BANK_CHANNEL = 0.25;
export const BANK_BASIN = 0.25;
export const BANK_FLOOR = 0.25;
/** The gain the 1-D noise is given before it is held to [-1, 1] (`bankShareInto`): its values seldom leave a third of their range. */
export const BANK_GAIN = 2.2;
/** The floor's own: no gain. The floor's foot is a wall's, which shears by the foot's slope (a quarter of up to 600 m over a wave of 3200 m: 0.27 at the most, where a lattice of 200 m and a gain of 2.2 made 5.5 and drew scarps across the walls). */
export const BANK_FLOOR_GAIN = 1;
/**
 * A harbour (valley 0, where a game plans a port: the option `harbour`, true by default): the estuary's banks run straight where its basin is open, for the quay. Its basin
 * opens its width over `HARBOUR_OPEN` m instead of `OPEN_LEN` (and its depth over `HARBOUR_DEEP`; its floor still over `OPEN_LEN`), the wander of its basin's banks is shut from where it is open (over `HARBOUR_BLEND`), and the
 * estuary is `HARBOUR_EXTRA` m longer, and its axis stays straight to the head of tide (`Valley.calm`), so that a straight bank of 450 m stands between the opening and the head of tide's narrowing in every draw.
 */
export const HARBOUR_OPEN = 450;
export const HARBOUR_BLEND = 60;
export const HARBOUR_DEEP = 120;
export const HARBOUR_EXTRA = 660;
/** A harbour's head: each bank's basin tapers away over `HARBOUR_TAPER` m, ending `HARBOUR_LEAN` m further inland on the bank the river enters by and as much short on the other (`Valley.entry`), 30 m before the head of tide. */
export const HARBOUR_TAPER = 480;
export const HARBOUR_LEAN = 60;
export const HARBOUR_TAPER_END = 30;
/**
 * The mouth's low forms, additive on the ground and under the point's own coast distance window: a bar (a shoal, `BAR_HEIGHT` m) inside the narrows, from `BAR_FROM` m
 * inland of the highway's centre line for `BAR_LEN` m, whose crest is `BAR_ACROSS` m from the axis with a half-width of `BAR_ACROSS_HALF`, off one bank; and a spit (`SPIT_HEIGHT` m)
 * on the other, at the beach, `SPIT_AT` m inland of the coast line, `SPIT_HALF` m either way, its crest `SPIT_ACROSS` m from the axis with a half-width of `SPIT_ACROSS_HALF`.
 * Neither comes within 14 m of the axis, so the channel's flat bed is whole.
 */
export const BAR_FROM = 15;
export const BAR_LEN = 200;
export const BAR_ACROSS = 36;
export const BAR_ACROSS_HALF = 22;
export const BAR_HEIGHT = 2.8;
export const SPIT_AT = 35;
export const SPIT_HALF = 30;
export const SPIT_ACROSS = 42;
export const SPIT_ACROSS_HALF = 24;
/** The farthest from the axis the mouth's low forms reach (m). */
const MOUTH_FORMS_REACH = Math.max(BAR_ACROSS + BAR_ACROSS_HALF, SPIT_ACROSS + SPIT_ACROSS_HALF);
export const SPIT_HEIGHT = 2.2;
/** The floor keeps a share of the ground it replaces, `RELIEF_CAP` m at most either way (a soft cap, reached over `RELIEF_SCALE` m of ground above or under it), and has relief of its own: `RELIEF_AMP` m at `RELIEF_WAVELENGTH`. Both come back from `RELIEF_RETURN` m outside the estuary's water. */
export const RELIEF_CAP = 3;
export const RELIEF_SCALE = 60;
export const RELIEF_AMP = 1.2;
export const RELIEF_WAVELENGTH = 180;
export const RELIEF_RETURN = 150;
/** The kept share of the replaced ground fades out over the inner part of the side: whole where the side's own weight (`lat`, 1 at the floor's edge and 0 at the mountain) is at most this, and none where it is 1, so that a point on the flat floor needs nothing of the ground the floor replaces (`valleyLazyInto`). */
export const RELIEF_FADE_FROM = 0.5;
/** The kept share fades out only up the valley: it is whole to the head of tide (the estuary's banks keep their relief, and their flats) and gone from `RELIEF_FADE_S1` m beyond it, where the floor is the valley's own. */
export const RELIEF_FADE_S1 = 600;
/** The floor falls toward the river by `CROSSFALL` per metre across it (rounded over `CROSSFALL_SOFT` m at the axis). */
export const CROSSFALL = 0.006;
export const CROSSFALL_SOFT = 10;
/** The margin (m) over which a carve takes the ground down to its bed. */
export const CARVE_SOFT = 0.5;
/** How far a point of the valley can be from its axis and still feel the channel's or the basin's noise: the channel's longest reach, or the basin's widest half-width and the relief's return. */
const BANK_NEAR = Math.max(CHANNEL_REACH * (1 + BANK_CHANNEL), WE_MAX * (1 + BANK_BASIN) + BASIN_RUN + RELIEF_RETURN);
/**
 * The coast highway's bridge. The deck stands at the option's `deck` over the narrows; the grade line is raised to it by a bump that reaches
 * `GRADE_BUMP_REACH` m beyond each end of the span (so its steepest part stays under 3 percent), and the span's ends are where the ground along
 * the highway crosses the deck's height less `SPAN_BELOW` m or, where it never does (the cove's backshore stands at 3 m, and a deck of 9 would run
 * 620 m down it), where the valley's ground ends: found by walking out from the axis in steps of `SPAN_STEP` m, at most `SPAN_SCAN` m
 * either way. Over the span the corridor's fill is taken away by a window that opens over `FILL_EDGE` m inside each end, so the ground under the deck
 * is the channel's, and the road's bed outside it is the corridor's whole (the deck carries the road across the span, and the abutment's slope under it).
 */
export const GRADE_BUMP_REACH = 440;
export const SPAN_BELOW = 0.5;
export const SPAN_SCAN = 310;
export const SPAN_STEP = 2;
/** The halvings with which a span's end is found between two steps of the walk. */
export const SPAN_BISECT = 40;
export const FILL_EDGE = 40;
/** The head of tide's window: the estuary's basin and the dredged channel end, and the river's own channel begins, over this half-width (m) about it. */
export const HEAD_HALF = 100;

/**
 * What a valley is made to look like and grow (section 7 of its design), read by the engine's own paint and masks: nothing here shapes the ground, but each number is in the level id, as the
 * trees and the ground cover that stand by it are the simulation's. The flats and the valley floor lift the shore's rules by `LOOK_LIFT` m (so that they paint as soil and grass and carry
 * trees, which a 3 m floor would not), except the margin of the estuary under `LOOK_MUD` m (plus or minus `LOOK_MUD_NOISE`, by a noise of `LOOK_MUD_WAVELENGTH` m, so that its edge is not a
 * contour line), which stays wet sand. Within `LOOK_ALDER` m of the river's banks a strip of alder and willow stands, broken by a noise of `LOOK_ALDER_WAVELENGTH` m. The floor is pasture
 * (a tree share of `LOOK_PASTURE` is left: lone trees), brush (`LOOK_BRUSH`) or the wood's own, by a slow noise of `LOOK_PATCH_WAVELENGTH` m; the wood's edge against the floor is a threshold
 * shifted by a noise of `LOOK_EDGE_WAVELENGTH` m (tongues and bays of 30 to 120 m).
 */
export const LOOK_LIFT = 10;
export const LOOK_MUD = 0.9;
export const LOOK_MUD_NOISE = 0.6;
export const LOOK_MUD_FADE = 0.35;
export const LOOK_MUD_WAVELENGTH = 40;
export const LOOK_ALDER = 25;
export const LOOK_ALDER_FADE = 6;
export const LOOK_ALDER_WAVELENGTH = 55;
export const LOOK_ALDER_LO = 0.3;
export const LOOK_ALDER_HI = 0.55;
export const LOOK_PASTURE = 0.03;
export const LOOK_BRUSH = 0.22;
/** The ground cover of the open floor (pasture and brush) is `LOOK_COVER_OPEN` of the wood's, and the wood's own on the wood's floor, by the tree share the floor keeps: the open ground bears the grass a forest floor does (1.5 against 0.94 of its field, a share of 0.625) and no more, where it was a forest. */
export const LOOK_COVER_OPEN = 0.625;
export const LOOK_PATCH_WAVELENGTH = 380;
export const LOOK_PATCH_OPEN = 0.5;
export const LOOK_PATCH_BRUSH = 0.28;
export const LOOK_EDGE_WAVELENGTH = 85;
export const LOOK_EDGE_LO = 0.7;
export const LOOK_EDGE_HI = 0.95;
export const LOOK_EDGE_SHIFT = 0.22;
export const LOOK_GRAVEL_FADE = 0.12;
export const LOOK_CORE = 1.6;
/**
 * What grows along the river's banks (`lookMaskInto`): under the level and over its wet band (`LOOK_WET_TOP` m over the water) nothing grows, and the cover comes in over the next `LOOK_OPEN` m; on a cut bank's soil and a
 * bar's gravel it is thinned (to `LOOK_SOIL_KEEP` of itself below `LOOK_SOIL_TOP` m over the water, coming back over `LOOK_SOIL_FADE` m, and by the bar's side's share to `LOOK_BAR_KEEP`). Within `LOOK_BANK_GRASS` m of the bank's top
 * (fading over `LOOK_BANK_GRASS_FADE`, and `LOOK_BANK_IN` m down inside the cut) the ground cover is `LOOK_BANK_BOOST` times the floor's, so that the grass stands in full-size tussocks and the ferns come in under the
 * alders, except where a noise of `LOOK_BANK_GAP_WAVELENGTH` m is under `LOOK_BANK_GAP_LO` to `LOOK_BANK_GAP_HI` (the pasture comes down to the water there). The alder strip begins `LOOK_ALDER_LIP` m inside the bank's top and is whole `LOOK_ALDER_NEAR` m further in.
 */
export const LOOK_WET_TOP = 0.45;
export const LOOK_OPEN = 1;
export const LOOK_SOIL_TOP = 1;
export const LOOK_SOIL_FADE = 0.8;
export const LOOK_SOIL_KEEP = 0.3;
export const LOOK_BAR_KEEP = 0.15;
export const LOOK_BANK_GRASS = 6;
export const LOOK_BANK_GRASS_FADE = 3;
export const LOOK_BANK_IN = 2.5;
export const LOOK_BANK_BOOST = 1.5;
export const LOOK_BANK_GAP_WAVELENGTH = 17;
export const LOOK_BANK_GAP_LO = 0.3;
export const LOOK_BANK_GAP_HI = 0.5;
export const LOOK_ALDER_LIP = 2;
export const LOOK_ALDER_NEAR = 3;
/**
 * Drift wood and boulders on a river's bars: where the bar's side is dry (over `LOOK_BAR_DRY` m over the level, whole `LOOK_BAR_DRY_FADE` m higher) the floor of the driftwood's and the logs' gate is `LOOK_BAR_DRIFT` and the boulders'
 * is `LOOK_BAR_BOULDER`, each where a noise (of `LOOK_BAR_DRIFT_WAVELENGTH` and `LOOK_BAR_BOULDER_WAVELENGTH` m) is over its threshold: wood jams in places and a boulder stands here and there.
 */
export const LOOK_BAR_DRY = 0.5;
export const LOOK_BAR_DRY_FADE = 0.6;
export const LOOK_BAR_DRIFT = 0.55;
export const LOOK_BAR_DRIFT_WAVELENGTH = 38;
export const LOOK_BAR_DRIFT_LO = 0.6;
export const LOOK_BAR_DRIFT_HI = 0.74;
export const LOOK_BAR_BOULDER = 0.9;
export const LOOK_BAR_BOULDER_WAVELENGTH = 52;
export const LOOK_BAR_BOULDER_LO = 0.68;
export const LOOK_BAR_BOULDER_HI = 0.8;
/** How far up its bank's run (its coordinate `tau`) the water stands at the bed's usual stage: the far paint's strip is this wide. */
export const RIVER_WATER_TAU = 0.45;
export const SALT_LOOK = 0x7a1b;

/**
 * The road inland (step 2 of the valleys' plan): one road a valley, on the bank `Valley.side`, its centre at `ROAD_OFF_K` of the floor's half-width (that bank's own, with its wander) plus `ROAD_OFF_C` m from the
 * axis, its grade the floor's height plus `ROAD_BENCH` m; it leaves the coast highway at the end of the bridge's span on its bank (the offset and the grade eased over `ROAD_JOIN` m from the highway's own there) and its
 * earthworks come in over `ROAD_START_FADE` m. The river is held off its side of the valley (`valleyInto`'s hold): the cut's top stays `ROAD_RIVER_CLEAR` m (softly, over `ROAD_HOLD_SOFT`) from the corridor's edge.
 */
export const ROAD_OFF_K = 0.7;
export const ROAD_OFF_C = 18;
export const ROAD_BENCH = 2.5;
export const ROAD_JOIN = 220;
export const ROAD_START_FADE = 30;
export const ROAD_RIVER_CLEAR = 12;
export const ROAD_HOLD_SOFT = 10;
/**
 * The pad where the road inland leaves the highway (`padInto`): the ground between the two roads is cut to a cone at the roads' grade, rising `PAD_SLOPE` m across for each metre up from the
 * distance `PAD_FLAT` m from the farther road, so no hill is left standing in the bend. It reads the highway's frame within `PAD_REACH` m, and the road inland's from `PAD_BACK` m before its start.
 * `PAD_SOFT` softens the farther-road distance, `PAD_SOFT_Q` its start, `PAD_SOFT_H` the cut's edge.
 */
export const PAD_REACH = 240;
export const PAD_BACK = 300;
/** Seaward of the highway the pad has no say: it is nothing beyond this far west of the highway's centre, and rises to whole 24 m inside it. */
export const PAD_WEST = 34;
/** The pad acts in full to this far from the farther road and not at all from `PAD_FADE_HI`: a hill is cut, a valley's wall is not. */
export const PAD_FADE_LO = 150;
export const PAD_FADE_HI = 230;
export const PAD_FLAT = 58;
export const PAD_SLOPE = 3;
export const PAD_SOFT = 6;
export const PAD_SOFT_Q = 6;
export const PAD_SOFT_H = 3;
/** The pad never cuts deeper than `PAD_CUT_MAX` m (a soft minimum, softened over `PAD_CUT_SOFT` m): in a canyon the wall between the roads is left standing past it, not cut away to the cone. Over the 200 valleys the cone's deepest cut has p50 58 m, p90 124 m, max 254 m: at 90 m the limit acts on 50 of them (it acted on 157 at 35 m, and brought the bare mound back). */
export const PAD_CUT_MAX = 90;
export const PAD_CUT_SOFT = 5;
/** The road's table (`roadInto`): a knot every this many metres. */
export const ROAD_KNOT = 16;
/** How much farther than the wander's amplitude the held river may stand from the axis, toward the side away from the road (m): the search window's allowance. */
export const RIVER_HOLD_EXTRA = 40;

export const SALT_PLACE = 0x7a11;
export const SALT_VALLEY = 0x7a12;
export const SALT_AXIS = 0x7a13;
export const SALT_WF = 0x7a14;
export const SALT_PLATEAU = 0x7a15;
export const SALT_WANDER = 0x7a16;
export const SALT_RELIEF = 0x7a17;
export const SALT_BANK = 0x7a18;
export const SALT_BANK_FLOOR = 0x7a19;
export const SALT_BED = 0x7a1a;
export const SALT_RIFFLE = 0x7a1c;
/** Fixed first coordinate for the 1-D use of the noise: off-lattice on purpose, as the coast's and the road's. */
export const LINE_X = 0.318;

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
  /** Whether valley 0, where a game plans its port, has straight banks where its estuary is open, for a quay (default true). The others are natural whatever this is. */
  harbour?: boolean;
};

/** A place's valleys as the numbers they come to. */
export type ResolvedValleys = {
  spacing: number;
  jitter: number;
  wobble: number;
  flats: number;
  deck: number;
  harbour: boolean;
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
  if (deck < flats + DECK_CLEAR) throw new Error(`valleys: a deck of ${deck} m is under the flats (${flats} m) by less than ${DECK_CLEAR} m: there is no bridge to cross on`);
  const reach = wobble + WF_MAX + WS_MAX;
  if (2 * jitter + 2 * reach >= spacing) {
    throw new Error(`valleys: spacing ${spacing} is too tight for a jitter of ${jitter} and a reach of ${reach}: a point could lie in two valleys`);
  }
  return { spacing, jitter, wobble, flats, deck, harbour: options.harbour !== false, reach };
}

/** The constants of the valleys that are not options: in the level id with the options, so a retune moves it. */
const CONSTANTS: Readonly<Record<string, number>> = {
  VALLEYS_SPACING_DEFAULT: VALLEY_SPACING,
  VALLEYS_JITTER_DEFAULT: VALLEY_JITTER,
  VALLEYS_WF_MAX: WF_MAX,
  VALLEYS_WS_BASE: WS_BASE,
  VALLEYS_WS_PER_WF: WS_PER_WF,
  VALLEYS_DECK_CLEAR: DECK_CLEAR,
  VALLEYS_CHANNEL_SEA: CHANNEL_SEA,
  VALLEYS_CHANNEL_FULL: CHANNEL_FULL,
  VALLEYS_WOBBLE_WAVELENGTH: WOBBLE_WAVELENGTH,
  VALLEYS_WOBBLE_OCTAVES: WOBBLE_OCTAVES,
  VALLEYS_WOBBLE_CALM: WOBBLE_CALM,
  VALLEYS_WOBBLE_RISE: WOBBLE_RISE,
  VALLEYS_WF_N: WF_N,
  VALLEYS_NARROWS_HALF: NARROWS_HALF,
  VALLEYS_OPEN_LEN: OPEN_LEN,
  VALLEYS_LE_MIN: LE_MIN,
  VALLEYS_LE_MAX: LE_MAX,
  VALLEYS_WF_EST_MIN: WF_EST_MIN,
  VALLEYS_WF_EST_MAX: WF_EST_MAX,
  VALLEYS_WE_MIN: WE_MIN,
  VALLEYS_WE_MAX: WE_MAX,
  VALLEYS_WF_UP_MIN: WF_UP_MIN,
  VALLEYS_WF_UP_SPAN: WF_UP_SPAN,
  VALLEYS_WF_UP_WAVELENGTH: WF_UP_WAVELENGTH,
  VALLEYS_WF_UP_BLEND: WF_UP_BLEND,
  VALLEYS_SIDE_SEA: SIDE_SEA,
  VALLEYS_SIDE_RISE: SIDE_RISE,
  VALLEYS_FLOOR_GRADE: FLOOR_GRADE,
  VALLEYS_FLOOR_KNEE: FLOOR_KNEE,
  VALLEYS_PLATEAU_MID: PLATEAU_MID,
  VALLEYS_PLATEAU_AMP: PLATEAU_AMP,
  VALLEYS_PLATEAU_WAVELENGTH: PLATEAU_WAVELENGTH,
  VALLEYS_PLATEAU_BLEND: PLATEAU_BLEND,
  VALLEYS_BODY_FROM: BODY_FROM,
  VALLEYS_BODY_TO: BODY_TO,
  VALLEYS_BODY_D_LO: BODY_D_LO,
  VALLEYS_BODY_D_HI: BODY_D_HI,
  VALLEYS_HEAD_HALF: HEAD_HALF,
  VALLEYS_CHANNEL_DEPTH: CHANNEL_DEPTH,
  VALLEYS_CHANNEL_FLAT: CHANNEL_FLAT,
  VALLEYS_CHANNEL_REACH: CHANNEL_REACH,
  VALLEYS_BASIN_DEPTH: BASIN_DEPTH,
  VALLEYS_BASIN_RUN: BASIN_RUN,
  VALLEYS_RIVER_DEPTH: RIVER_DEPTH,
  VALLEYS_RIVER_WANDER: RIVER_WANDER,
  VALLEYS_RIVER_WAVELENGTH: RIVER_WAVELENGTH,
  VALLEYS_RIVER_BED_MID: RIVER_BED_MID,
  VALLEYS_RIVER_BED_VAR: RIVER_BED_VAR,
  VALLEYS_RIVER_BED_WAVELENGTH: RIVER_BED_WAVELENGTH,
  VALLEYS_RIVER_BANK_MID: RIVER_BANK_MID,
  VALLEYS_RIVER_BANK_VAR: RIVER_BANK_VAR,
  VALLEYS_RIVER_BANK_CUT: RIVER_BANK_CUT,
  VALLEYS_RIVER_BANK_BAR: RIVER_BANK_BAR,
  VALLEYS_RIVER_BEND: RIVER_BEND,
  VALLEYS_RIVER_BAR_HEIGHT: RIVER_BAR_HEIGHT,
  VALLEYS_RIVER_BAR_AT: RIVER_BAR_AT,
  VALLEYS_RIVER_BAR_HALF: RIVER_BAR_HALF,
  VALLEYS_RIVER_PEAK: RIVER_PEAK,
  VALLEYS_RIVER_BED_GAIN: RIVER_BED_GAIN,
  VALLEYS_RIVER_EDGE_AMP: RIVER_EDGE_AMP,
  VALLEYS_RIVER_EDGE_WAVELENGTH: RIVER_EDGE_WAVELENGTH,
  VALLEYS_BANK_CHANNEL_WAVELENGTH: BANK_CHANNEL_WAVELENGTH,
  VALLEYS_BANK_FLOOR_WAVELENGTH: BANK_FLOOR_WAVELENGTH,
  VALLEYS_BANK_OCTAVES: BANK_OCTAVES,
  VALLEYS_BANK_CHANNEL: BANK_CHANNEL,
  VALLEYS_BANK_BASIN: BANK_BASIN,
  VALLEYS_BANK_FLOOR: BANK_FLOOR,
  VALLEYS_BANK_GAIN: BANK_GAIN,
  VALLEYS_BANK_FLOOR_GAIN: BANK_FLOOR_GAIN,
  VALLEYS_HARBOUR_OPEN: HARBOUR_OPEN,
  VALLEYS_HARBOUR_BLEND: HARBOUR_BLEND,
  VALLEYS_HARBOUR_DEEP: HARBOUR_DEEP,
  VALLEYS_HARBOUR_TAPER: HARBOUR_TAPER,
  VALLEYS_HARBOUR_LEAN: HARBOUR_LEAN,
  VALLEYS_HARBOUR_TAPER_END: HARBOUR_TAPER_END,
  VALLEYS_HARBOUR_EXTRA: HARBOUR_EXTRA,
  VALLEYS_BAR_FROM: BAR_FROM,
  VALLEYS_BAR_LEN: BAR_LEN,
  VALLEYS_BAR_ACROSS: BAR_ACROSS,
  VALLEYS_BAR_ACROSS_HALF: BAR_ACROSS_HALF,
  VALLEYS_BAR_HEIGHT: BAR_HEIGHT,
  VALLEYS_SPIT_AT: SPIT_AT,
  VALLEYS_SPIT_HALF: SPIT_HALF,
  VALLEYS_SPIT_ACROSS: SPIT_ACROSS,
  VALLEYS_SPIT_ACROSS_HALF: SPIT_ACROSS_HALF,
  VALLEYS_SPIT_HEIGHT: SPIT_HEIGHT,
  VALLEYS_RELIEF_CAP: RELIEF_CAP,
  VALLEYS_RELIEF_SCALE: RELIEF_SCALE,
  VALLEYS_RELIEF_AMP: RELIEF_AMP,
  VALLEYS_RELIEF_WAVELENGTH: RELIEF_WAVELENGTH,
  VALLEYS_RELIEF_RETURN: RELIEF_RETURN,
  VALLEYS_RELIEF_FADE_FROM: RELIEF_FADE_FROM,
  VALLEYS_RELIEF_FADE_S1: RELIEF_FADE_S1,
  VALLEYS_CROSSFALL: CROSSFALL,
  VALLEYS_CROSSFALL_SOFT: CROSSFALL_SOFT,
  VALLEYS_CARVE_SOFT: CARVE_SOFT,
  VALLEYS_GRADE_BUMP_REACH: GRADE_BUMP_REACH,
  VALLEYS_SPAN_BELOW: SPAN_BELOW,
  VALLEYS_SPAN_SCAN: SPAN_SCAN,
  VALLEYS_SPAN_STEP: SPAN_STEP,
  VALLEYS_FILL_EDGE: FILL_EDGE,
  VALLEYS_SALT_PLACE: SALT_PLACE,
  VALLEYS_SALT_VALLEY: SALT_VALLEY,
  VALLEYS_SALT_AXIS: SALT_AXIS,
  VALLEYS_SALT_WF: SALT_WF,
  VALLEYS_SALT_PLATEAU: SALT_PLATEAU,
  VALLEYS_SALT_WANDER: SALT_WANDER,
  VALLEYS_SALT_RELIEF: SALT_RELIEF,
  VALLEYS_SALT_BANK: SALT_BANK,
  VALLEYS_SALT_BANK_FLOOR: SALT_BANK_FLOOR,
  VALLEYS_SALT_BED: SALT_BED,
  VALLEYS_SALT_RIFFLE: SALT_RIFFLE,
  VALLEYS_SALT_LOOK: SALT_LOOK,
  VALLEYS_ROAD_OFF_K: ROAD_OFF_K,
  VALLEYS_ROAD_OFF_C: ROAD_OFF_C,
  VALLEYS_ROAD_BENCH: ROAD_BENCH,
  VALLEYS_ROAD_JOIN: ROAD_JOIN,
  VALLEYS_ROAD_START_FADE: ROAD_START_FADE,
  VALLEYS_ROAD_RIVER_CLEAR: ROAD_RIVER_CLEAR,
  VALLEYS_ROAD_HOLD_SOFT: ROAD_HOLD_SOFT,
  VALLEYS_ROAD_KNOT: ROAD_KNOT,
  VALLEYS_PAD_REACH: PAD_REACH,
  VALLEYS_PAD_BACK: PAD_BACK,
  VALLEYS_PAD_WEST: PAD_WEST,
  VALLEYS_PAD_FADE_LO: PAD_FADE_LO,
  VALLEYS_PAD_FADE_HI: PAD_FADE_HI,
  VALLEYS_PAD_FLAT: PAD_FLAT,
  VALLEYS_PAD_SLOPE: PAD_SLOPE,
  VALLEYS_PAD_SOFT: PAD_SOFT,
  VALLEYS_PAD_SOFT_Q: PAD_SOFT_Q,
  VALLEYS_PAD_SOFT_H: PAD_SOFT_H,
  VALLEYS_PAD_CUT_MAX: PAD_CUT_MAX,
  VALLEYS_PAD_CUT_SOFT: PAD_CUT_SOFT,
  VALLEYS_RIVER_HOLD_EXTRA: RIVER_HOLD_EXTRA,
  VALLEYS_LOOK_LIFT: LOOK_LIFT,
  VALLEYS_LOOK_MUD: LOOK_MUD,
  VALLEYS_LOOK_MUD_NOISE: LOOK_MUD_NOISE,
  VALLEYS_LOOK_MUD_FADE: LOOK_MUD_FADE,
  VALLEYS_LOOK_MUD_WAVELENGTH: LOOK_MUD_WAVELENGTH,
  VALLEYS_LOOK_ALDER: LOOK_ALDER,
  VALLEYS_LOOK_ALDER_FADE: LOOK_ALDER_FADE,
  VALLEYS_LOOK_ALDER_WAVELENGTH: LOOK_ALDER_WAVELENGTH,
  VALLEYS_LOOK_ALDER_LO: LOOK_ALDER_LO,
  VALLEYS_LOOK_ALDER_HI: LOOK_ALDER_HI,
  VALLEYS_LOOK_PASTURE: LOOK_PASTURE,
  VALLEYS_LOOK_BRUSH: LOOK_BRUSH,
  VALLEYS_LOOK_COVER_OPEN: LOOK_COVER_OPEN,
  VALLEYS_LOOK_PATCH_WAVELENGTH: LOOK_PATCH_WAVELENGTH,
  VALLEYS_LOOK_PATCH_OPEN: LOOK_PATCH_OPEN,
  VALLEYS_LOOK_PATCH_BRUSH: LOOK_PATCH_BRUSH,
  VALLEYS_LOOK_EDGE_WAVELENGTH: LOOK_EDGE_WAVELENGTH,
  VALLEYS_LOOK_EDGE_LO: LOOK_EDGE_LO,
  VALLEYS_LOOK_EDGE_HI: LOOK_EDGE_HI,
  VALLEYS_LOOK_EDGE_SHIFT: LOOK_EDGE_SHIFT,
  VALLEYS_LOOK_GRAVEL_FADE: LOOK_GRAVEL_FADE,
  VALLEYS_LOOK_CORE: LOOK_CORE,
  VALLEYS_LOOK_WET_TOP: LOOK_WET_TOP,
  VALLEYS_LOOK_OPEN: LOOK_OPEN,
  VALLEYS_LOOK_SOIL_TOP: LOOK_SOIL_TOP,
  VALLEYS_LOOK_SOIL_FADE: LOOK_SOIL_FADE,
  VALLEYS_LOOK_SOIL_KEEP: LOOK_SOIL_KEEP,
  VALLEYS_LOOK_BAR_KEEP: LOOK_BAR_KEEP,
  VALLEYS_LOOK_BANK_GRASS: LOOK_BANK_GRASS,
  VALLEYS_LOOK_BANK_GRASS_FADE: LOOK_BANK_GRASS_FADE,
  VALLEYS_LOOK_BANK_IN: LOOK_BANK_IN,
  VALLEYS_LOOK_BANK_BOOST: LOOK_BANK_BOOST,
  VALLEYS_LOOK_BANK_GAP_WAVELENGTH: LOOK_BANK_GAP_WAVELENGTH,
  VALLEYS_LOOK_BANK_GAP_LO: LOOK_BANK_GAP_LO,
  VALLEYS_LOOK_BANK_GAP_HI: LOOK_BANK_GAP_HI,
  VALLEYS_LOOK_ALDER_LIP: LOOK_ALDER_LIP,
  VALLEYS_LOOK_ALDER_NEAR: LOOK_ALDER_NEAR,
  VALLEYS_LOOK_BAR_DRY: LOOK_BAR_DRY,
  VALLEYS_LOOK_BAR_DRY_FADE: LOOK_BAR_DRY_FADE,
  VALLEYS_LOOK_BAR_DRIFT: LOOK_BAR_DRIFT,
  VALLEYS_LOOK_BAR_DRIFT_WAVELENGTH: LOOK_BAR_DRIFT_WAVELENGTH,
  VALLEYS_LOOK_BAR_DRIFT_LO: LOOK_BAR_DRIFT_LO,
  VALLEYS_LOOK_BAR_DRIFT_HI: LOOK_BAR_DRIFT_HI,
  VALLEYS_LOOK_BAR_BOULDER: LOOK_BAR_BOULDER,
  VALLEYS_LOOK_BAR_BOULDER_WAVELENGTH: LOOK_BAR_BOULDER_WAVELENGTH,
  VALLEYS_LOOK_BAR_BOULDER_LO: LOOK_BAR_BOULDER_LO,
  VALLEYS_LOOK_BAR_BOULDER_HI: LOOK_BAR_BOULDER_HI,
  VALLEYS_RIVER_WATER_TAU: RIVER_WATER_TAU,
  VALLEYS_LINE_X: LINE_X,
  VALLEYS_WF_UP_OCTAVES: WF_UP_OCTAVES,
  VALLEYS_PLATEAU_OCTAVES: PLATEAU_OCTAVES,
  VALLEYS_RIVER_OCTAVES: RIVER_OCTAVES,
  VALLEYS_RELIEF_OCTAVES: RELIEF_OCTAVES,
  VALLEYS_SPAN_BISECT: SPAN_BISECT,
  VALLEYS_RIVER_WANDER_HEAD: RIVER_WANDER_HEAD,
  VALLEYS_RIVER_HOLD: RIVER_HOLD,
  VALLEYS_RIVER_RUN_DEPTH_MIN: RIVER_RUN_DEPTH_MIN,
  VALLEYS_RIVER_RUN_MAX: RIVER_RUN_MAX,
  VALLEYS_RIVER_RUN_LEN_SOFT: RIVER_RUN_LEN_SOFT,
  VALLEYS_RIVER_RUN_SOFT: RIVER_RUN_SOFT,
  VALLEYS_RIVER_RELIEF_RETURN: RIVER_RELIEF_RETURN,
  VALLEYS_RIVER_SCAN: RIVER_SCAN,
  VALLEYS_RIVER_SCAN_FROM: RIVER_SCAN_FROM,
  VALLEYS_RIVER_BISECT: RIVER_BISECT,
  VALLEYS_RIVER_DIVIDE_MIN: RIVER_DIVIDE_MIN,
  VALLEYS_RIVER_PERSIST_CELLS: RIVER_PERSIST_CELLS,
  VALLEYS_RIVER_CELLS_MAX: RIVER_CELLS_MAX,
  VALLEYS_RIVER_LATTICE: RIVER_LATTICE,
  VALLEYS_RIVER_LATTICE_BACK: RIVER_LATTICE_BACK,
  VALLEYS_RIVER_BLOCK: RIVER_BLOCK,
  VALLEYS_RIVER_SWALE: RIVER_SWALE,
  VALLEYS_RIVER_CHANNEL_HEAD: RIVER_CHANNEL_HEAD,
  VALLEYS_RIVER_JOIN_BED: RIVER_JOIN_BED,
  VALLEYS_RIVER_JOIN_GRADE: RIVER_JOIN_GRADE,
  VALLEYS_RIVER_JOIN_LEN: RIVER_JOIN_LEN,
  VALLEYS_RIVER_CUT_FROM: RIVER_CUT_FROM,
  VALLEYS_RIVER_CUT_WHOLE: RIVER_CUT_WHOLE,
  VALLEYS_RIVER_RIFFLE_RISE: RIVER_RIFFLE_RISE,
  VALLEYS_RIVER_POOL_SCOUR: RIVER_POOL_SCOUR,
  VALLEYS_RIVER_RIFFLE_BEND: RIVER_RIFFLE_BEND,
  VALLEYS_RIVER_POOL_BEND: RIVER_POOL_BEND,
  VALLEYS_RIVER_RIFFLE_WAVELENGTH: RIVER_RIFFLE_WAVELENGTH,
  VALLEYS_RIVER_RIFFLE_LO: RIVER_RIFFLE_LO,
  VALLEYS_RIVER_RIFFLE_HI: RIVER_RIFFLE_HI,
  VALLEYS_RIVER_HEAD_DROP: RIVER_HEAD_DROP,
  VALLEYS_RIVER_STAGE: RIVER_STAGE,
  VALLEYS_RIVER_POOL_STAGE: RIVER_POOL_STAGE,
  VALLEYS_RIVER_LEVEL_SOFT: RIVER_LEVEL_SOFT,
  VALLEYS_RIVER_CORRIDOR_MARGIN: RIVER_CORRIDOR_MARGIN,
  VALLEYS_RIVER_FOAM_SCAN: RIVER_FOAM_SCAN,
  VALLEYS_RIVER_FOAM_STEP: RIVER_FOAM_STEP,
  VALLEYS_RIVER_FOAM_CREST: RIVER_FOAM_CREST,
  VALLEYS_RIVER_CREEK_HALF: RIVER_CREEK_HALF,
  VALLEYS_RIVER_CREEK_W0: RIVER_CREEK_W0,
  VALLEYS_RIVER_CREEK_W1: RIVER_CREEK_W1,
  VALLEYS_RIVER_CREEK_BANK: RIVER_CREEK_BANK,
  VALLEYS_RIVER_CREEK_PRESENT: RIVER_CREEK_PRESENT,
  VALLEYS_RIVER_CREEK_DEPTH: RIVER_CREEK_DEPTH,
  VALLEYS_RIVER_CREEK_SOFT: RIVER_CREEK_SOFT,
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
    VALLEYS_HARBOUR: r.harbour ? 1 : 0,
  };
}

/** The index of the valley nearest `z`: the only one whose reach can hold it. Never -0 (`Math.round` of -0.3 is), so that `BridgeSpan.k` is the same whatever was asked first. */
export function valleyIndexOf(z: number, spacing: number): number {
  return Math.round(z / spacing) + 0;
}

/**
 * Where valley `k` meets the coast along z: `k * spacing` and a jitter drawn from the seed; valley 0 stands at `coveZ`, the
 * cove's z, which a game plans its harbour on.
 */
export function valleyZOf(seed: number, k: number, coveZ: number, r: ResolvedValleys): number {
  if (k === 0) return coveZ;
  return k * r.spacing + (2 * hash3(0, k, 0, seed ^ SALT_PLACE) - 1) * r.jitter;
}


// ---- One valley --------------------------------------------------------------
/**
 * A valley, as a seed makes it: where its mouth is and the draws that give it its length and its widths. Built once per
 * (seed, k) by `olympic.ts`, which hands it the coast's numbers at the mouth.
 */
export type Valley = {
  readonly k: number;
  /** Where the mouth meets the coast along z. */
  readonly Z: number;
  /** The coast line's x at `Z`: `s` is `x - cx`. */
  readonly cx: number;
  /** The coast highway's offset from the coast line at `Z` (m): where the narrows are. */
  readonly sb: number;
  /** The head of tide's distance inland of the highway (m): the estuary's length. */
  readonly le: number;
  /** The estuary floor's half-width and its water's (m). */
  readonly wfe: number;
  readonly web: number;
  /** Which bank the road inland keeps to (+1 or -1). */
  readonly side: number;
  /** Which bank the mouth's bar lies off (+1 or -1): the spit is on the other. */
  readonly bar: number;
  /** Whether this is a harbour: valley 0 of a place that did not turn `harbour` off. */
  readonly harbour: boolean;
  /** Which side of the axis the river enters the estuary's head by (+1 or -1): the side of the river's wander there. A harbour's head leans toward it. */
  readonly entry: number;
  /** How far inland of the coast line the axis is held straight (m): `WOBBLE_CALM`, or for a harbour to the head of tide, so that its estuary runs straight. */
  readonly calm: number;
  /** The salt of this valley's noises. */
  readonly salt: number;
  /** The place's options this valley was made with. */
  readonly wobble: number;
  readonly flats: number;
  readonly deck: number;
  /** The road inland's table of knots (`roadInto`): chunks made when first asked. */
  readonly roadTable: (Float64Array | undefined)[];
  /** The river's bed above the head of tide (`riverReady`, `riverBedInto`): the floor's extrema and the lattice's points, made when first asked. */
  readonly river: RiverBook;
  /** Where the coast highway's bridge begins and ends: set once, when the valley is made, by the coast that knows the ground along the highway. */
  span: Span | null;
  /** The band of z outside which neither the pad nor the road inland's corridor can reach, for `s` up to `PAD_WINDOW_S` m past the road's start (`padWindowOf`); NaN until first asked. */
  padZ0: number;
  padZ1: number;
  /** The same band for each `PAD_BUCKET` m of `s` from `PAD_BACK` m before the road's start to `PAD_WINDOW_S` m past it (`padWindowOf`): much narrower than the whole of it. Null until first asked. */
  padBandLo: Float64Array | null;
  padBandHi: Float64Array | null;
  /**
   * Where the coast highway's ground is the coast's own, whole: for `s` under `quietS` and `z` outside `[quietZ0, quietZ1]` the valley's stage, the pad, the grade's raise, the bridge's fill and the road inland all answer false (`valleyQuiet`).
   * NaN until first asked (`quietBoundsOf`); `quietS` is -Infinity where there is no such place.
   */
  quietS: number;
  quietZ0: number;
  quietZ1: number;
};

/**
 * The span of the coast highway's bridge over a valley's mouth, along z: `zA` below the axis and `zB` above it, where the ground along the
 * highway crosses the deck's height less half a metre, and the extent of the water under it (`wetA`, `wetB`, where the ground along the highway rises over the sea), and, set by the coast once the valley is made, the highway's x and grade at each end (`xA`, `xB`, `gradeA`, `gradeB`: where the road inland leaves it).
 */
export type Span = { zA: number; zB: number; wetA: number; wetB: number; xA: number; xB: number; gradeA: number; gradeB: number };

/** Which side of the axis the river's wander puts it on at `s` (+1 or -1), by the river's own noise. */
function entrySide(salt: number, s: number): number {
  lineFbmInto(s / RIVER_WAVELENGTH, salt ^ SALT_WANDER, RIVER_OCTAVES);
  return LINE.v < 0 ? -1 : 1;
}

/** A valley of `seed`: its index, where its mouth stands along z and the coast's line and the highway's offset there. */
export function makeValley(seed: number, k: number, z: number, cx: number, sb: number, r: ResolvedValleys): Valley {
  // The index is the hash's second coordinate: in the first, (seed 1, valley 7) and (seed 7, valley 1) would be the same draw.
  const salted = seed ^ SALT_VALLEY;
  const harbour = k === 0 && r.harbour;
  const le = LE_MIN + (LE_MAX - LE_MIN) * hash3(1, k, 0, salted) + (harbour ? HARBOUR_EXTRA : 0);
  const salt = (seed ^ SALT_AXIS ^ Math.imul(k, 0x9e3779b1)) | 0;
  return {
    k, Z: z, cx, sb, le,
    wfe: WF_EST_MIN + (WF_EST_MAX - WF_EST_MIN) * hash3(2, k, 0, salted),
    web: WE_MIN + (WE_MAX - WE_MIN) * hash3(3, k, 0, salted),
    side: hash3(4, k, 0, salted) < 0.5 ? 1 : -1,
    bar: hash3(5, k, 0, salted) < 0.5 ? 1 : -1,
    harbour,
    entry: entrySide(salt, sb + le),
    calm: harbour ? sb + le + HEAD_HALF : WOBBLE_CALM,
    salt,
    wobble: r.wobble,
    flats: r.flats,
    deck: r.deck,
    roadTable: [],
    river: newRiverBook(),
    span: null,
    padZ0: NaN,
    padBandLo: null,
    padBandHi: null,
    quietS: NaN,
    quietZ0: NaN,
    quietZ1: NaN,
    padZ1: NaN,
  };
}

/** Where `smootherstepInto` leaves its answer; read it by number, at once. */
const STEP = { v: 0, d: 0 };

/** Quintic smootherstep with derivative, C² at both edges. Left in `STEP`. */
export function smootherstepInto(edge0: number, edge1: number, x: number): void {
  if (x <= edge0) { STEP.v = 0; STEP.d = 0; return; }
  if (x >= edge1) { STEP.v = 1; STEP.d = 0; return; }
  const span = edge1 - edge0;
  const t = (x - edge0) / span;
  STEP.v = t * t * t * (t * (t * 6 - 15) + 10);
  STEP.d = (30 * t * t * (t - 1) * (t - 1)) / span;
}

/** Where `smoothPosInto` leaves its answer; read by number, at once. */
export const POS = { v: 0, d: 0 };

/** C² softened max(0, d): 0 below -m, exactly d above +m, the derivative a cubic smoothstep between. Left in `POS`. */
export function smoothPosInto(d: number, m: number): void {
  if (d <= -m) { POS.v = 0; POS.d = 0; return; }
  if (d >= m) { POS.v = d; POS.d = 1; return; }
  const t = (d + m) / (2 * m);
  POS.v = m * t * t * t * (2 - t);
  POS.d = t * t * (3 - 2 * t);
}

/** Where `axisInto` leaves its answer: the axis's z at x and its slope `da/dx`. */
export const AXIS = { a: 0, aD: 0 };

/**
 * The valley's axis at `s` metres inland of the coast line: `z = Z + wobble * window(s) * noise(s)`, the window 0 for the first
 * `WOBBLE_CALM` metres (the mouth and the estuary run square to the coast and straight) and 1 from `WOBBLE_CALM + WOBBLE_RISE`. Left in
 * `AXIS`, with its exact slope. A function of x alone, so `v = z - a` has `dv/dx = -aD`, `dv/dz = 1`.
 */
export function axisInto(v: Valley, s: number): void {
  if (s <= v.calm || v.wobble === 0) {
    AXIS.a = v.Z;
    AXIS.aD = 0;
    return;
  }
  smootherstepInto(v.calm, v.calm + WOBBLE_RISE, s);
  const win = STEP.v;
  const winD = STEP.d;
  fbm2dInto(LINE_X, s / WOBBLE_WAVELENGTH, v.salt, WOBBLE_OCTAVES);
  AXIS.a = v.Z + v.wobble * win * NOISE.v;
  AXIS.aD = v.wobble * (winD * NOISE.v + (win * NOISE.dz) / WOBBLE_WAVELENGTH);
}

/** Where `lineNoiseInto` and `lineFbmInto` leave their answer: the noise and its first three derivatives in its argument. */
export const LINE = { v: 0, d: 0, dd: 0, ddd: 0 };

/**
 * One-dimensional value noise, a smooth random function of `t` with its first three derivatives, exact: a hashed value at each whole number, between them the septic
 * smootherstep (`35t^4 - 84t^5 + 70t^6 - 20t^7`, C3: its slope, curvature and the curvature's slope are all 0 at both ends). In [-1, 1]. Two hashes and a polynomial: the
 * valley's banks and the river's bends are drawn from it, and nothing of the valley that is 1-D along its axis needs a gradient noise's four corners. Left in `LINE`.
 */
export function lineNoiseInto(t: number, salt: number): void {
  const i = Math.floor(t);
  const u = t - i;
  const w = 1 - u;
  const a = 2 * hash3(i, 0, 0, salt) - 1;
  const b = 2 * hash3(i + 1, 0, 0, salt) - 1;
  const k = b - a;
  const u2 = u * u;
  LINE.v = a + k * (u2 * u2 * (35 + u * (-84 + u * (70 - 20 * u))));
  LINE.d = k * 140 * u2 * u * w * w * w;
  LINE.dd = k * 420 * u2 * w * w * (1 - 2 * u);
  LINE.ddd = k * 840 * u * w * (1 + u * (-5 + 5 * u));
}

/** `octaves` of `lineNoiseInto`, each at twice the frequency and half the weight of the last, normalised to [-1, 1]; derivatives in `t`. Left in `LINE`. */
export function lineFbmInto(t: number, salt: number, octaves: number): void {
  let v = 0;
  let d = 0;
  let dd = 0;
  let ddd = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    lineNoiseInto(t * freq, salt + i * 0x9e37);
    v += amp * LINE.v;
    d += amp * freq * LINE.d;
    dd += amp * freq * freq * LINE.dd;
    ddd += amp * freq * freq * freq * LINE.ddd;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  LINE.v = v / norm;
  LINE.d = d / norm;
  LINE.dd = dd / norm;
  LINE.ddd = ddd / norm;
}

/**
 * Where `channelBankInto` and `floorBankInto` leave a bank's wander, with its slope along the valley: `kc` the dredged channel's reach and flat are scaled by, `kb` the
 * basin's half-width (shut where a harbour holds its banks straight), `kf` the floor's half-width (1 less up to `BANK_FLOOR` of it).
 */
export const BANK = { kc: 1, kcD: 0, kb: 1, kbD: 0, kf: 1, kfD: 0 };

/**
 * A bank's wander as a share in [-1, 1] and its slope in `s`: the 1-D noise (which seldom leaves a third of its range) pushed through a quintic that is C2, flat at both ends,
 * so that a bank is often at a quarter's more or less of its width and never beyond it. `n` and `nD` are the noise and its slope; left in `SHARE`.
 */
const SHARE = { v: 0, d: 0 };
function bankShareInto(n: number, nD: number, gain: number): void {
  const u = gain * n;
  if (u >= 1 || u <= -1) {
    SHARE.v = u < 0 ? -1 : 1;
    SHARE.d = 0;
    return;
  }
  const u2 = u * u;
  SHARE.v = (u * (15 + u2 * (-10 + 3 * u2))) / 8;
  SHARE.d = ((15 * (1 - u2) * (1 - u2)) / 8) * gain * nD;
}

/** The wander of the dredged channel's and the basin's bank on side `sg` of valley `v`, `s` metres inland, with `hw` and `hwD` the harbour's hold (`PRO.hw`). Left in `BANK`. */
function channelBankInto(v: Valley, s: number, sg: number, hw: number, hwD: number): void {
  lineFbmInto(s / BANK_CHANNEL_WAVELENGTH, v.salt ^ SALT_BANK ^ (sg > 0 ? 0x5a5a : 0xa5a5), BANK_OCTAVES);
  bankShareInto(LINE.v, LINE.d / BANK_CHANNEL_WAVELENGTH, BANK_GAIN);
  const n = SHARE.v;
  const nD = SHARE.d;
  BANK.kc = 1 + BANK_CHANNEL * n;
  BANK.kcD = BANK_CHANNEL * nD;
  BANK.kb = 1 + BANK_BASIN * n * (1 - hw);
  BANK.kbD = BANK_BASIN * (nD * (1 - hw) - n * hwD);
  if (v.harbour) {
    // The harbour's head: this bank's basin tapers away, later on the bank the river enters by (the head leans toward the river), earlier on the other.
    const end = v.sb + v.le + sg * v.entry * HARBOUR_LEAN - HARBOUR_TAPER_END;
    smootherstepInto(end - HARBOUR_TAPER, end, s);
    const kt = 1 - STEP.v;
    BANK.kbD = BANK.kbD * kt - BANK.kb * STEP.d;
    BANK.kb = BANK.kb * kt;
  }
}

/** The wander of the floor's half-width on side `sg` of valley `v`, `s` metres inland: `kf` in [1 - BANK_FLOOR, 1]. Left in `BANK`. */
/** Which valley, at which `s`, on which side `floorBankInto` last made `BANK.kf` for: `holdInto` reuses it (the road's side is the point's own side half the time) rather than make the noise twice. */
const KEPT = { v: null as Valley | null, s: NaN, sg: 0 };

function floorBankInto(v: Valley, s: number, sg: number): void {
  KEPT.v = v;
  KEPT.s = s;
  KEPT.sg = sg;
  lineFbmInto(s / BANK_FLOOR_WAVELENGTH, v.salt ^ SALT_BANK_FLOOR ^ (sg > 0 ? 0x5a5a : 0xa5a5), BANK_OCTAVES);
  bankShareInto(LINE.v, LINE.d / BANK_FLOOR_WAVELENGTH, BANK_FLOOR_GAIN);
  BANK.kf = 1 - BANK_FLOOR * (0.5 + 0.5 * SHARE.v);
  BANK.kfD = -BANK_FLOOR * 0.5 * SHARE.d;
}

/** Where `bumpInto` leaves its answer. */
const BUMP = { v: 0, d: 0 };

/** A bump of half-width `half` about `c`: 1 at `c`, 0 from `half` either side, C2 (a smootherstep of the distance); its slope in `x`. Left in `BUMP`. */
function bumpInto(x: number, c: number, half: number): void {
  const off = x - c;
  const a = off < 0 ? -off : off;
  smootherstepInto(0, half, a);
  BUMP.v = 1 - STEP.v;
  BUMP.d = off < 0 ? STEP.d : -STEP.d;
}

/**
 * Where `profileInto` leaves its answer: the valley's cross-section and its windows at one `s`, each with its derivative along
 * the valley (`...D`, which is also its derivative in x: none depends on z).
 *
 * - `wf`: the floor's half-width (m): 60 at the narrows, opening to the estuary's, then a slow noise beyond the head of tide.
 * - `ws`: the sides' width beyond it (m).
 * - `fl`: the floor's height (m): the flats, then the climb, then the plateau.
 * - `wS`: the window of the valley's body along the axis: 0 seaward of the narrows, 1 from just before them.
 * - `wEst`: the opening of the estuary, 0 in the narrows and 1 from `NARROWS_HALF + OPEN_LEN` beyond the highway.
 * - `wRiver`: 0 below the head of tide and 1 above it, over `HEAD_HALF` either side.
 * - `wBasin`: the estuary's basin's depth, `wEst` until the head of tide (a harbour's deepens over `HARBOUR_DEEP` m). `wb`: the basin's half-width, which narrows to a point at the head of tide (a harbour's widens over `HARBOUR_OPEN` m, the others' over `OPEN_LEN`).
 * - `hw`: how far a harbour's basin banks are held straight, 0 where they are open to the wander and 1 from where its basin is open (always 0 for a valley that is no harbour).
 * - `wChan`: the dredged channel's window: 0 seaward of its fade, 1 from `CHANNEL_FULL` seaward of the coast line to the head of tide.
 */
export const PRO = {
  wf: 0, wfD: 0, ws: 0, wsD: 0, fl: 0, flD: 0,
  wS: 0, wSD: 0, wEst: 0, wEstD: 0, wRiver: 0, wRiverD: 0, wBasin: 0, wBasinD: 0, wb: 0, wbD: 0, wChan: 0, wChanD: 0, hw: 0, hwD: 0,
};

/** The valley's cross-section and windows at `s` metres inland of the coast line, left in `PRO`. */
export function profileInto(v: Valley, s: number): void {
  const sigma = s - v.sb;
  const head = v.le;
  // The estuary's opening, the head of tide, and the body's window.
  smootherstepInto(NARROWS_HALF, NARROWS_HALF + OPEN_LEN, sigma);
  const est = STEP.v;
  const estD = STEP.d;
  smootherstepInto(head - HEAD_HALF, head + HEAD_HALF, sigma);
  const river = STEP.v;
  const riverD = STEP.d;
  smootherstepInto(v.sb - BODY_FROM, v.sb - BODY_TO, s);
  PRO.wS = STEP.v;
  PRO.wSD = STEP.d;
  PRO.wEst = est;
  PRO.wEstD = estD;
  PRO.wRiver = river;
  PRO.wRiverD = riverD;
  // The basin's own opening: the floor's (`est`), or a harbour's shorter one. `estB` opens its half-width, `estW` its depth and the relief's closing (the same for a valley
  // that is no harbour, where the basin deepens as it widens; a harbour's deepens at once, so that its bank does not pop out where a part-deep basin first comes up to the sea's level).
  let estB = est;
  let estBD = estD;
  let estW = est;
  let estWD = estD;
  let hw = 0;
  let hwD = 0;
  if (v.harbour) {
    smootherstepInto(NARROWS_HALF, NARROWS_HALF + HARBOUR_OPEN, sigma);
    estB = STEP.v;
    estBD = STEP.d;
    smootherstepInto(NARROWS_HALF + HARBOUR_OPEN - HARBOUR_BLEND, NARROWS_HALF + HARBOUR_OPEN, sigma);
    hw = STEP.v;
    hwD = STEP.d;
    smootherstepInto(NARROWS_HALF, NARROWS_HALF + HARBOUR_DEEP, sigma);
    estW = STEP.v;
    estWD = STEP.d;
  }
  PRO.hw = hw;
  PRO.hwD = hwD;
  PRO.wBasin = estW * (1 - river);
  PRO.wBasinD = estWD * (1 - river) - estW * riverD;
  // The basin narrows to a point at the head of tide as it shoals: its half-width follows its own window.
  PRO.wb = v.web * (estB * (1 - river));
  PRO.wbD = v.web * (estBD * (1 - river) - estB * riverD);
  smootherstepInto(-CHANNEL_SEA, -CHANNEL_FULL, s);
  const seaV = STEP.v;
  const seaD = STEP.d;
  PRO.wChan = seaV * (1 - river);
  PRO.wChanD = seaD * (1 - river) - seaV * riverD;

  // The floor's half-width: the narrows' to the estuary's by the opening, then beyond the head of tide to a noise.
  const wfa = WF_N + (v.wfe - WF_N) * est;
  const wfaD = (v.wfe - WF_N) * estD;
  smootherstepInto(head, head + WF_UP_BLEND, sigma);
  const up = STEP.v;
  const upD = STEP.d;
  let wf = wfa;
  let wfD = wfaD;
  if (up > 0) {
    fbm2dInto(LINE_X, s / WF_UP_WAVELENGTH, v.salt ^ SALT_WF, WF_UP_OCTAVES);
    const wr = WF_UP_MIN + WF_UP_SPAN * (0.5 + 0.5 * NOISE.v);
    const wrD = (WF_UP_SPAN * 0.5 * NOISE.dz) / WF_UP_WAVELENGTH;
    wf = wfa + up * (wr - wfa);
    wfD = wfaD * (1 - up) + upD * (wr - wfa) + up * wrD;
  }
  PRO.wf = wf;
  PRO.wfD = wfD;

  // The sides: a tenth of their width at the coast line, the whole from SIDE_RISE inland.
  smootherstepInto(0, SIDE_RISE, s);
  const sideK = SIDE_SEA + (1 - SIDE_SEA) * STEP.v;
  const sideKD = (1 - SIDE_SEA) * STEP.d;
  const sideBase = WS_BASE + WS_PER_WF * wf;
  PRO.ws = sideBase * sideK;
  PRO.wsD = WS_PER_WF * wfD * sideK + sideBase * sideKD;

  floorHeightInto(v, s);
  PRO.fl = FLOOR.h;
  PRO.flD = FLOOR.d;
}

/** Where `floorHeightInto` leaves the floor's height and its slope along the valley. Read at once. */
const FLOOR = { h: 0, d: 0 };

/**
 * The floor's height at `s` metres inland of the coast line, left in `FLOOR` with its slope: the flats to the head of tide, the climb from it (its corner rounded), the plateau over it.
 * `profileInto`'s `fl` and `flD`, and the river's bed is made of it (it writes `STEP`, `POS` and `NOISE`, and no other register).
 */
function floorHeightInto(v: Valley, s: number): void {
  const sigma = s - v.sb;
  const head = v.le;
  smoothPosInto(sigma - head, FLOOR_KNEE);
  const clim = v.flats + FLOOR_GRADE * POS.v;
  const climD = FLOOR_GRADE * POS.d;
  smootherstepInto(head, head + PLATEAU_BLEND, sigma);
  const toPlateau = STEP.v;
  const toPlateauD = STEP.d;
  let fl = clim;
  let flD = climD;
  if (toPlateau > 0) {
    fbm2dInto(LINE_X, s / PLATEAU_WAVELENGTH, v.salt ^ SALT_PLATEAU, PLATEAU_OCTAVES);
    const plateau = PLATEAU_MID + PLATEAU_AMP * NOISE.v;
    const plateauD = (PLATEAU_AMP * NOISE.dz) / PLATEAU_WAVELENGTH;
    fl = clim + toPlateau * (plateau - clim);
    flD = climD * (1 - toPlateau) + toPlateauD * (plateau - clim) + toPlateau * plateauD;
  }
  FLOOR.h = fl;
  FLOOR.d = flD;
}


// ---- The valley's frame, by distance along it ----------------------------------------------------------
/**
 * What a point of the valley needs that depends on its `s` (its x) alone: the axis, the profile (`PRO`), the floor's bank noises on each side and the channel's and basin's. Terrain is sampled in rows of a
 * grid at one z, row after row over the same x, so the neighbours of a point share them; each is made once and kept in a table of `FRAME_SLOTS` entries, found by the valley and the exact `s` (a module's own top-level
 * table, looked up by key and never walked; an entry the key does not match is overwritten). Every value kept is the one the function itself left, so a point has the same bits with the table, without it, and in any order
 * of asking (`valleyFrameCache(false)` turns it off, for the tests that hold that).
 */
const FRAME_SLOTS = 2048;
const FRAME_STRIDE = 34;
/** The offsets in an entry: the axis (2), the profile (20), the floor's bank on the + and - sides (2 each) and the channel's on each (4 each). */
const F_AXIS = 0;
const F_PRO = 2;
const F_KF = 22;
const F_CH = 26;
const HAS_PRO = 1;
const HAS_KF_P = 2;
const HAS_KF_M = 4;
const HAS_CH_P = 8;
const HAS_CH_M = 16;
let frameOn = true;
let frameVal: (Valley | null)[] | null = null;
let frameKey: Float64Array;
let frameHas: Uint8Array;
let frameData: Float64Array;
/** The entry found for the last `(v, s)` asked, so that the profile, the banks and the axis of one point find it once. */
const FRAME_AT = { v: null as Valley | null, s: NaN, slot: -1 };

/** Turns the table of frames on or off (on by default) and answers whether it is on now. Off, every value is made where it is read. For the tests. */
export function valleyFrameCache(on: boolean): boolean {
  frameOn = on;
  FRAME_AT.v = null;
  if (frameVal !== null) {
    frameVal.fill(null);
  }
  return frameOn;
}

/** The entry of `(v, s)` (made, with its axis, where it was not there), or -1 where the table is off. The axis is left in `AXIS`. */
function frameSlot(v: Valley, s: number): number {
  if (!frameOn) return -1;
  if (FRAME_AT.v === v && (FRAME_AT.s === s && (s !== 0 || 1 / s === 1 / FRAME_AT.s)) && frameVal !== null && frameVal[FRAME_AT.slot] === v) return FRAME_AT.slot;
  if (frameVal === null) {
    frameVal = new Array<Valley | null>(FRAME_SLOTS).fill(null);
    frameKey = new Float64Array(FRAME_SLOTS);
    frameHas = new Uint8Array(FRAME_SLOTS);
    frameData = new Float64Array(FRAME_SLOTS * FRAME_STRIDE);
  }
  const slot = (Math.imul(Math.floor(s * 4) | 0, 0x9e3779b1) >>> 21) & (FRAME_SLOTS - 1);
  const key = frameKey[slot] as number;
  if (frameVal[slot] === v && key === s && (s !== 0 || 1 / s === 1 / key)) {
    FRAME_AT.v = v;
    FRAME_AT.s = s;
    FRAME_AT.slot = slot;
    return slot;
  }
  frameVal[slot] = null;
  FRAME_AT.v = null;
  return -(slot + 2);
}

/** `axisInto`, from the table when `s` was asked before. */
function axisAt(v: Valley, s: number): void {
  let slot = frameSlot(v, s);
  if (slot >= 0) {
    AXIS.a = frameData[slot * FRAME_STRIDE + F_AXIS] as number;
    AXIS.aD = frameData[slot * FRAME_STRIDE + F_AXIS + 1] as number;
    return;
  }
  axisInto(v, s);
  if (!frameOn) return;
  slot = -slot - 2;
  frameVal![slot] = v;
  frameKey[slot] = s;
  frameHas[slot] = 0;
  frameData[slot * FRAME_STRIDE + F_AXIS] = AXIS.a;
  frameData[slot * FRAME_STRIDE + F_AXIS + 1] = AXIS.aD;
  FRAME_AT.v = v;
  FRAME_AT.s = s;
  FRAME_AT.slot = slot;
}

/** `profileInto`, from the table when `s` was asked before. Asks `axisAt` first if the entry is not there. */
function profileAt(v: Valley, s: number): void {
  if (!frameOn) {
    profileInto(v, s);
    return;
  }
  let slot = frameSlot(v, s);
  if (slot < 0) {
    axisAt(v, s);
    slot = FRAME_AT.slot;
  }
  const at = slot * FRAME_STRIDE + F_PRO;
  const d = frameData;
  if (((frameHas[slot] as number) & HAS_PRO) !== 0) {
    PRO.wf = d[at] as number; PRO.wfD = d[at + 1] as number; PRO.ws = d[at + 2] as number; PRO.wsD = d[at + 3] as number; PRO.fl = d[at + 4] as number; PRO.flD = d[at + 5] as number;
    PRO.wS = d[at + 6] as number; PRO.wSD = d[at + 7] as number; PRO.wEst = d[at + 8] as number; PRO.wEstD = d[at + 9] as number; PRO.wRiver = d[at + 10] as number; PRO.wRiverD = d[at + 11] as number;
    PRO.wBasin = d[at + 12] as number; PRO.wBasinD = d[at + 13] as number; PRO.wb = d[at + 14] as number; PRO.wbD = d[at + 15] as number; PRO.wChan = d[at + 16] as number; PRO.wChanD = d[at + 17] as number;
    PRO.hw = d[at + 18] as number; PRO.hwD = d[at + 19] as number;
    return;
  }
  profileInto(v, s);
  d[at] = PRO.wf; d[at + 1] = PRO.wfD; d[at + 2] = PRO.ws; d[at + 3] = PRO.wsD; d[at + 4] = PRO.fl; d[at + 5] = PRO.flD;
  d[at + 6] = PRO.wS; d[at + 7] = PRO.wSD; d[at + 8] = PRO.wEst; d[at + 9] = PRO.wEstD; d[at + 10] = PRO.wRiver; d[at + 11] = PRO.wRiverD;
  d[at + 12] = PRO.wBasin; d[at + 13] = PRO.wBasinD; d[at + 14] = PRO.wb; d[at + 15] = PRO.wbD; d[at + 16] = PRO.wChan; d[at + 17] = PRO.wChanD;
  d[at + 18] = PRO.hw; d[at + 19] = PRO.hwD;
  frameHas[slot] = (frameHas[slot] as number) | HAS_PRO;
}

/** `floorBankInto` on side `sg`, from the table. Leaves `BANK.kf` and `BANK.kfD` and `KEPT` as it does. */
function floorBankAt(v: Valley, s: number, sg: number): void {
  if (!frameOn) {
    floorBankInto(v, s, sg);
    return;
  }
  let slot = frameSlot(v, s);
  if (slot < 0) {
    axisAt(v, s);
    slot = FRAME_AT.slot;
  }
  const bit = sg > 0 ? HAS_KF_P : HAS_KF_M;
  const at = slot * FRAME_STRIDE + F_KF + (sg > 0 ? 0 : 2);
  if (((frameHas[slot] as number) & bit) !== 0) {
    KEPT.v = v;
    KEPT.s = s;
    KEPT.sg = sg;
    BANK.kf = frameData[at] as number;
    BANK.kfD = frameData[at + 1] as number;
    return;
  }
  floorBankInto(v, s, sg);
  frameData[at] = BANK.kf;
  frameData[at + 1] = BANK.kfD;
  frameHas[slot] = (frameHas[slot] as number) | bit;
}

/** `channelBankInto` on side `sg`, from the table (its harbour's hold `hw` and `hwD` are the profile's at `s`, so the same for the same `s`). Leaves `BANK.kc`, `kcD`, `kb` and `kbD`. */
function channelBankAt(v: Valley, s: number, sg: number, hw: number, hwD: number): void {
  if (!frameOn) {
    channelBankInto(v, s, sg, hw, hwD);
    return;
  }
  let slot = frameSlot(v, s);
  if (slot < 0) {
    axisAt(v, s);
    slot = FRAME_AT.slot;
  }
  const bit = sg > 0 ? HAS_CH_P : HAS_CH_M;
  const at = slot * FRAME_STRIDE + F_CH + (sg > 0 ? 0 : 4);
  if (((frameHas[slot] as number) & bit) !== 0) {
    BANK.kc = frameData[at] as number;
    BANK.kcD = frameData[at + 1] as number;
    BANK.kb = frameData[at + 2] as number;
    BANK.kbD = frameData[at + 3] as number;
    return;
  }
  channelBankInto(v, s, sg, hw, hwD);
  frameData[at] = BANK.kc;
  frameData[at + 1] = BANK.kcD;
  frameData[at + 2] = BANK.kb;
  frameData[at + 3] = BANK.kbD;
  frameHas[slot] = (frameHas[slot] as number) | bit;
}

// ---- The river's bed: a level along the valley ------------------------------------------------------
/**
 * The river's own bed `B(s)`, a smooth profile along the valley that the cut is carved down to (it is not "the floor less 2.2 m": the floor's height carries humps and pits that no level can sit in).
 * It is a cubic B-spline over control points `RIVER_LATTICE` m apart (`s_i = s_h + i * RIVER_LATTICE`, `i >= -RIVER_LATTICE_BACK`, `s_h` the head of tide), made of the floor's height `F` as follows.
 *
 * The floor's own rises and falls above the head of tide are cut into **reaches** at its extrema: a *divide* is a maximum of `F` (the river heads there, as a swale, and drains each way), a *sink* a minimum (the water of two reaches
 * meets there in a slack slough). Extrema whose drop is under `RIVER_DIVIDE_MIN` are cancelled by persistence: a maximum stays if the floor falls at least that far from it (to the saddle) before it rises over its own height on
 * the side that is the higher saddle, a minimum likewise (`riverSurvives`). The test reads the extrema within `RIVER_PERSIST_CELLS` plateau wavelengths of the one tested, never a window of the caller's, so a
 * point has the same answer however it was asked, and surviving maxima and minima alternate. From the head of tide to the first divide the reach drains to the sea (R0); every other reach runs from a divide
 * down to a sink.
 *
 * A control point is `F - DEPTH`, `DEPTH` the river's depth under the floor (`RIVER_DEPTH` less the swale head: `RIVER_SWALE` at a divide, the full depth `RIVER_CHANNEL_HEAD` m of floor below it),
 * made monotone in its reach (the running minimum from the divide toward the sink: a bed is never lower upstream than downstream, and never has a hump); in R0 it is also held under a line that rises
 * `RIVER_JOIN_GRADE` per metre from `RIVER_JOIN_BED` at `HEAD_HALF` m inland of the head of tide and runs below the sea seaward of it (the channel into the estuary). A divide and a sink stand on a control point
 * whose two neighbours are equal, so the spline's slope is exactly 0 there and the bed is monotone on each side of it to the bit. The lattice is made a unit at a time (the reaches from one divide to the next),
 * each when first asked, into blocks of `RIVER_BLOCK` points (NaN until made): a unit's arithmetic reads nothing of another's, so any order of asking gives the same bits.
 */
export type RiverBook = {
  /** The floor's extrema by scan cell (`RIVER_SCAN` m apart over cells of `PLATEAU_WAVELENGTH`), as triples: s, the floor's height there, +1 for a maximum and -1 for a minimum. */
  raw: (Float64Array | undefined)[];
  /** The extrema that survive, in order of s, from the first divide: s, the floor's height and the kind; `cells` is how many scan cells they are complete for. */
  extS: number[];
  extF: number[];
  extK: number[];
  /** The bed's height (the spline's) at each extremum's control point, set when the unit that has it is made. */
  extB: number[];
  cells: number;
  /** The lattice's control points, in blocks of `RIVER_BLOCK` indexed from `-RIVER_LATTICE_BACK`; a block or a point not made is NaN or absent. */
  blocks: (Float64Array | undefined)[];
  /** The control point whose four neighbours `riverReady` last found made (NaN before): a point is never unmade, so asked again within the same cell it has nothing to look at. */
  ready: number;
};


/** Where `riverBedInto` leaves the bed's height and its slope along the valley. Read at once. */
export const RIVER_BED = { b: 0, bD: 0 };

/** How much the bed's lattices have cost so far, across every valley made in this thread: scan cells scanned, units made and evaluations of the floor's height (the work of a build). A count only: nothing reads it. */
const RIVER_COUNTS = { cells: 0, units: 0, evals: 0 };
export function riverBuildCounts(): { cells: number; units: number; evals: number } {
  return { cells: RIVER_COUNTS.cells, units: RIVER_COUNTS.units, evals: RIVER_COUNTS.evals };
}

/** A new, empty book for a valley. */
function newRiverBook(): RiverBook {
  return { raw: [], extS: [], extF: [], extK: [], extB: [], cells: 0, blocks: [], ready: NaN };
}

/** The floor's extrema in scan cell `j`, as triples (s, height, kind). Written by the scan, so it writes `FLOOR`, `STEP`, `POS` and `NOISE`. */
function riverRawCell(v: Valley, j: number): Float64Array {
  const book = v.river;
  const made = book.raw[j];
  if (made !== undefined) return made;
  RIVER_COUNTS.cells++;
  const found: number[] = [];
  let sa = v.sb + v.le + RIVER_SCAN_FROM + j * RIVER_CELL_STEPS * RIVER_SCAN;
  floorHeightInto(v, sa);
  let da = FLOOR.d;
  for (let a = 0; a < RIVER_CELL_STEPS; a++) {
    const sb = sa + RIVER_SCAN;
    floorHeightInto(v, sb);
    const db = FLOOR.d;
    if ((da > 0 && db <= 0) || (da < 0 && db >= 0)) {
      const max = da > 0;
      let lo = sa;
      let hi = sb;
      for (let k = 0; k < RIVER_BISECT; k++) {
        const mid = 0.5 * (lo + hi);
        floorHeightInto(v, mid);
        if ((FLOOR.d > 0) === max) lo = mid;
        else hi = mid;
      }
      const at = 0.5 * (lo + hi);
      floorHeightInto(v, at);
      found.push(at, FLOOR.h, max ? 1 : -1);
    }
    sa = sb;
    da = db;
  }
  RIVER_COUNTS.evals += RIVER_CELL_STEPS + 1 + (found.length / 3) * (RIVER_BISECT + 1);
  const out = Float64Array.from(found);
  book.raw[j] = out;
  return out;
}

/**
 * Whether extremum `e` of the window (`ws`, `wf`, `wk`: s, height and kind of each, in order of s) survives: a maximum if its height less the higher of its two saddles is `RIVER_DIVIDE_MIN` or more, a saddle being the lowest
 * height between it and the nearest higher maximum on that side (no such maximum on a side: no saddle, which is as if infinitely deep); a minimum likewise the other way up, where the head of tide counts as a lower point
 * on its seaward side if the window reaches it (`edge`).
 */
function riverSurvives(wf: number[], wk: number[], e: number, edge: boolean): boolean {
  const fe = wf[e] as number;
  const n = wf.length;
  if ((wk[e] as number) > 0) {
    let sad = -Infinity;
    let m = Infinity;
    for (let x = e + 1; x < n; x++) {
      const f = wf[x] as number;
      if ((wk[x] as number) < 0) {
        if (f < m) m = f;
      } else if (f > fe) {
        if (m > sad) sad = m;
        break;
      }
    }
    m = Infinity;
    for (let x = e - 1; x >= 0; x--) {
      const f = wf[x] as number;
      if ((wk[x] as number) < 0) {
        if (f < m) m = f;
      } else if (f > fe) {
        if (m > sad) sad = m;
        break;
      }
    }
    return fe - sad >= RIVER_DIVIDE_MIN;
  }
  let sad = Infinity;
  let m = -Infinity;
  for (let x = e + 1; x < n; x++) {
    const f = wf[x] as number;
    if ((wk[x] as number) > 0) {
      if (f > m) m = f;
    } else if (f < fe) {
      if (m < sad) sad = m;
      break;
    }
  }
  m = -Infinity;
  let lower = false;
  for (let x = e - 1; x >= 0; x--) {
    const f = wf[x] as number;
    if ((wk[x] as number) > 0) {
      if (f > m) m = f;
    } else if (f < fe) {
      if (m < sad) sad = m;
      lower = true;
      break;
    }
  }
  if (!lower && edge && m > -Infinity && m < sad) sad = m;
  return sad - fe >= RIVER_DIVIDE_MIN;
}

/**
 * Scan cell `j`'s surviving extrema, appended to `outS`, `outF` and `outK` (the book's own lists, or a caller's): the cell's own extrema read against those of the `window` cells either side of it
 * (the book's is `RIVER_PERSIST_CELLS`; a test asks for another to see that the answer does not depend on it).
 */
function riverSurvivorsOf(v: Valley, j: number, window: number, outS: number[], outF: number[], outK: number[]): void {
  const j0 = j - window < 0 ? 0 : j - window;
  const ws: number[] = [];
  const wf: number[] = [];
  const wk: number[] = [];
  let first = 0;
  let last = 0;
  for (let c = j0; c <= j + window; c++) {
    const raw = riverRawCell(v, c);
    if (c === j) first = ws.length;
    for (let a = 0; a < raw.length; a += 3) {
      ws.push(raw[a] as number);
      wf.push(raw[a + 1] as number);
      wk.push(raw[a + 2] as number);
    }
    if (c === j) last = ws.length;
  }
  const edge = j - window <= 0;
  for (let e = first; e < last; e++) {
    if (!riverSurvives(wf, wk, e, edge)) continue;
    outS.push(ws[e] as number);
    outF.push(wf[e] as number);
    outK.push(wk[e] as number);
  }
}

/** The divides and sinks of valley `v`'s river in the first `cells` scan cells above the head of tide, read with a persistence window of `window` cells: s of each, in order, and +1 for a divide and -1 for a sink. For maps and for tests of the window. */
export function riverExtremaOf(v: Valley, cells: number, window: number): { s: number[]; k: number[] } {
  const s: number[] = [];
  const f: number[] = [];
  const k: number[] = [];
  for (let j = 0; j < cells; j++) riverSurvivorsOf(v, j, window, s, f, k);
  return { s, k };
}

/** Makes the list of surviving extrema complete for one more scan cell; false, doing nothing, at `RIVER_CELLS_MAX`. */
function riverExtend(v: Valley): boolean {
  const book = v.river;
  if (book.cells >= RIVER_CELLS_MAX) return false;
  riverSurvivorsOf(v, book.cells, RIVER_PERSIST_CELLS, book.extS, book.extF, book.extK);
  book.cells++;
  return true;
}

/** The lattice index of a surviving extremum: the control point nearest it. */
function riverIndexOf(v: Valley, s: number): number {
  return Math.round((s - v.sb - v.le) / RIVER_LATTICE);
}

function riverPoint(book: RiverBook, i: number): number {
  const k = i + RIVER_LATTICE_BACK;
  const b = Math.floor(k / RIVER_BLOCK);
  const blk = book.blocks[b];
  return blk === undefined ? NaN : (blk[k - b * RIVER_BLOCK] as number);
}

function riverSetPoint(book: RiverBook, i: number, value: number): void {
  const k = i + RIVER_LATTICE_BACK;
  const b = Math.floor(k / RIVER_BLOCK);
  let blk = book.blocks[b];
  if (blk === undefined) {
    blk = new Float64Array(RIVER_BLOCK).fill(NaN);
    book.blocks[b] = blk;
  }
  blk[k - b * RIVER_BLOCK] = value;
}

/** The raw bed at control point `i`: the floor's height there less the river's depth, which is the swale's under a divide of height `fd` and fills to its whole over `RIVER_CHANNEL_HEAD` m of floor below it. */
function riverRaw(v: Valley, i: number, fd: number): number {
  RIVER_COUNTS.evals++;
  floorHeightInto(v, v.sb + v.le + i * RIVER_LATTICE);
  const f = FLOOR.h;
  smootherstepInto(0, 1, (fd - f) / RIVER_CHANNEL_HEAD);
  return f - (RIVER_SWALE + (RIVER_DEPTH - RIVER_SWALE) * STEP.v);
}

/** Where `riverTurn` leaves a divide's control point and the value its two neighbours share. */
const TURN = { t: 0, e: 0 };
function riverTurn(v: Valley, i: number, fd: number): void {
  const t = riverRaw(v, i, fd);
  const a = riverRaw(v, i - 1, fd);
  const b = riverRaw(v, i + 1, fd);
  TURN.t = t;
  TURN.e = Math.min(a, b, t);
}

/**
 * Makes unit `m` of the lattice: the control points from the divide before it (or the lattice's start, for unit 0) to the divide after it, the sink between them standing on a point whose two neighbours are equal.
 * Needs the surviving extrema up to the unit's right divide (`riverExtendTo`). Writes the registers `riverRaw` does.
 */
function riverBuildUnit(v: Valley, m: number): void {
  RIVER_COUNTS.units++;
  const book = v.river;
  const iR = riverIndexOf(v, book.extS[2 * m] as number);
  const fdR = book.extF[2 * m] as number;
  riverTurn(v, iR, fdR);
  const tR = TURN.t;
  const eR = TURN.e;
  book.extB[2 * m] = (2 * eR + 4 * tR) / 6;
  if (m === 0) {
    riverSetPoint(book, iR, tR);
    riverSetPoint(book, iR - 1, eR);
    // The head's join: the raw bed is held under a line that runs below the sea seaward of `HEAD_HALF` m inland of the head of tide and, inland of it, under the bed less an extra depth that fades over `RIVER_JOIN_LEN` m.
    const sj = v.sb + v.le + HEAD_HALF;
    floorHeightInto(v, sj);
    const extra = FLOOR.h - RIVER_DEPTH - RIVER_JOIN_BED;
    let c = eR;
    for (let i = iR - 2; i >= -RIVER_LATTICE_BACK; i--) {
      let r = riverRaw(v, i, fdR);
      const si = v.sb + v.le + i * RIVER_LATTICE;
      if (si <= sj) {
        const line = RIVER_JOIN_BED + RIVER_JOIN_GRADE * (si - sj);
        if (line < r) r = line;
      } else if (si < sj + RIVER_JOIN_LEN) {
        smootherstepInto(0, 1, (si - sj) / RIVER_JOIN_LEN);
        r -= extra * (1 - STEP.v);
      }
      if (r < c) c = r;
      riverSetPoint(book, i, c);
    }
    return;
  }
  const iL = riverIndexOf(v, book.extS[2 * m - 2] as number);
  const fdL = book.extF[2 * m - 2] as number;
  const iQ = riverIndexOf(v, book.extS[2 * m - 1] as number);
  riverTurn(v, iL, fdL);
  const tL = TURN.t;
  const eL = TURN.e;
  book.extB[2 * m - 2] = (2 * eL + 4 * tL) / 6;
  // The reach that drains inland: the running minimum from its divide to the sink.
  let cl = eL;
  riverSetPoint(book, iL, tL);
  riverSetPoint(book, iL + 1, eL);
  for (let i = iL + 2; i < iQ; i++) {
    const r = riverRaw(v, i, fdL);
    if (r < cl) cl = r;
    riverSetPoint(book, i, cl);
  }
  // The reach that drains seaward: from the other divide down to the sink.
  let cr = eR;
  riverSetPoint(book, iR, tR);
  riverSetPoint(book, iR - 1, eR);
  for (let i = iR - 2; i > iQ; i--) {
    const r = riverRaw(v, i, fdR);
    if (r < cr) cr = r;
    riverSetPoint(book, i, cr);
  }
  // The sink: its two neighbours take the lower of the two chains' last values, so that the bed's slope there is exactly 0, and it is lower than both.
  const eq = Math.min(cl, cr);
  riverSetPoint(book, iQ - 1, eq);
  riverSetPoint(book, iQ + 1, eq);
  const bq = Math.min(eq, riverRaw(v, iQ, fdL));
  riverSetPoint(book, iQ, bq);
  book.extB[2 * m - 1] = (2 * eq + 4 * bq) / 6;
}

/** Makes the list of surviving extrema long enough that unit `m`'s right divide is in it (the list's `2 * m`th); false where the search's limit was reached first. */
function riverExtendTo(v: Valley, m: number): boolean {
  while (v.river.extS.length <= 2 * m) if (!riverExtend(v)) return false;
  return true;
}

/** The unit that holds control point `i`: the first whose right divide is at or past it. */
function riverUnitOf(v: Valley, i: number): number {
  for (let m = 0; ; m++) {
    if (!riverExtendTo(v, m)) throw new Error(`valley ${v.k}: the floor has no divide within ${RIVER_CELLS_MAX} plateau wavelengths of the head of tide`);
    if (i <= riverIndexOf(v, v.river.extS[2 * m] as number)) return m;
  }
}

/**
 * Makes whatever of the bed's lattice a bed at `s` reads (the four control points about it) and does not have yet: asked at the top of the stage that reads the bed, because the work writes `PRO`, `STEP`, `POS`,
 * `FLOOR` and `NOISE`, which nothing that has read one may hold across it. Does nothing where `s` is short of the lattice, or once its points are made (four reads).
 */
export function riverReady(v: Valley, s: number): void {
  const sh = v.sb + v.le;
  if (s < sh - RIVER_CUT_FROM) return;
  const book = v.river;
  const i0 = Math.floor((s - sh) / RIVER_LATTICE) - 1;
  if (book.ready === i0) return;
  for (let k = 0; k < 4; k++) {
    if (Number.isNaN(riverPoint(book, i0 + k))) riverBuildUnit(v, riverUnitOf(v, i0 + k));
  }
  book.ready = i0;
}

/**
 * Where `riverReachInto` leaves the reach that holds `s`: `kind` 0 for the reach to the sea (R0, from the head of tide to the first divide), 1 for a reach that drains inland (from a divide down to a sink) and 2 for one that
 * drains seaward (from a sink up to a divide); `n` its number (0 is R0); `dS`, `dB`, `dF` the divide's s, the bed's height there and the floor's; `qS`, `qB` the sink's s and the bed's height there (NaN in R0). A divide or a sink stands on its
 * control point, `RIVER_LATTICE` m apart. Read at once.
 */
export const REACH = { n: 0, kind: 0, dS: 0, dB: 0, dF: 0, qS: NaN, qB: NaN };

/**
 * The reach that holds `s`, left in `REACH`. Reads what `riverReady` made for `s` (the divides and sinks about it and the bed's height at them) and writes nothing else.
 */
export function riverReachInto(v: Valley, s: number): void {
  const book = v.river;
  const sh = v.sb + v.le;
  let n = 0;
  while (n < book.extS.length && sh + riverIndexOf(v, book.extS[n] as number) * RIVER_LATTICE < s) n++;
  const d = n % 2 === 0 ? n : n - 1;
  REACH.n = n;
  REACH.kind = n === 0 ? 0 : n % 2 === 1 ? 1 : 2;
  REACH.dS = sh + riverIndexOf(v, book.extS[d] as number) * RIVER_LATTICE;
  REACH.dB = book.extB[d] as number;
  REACH.dF = book.extF[d] as number;
  if (n === 0) {
    REACH.qS = NaN;
    REACH.qB = NaN;
  } else {
    const q = n % 2 === 1 ? n : n - 1;
    REACH.qS = sh + riverIndexOf(v, book.extS[q] as number) * RIVER_LATTICE;
    REACH.qB = book.extB[q] as number;
  }
}

/**
 * The bed `B` at `s` and its slope along the valley, left in `RIVER_BED`: the cubic B-spline of the four control points about `s` (`riverReady` has made them), with its derivative exact. For `s` from
 * `RIVER_CUT_FROM` m short of the head of tide.
 */
export function riverBedInto(v: Valley, s: number): void {
  const f = (s - v.sb - v.le) / RIVER_LATTICE;
  const i = Math.floor(f);
  const t = f - i;
  const book = v.river;
  const p0 = riverPoint(book, i - 1);
  const p1 = riverPoint(book, i);
  const p2 = riverPoint(book, i + 1);
  const p3 = riverPoint(book, i + 2);
  const omt = 1 - t;
  const b0 = (omt * omt * omt) / 6;
  const b1 = (3 * t * t * t - 6 * t * t + 4) / 6;
  const b2 = (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6;
  const b3 = (t * t * t) / 6;
  const db0 = -(omt * omt) / 2;
  const db1 = (3 * t * t - 4 * t) / 2;
  const db2 = (-3 * t * t + 2 * t + 1) / 2;
  const db3 = (t * t) / 2;
  RIVER_BED.b = b0 * p0 + b1 * p1 + b2 * p2 + b3 * p3;
  RIVER_BED.bD = (db0 * p0 + db1 * p1 + db2 * p2 + db3 * p3) / RIVER_LATTICE;
}

// ---- The ground ------------------------------------------------------------
/** Where `valleyInto` leaves the ground it made, when it returns true. Read by number, at once. */
export const VALLEYED = { h: 0, dx: 0, dz: 0 };

/** The ground as the stage builds it: the body, then each carve. */
const RUN = { h: 0, dx: 0, dz: 0 };

/**
 * One carve on `RUN`: `h` takes the soft minimum of itself and the bed `bed` (with its own partials `bedDx`, `bedDz`), by the weight `m`
 * (its partials `mx`, `mz`): `h - m * pos(h - bed)`. Ground already under the bed is left as it is (the soft margin apart), so
 * carves compose, and a carve whose mask is 0 changes nothing.
 */
function carve(m: number, mx: number, mz: number, bed: number, bedDx: number, bedDz: number): void {
  smoothPosInto(RUN.h - bed, CARVE_SOFT);
  const pv = POS.v;
  const pd = POS.d;
  RUN.dx = RUN.dx - mx * pv - m * pd * (RUN.dx - bedDx);
  RUN.dz = RUN.dz - mz * pv - m * pd * (RUN.dz - bedDz);
  RUN.h = RUN.h - m * pv;
}

/** Where `holdInto` leaves the river's centre line (its offset from the axis and its slope along the valley) once it is held off the road's side. Read at once. */
const HELD = { vc: 0, vcD: 0 };

/**
 * The river's wander held off the road inland's side of the valley, asymmetrically: toward the road its centre may come no nearer than `cap` (the road's centre offset less the corridor's half-width, the
 * clearance and the cut's longest reach), by a soft minimum (so that every derivative is exact and nothing creases), and toward the other side it keeps its whole wander. So the cut's top is at least
 * `ROAD_RIVER_CLEAR` m from the road's corridor wherever the river is, canyons included. `PRO.wf` and `PRO.wfD` are the profile's at `s` (as `profileInto` left them), `vc` and `vcD` the wander's. Left in `HELD`.
 * Writes `BANK`, `LINE` and `POS` (the river's own noises are read into locals before it is asked).
 */
function holdInto(v: Valley, s: number, vc: number, vcD: number): void {
  if (KEPT.v !== v || KEPT.s !== s || KEPT.sg !== v.side) floorBankAt(v, s, v.side);
  const wfe = PRO.wf * BANK.kf;
  const wfeD = PRO.wfD * BANK.kf + PRO.wf * BANK.kfD;
  const cap = ROAD_OFF_K * wfe + ROAD_OFF_C - ROAD_CORRIDOR_HALF - ROAD_RIVER_CLEAR - RIVER_REACH_MAX;
  const capD = ROAD_OFF_K * wfeD;
  const x = v.side * vc;
  smoothPosInto(cap - x, ROAD_HOLD_SOFT);
  HELD.vc = v.side * (cap - POS.v);
  HELD.vcD = v.side * (capD - POS.d * (capD - v.side * vcD));
}

// ---- The river's cut ---------------------------------------------------------------------------------
/**
 * Where `riverShapeInto` leaves the river's cut at one point, with the derivatives the ground needs (`...Dx` along the valley, `...Dz` across it): `vc` its centre's offset from the axis and its slope `vcD`; `ao` and `so`
 * the point's distance from the centre and its sign (the centre moved by the edge's noise: `aoDx`, `aoDz` its partials); `hw` the bed's half-width and `run` the bank's run (each with its slope along the valley); `tau`
 * the bank's coordinate (0 at the bed's edge, 1 where the bank has met the floor) with its partials; `inner` the share of the bend this side is the inside of (and `innerD` its slope); `core` is the share of the
 * point's distance from the centre over the bed (for the paint); `b` the bed's height (`B`) and `bD` its slope; `rk` the share of the floor's relief that stands at the point, and its partials. `stage` the reach's stage
 * factor (`H`) and `stageD` its slope; `slot` the metres the creek's bed is cut under `B` (and `slotD` its slope), `hq` the bed's half-width before the swale's fade (`hw` is `hq` times it; the pools' scoop reads `hq`);
 * `top` the floor's height at the point (the cut's top: the floor and the crossfall), `wide` the share of a river's width and banks the creek has (0 to 1: the pools' scour is scaled by it) and `wideD` its slope. Read at once.
 */
export const SHAPE = {
  vc: 0, vcD: 0, ao: 0, so: 1, aoDx: 0, aoDz: 1, hw: 0, hwD: 0, run: 0, runD: 0, tau: 0, tauDx: 0, tauDz: 0,
  inner: 0, innerD: 0, b: 0, bD: 0, rk: 1, rkX: 0, rkZ: 0, kap: 0, kapD: 0, off: 0, offDx: 0, offDz: 1, kb: 0,
  stage: 1, stageD: 0, slot: 0, slotD: 0, hq: 0, hqD: 0, top: 0, wide: 1, wideD: 0,
};

/** Where `riverWanderInto` leaves the river's centre line, held off the road's side, with its slope, and the bend's pieces. */
const WANDER = { vc: 0, vcD: 0, ac: 0, acD: 0, nw2: 0, nw3: 0 };

/**
 * The river's centre line at `s`: the wander (a noise of `RIVER_WAVELENGTH` m) of an amplitude that is `RIVER_WANDER_HEAD` of the floor's half-width at the head of tide and `RIVER_WANDER` of it from `RIVER_HOLD`
 * m inland, held off the road's side (`holdInto`). `PRO` is the profile's at `s`. Writes `LINE`, `STEP`, `BANK`, `POS`; leaves `WANDER`.
 */
function riverWanderInto(v: Valley, s: number): void {
  lineFbmInto(s / RIVER_WAVELENGTH, v.salt ^ SALT_WANDER, RIVER_OCTAVES);
  const nw = LINE.v;
  const nw1 = LINE.d / RIVER_WAVELENGTH;
  WANDER.nw2 = LINE.dd;
  WANDER.nw3 = LINE.ddd / RIVER_WAVELENGTH;
  smootherstepInto(v.sb + v.le, v.sb + v.le + RIVER_HOLD, s);
  const k = RIVER_WANDER_HEAD + (RIVER_WANDER - RIVER_WANDER_HEAD) * STEP.v;
  const kD = (RIVER_WANDER - RIVER_WANDER_HEAD) * STEP.d;
  // The wander's amplitude is the profile's nominal half-width, the same on both sides of the axis (the floor's wander is each side's own, and would break the line at the axis).
  const ac = PRO.wf * k;
  const acD = PRO.wfD * k + PRO.wf * kD;
  WANDER.ac = ac;
  WANDER.acD = acD;
  holdInto(v, s, ac * nw, acD * nw + ac * nw1);
  WANDER.vc = HELD.vc;
  WANDER.vcD = HELD.vcD;
}

/**
 * The river's cut at the point (x, z), `vv` metres from the axis at `s` whose slope is `aD`: its bank's coordinate and the rest of `SHAPE`. The bed's lattice is made (`riverReady`) and `PRO` is the profile's at `s`. The cut's edge
 * is moved by a small noise so that it is not two parallel lines; the bank's run follows the cut's depth (the floor and the crossfall at the centre, less the bed, never under `RIVER_RUN_DEPTH_MIN`) and held to `RIVER_RUN_MAX` m.
 * Writes `LINE`, `STEP`, `BANK`, `POS`, `NOISE`; leaves `WANDER` and `SHAPE`.
 */
function riverShapeInto(v: Valley, s: number, vv: number, aD: number, x: number, z: number): void {
  riverWanderInto(v, s);
  const vc = WANDER.vc;
  const vcD = WANDER.vcD;
  const ac = WANDER.ac;
  const acD = WANDER.acD;
  const nw2 = WANDER.nw2;
  const nw3 = WANDER.nw3;
  fbm2dInto(x / RIVER_EDGE_WAVELENGTH, z / RIVER_EDGE_WAVELENGTH, v.salt ^ SALT_BED ^ 0x33, 1);
  const edgeX = (RIVER_EDGE_AMP * NOISE.dx) / RIVER_EDGE_WAVELENGTH;
  const edgeZ = (RIVER_EDGE_AMP * NOISE.dz) / RIVER_EDGE_WAVELENGTH;
  const off = vv - vc + RIVER_EDGE_AMP * NOISE.v;
  const ao = off < 0 ? -off : off;
  const so = off < 0 ? -1 : 1;
  // The bend: the wander's curvature at the point's s, as a share of a full bend; positive where the line turns toward +z, so that +z is the inside.
  const kap = ac * nw2 * BEND_K;
  const kapD = (acD * nw2 + ac * nw3) * BEND_K;
  lineFbmInto(s / RIVER_BED_WAVELENGTH, v.salt ^ SALT_BED, 1);
  bankShareInto(LINE.v, LINE.d / RIVER_BED_WAVELENGTH, RIVER_BED_GAIN);
  const nb = SHARE.v;
  const nbD = SHARE.d;
  // The bed and the level, and from the reach's stage factor how much of a river the channel is: a creek near a divide, a swale at it.
  riverLevelInto(v, s);
  const b = RIVER_BED.b;
  const bD = RIVER_BED.bD;
  const hs = LEVEL.h;
  const hsD = LEVEL.hD;
  smootherstepInto(0, RIVER_CREEK_PRESENT, hs);
  const pr = STEP.v;
  const prD = STEP.d * hsD;
  smootherstepInto(RIVER_CREEK_W0, RIVER_CREEK_W1, hs);
  const wr = STEP.v;
  const wrD = STEP.d * hsD;
  const hwF = RIVER_BED_MID + RIVER_BED_VAR * nb;
  const hwFD = RIVER_BED_VAR * nbD;
  const hq = hwF * wr + RIVER_CREEK_HALF * (1 - wr);
  const hqD = hwFD * wr + (hwF - RIVER_CREEK_HALF) * wrD;
  const hw = pr * hq;
  const hwD = prD * hq + pr * hqD;
  const bankK = 1 - (1 - wr) * (1 - RIVER_CREEK_BANK);
  const bankKD = (1 - RIVER_CREEK_BANK) * wrD;
  const kmid = (RIVER_BANK_MID - RIVER_BANK_VAR * nb) * bankK;
  const kmidD = -RIVER_BANK_VAR * nbD * bankK + (RIVER_BANK_MID - RIVER_BANK_VAR * nb) * bankKD;
  smootherstepInto(0, 1, -so * kap);
  const outer = STEP.v;
  const outerD = STEP.d * -so * kapD;
  smootherstepInto(0, 1, so * kap);
  const inner = STEP.v * wr;
  const innerD = STEP.d * so * kapD * wr + STEP.v * wrD;
  const kb = kmid + (RIVER_BANK_CUT - kmid) * outer + (RIVER_BANK_BAR - kmid) * inner;
  const kbD = kmidD * (1 - outer - inner) + (RIVER_BANK_CUT - kmid) * outerD + (RIVER_BANK_BAR - kmid) * innerD;
  // The creek's bed is cut under the lattice's by the shortfall of its centre's water from `RIVER_CREEK_DEPTH`, as far as the creek is there.
  // (a riffle's crest, up to `RIVER_RIFFLE_RISE` of the stage factor, is allowed for: the water over it is not under the depth either).
  const rise = RIVER_RIFFLE_RISE * PRO.wRiver;
  smoothPosInto(RIVER_CREEK_DEPTH + rise * hs - (LEVEL.l - b), RIVER_CREEK_SOFT);
  // The slot is whole before the creek's width is (at half of `RIVER_CREEK_PRESENT`), so that wherever the bed is 2 m wide the water is its depth.
  smootherstepInto(0, 0.5 * RIVER_CREEK_PRESENT, hs);
  const ps = STEP.v;
  const psD = STEP.d * hsD;
  const slot = ps * POS.v;
  const slotD = psD * POS.v + ps * POS.d * (RIVER_RIFFLE_RISE * (PRO.wRiverD * hs + PRO.wRiver * hsD) - (LEVEL.lD - bD));
  // The cut's depth at the centre: the floor and the crossfall there less the bed, softly held to the run's depths.
  const cf = Math.sqrt(vc * vc + CROSSFALL_SOFT * CROSSFALL_SOFT);
  const top = PRO.fl + CROSSFALL * (cf - CROSSFALL_SOFT);
  const depth = top - (b - slot);
  const depthD = PRO.flD + (CROSSFALL * vc * vcD) / cf - (bD - slotD);
  smoothPosInto(depth - RIVER_RUN_DEPTH_MIN, RIVER_RUN_SOFT);
  const over = RIVER_RUN_DEPTH_MIN + POS.v;
  const overD = POS.d * depthD;
  const wide = over * RIVER_PEAK * kb;
  const wideD = RIVER_PEAK * (overD * kb + over * kbD);
  smoothPosInto(wide - RIVER_RUN_MAX, RIVER_RUN_LEN_SOFT);
  const run = wide - POS.v;
  const runD = wideD * (1 - POS.d);
  // The bank's coordinate: 0 at the bed's edge, 1 where the bank has met the floor.
  const aoDx = so * (-aD - vcD + edgeX);
  const aoDz = so * (1 + edgeZ);
  const tau = (ao - hw) / run;
  SHAPE.vc = vc;
  SHAPE.vcD = vcD;
  SHAPE.ao = ao;
  SHAPE.so = so;
  SHAPE.aoDx = aoDx;
  SHAPE.aoDz = aoDz;
  SHAPE.hw = hw;
  SHAPE.hwD = hwD;
  SHAPE.run = run;
  SHAPE.runD = runD;
  SHAPE.tau = tau;
  SHAPE.tauDx = (aoDx - hwD) / run - (tau * runD) / run;
  SHAPE.tauDz = aoDz / run;
  SHAPE.inner = inner;
  SHAPE.innerD = innerD;
  SHAPE.kap = kap;
  SHAPE.kb = kb;
  SHAPE.kapD = kapD;
  SHAPE.off = off;
  SHAPE.offDx = so * aoDx;
  SHAPE.offDz = so * aoDz;
  SHAPE.b = b;
  SHAPE.bD = bD;
  SHAPE.stage = hs;
  SHAPE.stageD = hsD;
  SHAPE.slot = slot;
  SHAPE.slotD = slotD;
  SHAPE.hq = hq;
  SHAPE.hqD = hqD;
  SHAPE.top = top;
  SHAPE.wide = wr;
  SHAPE.wideD = wrD;
  // The floor's relief returns outside the bank's top: 0 within `hw + run` of the centre, whole from `RIVER_RELIEF_RETURN` m beyond it.
  smootherstepInto(hw + run, hw + run + RIVER_RELIEF_RETURN, ao);
  SHAPE.rk = STEP.v;
  SHAPE.rkX = STEP.d * (aoDx - hwD - runD);
  SHAPE.rkZ = STEP.d * aoDz;
}

/**
 * Where `riverFormInto` leaves the bed's forms at a point: `bf` the metres the bed stands over the level (`B`) there, with its partials (`bfDx` along the valley, `bfDz` across it), `riffle` and `pool` their shares (0 to 1, for
 * the paint and the water's depth; `apex` is the pool's share before its scoop is laid across the bed) and `h` the reach's stage factor (0 at a divide, 1 from `RIVER_HEAD_DROP` m of bed under it) with its slope along the valley. Read at once.
 */
export const FORM = { bf: 0, bfDx: 0, bfDz: 0, riffle: 0, pool: 0, apex: 0, h: 0, hD: 0 };

/**
 * The bed's riffles and pools at the point `riverShapeInto` just left in `SHAPE` (s metres inland): a riffle where the bend crosses over and a noise is high, a pool on the outer half of the bed at a bend's apex (see
 * `RIVER_RIFFLE_RISE`), weighted by the reach's stage factor and the river's window. `riverReady` has made the bed and `PRO` is the profile's at `s`. Writes `LINE`, `STEP`; leaves `REACH` and `FORM`.
 */
function riverFormInto(v: Valley, s: number): void {
  riverReachInto(v, s);
  smootherstepInto(0, 1, (REACH.dB - SHAPE.b) / RIVER_HEAD_DROP);
  const hh = STEP.v;
  const hhD = (-STEP.d * SHAPE.bD) / RIVER_HEAD_DROP;
  const kap = SHAPE.kap;
  const kapD = SHAPE.kapD;
  const ak = kap < 0 ? -kap : kap;
  const sk = kap < 0 ? -1 : 1;
  // A riffle: not at a bend, where a noise is high.
  lineNoiseInto(s / RIVER_RIFFLE_WAVELENGTH, v.salt ^ SALT_RIFFLE);
  const n = LINE.v;
  const nD = LINE.d / RIVER_RIFFLE_WAVELENGTH;
  smootherstepInto(0, RIVER_RIFFLE_BEND, ak);
  const straight = 1 - STEP.v;
  const straightD = -STEP.d * sk * kapD;
  smootherstepInto(RIVER_RIFFLE_LO, RIVER_RIFFLE_HI, n);
  const high = STEP.v;
  const highD = STEP.d * nD;
  const riffle = straight * high;
  const riffleD = straightD * high + straight * highD;
  // A pool: at a bend's apex, on the outer half of the bed.
  smootherstepInto(RIVER_POOL_BEND, 1, ak);
  const pool = STEP.v;
  const poolD = STEP.d * sk * kapD;
  const hw = SHAPE.hq;
  const u = SHAPE.off / hw;
  const uDx = (SHAPE.offDx - (u * SHAPE.hqD)) / hw;
  const uDz = SHAPE.offDz / hw;
  // A scoop of the bed's own width, centred half way to the outer bank: its slope is under 1.875 `RIVER_POOL_SCOUR` over the bed's half-width.
  const w = -sk * u - 0.5;
  const wDx = -sk * uDx;
  const wDz = -sk * uDz;
  const aw = w < 0 ? -w : w;
  const sw = w < 0 ? -1 : 1;
  smootherstepInto(0, 1, aw);
  const scoop = 1 - STEP.v;
  const scoopDx = -STEP.d * sw * wDx;
  const scoopDz = -STEP.d * sw * wDz;
  // The pool's scour is the river's: a creek has none (its scoop would be steeper than its banks), by the width's share.
  const wr = SHAPE.wide;
  const wrD = SHAPE.wideD;
  const scour = RIVER_POOL_SCOUR * wr;
  const form = RIVER_RIFFLE_RISE * riffle - scour * pool * scoop;
  const formDx = RIVER_RIFFLE_RISE * riffleD - scour * (poolD * scoop + pool * scoopDx) - RIVER_POOL_SCOUR * wrD * pool * scoop;
  const formDz = -scour * pool * scoopDz;
  const win = PRO.wRiver;
  const g = win * hh;
  const gD = PRO.wRiverD * hh + win * hhD;
  FORM.bf = g * form;
  FORM.bfDx = gD * form + g * formDx;
  FORM.bfDz = g * formDz;
  FORM.riffle = riffle;
  FORM.pool = pool * scoop;
  FORM.apex = pool;
  FORM.h = hh;
  FORM.hD = hhD;
}

// ---- The river's level, and what a point of the river is -------------------------------------------
/** Where `riverLevelInto` leaves the river's level at `s` and its slope along the valley, `slack` how flat it is (0 where it follows the bed, 1 where it is the sea's or a slough's), and `h` the stage factor. Read at once. */
export const LEVEL = { l: 0, lD: 0, slack: 1, h: 0, hD: 0 };

/**
 * The river's level at `s`, left in `LEVEL`: `L = P + pos(B + RIVER_STAGE * H - P)`, `P` the sea's level (0) in the reach to the sea and the sink's bed plus `RIVER_POOL_STAGE` in a reach that drains to a sink, `H` the reach's
 * stage factor (0 at the divide: the water there is the bed's, no deeper), `pos` the soft maximum over `RIVER_LEVEL_SOFT`. Exactly 0 (the sea's) where the bed is too far under the sea for the stage to lift the water out of it, and
 * flat (the sink's level, to the bit) over a slough. The slope is exact. Reads what `riverReady` made; writes `STEP`, `POS` and `REACH`.
 */
export function riverLevelInto(v: Valley, s: number): void {
  riverBedInto(v, s);
  const b = RIVER_BED.b;
  const bD = RIVER_BED.bD;
  riverReachInto(v, s);
  smootherstepInto(0, 1, (REACH.dB - b) / RIVER_HEAD_DROP);
  const h = STEP.v;
  const hD = (-STEP.d * bD) / RIVER_HEAD_DROP;
  const p = REACH.kind === 0 ? 0 : REACH.qB + RIVER_POOL_STAGE;
  smoothPosInto(b + RIVER_STAGE * h - p, RIVER_LEVEL_SOFT);
  LEVEL.l = p + POS.v;
  LEVEL.lD = POS.d * (bD + RIVER_STAGE * hD);
  LEVEL.slack = 1 - POS.d;
  LEVEL.h = h;
  LEVEL.hD = hD;
}

/**
 * What the river is at a point inside its corridor (`riverPointInto`): the level there and its slope along the valley, the water's flow along x (+1 inland-draining, -1 toward the sea), how slack it is (`LEVEL.slack`), the
 * bed's height under the point (its level and the forms laid on it), the riffle's and the pool's shares, the point's distance from the river's centre and the distance at which its cut ends (`edge`), and the reach's number and kind.
 */
export const RIVER_POINT = { level: 0, levelD: 0, flow: -1, slack: 1, bed: 0, riffle: 0, pool: 0, ao: 0, edge: 0, reach: 0, kind: 0 };

/**
 * Whether (x, z) is in the corridor of the river of valley `v` (its cut and `RIVER_CORRIDOR_MARGIN` m beyond), from `RIVER_CUT_FROM` m short of the head of tide inland; true after leaving the river there in `RIVER_POINT`.
 * It makes the bed first (it writes `PRO`, `STEP` and `NOISE`), so it is asked outside a sample, as the paint is.
 */
export function riverPointInto(v: Valley, x: number, z: number): boolean {
  const s = x - v.cx;
  const sh = v.sb + v.le;
  if (s <= sh - RIVER_CUT_FROM) return false;
  riverReady(v, s);
  axisAt(v, s);
  const aD = AXIS.aD;
  const vv = z - AXIS.a;
  const av = vv < 0 ? -vv : vv;
  profileAt(v, s);
  if (av >= RIVER_WANDER * PRO.wf + RIVER_REACH_MAX + RIVER_HOLD_EXTRA) return false;
  riverShapeInto(v, s, vv, aD, x, z);
  const edge = SHAPE.hw + SHAPE.run;
  if (SHAPE.ao >= edge + RIVER_CORRIDOR_MARGIN) return false;
  const ao = SHAPE.ao;
  riverFormInto(v, s);
  const bed = SHAPE.b + FORM.bf - SHAPE.slot;
  const riffle = FORM.riffle;
  const pool = FORM.pool;
  riverLevelInto(v, s);
  RIVER_POINT.level = LEVEL.l;
  RIVER_POINT.levelD = LEVEL.lD;
  RIVER_POINT.slack = LEVEL.slack;
  RIVER_POINT.flow = REACH.kind === 1 ? 1 : -1;
  RIVER_POINT.bed = bed;
  RIVER_POINT.riffle = riffle;
  RIVER_POINT.pool = pool;
  RIVER_POINT.ao = ao;
  RIVER_POINT.edge = edge;
  RIVER_POINT.reach = REACH.n;
  RIVER_POINT.kind = REACH.kind;
  return true;
}

/**
 * The river along its centre line at one `s` (`riverProfileInto`), for a ribbon and a map: `zc` the centre's z and its slope `zcD`; `level` and `levelD`; `bed` the level of the bed (`B`) and its slope `bedD`; `axis` the valley's axis z there, `fl` the floor's height (the ground's top a distance `vv` from the axis is `fl + CROSSFALL * (sqrt(vv^2 + CROSSFALL_SOFT^2) - CROSSFALL_SOFT)`), `cut` the carve's weight (0 at the first station, 1 from `RIVER_CUT_WHOLE` m short of the head of tide), `window` the river's window above the head of tide, `riffleRise` the metres a riffle raises the bed on the centre line, `poolAmp` the metres a pool's scoop lowers it at the most and `poolSk` the side of the scoop (the sign of the bend), `hq` the scoop's width scale (the bed's half-width where it is a river's); `slot` the metres a creek's bed is cut under it (0 in a river); `top` the floor's height at the centre (the cut's top there); `stage` the reach's stage factor; `bedHalf` the bed's half-width;
 * `runP` and `runM` the run of the bank on the +z and the -z side (m: from the bed's edge to the floor), `bankP` and `bankM` that bank's 1 in k, `barP` and `barM` the gravel bar's height on that side (the inside of a bend);
 * `riffle` and `pool` the shares on the centre line (`pool` is the apex's share, the scoop's centre half way to the outer bank), `depth` the water's depth on the centre line, `slack` how flat the level is, `flow` +1 inland-draining and
 * -1 toward the sea, `reach` and `kind` as `REACH`, and `foamAge` the metres downstream of the nearest riffle upstream within `RIVER_FOAM_SCAN` m (that distance where there is none).
 */
export const RIVER_PROFILE = {
  s: 0, zc: 0, zcD: 0, axis: 0, fl: 0, cut: 0, window: 0, riffleRise: 0, poolAmp: 0, poolSk: 1, hq: 0, level: 0, levelD: 0, bed: 0, bedD: 0, bedHalf: 0, slot: 0, top: 0, stage: 1, runP: 0, runM: 0, bankP: 0, bankM: 0, barP: 0, barM: 0,
  riffle: 0, pool: 0, depth: 0, slack: 1, flow: -1, reach: 0, kind: 0, foamAge: RIVER_FOAM_SCAN,
};

/** The river's centre line at `s`, left in `RIVER_PROFILE`; false (writing nothing) where there is none: short of `RIVER_CUT_FROM` m before the head of tide. It makes the bed first (so it is asked outside a sample). */
export function riverProfileInto(v: Valley, s: number): boolean {
  const sh = v.sb + v.le;
  if (s <= sh - RIVER_CUT_FROM) return false;
  riverReady(v, s);
  axisAt(v, s);
  const a = AXIS.a;
  const aD = AXIS.aD;
  const x = v.cx + s;
  profileAt(v, s);
  // The centre line, and a point on each side of it to read each bank's run, and the forms on the centre.
  riverShapeInto(v, s, 0, aD, x, a);
  const zc = a + SHAPE.vc;
  const zcD = aD + SHAPE.vcD;
  const fl = PRO.fl;
  smootherstepInto(sh - RIVER_CUT_FROM, sh - RIVER_CUT_WHOLE, s);
  const cut = STEP.v;
  riverShapeInto(v, s, SHAPE.vc + 50, aD, x, zc + 50);
  const runP = SHAPE.run;
  const bankP = SHAPE.kb;
  const barP = PRO.wRiver * RIVER_BAR_HEIGHT * SHAPE.inner;
  riverShapeInto(v, s, SHAPE.vc - 50, aD, x, zc - 50);
  const runM = SHAPE.run;
  const bankM = SHAPE.kb;
  const barM = PRO.wRiver * RIVER_BAR_HEIGHT * SHAPE.inner;
  riverShapeInto(v, s, SHAPE.vc, aD, x, zc);
  const hw = SHAPE.hw;
  const b = SHAPE.b;
  const bD = SHAPE.bD;
  const slot = SHAPE.slot;
  const top = SHAPE.top;
  const stage = SHAPE.stage;
  riverFormInto(v, s);
  const riffle = FORM.riffle;
  const pool = FORM.pool;
  const bf = FORM.bf;
  const gForm = PRO.wRiver * FORM.h;
  const riffleRise = gForm * RIVER_RIFFLE_RISE * riffle;
  const poolAmp = gForm * RIVER_POOL_SCOUR * SHAPE.wide * FORM.apex;
  const poolSk = SHAPE.kap < 0 ? -1 : 1;
  const hq = SHAPE.hq;
  const riverWindow = PRO.wRiver;
  riverLevelInto(v, s);
  const flow = REACH.kind === 1 ? 1 : -1;
  const kind = REACH.kind;
  const reach = REACH.n;
  const level = LEVEL.l;
  const levelD = LEVEL.lD;
  const slack = LEVEL.slack;
  const depth = level - (b + bf - slot) > 0 ? level - (b + bf - slot) : 0;
  // The foam: the nearest riffle upstream, found by looking along the river (upstream is toward the sea's opposite in a reach that drains seaward).
  let foam = RIVER_FOAM_SCAN;
  for (let d = RIVER_FOAM_STEP; d <= RIVER_FOAM_SCAN; d += RIVER_FOAM_STEP) {
    const up = s - flow * d;
    if (up <= sh - RIVER_CUT_FROM + 2 * RIVER_LATTICE) break;
    riverReady(v, up);
    axisAt(v, up);
    profileAt(v, up);
    riverShapeInto(v, up, 0, AXIS.aD, v.cx + up, AXIS.a);
    riverFormInto(v, up);
    if (FORM.riffle >= RIVER_FOAM_CREST) {
      foam = d;
      break;
    }
  }
  RIVER_PROFILE.s = s;
  RIVER_PROFILE.zc = zc;
  RIVER_PROFILE.zcD = zcD;
  RIVER_PROFILE.axis = a;
  RIVER_PROFILE.fl = fl;
  RIVER_PROFILE.cut = cut;
  RIVER_PROFILE.window = riverWindow;
  RIVER_PROFILE.riffleRise = riffleRise;
  RIVER_PROFILE.poolAmp = poolAmp;
  RIVER_PROFILE.poolSk = poolSk;
  RIVER_PROFILE.hq = hq;
  RIVER_PROFILE.level = level;
  RIVER_PROFILE.levelD = levelD;
  RIVER_PROFILE.bed = b;
  RIVER_PROFILE.bedD = bD;
  RIVER_PROFILE.bedHalf = hw;
  RIVER_PROFILE.slot = slot;
  RIVER_PROFILE.top = top;
  RIVER_PROFILE.stage = stage;
  RIVER_PROFILE.runP = runP;
  RIVER_PROFILE.runM = runM;
  RIVER_PROFILE.bankP = bankP;
  RIVER_PROFILE.bankM = bankM;
  RIVER_PROFILE.barP = barP;
  RIVER_PROFILE.barM = barM;
  RIVER_PROFILE.riffle = riffle;
  RIVER_PROFILE.pool = pool;
  RIVER_PROFILE.depth = depth;
  RIVER_PROFILE.slack = slack;
  RIVER_PROFILE.flow = flow;
  RIVER_PROFILE.reach = reach;
  RIVER_PROFILE.kind = kind;
  RIVER_PROFILE.foamAge = foam;
  return true;
}

/**
 * The cut's edge is moved by a gradient noise (`RIVER_EDGE_AMP` m at `RIVER_EDGE_WAVELENGTH` m): its shift at (x, z), the amount a point's distance from the river's centre line is over its plain `z - zc`. For a ribbon, which lays its
 * vertices by the distance the ground's cut reads. Writes `NOISE`.
 */
export function riverEdgeAt(v: Valley, x: number, z: number): number {
  fbm2dInto(x / RIVER_EDGE_WAVELENGTH, z / RIVER_EDGE_WAVELENGTH, v.salt ^ SALT_BED ^ 0x33, 1);
  return RIVER_EDGE_AMP * NOISE.v;
}

/**
 * The estuary at one `s` for a ribbon (`estuaryProfileInto`): `a` the axis's z and `aD` its slope, `fl` the floor's height (the ground's top at distance `vv` from the axis is `fl + CROSSFALL * (sqrt(vv^2 + CROSSFALL_SOFT^2) - CROSSFALL_SOFT)`),
 * `basin` the basin's depth window (the carve's weight, up to `BASIN_DEPTH` m under the sea) and `wbP`, `wbM` its water's half-width on the +z and -z side (the banks rise over `BASIN_RUN` m beyond), `chan` the dredged channel's weight (it is
 * `CHANNEL_DEPTH` m under the sea) and `kcP`, `kcM` how much each side scales its flat (`CHANNEL_FLAT`) and reach (`CHANNEL_REACH`), `river` the river's window (0 below the head of tide, 1 above it).
 */
export const ESTUARY = { s: 0, a: 0, aD: 0, fl: 0, basin: 0, chan: 0, wbP: 0, wbM: 0, kcP: 1, kcM: 1, river: 0 };

/** The estuary at `s`, left in `ESTUARY`; false short of the coast line's channel (`CHANNEL_SEA` m seaward of it). Writes `PRO`, `AXIS`, `BANK`, `LINE`, `STEP`. */
export function estuaryProfileInto(v: Valley, s: number): boolean {
  if (s <= -CHANNEL_SEA) return false;
  axisAt(v, s);
  const a = AXIS.a;
  const aD = AXIS.aD;
  profileAt(v, s);
  ESTUARY.s = s;
  ESTUARY.a = a;
  ESTUARY.aD = aD;
  ESTUARY.fl = PRO.fl;
  ESTUARY.basin = PRO.wBasin;
  ESTUARY.chan = PRO.wChan;
  ESTUARY.river = PRO.wRiver;
  const wb = PRO.wb;
  channelBankAt(v, s, 1, PRO.hw, PRO.hwD);
  ESTUARY.kcP = BANK.kc;
  ESTUARY.wbP = wb * BANK.kb;
  channelBankAt(v, s, -1, PRO.hw, PRO.hwD);
  ESTUARY.kcM = BANK.kc;
  ESTUARY.wbM = wb * BANK.kb;
  return true;
}

/** One reach of a river, from `lo` to `hi` (s metres inland of the coast line): its kind (as `REACH`), its divide and sink and the bed's height at each (`qS` and `qB` NaN in the reach to the sea). */
export type RiverReach = { n: number; kind: number; lo: number; hi: number; dS: number; dB: number; qS: number; qB: number };

/** The reaches of valley `v`'s river that meet `[s0, s1]` (s metres inland of the coast line), in order of s. It makes the bed as far as `s1` first. */
export function riverReachesIn(v: Valley, s0: number, s1: number): RiverReach[] {
  const sh = v.sb + v.le;
  riverReady(v, s1);
  const book = v.river;
  const out: RiverReach[] = [];
  let lo = sh;
  for (let n = 0; n < book.extS.length; n++) {
    const hi = sh + riverIndexOf(v, book.extS[n] as number) * RIVER_LATTICE;
    if (hi >= s0 && lo <= s1) {
      riverReady(v, 0.5 * (lo + hi));
      riverReachInto(v, 0.5 * (lo + hi));
      out.push({ n: REACH.n, kind: REACH.kind, lo, hi, dS: REACH.dS, dB: REACH.dB, qS: REACH.qS, qB: REACH.qB });
    }
    lo = hi;
    if (lo > s1) break;
  }
  return out;
}

/**
 * How far from the axis, at `s` short of the river's cut (`RIVER_CUT_FROM` before the head of tide), any part of the stage can act: the widest of the body's floor and sides (at the nominal half-width, which the
 * bank's wander only narrows), the dredged channel at the widest its bank's wander makes it, the estuary's basin and its run once the estuary opens, and the mouth's low forms. A point at or beyond it is untouched
 * by every one of them: it is a bound, never less than the real reach, so the stage's answer is false there exactly as the whole stage's is.
 */
let earlyExits = true;
/** Turns the early exits (`reachAt` and the pad's and the road's band of z) on or off (on by default) and answers whether they are on. Off, every point goes through the whole stage; the answer is the same either way, to the bit. For the tests. */
export function valleyEarlyExits(on: boolean): boolean {
  earlyExits = on;
  return earlyExits;
}

function reachAt(v: Valley, s: number): number {
  const sigma = s - v.sb;
  let reach = MOUTH_FORMS_REACH;
  const chan = CHANNEL_REACH * (1 + BANK_CHANNEL);
  if (chan > reach) reach = chan;
  if (sigma > NARROWS_HALF) {
    const basin = (1 + BANK_BASIN) * v.web + BASIN_RUN;
    if (basin > reach) reach = basin;
  }
  if (s > v.sb - BODY_FROM) {
    smootherstepInto(NARROWS_HALF, NARROWS_HALF + OPEN_LEN, sigma);
    const wf = WF_N + (v.wfe - WF_N) * STEP.v;
    smootherstepInto(0, SIDE_RISE, s);
    const body = wf + (WS_BASE + WS_PER_WF * wf) * (SIDE_SEA + (1 - SIDE_SEA) * STEP.v);
    if (body > reach) reach = body;
  }
  return reach + 0.01;
}

/**
 * An upper bound of `reachAt` at every `s` up to `NARROWS_HALF` m inland of the highway (no basin, the floor's weight along the axis still 0, so its half-width is the narrows'), with a
 * little to spare. It is a number, not a function of `s`: a point farther from the axis than this is untouched along the whole narrows, and the sample that stands there asks nothing more.
 */
const REACH_NARROWS = Math.max(MOUTH_FORMS_REACH, CHANNEL_REACH * (1 + BANK_CHANNEL), WF_N + WS_BASE + WS_PER_WF * WF_N) + 1;

/**
 * The place `valleyQuiet` answers for, made once a valley, when first asked: the stretch of `s` where every one of the sample's valley stages is out by a test of `s` and `z` alone (the stage's narrows bound, the pad's and the road's band
 * of z, the grade's bump and the fill's window), and the hull of the z each of them leaves open. Each bound is the very number the stage tests against, so that outside the hull the answers are the stages' own.
 */
function quietBoundsOf(v: Valley): void {
  const span = v.span;
  if (span === null) {
    v.quietS = -Infinity;
    v.quietZ0 = 0;
    v.quietZ1 = 0;
    return;
  }
  if (v.padBandLo === null) padWindowOf(v);
  const s0 = (v.side > 0 ? span.xB : span.xA) - v.cx;
  let sMax = Math.min(v.sb + NARROWS_HALF, s0 + PAD_WINDOW_S, v.sb + v.le - RIVER_CUT_FROM - 1);
  if (v.wobble !== 0 && v.calm < sMax) sMax = v.calm;
  v.quietZ0 = Math.min(v.Z - REACH_NARROWS, v.padZ0, span.zA - GRADE_BUMP_REACH) - 1;
  v.quietZ1 = Math.max(v.Z + REACH_NARROWS, v.padZ1, span.zB + GRADE_BUMP_REACH) + 1;
  v.quietS = sMax;
}

/**
 * Whether the whole of the valley's part of a sample (its stage, the pad, the grade's raise, the bridge's fill, the road inland) certainly leaves (x, z) alone, by two comparisons: along the coast highway's narrows and short of the road
 * inland's start window, outside the band of z any of them can reach. Nearly every point of the highway inside a valley's reach is, and the sample then goes on as the coast's own, as if no valley reached it. Where it answers false
 * the stages decide each for itself. Off with the early exits (`valleyEarlyExits`), which it is one of.
 */
export function valleyQuiet(v: Valley, x: number, z: number): boolean {
  if (!earlyExits) return false;
  if (Number.isNaN(v.quietS)) quietBoundsOf(v);
  return x - v.cx < v.quietS && (z < v.quietZ0 || z > v.quietZ1);
}

/**
 * Whether the valley's stage (`valleyStageInto`) certainly answers false at (x, z) and touches nothing, found without the stage's own work: no frame table slot, no register. It is the stage's own first exits, in the same order
 * and with the same numbers, where the axis is a number held (`s` within `calm` of the coast line, or no wobble) and the river's bed is not yet read (`s` short of `RIVER_CUT_FROM` before the head of tide): a sample
 * far from the valley's footprint (nearly every point of a coast highway inside a valley's reach, which is wider than the valley is at the highway) asks it, and the answer false sends it down the coast's own way.
 * Where it answers false the stage may still answer false (the axis is wobbling, the point is inside the bound): the stage then decides, so that the answer is the stage's to the bit.
 */
export function valleyMisses(v: Valley, x: number, z: number): boolean {
  const s = x - v.cx;
  if (s <= -CHANNEL_SEA) return true;
  if (!earlyExits || s >= v.sb + v.le - RIVER_CUT_FROM || (s > v.calm && v.wobble !== 0)) return false;
  const vv = z - v.Z;
  const av = vv < 0 ? -vv : vv;
  if (av >= WF_MAX + WS_MAX) return true;
  if (s - v.sb <= NARROWS_HALF) {
    if (av >= REACH_NARROWS) return true;
  }
  // `reachAt` is never under the dredged channel's reach: inside it the stage goes on.
  if (av < CHANNEL_REACH) return false;
  const reach = reachAt(v, s);
  // The stage asks the same number if it goes on.
  MISSED.v = v;
  MISSED.s = s;
  MISSED.reach = reach;
  return av >= reach;
}
const MISSED = { v: null as Valley | null, s: NaN, reach: 0 };

/**
 * The valley's stage of the sample: the ground (`bh`, `bdx`, `bdz`, the coast's with the beach's relief and before the place's own shape)
 * with the valley laid over it, at (x, z), whose own coast distance is `d` (and `dDz` its slope in z). Returns false, writing nothing,
 * where the valley does not reach the point; true after leaving the ground in `VALLEYED`.
 *
 * The floor's body is `h = w * floor + (1 - w) * ground`, `w` the product of three quintic windows: along the axis (the narrows and
 * inland of them), across it (`1` within the floor's half-width, `0` beyond its sides) and in the point's own coast distance (so the
 * floor never raises the sea bed, whatever the coast's warp does to the real coast line). The floor is the profile's height, a twentieth
 * of the ground it replaces (soft-capped at 3 m), a fall toward the river, and relief of its own that is shut where the estuary's water
 * is. Then three carves: the dredged channel through the beach and the estuary, the basin of the estuary, and above the head of tide the
 * river's own cut; then the mouth's low forms, a bar and a spit. Each bank wanders by its own noise along the valley (`BANK`): the floor's half-width, the
 * channel's reach and flat and the basin's half-width are scaled by the noise of the side the point is on, which is all a point needs of it. Every derivative is exact.
 */
export function valleyInto(v: Valley, x: number, z: number, d: number, dDz: number, bh: number, bdx: number, bdz: number): boolean {
  return valleyStageInto(v, x, z, d, dDz, bh, bdx, bdz, null);
}

/**
 * Where `valleyLazyInto` takes the ground it replaces from, when it needs it: the caller's `ask` writes it here (`h`, `dx`, `dz`), and `have` says it has been asked for since the call began.
 */
export const GROUND_IN = { h: 0, dx: 0, dz: 0, have: false };

/**
 * `valleyInto` for a caller that has not made the ground yet: the stage asks for it (`ask`, once, which leaves it in `GROUND_IN`) only where the result needs it, and leaves `GROUND_IN.have` false where
 * it did not. On the flat floor (the floor's weight 1 in every window, so no share of the ground before the valley is kept: `RELIEF_FADE_FROM`) and from there through the estuary's water, the river's cut and the road's
 * bench, the result is the valley's own and the ground is never asked: the mountain field is not evaluated. Where it returns false, or true with `GROUND_IN.have` false, the caller makes the ground itself
 * if it needs it. The answer is the same, to the bit, as `valleyInto`'s with the ground given.
 */
export function valleyLazyInto(v: Valley, x: number, z: number, d: number, dDz: number, ask: () => void): boolean {
  GROUND_IN.have = false;
  return valleyStageInto(v, x, z, d, dDz, 0, 0, 0, ask);
}

function valleyStageInto(v: Valley, x: number, z: number, d: number, dDz: number, bh: number, bdx: number, bdz: number, ask: (() => void) | null): boolean {
  const s = x - v.cx;
  if (s <= -CHANNEL_SEA) return false;
  // The river's bed is made before any register is read: its lattice's work writes `PRO`, `STEP`, `POS` and `NOISE`.
  riverReady(v, s);
  axisAt(v, s);
  const aD = AXIS.aD;
  const vv = z - AXIS.a;
  const av = vv < 0 ? -vv : vv;
  if (av >= WF_MAX + WS_MAX) return false;
  // Short of the river's cut, how far from the axis anything of the valley reaches at this `s` is two windows and a few constants (no noise, no floor height, no banks): beyond it the stage touches nothing.
  if (earlyExits && s < v.sb + v.le - RIVER_CUT_FROM && av >= (MISSED.v === v && MISSED.s === s ? MISSED.reach : reachAt(v, s))) return false;
  const sg = vv < 0 ? -1 : 1;
  // d|v|/dx = -sg * a', d|v|/dz = sg.
  const avDx = -sg * aD;

  profileAt(v, s);
  const ws = PRO.ws;
  const wsD = PRO.wsD;
  const fl = PRO.fl;
  const flD = PRO.flD;
  const wS = PRO.wS;
  const wSD = PRO.wSD;
  const basin = PRO.wBasin;
  const basinD = PRO.wBasinD;
  const chan = PRO.wChan;
  const chanD = PRO.wChanD;

  // The banks' wander on this side, each noise made once and only where something reads it: the channel's and the basin's within `BANK_NEAR` of the axis (beyond it
  // the basin's relief has returned whatever its half-width), the floor's wherever the floor can be.
  let kc = 1;
  let kcD = 0;
  let wb = PRO.wb;
  let wbD = PRO.wbD;
  if ((chan > 0 || basin > 0) && av < BANK_NEAR) {
    channelBankAt(v, s, sg, PRO.hw, PRO.hwD);
    kc = BANK.kc;
    kcD = BANK.kcD;
    wbD = PRO.wbD * BANK.kb + PRO.wb * BANK.kbD;
    wb = PRO.wb * BANK.kb;
  }
  let wf = PRO.wf;
  let wfD = PRO.wfD;
  if (wS > 0) {
    floorBankAt(v, s, sg);
    wfD = PRO.wfD * BANK.kf + PRO.wf * BANK.kfD;
    wf = PRO.wf * BANK.kf;
  }

  // The river's cut, whose shape the floor's relief gives way to: the carve begins `RIVER_CUT_FROM` m short of the head of tide and is whole from `RIVER_CUT_WHOLE` m short of it.
  smootherstepInto(v.sb + v.le - RIVER_CUT_FROM, v.sb + v.le - RIVER_CUT_WHOLE, s);
  const wcut = STEP.v;
  const wcutD = STEP.d;
  let riverOn = false;
  let rk = 1;
  let rkX = 0;
  let rkZ = 0;
  if (wcut > 0 && av < RIVER_WANDER * PRO.wf + RIVER_REACH_MAX + RIVER_HOLD_EXTRA) {
    riverShapeInto(v, s, vv, aD, x, z);
    riverOn = true;
    // The relief gives way as the carve comes in.
    rk = 1 - wcut * (1 - SHAPE.rk);
    rkX = -wcutD * (1 - SHAPE.rk) + wcut * SHAPE.rkX;
    rkZ = wcut * SHAPE.rkZ;
  }

  let touched = false;

  // The window in the point's own coast distance, which the body and the basin share.
  smootherstepInto(BODY_D_LO, BODY_D_HI, d);
  const wd = STEP.v;
  const wdD = STEP.d;

  // ---- The body. Where the point is inside the floor's and the sides' reach the stage answers true, even where the weight is no more than rounding
  // (w is 0 a few millimetres before the edge in a double), so that the valley's footprint is a clean edge: a bridge's span ends on it.
  const t = (av - wf) / ws;
  const inBody = t < 1 && wS > 0 && wd > 0;
  let lat = 1;
  let latT = 0;
  // The flat floor: every window saturated, so that the weight is exactly 1 with every partial 0, and the kept share of the ground has faded out: nothing of the ground before the valley is read.
  let flat = false;
  if (inBody) {
    smootherstepInto(0, 1, t);
    lat = 1 - STEP.v;
    latT = -STEP.d;
    flat = ask !== null && wS === 1 && wd === 1 && lat === 1 && s >= v.sb + v.le + RELIEF_FADE_S1;
  }
  if (!flat && ask !== null) {
    ask();
    GROUND_IN.have = true;
    bh = GROUND_IN.h;
    bdx = GROUND_IN.dx;
    bdz = GROUND_IN.dz;
  }
  RUN.h = bh;
  RUN.dx = bdx;
  RUN.dz = bdz;
  if (inBody) {
    const tDx = (avDx - wfD) / ws - (t * wsD) / ws;
    const tDz = sg / ws;
    const latX = latT * tDx;
    const latZ = latT * tDz;
    const w = wS * wd * lat;
    const wX = wSD * wd * lat + wS * wdD * lat + wS * wd * latX;
    const wZ = wS * wdD * dDz * lat + wS * wd * latZ;
    // A share of the ground the floor replaces, soft-capped, that fades out over the side's inner part (`RELIEF_FADE_FROM`): none on the flat floor.
    smootherstepInto(RELIEF_FADE_FROM, 1, lat);
    const fadeIn = STEP.v;
    const fadeInD = STEP.d;
    smootherstepInto(v.sb + v.le, v.sb + v.le + RELIEF_FADE_S1, s);
    const fadeUp = STEP.v;
    const fade = 1 - fadeUp * fadeIn;
    const fadeX = -(STEP.d * fadeIn + fadeUp * fadeInD * latX);
    const fadeZ = -(fadeUp * fadeInD * latZ);
    let rel = 0;
    let relX = 0;
    let relZ = 0;
    if (fade > 0) {
      const y = (bh - fl) / RELIEF_SCALE;
      const q = 1 + y * y;
      const sq = Math.sqrt(q);
      const raw = (RELIEF_CAP * y) / sq;
      const relY = RELIEF_CAP / (q * sq);
      rel = fade * raw;
      relX = fade * ((relY * (bdx - flD)) / RELIEF_SCALE) + fadeX * raw;
      relZ = fade * ((relY * bdz) / RELIEF_SCALE) + fadeZ * raw;
    }
    // The relief comes back from RELIEF_RETURN m outside the estuary's water: keep = 1 - basin * (1 - back).
    smootherstepInto(wb, wb + RELIEF_RETURN, av);
    const back = STEP.v;
    const keep0 = 1 - basin * (1 - back);
    const keep = keep0 * rk;
    const keepX = (-basinD * (1 - back) + basin * STEP.d * (avDx - wbD)) * rk + keep0 * rkX;
    const keepZ = basin * STEP.d * sg * rk + keep0 * rkZ;
    let own = 0;
    let ownX = 0;
    let ownZ = 0;
    if (keep > 0) {
      fbm2dInto(x / RELIEF_WAVELENGTH, z / RELIEF_WAVELENGTH, v.salt ^ SALT_RELIEF, RELIEF_OCTAVES);
      own = RELIEF_AMP * NOISE.v;
      ownX = (RELIEF_AMP * NOISE.dx) / RELIEF_WAVELENGTH;
      ownZ = (RELIEF_AMP * NOISE.dz) / RELIEF_WAVELENGTH;
    }
    // The fall toward the river: soft |v| so that the axis has no crease.
    const cfRoot = Math.sqrt(vv * vv + CROSSFALL_SOFT * CROSSFALL_SOFT);
    const fall = CROSSFALL * (cfRoot - CROSSFALL_SOFT);
    const fallV = (CROSSFALL * vv) / cfRoot;
    const sum = rel + own;
    const gv = fl + keep * sum + fall;
    const gvX = flD + keepX * sum + keep * (relX + ownX) - fallV * aD;
    const gvZ = keepZ * sum + keep * (relZ + ownZ) + fallV;
    if (flat) {
      RUN.h = gv;
      RUN.dx = gvX;
      RUN.dz = gvZ;
    } else {
      const gap = gv - bh;
      RUN.h = w * gv + (1 - w) * bh;
      RUN.dx = w * gvX + (1 - w) * bdx + wX * gap;
      RUN.dz = w * gvZ + (1 - w) * bdz + wZ * gap;
    }
    touched = true;
  }

  // ---- The dredged channel: through the beach and the estuary, 7 m under the sea, the reach and the flat bed scaled by the bank's wander (`kc`): scaling `av` by it
  // instead keeps the window's edges where they were in the scaled coordinate, `q`.
  if (chan > 0 && av < CHANNEL_REACH * kc) {
    const q = av / kc;
    const qDx = (avDx - q * kcD) / kc;
    smootherstepInto(CHANNEL_FLAT, CHANNEL_REACH, q);
    const m = (1 - STEP.v) * chan;
    if (m > 0) {
      carve(m, -STEP.d * qDx * chan + (1 - STEP.v) * chanD, (-STEP.d * sg * chan) / kc, CHANNEL_DEPTH, 0, 0);
      touched = true;
    }
  }

  // ---- The estuary's basin: its bed 5 m under the sea, where the point is land by the coast's own reckoning.
  if (basin > 0 && wd > 0 && av < wb + BASIN_RUN) {
    smootherstepInto(wb, wb + BASIN_RUN, av);
    const edge = 1 - STEP.v;
    const edgeD = -STEP.d;
    const m = basin * wd * edge;
    if (m > 0) {
      carve(
        m,
        basinD * wd * edge + basin * wdD * edge + basin * wd * edgeD * (avDx - wbD),
        basin * wdD * dDz * edge + basin * wd * edgeD * sg,
        BASIN_DEPTH, 0, 0,
      );
      touched = true;
    }
  }

  // ---- The river above the head of tide: the ground is carved down to the river's own bed (`riverBedInto`), wandering across the floor, its bed and banks drawn by the bend. The carve never raises
  // the ground, so inside the estuary's basin it does nothing, and the bar on the inside of a bend is laid over it.
  if (riverOn) {
    const tau = SHAPE.tau;
    if (tau < 1) {
      const tauDx = SHAPE.tauDx;
      const tauDz = SHAPE.tauDz;
      const inner = SHAPE.inner;
      const innerD = SHAPE.innerD;
      smootherstepInto(0, 1, tau);
      const m = wcut * (1 - STEP.v);
      const mx = wcutD * (1 - STEP.v) - wcut * STEP.d * tauDx;
      const mz = -wcut * STEP.d * tauDz;
      // The bed's riffles and pools are laid over its level.
      riverFormInto(v, s);
      carve(m, mx, mz, SHAPE.b + FORM.bf - SHAPE.slot, SHAPE.bD + FORM.bfDx - SHAPE.slotD, FORM.bfDz);
      // The gravel bar on the inside of a bend: a bump across the bank's run, as high as the bend is full.
      const p = (tau - RIVER_BAR_AT) / RIVER_BAR_HALF;
      const ap = p < 0 ? -p : p;
      smootherstepInto(0, 1, ap);
      const g = 1 - STEP.v;
      const gT = ((p < 0 ? STEP.d : -STEP.d) / RIVER_BAR_HALF);
      const amp = PRO.wRiver * RIVER_BAR_HEIGHT * inner;
      const ampD = RIVER_BAR_HEIGHT * (PRO.wRiverD * inner + PRO.wRiver * innerD);
      RUN.dx = RUN.dx + ampD * g + amp * gT * tauDx;
      RUN.dz = RUN.dz + amp * gT * tauDz;
      RUN.h = RUN.h + amp * g;
      touched = true;
    }
  }

  // ---- The mouth's low forms, additive on the ground and under the coast distance's window (so that none raises the sea bed): on the bar's side a shoal inside the
  // narrows, on the other a spit at the beach. A point is on one side only, so it is asked for one of them.
  if (wd > 0) {
    let amp = 0;
    let sAt = 0;
    let sHalf = 0;
    let aAt = 0;
    let aHalf = 0;
    if (sg === v.bar) {
      sAt = v.sb + BAR_FROM + 0.5 * BAR_LEN;
      sHalf = 0.5 * BAR_LEN;
      aAt = BAR_ACROSS;
      aHalf = BAR_ACROSS_HALF;
      amp = BAR_HEIGHT;
    } else {
      sAt = SPIT_AT;
      sHalf = SPIT_HALF;
      aAt = SPIT_ACROSS;
      aHalf = SPIT_ACROSS_HALF;
      amp = SPIT_HEIGHT;
    }
    const sOff = s - sAt;
    if ((sOff < 0 ? -sOff : sOff) < sHalf && av < aAt + aHalf && av > aAt - aHalf) {
      bumpInto(s, sAt, sHalf);
      const bs = BUMP.v;
      const bsD = BUMP.d;
      bumpInto(av, aAt, aHalf);
      const ba = BUMP.v;
      const baD = BUMP.d;
      const form = amp * bs * ba;
      RUN.h = RUN.h + form * wd;
      RUN.dx = RUN.dx + amp * (bsD * ba + bs * baD * avDx) * wd + form * wdD;
      RUN.dz = RUN.dz + amp * bs * baD * sg * wd + form * wdD * dDz;
      touched = true;
    }
  }

  if (!touched) return false;
  VALLEYED.h = RUN.h;
  VALLEYED.dx = RUN.dx;
  VALLEYED.dz = RUN.dz;
  return true;
}


// ---- What a valley looks like and grows ----------------------------------------------------------
/**
 * Where `lookInto` leaves what the paint and the masks ask of a point: `floor` the floor's body weight (the ground's own window, 1 on the floor and 0 beyond the sides), `cut` how much of the
 * river's cut is here (1 in its bed, 0 at the top of its banks), `bar` the gravel bar's share, `core` the share toward the bed's centre, `top` the metres to the top of the bank (negative inside the cut,
 * `Infinity` where no river is), and `river` the river's window; `ao` the point's distance from the river's centre line and `water` the water's half-width there (the bed's half-width and `RIVER_WATER_TAU` of the bank's run: where the paint of a river too far to resolve is a strip; `Infinity` and 0 where no river is); `level` the river's water level at the point's `s` (m over the sea; `-Infinity` where no river is, so that the ground's height over it is
 * `Infinity` and nothing there is wet) and `inner` the share of the bend this side is the inside of (the bar's side). Read at once.
 */
export const LOOK = { floor: 0, cut: 0, bar: 0, core: 0, top: Infinity, river: 0, level: -Infinity, inner: 0, ao: Infinity, water: 0 };
/** How many times `lookInto` has written `LOOK`: a caller that keeps an answer knows by it that nobody has written it since. */
export const LOOK_STAMP = { n: 0 };

/**
 * What the valley of `v` is, at (x, z) whose own coast distance is `d`: the same arithmetic as the ground's body window and the river's cut, without their derivatives. Returns false, writing
 * nothing, where the valley does not reach the point. No register of the coast is read.
 */
export function lookInto(v: Valley, x: number, z: number, d: number): boolean {
  LOOK_STAMP.n++;
  const s = x - v.cx;
  if (s <= -CHANNEL_SEA) return false;
  riverReady(v, s);
  axisAt(v, s);
  const aD = AXIS.aD;
  const vv = z - AXIS.a;
  const av = vv < 0 ? -vv : vv;
  if (av >= WF_MAX + WS_MAX) return false;
  const sg = vv < 0 ? -1 : 1;
  profileAt(v, s);
  const river = PRO.wRiver;
  let wf = PRO.wf;
  if (PRO.wS > 0) {
    floorBankAt(v, s, sg);
    wf = PRO.wf * BANK.kf;
  }
  const t = (av - wf) / PRO.ws;
  let floor = 0;
  if (t < 1 && PRO.wS > 0) {
    smootherstepInto(BODY_D_LO, BODY_D_HI, d);
    const wd = STEP.v;
    smootherstepInto(0, 1, t);
    floor = PRO.wS * wd * (1 - STEP.v);
  }
  LOOK.floor = floor;
  LOOK.river = river;
  LOOK.cut = 0;
  LOOK.bar = 0;
  LOOK.core = 0;
  LOOK.top = Infinity;
  LOOK.level = -Infinity;
  LOOK.inner = 0;
  LOOK.ao = Infinity;
  LOOK.water = 0;
  smootherstepInto(v.sb + v.le - RIVER_CUT_FROM, v.sb + v.le - RIVER_CUT_WHOLE, s);
  const wcut = STEP.v;
  if (wcut > 0 && av < RIVER_WANDER * PRO.wf + RIVER_REACH_MAX + RIVER_HOLD_EXTRA) {
    riverShapeInto(v, s, vv, aD, x, z);
    const tau = SHAPE.tau;
    LOOK.top = SHAPE.ao - SHAPE.hw - SHAPE.run;
    // The water's level at this `s`, which `riverShapeInto` has just made (`riverLevelInto`): the paint and the growth read the ground's height against it, not slope or height over the sea.
    LOOK.level = LEVEL.l;
    LOOK.inner = SHAPE.inner;
    LOOK.ao = SHAPE.ao;
    LOOK.water = SHAPE.hw + RIVER_WATER_TAU * SHAPE.run;
    if (tau < 1) {
      const inner = SHAPE.inner;
      const ao = SHAPE.ao;
      const hw = SHAPE.hw;
      smootherstepInto(0, 1, tau);
      LOOK.cut = wcut * (1 - STEP.v);
      const p = (tau - RIVER_BAR_AT) / RIVER_BAR_HALF;
      smootherstepInto(0, 1, p < 0 ? -p : p);
      LOOK.bar = river * inner * (1 - STEP.v);
      smootherstepInto(0, 1, ao / (LOOK_CORE * hw));
      LOOK.core = wcut * (1 - STEP.v);
    }
  }
  return true;
}

/**
 * `valueNoise2` (`field.ts`), with the four corners of the lattice cell last read for each of the mask's noises kept: the points a clutter job asks are 3 to 48 m apart and the noises' wavelengths are 17 to 380 m, so
 * nearly every ask is in the cell of the one before and takes its four hashes from here. The arithmetic is `valueNoise2`'s, term for term, so the answer is the same to the bit (`valleyMask.test.ts`).
 */
const VN_SLOTS = 8;
const VN_KEY = new Float64Array(VN_SLOTS * 3).fill(NaN);
const VN_CORNERS = new Float64Array(VN_SLOTS * 4);
export function noiseAt(slot: number, x: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const u0 = x - xi;
  const v0 = z - zi;
  const u = u0 * u0 * (3 - 2 * u0);
  const v = v0 * v0 * (3 - 2 * v0);
  const k = slot * 3;
  const c = slot * 4;
  if (VN_KEY[k] !== xi || VN_KEY[k + 1] !== zi || VN_KEY[k + 2] !== seed) {
    VN_CORNERS[c] = hash2(xi, zi, seed);
    VN_CORNERS[c + 1] = hash2(xi + 1, zi, seed);
    VN_CORNERS[c + 2] = hash2(xi, zi + 1, seed);
    VN_CORNERS[c + 3] = hash2(xi + 1, zi + 1, seed);
    VN_KEY[k] = xi;
    VN_KEY[k + 1] = zi;
    VN_KEY[k + 2] = seed;
  }
  const a = VN_CORNERS[c] as number;
  const b = VN_CORNERS[c + 1] as number;
  const cc = VN_CORNERS[c + 2] as number;
  const d = VN_CORNERS[c + 3] as number;
  const top = a + (b - a) * u;
  const bot = cc + (d - cc) * u;
  return top + (bot - top) * v;
}

/** The point `lookMaskInto` last answered, with `LOOK_STAMP` as it stood: the shore's strip, the alder's band and the feature mask each ask it of one place, one after another, and the last answer is still in `LOOK_MASK`. */
const MASKED = { seed: NaN, x: NaN, z: NaN, h: NaN, stamp: -1 };

/** Where `lookMaskInto` leaves the valley's share of the feature mask and the strip's weight, and the alder band. Read at once. */
export const LOOK_MASK = { tree: 1, clutter: 1, bare: 0, alder: 0, strip: 0, drift: 0, boulder: 0 };

/**
 * What the valley does to the trees and the ground cover and the shore strip at (x, z), from `look` (`LOOK`, read just now) and the ground's own height `h`:
 * - `strip`: the weight of the lift (`LOOK_LIFT`) the shore's rules read, the floor's (so that flats and floors are soil and grass and may carry trees), less the estuary's margin under
 *   about a metre over the sea, which stays wet sand with an edge drawn by a noise on the height;
 * - `tree` and `clutter`: the share of the wood and the ground cover that grows: none in the river's cut, the strip of alder beside its banks (broken), and on the floor pasture, brush or the wood's own
 *   by a slow noise, the wood's edge an irregular threshold on the floor's weight (tongues and bays), a few lone trees left in the pasture;
 * - `bare`: 0 (the cut is not the pale bare floor: the paint makes it stones);
 * - `alder`: the strip's share, which the alder habitat reads.
 */
export function lookMaskInto(seed: number, x: number, z: number, h: number): void {
  if (MASKED.seed === seed && MASKED.x === x && MASKED.z === z && MASKED.h === h && MASKED.stamp === LOOK_STAMP.n) return;
  MASKED.seed = seed;
  MASKED.x = x;
  MASKED.z = z;
  MASKED.h = h;
  MASKED.stamp = LOOK_STAMP.n;
  const floor = LOOK.floor;
  LOOK_MASK.tree = 1;
  LOOK_MASK.clutter = 1;
  LOOK_MASK.bare = 0;
  LOOK_MASK.alder = 0;
  LOOK_MASK.strip = 0;
  LOOK_MASK.drift = 0;
  LOOK_MASK.boulder = 0;
  if (floor <= 0 && LOOK.cut <= 0 && LOOK.top >= LOOK_ALDER) return;
  const salt = seed ^ SALT_LOOK;
  // The strip: the floor's weight over a wet margin whose edge is not a contour.
  let strip = 0;
  if (floor > 0) {
    const edge = LOOK_MUD + LOOK_MUD_NOISE * (2 * noiseAt(0, x / LOOK_MUD_WAVELENGTH, z / LOOK_MUD_WAVELENGTH, salt) - 1);
    smootherstepInto(edge - LOOK_MUD_FADE, edge + LOOK_MUD_FADE, h);
    strip = floor * STEP.v;
  }
  LOOK_MASK.strip = strip;
  // The floor's wood: pasture, brush or the wood's own, by a slow noise; the wood's edge a threshold on the floor's weight, shifted by a noise of the tongues' size.
  let tree = 1;
  let clutter = 1;
  if (floor > 0) {
    const patch = noiseAt(1, x / LOOK_PATCH_WAVELENGTH, z / LOOK_PATCH_WAVELENGTH, salt ^ 0x51);
    smootherstepInto(LOOK_PATCH_OPEN, LOOK_PATCH_OPEN + 0.1, patch);
    const open = STEP.v;
    smootherstepInto(LOOK_PATCH_BRUSH, LOOK_PATCH_BRUSH + 0.1, patch);
    const kept = LOOK_BRUSH + (1 - LOOK_BRUSH) * (1 - STEP.v);
    const floorTree = LOOK_PASTURE + (kept - LOOK_PASTURE) * (1 - open);
    const shift = LOOK_EDGE_SHIFT * (2 * noiseAt(2, x / LOOK_EDGE_WAVELENGTH, z / LOOK_EDGE_WAVELENGTH, salt ^ 0x77) - 1);
    smootherstepInto(LOOK_EDGE_LO + shift, LOOK_EDGE_HI + shift, floor);
    tree = 1 + (floorTree - 1) * STEP.v;
    // The open floor's ground cover is the wood's floor's, not more: it is thinned as the trees are, to `LOOK_COVER_OPEN` of itself where there are none, and not at all where the wood stands.
    clutter = 1 + (LOOK_COVER_OPEN + (1 - LOOK_COVER_OPEN) * floorTree - 1) * STEP.v;
  }
  // The strip of alder beside the river's banks, broken: a share of the habitat, and the trees are let stand there.
  const top = LOOK.top;
  if (top < LOOK_ALDER) {
    smootherstepInto(-LOOK_ALDER_LIP, LOOK_ALDER_NEAR - LOOK_ALDER_LIP, top);
    const near = STEP.v;
    smootherstepInto(LOOK_ALDER - LOOK_ALDER_FADE, LOOK_ALDER, top);
    const far = 1 - STEP.v;
    const gap = noiseAt(3, x / LOOK_ALDER_WAVELENGTH, z / LOOK_ALDER_WAVELENGTH, salt ^ 0xa1);
    smootherstepInto(LOOK_ALDER_LO, LOOK_ALDER_HI, gap);
    // Not a hedge: where the gap noise is low the strip is open.
    const broken = near * far * LOOK.river * STEP.v;
    LOOK_MASK.alder = broken;
    if (broken > tree) tree = broken;
  }
  // The bank: tall rough grass and sedge, denser than the floor's, within a few metres of the bank's top (and a little way down inside the cut), broken where the pasture comes down to the water.
  const river = LOOK.river;
  if (river > 0 && top < LOOK_BANK_GRASS) {
    smootherstepInto(-LOOK_BANK_IN, 0.5, top);
    const down = STEP.v;
    smootherstepInto(LOOK_BANK_GRASS - LOOK_BANK_GRASS_FADE, LOOK_BANK_GRASS, top);
    const reach = down * (1 - STEP.v);
    if (reach > 0) {
      smootherstepInto(LOOK_BANK_GAP_LO, LOOK_BANK_GAP_HI, noiseAt(4, x / LOOK_BANK_GAP_WAVELENGTH, z / LOOK_BANK_GAP_WAVELENGTH, salt ^ 0xb3));
      // Toward the bank's own density, whatever the floor's is (thinned or not): the strip keeps its tall rough grass.
      clutter += (LOOK_BANK_BOOST - clutter) * reach * river * STEP.v;
    }
  }
  // The cut: no tree grows in it but at its lip; nothing grows under the level or in its wet band, the cover comes in over the height above it, and is thinned on a cut bank's soil and a bar's gravel.
  if (LOOK.cut > 0) {
    smootherstepInto(0, LOOK_GRAVEL_FADE, LOOK.cut);
    tree *= 1 - STEP.v;
    smootherstepInto(LOOK_WET_TOP, LOOK_WET_TOP + LOOK_OPEN, h - LOOK.level);
    let open = STEP.v;
    smootherstepInto(LOOK_SOIL_TOP, LOOK_SOIL_TOP + LOOK_SOIL_FADE, h - LOOK.level);
    open *= LOOK_SOIL_KEEP + (1 - LOOK_SOIL_KEEP) * STEP.v;
    open *= 1 - (1 - LOOK_BAR_KEEP) * LOOK.inner;
    clutter *= open;
    // A bar's dry gravel carries drift wood in jams and a boulder here and there (the clutter's own classes, their gates raised on it).
    if (LOOK.inner > 0.5) {
      smootherstepInto(LOOK_BAR_DRY, LOOK_BAR_DRY + LOOK_BAR_DRY_FADE, h - LOOK.level);
      const dry = STEP.v * LOOK.inner * LOOK.river;
      if (dry > 0) {
        smootherstepInto(LOOK_BAR_DRIFT_LO, LOOK_BAR_DRIFT_HI, noiseAt(5, x / LOOK_BAR_DRIFT_WAVELENGTH, z / LOOK_BAR_DRIFT_WAVELENGTH, salt ^ 0xd1));
        LOOK_MASK.drift = LOOK_BAR_DRIFT * dry * STEP.v;
        smootherstepInto(LOOK_BAR_BOULDER_LO, LOOK_BAR_BOULDER_HI, noiseAt(6, x / LOOK_BAR_BOULDER_WAVELENGTH, z / LOOK_BAR_BOULDER_WAVELENGTH, salt ^ 0xe7));
        LOOK_MASK.boulder = LOOK_BAR_BOULDER * dry * STEP.v;
      }
    }
  }
  // `bare` is the pale bare-floor class (a pond's shore, a peak's crest); a river's bed is dark wet stones, painted as such, and is left to the paint with nothing growing on it.
  LOOK_MASK.bare = 0;
  LOOK_MASK.tree = tree;
  LOOK_MASK.clutter = clutter;
}


// ---- The road inland --------------------------------------------------------------------------------
/** Where `stepDDInto` leaves a smootherstep with its first two derivatives. */
const STEP2 = { v: 0, d: 0, dd: 0 };

/** Quintic smootherstep from `edge0` to `edge1` with its first and second derivatives, left in `STEP2`. */
function stepDDInto(edge0: number, edge1: number, x: number): void {
  if (x <= edge0) { STEP2.v = 0; STEP2.d = 0; STEP2.dd = 0; return; }
  if (x >= edge1) { STEP2.v = 1; STEP2.d = 0; STEP2.dd = 0; return; }
  const span = edge1 - edge0;
  const t = (x - edge0) / span;
  STEP2.v = t * t * t * (t * (t * 6 - 15) + 10);
  STEP2.d = (30 * t * t * (t - 1) * (t - 1)) / span;
  STEP2.dd = (60 * t * (1 - t) * (1 - 2 * t)) / (span * span);
}

/**
 * Where `roadInto` leaves the road inland at one `s`: `zc` its centre's z with its slope `zcD` and curvature `zcDD` along the valley, `g` its grade line's height with its slope `gD`, `s0` where it leaves
 * the coast highway, `e` how far its offset and grade have eased from the highway's, and the three parts of the centre (`a` the axis, `off` its offset from it, with their slopes and curvatures).
 */
export const ROAD = { zc: 0, zcD: 0, zcDD: 0, g: 0, gD: 0, s0: 0 };

/** Where `roadExactInto` leaves the road's centre and grade at one `s`, from the functions themselves (the table's knots are made of it). */
const EXACT = { zc: 0, zcD: 0, zcDD: 0, g: 0, gD: 0, e: 0, a: 0, aD: 0, aDD: 0, off: 0, offD: 0, offDD: 0 };

/**
 * The road inland of valley `v` at `s` metres inland of the coast line, left in `ROAD` with every derivative exact, or false (writing nothing) where there is none: before the coast highway's end of the bridge
 * (the road's start) or where the valley's span is not made yet. The centre is the axis plus `side` times the offset: the floor's half-width on the road's bank (`Valley.side`) times `ROAD_OFF_K` plus `ROAD_OFF_C`,
 * eased from the offset of the span's end over `ROAD_JOIN` m; the grade is the floor's height plus `ROAD_BENCH`, eased from the highway's own at the span's end.
 *
 * It writes the registers it reads its pieces through (each re-evaluated here, with the second derivative the slope correction needs): `AXIS`'s noise (`NOISE`), `LINE`, `STEP`, `STEP2`, `PRO` (`profileInto`'s, for the floor's height) and
 * `ROAD`. It never writes `GRADE`, `VALLEYED` or `RUN`, and `PRO` and `AXIS` are rewritten at an `s` of its own: a caller that holds them reads them into locals first.
 */
function roadExactInto(v: Valley, s: number): boolean {
  const span = v.span;
  if (span === null) return false;
  const side = v.side;
  const xEnd = side > 0 ? span.xB : span.xA;
  const s0 = xEnd - v.cx;
  if (s < s0) return false;
  const zEnd = side > 0 ? span.zB : span.zA;
  const gEnd = side > 0 ? span.gradeB : span.gradeA;
  const j0 = side * (zEnd - v.Z);
  // The axis, with its second derivative.
  let a = v.Z;
  let aD = 0;
  let aDD = 0;
  if (s > v.calm && v.wobble !== 0) {
    stepDDInto(v.calm, v.calm + WOBBLE_RISE, s);
    const win = STEP2.v;
    const winD = STEP2.d;
    const winDD = STEP2.dd;
    fbm2dInto(LINE_X, s / WOBBLE_WAVELENGTH, v.salt, WOBBLE_OCTAVES);
    const n = NOISE.v;
    const n1 = NOISE.dz / WOBBLE_WAVELENGTH;
    const n2 = NOISE.dzz / (WOBBLE_WAVELENGTH * WOBBLE_WAVELENGTH);
    a = v.Z + v.wobble * win * n;
    aD = v.wobble * (winD * n + win * n1);
    aDD = v.wobble * (winDD * n + 2 * winD * n1 + win * n2);
  }
  // The floor's half-width (nominal), with its first two derivatives.
  const sigma = s - v.sb;
  const head = v.le;
  stepDDInto(NARROWS_HALF, NARROWS_HALF + OPEN_LEN, sigma);
  const wfa = WF_N + (v.wfe - WF_N) * STEP2.v;
  const wfaD = (v.wfe - WF_N) * STEP2.d;
  const wfaDD = (v.wfe - WF_N) * STEP2.dd;
  let wf = wfa;
  let wfD = wfaD;
  let wfDD = wfaDD;
  stepDDInto(head, head + WF_UP_BLEND, sigma);
  const up = STEP2.v;
  if (up > 0) {
    const upD = STEP2.d;
    const upDD = STEP2.dd;
    fbm2dInto(LINE_X, s / WF_UP_WAVELENGTH, v.salt ^ SALT_WF, WF_UP_OCTAVES);
    const wr = WF_UP_MIN + WF_UP_SPAN * (0.5 + 0.5 * NOISE.v);
    const wrD = (WF_UP_SPAN * 0.5 * NOISE.dz) / WF_UP_WAVELENGTH;
    const wrDD = (WF_UP_SPAN * 0.5 * NOISE.dzz) / (WF_UP_WAVELENGTH * WF_UP_WAVELENGTH);
    wf = wfa + up * (wr - wfa);
    wfD = wfaD * (1 - up) + upD * (wr - wfa) + up * wrD;
    wfDD = wfaDD * (1 - up) - 2 * wfaD * upD - wfa * upDD + upDD * wr + 2 * upD * wrD + up * wrDD;
  }
  // This bank's wander of it (`floorBankInto`'s, with the second derivative).
  lineFbmInto(s / BANK_FLOOR_WAVELENGTH, v.salt ^ SALT_BANK_FLOOR ^ (side > 0 ? 0x5a5a : 0xa5a5), BANK_OCTAVES);
  const u = BANK_FLOOR_GAIN * LINE.v;
  const n1 = LINE.d / BANK_FLOOR_WAVELENGTH;
  const n2 = LINE.dd / (BANK_FLOOR_WAVELENGTH * BANK_FLOOR_WAVELENGTH);
  let share = u < 0 ? -1 : 1;
  let shareD = 0;
  let shareDD = 0;
  if (u > -1 && u < 1) {
    const u2 = u * u;
    share = (u * (15 + u2 * (-10 + 3 * u2))) / 8;
    const p1 = (15 * (1 - u2) * (1 - u2)) / 8;
    const p2 = (-15 * u * (1 - u2)) / 2;
    shareD = p1 * BANK_FLOOR_GAIN * n1;
    shareDD = p2 * BANK_FLOOR_GAIN * n1 * BANK_FLOOR_GAIN * n1 + p1 * BANK_FLOOR_GAIN * n2;
  }
  const kf = 1 - BANK_FLOOR * (0.5 + 0.5 * share);
  const kfD = -BANK_FLOOR * 0.5 * shareD;
  const kfDD = -BANK_FLOOR * 0.5 * shareDD;
  const wfe = wf * kf;
  const wfeD = wfD * kf + wf * kfD;
  const wfeDD = wfDD * kf + 2 * wfD * kfD + wf * kfDD;
  // The offset, eased from the span's end.
  stepDDInto(s0, s0 + ROAD_JOIN, s);
  const e = STEP2.v;
  const eD = STEP2.d;
  const eDD = STEP2.dd;
  const far = ROAD_OFF_K * wfe + ROAD_OFF_C;
  const farD = ROAD_OFF_K * wfeD;
  const farDD = ROAD_OFF_K * wfeDD;
  const off = (1 - e) * j0 + e * far;
  const offD = eD * (far - j0) + e * farD;
  const offDD = eDD * (far - j0) + 2 * eD * farD + e * farDD;
  profileAt(v, s);
  const bench = PRO.fl + ROAD_BENCH;
  EXACT.zc = a + side * off;
  EXACT.zcD = aD + side * offD;
  EXACT.zcDD = aDD + side * offDD;
  EXACT.g = (1 - e) * gEnd + e * bench;
  EXACT.gD = eD * (bench - gEnd) + e * PRO.flD;
  EXACT.e = e;
  EXACT.a = a;
  EXACT.aD = aD;
  EXACT.aDD = aDD;
  EXACT.off = off;
  EXACT.offD = offD;
  EXACT.offDD = offDD;
  return true;
}

/** The road's table: a knot every `ROAD_KNOT` m of `s`, chunks of `ROAD_CHUNK` knots made when first asked (the centre's z, its slope and curvature, the grade and its slope at each). */
const ROAD_CHUNK = 64;
const ROAD_VALUES = 5;

/**
 * The road inland at `s`, left in `ROAD` with its derivatives exact: the quintic Hermite of the exact centre (its value, slope and curvature at the knots) and the cubic Hermite of the grade (value and slope), so that the
 * centre is C2 and the grade C1 and every derivative is the interpolant's own. A sample asks it for a few flops: the knots, which cost the noises, are made once a valley (a chunk at a time), as the span's search is.
 * Returns false where there is no road (`roadExactInto`'s). The first asks of a chunk write `PRO`, `AXIS`, `NOISE`, `LINE` and `STEP`: the road's stage is the sample's last, which reads none of them after.
 */
export function roadInto(v: Valley, s: number): boolean {
  const span = v.span;
  if (span === null) return false;
  const s0 = (v.side > 0 ? span.xB : span.xA) - v.cx;
  if (s < s0) return false;
  const f = (s - s0) / ROAD_KNOT;
  const i = Math.floor(f);
  const t = f - i;
  const c = Math.floor(i / ROAD_CHUNK);
  let chunk = v.roadTable[c];
  if (chunk === undefined) {
    chunk = new Float64Array((ROAD_CHUNK + 1) * ROAD_VALUES);
    for (let j = 0; j <= ROAD_CHUNK; j++) {
      roadExactInto(v, s0 + (c * ROAD_CHUNK + j) * ROAD_KNOT);
      const at = j * ROAD_VALUES;
      chunk[at] = EXACT.zc;
      chunk[at + 1] = EXACT.zcD;
      chunk[at + 2] = EXACT.zcDD;
      chunk[at + 3] = EXACT.g;
      chunk[at + 4] = EXACT.gD;
    }
    v.roadTable[c] = chunk;
  }
  const j = (i - c * ROAD_CHUNK) * ROAD_VALUES;
  const h = ROAD_KNOT;
  const t2 = t * t;
  const t3 = t2 * t;
  const t4 = t3 * t;
  const t5 = t4 * t;
  // Quintic Hermite basis: value, slope and curvature at 0 (h0, h1, h2) and at 1 (h3, h4, h5), and their slopes and curvatures in t.
  const h0 = 1 - 10 * t3 + 15 * t4 - 6 * t5;
  const h1 = t - 6 * t3 + 8 * t4 - 3 * t5;
  const h2 = 0.5 * t2 - 1.5 * t3 + 1.5 * t4 - 0.5 * t5;
  const h3 = 10 * t3 - 15 * t4 + 6 * t5;
  const h4 = -4 * t3 + 7 * t4 - 3 * t5;
  const h5 = 0.5 * t3 - t4 + 0.5 * t5;
  const d0 = -30 * t2 + 60 * t3 - 30 * t4;
  const d1 = 1 - 18 * t2 + 32 * t3 - 15 * t4;
  const d2 = t - 4.5 * t2 + 6 * t3 - 2.5 * t4;
  const d3 = 30 * t2 - 60 * t3 + 30 * t4;
  const d4 = -12 * t2 + 28 * t3 - 15 * t4;
  const d5 = 1.5 * t2 - 4 * t3 + 2.5 * t4;
  const e0 = -60 * t + 180 * t2 - 120 * t3;
  const e1 = -36 * t + 96 * t2 - 60 * t3;
  const e2 = 1 - 9 * t + 18 * t2 - 10 * t3;
  const e3 = 60 * t - 180 * t2 + 120 * t3;
  const e4 = -24 * t + 84 * t2 - 60 * t3;
  const e5 = 3 * t - 12 * t2 + 10 * t3;
  const z0 = chunk[j] as number;
  const z1 = (chunk[j + 1] as number) * h;
  const z2 = (chunk[j + 2] as number) * h * h;
  const y0 = chunk[j + ROAD_VALUES] as number;
  const y1 = (chunk[j + ROAD_VALUES + 1] as number) * h;
  const y2 = (chunk[j + ROAD_VALUES + 2] as number) * h * h;
  ROAD.zc = z0 * h0 + z1 * h1 + z2 * h2 + y0 * h3 + y1 * h4 + y2 * h5;
  ROAD.zcD = (z0 * d0 + z1 * d1 + z2 * d2 + y0 * d3 + y1 * d4 + y2 * d5) / h;
  ROAD.zcDD = (z0 * e0 + z1 * e1 + z2 * e2 + y0 * e3 + y1 * e4 + y2 * e5) / (h * h);
  // The grade: cubic Hermite of its value and slope.
  const g0 = chunk[j + 3] as number;
  const g1 = (chunk[j + 4] as number) * h;
  const q0 = chunk[j + ROAD_VALUES + 3] as number;
  const q1 = (chunk[j + ROAD_VALUES + 4] as number) * h;
  ROAD.g = g0 * (1 - 3 * t2 + 2 * t3) + g1 * (t - 2 * t2 + t3) + q0 * (3 * t2 - 2 * t3) + q1 * (-t2 + t3);
  ROAD.gD = (g0 * (-6 * t + 6 * t2) + g1 * (1 - 4 * t + 3 * t2) + q0 * (6 * t - 6 * t2) + q1 * (-2 * t + 3 * t2)) / h;
  ROAD.s0 = s0;
  return true;
}

/** Where `padInto` leaves the ground with the pad cut into it, and `held`, the metres of cut the depth limit left standing (0 where it did nothing). Read at once. */
export const PADDED = { h: 0, dx: 0, dz: 0, held: 0 };

/** How far past the road's start (m of `s`) the pad's and the corridor's band of z (`padWindowOf`) is asked: the pad reaches `PAD_REACH` m from the highway, which the coast's own wander moves about the valley's mouth. */
const PAD_WINDOW_S = 600;
/** The width (m of `s`) of the pad's band of z's buckets. */
const PAD_BUCKET = 32;

/**
 * The band of z, for `s` from the pad's back reach to `PAD_WINDOW_S` m past the road's start, outside which neither the pad (`far >= PAD_FADE_HI`) nor the road inland's corridor can act: the road's centre over that
 * stretch (its table's knots, the carried-back line before the start) less and plus the pad's whole reach as the slope tilts it (the perpendicular distance is the offset over the root of one plus the slope squared),
 * with a margin for what lies between the knots. Made once a valley, when first asked; a bound, so that a point outside it answers false exactly as the whole stage does.
 */
function padWindowOf(v: Valley): void {
  const span = v.span as Span;
  const s0 = (v.side > 0 ? span.xB : span.xA) - v.cx;
  roadInto(v, s0);
  const z0 = ROAD.zc;
  const m0 = ROAD.zcD;
  // The road's centre and slope every 4 m of `s` from the pad's back reach (the line carried back from the start) to the window's end.
  const back = PAD_BACK / 4;
  const n = back + PAD_WINDOW_S / 4;
  const zc = new Float64Array(n + 1);
  const mm = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const e = (i - back) * 4;
    if (e < 0) {
      zc[i] = z0 + m0 * e;
      mm[i] = m0 < 0 ? -m0 : m0;
    } else {
      roadInto(v, s0 + e);
      zc[i] = ROAD.zc;
      mm[i] = ROAD.zcD < 0 ? -ROAD.zcD : ROAD.zcD;
    }
  }
  const step = PAD_BUCKET / 4;
  const buckets = Math.floor((PAD_BACK + PAD_WINDOW_S) / PAD_BUCKET) + 1;
  const bandLo = new Float64Array(buckets);
  const bandHi = new Float64Array(buckets);
  let lo = Infinity;
  let hi = -Infinity;
  let slope = 0;
  for (let b = 0; b < buckets; b++) {
    // The bucket's samples, both ends (a point of `s` in it is between two of them).
    const i0 = b * step;
    const i1 = Math.min(n, i0 + step);
    let blo = Infinity;
    let bhi = -Infinity;
    let bm = 0;
    for (let i = i0; i <= i1; i++) {
      if ((zc[i] as number) < blo) blo = zc[i] as number;
      if ((zc[i] as number) > bhi) bhi = zc[i] as number;
      if ((mm[i] as number) > bm) bm = mm[i] as number;
    }
    const tilt = 1.25 * bm + 0.05;
    const w = PAD_FADE_HI * Math.sqrt(1 + tilt * tilt) + 60;
    bandLo[b] = blo - w;
    bandHi[b] = bhi + w;
    if (blo < lo) lo = blo;
    if (bhi > hi) hi = bhi;
    if (bm > slope) slope = bm;
  }
  const tilt = 1.25 * slope + 0.05;
  const w = PAD_FADE_HI * Math.sqrt(1 + tilt * tilt) + 60;
  v.padBandLo = bandLo;
  v.padBandHi = bandHi;
  v.padZ0 = lo - w;
  v.padZ1 = hi + w;
}

/** Whether `z` is outside the band of z the pad and the road inland can reach at `s` (`s0 - PAD_BACK <= s <= s0 + PAD_WINDOW_S`, `s0` the road's start): the bucket of `s`'s own (`padWindowOf` made them). */
function padBandOutside(v: Valley, s: number, s0: number, z: number): boolean {
  const b = ((s - s0 + PAD_BACK) / PAD_BUCKET) | 0;
  return z < (v.padBandLo as Float64Array)[b]! || z > (v.padBandHi as Float64Array)[b]!;
}

/**
 * Whether `padInto` certainly answers false at (x, z) from its own first exits (no span, short of the pad's back reach, outside the band of z the road's centre and the pad's reach make), without a register or the grade: nearly every point of the highway is. Where it answers false the pad decides.
 */
export function padOutside(v: Valley, x: number, z: number): boolean {
  const span = v.span;
  if (span === null) return true;
  const s = x - v.cx;
  const s0 = (v.side > 0 ? span.xB : span.xA) - v.cx;
  if (s < s0 - PAD_BACK) return true;
  if (earlyExits && s <= s0 + PAD_WINDOW_S) {
    if (v.padBandLo === null) padWindowOf(v);
    if (padBandOutside(v, s, s0, z)) return true;
  }
  return false;
}


/**
 * The pad of the bend where the road inland leaves the coast highway, laid over the ground `(h, dx, dz)` before either road's corridor: the ground is cut down to a cone (`PAD_SLOPE` m across for each metre of
 * rise) standing on the roads' mean grade, rising from `PAD_FLAT` m out of the farther of the two roads' centre lines (a softened max of their perpendicular distances, so it is nowhere near both and
 * the pad is local to the bend by itself), and left alone where it is above the ground (a soft minimum, C2); the cut fades out between `PAD_FADE_LO` and `PAD_FADE_HI` m from the farther road, so a hill is cut and a valley's wall is not. `uH`, `uHDz` and `gH`, `gHDz` are the highway's frame and grade at `z`. The road inland's centre line
 * is carried straight back from its start for the `PAD_BACK` m before it. Returns false, writing nothing, where the ground is under the cone (or the point is out of reach); true after leaving the ground in `PADDED`.
 * Writes `ROAD` (through `roadInto`, which may make a table chunk), `POS` and `PADDED`.
 */
export function padInto(v: Valley, x: number, z: number, uH: number, uHDz: number, gH: number, gHDz: number, h: number, dx: number, dz: number): boolean {
  const span = v.span;
  if (span === null) return false;
  if (uH >= PAD_REACH || uH <= -PAD_WEST) return false;
  smootherstepInto(-PAD_WEST, -PAD_WEST + 24, uH);
  const wu = STEP.v;
  const wuX = STEP.d;
  const wuZ = STEP.d * uHDz;
  const s = x - v.cx;
  const s0 = (v.side > 0 ? span.xB : span.xA) - v.cx;
  if (s < s0 - PAD_BACK) return false;
  if (earlyExits && s <= s0 + PAD_WINDOW_S) {
    if (v.padBandLo === null) padWindowOf(v);
    if (padBandOutside(v, s, s0, z)) return false;
  }
  let zc: number;
  let m: number;
  let zcDD: number;
  let g: number;
  let gD: number;
  if (s >= s0) {
    roadInto(v, s);
    zc = ROAD.zc; m = ROAD.zcD; zcDD = ROAD.zcDD; g = ROAD.g; gD = ROAD.gD;
  } else {
    roadInto(v, s0);
    const e = s - s0;
    m = ROAD.zcD; zcDD = 0; zc = ROAD.zc + m * e; g = ROAD.g + ROAD.gD * e; gD = ROAD.gD;
  }
  const w = z - zc;
  // `far` is never under the road's own perpendicular distance, `|w| / sqrt(1 + m^2)` (less than a metre's rounding): from `PAD_FADE_HI` + 1 m of it the pad is out, found without the roots.
  if (earlyExits && w * w >= (PAD_FADE_HI + 1) * (PAD_FADE_HI + 1) * (1 + m * m)) return false;
  const q = 1 / Math.sqrt(1 + m * m);
  const uI = w * q;
  const uIDx = -m * q - w * m * zcDD * q * q * q;
  const dH = Math.sqrt(uH * uH + 1);
  const dHx = uH / dH;
  const dHz = (uH * uHDz) / dH;
  const dI = Math.sqrt(uI * uI + 1);
  const dIx = (uI * uIDx) / dI;
  const dIz = (uI * q) / dI;
  const diff = dH - dI;
  const sq = Math.sqrt(diff * diff + PAD_SOFT * PAD_SOFT);
  const far = 0.5 * (dH + dI + sq);
  const farX = 0.5 * (dHx + dIx + (diff * (dHx - dIx)) / sq);
  const farZ = 0.5 * (dHz + dIz + (diff * (dHz - dIz)) / sq);
  if (far >= PAD_FADE_HI) return false;
  smootherstepInto(PAD_FADE_LO, PAD_FADE_HI, far);
  const wt0 = 1 - STEP.v;
  const wt = wt0 * wu;
  const wtX = -STEP.d * farX * wu + wt0 * wuX;
  const wtZ = -STEP.d * farZ * wu + wt0 * wuZ;
  smoothPosInto(far - PAD_FLAT, PAD_SOFT_Q);
  const cap = 0.5 * (gH + g) + POS.v / PAD_SLOPE;
  const capX = 0.5 * gD + (POS.d * farX) / PAD_SLOPE;
  const capZ = 0.5 * gHDz + (POS.d * farZ) / PAD_SLOPE;
  smoothPosInto(h - cap, PAD_SOFT_H);
  if (POS.v === 0) return false;
  const cut0 = POS.v;
  const cutD = POS.d;
  // The cut is held to `PAD_CUT_MAX` by a soft minimum, `cut0 - pos(cut0 - max)`: its slope through the cut is `1 - pos'`.
  smoothPosInto(cut0 - PAD_CUT_MAX, PAD_CUT_SOFT);
  const cut = cut0 - POS.v;
  const keep = cutD * (1 - POS.d);
  PADDED.held = POS.v;
  PADDED.h = h - wt * cut;
  PADDED.dx = dx - wt * keep * (dx - capX) - cut * wtX;
  PADDED.dz = dz - wt * keep * (dz - capZ) - cut * wtZ;
  return true;
}

/** Where `roadStageInto` leaves the ground with the road inland cut into it. Read at once. */
export const ROADED = { h: 0, dx: 0, dz: 0 };

/**
 * The road inland's stage of the sample, the last: its corridor (the coast highway's own cut and fill, across the valley) laid over the ground `(bh, bdx, bdz)` the rest of the sample made, at (x, z).
 * The offset is the perpendicular one (`u2 / sqrt(1 + zc'^2)`, with `u2 = z - zc`), exact in both partials; the earthworks come in over `ROAD_START_FADE` m from the highway's end of the span.
 * Returns false, writing nothing, where the road does not reach the point; true after leaving the ground in `ROADED`.
 */
export function roadStageInto(v: Valley, x: number, z: number, bh: number, bdx: number, bdz: number): boolean {
  const s = x - v.cx;
  if (v.span === null) return false;
  const s0 = (v.side > 0 ? v.span.xB : v.span.xA) - v.cx;
  if (s < s0) return false;
  if (earlyExits && s <= s0 + PAD_WINDOW_S) {
    if (v.padBandLo === null) padWindowOf(v);
    if (padBandOutside(v, s, s0, z)) return false;
  }
  if (!roadInto(v, s)) return false;
  const m = ROAD.zcD;
  const u2 = z - ROAD.zc;
  const q = 1 / Math.sqrt(1 + m * m);
  const u = u2 * q;
  if ((u < 0 ? -u : u) >= ROAD_CORRIDOR_HALF) return false;
  const uDx = -m * q - u2 * m * ROAD.zcDD * q * q * q;
  if (!corridorAcrossInto(u, uDx, q, ROAD.g, ROAD.gD, 0, bh, bdx, bdz)) return false;
  stepDDInto(s0, s0 + ROAD_START_FADE, s);
  const ww = STEP2.v;
  if (ww === 0) return false;
  ROADED.h = bh + ww * (CORRIDOR.h - bh);
  ROADED.dx = bdx + ww * (CORRIDOR.dx - bdx) + STEP2.d * (CORRIDOR.h - bh);
  ROADED.dz = bdz + ww * (CORRIDOR.dz - bdz);
  return true;
}


// ---- The bridge --------------------------------------------------------------
/**
 * Where the valley's bridge begins and ends, from the ground along the coast highway: `heightAt(z)` is that ground (the valley laid over the
 * coast's, before the highway's own earthworks), or infinity where the valley does not reach. Walking out from the axis each way, the first height at or over the deck less `SPAN_BELOW`
 * is where the bridge ends (found to a bisection's precision): the ground's own crossing, or the end of the valley's ground where the highway runs low beside it; where neither is found within `SPAN_SCAN` metres the span is that long.
 * The water's ends are found the same way at sea level.
 */
export function findSpan(v: Valley, heightAt: (z: number) => number): Span {
  const level = v.deck - SPAN_BELOW;
  const out = (dir: number, over: number): number => {
    let lo = 0;
    for (let t = SPAN_STEP; t <= SPAN_SCAN; t += SPAN_STEP) {
      if (heightAt(v.Z + dir * t) >= over) {
        let hi = t;
        for (let i = 0; i < SPAN_BISECT; i++) {
          const mid = 0.5 * (lo + hi);
          if (heightAt(v.Z + dir * mid) >= over) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      lo = t;
    }
    return SPAN_SCAN;
  };
  return { zA: v.Z - out(-1, level), zB: v.Z + out(1, level), wetA: v.Z - out(-1, 0), wetB: v.Z + out(1, 0), xA: 0, xB: 0, gradeA: 0, gradeB: 0 };
}

/** Where `gradeRaiseInto` leaves the grade line raised to the deck: its height and slope in z. */
export const RAISED = { h: 0, dz: 0 };

/**
 * The coast highway's grade line (`gh`, with z-slope `gdz`) raised to the deck over the valley's bridge: `g + b * (deck - g)` where the line
 * stands under it, `b` the quintic bump that is 1 over the span and falls to 0 `GRADE_BUMP_REACH` m beyond each end. Left in `RAISED`; false, writing nothing, where
 * the bump is 0 (and the line is the lattice's own, to the bit).
 */
export function gradeRaiseInto(v: Valley, z: number, gh: number, gdz: number): boolean {
  const span = v.span;
  if (span === null) return false;
  // Beyond the bump's reach of the span (the rising window 0 short of it, the falling window 1 past it) `b` is 0 and the line is the lattice's own: nearly every sample of the coast.
  if (earlyExits && (z <= span.zA - GRADE_BUMP_REACH || z >= span.zB + GRADE_BUMP_REACH)) return false;
  smootherstepInto(span.zA - GRADE_BUMP_REACH, span.zA, z);
  const rise = STEP.v;
  const riseD = STEP.d;
  smootherstepInto(span.zB, span.zB + GRADE_BUMP_REACH, z);
  const fall = STEP.v;
  const fallD = STEP.d;
  const b = rise * (1 - fall);
  if (b === 0) return false;
  const bD = riseD * (1 - fall) - rise * fallD;
  smoothPosInto(v.deck - gh, CARVE_SOFT);
  const lift = POS.v;
  const liftDh = POS.d;
  RAISED.h = gh + b * lift;
  RAISED.dz = gdz * (1 - b * liftDh) + bD * lift;
  return true;
}

/** Where `fillRemovalInto` leaves the ground under the bridge. */
export const UNFILLED = { h: 0, dx: 0, dz: 0 };

/**
 * The road's corridor over a bridge's span without its fill: `(ch, cdx, cdz)` is the ground after the corridor was cut through `(h, dx, dz)`; over the span the
 * fill (where the corridor stands above the ground) is taken away by a window in z that opens over `FILL_EDGE` m inside each end, so that the ground under the deck is the channel
 * and the cuts stay, and the corridor outside the span is whole. Left in `UNFILLED`; false, writing nothing, outside the window.
 */
export function fillRemovalInto(v: Valley, z: number, ch: number, cdx: number, cdz: number, h: number, dx: number, dz: number): boolean {
  const span = v.span;
  if (span === null) return false;
  // Short of the span's first window or past its last the weight is 0, as it is where `wr` is.
  if (earlyExits && (z <= span.zA || z >= span.zB)) return false;
  smootherstepInto(span.zA, span.zA + FILL_EDGE, z);
  const rise = STEP.v;
  const riseD = STEP.d;
  smootherstepInto(span.zB - FILL_EDGE, span.zB, z);
  const wr = rise * (1 - STEP.v);
  if (wr === 0) return false;
  const wrD = riseD * (1 - STEP.v) - rise * STEP.d;
  smoothPosInto(ch - h, CARVE_SOFT);
  const fill = POS.v;
  const fillD = POS.d;
  UNFILLED.h = ch - wr * fill;
  UNFILLED.dx = cdx - wr * fillD * (cdx - dx);
  UNFILLED.dz = cdz - wrD * fill - wr * fillD * (cdz - dz);
  return true;
}
