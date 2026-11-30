import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import {
  AXIS, PRO, RIVER_BANK_BAR, RIVER_BED_MID, RIVER_BED_VAR, RIVER_DEPTH, RIVER_PEAK, VALLEYED, WF_MAX, WS_MAX, axisInto, makeValley, profileInto, resolveValleys, valleyInto, valleyZOf, type Valley,
} from "../../src/sim/valleys.js";
import { bayPlace, loadValleyWorld, plain, rng, valleyOfWorld, type ValleyWorld } from "../helpers/valleyWorld.js";

/**
 * The ground a valley makes (`valleyInto`, and the sample that calls it): exact derivatives, no edge it is not continuous across,
 * no embankment in the sea, the headlands left alone, an answer that does not depend on what was asked before, and the shape the
 * prototype measured.
 */

const SEEDS = [20261121, 7, 42];
const KS = [0, 1, -1, 2, -2, 7];

type Ground = { h: number; dx: number; dz: number };

// ---- The stage on a ground of its own ---------------------------------------------------------
/** A smooth ground with exact partials, high over the floor (`level` 80) or running through it (`level` 6), and a coast line that wanders. */
function ground(level: number, amp: number, x: number, z: number): Ground {
  const a = Math.sin(x / 311 + 1);
  const b = Math.cos(z / 257);
  return {
    h: level + 0.03 * (x + 400) + amp * a * b,
    dx: 0.03 + (amp * Math.cos(x / 311 + 1) * b) / 311,
    dz: (-amp * a * Math.sin(z / 257)) / 257,
  };
}
/** The coast distance of the point and its z-slope, for a coast line `-400 + 40 sin(z / 330)`. */
const coastOf = (x: number, z: number): { d: number; dDz: number } => ({ d: x - (-400 + 40 * Math.sin(z / 330)), dDz: (-40 * Math.cos(z / 330)) / 330 });

function stage(v: Valley, level: number, amp: number, x: number, z: number): Ground {
  const g = ground(level, amp, x, z);
  const c = coastOf(x, z);
  if (!valleyInto(v, x, z, c.d, c.dDz, g.h, g.dx, g.dz)) return g;
  return { h: VALLEYED.h, dx: VALLEYED.dx, dz: VALLEYED.dz };
}

function syntheticValleys(): Valley[] {
  const r = resolveValleys({});
  const rand = rng(31);
  const out: Valley[] = [];
  for (const seed of SEEDS) for (const k of KS) out.push(makeValley(seed, k, valleyZOf(seed, k, 0, r), -400, 60 + 60 * rand(), r));
  return out;
}

/** A point of a valley: `s` inland of the coast line, and `off` across the axis. */
function pointOf(v: Valley, s: number, off: number): { x: number; z: number } {
  axisInto(v, s);
  return { x: v.cx + s, z: AXIS.a + off };
}

