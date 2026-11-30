import { describe, it, expect, afterAll } from "vitest";
import { FLOAT_SPEED, FLOAT_SPEED_DEEP, floatTopSpeed, floatLine, isAfloat } from "../../src/sim/float.js";
import { GROUND_ACCEL, PLAYER_EYE_OFFSET, PLAYER_HALF, TICK_DT, WALK_SPEED, WADE_FLOOR } from "../../src/sim/constants.js";
import { MoveButton, type InputCommand } from "../../src/sim/core.js";
import type { GroundField } from "../../src/sim/ground.js";
import { stepMovement } from "../../src/sim/movement.js";
import { addPlayer, tickPlayers, type PlayerCore, type Rules, type SimWorld } from "../../src/sim/tick.js";
import { lakeShoreInto, newLakeShore } from "../../src/sim/lakeShape.js";
import { lakeWallS } from "../../src/sim/waters.js";
import {
  activeTerrainVariantName, registerTerrainVariant, setActiveTerrainVariant,
} from "../../src/sim/terrain.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant } from "../../src/sim/terrain.js";
import { stadiumLake } from "../../testing/lakeShapes.js";

/** A beach that runs down to the sea along +x: the sand is 2 m up at x = 0, falls 0.1 m a metre to -20 m and stays there. */
const SEA = 0;
const beachHeight = (x: number): number => Math.max(-20, 2 - 0.1 * x);
const beach: GroundField = {
  heightAt: (x) => beachHeight(x),
  normalAt(x, _z, out) {
    const gx = x > 0 && beachHeight(x) > -20 ? -0.1 : 0;
    const len = Math.sqrt(1 + gx * gx);
    out.x = -gx / len;
    out.y = 1 / len;
    out.z = 0;
  },
};

type World = SimWorld<PlayerCore>;
const makeWorld = (floats: boolean, authoritative = true, ground: GroundField = beach, waterLevel: number | null = SEA): { world: World; rules: Rules<World, PlayerCore> } => ({
  world: { state: { tick: 0, players: new Map(), nextEntityId: 1, rngSeed: 1 }, boxes: [], ground, forest: null, authoritative, waterLevel },
  rules: {
    spawn: () => ({ pos: { x: -2, y: beachHeight(-2) + PLAYER_HALF.y, z: 0 }, yaw: Math.PI / 2 }),
    newPlayer: (id, at) => ({ id, pos: at.pos, vel: { x: 0, y: 0, z: 0 }, yaw: at.yaw, pitch: 0, grounded: false, lastProcessedInput: 0 }),
    held: () => false,
    hostStep: () => {},
    floatsInWater: floats,
  },
});
const cmd = (seq: number, over: Partial<InputCommand> = {}): InputCommand => ({ seq, moveX: 0, moveZ: 0, yaw: Math.PI / 2, pitch: 0, buttons: 0, ...over });
const speedOf = (p: PlayerCore): number => Math.sqrt(p.vel.x * p.vel.x + p.vel.z * p.vel.z);

