import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import type { CoastOverlay } from "../../src/sim/olympic.js";
import { loadValleyWorld, plain, rng } from "../helpers/valleyWorld.js";

/**
 * The reads a game with valleys asked of the engine: the natural ground (`valleyGroundAt`), the estuary's profile (`estuaryProfileAt`) and the place's clearing by seed.
 */
const SEEDS = [20261121, 7, 42, 99];
const KS = [-1, 0, 1, 2];

/** A place with hooks of its own: its shape raises a hill over a band of the coast, so that the sample and the natural ground differ there. */
const hilly = (extra: Partial<CoastOverlay> = {}): CoastOverlay => plain({
  shapeD: (_seed, x, z, _u, _uDz, base) => (x * x + z * z < 160000 ? { h: base.h + 7, dx: base.dx + 0.01, dz: base.dz } : base),
  ...extra,
});

describe("valleyGroundAt", () => {
  for (const [name, place] of [["a plain place", plain({ valleys: {} })], ["a place with a shape of its own", hilly({ valleys: {} })]] as const) {
    it(`is valleyPadOver(valleyGroundOver(coastGround)) to the bit over thousands of points, in ${name}`, async () => {
      const world = await loadValleyWorld(place);
      const o = world.olympic;
      let points = 0;
      let changedByValley = 0;
      let changedByPad = 0;
      let differFromSample = 0;
      for (const seed of SEEDS) {
        for (const k of KS) {
          const z0 = o.valleyZAt(seed, k) as number;
          const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
          const rand = rng(seed + 31 * k);
          for (let n = 0; n < 160; n++) {
            // The mouth, the estuary, the bend where the road inland leaves the highway, and beyond.
            const x = cx - 300 + rand() * 2600;
            const z = z0 - 700 + rand() * 1400;
            const coast = o.coastGround(seed, x, z);
            const over = o.valleyGroundOver(seed, x, z, coast.u, coast.uDz, coast.ground);
            const want = o.valleyPadOver(seed, x, z, over);
            const got = o.valleyGroundAt(seed, x, z);
            expect(Object.is(got.h, want.h)).toBe(true);
            expect(Object.is(got.dx, want.dx)).toBe(true);
            expect(Object.is(got.dz, want.dz)).toBe(true);
            if (over.h !== coast.ground.h) changedByValley++;
            if (want.h !== over.h) changedByPad++;
            if (world.sample(seed, x, z).h !== got.h) differFromSample++;
            points++;
          }
        }
      }
      expect(points).toBe(SEEDS.length * KS.length * 160);
      // The valley's stage does change the ground over this region, and the sample (the place's shape, the road's corridors) differs from the natural ground in places.
      expect(changedByValley).toBeGreaterThan(300);
      expect(differFromSample).toBeGreaterThan(50);
      console.log(`valleyGroundAt: ${points} points, ${changedByValley} under the valley's stage, ${changedByPad} under the pad, ${differFromSample} where the sample differs`);
    }, timeLimit(120_000));
  }

  it("leaves the shape's hill out and is the coast's own ground where no valley reaches", async () => {
    const world = await loadValleyWorld(hilly({ valleys: {} }));
    const o = world.olympic;
    // Inside the hill, away from every valley's reach and the highway's corridors, the sample has the +7 m of the shape and the natural ground does not.
    let seen = 0;
    for (const seed of SEEDS) {
      // The hill stands within 400 m of the origin.
      const px = 0;
      const pz = 0;
      const inHill = o.valleyGroundAt(seed, px, pz).h;
      const coast = o.coastGround(seed, px, pz);
      const sample = world.sample(seed, px, pz).h;
      if (Math.abs(sample - inHill - 7) < 1e-9) seen++;
      expect(Object.is(inHill, o.valleyPadOver(seed, px, pz, o.valleyGroundOver(seed, px, pz, coast.u, coast.uDz, coast.ground)).h)).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
    const off = await loadValleyWorld(plain());
    for (const seed of SEEDS) {
      for (const [x, z] of [[0, 0], [-300, 900], [450, -1200]] as const) {
        const coast = off.olympic.coastGround(seed, x, z);
        const got = off.olympic.valleyGroundAt(seed, x, z);
        expect(Object.is(got.h, coast.ground.h)).toBe(true);
        expect(Object.is(got.dx, coast.ground.dx)).toBe(true);
        expect(Object.is(got.dz, coast.ground.dz)).toBe(true);
      }
    }
  }, timeLimit(60_000));
});

describe("estuaryProfileAt", () => {
  it("is null with no valleys and seaward of the channel, and is the ribbon's estuary station field for field", async () => {
    const off = await loadValleyWorld(plain());
    expect(off.olympic.estuaryProfileAt(7, 0, 500)).toBeNull();
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const o = world.olympic;
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    let stations = 0;
    for (const seed of SEEDS) {
      for (const k of KS) {
        const v = hooks.valley(seed, k);
        expect(o.estuaryProfileAt(seed, k, v.cx - 600)).toBeNull();
        const rand = rng(seed ^ (k * 977));
        for (let n = 0; n < 40; n++) {
          const x = v.cx + v.sb - 200 + rand() * (v.le + 400);
          const want = hooks.estuary(seed, k, x);
          const got = o.estuaryProfileAt(seed, k, x);
          if (want === null) { expect(got).toBeNull(); continue; }
          const g = got as NonNullable<typeof got>;
          expect(g.axisZ).toBe(want.a);
          expect(g.axisDz).toBe(want.aD);
          expect(g.floor).toBe(want.fl);
          expect(g.basin).toBe(want.basin);
          expect(g.channel).toBe(want.chan);
          expect(g.river).toBe(want.river);
          expect(g.basinHalfP).toBe(want.basin > 0 ? want.wbP : 0);
          expect(g.basinHalfM).toBe(want.basin > 0 ? want.wbM : 0);
          expect(g.channelHalfP).toBe(want.chan > 0 ? 60 * want.kcP : 0);
          expect(g.channelHalfM).toBe(want.chan > 0 ? 60 * want.kcM : 0);
          expect(g.narrowsX).toBe(v.cx + v.sb);
          expect(g.headX).toBe(v.cx + v.sb + v.le);
          expect(g.level).toBe(0);
          expect(g.wetP).toBeLessThanOrEqual(g.dryP);
          expect(g.wetM).toBeLessThanOrEqual(g.dryM);
          stations++;
        }
      }
    }
    expect(stations).toBeGreaterThan(400);
  }, timeLimit(60_000));

  it("brackets the ribbon's own waterline: the water's edge on each bank lies between wet and dry, and the ground inside wet is under the sea's level", async () => {
    const world = await loadValleyWorld(plain({ valleys: {} }));
    const o = world.olympic;
    const { RIBBON_LEVELS, ribbonCell, ribbonColumns, ribbonStations } = await import("../../src/game/riverRibbon.js");
    const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
    let waterlines = 0;
    let worstOut = 0;
    let wetUnder = 0;
    for (const seed of SEEDS) {
      for (const k of KS) {
        const v = hooks.valley(seed, k);
        const rand = rng(seed ^ (k * 31));
        for (let n = 0; n < 10; n++) {
          const x = v.cx + v.sb + 360 + rand() * Math.max(v.le - 520, 1);
          const i = Math.floor(x / (RIBBON_LEVELS[0]?.cell as number));
          const arrays = ribbonCell(hooks, seed, k, 0, i);
          if (arrays === null) continue;
          const columns = ribbonColumns(0);
          const j = Math.floor(rand() * ribbonStations(0));
          // The road inland keeps to one bank, whose corridor stands over the estuary's bank near the mouth: the other is read.
          const bank = v.side > 0 ? -1 : 1;
          const c = bank > 0 ? columns - 2 : 1;
          const at = j * columns + c;
          const px = arrays.positions[3 * at] as number;
          const pz = arrays.positions[3 * at + 2] as number;
          if (pz === 0) continue;
          const p = o.estuaryProfileAt(seed, k, px) as NonNullable<ReturnType<typeof o.estuaryProfileAt>>;
          const off = bank > 0 ? pz - p.axisZ : p.axisZ - pz;
          const wet = bank > 0 ? p.wetP : p.wetM;
          const dry = bank > 0 ? p.dryP : p.dryM;
          // The ribbon's waterline columns carry an overhang under the ground (RIBBON_OVERHANG_ESTUARY: up to 8 m).
          expect(off).toBeGreaterThan(wet - 8);
          expect(off).toBeLessThan(dry + 8);
          worstOut = Math.max(worstOut, off - dry, wet - off);
          // Inside the basin's flat, the ground is under the sea.
          const probe = o.valleyGroundAt(seed, px, p.axisZ + bank * 0.5 * wet);
          if (probe.h < 0) wetUnder++;
          waterlines++;
        }
      }
    }
    expect(waterlines).toBeGreaterThan(60);
    expect(wetUnder).toBeGreaterThan(0.9 * waterlines);
    console.log(`estuaryProfileAt: ${waterlines} waterlines bracketed, worst outside the bracket ${worstOut.toFixed(2)} m, ${wetUnder} half-wet probes under the sea`);
  }, timeLimit(120_000));
});

describe("the place's clearing", () => {
  const RECT = { x0: 300, z0: 1200, x1: 700, z1: 1600 };

  async function instancesIn(place: CoastOverlay, seed: number, cx: number, cz: number): Promise<{ inside: number[]; all: number[] }> {
    await loadValleyWorld(place);
    const { clutterInRect, TRAILHEAD_CLEARING } = await import("../../src/sim/clutter.js");
    const inside: number[] = [];
    const all: number[] = [];
    for (let cls = 0; cls < 12; cls++) {
      let n = 0;
      let m = 0;
      for (const i of clutterInRect(seed, cls, RECT.x0, RECT.z0, RECT.x1, RECT.z1)) {
        m++;
        const dx = i.x - cx;
        const dz = i.z - cz;
        if (dx * dx + dz * dz < TRAILHEAD_CLEARING * TRAILHEAD_CLEARING) n++;
      }
      inside.push(n);
      all.push(m);
    }
    return { inside, all };
  }

  it("takes z as a number or as a function of the seed: the constant form is unchanged, and the function's z is read for each seed", async () => {
    const seed = 20261121;
    const bare = await instancesIn(plain(), seed, 500, 1400);
    // Put the clearing where the bare world has tall clutter, found by looking.
    await loadValleyWorld(plain());
    const { clutterInRect } = await import("../../src/sim/clutter.js");
    let cz = NaN;
    let cxx = NaN;
    for (let cls = 0; cls < 12 && Number.isNaN(cz); cls++) {
      for (const i of clutterInRect(seed, cls, RECT.x0, RECT.z0, RECT.x1, RECT.z1)) {
        cxx = i.x; cz = i.z;
        break;
      }
    }
    expect(Number.isNaN(cz)).toBe(false);
    const bareAt = await instancesIn(plain(), seed, cxx, cz);
    const constant = await instancesIn(plain({ clearing: { z: cz, x: () => cxx } }), seed, cxx, cz);
    const byFunction = await instancesIn(plain({ clearing: { z: (s: number) => (s === seed ? cz : cz + 5000), x: () => cxx } }), seed, cxx, cz);
    const otherSeed = await instancesIn(plain({ clearing: { z: (s: number) => (s === seed ? cz : cz + 5000), x: () => cxx } }), seed + 1, cxx, cz);
    const bareOther = await instancesIn(plain(), seed + 1, cxx, cz);
    expect(bare.all.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    // The constant and the function with the same z clear the same ground, and it is not nothing: some class is emptied inside the disc.
    expect(byFunction.inside).toEqual(constant.inside);
    expect(byFunction.all).toEqual(constant.all);
    expect(constant.inside.reduce((a, b) => a + b, 0)).toBeLessThan(bareAt.inside.reduce((a, b) => a + b, 0));
    // A class that stands tall is emptied in the disc, the others are as they were.
    for (let cls = 0; cls < 12; cls++) expect(constant.inside[cls] === 0 || constant.inside[cls] === bareAt.inside[cls]).toBe(true);
    // For another seed the function puts the clearing 5 km away: the disc here is as it was.
    expect(otherSeed.inside).toEqual(bareOther.inside);
  }, timeLimit(120_000));
});