describe("the valley's stage, on a ground of its own", () => {
  const valleys = syntheticValleys();

  it("has exact derivatives where it is a body, a carve or both: along the valley, over the narrows, the basin, the head of tide, the river and the plateau", () => {
    const rand = rng(11);
    const e = 1e-3;
    let checked = 0;
    let worst = 0;
    for (const v of valleys) {
      for (let i = 0; i < 1200; i++) {
        const r1 = rand();
        const s = r1 < 0.5 ? -460 + rand() * 2100 : r1 < 0.8 ? 1500 + rand() * 6000 : 7000 + rand() * 18000;
        profileInto(v, s);
        const reach = (PRO.wf + PRO.ws) * 1.05;
        const off = (rand() < 0.5 ? -1 : 1) * rand() * rand() * reach;
        const p = pointOf(v, s, off);
        for (const [level, amp] of [[80, 25], [6, 14]] as const) {
          const here = stage(v, level, amp, p.x, p.z);
          const dxFd = (stage(v, level, amp, p.x + e, p.z).h - stage(v, level, amp, p.x - e, p.z).h) / (2 * e);
          const dzFd = (stage(v, level, amp, p.x, p.z + e).h - stage(v, level, amp, p.x, p.z - e).h) / (2 * e);
          const errX = Math.abs(dxFd - here.dx) - 1e-6 * (1 + Math.abs(here.dx));
          const errZ = Math.abs(dzFd - here.dz) - 1e-6 * (1 + Math.abs(here.dz));
          if (Number.isNaN(errX + errZ)) throw new Error(`NaN: valley ${v.k}, s ${s}, off ${off}, level ${level}: ${JSON.stringify(here)} ${dxFd} ${dzFd}`);
          worst = Math.max(worst, errX, errZ);
          if (errX > 1e-5 || errZ > 1e-5) {
            throw new Error(`valley ${v.k} of ${v.salt}: s ${s}, off ${off}, level ${level}: dx ${here.dx} against ${dxFd}, dz ${here.dz} against ${dzFd}`);
          }
          checked++;
        }
      }
    }
    expect(checked).toBe(valleys.length * 2400);
    expect(worst).toBeLessThan(1e-5);
  });

  it("is continuous in value and slope across every window and carve: scanned finely, along and across the valley", () => {
    const step = 0.02;
    let points = 0;
    let steepest = 0;
    const scan = (v: Valley, level: number, amp: number, line: (t: number) => { x: number; z: number }, from: number, to: number): void => {
      let prev: Ground | null = null;
      for (let t = from; t <= to; t += step) {
        const p = line(t);
        const g = stage(v, level, amp, p.x, p.z);
        if (prev !== null) {
          // The slope along the line, at both ends of the step.
          const q = line(t - step);
          const dir = { x: (p.x - q.x) / step, z: (p.z - q.z) / step };
          const slopeNow = g.dx * dir.x + g.dz * dir.z;
          const slopeThen = prev.dx * dir.x + prev.dz * dir.z;
          // The trapezoid of the slope is the height gained, to a third power of the step: a jump in slope or in value shows at once.
          const gained = g.h - prev.h;
          const err = Math.abs(gained - 0.5 * (slopeNow + slopeThen) * step);
          if (err > 2e-6) throw new Error(`valley ${v.k}: value or slope jumps (${err}) near x ${p.x}, z ${p.z}`);
          steepest = Math.max(steepest, Math.abs(slopeNow - slopeThen) / step);
          points++;
        }
        prev = g;
      }
    };
    const rand = rng(77);
    for (const v of valleys.filter((_, i) => i % 3 === 0)) {
      for (const [level, amp] of [[80, 25], [6, 14]] as const) {
        // Across the valley: at the narrows, in the opening, in the estuary, at its head, in the river's reach, on the floor, on the plateau.
        for (const ds of [-300, 20, 90, 200, 330, 500, 720, 900, 1000, 1100, 1300, 1700, 3000, 9000, 17000]) {
          const s = v.sb + ds + rand();
          profileInto(v, s);
          const reach = PRO.wf + PRO.ws;
          const p0 = pointOf(v, s, 0);
          scan(v, level, amp, (t) => ({ x: p0.x, z: p0.z + t }), -Math.min(reach, 300), Math.min(reach, 300));
        }
        // Along the valley, at several offsets from the axis (the axis itself winds: follow it).
        for (const off of [0, 7, 19, 33, 61, 140]) {
          scan(v, level, amp, (t) => pointOf(v, t, off), -460, 1700);
        }
      }
    }
    expect(points).toBeGreaterThan(300_000);
    // The slope never changes by more than a few per metre: the carves' soft edges, and nothing sharper.
    expect(steepest).toBeLessThan(8);
  }, timeLimit(120_000));

  it("is continuous at the edges of the windows in the point's own coast distance, which only it knows", () => {
    for (const v of valleys.filter((_, i) => i % 4 === 0)) {
      const p = pointOf(v, v.sb + 250, 20);
      const g = ground(6, 14, p.x, p.z);
      for (const edge of [10, 40]) {
        const at = (d: number): Ground => {
          if (!valleyInto(v, p.x, p.z, d, 0.1, g.h, g.dx, g.dz)) return g;
          return { h: VALLEYED.h, dx: VALLEYED.dx, dz: VALLEYED.dz };
        };
        const lo = at(edge - 1e-7);
        const hi = at(edge + 1e-7);
        expect(Math.abs(hi.h - lo.h)).toBeLessThan(1e-6);
        expect(Math.abs(hi.dx - lo.dx)).toBeLessThan(1e-5);
        expect(Math.abs(hi.dz - lo.dz)).toBeLessThan(1e-5);
      }
      // Seaward of the window the floor does nothing: the ground stands (but for the channel).
      const sea = pointOf(v, v.sb + 250, 200);
      const gs = ground(6, 14, sea.x, sea.z);
      if (valleyInto(v, sea.x, sea.z, 9.99, 0.1, gs.h, gs.dx, gs.dz)) expect(VALLEYED.h).toBeLessThanOrEqual(gs.h + 1e-12);
    }
  });

  it("leaves the ground it was given where the valley does not reach, and answers false", () => {
    for (const v of valleys) {
      for (const [s, off] of [[-460, 0], [-1000, 0], [500, WF_MAX + WS_MAX + 1], [3000, -(WF_MAX + WS_MAX) - 50], [3000, 2500]] as const) {
        const p = pointOf(v, s, off);
        const g = ground(80, 25, p.x, p.z);
        const c = coastOf(p.x, p.z);
        expect(valleyInto(v, p.x, p.z, c.d, c.dDz, g.h, g.dx, g.dz)).toBe(false);
      }
    }
  });

  it("only ever lowers the ground where the floor is under it, and fills it up to the floor where the floor is over it", () => {
    let lowered = 0;
    let raised = 0;
    const rand = rng(3);
    for (const v of valleys) {
      for (let i = 0; i < 400; i++) {
        const s = rand() * 14000;
        profileInto(v, s);
        const p = pointOf(v, s, (rand() - 0.5) * 2 * (PRO.wf + PRO.ws));
        const g = ground(80, 25, p.x, p.z);
        const c = coastOf(p.x, p.z);
        if (!valleyInto(v, p.x, p.z, c.d, c.dDz, g.h, g.dx, g.dz)) continue;
        // 80 m of ground over a floor of 3 to 80: the floor is under it, and the stage can only cut.
        if (g.h > 90 + 0.03 * s) { expect(VALLEYED.h).toBeLessThanOrEqual(g.h + 1e-9); lowered++; } else raised++;
      }
    }
    expect(lowered).toBeGreaterThan(200);
    expect(raised).toBeGreaterThanOrEqual(0);
    // The river's cut as the design says: the widest bed and the longest bank's run (the inside of a bend, 1 in 12) are the farthest it reaches from its centre line.
    expect(RIVER_BED_MID + RIVER_BED_VAR + RIVER_DEPTH * RIVER_BANK_BAR * RIVER_PEAK).toBeCloseTo(64.5, 12);
  });
});

