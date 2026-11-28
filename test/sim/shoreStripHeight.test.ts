import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";

/**
 * The shore strip's hook is handed the ground's own height (`TerrainVariant.shoreStrip.at`'s `h`). Two fresh module
 * instances stand for the two worlds, since a coast is registered once a module: in one the hook answers from the
 * height it is handed (and from nothing if it is handed none), in the other it ignores `h` and reads the world.
 * Every value must be the same to the bit.
 *
 * The last block drives the real callers (the beach, the forest's ground, the wildlife's cells, the clutter's
 * instances and their tint, a ring's samples, a rock face's patch, the cliff modules' tint) against a hook that
 * records each `(x, z, h)` it is handed: `h` is either absent or the ground's own height there, to the bit.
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
  }, timeLimit(120_000));

  it("hands shoreHeight's own h to the hook, as given", async () => {
    const w = await world(true);
    w.seen.length = 0;
    for (let i = 0; i < 50; i++) w.terrain.shoreHeight(SEED, i * 7, i * 3, i * 0.37 - 5);
    expect(w.seen).toEqual(Array.from({ length: 50 }, (_v, i) => i * 0.37 - 5));
  }, timeLimit(120_000));

  it("asks the hook without the height where the caller says it is not the ground's own, and computes the rest from it as before", async () => {
    const w = await world(false);
    w.seen.length = 0;
    const pts = points(w.terrain).slice(0, 200);
    for (const [x, z] of pts) {
      const h = w.terrain.elevationSampleAt(SEED, x, z).h;
      expect(Object.is(w.terrain.shoreHeight(SEED, x, z, h, false), w.terrain.shoreHeight(SEED, x, z, h))).toBe(true);
    }
    expect(w.seen.length).toBe(400);
    expect(w.seen.filter((h) => h === undefined).length).toBe(200);
  }, timeLimit(120_000));
});

/** What the hook was handed, tallied: `h` the ground's own height to the bit, or not given, or something else. */
type Tally = { own: number; unhanded: number; wrong: number; firstWrong: string };

async function recordingWorld() {
  vi.resetModules();
  await import("../../src/sim/montane.js");
  const { registerOlympic } = await import("../../src/sim/olympic.js");
  await import("../../src/sim/passes/elevation.js");
  await import("../../src/sim/passes/trees.js");
  await import("../../src/sim/passes/clutter.js");
  await import("../../src/sim/passes/cliffs.js");
  const terrain = await import("../../src/sim/terrain.js");
  const tally: Tally = { own: 0, unhanded: 0, wrong: 0, firstWrong: "" };
  const at = (seed: number, x: number, z: number, h?: number): number => {
    const ground = terrain.elevationSampleAt(seed, x, z).h;
    if (h === undefined) tally.unhanded++;
    else if (Object.is(h, ground)) tally.own++;
    else {
      tally.wrong++;
      if (tally.firstWrong === "") tally.firstWrong = `(${x}, ${z}): handed ${h}, the ground is ${ground}`;
    }
    return weightOf(x, z) * dry(ground);
  };
  registerOlympic({ tunables: {}, shapeD: (_seed, _x, _z, _u, _uDz, base) => base, shoreStrip: { lift: LIFT, forestFloor: 0, at }, beach: {} });
  const reset = (): void => {
    tally.own = 0;
    tally.unhanded = 0;
    tally.wrong = 0;
    tally.firstWrong = "";
  };
  return {
    terrain,
    tally,
    reset,
    vegetation: await import("../../src/sim/vegetation.js"),
    clutter: await import("../../src/sim/clutter.js"),
    beach: await import("../../src/sim/beach.js"),
    wildlife: await import("../../src/game/wildlifeField.js"),
    instances: await import("../../src/game/clutterInstances.js"),
    clipmap: await import("../../src/game/clipmap.js"),
    facePatches: await import("../../src/game/facePatches.js"),
    cliffs: await import("../../src/game/cliffInstances.js"),
  };
}

