import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerOlympic } from "../../src/sim/olympic.js";
import { activeTerrainVariant, activeTerrainVariantName, registerTerrainVariant, setActiveTerrainVariant } from "../../src/sim/terrain.js";
import { createSeaRingMover } from "../../src/game/seaRingMoves.js";
import { createSeaRingServer, type WorldSeaRingsRequest } from "../../src/game/seaRingServe.js";
import { createSeaRingWork } from "../../src/game/seaRingWork.js";
import { WATER_RING_COUNT, createWaterRingSamples, updateWaterRingSamples, waterHoleCellsFor, type WaterRingSamples } from "../../src/game/water.js";
import { createWorldLink } from "../../src/game/worldLink.js";
import type { WorldPrepReply } from "../../src/game/worldWork.js";

registerOlympic(null);

/**
 * How the sea's rings follow the centre (`seaRingMoves.ts`). With the world's worker, the rings do not change between
 * the ask and the reply, then all of the set change in one frame, each to what the page's own moves make for the
 * set's place, and always one set for one place (every ring's hole whole inside it). With no worker, or once it has
 * failed, every frame moves the rings on the page as the sea always did.
 */
const SEED = 31;
const VARIANT = "sea-mover-field";
const field = (x: number, z: number): number => 3.1 * Math.cos(x / 21.7) + 1.9 * Math.sin(z / 15.3) - 1 + 0.01 * Math.sin((x - 2 * z) / 4.1);
const original = activeTerrainVariantName();
registerTerrainVariant({ ...activeTerrainVariant(), name: VARIANT, sample: (_seed, x, z) => ({ h: field(x, z), dx: 0, dz: 0 }) });
beforeAll(() => setActiveTerrainVariant(VARIANT));
afterAll(() => setActiveTerrainVariant(original));

const ringsAt = (x: number, z: number): WaterRingSamples[] => Array.from({ length: WATER_RING_COUNT }, (_, level) => createWaterRingSamples(SEED, level, x, z));
const copies = (rings: WaterRingSamples[]): WaterRingSamples[] => rings.map((ring) => ({ ...ring, h: ring.h.slice() }));

/** A worker served in this thread by a sea server: posts are queued, and `pump` serves them and delivers the replies. */
function served() {
  let onmessage: ((event: { data: WorldPrepReply }) => void) | null = null;
  const queue: WorldSeaRingsRequest[] = [];
  const replies: WorldPrepReply[] = [];
  const serve = createSeaRingServer((reply) => replies.push(reply), () => ({ seed: SEED, variant: VARIANT }), () => 0);
  const worker = {
    terminated: 0,
    get onmessage() {
      return onmessage;
    },
    set onmessage(heard) {
      onmessage = heard;
    },
    onerror: null as ((event: unknown) => void) | null,
    onmessageerror: null as ((event: unknown) => void) | null,
    postMessage(message: WorldSeaRingsRequest) {
      queue.push(structuredClone(message));
    },
    terminate() {
      worker.terminated += 1;
    },
  };
  const link = createWorldLink(worker as unknown as Worker);
  const work = createSeaRingWork(link, { seed: SEED, variant: VARIANT });
  const pump = (): void => {
    while (queue.length > 0) {
      serve.ask(queue.shift() as WorldSeaRingsRequest);
      while (serve.step()) { /* all */ }
    }
    for (const reply of replies.splice(0)) onmessage?.({ data: reply });
  };
  return { worker, link, work, pump, queue };
}

/** Every ring but the finest holds the finer ring's footprint inside it: one set for one place. */
function oneSet(rings: WaterRingSamples[]): void {
  for (let level = 1; level < WATER_RING_COUNT; level++) {
    const hole = waterHoleCellsFor(rings[level] as WaterRingSamples, rings[level - 1] as WaterRingSamples);
    expect(hole.x0).toBeGreaterThan(0);
    expect(hole.z0).toBeGreaterThan(0);
    expect(hole.x0 + 64).toBeLessThan(128);
    expect(hole.z0 + 64).toBeLessThan(128);
  }
}

const sameRings = (a: WaterRingSamples[], b: WaterRingSamples[]): void => {
  for (let level = 0; level < WATER_RING_COUNT; level++) {
    expect(a[level]?.originX).toBe(b[level]?.originX);
    expect(a[level]?.originZ).toBe(b[level]?.originZ);
    expect(a[level]?.h).toEqual(b[level]?.h);
  }
};

