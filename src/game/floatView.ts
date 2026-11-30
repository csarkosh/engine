/**
 * What a walker afloat (`sim/float.ts`) is seen and felt to do: the camera and the drawn body ride the sea's surface
 * as it is drawn (`seaSurface.ts`), with the small bob of a body in water on top. Strictly a view effect, as `viewBob.ts`
 * is: nothing here reaches the simulation, which holds the walker at the still level, so two peers may differ here and
 * determinism is untouched. Babylon-free and tested under Node; `lite/renderer.ts` applies it.
 *
 * - Height: the eye keeps `FLOAT_DRAFT`-ish above the local, moving surface (still water: 0.3 m, as the simulation has it),
 *   followed through a critically damped spring of about `FOLLOW_S` seconds, so it is a body in water and not a point
 *   glued to a mesh. A least clearance over the drawn surface holds in any sea, so the waterline never crosses the lens.
 * - Tilt: a pitch and a roll from the surface's slope under the walker, capped at `TILT_MAX` and followed as the height is.
 * - Bob: 6 cm at a 2.4 s period and a slower second wave, a roll under a degree, and a stroke while moving; eased out as
 *   the waves grow, since the waves are then the motion.
 * - Easing: all of it in and out over `EASE_S` at the moment of floating and of standing.
 */
import type { RiverSurface, RiverWind } from "./riverSurface.js";
import type { SeaSurface, SurfacePoint } from "./seaSurface.js";

/** The seconds the camera takes to follow the surface (a critically damped spring, ω = 2 / FOLLOW_S). */
export const FOLLOW_S = 0.25;
/** The seconds the whole effect eases in at the moment of floating and out at the moment of standing. */
export const EASE_S = 0.4;
/** The greatest pitch or roll the surface's slope gives, radians (3 degrees). */
export const TILT_MAX = (3 * Math.PI) / 180;
/** The least height of the eye over the drawn surface, metres: a wave rising faster than the spring follows cannot take the waterline over the lens. */
export const EYE_CLEARANCE = 0.12;
/** The still-water bob: vertical amplitude (m) of the first wave, its period (s), the second wave's, and the roll's greatest (radians, 0.6 degrees). */
export const BOB_Y = 0.042;
export const BOB_Y2 = 0.018;
export const BOB_PERIOD = 2.4;
export const BOB_PERIOD2 = 3.9;
export const BOB_ROLL = 0.0105;
/** A stroke's added vertical bob (m) and period (s), at a walking speed. */
export const STROKE_Y = 0.02;
export const STROKE_PERIOD = 1.2;
/** The sea's height (m) at which the bob is half gone, and the span it goes over. */
export const BOB_CALM_FROM = 0.6;
export const BOB_CALM_TO = 2.4;
/** The speed a stroke is full at, m/s (`FLOAT_SPEED`'s order). */
export const STROKE_SPEED = 2.4;

const TWO_PI = Math.PI * 2;
const OMEGA = 2 / FOLLOW_S;

/** What the frame offsets the camera or a body by: up (m), pitch (positive looks down, radians) and roll. */
export type FloatOffset = { dy: number; pitch: number; roll: number };

/** One critically damped spring: the value and its rate. */
type Spring = { x: number; v: number };