describe("every call the real callers make hands the hook the ground's own height, or none", () => {
  it("the beach, the forest's ground and the wildlife's cells", async () => {
    const w = await recordingWorld();
    const pts = points(w.terrain);
    w.reset();
    const out: unknown[] = [];
    for (const [x, z] of pts) w.beach.beachInCell(SEED, Math.floor(x / w.beach.BEACH_CELL), Math.floor(z / w.beach.BEACH_CELL), out as never[]);
    expect(out.length).toBeGreaterThan(0);
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
    w.reset();
    let standing = 0;
    for (const [x, z] of pts) if (w.wildlife.forestGround(SEED, x, z)) standing++;
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
    expect(standing).toBeGreaterThan(0);
    w.reset();
    for (const [x, z] of pts) {
      const s = w.terrain.elevationSampleAt(SEED, x, z);
      w.vegetation.forestDensity(SEED, x, z);
      w.vegetation.forestDensity(SEED, x, z, s);
      w.vegetation.alderHabitat(SEED, x, z, s);
    }
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
    w.reset();
    let units = 0;
    for (const [x, z] of pts) {
      for (let species = 0; species <= w.wildlife.SPECIES_SQUIRREL; species++) {
        const cell = w.wildlife.WILDLIFE_CELL[species] as number;
        if (w.wildlife.wildlifeUnitInCell(SEED, species, Math.floor(x / cell), Math.floor(z / cell)) !== null) units++;
      }
    }
    expect(units).toBeGreaterThan(0);
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
  }, timeLimit(120_000));

  it("the clutter's cells and the tint written for their instances", async () => {
    const w = await recordingWorld();
    const pts = points(w.terrain).slice(0, 1500);
    w.reset();
    const buf = new Float32Array(4);
    let instances = 0;
    for (const [x, z] of pts) {
      for (let cls = 0; cls < 14; cls++) {
        const size = w.clutter.clutterCell(cls);
        const inst = w.clutter.clutterInCell(SEED, cls, Math.floor(x / size), Math.floor(z / size));
        if (inst === null) continue;
        instances++;
        w.instances.writeFoliage(SEED, inst, buf, 0, w.instances.trampleFrame(SEED, inst));
      }
    }
    expect(instances).toBeGreaterThan(500);
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
  }, timeLimit(120_000));

  it("a ring's samples and a rock face's patches", async () => {
    const w = await recordingWorld();
    const pts = points(w.terrain);
    const [cx, cz] = pts[0] as [number, number];
    w.reset();
    w.clipmap.createRingSamples(SEED, 0, cx, cz);
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
    w.reset();
    let patches = 0;
    for (const [x, z] of pts.slice(0, 600)) {
      const patch = w.facePatches.facePatchGeometry(SEED, Math.floor(x / w.facePatches.PATCH_CELL), Math.floor(z / w.facePatches.PATCH_CELL), w.facePatches.PATCH_FAR_SPACING, w.facePatches.NO_STITCH);
      if (patch !== null) patches++;
    }
    expect(patches).toBeGreaterThan(0);
    expect(w.tally.own).toBeGreaterThan(500);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
  }, timeLimit(120_000));

  it("the cliff modules' tint asks the hook unhanded, every time", async () => {
    const w = await recordingWorld();
    const field = await import("../../src/game/cliffField.js");
    // A camera by a module the field lays at full density on this coast whose ground is under 9 m, where the tint
    // asks the strip. Each tinted module's canopy read (`forestDensity`) asks the hook once, with the ground's own
    // height; its surface class asks it once more where the ground is under 9 m (`COAST_FADE_END`), and that call
    // hands nothing.
    const cam = { x: -666, z: 1016 };
    const { x: ox, z: oz } = field.cliffOrigin(cam.x, cam.z);
    const rings = field.CLIFF_RINGS.high;
    const tinted = field.cliffBands(field.createCliffCollector(SEED, 1).collect(cam.x, cam.z, rings[2]), ox, oz, rings).flat();
    const low = tinted.filter((m) => w.terrain.elevationSampleAt(SEED, m.x, m.z).h < 9).length;
    expect(low).toBeGreaterThan(0);
    w.reset();
    const lists = w.cliffs.createCliffLists(SEED, "high", 1);
    lists.rebuild(cam.x, cam.z, () => true);
    expect(lists.lists.reduce((n, row) => n + row.reduce((m, list) => m + list.count, 0), 0)).toBe(tinted.length);
    expect(w.tally.wrong, w.tally.firstWrong).toBe(0);
    expect(w.tally.unhanded).toBe(low);
    expect(w.tally.own).toBe(tinted.length);
  }, timeLimit(120_000));
});
