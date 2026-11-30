/**
 * The cover map with no engine: what a registered mesh is to the rain and
 * what its texel holds, the colour the map is cleared to, the camera that
 * looks straight down on it, and where it stands and when it is drawn again.
 * `rainParams.ts` has the map's constants and the step rule; what draws
 * the map (`lite/rainMap.ts`) takes every value from here.
 *
 * Renderer-only by design, as `rainParams.ts` is: nothing here may migrate
 * into sim/ or a tunables registry.
 */
import { RAIN_MAP, mapCentre, type Vec3 } from "./rainParams.js";

/** What a registered mesh is to the rain: ground that may carry canopy, a
 * roof that stops it, or a surface it lands on and falls through, a lake's
 * or the sea's. */
export type RainMapKind = "terrain" | "hard" | "water" | "sea";

/**
 * A texel's fourth number, which no drop reads: 1 on every texel but the
 * sea's, which is this. The sea's surface moves, and the map holds it at
 * rest; so a splash that lands on it takes the sea's live surface there in
 * place of the texel's height (`splashPlace`, `splashField.ts`).
 */
export const RAIN_MAP_SEA_MARK = 0;

/** The clear colour: a height far below any world, open to the rain, no sea. */
export const RAIN_MAP_CLEAR = { height: -1000, transmission: 1, lift: 0, mark: 1 } as const;

/** A texel of the map: the top surface's world height, its transmission, its ceiling's lift and whether it is the sea's (`mark`). */
export type RainMapTexel = { height: number; transmission: number; lift: number; mark: number };

/**
 * A texel as a mesh of `kind` writes it: the surface's world height, its
 * transmission, its ceiling's lift and its mark. Ground under a canopy of
 * `canopy` (the terrain's per-vertex density, 0 to 1) lets through
 * `1 - canopyBlock × canopy` and lifts its ceiling `canopyLift` metres where
 * there is any canopy at all; water, a lake's or the sea's, is open;
 * anything else stops the rain. The sea's alone is marked
 * (`RAIN_MAP_SEA_MARK`). The height shader's fragment, mirrored.
 */
export function rainMapTexel(kind: RainMapKind, height: number, canopy = 0): RainMapTexel {
  if (kind === "terrain") return { height, transmission: 1 - RAIN_MAP.canopyBlock * canopy, lift: canopy >= 0.01 ? RAIN_MAP.canopyLift : 0, mark: 1 };
  return { height, transmission: kind === "hard" ? 0 : 1, lift: 0, mark: kind === "sea" ? RAIN_MAP_SEA_MARK : 1 };
}

/** Whether a texel's `mark` is the sea's: the splash stage's test, halfway between the two marks. */
export function rainMapOnSea(mark: number): boolean {
  return mark < 0.5;
}

/**
 * The map's camera: orthographic over the map's extent, `height` above its
 * centre and looking straight down as far below it, so the view's x is the
 * world's x and its y the world's z, and the picture's u runs along x and
 * its v along z.
 */
export const RAIN_MAP_CAMERA = { half: RAIN_MAP.extent / 2, near: 1, far: 2 * RAIN_MAP.height, height: RAIN_MAP.height } as const;

/**
 * The least time between two draws of the map for what came into it or left it (`RainMapPlace.changed`), ms: a town's cells and a
 * street's cars land a few a frame while it streams, and the map is not drawn for each.
 */
export const RAIN_MAP_REDRAW_MS = 250;

/** Where the map stands, and whether it is to be drawn again. */
export type RainMapPlace = {
  /** The centre the map was last drawn at (NaN before the first `update`). */
  readonly centre: Readonly<Vec3>;
  /** Moves the map to `player` by the step rule (`mapCentre`); true when it did, or when a `redraw` was asked for, or a change
   * is due: the map is to be drawn again. The first update places it. */
  update(player: Vec3): boolean;
  /** The next `update` draws the map again where it stands, moved or not. */
  redraw(): void;
  /**
   * Something came into the map or left it: an `update` draws it again, the first one at least `RAIN_MAP_REDRAW_MS` after the last
   * draw for a change, so a run of changes is drawn at most four times a second, and once more after the last of them.
   */
  changed(): void;
  /** A change waits for its draw. */
  readonly owed: boolean;
};

/** A map not yet placed, that moves by `step` metres (RAIN_MAP.step; a grown map's, `splashCoverMap`). `now` is a clock in ms
 * (the page's own: a film's frames hold its renderer's clock still while the world settles, and a change must still come due). */
export function createRainMapPlace(step: number = RAIN_MAP.step, now: () => number = () => performance.now()): RainMapPlace {
  const centre: Vec3 = { x: Number.NaN, y: Number.NaN, z: Number.NaN };
  const next: Vec3 = { x: 0, y: 0, z: 0 };
  /** Set by `redraw`: the next `update` draws the map though it has not moved. */
  let stale = false;
  /** Set by `changed`: a change waits for its draw. */
  let changes = false;
  /** When the map was last drawn for a change. */
  let changedAt = Number.NEGATIVE_INFINITY;
  return {
    centre,
    get owed() {
      return changes;
    },
    changed() {
      changes = true;
    },
    update(player) {
      if (changes) {
        const t = now();
        if (t - changedAt >= RAIN_MAP_REDRAW_MS) {
          changes = false;
          changedAt = t;
          stale = true;
        }
      }
      if (Number.isNaN(centre.x)) {
        next.x = player.x;
        next.y = player.y;
        next.z = player.z;
      } else {
        mapCentre(centre, player, next, step);
        if (next.x === centre.x && next.z === centre.z && !stale) return false;
      }
      stale = false;
      centre.x = next.x;
      centre.y = next.y;
      centre.z = next.z;
      return true;
    },
    redraw() {
      stale = true;
    },
  };
}

/** What the map's pass does with a registered mesh: its own draw of it in the material of its kind, and taking it out. */
export type CoverPass<M, P> = { add(mesh: M, kind: RainMapKind, placed: P | undefined): void; remove(mesh: M): void };

/** The meshes in the map: each in the pass once, and the map told (`RainMapPlace.changed`) when one comes or goes. */
export type CoverList<M, P> = {
  register(mesh: M, kind: RainMapKind, placed?: P): void;
  unregister(mesh: M): void;
  has(mesh: M): boolean;
  readonly size: number;
  /** Takes every mesh out of the pass. */
  clear(): void;
};

/** The meshes `pass` draws into the map at `place`. */
export function createCoverList<M, P>(pass: CoverPass<M, P>, place: Pick<RainMapPlace, "changed">): CoverList<M, P> {
  const meshes = new Set<M>();
  return {
    register(mesh, kind, placed) {
      if (meshes.has(mesh)) return;
      meshes.add(mesh);
      pass.add(mesh, kind, placed);
      // What it covers is not in the map drawn before it came.
      place.changed();
    },
    unregister(mesh) {
      if (!meshes.delete(mesh)) return;
      pass.remove(mesh);
      // Nor is its going: a map drawn with it would keep it until it moved.
      place.changed();
    },
    has: (mesh) => meshes.has(mesh),
    get size() {
      return meshes.size;
    },
    clear() {
      for (const mesh of meshes) pass.remove(mesh);
      meshes.clear();
    },
  };
}
