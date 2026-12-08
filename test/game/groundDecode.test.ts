import { afterEach, describe, expect, it, vi } from "vitest";
import { createGroundDecoder } from "../../src/game/groundDecode.js";
import { decodeReply, type DecodeReply, type DecodeRequest } from "../../src/game/groundDecode.worker.js";
import { flipRowsY } from "../../src/game/groundPixels.js";
import { sourceText } from "../helpers/source.js";

type FakeWorker = {
  posted: DecodeRequest[];
  terminated: number;
  onmessage: ((event: { data: DecodeReply }) => void) | null;
  onerror: (() => void) | null;
  onmessageerror: (() => void) | null;
  postMessage(message: DecodeRequest): void;
  terminate(): void;
};

function fakeWorker(): FakeWorker {
  const worker: FakeWorker = {
    posted: [], terminated: 0, onmessage: null, onerror: null, onmessageerror: null,
    postMessage(message) {
      worker.posted.push(message);
    },
    terminate() {
      worker.terminated++;
    },
  };
  return worker;
}

const SIZE = 2;
const pixels = (fill: number): Uint8ClampedArray => new Uint8ClampedArray(SIZE * SIZE * 4).fill(fill);
const blob = (name: string): Blob => new Blob([name]);

function make(start: () => FakeWorker | null = () => fakeWorker()) {
  const here: Blob[] = [];
  let made: FakeWorker | null = null;
  const decoder = createGroundDecoder({
    here: async (b) => {
      here.push(b);
      return pixels(7);
    },
    start: () => {
      made = start();
      return made as unknown as Worker | null;
    },
    timeoutMs: 1000,
  });
  return { decoder, here, worker: () => made as FakeWorker };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the ground's images decoded off the page's thread", () => {
  it("sends several at once and takes each answer as it comes, in any order", async () => {
    const { decoder, here, worker } = make();
    const told: string[] = [];
    const a = decoder.decode(blob("a"), SIZE, () => told.push("a"));
    const b = decoder.decode(blob("b"), SIZE, () => told.push("b"));
    const c = decoder.decode(blob("c"), SIZE);
    expect(worker().posted.map((r) => r.size)).toEqual([SIZE, SIZE, SIZE]);
    expect(decoder.out).toBe(3);
    const [ia, ib, ic] = worker().posted.map((r) => r.id);
    worker().onmessage?.({ data: { id: ic!, pixels: pixels(3) } });
    worker().onmessage?.({ data: { id: ia!, pixels: pixels(1) } });
    worker().onmessage?.({ data: { id: ib!, pixels: pixels(2) } });
    expect((await a)[0]).toBe(1);
    expect((await b)[0]).toBe(2);
    expect((await c)[0]).toBe(3);
    expect(told).toEqual(["a", "b"]);
    expect(here).toEqual([]);
    expect(decoder.out).toBe(0);
  });

  it("decodes on the page where no worker can be had", async () => {
    const { decoder, here } = make(() => null);
    expect((await decoder.decode(blob("a"), SIZE))[0]).toBe(7);
    expect(here).toHaveLength(1);
  });

  it("decodes on the page an image the worker could not, alone: the worker goes on with the rest", async () => {
    const { decoder, here, worker } = make();
    const a = decoder.decode(blob("a"), SIZE);
    const b = decoder.decode(blob("b"), SIZE);
    const w = worker();
    w.onmessage?.({ data: { id: w.posted[0]!.id, failed: "a broken image" } });
    expect((await a)[0]).toBe(7);
    expect(w.terminated).toBe(0);
    w.onmessage?.({ data: { id: w.posted[1]!.id, pixels: pixels(2) } });
    expect((await b)[0]).toBe(2);
    // And the next goes to the worker as before.
    const c = decoder.decode(blob("c"), SIZE);
    expect(w.posted).toHaveLength(3);
    w.onmessage?.({ data: { id: w.posted[2]!.id, pixels: pixels(3) } });
    expect((await c)[0]).toBe(3);
    expect(here).toHaveLength(1);
  });

  it("decodes on the page an answer of the wrong size, alone", async () => {
    const { decoder, here, worker } = make();
    const a = decoder.decode(blob("a"), SIZE);
    worker().onmessage?.({ data: { id: worker().posted[0]!.id, pixels: new Uint8ClampedArray(3) } });
    expect((await a)[0]).toBe(7);
    expect(here).toHaveLength(1);
    expect(worker().terminated).toBe(0);
  });

  it("times an image from when the worker begins it: one it does not finish in time is the page's, alone", async () => {
    vi.useFakeTimers();
    const { decoder, here, worker } = make();
    const a = decoder.decode(blob("a"), SIZE);
    const b = decoder.decode(blob("b"), SIZE);
    const w = worker();
    const [ia, ib] = w.posted.map((r) => r.id);
    // Begun late, but begun: no limit has run out yet.
    await vi.advanceTimersByTimeAsync(900);
    w.onmessage?.({ data: { id: ia!, began: true } });
    w.onmessage?.({ data: { id: ib!, began: true } });
    await vi.advanceTimersByTimeAsync(900);
    w.onmessage?.({ data: { id: ib!, pixels: pixels(2) } });
    expect((await b)[0]).toBe(2);
    await vi.advanceTimersByTimeAsync(200);
    expect((await a)[0]).toBe(7);
    expect(here).toHaveLength(1);
    expect(w.terminated).toBe(0);
    // Its late answer is let go of.
    w.onmessage?.({ data: { id: ia!, pixels: pixels(1) } });
    expect(decoder.out).toBe(0);
  });

  it("gives the worker up where it does not begin an image in time, errs or cannot be read: what was out and what comes after is the page's", async () => {
    vi.useFakeTimers();
    const { decoder, here, worker } = make();
    const a = decoder.decode(blob("a"), SIZE);
    await vi.advanceTimersByTimeAsync(1001);
    expect((await a)[0]).toBe(7);
    expect(worker().terminated).toBe(1);
    expect((await decoder.decode(blob("b"), SIZE))[0]).toBe(7);
    expect(here).toHaveLength(2);
    for (const broken of ["onerror", "onmessageerror"] as const) {
      const other = make();
      const b = other.decoder.decode(blob("b"), SIZE);
      const c = other.decoder.decode(blob("c"), SIZE);
      other.worker()[broken]?.();
      expect((await b)[0], broken).toBe(7);
      expect((await c)[0], broken).toBe(7);
      expect(other.worker().terminated, broken).toBe(1);
    }
  });

  it("the worker answers with the pixels' buffer to transfer, or one failure", async () => {
    const made = pixels(4);
    const ok = await decodeReply({ id: 3, blob: blob("a"), size: SIZE }, async () => made);
    expect(ok.reply).toEqual({ id: 3, pixels: made });
    expect(ok.transfer).toEqual([made.buffer]);
    const bad = await decodeReply({ id: 4, blob: blob("a"), size: SIZE }, async () => {
      throw new Error("broken image");
    });
    expect(bad).toEqual({ reply: { id: 4, failed: "broken image" }, transfer: [] });
  });

  it("turns the rows over as the arrays read them", () => {
    const rows = Uint8ClampedArray.from([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]);
    expect([...flipRowsY(rows, 2)]).toEqual([3, 3, 3, 3, 4, 4, 4, 4, 1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it("is how every ground image is decoded, and its worker's script is fetched ahead with the engine's others", () => {
    expect(sourceText("game/groundLayers.ts")).toContain('return pageGroundDecoder().decode(blob, size, () => readyMarksNow().used("groundWorker"));');
    expect(sourceText("game/engineWorkerScripts.ts")).toContain("[skyScript, oceanLoopScript, impostorFieldScript, groundDecodeScript]");
  });
});
