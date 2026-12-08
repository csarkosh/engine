/**
 * A decoded image's rows turned over, as the ground's arrays read them (`groundLayers.ts`): pure, so the page and the
 * decoding worker (`groundDecode.worker.ts`) share it, and Node tests it.
 */

/** Reverse RGBA row order in place-equivalent fashion (row 0 <-> row
 * `size - 1`, etc.). Pure and Node-testable, unlike the decode around it —
 * see `decodeGroundLayer`'s comment for why this exists instead of an
 * `invertY` flag on the GPU texture. */
export function flipRowsY(data: Uint8ClampedArray, size: number): Uint8ClampedArray {
  const rowBytes = size * 4;
  const out = new Uint8ClampedArray(data.length);
  for (let row = 0; row < size; row++) {
    const src = row * rowBytes;
    out.set(data.subarray(src, src + rowBytes), (size - 1 - row) * rowBytes);
  }
  return out;
}

/**
 * An image's bytes as RGBA at `size`, with no colour management and no premultiplied alpha, its rows turned over:
 * the browser's decode (`createImageBitmap`), drawn to a canvas of the page's or of a worker's (`OffscreenCanvas`)
 * and read back.
 */
export async function decodeImagePixels(blob: Blob, size: number): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx === null) {
    bitmap.close();
    throw new Error("no 2d context");
  }
  ctx.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();
  return flipRowsY(ctx.getImageData(0, 0, size, size).data, size);
}
