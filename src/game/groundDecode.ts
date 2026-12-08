/**
 * The page's side of the ground's images decoded off its thread: one module worker (`groundDecode.worker.ts`) for
 * the page, started at the first image and kept, each image's bytes sent (a Blob, which is not copied) and its pixels
 * taken back by transfer. Any number may be in flight: the worker answers each as its decode ends, in whatever order.
 * The decode on the page read every picture back on the page's thread (a 512² image is a megabyte), a few
 * milliseconds an image, and a town of fifty images held the page for a quarter of a second or more.
 *
 * The images are always decoded. Where there is no Worker, it cannot be made, it fails (a browser with no
 * `OffscreenCanvas` in a worker answers each with a failure), it sends what cannot be read or it leaves an image
 * unanswered for `DECODE_TIMEOUT_MS`, that image and every later one is decoded on the page (`here`), as before.
 * Nothing here rejects but what `here` rejects.
 */
import type { DecodeReply, DecodeRequest } from "./groundDecode.worker.js";

/** How long an image waits for the worker's answer before the page decodes it itself. */
export const DECODE_TIMEOUT_MS = 10_000;

export type GroundDecoder = {
  /** `blob`'s pixels at `size`, RGBA, rows turned over; `onWorker` is told where the worker made them. */
  decode(blob: Blob, size: number, onWorker?: () => void): Promise<Uint8ClampedArray>;
  /** How many images are out with the worker now. */
  readonly out: number;
  /** Ends the worker: every image out, and every later one, is decoded on the page. */
  dispose(): void;
};

type Job = { blob: Blob; size: number; resolve(pixels: Uint8ClampedArray): void; reject(error: unknown): void; timer: ReturnType<typeof setTimeout> | null; onWorker?: () => void };

let lastId = 0;

export function createGroundDecoder(deps: {
  /** The page's own decode, the fallback. */
  here(blob: Blob, size: number): Promise<Uint8ClampedArray>;
  /** Starts the worker; null where none can be had. */
  start?: () => Worker | null;
  timeoutMs?: number;
}): GroundDecoder {
  const limit = deps.timeoutMs ?? DECODE_TIMEOUT_MS;
  const start = deps.start ?? ((): Worker | null => (typeof Worker === "undefined" ? null : new Worker(new URL("./groundDecode.worker.ts", import.meta.url), { type: "module" })));
  let worker: Worker | null = null;
  /** The worker is of no use, or never was: every image is the page's. */
  let broken = false;
  const out = new Map<number, Job>();

  function here(job: Job): void {
    deps.here(job.blob, job.size).then(job.resolve, job.reject);
  }

  function stop(): void {
    if (worker === null) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    worker = null;
  }

  /** The worker is given up: what it was sent is decoded here, and so is everything after. */
  function fail(): void {
    if (broken) return;
    broken = true;
    stop();
    const left = [...out.values()];
    out.clear();
    for (const job of left) {
      if (job.timer !== null) clearTimeout(job.timer);
      here(job);
    }
  }

  function take(reply: DecodeReply): void {
    const job = out.get(reply.id);
    if (job === undefined) return;
    if (!("pixels" in reply) || reply.pixels.length !== job.size * job.size * 4) {
      fail();
      return;
    }
    out.delete(reply.id);
    if (job.timer !== null) clearTimeout(job.timer);
    job.onWorker?.();
    job.resolve(reply.pixels);
  }

  /** Whether there is a worker to send to, starting one at the first image. */
  function started(): boolean {
    if (worker !== null) return true;
    if (broken) return false;
    try {
      worker = start();
    } catch {
      worker = null;
    }
    if (worker === null) {
      broken = true;
      return false;
    }
    worker.onmessage = (event: MessageEvent<DecodeReply>): void => {
      try {
        take(event.data);
      } catch {
        fail();
      }
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    return true;
  }

  return {
    decode(blob, size, onWorker) {
      return new Promise<Uint8ClampedArray>((resolve, reject) => {
        const job: Job = { blob, size, resolve, reject, timer: null, ...(onWorker === undefined ? {} : { onWorker }) };
        if (!started()) {
          here(job);
          return;
        }
        const id = ++lastId;
        out.set(id, job);
        job.timer = setTimeout(fail, limit);
        try {
          const request: DecodeRequest = { id, blob, size };
          (worker as Worker).postMessage(request);
        } catch {
          fail();
        }
      });
    },
    get out() {
      return out.size;
    },
    dispose() {
      fail();
    },
  };
}
