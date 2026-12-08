/**
 * The ground's images decoded off the page's thread: a module worker, which Vite bundles from the
 * `new Worker(new URL(...), { type: "module" })` in `groundDecode.ts`. Each request is an image's bytes and the side
 * it is read at; the reply is its RGBA rows turned over (`decodeImagePixels`), the buffer transferred, not copied.
 * Requests are answered as each decode ends, however many are in flight; each is told as begun the moment it arrives
 * (`began`), so the page times the decode itself and not the wait to be heard.
 */
import { decodeImagePixels } from "./groundPixels.js";

export type DecodeRequest = { id: number; blob: Blob; size: number };
export type DecodeReply = { id: number; began: true } | { id: number; pixels: Uint8ClampedArray } | { id: number; failed: string };

/** The request's pixels and the buffer to send them by, or one failure where they cannot be made. */
export async function decodeReply(request: DecodeRequest, decode = decodeImagePixels): Promise<{ reply: DecodeReply; transfer: ArrayBuffer[] }> {
  const { id } = request;
  try {
    const pixels = await decode(request.blob, request.size);
    return { reply: { id, pixels }, transfer: [pixels.buffer as ArrayBuffer] };
  } catch (error) {
    return { reply: { id, failed: error instanceof Error ? error.message : String(error) }, transfer: [] };
  }
}

// Only inside a worker: under Node, where a test imports `decodeReply`, and on a page, there is no WorkerGlobalScope.
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === "function") {
  self.onmessage = (event: MessageEvent<DecodeRequest>): void => {
    self.postMessage({ id: event.data.id, began: true } satisfies DecodeReply);
    void decodeReply(event.data).then(({ reply, transfer }) => self.postMessage(reply, { transfer }));
  };
}
