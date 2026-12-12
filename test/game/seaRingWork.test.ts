import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant, activeTerrainVariantName, registerTerrainVariant, setActiveTerrainVariant } from "../../src/sim/terrain.js";
import { createWorkOrder } from "../../src/game/ringServe.js";
import { createRingWork } from "../../src/game/ringWork.js";
import { createSeaRingServer, seaRingsTransfer, type WorldSeaRingsRequest } from "../../src/game/seaRingServe.js";
import { createSeaRingWork } from "../../src/game/seaRingWork.js";
import {
  WATER_RING_CELLS, WATER_RING_COUNT, commitWaterRingMove, createWaterRingSamples, updateWaterRingSamples, waterRingKeptInto, waterRingMove,
  type WaterRingSamples,
} from "../../src/game/water.js";
import { createWorldLink } from "../../src/game/worldLink.js";
import type { WorldPrepReply } from "../../src/game/worldWork.js";

registerOlympic(null);

/**
 * The sea's rings' moves sampled by the world's worker: the server (`seaRingServe.ts`) samples what enters each ring
 * a set names, the client (`seaRingWork.ts`) asks and holds the reply, and the page commits it (`waterRingKeptInto`,
 * `commitWaterRingMove`). A set asked and answered commits the rings the page's own moves make for the same place,
 * to the bit; a stale reply is dropped; a `failed` reply fails the client for good; dispose releases the link.
 */
const SIDE = WATER_RING_CELLS + 1;
const SEED = 23;
const VARIANT = "sea-serve-field";

const field = (x: number, z: number): number => 2.7 * Math.sin(x / 19.1) + 2.2 * Math.cos(z / 13.7) - 0.8 + 0.01 * Math.cos((x + z) / 2.9);
const original = activeTerrainVariantName();
registerTerrainVariant({ ...activeTerrainVariant(), name: VARIANT, sample: (_seed, x, z) => ({ h: field(x, z), dx: 0, dz: 0 }) });
beforeAll(() => setActiveTerrainVariant(VARIANT));
afterAll(() => setActiveTerrainVariant(original));

type Sent = { message: WorldSeaRingsRequest; transfer: Transferable[] };

