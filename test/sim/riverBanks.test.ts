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
const clutterModule = await import("../../src/sim/clutter.js");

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

/** The bank on one side of the river along `count` stations `step` m apart from `s0` inland of the head: for each, the probes from the water's edge outward by `dt`. */
function bankRows(seed: number, side: number, s0: number, count: number, step: number, dt = 0.25): { st: { x: number; zc: number; hw: number; run: number }; rows: Probe[] }[] {
  const v = valleyOfWorld(world, seed, 0);
  const head = v.cx + v.sb + v.le;
  const river = world.variant.river!;
  const out: { st: { x: number; zc: number; hw: number; run: number }; rows: Probe[] }[] = [];
  for (let i = 0; i < count; i++) {
    const x = head + s0 + i * step;
    const r = river.station(seed, 0, x);
    if (r === null || r.stage < 0.99 || r.kind !== 0) continue;
    const run = side > 0 ? r.runP : r.runM;
    const rows: Probe[] = [];
    for (let t = r.bedHalf; t < r.bedHalf + run + 2; t += dt) {
      const p = probe(seed, x, r.zc + side * t);
      if (p !== null) rows.push(p);
    }
    out.push({ st: { x, zc: r.zc, hw: r.bedHalf, run }, rows });
  }
  return out;
}

const lum = (p: Probe): number => p.r + p.g + p.b;

describe("an estuary's wet margin", () => {
  it("is wet cobble and gravel up to the tide's margin over a valley's floor, not the beach's sand", () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const z0 = world.olympic.valleyZAt(seed, 0) as number;
      for (let s = v.sb + 200; s < v.sb + v.le - 100; s += 8) {
        for (let off = -200; off <= 200; off += 1) {
          const x = v.cx + s;
          const z = z0 + off;
          const h = world.sample(seed, x, z).h;
          if (h < 0.05 || h > 0.42) continue;
          const p = probe(seed, x, z);
          // (Where the river's own cut has begun the river's bank is read instead.)
          if (p === null || p.river > 0) continue;
          checked++;
          expect(p.sand, `seed ${seed} s ${s} off ${off} h ${h}`).toBeLessThan(0.2);
          expect(p.grass + p.floor + p.rock).toBeLessThan(0.06);
        }
      }
    }
    expect(checked).toBeGreaterThan(15);
  }, timeLimit(120_000));
});