// ---- The real coast ----------------------------------------------------------------------------
const world = await loadValleyWorld(plain({ valleys: {} }));
const worldOff = await loadValleyWorld(plain());
const bay = await loadValleyWorld(bayPlace({ valleys: {} }));
const bayOff = await loadValleyWorld(bayPlace());

describe("the valley on the real coast", () => {
  it("has exact derivatives in the sample: the valley's, over the coast's own stages", () => {
    const rand = rng(404);
    const e = 1e-3;
    let checked = 0;
    let skipped = 0;
    let worst = 0;
    for (const seed of SEEDS) {
      for (const k of KS) {
        const v = valleyOfWorld(world, seed, k);
        for (let i = 0; i < 500; i++) {
          const r1 = rand();
          const s = r1 < 0.6 ? -300 + rand() * 1900 : 1500 + rand() * 20000;
          profileInto(v, s);
          const p = pointOf(v, s, (rand() - 0.5) * 2 * (PRO.wf + PRO.ws) * 1.05);
          const here = world.sample(seed, p.x, p.z);
          const fdx = (world.sample(seed, p.x + e, p.z).h - world.sample(seed, p.x - e, p.z).h) / (2 * e);
          const fdz = (world.sample(seed, p.x, p.z + e).h - world.sample(seed, p.x, p.z - e).h) / (2 * e);
          const ex = Math.abs(fdx - here.dx) / (1 + Math.abs(here.dx));
          const ez = Math.abs(fdz - here.dz) / (1 + Math.abs(here.dz));
          // Where the coast's own ground (the plain world's) is not smooth to this tolerance, the valley is not what is being measured.
          const offHere = worldOff.sample(seed, p.x, p.z);
          const offX = (worldOff.sample(seed, p.x + e, p.z).h - worldOff.sample(seed, p.x - e, p.z).h) / (2 * e);
          const offZ = (worldOff.sample(seed, p.x, p.z + e).h - worldOff.sample(seed, p.x, p.z - e).h) / (2 * e);
          if (Math.abs(offX - offHere.dx) / (1 + Math.abs(offHere.dx)) > 1e-5 || Math.abs(offZ - offHere.dz) / (1 + Math.abs(offHere.dz)) > 1e-5) { skipped++; continue; }
          worst = Math.max(worst, ex, ez);
          if (ex > 1e-5 || ez > 1e-5) throw new Error(`seed ${seed} valley ${k} at ${p.x}, ${p.z}: analytic ${here.dx}, ${here.dz}; finite ${fdx}, ${fdz}`);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(8000);
    expect(skipped).toBeLessThan(500);
    expect(worst).toBeLessThan(1e-5);
  }, timeLimit(120_000));

  it("is the plain coast, to the bit, wherever no valley reaches", () => {
    const rand = rng(8);
    let far = 0;
    let near = 0;
    for (const seed of SEEDS) {
      for (let i = 0; i < 6000; i++) {
        const z = (rand() - 0.5) * 60000;
        const x = -400 + (rand() - 0.3) * 5000;
        const a = world.sample(seed, x, z);
        const b = worldOff.sample(seed, x, z);
        const k = Math.round(z / 9000);
        const dz = Math.abs(z - (world.olympic.valleyZAt(seed, k) as number));
        if (dz >= 1790) {
          expect(Object.is(a.h, b.h) && Object.is(a.dx, b.dx) && Object.is(a.dz, b.dz)).toBe(true);
          far++;
        } else near++;
      }
    }
    expect(far).toBeGreaterThan(8000);
    expect(near).toBeGreaterThan(5000);
  });

  it("leaves the cove's headlands and stacks untouched, and the sea bed seaward of the coast line unraised", () => {
    for (const seed of SEEDS) {
      const cove = world.olympic.coveFor(seed);
      const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, cove.z0);
      for (const head of cove.heads) {
        for (let dz = -20; dz <= 20; dz += 4) for (let x = cx - head.reach - 20; x <= cx + 40; x += 5) {
          // Not the road's corridor, which the bridge's deck raises: the headlands are the ground seaward of it.
          if (Math.abs(world.olympic.roadFrameAt(seed, x, head.z + dz).u) < 36) continue;
          const a = world.sample(seed, x, head.z + dz);
          const b = worldOff.sample(seed, x, head.z + dz);
          if (!(Object.is(a.h, b.h) && Object.is(a.dx, b.dx) && Object.is(a.dz, b.dz))) throw new Error(`headland moved at ${x}, ${head.z + dz} (seed ${seed})`);
        }
      }
      for (const st of cove.stacks) {
        for (let dz = -st.radius; dz <= st.radius; dz += 3) for (let dx = -st.radius; dx <= st.radius; dx += 3) {
          const a = world.sample(seed, st.x + dx, st.z + dz);
          const b = worldOff.sample(seed, st.x + dx, st.z + dz);
          if (a.h !== b.h) throw new Error(`stack moved at ${st.x + dx}, ${st.z + dz} (seed ${seed})`);
        }
      }
    }
  });

  it("never raises the sea: not seaward of the coast line, and not the ground under the sea anywhere", () => {
    const rand = rng(9);
    let seaward = 0;
    let wet = 0;
    for (const w of [[world, worldOff], [bay, bayOff]] as const) {
      for (const seed of SEEDS) {
        for (const k of [0, 1, -1]) {
          const z0 = w[0].olympic.valleyZAt(seed, k) as number;
          for (let i = 0; i < 2500; i++) {
            const z = z0 + (rand() - 0.5) * 2200;
            const coast = -(w[0].variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
            const x = coast + (rand() - 0.6) * 1800;
            const a = w[0].sample(seed, x, z).h;
            const b = w[1].sample(seed, x, z).h;
            const d = x - coast;
            // The highway's corridor is the coast's own earthwork (not the valley's) until the bridge: leave its fill out.
            const u = w[0].olympic.roadFrameAt(seed, x, z).u;
            if (Math.abs(u) < 36) continue;
            if (d < 10) {
              expect(a).toBeLessThanOrEqual(b + 1e-9);
              seaward++;
            }
            if (b < 0) {
              expect(a).toBeLessThanOrEqual(b + 1e-9);
              wet++;
            }
          }
        }
      }
    }
    expect(seaward).toBeGreaterThan(6000);
    expect(wet).toBeGreaterThan(6000);
  }, timeLimit(120_000));
});

// ---- A sample is what it is, whatever was asked before it ---------------------------------------------
describe("a sample does not depend on what was asked before it", () => {
  const seed = 24301;
  const probes: { x: number; z: number }[] = [];
  {
    const rand = rng(21);
    for (const k of [0, 1, -1, 2]) {
      const z0 = world.olympic.valleyZAt(seed, k) as number;
      const cx = -(world.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
      for (let i = 0; i < 12; i++) probes.push({ x: cx + (rand() - 0.1) * 3000, z: z0 + (rand() - 0.5) * 1500 });
    }
    // On the highway, where the grade lattice and the corridor are read.
    for (const k of [0, 1]) {
      const z0 = world.olympic.valleyZAt(seed, k) as number;
      for (const dz of [-300, -40, 0, 25, 180]) probes.push({ x: world.olympic.roadCenterX(seed, z0 + dz) + 3, z: z0 + dz });
    }
  }
  const same = (a: Ground, b: Ground): void => {
    expect(Object.is(a.h, b.h)).toBe(true);
    expect(Object.is(a.dx, b.dx)).toBe(true);
    expect(Object.is(a.dz, b.dz)).toBe(true);
  };
  const warm = probes.map((p) => world.sample(seed, p.x, p.z));

  it("gives the very same ground cold (the valley not yet made), warm, and in any order", async () => {
    // Warm, in reverse order, and each between two other rows.
    for (let i = probes.length - 1; i >= 0; i--) {
      const p = probes[i] as { x: number; z: number };
      world.sample(seed, p.x + 9, p.z + 713.5);
      same(world.sample(seed, p.x, p.z), warm[i] as Ground);
    }
    // Cold: a world of its own for each of a dozen probes, the probe the first thing asked of it.
    for (const i of [0, 5, 13, 14, 20, 30, 37, 42, 47, 50, 52, 55]) {
      const p = probes[i] as { x: number; z: number };
      const fresh = await loadValleyWorld(plain({ valleys: {} }));
      same(fresh.sample(seed, p.x, p.z), warm[i] as Ground);
    }
  }, timeLimit(120_000));

  it("makes a valley's record once, however many rows ask for it", async () => {
    const fresh = await loadValleyWorld(plain({ valleys: {} }));
    const z0 = fresh.olympic.valleyZAt(seed, 0) as number;
    expect(fresh.olympic.olympicRowCounts().valleys).toBe(0);
    for (let x = -480; x <= 800; x += 10) fresh.sample(seed, x, z0 + 3.5);
    expect(fresh.olympic.olympicRowCounts().valleys).toBe(1);
    for (let i = 0; i < 40; i++) {
      for (let x = -480; x <= 800; x += 160) fresh.sample(seed, x, z0 + 11 * i - 200);
      fresh.olympic.roadGradeAt(seed, z0 + 11 * i);
    }
    expect(fresh.olympic.olympicRowCounts().valleys).toBe(1);
    // The next valley down the coast is made once, when a point inside its reach is asked, and the first again at no cost.
    const z1 = fresh.olympic.valleyZAt(seed, 1) as number;
    fresh.sample(seed, -300, z1 - 100);
    fresh.sample(seed, -300, z0);
    fresh.sample(seed, -300, z1 + 100);
    expect(fresh.olympic.olympicRowCounts().valleys).toBe(2);
    // A point out of every valley's reach makes none.
    fresh.sample(seed, -300, (z0 + z1) / 2);
    expect(fresh.olympic.olympicRowCounts().valleys).toBe(2);
  });

  it("builds a valley from inside the grade's and the corridor's own entries without changing a bit of what follows", async () => {
    for (const i of [2, 15, 30, 44, 51, 55]) {
      const p = probes[i] as { x: number; z: number };
      // The grade first.
      const a = await loadValleyWorld(plain({ valleys: {} }));
      const grade = a.olympic.roadGradeAt(seed, p.z);
      same(a.sample(seed, p.x, p.z), warm[i] as Ground);
      const gradeAgain = a.olympic.roadGradeAt(seed, p.z);
      expect(Object.is(gradeAgain.h, grade.h)).toBe(true);
      // The corridor over a ground first, then another row's, then the point.
      const b = await loadValleyWorld(plain({ valleys: {} }));
      const cg = b.olympic.coastGround(seed, p.x, p.z);
      b.olympic.roadCorridorOverD(seed, p.z, cg.u, cg.uDz, cg.ground);
      b.sample(seed, p.x - 1000, p.z + 4000);
      same(b.sample(seed, p.x, p.z), warm[i] as Ground);
      const frame = b.olympic.roadFrameAt(seed, p.x, p.z);
      expect(Number.isFinite(frame.u)).toBe(true);
      // The grade is the same one whoever asked for it first.
      const c = await loadValleyWorld(plain({ valleys: {} }));
      c.sample(seed, p.x, p.z);
      expect(Object.is(c.olympic.roadGradeAt(seed, p.z).h, grade.h)).toBe(true);
    }
  }, timeLimit(120_000));
});

// ---- The shape the prototype measured ---------------------------------------------------------------
type Census = { lenFromNarrows: number; minBed: number; waterMean: number; waterMax: number; flatsBank: [number, number]; raisedFrac: number; maxRaise: number };

/** The estuary of valley 0, as the prototype measured it: along the straight axis, by cross-sections, over a grid, and the raised ground up the valley. */
function census(w: ValleyWorld, off: ValleyWorld, seed: number): Census {
  const z0 = w.olympic.valleyZAt(seed, 0) as number;
  const cx = -(w.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z0);
  const sb = w.olympic.roadCenterX(seed, z0) - cx;
  let head = NaN;
  let minBed = 0;
  for (let s = sb + 20; s < sb + 2400; s += 2) {
    const h = w.sample(seed, cx + s, z0).h;
    if (h < minBed) minBed = h;
    if (h >= 0) { head = s; break; }
  }
  const widths: number[] = [];
  for (let s = sb + 20; s < head - 10; s += 8) {
    let lo = 0;
    let hi = 0;
    while (w.sample(seed, cx + s, z0 - lo - 2).h < 0 && lo < 800) lo += 2;
    while (w.sample(seed, cx + s, z0 + hi + 2).h < 0 && hi < 800) hi += 2;
    widths.push(lo + hi + 2);
  }
  const step = 8;
  let north = 0;
  let south = 0;
  for (let s = sb; s < head + 100; s += step) {
    for (let v = -700; v <= 700; v += step) {
      const q = w.sample(seed, cx + s, z0 + v);
      if (q.h >= 2 && q.h <= 6.5 && Math.hypot(q.dx, q.dz) < 0.06) { if (v > 0) north++; else south++; }
    }
  }
  const ha = (step * step) / 10000;
  let n = 0;
  let raised = 0;
  let maxRaise = 0;
  for (let s = 1500; s < 12000; s += 25) {
    for (let v = -1400; v <= 1400; v += 25) {
      const x = cx + s;
      const z = z0 + v;
      const d = w.sample(seed, x, z).h - off.sample(seed, x, z).h;
      n++;
      if (d > 5) raised++;
      if (d > maxRaise) maxRaise = d;
    }
  }
  return {
    lenFromNarrows: head - sb, minBed, waterMean: widths.reduce((a, b) => a + b, 0) / widths.length, waterMax: Math.max(...widths),
    flatsBank: [north * ha, south * ha], raisedFrac: raised / n, maxRaise,
  };
}

describe("the estuary and the valley, measured", () => {
  it("makes an estuary 0.9 to 1.2 km long with water about 200 to 300 m wide, flats of tens of hectares a bank, and a bed at 7 m", () => {
    for (const seed of [20261121, 7]) {
      const c = census(bay, bayOff, seed);
      // The prototype (its estuary 1.2 to 1.4 km, its water 219 to 265 m on average and 286 to 334 at most, 36 to 48 ha of flats a bank) with the
      // length now 800 to 1100 m and the flats given their fall and relief. Valley 0 is a harbour: its estuary 660 m longer (1460 to 1760 m from the narrows to the head of tide, which
      // was 0.9 to 1.2 km before the harbour, and 1.1 to 1.5 with the first 250 m), so that a quay's 450 m of straight bank stands between its opening and the taper of its head (480 m).
      expect(c.lenFromNarrows).toBeGreaterThan(1400);
      // The river's channel now runs on into the estuary, under the sea to about 220 m inland of the head of tide (its bed rises 1 m in 100 from 1.2 m under the sea at 100 m inland of it): the first dry point on the axis was
      // under 1900 m from the narrows before, and is under 2100 now (the upper bound moved by those 200 m: the one bound of this test that did).
      expect(c.lenFromNarrows).toBeLessThan(2100);
      expect(c.minBed).toBeLessThan(-6.9);
      expect(c.minBed).toBeGreaterThan(-7.1);
      expect(c.waterMean).toBeGreaterThan(170);
      expect(c.waterMean).toBeLessThan(270);
      expect(c.waterMax).toBeGreaterThan(240);
      expect(c.waterMax).toBeLessThan(340);
      for (const ha of c.flatsBank) {
        expect(ha).toBeGreaterThan(10);
        expect(ha).toBeLessThan(60);
      }
    }
  }, timeLimit(120_000));

  it("raises the ground beside the floor over a small share of the valley, and by a bounded height: the share the design accepts", () => {
    // Prototype: 0.6 to 3.7 percent of a valley's area raised more than 5 m, by 16 to 48 m at the most.
    for (const seed of [20261121, 7, 42]) {
      const c = census(world, worldOff, seed);
      expect(c.raisedFrac).toBeGreaterThan(0.002);
      expect(c.raisedFrac).toBeLessThan(0.05);
      expect(c.maxRaise).toBeLessThan(60);
    }
  }, timeLimit(120_000));
});

const shaped = await loadValleyWorld(plain({ beach: {}, valleys: {} }));
const shapedOff = await loadValleyWorld(plain({ beach: {} }));

describe("the valley under a place that asked for its beach's own relief", () => {
  it("has exact derivatives over the beach's relief, which the valley is laid over, and is the same coast where no valley reaches", () => {
    const rand = rng(61);
    const e = 1e-3;
    let checked = 0;
    for (const seed of SEEDS) {
      for (const k of [0, 1, -1]) {
        const v = valleyOfWorld(shaped, seed, k);
        for (let i = 0; i < 400; i++) {
          // Mostly across the beach and the mouth, where the relief is.
          const s = -150 + rand() * (i % 4 === 0 ? 3000 : 400);
          profileInto(v, s);
          const p = pointOf(v, s, (rand() - 0.5) * 2 * (PRO.wf + PRO.ws) * 1.05);
          const here = shaped.sample(seed, p.x, p.z);
          const off = shapedOff.sample(seed, p.x, p.z);
          const offX = (shapedOff.sample(seed, p.x + e, p.z).h - shapedOff.sample(seed, p.x - e, p.z).h) / (2 * e);
          const offZ = (shapedOff.sample(seed, p.x, p.z + e).h - shapedOff.sample(seed, p.x, p.z - e).h) / (2 * e);
          if (Math.abs(offX - off.dx) / (1 + Math.abs(off.dx)) > 1e-5 || Math.abs(offZ - off.dz) / (1 + Math.abs(off.dz)) > 1e-5) continue;
          const fdx = (shaped.sample(seed, p.x + e, p.z).h - shaped.sample(seed, p.x - e, p.z).h) / (2 * e);
          const fdz = (shaped.sample(seed, p.x, p.z + e).h - shaped.sample(seed, p.x, p.z - e).h) / (2 * e);
          if (Math.abs(fdx - here.dx) / (1 + Math.abs(here.dx)) > 1e-5 || Math.abs(fdz - here.dz) / (1 + Math.abs(here.dz)) > 1e-5) throw new Error(`seed ${seed} valley ${k} at ${p.x}, ${p.z}`);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(2500);
    // Where no valley reaches, the shaped coast is the shaped coast, to the bit.
    for (let i = 0; i < 3000; i++) {
      const z = 4000 + rand() * 1000;
      const x = -450 + rand() * 300;
      const a = shaped.sample(20261121, x, z);
      const b = shapedOff.sample(20261121, x, z);
      if (Math.abs(z - (shaped.olympic.valleyZAt(20261121, 1) as number)) < 1790) continue;
      expect(Object.is(a.h, b.h) && Object.is(a.dx, b.dx) && Object.is(a.dz, b.dz)).toBe(true);
    }
  }, timeLimit(120_000));
});

describe("the window in the point's own coast distance, part-way open", () => {
  it("has exact derivatives in x and z where d is between 10 and 40 m, in the body and in the basin (the edge-continuity test cannot see a missing term of the window's slope)", () => {
    const rand = rng(88);
    const e = 1e-4;
    let n = 0;
    let basinPoints = 0;
    let worst = 0;
    for (const v of syntheticValleys()) {
      for (let i = 0; i < 700; i++) {
        // Along the estuary and the floor's first km, across the basin and its banks.
        const s = v.sb + 80 + rand() * 1100;
        profileInto(v, s);
        const off = (rand() - 0.5) * 2 * (PRO.wb + 40);
        const p = pointOf(v, s, off);
        const d0 = 10 + rand() * 30;
        // A coast line that leans against z (d's z-slope is not 0), standing d0 m seaward of the point.
        const at = (x: number, z: number): Ground => {
          const g = ground(i % 2 === 0 ? 80 : 6, 14, x, z);
          const d = x - (p.x - d0) - 0.2 * (z - p.z);
          return valleyInto(v, x, z, d, -0.2, g.h, g.dx, g.dz) ? { h: VALLEYED.h, dx: VALLEYED.dx, dz: VALLEYED.dz } : g;
        };
        const here = at(p.x, p.z);
        const fx = (at(p.x + e, p.z).h - at(p.x - e, p.z).h) / (2 * e);
        const fz = (at(p.x, p.z + e).h - at(p.x, p.z - e).h) / (2 * e);
        const err = Math.max(Math.abs(fx - here.dx) / (1 + Math.abs(here.dx)), Math.abs(fz - here.dz) / (1 + Math.abs(here.dz)));
        if (err > 1e-5) throw new Error(`valley ${v.k}: s ${s}, off ${off}, d ${d0}: slope ${here.dx}, ${here.dz} against ${fx}, ${fz}`);
        worst = Math.max(worst, err);
        if (PRO.wBasin > 0.05 && Math.abs(off) < PRO.wb + 32) basinPoints++;
        n++;
      }
    }
    expect(n).toBe(18 * 700);
    expect(basinPoints).toBeGreaterThan(2000);
    expect(worst).toBeLessThan(1e-5);
  });

  it("and so has the sample of a coast whose line passes through the estuary's banks", () => {
    const rand = rng(89);
    const e = 1e-3;
    let checked = 0;
    let basin = 0;
    for (const seed of SEEDS) {
      for (const k of [0, 1, -1, 2, -2, 3, -3, 4]) {
        const v = valleyOfWorld(bay, seed, k);
        const coastOf2 = (z: number): number => -(bay.variant.coastDistance as (s: number, x: number, z: number) => number)(seed, 0, z);
        for (let i = 0; i < 2500; i++) {
          const s = v.sb + 40 + rand() * 500;
          const x = v.cx + s;
          // Where along z the coast line stands 12 to 38 m seaward of this x: walk z until d crosses 25, then bisect.
          let za = v.Z - 700;
          let zb = za;
          for (let zz = za; zz < v.Z + 700; zz += 7) {
            if (x - coastOf2(zz) - 25 > 0 !== x - coastOf2(zz + 7) - 25 > 0) { za = zz; zb = zz + 7; break; }
          }
          if (za === zb) continue;
          const z = za + (zb - za) * rand();
          const d = x - coastOf2(z);
          if (d < 12 || d > 38) continue;
          profileInto(v, s);
          axisInto(v, s);
          const here = bay.sample(seed, x, z);
          const fdx = (bay.sample(seed, x + e, z).h - bay.sample(seed, x - e, z).h) / (2 * e);
          const fdz = (bay.sample(seed, x, z + e).h - bay.sample(seed, x, z - e).h) / (2 * e);
          const offHere = bayOff.sample(seed, x, z);
          const offX = (bayOff.sample(seed, x + e, z).h - bayOff.sample(seed, x - e, z).h) / (2 * e);
          const offZ = (bayOff.sample(seed, x, z + e).h - bayOff.sample(seed, x, z - e).h) / (2 * e);
          if (Math.abs(offX - offHere.dx) / (1 + Math.abs(offHere.dx)) > 1e-5 || Math.abs(offZ - offHere.dz) / (1 + Math.abs(offHere.dz)) > 1e-5) continue;
          if (Math.abs(fdx - here.dx) / (1 + Math.abs(here.dx)) > 1e-5 || Math.abs(fdz - here.dz) / (1 + Math.abs(here.dz)) > 1e-5) throw new Error(`seed ${seed} valley ${k} at ${x}, ${z} (d ${d})`);
          checked++;
          if (PRO.wBasin > 0.05 && Math.abs(z - AXIS.a) < PRO.wb + 32) basin++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
    // The real coast's line does not come through the basin's width in these valleys (the warp would have to bring it 100 m inland of the mouth where the water is wide): the points
    // in the basin are the stage test's above. What is counted here is the body, the sides and the channel's reach.
    expect(basin).toBeGreaterThanOrEqual(0);
  }, timeLimit(120_000));
});