function follow(s: Spring, target: number, dt: number): void {
  // The exact step of x'' = −2ω x' − ω² (x − target): stable at any dt.
  const d = s.x - target;
  const e = Math.exp(-OMEGA * dt);
  const b = s.v + OMEGA * d;
  s.x = target + (d + b * dt) * e;
  s.v = (s.v - OMEGA * b * dt) * e;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** The bob's calm: 1 on a still sea, falling to 0 as the waves grow (`activity`: the swell's height and the wind sea's, m). */
export function bobShare(activity: number): number {
  return 1 - smooth(BOB_CALM_FROM, BOB_CALM_TO, activity);
}

/** The bob at the shared time `t` (s), at full strength and at rest: height (m) and roll (radians). */
export function bobAt(t: number, out: FloatOffset): FloatOffset {
  out.dy = BOB_Y * Math.sin((TWO_PI * t) / BOB_PERIOD) + BOB_Y2 * Math.sin((TWO_PI * t) / BOB_PERIOD2 + 1.1);
  out.roll = BOB_ROLL * (0.7 * Math.sin((TWO_PI * t) / 3.1 + 0.5) + 0.3 * Math.sin((TWO_PI * t) / 5.3));
  out.pitch = 0;
  return out;
}

export type FloatFrame = {
  /** Whether the local walker floats this frame (`sim/float.ts`, `isFloating`). */
  afloat: boolean;
  /** The walker's place, its heading (radians, yaw 0 faces +Z) and its horizontal speed (m/s). */
  x: number;
  z: number;
  yaw: number;
  speed: number;
  /** The eye the simulation gives (m): the hull's centre plus the eye offset. */
  eyeY: number;
  /** The shared seconds the water is drawn at, and the frame's step (s). */
  seconds: number;
  dt: number;
  /** The wind the ribbon's chop is read in, where the world has valleys (`createFloatView`'s `river`). */
  wind?: RiverWind;
};

export type FloatView = {
  /** The offsets for this frame, zero where the walker does not float and the ease is out. Reused: read at once. */
  step(frame: FloatFrame): FloatOffset;
  /** How far in the ease is, 0 to 1. */
  readonly weight: number;
  /** The surface under the walker as the last step read it. */
  readonly surface: SurfacePoint;
};

/**
 * The view of a walker afloat on `sea`, whose still level is `waterLevel` (m), or, where the ribbon draws the water of a
 * valley's estuary or river (`river`, from the narrows inland: `riverSurface.ts`), on that surface: the walker rides the one
 * that is drawn where it stands, and the spring that follows it carries the eye over the hand-over at the narrows and the
 * head of tide with no jump. The spring starts at the surface the first frame afloat finds, so there is no jump.
 */
export function createFloatView(sea: SeaSurface, waterLevel: number, river: RiverSurface | null = null): FloatView {
  const height: Spring = { x: 0, v: 0 };
  const pitch: Spring = { x: 0, v: 0 };
  const roll: Spring = { x: 0, v: 0 };
  let ease = 0;
  let primed = false;
  const surface: SurfacePoint = { height: waterLevel, slopeX: 0, slopeZ: 0 };
  const bob: FloatOffset = { dy: 0, pitch: 0, roll: 0 };
  const out: FloatOffset = { dy: 0, pitch: 0, roll: 0 };
  return {
    get weight() {
      return ease;
    },
    surface,
    step(f) {
      const dt = clamp(f.dt, 0, 0.25);
      ease = clamp(ease + (f.afloat ? dt : -dt) / EASE_S, 0, 1);
      if (!f.afloat && ease === 0) {
        primed = false;
        out.dy = 0;
        out.pitch = 0;
        out.roll = 0;
        return out;
      }
      const onRiver = river !== null && f.wind !== undefined && river.at(f.x, f.z, f.seconds, f.wind, surface);
      if (!onRiver) sea.at(f.x, f.z, f.seconds, f.x, f.z, surface);
      // The surface's tilt along the way the walker faces and across it, as a camera takes them: rising ahead is pitched up.
      const sin = Math.sin(f.yaw);
      const cos = Math.cos(f.yaw);
      const ahead = surface.slopeX * sin + surface.slopeZ * cos;
      const across = surface.slopeX * cos - surface.slopeZ * sin;
      const targetPitch = clamp(-Math.atan(ahead), -TILT_MAX, TILT_MAX);
      const targetRoll = clamp(Math.atan(across), -TILT_MAX, TILT_MAX);
      const targetHeight = surface.height - waterLevel;
      if (!primed) {
        height.x = targetHeight;
        height.v = 0;
        pitch.x = targetPitch;
        pitch.v = 0;
        roll.x = targetRoll;
        roll.v = 0;
        primed = true;
      } else {
        follow(height, targetHeight, dt);
        follow(pitch, targetPitch, dt);
        follow(roll, targetRoll, dt);
      }
      const calm = bobShare(onRiver && river !== null ? river.activity : sea.activity);
      bobAt(f.seconds, bob);
      const stroke = clamp(f.speed / STROKE_SPEED, 0, 1);
      const bobY = calm * bob.dy + stroke * STROKE_Y * Math.sin((TWO_PI * f.seconds) / STROKE_PERIOD);
      let dy = height.x + bobY;
      // The waterline never crosses the lens: a least clearance over the surface as drawn.
      const least = surface.height + EYE_CLEARANCE - f.eyeY;
      if (dy < least) dy = least;
      out.dy = dy * ease;
      out.pitch = pitch.x * ease;
      out.roll = (roll.x + calm * bob.roll) * ease;
      return out;
    },
  };
}

/**
 * The drawn body of a walker afloat, for whoever draws one (another player, a free camera's view of the walker): the
 * height its feet ride at, `draft` metres under the drawn surface at its place, with the same bob as the camera's, and
 * the roll of the bob. Stateless: a body has no spring, only the camera does. `activity` is the sea's (`SeaSurface.activity`);
 * the surface's slope is the point's, for a game that leans the body. `dy` is the feet's world height, `pitch` 0.
 */
export function floatBody(point: SurfacePoint, seconds: number, activity: number, draft: number, out: FloatOffset): FloatOffset {
  bobAt(seconds, out);
  const calm = bobShare(activity);
  out.dy = point.height - draft + calm * out.dy;
  out.roll = calm * out.roll;
  return out;
}