describe("the sea's rings following the centre", () => {
  it("with no worker, moves the rings on the page each frame as before", () => {
    const rings = ringsAt(0, 0);
    const here = copies(rings);
    const mover = createSeaRingMover(rings, SEED, null);
    const moved: boolean[] = Array.from({ length: WATER_RING_COUNT }, () => true);
    for (let i = 1; i <= 40; i++) {
      const x = i * 7.3;
      const z = -i * 3.1;
      mover.step(x, z, moved);
      const was = here.map((ring) => updateWaterRingSamples(ring, SEED, x, z));
      expect(moved).toEqual(was);
      sameRings(rings, here);
    }
    expect(mover.waiting).toBe(false);
  });

  it("with a worker, leaves the rings until the reply, then moves every ring of the set in one frame, to the page's own moves for the set's place", () => {
    const { work, pump, queue } = served();
    const rings = ringsAt(1.5, 2.5);
    const mover = createSeaRingMover(rings, SEED, work);
    const moved: boolean[] = Array.from({ length: WATER_RING_COUNT }, () => false);
    /** The rings as the page would move them, for the place each set was asked at. */
    const here = copies(rings);
    let commits = 0;
    let asks = 0;
    let lastAsked: [number, number] | null = null;
    for (let i = 1; i <= 60; i++) {
      // About 25 m/s at 60 frames, with a few frames' latency: the reply is served every third frame.
      const x = 1.5 + i * 0.42 * 3;
      const z = 2.5 + i * 0.17 * 3;
      const before = copies(rings);
      const wasWaiting = mover.waiting;
      const posts = queue.length;
      mover.step(x, z, moved);
      if (queue.length > posts) {
        asks++;
        lastAsked = [x, z];
      }
      if (moved.some(Boolean)) {
        commits++;
        // A commit comes only after an ask, and moves the rings to the page's moves for the set's place.
        expect(wasWaiting).toBe(true);
        sameRings(rings, here);
        oneSet(rings);
      } else {
        // Between the ask and the reply, nothing changes.
        sameRings(rings, before);
      }
      if (i % 3 === 0) {
        pump();
        if (lastAsked !== null) {
          for (const ring of here) updateWaterRingSamples(ring, SEED, lastAsked[0], lastAsked[1]);
          lastAsked = null;
        }
      }
    }
    expect(asks).toBeGreaterThan(5);
    expect(commits).toBeGreaterThan(5);
    // The rings lag the centre by at most a set: held at the last place, they come to the ring built fresh there.
    const end: [number, number] = [1.5 + 60 * 0.42 * 3, 2.5 + 60 * 0.17 * 3];
    for (let k = 0; k < 4; k++) {
      pump();
      mover.step(end[0], end[1], moved);
    }
    expect(mover.waiting).toBe(false);
    sameRings(rings, ringsAt(end[0], end[1]));
  });

  it("commits all of a set's rings in the same frame: a reply that moves several moves them together", () => {
    const { work, pump } = served();
    const rings = ringsAt(0, 0);
    const mover = createSeaRingMover(rings, SEED, work);
    const moved: boolean[] = Array.from({ length: WATER_RING_COUNT }, () => false);
    // A jump far enough to move every ring.
    mover.step(3000, -2000, moved);
    expect(moved.every((m) => !m)).toBe(true);
    expect(mover.waiting).toBe(true);
    mover.step(3001, -2000, moved);
    expect(moved.every((m) => !m)).toBe(true);
    pump();
    mover.step(3002, -2000, moved);
    expect(moved.every(Boolean)).toBe(true);
    sameRings(rings, ringsAt(3000, -2000));
    oneSet(rings);
  });

  it("once the client fails, moves the rings on the page from where they stand, for good", () => {
    const { worker, work, pump, queue } = served();
    const rings = ringsAt(0, 0);
    const mover = createSeaRingMover(rings, SEED, work);
    const moved: boolean[] = Array.from({ length: WATER_RING_COUNT }, () => false);
    mover.step(500, 0, moved);
    expect(mover.waiting).toBe(true);
    worker.onmessage?.({ data: { id: (queue[0] as WorldSeaRingsRequest).id, kind: "failed", message: "no" } });
    expect(work.failed).toBe(true);
    const here = ringsAt(0, 0);
    mover.step(510, 0, moved);
    expect(moved).toEqual(here.map((ring) => updateWaterRingSamples(ring, SEED, 510, 0)));
    sameRings(rings, here);
    pump();
    mover.step(900, 40, moved);
    expect(moved).toEqual(here.map((ring) => updateWaterRingSamples(ring, SEED, 900, 40)));
    sameRings(rings, here);
    expect(mover.waiting).toBe(false);
  });

  it("a stop drops its set: its reply is never committed, and the next frame asks again", () => {
    const { work, pump, queue } = served();
    const rings = ringsAt(0, 0);
    const mover = createSeaRingMover(rings, SEED, work);
    const moved: boolean[] = Array.from({ length: WATER_RING_COUNT }, () => false);
    mover.step(500, 0, moved);
    mover.stop();
    expect(mover.waiting).toBe(false);
    expect(work.out).toBe(false);
    expect(queue.at(-1)?.stop).toBe(true);
    pump();
    mover.step(500, 0, moved);
    expect(moved.every((m) => !m)).toBe(true);
    expect(mover.waiting).toBe(true);
    pump();
    mover.step(500, 0, moved);
    expect(moved.some(Boolean)).toBe(true);
    sameRings(rings, ringsAt(500, 0));
  });
});

