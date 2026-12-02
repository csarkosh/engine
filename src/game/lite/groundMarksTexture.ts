/**
 * The ground marks' field (`groundMarks.ts`) as a texture the terrain and the grass read: RGBA8, linear, one level,
 * repeating (a cell of the world is its place in whole cells wrapped by the size, so the texture is read at the
 * place over the field's width). `upload` hands over only what changed since it was last called, the rectangles
 * the field keeps, and nothing when nothing did.
 */
import { createTexture2DFromPixels, getGpuDevice, releaseTexture, type EngineContext, type Texture2D } from "@babylonjs/lite";
import { MARK_BYTES, takeDirty, type GroundMarks, type MarkRect } from "../groundMarks.js";
import type { FrameUploads } from "./frameUploads.js";

export type GroundMarksTexture = {
  readonly texture: Texture2D;
  /** Writes the cells that changed since the last call. */
  upload(): void;
  dispose(): void;
};

/** `uploads`, where the renderer keeps a record of its uploads: the texture's size is counted once, as a texture's is. */
export function createGroundMarksTexture(engine: EngineContext, marks: GroundMarks, uploads?: FrameUploads): GroundMarksTexture {
  const size = marks.size;
  const texture = createTexture2DFromPixels(engine, marks.data, size, size, {
    addressModeU: "repeat", addressModeV: "repeat", minFilter: "linear", magFilter: "linear", srgb: false, mipMaps: false,
  });
  uploads?.count("textures", size * size * MARK_BYTES);
  const device = getGpuDevice(engine);
  const rects: MarkRect[] = [];
  return {
    texture,
    upload() {
      takeDirty(marks, rects);
      for (const { x, y, w, h } of rects) {
        device.queue.writeTexture(
          { texture: texture.texture, origin: { x, y } },
          marks.data as Uint8Array<ArrayBuffer>,
          { offset: (y * size + x) * MARK_BYTES, bytesPerRow: size * MARK_BYTES, rowsPerImage: h },
          { width: w, height: h },
        );
      }
    },
    dispose() {
      releaseTexture(texture);
    },
  };
}
