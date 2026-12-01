import { describe, expect, it } from "vitest";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import { bayPlace, loadValleyWorld, plain, type ValleyWorld } from "../helpers/valleyWorld.js";

/**
 * A place's hook may read the coast while the coast is asking it: a town builds its plan at the first call of its
 * `cliffKeepD`, and the plan reads the coast's own ground (`coastGround`), the road's centre and its grade, at points a
 * kilometre away. Those calls work the coast's registers out for another point, and the sample that is still running must
 * go on with its own frame, not the other point's. The coast is registered once a module, so each world is loaded anew and
 * the same place is had with a hook that reads nothing and with a hook that reads at the first call and again later: every
 * answer must be bit for bit the same.
 */

const SEED = 1;
/** Where along z the points stand: far from every valley, and (with valleys) at the cove's mouth and at the next valley's. */
const ZS_PLAIN = [-4000, 1234.5];
/** Metres from the road's centre, across the corridor, the road first: the first sample of a process is the one a first nested read corrupts, and only where the road's cut is in it. */
const SIDES = [0, -5, 5, -20, 20, -60, 60, -400, 200, 500];
/** Seaward, where the sand is: the beach's own relief is laid between the shore and a few metres above it. */
const SHORE_SIDES = [...SIDES, ...Array.from({ length: 24 }, (_, i) => -450 - 25 * i)];

type Mode = "ground" | "everything";

/** What a hook reads of the coast, at about a kilometre off the road, each time it nests. */
function reads(world: ValleyWorld, mode: Mode): void {
  const o = world.olympic;
  for (const dz of [-900, -300, 0, 300, 900]) {
    const z = 700 + dz;
    const x = o.roadCenterX(SEED, z) + 1018;
    o.coastGround(SEED, x, z);
    o.coastGround(SEED, x - 40, z + 3);
    o.roadGradeAt(SEED, z);
    o.roadFrameAt(SEED, x, z);
  }
  if (mode === "everything") {
    const x = o.roadCenterX(SEED, -3000) + 1018;
    world.sample(SEED, x, -3000);
    world.sample(SEED, o.roadCenterX(SEED, -3010), -3010);
    o.groundBeforeValleyAt(SEED, x, -3000);
    // Where a valley is, the sample asks for the ground through the valley's stage, and a sample inside it nests in that.
    for (const k of [0, 1]) {
      const zv = o.valleyZAt(SEED, k);
      if (zv === null) continue;
      for (const [dz, dx] of [[40, -30], [-25, 150], [0, -250]] as const) world.sample(SEED, o.roadCenterX(SEED, zv + dz) + dx, zv + dz);
    }
  }
}

type Hooks = { keep: boolean; shape: boolean; blend: boolean };

/** `base` with a hook that nests at its first call and at its `later`-th (never, with `later` 0) and gives what the coast's own does. `every` nests at each call. */
function nesting(base: CoastOverlay, world: () => ValleyWorld, hooks: Hooks, mode: Mode, when: { later: number; every: boolean }): CoastOverlay {
  let busy = false;
  const calls = { keep: 0, shape: 0, blend: 0 };
  const maybe = (which: keyof typeof calls): void => {
    calls[which]++;
    if (busy) return;
    if (calls[which] === 1 || calls[which] === when.later || when.every) {
      busy = true;
      try {
        reads(world(), mode);
      } finally {
        busy = false;
      }
    }
  };
  const inner = base.blend;
  const out: CoastOverlay = {
    ...base,
    cliffKeepD: () => {
      if (hooks.keep) maybe("keep");
      return { v: 1, dx: 0, dz: 0 };
    },
    shapeD: (seed, x, z, u, uDz, b) => {
      if (hooks.shape) maybe("shape");
      return base.shapeD(seed, x, z, u, uDz, b);
    },
  };
  if (inner !== undefined) {
    out.blend = {
      end: inner.end,
      windowD: (z, seed) => {
        if (hooks.blend) maybe("blend");
        return inner.windowD(z, seed);
      },
    };
  }
  return out;
}

/** The numbers every entry that goes through the registers gives at the points, in a fixed order. */
function answers(world: ValleyWorld, zs: readonly number[], valleys: boolean, sides: readonly number[] = SIDES): number[] {
  const o = world.olympic;
  const out: number[] = [];
  for (const z of zs) {
    const road = o.roadCenterX(SEED, z);
    for (const side of sides) {
      const x = road + side;
      const s = world.sample(SEED, x, z);
      out.push(s.h, s.dx, s.dz);
      const g = o.coastGround(SEED, x, z);
      out.push(g.u, g.uDz, g.ground.h, g.ground.dx, g.ground.dz);
      const p = o.groundBeforeValleyAt(SEED, x, z);
      out.push(p.h, p.dx, p.dz);
      if (valleys) {
        const v = o.valleyGroundAt(SEED, x, z);
        out.push(v.h, v.dx, v.dz);
      }
    }
  }
  return out;
}

