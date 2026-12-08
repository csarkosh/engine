/**
 * A shell's rebuilds as the renderer's jobs (`syncJobs.ts`): which of a
 * view's crossings build at once and which over the frames after, and the
 * idle work between them, decided alike for every shell (`forestMeshes.ts`,
 * `clutterMeshes.ts`, `bladeMeshes.ts`, `duffMeshes.ts`): by `crossingAt`,
 * on the shell's own rebuild grid.
 *
 * A crossing at a walk begins a job. One that finds the shell's job still
 * pending takes its place, keeping its deadline, while it has run no slice;
 * once it has, that job is finished and shown, and the newest crossing's
 * rebuild waits to begin after it (`SyncJobs.begin`): a fast view's jobs,
 * replaced at every crossing, were a second old before they were shown, and
 * then run whole in one frame. The first build, a teleport
 * and a view moving fast (over 60 m/s across the last eighth to quarter of
 * a second of the clock, whatever the shell's cell) build at once, or are stepped by the
 * loader of first builds while the intro's film covers the hike
 * (`firstBuilds.ts`). While the view holds its cell and nothing is pending,
 * the shell's idle work is aimed once at the place the shell looks ahead to on the view's
 * heading (for most shells the next crossing), and aimed again when the view turns or a rebuild has been shown.
 *
 * A shell given no scheduler builds every crossing at once, in the call.
 *
 * Loads no engine: a test drives it with a scheduler on a clock of its own.
 */
import { buildAtOnce, type FirstBuilds } from "../firstBuilds.js";
import { createCrossing, crossingAt, crossingSpeed, turn, type CrossingKind, type Heading, type Slices, type SyncJobs } from "../syncJobs.js";

export type RebuildOptions = {
  /** The job's name in the scheduler's record and the loader's. */
  name: string;
  /** The shell's rebuild grid (m). */
  cell: number;
  /** The view's origin on that grid, written to `out` as x, z. */
  origin(x: number, z: number, out: Float64Array): void;
  /** The rebuild for a view at (x, z), as slices: the last one shows its result whole. */
  rebuild(x: number, z: number): Slices;
  /**
   * The rebuild a crossing judged "later" begins in place of `rebuild`, given the view's heading: it may wait a frame
   * (`SLICE_WAITS`). A build at once and a first build always run `rebuild`, which never waits. The heading is a unit
   * vector (0, 0 only before the view's first move: it keeps its last move through a stop) and `speed` the view's, in m/s, as `crossingSpeed` reads it when the crossing is judged.
   */
  scheduled?(x: number, z: number, headingX: number, headingZ: number, speed: number): Slices;
  /**
   * Told when a rebuild throws (`rebuild` or `scheduled`), before the error goes on: it shows nothing, so a shell lets
   * go of whoever waits for what it would have shown (`firstListed`). Not told of a rebuild ended unfinished (a new
   * place's took its place, or the shell was let go of): that one is followed by another, or by the shell's dispose.
   */
  thrown?(): void;
  /** Idle work for the place the shell looks ahead to (for most shells the next crossing) from (x, z) on the heading (a unit vector) at the speed last read; absent or null, none. */
  ahead?(x: number, z: number, headingX: number, headingZ: number, speed: number): Slices | null;
  /** The renderer's scheduler; absent, every crossing builds at once. */
  jobs?: SyncJobs;
  /** The loader of first builds, while the intro's film covers the hike. */
  firstBuilds?: FirstBuilds;
};

export type Rebuilds = {
  /** This frame's view: begins (in the place of one not started, or behind one started) or runs the rebuild its crossing asks for, and says which. */
  update(x: number, z: number): CrossingKind;
  /** Whether a rebuild is begun and not yet shown, the scheduler's or the loader's. */
  pending(): boolean;
  /** Ends what is pending and the idle work, unfinished. */
  dispose(): void;
};

export function createRebuilds(options: RebuildOptions): Rebuilds {
  const { jobs, firstBuilds, name, cell } = options;
  const crossing = createCrossing();
  /** This shell, as the scheduler and the loader know it. */
  const owner = {};
  const heading: Heading = { x: 0, z: 0 };
  const origin = new Float64Array(2);
  /** Whether the idle work is aimed at the place the shell looks ahead to from where the last rebuild left the shell, on the present heading. */
  let aimed = false;
  /** The view's speed as `crossingSpeed` last read it (m/s). */
  let speed = 0;

  /** The heading as a unit vector: (0, 0) where it has no length. */
  function unit(out: Heading): Heading {
    const length = Math.hypot(heading.x, heading.z);
    out.x = length > 0 ? heading.x / length : 0;
    out.z = length > 0 ? heading.z / length : 0;
    return out;
  }
  const unitHeading: Heading = { x: 0, z: 0 };

  /** `slices`, with `thrown` told where they throw; a `return` (the rebuild ended unfinished) passes through untold. */
  function* told(slices: Slices): Slices {
    try {
      yield* slices;
    } catch (error) {
      options.thrown?.();
      throw error;
    }
  }

  function* rebuild(x: number, z: number): Slices {
    yield* told(options.rebuild(x, z));
    aimed = false;
  }

  function* scheduledRebuild(x: number, z: number, hx: number, hz: number, at: number): Slices {
    yield* told((options.scheduled as NonNullable<RebuildOptions["scheduled"]>)(x, z, hx, hz, at));
    aimed = false;
  }

  /** Sets the idle work for the place the shell looks ahead to, while no rebuild is pending. */
  function aim(x: number, z: number): void {
    if (aimed || jobs === undefined || options.ahead === undefined || jobs.pending(owner)) return;
    aimed = true;
    const u = unit(unitHeading);
    jobs.idle(owner, options.ahead(x, z, u.x, u.z, speed) ?? null);
  }

  return {
    update(x, z) {
      if (turn(heading, x - crossing.lastX, z - crossing.lastZ)) aimed = false;
      options.origin(x, z, origin);
      const kind = crossingAt(crossing, x, z, origin[0] as number, origin[1] as number, cell, jobs !== undefined, jobs?.viewedAt(), jobs, name);
      speed = crossingSpeed(crossing);
      if (kind === "none") {
        // While the loader steps this shell's build, nothing is prepared ahead of it.
        if (firstBuilds?.queued(owner) !== true) aim(x, z);
        return kind;
      }
      // A new place: a build the loader still holds for the last one is dropped.
      firstBuilds?.cancel(owner);
      if (kind === "later") {
        const u = unit(unitHeading);
        (jobs as SyncJobs).begin(owner, options.scheduled === undefined ? rebuild(x, z) : scheduledRebuild(x, z, u.x, u.z, speed), false, name);
        return kind;
      }
      jobs?.cancel(owner);
      buildAtOnce(firstBuilds, owner, rebuild(x, z), name, jobs);
      return kind;
    },
    pending: () => (jobs?.pending(owner) ?? false) || (firstBuilds?.queued(owner) ?? false),
    dispose() {
      jobs?.cancel(owner);
      jobs?.idle(owner, null);
      // A build the loader still holds is dropped with the shell: it would be stepped against meshes that have gone.
      firstBuilds?.cancel(owner);
    },
  };
}

/** A grid's origin for a view: each coordinate floored to a line of `cell` metres. */
export function cellOrigin(cell: number): (x: number, z: number, out: Float64Array) => void {
  return (x, z, out) => {
    out[0] = Math.floor(x / cell) * cell;
    out[1] = Math.floor(z / cell) * cell;
  };
}