describe("floating", () => {
  it("is off unless the rules turn it on: a hull walks the bed as it did, bit for bit", () => {
    const a = makeWorld(false);
    const b = makeWorld(false);
    delete (b.rules as { floatsInWater?: boolean }).floatsInWater;
    const pa = addPlayer(a.world, a.rules);
    const pb = addPlayer(b.world, b.rules);
    let minEye = Infinity;
    for (let i = 1; i <= 60 * 60; i++) {
      tickPlayers(a.world, new Map([[pa.id, cmd(i, { moveZ: 1 })]]), a.rules);
      tickPlayers(b.world, new Map([[pb.id, cmd(i, { moveZ: 1 })]]), b.rules);
      minEye = Math.min(minEye, pa.pos.y + PLAYER_EYE_OFFSET);
    }
    expect(pa.pos).toEqual(pb.pos);
    expect(pa.vel).toEqual(pb.vel);
    // Off, the hull walked down the bed and the eye went under the water.
    expect(minEye).toBeLessThan(SEA - 5);
  });

  it("keeps the eye over the water from the beach into deep water and back, with heights and speeds continuous", () => {
    const { world, rules } = makeWorld(true);
    const p = addPlayer(world, rules);
    let seq = 0;
    let prevY = p.pos.y;
    let prevSpeed = 0;
    let seamSpeed = 0;
    let maxDy = 0;
    let maxDv = 0;
    let afloatTicks = 0;
    let seamDv = 0;
    let wasAfloat = false;
    let deepest = Infinity;
    const walk = (yaw: number, ticks: number, over: Partial<InputCommand> = {}): void => {
      for (let i = 0; i < ticks; i++) {
        tickPlayers(world, new Map([[p.id, cmd(++seq, { moveZ: 1, yaw, ...over })]]), rules);
        const eye = p.pos.y + PLAYER_EYE_OFFSET;
        if (p.pos.y - PLAYER_HALF.y < floatLine(SEA) - 1e-9) throw new Error("feet under the float line");
        if (eye < SEA) throw new Error(`the eye went under at tick ${seq}`);
        maxDy = Math.max(maxDy, Math.abs(p.pos.y - prevY));
        maxDv = Math.max(maxDv, Math.abs(speedOf(p) - prevSpeed));
        prevY = p.pos.y;
        prevSpeed = speedOf(p);
        const now = isAfloat(p.pos, PLAYER_HALF, beach, SEA);
        if (now) afloatTicks++;
        if (now && !wasAfloat && seq > 600 && seq < 60 * 45) seamDv = Math.max(seamDv, Math.abs(speedOf(p) - seamSpeed));
        wasAfloat = now;
        seamSpeed = speedOf(p);
        deepest = Math.min(deepest, beachHeight(p.pos.x));
      }
    };
    walk(Math.PI / 2, 60 * 45);
    expect(afloatTicks).toBeGreaterThan(60 * 5);
    expect(p.pos.y - PLAYER_HALF.y).toBeCloseTo(floatLine(SEA), 6);
    expect(p.pos.x).toBeGreaterThan(40);
    walk(-Math.PI / 2, 60 * 120);
    // Back out on the sand, standing.
    expect(p.grounded).toBe(true);
    // The walk's biggest step in height is the beach's slope at a walk (0.1 × 5.25 m/s × a tick), and a tick's change in speed the acceleration's.
    expect(maxDy).toBeLessThan(0.1 * WALK_SPEED * TICK_DT * 1.5);
    // No tick changes the speed by more than the ground's own acceleration (a walk's first step is the biggest).
    expect(maxDv).toBeLessThan(GROUND_ACCEL * WALK_SPEED * TICK_DT * 1.01);
    // Where the bed drops away under a steady wader, the speed does not jump.
    expect(seamDv).toBeLessThan(0.1);
    expect(deepest).toBeLessThan(floatLine(SEA));
  });

  it("tops out at one speed afloat, walking or sprinting, and coasts to a stop", () => {
    for (const buttons of [0, MoveButton.Sprint]) {
      const { world, rules } = makeWorld(true);
      const p = addPlayer(world, rules);
      p.pos = { x: 60, y: floatLine(SEA) + PLAYER_HALF.y, z: 0 };
      let seq = 0;
      for (let i = 0; i < 60 * 5; i++) tickPlayers(world, new Map([[p.id, cmd(++seq, { moveZ: 1, buttons })]]), rules);
      expect(speedOf(p)).toBeCloseTo(FLOAT_SPEED_DEEP, 2);
      expect(FLOAT_SPEED).toBe(WALK_SPEED * WADE_FLOOR);
      for (let i = 0; i < 60 * 2; i++) tickPlayers(world, new Map([[p.id, cmd(++seq)]]), rules);
      expect(speedOf(p)).toBe(0);
    }
  });

  it("eases the top speed from the wading floor's to 1.2 m/s over the first 0.6 m of extra depth, both ways, with no jump", () => {
    expect(floatTopSpeed(0)).toBe(FLOAT_SPEED);
    expect(floatTopSpeed(0.6)).toBe(FLOAT_SPEED_DEEP);
    expect(floatTopSpeed(5)).toBe(FLOAT_SPEED_DEEP);
    let prev = floatTopSpeed(0);
    for (let d = 0.001; d <= 0.7; d += 0.001) {
      const v = floatTopSpeed(d);
      expect(v).toBeLessThanOrEqual(prev + 1e-12);
      expect(prev - v).toBeLessThan(0.02);
      prev = v;
    }
    // Swimming out over the shoal and back, no tick changes speed by more than the acceleration allows.
    const { world, rules } = makeWorld(true);
    const p = addPlayer(world, rules);
    p.pos = { x: 20, y: beachHeight(20) + PLAYER_HALF.y, z: 0 };
    let seq = 0;
    let last = 0;
    let worst = 0;
    for (const yaw of [Math.PI / 2, -Math.PI / 2]) {
      for (let i = 0; i < 60 * 40; i++) {
        tickPlayers(world, new Map([[p.id, cmd(++seq, { moveZ: 1, yaw })]]), rules);
        if (seq > 60) worst = Math.max(worst, Math.abs(speedOf(p) - last));
        last = speedOf(p);
      }
    }
    expect(worst).toBeLessThan(0.3);
  });

  it("has no jump afloat", () => {
    const { world, rules } = makeWorld(true);
    const p = addPlayer(world, rules);
    p.pos = { x: 60, y: floatLine(SEA) + PLAYER_HALF.y, z: 0 };
    let seq = 0;
    for (let i = 0; i < 60; i++) tickPlayers(world, new Map([[p.id, cmd(++seq, { buttons: MoveButton.Jump })]]), rules);
    expect(p.pos.y).toBeCloseTo(floatLine(SEA) + PLAYER_HALF.y, 9);
    expect(p.vel.y).toBe(0);
  });

  it("stops a hull dropped from a height into deep water at the float line", () => {
    const { world, rules } = makeWorld(true);
    const p = addPlayer(world, rules);
    p.pos = { x: 60, y: 30, z: 0 };
    let seq = 0;
    for (let i = 0; i < 60 * 3; i++) {
      tickPlayers(world, new Map([[p.id, cmd(++seq)]]), rules);
      expect(p.pos.y - PLAYER_HALF.y).toBeGreaterThanOrEqual(floatLine(SEA) - 1e-9);
    }
    expect(p.pos.y - PLAYER_HALF.y).toBeCloseTo(floatLine(SEA), 9);
    expect(p.vel.y).toBe(0);
    expect(p.pos.y + PLAYER_EYE_OFFSET).toBeCloseTo(SEA + 0.3, 9);
  });

  it("derives afloat from the place alone, so a client's prediction and the host's replay agree to the bit", () => {
    const run = (authoritative: boolean) => {
      const { world, rules } = makeWorld(true, authoritative);
      const p = addPlayer(world, rules);
      const trace: number[] = [];
      for (let i = 1; i <= 60 * 90; i++) {
        const yaw = Math.PI / 2 + Math.sin(i / 97) * 1.2;
        tickPlayers(world, new Map([[p.id, cmd(i, { moveZ: i % 600 < 480 ? 1 : 0, moveX: i % 200 < 50 ? 0.5 : 0, yaw, buttons: i % 311 === 0 ? MoveButton.Jump : 0 })]]), rules);
        trace.push(p.pos.x, p.pos.y, p.pos.z, p.vel.x, p.vel.y, p.vel.z);
      }
      return trace;
    };
    const host = run(true);
    expect(run(false)).toEqual(host);
    expect(run(true)).toEqual(host);
  });

  it("reads the same where the bed rises: with no water the walk is the old walk", () => {
    const start = { pos: { x: 3, y: 1, z: 0 }, vel: { x: 1, y: 0, z: 0 }, grounded: false };
    const input = cmd(1, { moveZ: 1 });
    expect(stepMovement(start, input, TICK_DT, [], PLAYER_HALF, null, beach, true)).toEqual(
      stepMovement(start, input, TICK_DT, [], PLAYER_HALF, null, beach, false),
    );
  });
});

