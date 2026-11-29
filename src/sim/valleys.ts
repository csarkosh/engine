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
import { fbm2dInto, hash3, NOISE } from "./field.js";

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
export const WF_UP_WAVELENGTH = 2600;
export const WF_UP_BLEND = 500;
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
export const PLATEAU_WAVELENGTH = 7000;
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
/** The river's channel above the head of tide: `RIVER_HALF` m of half-width at the bed, banks `RIVER_RUN` m, `RIVER_DEPTH` m under the floor, wandering by `RIVER_WANDER` of the floor's half-width across it with a noise of this wavelength. */
export const RIVER_HALF = 9;
export const RIVER_RUN = 8.8;
export const RIVER_DEPTH = 2.2;
export const RIVER_WANDER = 0.2;
export const RIVER_WAVELENGTH = 900;
/** The floor keeps a share of the ground it replaces, `RELIEF_CAP` m at most either way (a soft cap, reached over `RELIEF_SCALE` m of ground above or under it), and has relief of its own: `RELIEF_AMP` m at `RELIEF_WAVELENGTH`. Both come back from `RELIEF_RETURN` m outside the estuary's water. */
export const RELIEF_CAP = 3;
export const RELIEF_SCALE = 60;
export const RELIEF_AMP = 1.2;
export const RELIEF_WAVELENGTH = 180;
export const RELIEF_RETURN = 150;
/** The floor falls toward the river by `CROSSFALL` per metre across it (rounded over `CROSSFALL_SOFT` m at the axis). */
export const CROSSFALL = 0.006;
export const CROSSFALL_SOFT = 10;
/** The margin (m) over which a carve takes the ground down to its bed. */
export const CARVE_SOFT = 0.5;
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

export const SALT_PLACE = 0x7a11;
export const SALT_VALLEY = 0x7a12;
export const SALT_AXIS = 0x7a13;
export const SALT_WF = 0x7a14;
export const SALT_PLATEAU = 0x7a15;
export const SALT_WANDER = 0x7a16;
export const SALT_RELIEF = 0x7a17;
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
  if (deck < flats + DECK_CLEAR) throw new Error(`valleys: a deck of ${deck} m is under the flats (${flats} m) by less than ${DECK_CLEAR} m: there is no bridge to cross on`);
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
  VALLEYS_RIVER_HALF: RIVER_HALF,
  VALLEYS_RIVER_RUN: RIVER_RUN,
  VALLEYS_RIVER_DEPTH: RIVER_DEPTH,
  VALLEYS_RIVER_WANDER: RIVER_WANDER,
  VALLEYS_RIVER_WAVELENGTH: RIVER_WAVELENGTH,
  VALLEYS_RELIEF_CAP: RELIEF_CAP,
  VALLEYS_RELIEF_SCALE: RELIEF_SCALE,
  VALLEYS_RELIEF_AMP: RELIEF_AMP,
  VALLEYS_RELIEF_WAVELENGTH: RELIEF_WAVELENGTH,
  VALLEYS_RELIEF_RETURN: RELIEF_RETURN,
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
  VALLEYS_LINE_X: LINE_X,
  VALLEYS_WF_UP_OCTAVES: WF_UP_OCTAVES,
  VALLEYS_PLATEAU_OCTAVES: PLATEAU_OCTAVES,
  VALLEYS_RIVER_OCTAVES: RIVER_OCTAVES,
  VALLEYS_RELIEF_OCTAVES: RELIEF_OCTAVES,
  VALLEYS_SPAN_BISECT: SPAN_BISECT,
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
  /** The salt of this valley's noises. */
  readonly salt: number;
  /** The place's options this valley was made with. */
  readonly wobble: number;
  readonly flats: number;
  readonly deck: number;
  /** Where the coast highway's bridge begins and ends: set once, when the valley is made, by the coast that knows the ground along the highway. */
  span: Span | null;
};

/**
 * The span of the coast highway's bridge over a valley's mouth, along z: `zA` below the axis and `zB` above it, where the ground along the
 * highway crosses the deck's height less half a metre, and the extent of the water under it (`wetA`, `wetB`, where the ground along the highway rises over the sea).
 */
export type Span = { zA: number; zB: number; wetA: number; wetB: number };

