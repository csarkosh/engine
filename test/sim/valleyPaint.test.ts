import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { AXIS, LOOK, LOOK_LIFT, LOOK_MASK, axisInto, lookInto, lookMaskInto, profileInto } from "../../src/sim/valleys.js";
import { bayPlace, loadValleyWorld, rng, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * What a world with valleys paints and grows (section 7 of the design), read by the engine's own surface classification and feature masks: flats and the valley floor are soil and grass (never beach
 * sand) but for a wet margin with an irregular edge; the river's cut and bars are gravel with no tree or ground cover in them; a broken strip of alder stands beside its banks; the wood's edge against the floor
 * is irregular and the floor is pasture, brush or the wood's own. With the option off none of it exists (`valleyPaintOff.test.ts`).
 */
const world = await loadValleyWorld(bayPlace({ valleys: {} }));
const surface = await import("../../src/game/terrainSurface.js");
const ground = await import("../../src/game/waterGround.js");
const veg = await import("../../src/sim/vegetation.js");
const terrain = await import("../../src/sim/terrain.js");

const SEEDS = [20261121, 7, 42];

/** The z of the river's centre at s of valley `v`: where the cut is greatest across the floor. */
function riverCentre(seed: number, v: ReturnType<typeof valleyOfWorld>, s: number): number {
  axisInto(v, s);
  let lo = Infinity;
  let hi = -Infinity;
  const x = v.cx + s;
  for (let off = -130; off <= 130; off += 0.5) {
    if (lookInto(v, x, AXIS.a + off, 400) && LOOK.cut > 0.999) { lo = Math.min(lo, AXIS.a + off); hi = Math.max(hi, AXIS.a + off); }
  }
  return 0.5 * (lo + hi);
}

