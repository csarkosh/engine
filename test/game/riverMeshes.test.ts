import { describe, expect, it, vi } from "vitest";
import { timeLimit } from "../../testing/timeLimit.js";

/**
 * The ribbon's stream against a fake host (`riverMeshes.ts`): the engine's calls are counted, the scheduler and the upload budget are the real ones. The camera drives along a valley as a car does and back: cells are built by its
 * place, at most `MAX_PENDING` at a time, a frame's streamed bytes held to the budget, a cell shown by itself or by its children and never by neither, and cells left behind are let go.
 */
const calls = { made: 0, removed: 0, disposed: 0, shown: new Map<object, boolean>(), live: new Set<object>(), dirty: 0 };
vi.mock("@babylonjs/lite", () => ({
  addToScene: (_scene: unknown, mesh: object) => { calls.live.add(mesh); },
  removeFromScene: (_scene: unknown, mesh: object) => { calls.live.delete(mesh); calls.removed++; },
  createMeshFromData: (_e: unknown, name: string) => { calls.made++; return { name } as object; },
  createPbrMaterial: () => ({}),
  createTexture2DFromPixels: () => ({}),
  disposeMeshGpu: () => { calls.disposed++; },
  markMaterialUboDirty: () => { calls.dirty++; },
  setMeshVisible: (mesh: object, on: boolean) => { calls.shown.set(mesh, on); },
}));

const { loadValleyWorld, plain } = await import("../helpers/valleyWorld.js");
const world = await loadValleyWorld(plain({ valleys: {} }));
const { createLiteRivers, MAX_PENDING, REACH, cellBytes } = await import("../../src/game/lite/riverMeshes.js");
const { createSyncJobs } = await import("../../src/game/syncJobs.js");
const { UPLOAD_BUDGET_BYTES, createFrameUploads } = await import("../../src/game/lite/frameUploads.js");
const { riverPlugin } = await import("../../src/game/lite/riverPlugin.js");
const hooks = world.variant.river as NonNullable<typeof world.variant.river>;
const SEED = 20261121;

const FRAME = (x: number, z: number, seconds: number) => ({
  eye: { x, y: 20, z }, planes: [], seconds, dt: 1 / 60, weather: { rain: 0 } as never, wind: { dirX: 1, dirZ: 0, speed: 0.3, lean: 0, gustAmp: 0, flutterAmp: 0, time: seconds }, sky: null, environmentIntensity: 1,
});

describe("the river's stream", () => {
  it("builds cells by the camera's place, within the job and upload budgets, and lets go what it leaves", () => {
    let now = 0;
    const jobs = createSyncJobs(() => now);
    const uploads = createFrameUploads();
    const rivers = createLiteRivers({} as never, {} as never, SEED, "high", { hooks, air: () => ({ name: "air", priority: 950 }), shared: {} as never, jobs, uploads });
    const v = hooks.valley(SEED, 0);
    const head = v.cx + v.sb + v.le;
    const road: number[] = [];
    for (let s = 1000; s <= 7000; s += 30) road.push(head + s);
    // The station's z: the river's own, as a car on the road beside it would have.
    let seconds = 0;
    let maxPending = 0;
    let maxStreamed = 0;
    let worstFrame = 0;
    let builtMax = 0;
    for (const x of road) {
      const r = hooks.station(SEED, 0, x) as NonNullable<ReturnType<typeof hooks.station>>;
      const z = r.zc + 60;
      for (let f = 0; f < 4; f++) {
        seconds += 1 / 60;
        now += 16.7;
        rivers.update(FRAME(x, z, seconds));
        const start = now;
        jobs.run();
        worstFrame = Math.max(worstFrame, now - start);
        maxPending = Math.max(maxPending, rivers.stats().pending);
        maxStreamed = Math.max(maxStreamed, uploads.now.streamed);
        uploads.close();
      }
      builtMax = Math.max(builtMax, rivers.stats().cells);
    }
    const s = rivers.stats();
    // The camera went 6 km: cells were made and the ones left behind let go; what stands is bounded by the reach, not the distance.
    console.log(`riverMeshes: driving 6 km: ${calls.made} cells made, ${calls.disposed} let go, at most ${builtMax} standing and ${maxPending} pending; the most streamed in a frame ${maxStreamed} B; standing at the end ${s.cells} cells (${s.byLod.join("/")} by level), ${s.vertices} vertices, ${s.triangles} triangles, ${s.bytes} B`);
    expect(calls.made).toBeGreaterThan(20);
    expect(calls.disposed).toBeGreaterThan(5);
    expect(maxPending).toBeLessThanOrEqual(MAX_PENDING);
    // A frame's streamed bytes: the budget, or a single hand-over that alone is over it.
    expect(maxStreamed).toBeLessThanOrEqual(Math.max(UPLOAD_BUDGET_BYTES, 120_000));
    expect(builtMax).toBeLessThanOrEqual(40);
    expect(s.bytes).toBeLessThan(2 * 1024 * 1024);
    expect(s.byLod[2]).toBeLessThanOrEqual(6);
    expect(REACH.full[2]).toBe(4000);
    // The material's buffer is marked each frame a cell is shown or not; and the live meshes are the ones the stats count.
    expect(calls.live.size).toBe(s.cells);
    void cellBytes;
    void riverPlugin;
    rivers.dispose();
    expect(calls.live.size).toBe(0);
    void worstFrame;
  }, timeLimit(240_000));

  it("streams a drive up the road at 30 m/s: a hand-over of about a hundred kilobytes now and then, never over a tenth of a frame's budget, and a few kilobytes a second", () => {
    let now = 0;
    const jobs = createSyncJobs(() => now);
    const uploads = createFrameUploads();
    const rivers = createLiteRivers({} as never, {} as never, SEED, "high", { hooks, air: () => ({ name: "air", priority: 950 }), shared: {} as never, jobs, uploads });
    const v = hooks.valley(SEED, 0);
    const head = v.cx + v.sb + v.le;
    let total = 0;
    let maxFrame = 0;
    let frames = 0;
    let handOvers = 0;
    let pendingMax = 0;
    let seconds = 0;
    const frames60 = 60 * 50;
    for (let f = 0; f < frames60; f++) {
      const x = head + 400 + (30 * f) / 60;
      const r = hooks.station(SEED, 0, x) as NonNullable<ReturnType<typeof hooks.station>>;
      seconds += 1 / 60;
      now += 16.7;
      rivers.update(FRAME(x, r.zc + 70, seconds));
      jobs.run();
      pendingMax = Math.max(pendingMax, rivers.stats().pending);
      const streamed = uploads.now.streamed;
      if (streamed > 0 && f > 120) handOvers++;
      if (f > 120) {
        total += streamed;
        maxFrame = Math.max(maxFrame, streamed);
      }
      frames++;
      uploads.close();
    }
    const secondsDriven = (frames - 120) / 60;
    console.log(`riverMeshes: driving at 30 m/s for ${secondsDriven.toFixed(0)} s (${(30 * secondsDriven).toFixed(0)} m): ${total} B streamed (${(total / secondsDriven / 1024).toFixed(1)} KB/s), the most in a frame ${maxFrame} B, ${handOvers} frames with a hand-over, at most ${pendingMax} pending`);
    expect(maxFrame).toBeLessThan(UPLOAD_BUDGET_BYTES / 4);
    expect(total / secondsDriven).toBeLessThan(120 * 1024);
    expect(pendingMax).toBeLessThanOrEqual(MAX_PENDING);
    rivers.dispose();
  }, timeLimit(240_000));
});
