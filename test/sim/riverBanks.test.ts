import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { bayPlace, loadValleyWorld, valleyOfWorld } from "../helpers/valleyWorld.js";

/**
 * A river's bed and banks as the paint and the growth have them (`classifySurface`, `waterGroundAt`, `lookMaskInto`), read against the river's own section: the ground's height over the water's level and the cut's shares,
 * never slope or height over the sea.
 */
const world = await loadValleyWorld(bayPlace({ valleys: {} }));
const surface = await import("../../src/game/terrainSurface.js");
const ground = await import("../../src/game/waterGround.js");

const SEEDS = [20261121, 7, 42];
const HEAD_OFFSETS = [700, 1500, 2600, 4100];

type Probe = { over: number; river: number; inner: number; grass: number; floor: number; rock: number; sand: number; pebble: number; tree: number; clutter: number; r: number; g: number; b: number };

/** The paint and the mask at (x, z): the ground's height over the water (null where the river's section says nothing), the weights, the colour. */
function probe(seed: number, x: number, z: number): Probe | null {
  const s = world.sample(seed, x, z);
  const w = ground.waterGroundAt(seed, x, z, s.h);
  if (w.over === undefined) return null;
  const c = surface.classifySurface(seed, x, z, s.h, Math.hypot(s.dx, s.dz), 0, 0, w);
  const m = world.variant.featureMask?.(seed, x, z, s.h);
  return {
    over: w.over, river: w.river ?? 0, inner: w.inner ?? 0, grass: c.weights.grass, floor: c.weights.forestFloor, rock: c.weights.rock, sand: c.weights.sand, pebble: c.weights.pebble,
    tree: m?.tree ?? 1, clutter: m?.clutter ?? 1, r: c.albedo.r, g: c.albedo.g, b: c.albedo.b,
  };
}

/** The river's stations of a seed's valley, each with the section's numbers the camera views are made of. */
function stations(seed: number): { x: number; zc: number; level: number; hw: number; runP: number; runM: number }[] {
  const v = valleyOfWorld(world, seed, 0);
  const head = v.cx + v.sb + v.le;
  const river = world.variant.river!;
  const out: { x: number; zc: number; level: number; hw: number; runP: number; runM: number }[] = [];
  for (const ds of HEAD_OFFSETS) {
    const r = river.station(seed, 0, head + ds);
    if (r !== null) out.push({ x: head + ds, zc: r.zc, level: r.level, hw: r.bedHalf, runP: r.runP, runM: r.runM });
  }
  return out;
}

describe("a river's bed", () => {
  it("is wet cobbles and gravel (the pebble layer) under the level, never grass, forest floor, moss or rock, with nothing growing on it", () => {
    let under = 0;
    for (const seed of SEEDS) {
      for (const st of stations(seed)) {
        for (const side of [-1, 1]) {
          const reach = side > 0 ? st.hw + st.runP : st.hw + st.runM;
          for (let t = 0; t < reach; t += 0.5) {
            const p = probe(seed, st.x, st.zc + side * t);
            if (p === null || p.over > -0.1) continue;
            under++;
            expect(p.grass + p.floor + p.rock, `seed ${seed} x ${st.x} side ${side} t ${t}`).toBeLessThan(0.02);
            expect(p.pebble + p.sand).toBeGreaterThan(0.98);
            expect(p.r + p.g + p.b).toBeLessThan(0.62);
            expect(p.tree).toBeLessThan(0.02);
            expect(p.clutter).toBeLessThan(0.02);
          }
        }
      }
    }
    expect(under).toBeGreaterThan(500);
  }, timeLimit(120_000));

  it("is sand and silt where the water is deep", () => {
    let deep = 0;
    let sand = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const head = v.cx + v.sb + v.le;
      const river = world.variant.river!;
      for (let s = 1000; s < 9000; s += 20) {
        const r = river.station(seed, 0, head + s);
        if (r === null || r.poolAmp < 0.9 || r.stage < 0.99) continue;
        for (const side of [-1, 1]) {
          for (let t = 0; t < r.bedHalf; t += 0.5) {
            const p = probe(seed, head + s, r.zc + side * t);
            if (p === null || p.over > -1.9) continue;
            deep++;
            sand += p.sand;
          }
        }
      }
    }
    expect(deep).toBeGreaterThan(20);
    expect(sand / deep).toBeGreaterThan(0.6);
  }, timeLimit(120_000));

  it("is an estuary's bed under the sea over a valley's floor: no grass, forest floor or rock", () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const z0 = world.olympic.valleyZAt(seed, 0) as number;
      for (let s = v.sb + 200; s < v.sb + v.le - 100; s += 25) {
        for (let off = -120; off <= 120; off += 4) {
          const x = v.cx + s;
          const z = z0 + off;
          const h = world.sample(seed, x, z).h;
          if (h > -0.3) continue;
          const p = probe(seed, x, z);
          if (p === null) continue;
          checked++;
          expect(p.grass + p.floor + p.rock, `seed ${seed} s ${s} off ${off}`).toBeLessThan(0.02);
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  }, timeLimit(120_000));
});
