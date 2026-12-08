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

  it("gives the worker up at a failure: what was out and what comes after is decoded on the page", async () => {
    const { decoder, here, worker } = make();
    const a = decoder.decode(blob("a"), SIZE);
    const b = decoder.decode(blob("b"), SIZE);
    const w = worker();
    w.onmessage?.({ data: { id: w.posted[0]!.id, failed: "no OffscreenCanvas" } });
    expect((await a)[0]).toBe(7);
    expect((await b)[0]).toBe(7);
    expect(w.terminated).toBe(1);
    expect((await decoder.decode(blob("c"), SIZE))[0]).toBe(7);
    expect(here).toHaveLength(3);
    expect(w.posted).toHaveLength(2);
  });

  it("refuses an answer of the wrong size, and decodes on the page", async () => {
    const { decoder, here, worker } = make();
    const a = decoder.decode(blob("a"), SIZE);
    worker().onmessage?.({ data: { id: worker().posted[0]!.id, pixels: new Uint8ClampedArray(3) } });
    expect((await a)[0]).toBe(7);
    expect(here).toHaveLength(1);
  });

  it("decodes on the page an image the worker leaves unanswered too long, and a worker that errs", async () => {
    vi.useFakeTimers();
    const { decoder, here } = make();
    const a = decoder.decode(blob("a"), SIZE);
    await vi.advanceTimersByTimeAsync(1001);
    expect((await a)[0]).toBe(7);
    expect(here).toHaveLength(1);
    const other = make();
    const b = other.decoder.decode(blob("b"), SIZE);
    other.worker().onerror?.();
    expect((await b)[0]).toBe(7);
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