function sameBits(a: readonly number[], b: readonly number[]): void {
  expect(a).toHaveLength(b.length);
  const bad: string[] = [];
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) bad.push(`#${i}: ${String(a[i])} vs ${String(b[i])}`);
  expect(bad.slice(0, 5)).toEqual([]);
}

async function pair(make: () => CoastOverlay, hooks: Hooks, mode: Mode, when: { later: number; every: boolean }, zsOf: (w: ValleyWorld) => number[], valleys: boolean, sides: readonly number[] = SIDES): Promise<void> {
  const plainWorld = await loadValleyWorld(make());
  const reference = answers(plainWorld, zsOf(plainWorld), valleys, sides);
  const held: { world: ValleyWorld | null } = { world: null };
  const nested = await loadValleyWorld(nesting(make(), () => held.world as ValleyWorld, hooks, mode, when));
  held.world = nested;
  // The first sample of the process is the first call of the hook: the answers are asked of a world that has made nothing yet.
  const got = answers(nested, zsOf(nested), valleys, sides);
  sameBits(got, reference);
}

const KEEP: Hooks = { keep: true, shape: false, blend: false };
const FIRST_AND_LATER = { later: 37, every: false };

describe("a place's hook that reads the coast while the coast is asking it", () => {
  describe("with no valleys", () => {
    const make = (): CoastOverlay => bayPlace();
    it("leaves a sample's frame to itself when the cliffs' keep reads the coast at its first call and again later", async () => {
      await pair(make, KEEP, "ground", FIRST_AND_LATER, () => ZS_PLAIN, false);
    });
    it("leaves it to itself at every call of the keep", async () => {
      await pair(make, KEEP, "ground", { later: 0, every: true }, () => ZS_PLAIN, false);
    });
    it("leaves it to itself where the hook samples the world and the ground before a valley, too", async () => {
      await pair(make, KEEP, "everything", FIRST_AND_LATER, () => ZS_PLAIN, false);
    });
    it("leaves it to itself where the place's shape reads the coast", async () => {
      await pair(make, { keep: false, shape: true, blend: false }, "everything", FIRST_AND_LATER, () => ZS_PLAIN, false);
    });
    it("leaves it to itself where the bay's window reads the coast", async () => {
      await pair(make, { keep: false, shape: false, blend: true }, "ground", FIRST_AND_LATER, () => ZS_PLAIN, false);
    });
    it("gives the same on a plain place with no bay", async () => {
      await pair(() => plain(), KEEP, "ground", FIRST_AND_LATER, () => ZS_PLAIN, false);
    });
  });

  describe("with valleys", () => {
    const make = (): CoastOverlay => bayPlace({ valleys: {} });
    // Far from a valley, at the cove's mouth (valley 0), and at the next valley's.
    const zs = (w: ValleyWorld): number[] => {
      const z0 = w.olympic.valleyZAt(SEED, 0) as number;
      const z1 = w.olympic.valleyZAt(SEED, 1) as number;
      return [-4000, z0, z0 + 60, z1 - 25, z1];
    };
    it("leaves a sample's frame to itself when the cliffs' keep reads the coast at its first call and again later", async () => {
      await pair(make, KEEP, "ground", FIRST_AND_LATER, zs, true);
    });
    it("leaves it to itself at every call of the keep", async () => {
      await pair(make, KEEP, "ground", { later: 0, every: true }, zs, true);
    });
    it("leaves it to itself where the hook samples the world and the ground before a valley, too", async () => {
      await pair(make, KEEP, "everything", FIRST_AND_LATER, zs, true);
    });
    it("leaves it to itself where the place's shape reads the coast", async () => {
      await pair(make, { keep: false, shape: true, blend: false }, "everything", FIRST_AND_LATER, zs, true);
    });
    it("leaves it to itself where the bay's window reads the coast", async () => {
      await pair(make, { keep: false, shape: false, blend: true }, "ground", FIRST_AND_LATER, zs, true);
    });
    it("leaves it to itself where the beach has its own relief and the keep samples the world while a valley asks for the ground", async () => {
      await pair(() => bayPlace({ valleys: {}, beach: {} }), KEEP, "everything", { later: 0, every: true }, zs, true, SHORE_SIDES);
    });
  });

  describe("with the beach's own relief", () => {
    it("leaves it to itself where the keep reads the coast at its first call and again later", async () => {
      await pair(() => bayPlace({ beach: {} }), KEEP, "everything", { later: 0, every: true }, () => ZS_PLAIN, false, SHORE_SIDES);
    });
    it("has the relief in the points asked (so that the case above reads it)", async () => {
      const w = await loadValleyWorld(bayPlace({ beach: {} }));
      let shaped = 0;
      for (const z of ZS_PLAIN) {
        const road = w.olympic.roadCenterX(SEED, z);
        for (const side of SHORE_SIDES) {
          const x = road + side;
          if (w.olympic.groundBeforeValleyAt(SEED, x, z).h !== w.olympic.coastGround(SEED, x, z).ground.h) shaped++;
        }
      }
      expect(shaped).toBeGreaterThan(0);
    });
  });
});