describe("floating and the lakes' walls", () => {
  registerOlympic({ tunables: {}, shapeD: (_seed, _x, _z, _u, _uDz, base) => base });
  const original = activeTerrainVariantName();
  const base = activeTerrainVariant();
  const lake = stadiumLake({ cx: 0, cz: 0, halfLen: 20, w: 30, level: 0 });
  registerTerrainVariant({ ...base, name: "float-lake", waterBodies: () => [lake] });
  afterAll(() => setActiveTerrainVariant(original));

  it("still hold a walker out of a lake's deep water, afloat or not", () => {
    setActiveTerrainVariant("float-lake");
    // A lake whose bed is far deeper than the float line, so only the walls can stop a walker.
    const deep: GroundField = { heightAt: (x, z) => (lakeShoreInto(newLakeShore(), lake.shape, x, z).s > 0 ? -6 : 2), normalAt: (_x, _z, o) => { o.x = 0; o.y = 1; o.z = 0; } };
    for (const floats of [false, true]) {
      const { world, rules } = makeWorld(floats, true, deep, null);
      (world as { forest: unknown }).forest = { seed: 7 };
      const p = addPlayer(world, rules);
      p.pos = { x: -60, y: 2 + PLAYER_HALF.y, z: 0 };
      for (let i = 1; i <= 60 * 40; i++) {
        tickPlayers(world, new Map([[p.id, cmd(i, { moveZ: 1, buttons: MoveButton.Sprint })]]), rules);
        const r = lakeShoreInto(newLakeShore(), lake.shape, p.pos.x, p.pos.z);
        if (r.s > lakeWallS(lake.shape, r.sigma) + 1e-3) throw new Error(`past the wall at tick ${i}`);
      }
      expect(p.pos.x).toBeGreaterThan(-35);
    }
    setActiveTerrainVariant(original);
  });
});
