import { describe, expect, it } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";
import { PLAYER_EYE_OFFSET, PLAYER_HALF } from "../../src/sim/constants.js";
import type { InputCommand } from "../../src/sim/core.js";
import type { GroundField } from "../../src/sim/ground.js";
import { loadValleyWorld, plain } from "../helpers/valleyWorld.js";

/**
 * Walking in a river with `Rules.floatsInWater` on: there is no cap on a pool's depth (it is up to 2.4 m over the scoop), so a walker going down a pool's bank floats with the eye over the river's level (the float line is 1.3 m under
 * it, the eye 1.6 m over the feet: 0.3 m over still water), and across a riffle, where the water is never over 0.9 m, wades. The level the walker reads is the river's (`waterLevelAt` through `TerrainVariant.riverLevel`), not the sea's.
 */
const world = await loadValleyWorld(plain({ valleys: {} }));
const tick = await import("../../src/sim/tick.js");
const floatMod = await import("../../src/sim/float.js");
const waters = await import("../../src/sim/waters.js");
const hooks = world.variant.river as NonNullable<typeof world.variant.river>;

type PlayerCore = import("../../src/sim/tick.js").PlayerCore;
const SEED = 20261121;

function ground(): GroundField {
  return {
    heightAt: (x, z) => world.sample(SEED, x, z).h,
    normalAt(x, z, out) {
      const s = world.sample(SEED, x, z);
      const len = Math.sqrt(1 + s.dx * s.dx + s.dz * s.dz);
      out.x = -s.dx / len;
      out.y = 1 / len;
      out.z = -s.dz / len;
    },
  };
}

const cmd = (seq: number, over: Partial<InputCommand> = {}): InputCommand => ({ seq, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0, ...over });

/** A walker put at (x, z) on the ground, walked `ticks` toward (tx, tz); what it was over the river's level each tick: its eye over the level, and whether it floated. */
function walk(x: number, z: number, tx: number, tz: number, ticks: number, floats: boolean): { eyeOver: number[]; afloat: boolean[]; end: PlayerCore } {
  const g = ground();
  const w = { state: { tick: 0, players: new Map(), nextEntityId: 1, rngSeed: 1 }, boxes: [], ground: g, forest: { seed: SEED } as never, authoritative: true, waterLevel: 0 };
  const yaw = Math.atan2(tx - x, tz - z);
  const rules = {
    spawn: () => ({ pos: { x, y: g.heightAt(x, z) + PLAYER_HALF.y + 0.05, z }, yaw }),
    newPlayer: (id: number, at: { pos: { x: number; y: number; z: number }; yaw: number }) => ({ id, pos: at.pos, vel: { x: 0, y: 0, z: 0 }, yaw: at.yaw, pitch: 0, grounded: false, lastProcessedInput: 0 }),
    held: () => false,
    hostStep: () => {},
    floatsInWater: floats,
  };
  const p = tick.addPlayer(w as never, rules as never);
  const eyeOver: number[] = [];
  const afloat: boolean[] = [];
  for (let i = 1; i <= ticks; i++) {
    tick.tickPlayers(w as never, new Map([[p.id, cmd(i, { moveZ: 1, yaw })]]), rules as never);
    const level = waters.waterLevelAt({ forest: { seed: SEED } as never, ground: null, waterLevel: 0 }, p.pos.x, p.pos.z) as number;
    eyeOver.push(p.pos.y + PLAYER_EYE_OFFSET - level);
    afloat.push(floatMod.isAfloat(p.pos, PLAYER_HALF, g, level));
  }
  return { eyeOver, afloat, end: p };
}

describe("a walker in a river with floating on", () => {
  it("floats over a pool, its eye over the river's level all the way down the bank, and wades a riffle", () => {
    let pools = 0;
    let riffles = 0;
    let floated = 0;
    for (const k of [0, 1, -1, 2, 3]) {
      const v = hooks.valley(SEED, k);
      const head = v.cx + v.sb + v.le;
      // A pool's scoop whose water is over the float line's depth, and a riffle's crest, in the river's first 12 km.
      let pool: { x: number } | null = null;
      let riffle: { x: number } | null = null;
      for (let s = 1500; s < 12000 && (pool === null || riffle === null); s += 10) {
        const r = hooks.station(SEED, k, head + s);
        if (r === null || r.kind !== 0) continue;
        if (pool === null && r.poolAmp > 1.05 && r.stage > 0.99 && r.level - (r.bed + r.riffleRise - r.slot) + r.poolAmp > 1.8) pool = { x: head + s };
        if (riffle === null && r.riffle > 0.95 && r.stage > 0.99) riffle = { x: head + s };
      }
      if (pool !== null) {
        const r = { ...(hooks.station(SEED, k, pool.x) as object) } as NonNullable<ReturnType<NonNullable<typeof hooks>["station"]>>;
        // The scoop's centre is half way to the outer bank: the side opposite the bend's sign.
        const sk = r.poolSk;
        const zc = r.zc;
        const scoopZ = zc - sk * 0.5 * r.hq;
        const outerRun = sk > 0 ? r.runM : r.runP;
        const start = zc - sk * (r.bedHalf + outerRun + 6);
        const run = walk(pool.x, start, pool.x, scoopZ, 60 * 40, true);
        pools++;
        // The eye is over the level throughout, and the walker floated somewhere over the scoop.
        expect(Math.min(...run.eyeOver)).toBeGreaterThan(0.05);
        if (run.afloat.some((a) => a)) floated++;
      }
      if (riffle !== null) {
        const r = hooks.station(SEED, k, riffle.x) as NonNullable<ReturnType<NonNullable<typeof hooks>["station"]>>;
        const zc = r.zc;
        const start = zc - (r.bedHalf + r.runM + 6);
        const run = walk(riffle.x, start, riffle.x, zc + (r.bedHalf + r.runP + 6), 60 * 60, true);
        riffles++;
        // A riffle is waded, never floated, and the eye is over the level (the water over a crest is under 0.9 m).
        expect(run.afloat.some((a) => a)).toBe(false);
        expect(Math.min(...run.eyeOver)).toBeGreaterThan(0.5);
      }
    }
    expect(pools).toBeGreaterThan(2);
    expect(riffles).toBeGreaterThan(2);
    expect(floated).toBeGreaterThan(0);
  }, timeLimit(120_000));
});