/** A valley of `seed`: its index, where its mouth stands along z and the coast's line and the highway's offset there. */
export function makeValley(seed: number, k: number, z: number, cx: number, sb: number, r: ResolvedValleys): Valley {
  // The index is the hash's second coordinate: in the first, (seed 1, valley 7) and (seed 7, valley 1) would be the same draw.
  const salted = seed ^ SALT_VALLEY;
  return {
    k, Z: z, cx, sb,
    le: LE_MIN + (LE_MAX - LE_MIN) * hash3(1, k, 0, salted),
    wfe: WF_EST_MIN + (WF_EST_MAX - WF_EST_MIN) * hash3(2, k, 0, salted),
    web: WE_MIN + (WE_MAX - WE_MIN) * hash3(3, k, 0, salted),
    side: hash3(4, k, 0, salted) < 0.5 ? 1 : -1,
    salt: (seed ^ SALT_AXIS ^ Math.imul(k, 0x9e3779b1)) | 0,
    wobble: r.wobble,
    flats: r.flats,
    deck: r.deck,
    span: null,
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
  if (s <= WOBBLE_CALM || v.wobble === 0) {
    AXIS.a = v.Z;
    AXIS.aD = 0;
    return;
  }
  smootherstepInto(WOBBLE_CALM, WOBBLE_CALM + WOBBLE_RISE, s);
  const win = STEP.v;
  const winD = STEP.d;
  fbm2dInto(LINE_X, s / WOBBLE_WAVELENGTH, v.salt, WOBBLE_OCTAVES);
  AXIS.a = v.Z + v.wobble * win * NOISE.v;
  AXIS.aD = v.wobble * (winD * NOISE.v + (win * NOISE.dz) / WOBBLE_WAVELENGTH);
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
 * - `wBasin`: the estuary's basin, `wEst` until the head of tide. `wb`: the basin's half-width, which narrows with it to a point at the head of tide.
 * - `wChan`: the dredged channel's window: 0 seaward of its fade, 1 from `CHANNEL_FULL` seaward of the coast line to the head of tide.
 */
export const PRO = {
  wf: 0, wfD: 0, ws: 0, wsD: 0, fl: 0, flD: 0,
  wS: 0, wSD: 0, wEst: 0, wEstD: 0, wRiver: 0, wRiverD: 0, wBasin: 0, wBasinD: 0, wb: 0, wbD: 0, wChan: 0, wChanD: 0,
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
  PRO.wBasin = est * (1 - river);
  PRO.wBasinD = estD * (1 - river) - est * riverD;
  // The basin narrows to a point at the head of tide as it shoals: its half-width follows its own window.
  PRO.wb = v.web * PRO.wBasin;
  PRO.wbD = v.web * PRO.wBasinD;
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

  // The floor's height: the flats to the head of tide, the climb from it (its corner rounded), the plateau over it.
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
  PRO.fl = fl;
  PRO.flD = flD;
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
 * river's own bed. Every derivative is exact.
 */
export function valleyInto(v: Valley, x: number, z: number, d: number, dDz: number, bh: number, bdx: number, bdz: number): boolean {
  const s = x - v.cx;
  if (s <= -CHANNEL_SEA) return false;
  axisInto(v, s);
  const aD = AXIS.aD;
  const vv = z - AXIS.a;
  const av = vv < 0 ? -vv : vv;
  if (av >= WF_MAX + WS_MAX) return false;
  const sg = vv < 0 ? -1 : 1;
  // d|v|/dx = -sg * a', d|v|/dz = sg.
  const avDx = -sg * aD;

  profileInto(v, s);
  const wf = PRO.wf;
  const wfD = PRO.wfD;
  const ws = PRO.ws;
  const wsD = PRO.wsD;
  const fl = PRO.fl;
  const flD = PRO.flD;
  const wS = PRO.wS;
  const wSD = PRO.wSD;
  const basin = PRO.wBasin;
  const basinD = PRO.wBasinD;
  const wb = PRO.wb;
  const wbD = PRO.wbD;
  const chan = PRO.wChan;
  const chanD = PRO.wChanD;
  const river = PRO.wRiver;
  const riverD = PRO.wRiverD;

  RUN.h = bh;
  RUN.dx = bdx;
  RUN.dz = bdz;
  let touched = false;

  // The window in the point's own coast distance, which the body and the basin share.
  smootherstepInto(BODY_D_LO, BODY_D_HI, d);
  const wd = STEP.v;
  const wdD = STEP.d;

  // ---- The body. Where the point is inside the floor's and the sides' reach the stage answers true, even where the weight is no more than rounding
  // (w is 0 a few millimetres before the edge in a double), so that the valley's footprint is a clean edge: a bridge's span ends on it.
  const t = (av - wf) / ws;
  if (t < 1 && wS > 0 && wd > 0) {
    smootherstepInto(0, 1, t);
    const lat = 1 - STEP.v;
    const latT = -STEP.d;
    const tDx = (avDx - wfD) / ws - (t * wsD) / ws;
    const tDz = sg / ws;
    const latX = latT * tDx;
    const latZ = latT * tDz;
    const w = wS * wd * lat;
    const wX = wSD * wd * lat + wS * wdD * lat + wS * wd * latX;
    const wZ = wS * wdD * dDz * lat + wS * wd * latZ;
    // A share of the ground the floor replaces, soft-capped.
    const y = (bh - fl) / RELIEF_SCALE;
    const q = 1 + y * y;
    const sq = Math.sqrt(q);
    const rel = (RELIEF_CAP * y) / sq;
    const relY = RELIEF_CAP / (q * sq);
    const relX = (relY * (bdx - flD)) / RELIEF_SCALE;
    const relZ = (relY * bdz) / RELIEF_SCALE;
    // The relief comes back from RELIEF_RETURN m outside the estuary's water: keep = 1 - basin * (1 - back).
    smootherstepInto(wb, wb + RELIEF_RETURN, av);
    const back = STEP.v;
    const keep = 1 - basin * (1 - back);
    const keepX = -basinD * (1 - back) + basin * STEP.d * (avDx - wbD);
    const keepZ = basin * STEP.d * sg;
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
    const gap = gv - bh;
    RUN.h = w * gv + (1 - w) * bh;
    RUN.dx = w * gvX + (1 - w) * bdx + wX * gap;
    RUN.dz = w * gvZ + (1 - w) * bdz + wZ * gap;
    touched = true;
  }

  // ---- The dredged channel: through the beach and the estuary, 7 m under the sea.
  if (chan > 0 && av < CHANNEL_REACH) {
    smootherstepInto(CHANNEL_FLAT, CHANNEL_REACH, av);
    const m = (1 - STEP.v) * chan;
    if (m > 0) {
      carve(m, -STEP.d * chan * avDx + (1 - STEP.v) * chanD, -STEP.d * chan * sg, CHANNEL_DEPTH, 0, 0);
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

  // ---- The river above the head of tide: its bed 2.2 m under the floor, wandering across it.
  if (river > 0 && av < RIVER_WANDER * wf + RIVER_HALF + RIVER_RUN) {
    fbm2dInto(LINE_X, s / RIVER_WAVELENGTH, v.salt ^ SALT_WANDER, RIVER_OCTAVES);
    const vc = RIVER_WANDER * wf * NOISE.v;
    const vcD = RIVER_WANDER * (wfD * NOISE.v + (wf * NOISE.dz) / RIVER_WAVELENGTH);
    const off = vv - vc;
    const ao = off < 0 ? -off : off;
    if (ao < RIVER_HALF + RIVER_RUN) {
      const so = off < 0 ? -1 : 1;
      smootherstepInto(RIVER_HALF, RIVER_HALF + RIVER_RUN, ao);
      const m = (1 - STEP.v) * river;
      const mx = -STEP.d * river * so * (-aD - vcD) + (1 - STEP.v) * riverD;
      const mz = -STEP.d * river * so;
      carve(m, mx, mz, fl - RIVER_DEPTH, flD, 0);
      touched = true;
    }
  }

  if (!touched) return false;
  VALLEYED.h = RUN.h;
  VALLEYED.dx = RUN.dx;
  VALLEYED.dz = RUN.dz;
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
  return { zA: v.Z - out(-1, level), zB: v.Z + out(1, level), wetA: v.Z - out(-1, 0), wetB: v.Z + out(1, 0) };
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