describe("a river's wet band and banks", () => {
  it("darkens the ground from the level to about 0.4 m over it, by a width that is a noise along the bank", () => {
    const widths: number[] = [];
    let dark = 0;
    let rest = 0;
    let nDark = 0;
    let nRest = 0;
    for (const seed of SEEDS) {
      for (const side of [-1, 1]) {
        for (const { rows } of bankRows(seed, side, 1500, 40, 7)) {
          let w = 0;
          for (const p of rows) {
            if (p.over > 0 && p.over < 0.15 && p.river > 0.3) { dark += lum(p); nDark++; }
            if (p.over > 0.9 && p.over < 1.3 && p.river > 0.3 && p.inner < 0.2) { rest += lum(p); nRest++; }
            if (p.over > 0 && p.over < 0.7 && p.river > 0.3 && p.floor + p.pebble > 0.5 && lum(p) < 0.18) w = Math.max(w, p.over);
          }
          if (w > 0) widths.push(w);
        }
      }
    }
    expect(nDark).toBeGreaterThan(50);
    expect(nRest).toBeGreaterThan(20);
    expect(dark / nDark).toBeLessThan(rest / nRest);
    // The width of the dark band varies along the bank: it is not one contour.
    expect(widths.length).toBeGreaterThan(30);
    const mean = widths.reduce((a, b) => a + b, 0) / widths.length;
    const sd = Math.sqrt(widths.reduce((a, b) => a + (b - mean) * (b - mean), 0) / widths.length);
    expect(mean).toBeLessThan(0.75);
    expect(sd).toBeGreaterThan(0.04);
  }, timeLimit(120_000));

  it("is dark bare soil on a cut bank, and wet cobble grading to pale dry gravel on a bar", () => {
    let soil = 0;
    let soilN = 0;
    let wetCobble = 0;
    let wetN = 0;
    let wetLum = 0;
    let dryLum = 0;
    let dryN = 0;
    for (const seed of SEEDS) {
      for (const side of [-1, 1]) {
        for (const { rows } of bankRows(seed, side, 1200, 60, 11)) {
          for (const p of rows) {
            if (p.river < 0.3) continue;
            if (p.inner < 0.1 && p.over > 0.05 && p.over < 0.45) { soilN++; if (p.floor > 0.8) soil++; }
            if (p.inner > 0.7 && p.over > 0.02 && p.over < 0.2) { wetN++; wetLum += lum(p); if (p.pebble > 0.9) wetCobble++; }
            if (p.inner > 0.5 && p.over > 0.9 && p.over < 2.4 && p.river > 0.05) { dryN++; dryLum += lum(p); }
          }
        }
      }
    }
    expect(soilN).toBeGreaterThan(100);
    expect(soil / soilN).toBeGreaterThan(0.8);
    expect(wetN).toBeGreaterThan(20);
    expect(wetCobble / wetN).toBeGreaterThan(0.8);
    expect(dryN).toBeGreaterThan(20);
    expect(dryLum / dryN).toBeGreaterThan(1.5 * (wetLum / wetN));
  }, timeLimit(120_000));

  it("lets the grass take a cut bank's top by a ragged edge, not a line", () => {
    const edges: number[] = [];
    for (const seed of SEEDS) {
      for (const side of [-1, 1]) {
        for (const { st, rows } of bankRows(seed, side, 1500, 80, 3, 0.25)) {
          // The first place going outward, over the wet band, where the grass is over half the paint, as a distance from the bed's edge.
          let at = -1;
          for (let i = 0; i < rows.length; i++) {
            const p = rows[i] as Probe;
            if (p.inner < 0.1 && p.over > 0.5 && p.grass > 0.5) { at = i * 0.25; break; }
          }
          if (at >= 0 && at < st.run) edges.push(at);
        }
      }
    }
    expect(edges.length).toBeGreaterThan(40);
    const mean = edges.reduce((a, b) => a + b, 0) / edges.length;
    const sd = Math.sqrt(edges.reduce((a, b) => a + (b - mean) * (b - mean), 0) / edges.length);
    expect(sd).toBeGreaterThan(1);
  }, timeLimit(120_000));
});

