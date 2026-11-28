import { describe, expect, it, vi } from "vitest";

/**
 * The shore strip's hook is handed the ground's own height (`TerrainVariant.shoreStrip.at`'s `h`). Two fresh module
 * instances stand for the two worlds, since a coast is registered once a module: in one the hook answers from the
 * height it is handed (and from nothing if it is handed none), in the other it ignores `h` and reads the world.
 * Every value must be the same to the bit.
 */

const SEED = 20261121;
const LIFT = 2;
/** A smooth weight of the place, 0 to 1. */
const weightOf = (x: number, z: number): number => 0.5 + 0.5 * Math.sin(x / 37) * Math.cos(z / 53);
/** A smooth, strongly height-dependent factor, so that a wrong height changes the answer. */
const dry = (h: number): number => 1 / (1 + Math.exp(-(h - 3) / 1.5));

async function world(useHandedHeight: boolean) {
  vi.resetModules();
  await import("../../src/sim/montane.js");
  const { registerOlympic } = await import("../../src/sim/olympic.js");
  await import("../../src/sim/passes/elevation.js");
  await import("../../src/sim/passes/trees.js");
  await import("../../src/sim/passes/clutter.js");
  await import("../../src/sim/passes/cliffs.js");
  const terrain = await import("../../src/sim/terrain.js");
  const vegetation = await import("../../src/sim/vegetation.js");
  const clutter = await import("../../src/sim/clutter.js");
  const surface = await import("../../src/game/terrainSurface.js");
  const seen: (number | undefined)[] = [];
  const at = (seed: number, x: number, z: number, h?: number): number => {
    seen.push(h);
    const w = weightOf(x, z);
    return useHandedHeight ? w * dry(h ?? Number.NaN) : w * dry(terrain.elevationSampleAt(seed, x, z).h);
  };
  registerOlympic({ tunables: {}, shapeD: (_seed, _x, _z, _u, _uDz, base) => base, shoreStrip: { lift: LIFT, forestFloor: 0, at } });
  return { terrain, vegetation, clutter, surface, seen };
}

/** 5,000 points in a band inland of the coast along its bays. */
function points(terrain: Awaited<ReturnType<typeof world>>["terrain"]): [number, number][] {
  const out: [number, number][] = [];
  let state = 12345;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  while (out.length < 5000) {
    const z = next() * 800;
    let shore = NaN;
    for (let x = -700; x < 100; x += 4) {
      if (terrain.elevationSampleAt(SEED, x, z).h > 0) {
        shore = x;
        break;
      }
    }
    if (Number.isNaN(shore)) continue;
    out.push([shore - 10 + next() * 260, z]);
  }
  return out;
}

describe("the shore strip's hook is handed the ground's height", () => {
  it("is handed the sample's own height by shoreHeight, and every value is the same as with a hook that reads the world", async () => {
    const used = await world(true);
    const pts = points(used.terrain);
    const readUsed = (w: Awaited<ReturnType<typeof world>>): string[] => {
      const rows: string[] = [];
      for (const [x, z] of pts) {
        const s = w.terrain.elevationSampleAt(SEED, x, z);
        const classes = [0, 3, 6, 9].map((c) => w.clutter.clutterDensity(SEED, c, x, z));
        const surf = w.surface.classifySurface(SEED, x, z, s.h, Math.hypot(s.dx, s.dz));
        rows.push(
          JSON.stringify([
            w.terrain.shoreHeight(SEED, x, z, s.h),
            w.vegetation.forestDensity(SEED, x, z),
            w.vegetation.forestDensity(SEED, x, z, s),
            w.vegetation.alderHabitat(SEED, x, z, s),
            w.clutter.groundCover(SEED, x, z, s),
            classes,
            surf,
          ], (_k, v) => (typeof v === "number" && Object.is(v, -0) ? "-0" : v)),
        );
      }
      for (let cls = 0; cls < 14; cls++) {
        for (let i = 0; i < 25; i++) rows.push(JSON.stringify(w.clutter.clutterInCell(SEED, cls, i * 3 - 20, i * 2 + cls)));
      }
      return rows;
    };
    const a = readUsed(used);
    const handed = used.seen.slice();
    const ignoring = await world(false);
    const b = readUsed(ignoring);
    expect(a.length).toBe(b.length);
    let differing = 0;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) differing++;
    expect(differing).toBe(0);
    // Teeth: the answers are not all the same, nor all zero, and the hook was never handed nothing.
    const lifted = pts.filter(([x, z]) => used.terrain.shoreHeight(SEED, x, z, 0) !== 0).length;
    expect(lifted).toBeGreaterThan(1000);
    expect(new Set(a).size).toBeGreaterThan(1000);
    expect(handed.length).toBeGreaterThan(0);
    expect(handed.filter((h) => h === undefined || Number.isNaN(h)).length).toBe(0);
  });

  it("hands shoreHeight's own h to the hook, as given", async () => {
    const w = await world(true);
    w.seen.length = 0;
    for (let i = 0; i < 50; i++) w.terrain.shoreHeight(SEED, i * 7, i * 3, i * 0.37 - 5);
    expect(w.seen).toEqual(Array.from({ length: 50 }, (_v, i) => i * 0.37 - 5));
  });
});