/** A worker whose posts are kept, and whose replies are delivered when the test says. */
function fakeWorker() {
  const worker = {
    posted: [] as Sent[],
    terminated: 0,
    onmessage: null as ((event: { data: WorldPrepReply }) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    onmessageerror: null as ((event: unknown) => void) | null,
    postMessage(message: WorldSeaRingsRequest, transfer?: Transferable[]) {
      worker.posted.push({ message: structuredClone(message), transfer: transfer ?? [] });
    },
    terminate() {
      worker.terminated += 1;
    },
    reply(data: Record<string, unknown>) {
      worker.onmessage?.({ data: data as unknown as WorldPrepReply });
    },
  };
  return worker;
}

/** A server for the world made, whose posts are kept with their transfers. */
function server(made: { seed: number; variant: string } | null = { seed: SEED, variant: VARIANT }) {
  const replies: { reply: WorldPrepReply; transfer: ArrayBuffer[] }[] = [];
  const serve = createSeaRingServer((reply, transfer) => replies.push({ reply, transfer }), () => made, () => 0);
  return { serve, replies };
}

/** The seven rings centred at (x, z). */
const ringsAt = (x: number, z: number): WaterRingSamples[] => Array.from({ length: WATER_RING_COUNT }, (_, level) => createWaterRingSamples(SEED, level, x, z));
const copies = (rings: WaterRingSamples[]): WaterRingSamples[] => rings.map((ring) => ({ ...ring, h: ring.h.slice() }));
const movesFor = (rings: WaterRingSamples[], x: number, z: number) =>
  rings.flatMap((ring) => (waterRingMove(ring, x, z) === null ? [] : [{ level: ring.level, fromX: ring.originX, fromZ: ring.originZ }]));

describe("the sea's rings served by the world's worker", () => {
  it("commits, from a set asked and answered, the rings the page's own moves make for the same place, over a walk", () => {
    const worker = fakeWorker();
    const link = createWorldLink(worker as unknown as Worker);
    const work = createSeaRingWork(link, { seed: SEED, variant: VARIANT });
    const { serve, replies } = server();
    const page = ringsAt(3.5, -8.25);
    const here = copies(page);
    let asked = 0;
    // Along x past the finest ring's step, diagonally, and a jump past the coarsest ring's side.
    for (const [x, z] of [[9, -8], [40, -8], [70, 31], [-180, 260], [9000, -9000]] as [number, number][]) {
      for (const ring of here) updateWaterRingSamples(ring, SEED, x, z);
      const moves = movesFor(page, x, z);
      expect(moves.length).toBeGreaterThan(0);
      const set = work.ask({ camX: x, camZ: z, moves });
      expect(set).toBeGreaterThan(0);
      expect(work.out).toBe(true);
      const sent = worker.posted[worker.posted.length - 1] as Sent;
      expect(sent.message).toMatchObject({ kind: "seaRings", seed: SEED, variant: VARIANT, set, camX: x, camZ: z, moves });
      serve.ask(sent.message);
      while (serve.step()) { /* all */ }
      expect(serve.working).toBe(false);
      const { reply, transfer } = replies[replies.length - 1] as (typeof replies)[number];
      expect(reply.kind).toBe("seaRings");
      const answer = reply as Extract<WorldPrepReply, { kind: "seaRings" }>;
      expect(answer.rings.map((r) => r.level)).toEqual(moves.map((m) => m.level));
      expect(transfer).toEqual(seaRingsTransfer(answer.rings));
      expect(transfer.length).toBe(moves.length);
      // Nothing is committed before the reply arrives.
      expect(work.take()).toBeNull();
      worker.reply({ ...answer, id: sent.message.id });
      expect(work.out).toBe(false);
      const got = work.take();
      expect(got?.set).toBe(set);
      expect(got?.moves).toEqual(moves);
      expect(work.take()).toBeNull();
      for (const entered of got?.rings ?? []) {
        const ring = page[entered.level] as WaterRingSamples;
        const to = { originX: entered.originX, originZ: entered.originZ };
        commitWaterRingMove(ring, to, waterRingKeptInto(ring, to, entered.h));
      }
      for (let level = 0; level < WATER_RING_COUNT; level++) {
        expect(page[level]?.originX).toBe(here[level]?.originX);
        expect(page[level]?.originZ).toBe(here[level]?.originZ);
        expect(page[level]?.h).toEqual(here[level]?.h);
      }
      asked++;
    }
    expect(work.record()).toMatchObject({ sets: asked, out: false, failed: false });
    expect(work.record().rings).toBeGreaterThan(asked);
  });

  it("samples only what enters a ring: the cells it keeps are left for the page", () => {
    const { serve, replies } = server();
    const ring = createWaterRingSamples(SEED, 0, 0, 0);
    serve.ask({ id: 1, kind: "seaRings", seed: SEED, variant: VARIANT, set: 1, camX: 2, camZ: 0, moves: [{ level: 0, fromX: ring.originX, fromZ: ring.originZ }] });
    expect(serve.step()).toBe(true);
    const answer = (replies[0] as (typeof replies)[number]).reply as Extract<WorldPrepReply, { kind: "seaRings" }>;
    const h = (answer.rings[0] as (typeof answer.rings)[number]).h;
    // Moved one step of 2 m along x: the last two columns entered, the rest is the page's to copy.
    for (let iz = 0; iz < SIDE; iz++) {
      for (let ix = 0; ix < SIDE; ix++) {
        if (ix < SIDE - 2) expect(h[iz * SIDE + ix]).toBe(0);
        else expect(h[iz * SIDE + ix]).not.toBe(0);
      }
    }
  });

  it("drops a stale reply: of a set asked before a stop, or of a set not the one out", () => {
    const worker = fakeWorker();
    const link = createWorldLink(worker as unknown as Worker);
    const work = createSeaRingWork(link, { seed: SEED, variant: VARIANT });
    const moves = [{ level: 0, fromX: 0, fromZ: 0 }];
    const first = work.ask({ camX: 10, camZ: 0, moves });
    const id = (worker.posted[0] as Sent).message.id;
    expect(() => work.ask({ camX: 10, camZ: 0, moves })).toThrow(/a set is out/);
    work.stop();
    expect(work.out).toBe(false);
    expect(worker.posted[1]?.message).toMatchObject({ kind: "seaRings", stop: true, id });
    worker.reply({ id, kind: "seaRings", set: first, rings: [{ level: 0, originX: 2, originZ: 0, h: new Float32Array(4) }], ms: 1 });
    expect(work.take()).toBeNull();
    const second = work.ask({ camX: 10, camZ: 0, moves });
    expect(second).toBeGreaterThan(first + 1);
    worker.reply({ id, kind: "seaRings", set: first, rings: [], ms: 1 });
    expect(work.out).toBe(true);
    expect(work.take()).toBeNull();
    worker.reply({ id, kind: "seaRings", set: second, rings: [], ms: 2 });
    expect(work.take()?.set).toBe(second);
    expect(work.record().workerMs).toBe(2);
    // A stop with nothing out posts nothing.
    const posts = worker.posted.length;
    work.stop();
    expect(worker.posted.length).toBe(posts);
  });

  it("fails for good on a failed reply of its id, and on a failed link: nothing more is asked or handed over", () => {
    const worker = fakeWorker();
    const link = createWorldLink(worker as unknown as Worker);
    const work = createSeaRingWork(link, { seed: SEED, variant: VARIANT });
    const other = createSeaRingWork(link, { seed: SEED, variant: VARIANT });
    const set = work.ask({ camX: 10, camZ: 0, moves: [{ level: 0, fromX: 0, fromZ: 0 }] });
    const id = (worker.posted[0] as Sent).message.id;
    worker.reply({ id, kind: "failed", message: "no" });
    expect(work.failed).toBe(true);
    expect(work.out).toBe(false);
    worker.reply({ id, kind: "seaRings", set, rings: [], ms: 1 });
    expect(work.take()).toBeNull();
    const posts = worker.posted.length;
    expect(work.ask({ camX: 20, camZ: 0, moves: [] })).toBe(0);
    expect(worker.posted.length).toBe(posts);
    // The other client of the link is not failed by it, but is by the link's failure.
    expect(other.failed).toBe(false);
    worker.onerror?.({});
    expect(other.failed).toBe(true);
    expect(other.record().failed).toBe(true);
  });

  it("dispose stops the set out and releases the link, which ends the worker with its last hold", () => {
    const worker = fakeWorker();
    const link = createWorldLink(worker as unknown as Worker);
    const work = createSeaRingWork(link, { seed: SEED, variant: VARIANT });
    work.ask({ camX: 10, camZ: 0, moves: [{ level: 0, fromX: 0, fromZ: 0 }] });
    work.dispose();
    expect(worker.posted[1]?.message.stop).toBe(true);
    expect(work.failed).toBe(true);
    expect(worker.terminated).toBe(1);
    work.dispose();
    expect(worker.terminated).toBe(1);
  });

  it("goes with the terrain's rings' client: made on its link, ended by its dispose", () => {
    const worker = fakeWorker();
    const link = createWorldLink(worker as unknown as Worker);
    const rings = createRingWork(link, { seed: SEED, variant: VARIANT });
    expect(rings.sea.failed).toBe(false);
    rings.sea.ask({ camX: 10, camZ: 0, moves: [{ level: 0, fromX: 0, fromZ: 0 }] });
    expect(worker.posted[0]?.message).toMatchObject({ kind: "seaRings", seed: SEED, variant: VARIANT });
    rings.dispose();
    expect(rings.sea.failed).toBe(true);
    expect(worker.posted[1]?.message).toMatchObject({ kind: "seaRings", stop: true });
    expect(worker.terminated).toBe(1);
  });

  it("the server answers a set for another world, or a level no ring has, with failed; a stop or a newer set drops the one in hand", () => {
    const none = server(null);
    none.serve.ask({ id: 4, kind: "seaRings", seed: SEED, variant: VARIANT, set: 1, camX: 0, camZ: 0, moves: [] });
    expect(none.replies[0]?.reply).toMatchObject({ id: 4, kind: "failed" });
    expect(none.serve.working).toBe(false);

    const { serve, replies } = server();
    serve.ask({ id: 5, kind: "seaRings", seed: SEED, variant: VARIANT, set: 1, camX: 0, camZ: 0, moves: [{ level: WATER_RING_COUNT, fromX: 0, fromZ: 0 }] });
    serve.step();
    expect(replies[0]?.reply).toMatchObject({ id: 5, kind: "failed" });
    expect(serve.working).toBe(false);

    const two = [{ level: 0, fromX: -64, fromZ: -64 }, { level: 1, fromX: -128, fromZ: -128 }];
    serve.ask({ id: 5, kind: "seaRings", seed: SEED, variant: VARIANT, set: 2, camX: 500, camZ: 0, moves: two });
    expect(serve.step()).toBe(true);
    expect(serve.working).toBe(true);
    serve.ask({ id: 5, kind: "seaRings", seed: SEED, variant: VARIANT, set: 3, camX: 0, camZ: 0, moves: [], stop: true });
    expect(serve.working).toBe(false);
    expect(serve.step()).toBe(false);
    serve.ask({ id: 5, kind: "seaRings", seed: SEED, variant: VARIANT, set: 4, camX: 500, camZ: 0, moves: two });
    expect(serve.step()).toBe(true);
    serve.ask({ id: 5, kind: "seaRings", seed: SEED, variant: VARIANT, set: 5, camX: 0, camZ: 0, moves: [] });
    expect(serve.step()).toBe(true);
    expect(replies.slice(1).map((r) => r.reply)).toEqual([{ id: 5, kind: "seaRings", set: 5, rings: [], ms: 0 }]);
  });

  it("the worker's order steps a set of the sea's rings before any other work", () => {
    const log: string[] = [];
    const counter = (tag: string, n: number) => {
      let left = n;
      return {
        get working() {
          return left > 0;
        },
        step() {
          if (left === 0) return false;
          left--;
          log.push(tag);
          return true;
        },
      };
    };
    const order = createWorkOrder(counter("r", 2), counter("c", 1), counter("p", 1), counter("s", 2));
    while (order.step()) { /* all */ }
    expect(log.join("")).toBe("ssrrcp");
  });
});