describe("what grows along a river's banks", () => {
  /** The masks at the bank's top: for each seed, side and station, the points from 4 m inside the cut to 9 m beyond its top. */
  function bankMasks(): { top: number; over: number; tree: number; clutter: number; alder: number; river: number }[] {
    const out: { top: number; over: number; tree: number; clutter: number; alder: number; river: number }[] = [];
    for (const seed of SEEDS) {
      const v = valleyOfWorld(world, seed, 0);
      const head = v.cx + v.sb + v.le;
      const river = world.variant.river!;
      for (let i = 0; i < 70; i++) {
        const x = head + 1500 + i * 9;
        const r = river.station(seed, 0, x);
        if (r === null || r.stage < 0.99 || r.kind !== 0) continue;
        for (const side of [-1, 1]) {
          const run = side > 0 ? r.runP : r.runM;
          for (let t = 0; t < run + 9; t += 0.5) {
            const z = r.zc + side * (r.bedHalf + t);
            const h = world.sample(seed, x, z).h;
            const look = world.variant.valleyLook!(seed, x, z);
            if (look === null) continue;
            const m = world.variant.featureMask!(seed, x, z, h);
            out.push({ top: look.top, over: h - (look.level ?? -Infinity), tree: m.tree, clutter: m.clutter, alder: world.variant.valleyAlder!(seed, x, z, h), river: look.river });
          }
        }
      }
    }
    return out;
  }
  const rows = bankMasks();

  it("lets nothing grow under the level or in its wet band, and brings the cover in over the height above it", () => {
    const wet = rows.filter((r) => r.over < 0.4 && r.top < 0);
    const above = rows.filter((r) => r.over > 1.4 && r.top < 0 && r.top > -2.5);
    expect(wet.length).toBeGreaterThan(300);
    for (const r of wet) expect(r.clutter).toBeLessThan(0.05);
    expect(above.length).toBeGreaterThan(50);
    expect(above.reduce((a, r) => a + r.clutter, 0) / above.length).toBeGreaterThan(0.3);
  }, timeLimit(120_000));

  it("grows tall rough grass denser than the floor's within a few metres of the bank's top, broken where the pasture comes down to the water", () => {
    const near = rows.filter((r) => r.top > 0.5 && r.top < 3 && r.river > 0.9);
    const far = rows.filter((r) => r.top > 9 - 0.5 && r.top < 12 && r.river > 0.9);
    expect(near.length).toBeGreaterThan(300);
    const dense = near.filter((r) => r.clutter > 1.25).length / near.length;
    const open = near.filter((r) => r.clutter <= 1.05).length / near.length;
    // Most of the bank is boosted, some of it is not.
    expect(dense).toBeGreaterThan(0.4);
    expect(dense).toBeLessThan(0.95);
    expect(open).toBeGreaterThan(0.05);
    for (const r of far) expect(r.clutter).toBeLessThan(1.05);
    for (const r of near) expect(r.clutter).toBeLessThanOrEqual(1.5 + 1e-9);
  }, timeLimit(120_000));

  it("stands the alder strip at the bank's top, broken", () => {
    const lip = rows.filter((r) => r.top > -1.5 && r.top < 2 && r.over > 1.2);
    expect(lip.length).toBeGreaterThan(100);
    const stands = lip.filter((r) => r.alder > 0.5).length / lip.length;
    expect(stands).toBeGreaterThan(0.2);
    expect(stands).toBeLessThan(0.95);
    // Nothing of it grows under the level.
    for (const r of rows.filter((q) => q.over < 0.2 && q.top < -1)) expect(r.tree).toBeLessThan(0.05);
  }, timeLimit(120_000));

  it("lays drift wood in jams and a boulder here and there on a bar's dry gravel, and nowhere else", () => {
    const clutter = clutterModule;
    let onBar = 0;
    let withDrift = 0;
    let withBoulder = 0;
    for (const seed of SEEDS) {
      for (const side of [-1, 1]) {
        for (const { st, rows } of bankRows(seed, side, 1200, 120, 7, 0.5)) {
          for (let i = 0; i < rows.length; i++) {
            const t = st.hw + i * 0.5;
            const z = st.zc + side * t;
            const h = world.sample(seed, st.x, z).h;
            const m = world.variant.featureMask!(seed, st.x, z, h);
            const p = rows[i] as Probe;
            if (p.inner < 0.2 || p.over < 0.1) {
              // Not a bar's dry side: nothing is raised.
              expect(m.drift).toBeUndefined();
              expect(m.boulder).toBeUndefined();
              continue;
            }
            if (p.inner > 0.5 && p.over > 1.2) onBar++;
            if ((m.drift ?? 0) > 0.2) {
              withDrift++;
              expect(clutter.clutterDensity(seed, clutter.CLUTTER_DRIFTWOOD, st.x, z)).toBeGreaterThanOrEqual(m.drift as number);
            }
            if ((m.boulder ?? 0) > 0.2) {
              withBoulder++;
              expect(clutter.clutterDensity(seed, clutter.CLUTTER_BOULDER, st.x, z)).toBeGreaterThanOrEqual(m.boulder as number);
            }
          }
        }
      }
    }
    expect(onBar).toBeGreaterThan(200);
    expect(withDrift / onBar).toBeGreaterThan(0.03);
    expect(withDrift / onBar).toBeLessThan(0.6);
    expect(withBoulder).toBeGreaterThan(5);
    expect(withBoulder).toBeLessThan(withDrift);
  }, timeLimit(120_000));
});