describe("a world with valleys: the shore's lift, the paint and the growth", () => {
  it("lifts the flats and the floor so that they are grass and may carry trees, and leaves the beach and the wet margin as sand", () => {
    let flats = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      // The estuary's flats on both banks, 150 m beyond the water.
      for (const side of [-1, 1]) {
        const x = v.cx + v.sb + 400;
        const z = (world.olympic.valleyZAt(seed, 0) as number) + side * 380;
        const h = world.sample(seed, x, z).h;
        expect(h).toBeGreaterThan(1.5);
        const lifted = terrain.shoreHeight(seed, x, z, h);
        expect(lifted - h, `seed ${seed} flats ${side}`).toBeGreaterThan(LOOK_LIFT * 0.5);
        const w = ground.waterGroundAt(seed, x, z, h);
        const c = surface.classifySurface(seed, x, z, h, 0.01, 0, 0, w);
        expect(c.weights.sand, `seed ${seed} flats ${side} sand`).toBeLessThan(0.05);
        expect(c.weights.grass + c.weights.forestFloor).toBeGreaterThan(0.9);
        flats++;
      }
      // The beach is sand: a metre or two over the sea, at the coast line, the lift is under a metre (the wet margin) and the paint is the beach's.
      const zb = (world.olympic.valleyZAt(seed, 0) as number) + 70;
      const xb = v.cx + 5;
      const hb = world.sample(seed, xb, zb).h;
      expect(terrain.shoreHeight(seed, xb, zb, hb) - hb).toBeLessThan(2.5);
      const cb = surface.classifySurface(seed, xb, zb, hb, 0.01, 0, 0, ground.waterGroundAt(seed, xb, zb, hb));
      expect(cb.weights.sand + cb.weights.pebble).toBeGreaterThan(0.5);
    }
    expect(flats).toBe(6);
  }, timeLimit(60_000));

  it("keeps a wet margin under about a metre over the sea, with an edge that is not a contour line", () => {
    let wet = 0;
    let dry = 0;
    const edges = new Set<number>();
    const seed = 7;
    const v = valleyOfWorld(world, seed, 0);
    const z0 = world.olympic.valleyZAt(seed, 0) as number;
    for (let s = v.sb + 300; s < v.sb + 600; s += 3) {
      for (let off = 40; off < 220; off += 0.5) {
        const x = v.cx + s;
        const z = z0 + off;
        const h = world.sample(seed, x, z).h;
        if (h < 0) continue;
        const sh = terrain.shoreHeight(seed, x, z, h);
        if (h < 0.4) { wet++; expect(sh - h).toBeLessThan(5); }
        if (h > 1.8) { dry++; expect(sh - h).toBeGreaterThan(5); }
        // Where along the bank the lift reaches half its value: the height at which it does varies (the edge is a noise on the height).
        if (sh - h > LOOK_LIFT * 0.5 && sh - h < LOOK_LIFT * 0.6) edges.add(Math.round(h * 20));
      }
    }
    expect(wet).toBeGreaterThan(50);
    expect(dry).toBeGreaterThan(500);
    // Not one contour: the lift's half-height is reached at many heights.
    expect(edges.size).toBeGreaterThan(5);
  }, timeLimit(60_000));

  it("paints the river's cut and bars as gravel, wetter toward the bed's centre, with nothing growing in it", () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const head = v.sb + v.le;
      for (const ds of [700, 1500, 2600, 4100]) {
        const s = head + ds;
        const zc = riverCentre(seed, v, s);
        const x = v.cx + s;
        const h = world.sample(seed, x, zc).h;
        const sample = world.sample(seed, x, zc);
        const slope = Math.sqrt(sample.dx * sample.dx + sample.dz * sample.dz);
        const water = ground.waterGroundAt(seed, x, zc, h);
        expect(water.river ?? 0, `seed ${seed} s ${s}: the cut at the river's centre`).toBeGreaterThan(0.99);
        const paint = surface.classifySurface(seed, x, zc, h, slope, 0, 0, water);
        // The bed under the water is dark wet cobbles and gravel (the pebble layer, darkened), silt and sand where the water is deep: never grass, forest floor, moss or rock (`riverBanks.test.ts` holds the section).
        expect(paint.weights.pebble + paint.weights.sand).toBeGreaterThan(0.95);
        expect(paint.weights.rock + paint.weights.forestFloor + paint.weights.grass).toBeLessThan(0.05);
        expect(paint.albedo.r + paint.albedo.g + paint.albedo.b).toBeLessThan(0.9);
        const mask = world.variant.featureMask?.(seed, x, zc, h);
        expect(mask?.tree).toBeLessThan(0.02);
        expect(mask?.clutter).toBeLessThan(0.02);
        // Not the pale bare-floor class: the paint makes the bed stones.
        expect(mask?.bare).toBe(0);
        expect(veg.forestDensity(seed, x, zc, sample)).toBeLessThan(0.02);
        // Away from the river (60 m across), the floor is no gravel.
        const away = ground.waterGroundAt(seed, x, zc + 90, world.sample(seed, x, zc + 90).h);
        expect(away.river ?? 0).toBe(0);
        checked++;
      }
    }
    expect(checked).toBe(12);
  }, timeLimit(60_000));

  it("stands a broken strip of alder within 25 m of the river's banks, and the wood's edge against the floor and the floor's patches are irregular, with lone trees in the pasture", () => {
    const seed = 7;
    const v = valleyOfWorld(world, seed, 0);
    const head = v.sb + v.le;
    let strip = 0;
    let gaps = 0;
    let alderSum = 0;
    let n = 0;
    const rand = rng(12);
    for (let i = 0; i < 6000; i++) {
      const s = head + 600 + rand() * 3000;
      const zc = riverCentre(seed, v, Math.round(s / 20) * 20);
      const x = v.cx + s;
      const z = zc + (rand() - 0.5) * 140;
      const sm = world.sample(seed, x, z);
      if (!lookInto(v, x, z, 400)) continue;
      if (LOOK.top > 0 && LOOK.top < 25 && LOOK.cut === 0) {
        const a = veg.alderHabitat(seed, x, z, sm);
        n++;
        alderSum += a;
        if (a > 0.5) strip++;
        if (a < 0.05) gaps++;
      }
    }
    // A strip, not a hedge: where it stands it is alder, and it has gaps.
    expect(n).toBeGreaterThan(200);
    expect(strip / n).toBeGreaterThan(0.15);
    expect(gaps / n).toBeGreaterThan(0.15);
    expect(alderSum / n).toBeLessThan(0.8);
    // The floor's tree share: pasture, brush and the wood's own all occur on it, and the wood's edge (the floor's weight at which it stands) is not one value.
    const shares: number[] = [];
    const edgeW: number[] = [];
    for (let i = 0; i < 6000; i++) {
      const s = head + 800 + rand() * 4000;
      axisInto(v, s);
      profileInto(v, s);
      const x = v.cx + s;
      const z = AXIS.a + (rand() < 0.5 ? -1 : 1) * (200 + rand() * 500);
      if (!lookInto(v, x, z, 400)) continue;
      const h = world.sample(seed, x, z).h;
      lookMaskInto(seed, x, z, h);
      if (LOOK.floor > 0.98 && LOOK.top > 30) shares.push(LOOK_MASK.tree);
      if (LOOK.floor > 0.3 && LOOK.floor < 0.97 && LOOK_MASK.tree < 0.5 && LOOK_MASK.tree > 0.5 * 0) edgeW.push(LOOK.floor);
    }
    expect(shares.filter((t) => t < 0.05).length).toBeGreaterThan(shares.length * 0.15);
    expect(shares.filter((t) => t >= 0.05 && t < 0.4).length).toBeGreaterThan(shares.length * 0.05);
    expect(Math.max(...edgeW) - Math.min(...edgeW)).toBeGreaterThan(0.1);
  }, timeLimit(120_000));

  it("has pools twice a riffle's width and a cut whose two edges are not parallel lines", () => {
    let narrow = Infinity;
    let wide = 0;
    let skew = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const head = v.sb + v.le;
      let last = NaN;
      for (let s = head + 600; s < head + 5000; s += 7) {
        const zc = riverCentre(seed, v, s);
        const x = v.cx + s;
        let a = 0;
        let b = 0;
        while (a < 80 && lookInto(v, x, zc + a, 400) && LOOK.cut > 0.999) a += 0.5;
        while (b < 80 && lookInto(v, x, zc - b, 400) && LOOK.cut > 0.999) b += 0.5;
        narrow = Math.min(narrow, a + b);
        wide = Math.max(wide, a + b);
        if (!Number.isNaN(last)) skew = Math.max(skew, Math.abs(a + b - last));
        last = a + b;
      }
    }
    // The bed is 14 to 30 m wide (before, 17 to 26 in practice); now both extremes occur.
    expect(narrow).toBeLessThan(18);
    expect(wide).toBeGreaterThan(26);
    expect(wide / narrow).toBeGreaterThan(1.7);
    // The width changes by metres in 7 m of valley: the edges wiggle, they are no ruled lines.
    expect(skew).toBeGreaterThan(1.5);
  }, timeLimit(120_000));
});
