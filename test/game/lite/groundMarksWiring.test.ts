import type { MaterialPlugin, PluginUniformBlock, Texture2D } from "@babylonjs/lite";
import { describe, expect, it, vi } from "vitest";
import { createGroundMarks, centreMarks, stampMarks, takeDirty } from "../../../src/game/groundMarks.js";
import { FOLIAGE_PROFILES, foliageLook } from "../../../src/game/foliageUniforms.js";
import { FRAME_BLOCK, FRAME_FIELDS, FRAME_MOVING_NAMES } from "../../../src/game/lite/frameBlock.js";
import { vegetationPlugin, type Vegetation } from "../../../src/game/lite/forestPlugins.js";
import { TERRAIN_FIELDS, TERRAIN_TEXTURE_ORDER, emptyTerrainMaterialUniforms, terrainPlugin, type TerrainTextures } from "../../../src/game/lite/terrainPlugins.js";
import { emptyTerrainUniforms, terrainUniforms } from "../../../src/game/terrainUniforms.js";

const fakeTexture = (): Texture2D => ({ texture: {} as GPUTexture, view: {} as GPUTextureView, sampler: {} as GPUSampler, width: 1, height: 1 });
const block = (): PluginUniformBlock => ({ name: FRAME_BLOCK, visibility: "vertex-fragment", data: new Float32Array(4), offsets: new Map(), buffer: {} as GPUBuffer });

function terrainTextures(marks?: Texture2D): TerrainTextures {
  const t = fakeTexture();
  return { grass: t, floor: t, rock: t, sand: t, pebble: t, normals: t, rah: t, asphalt: t, roadCenter: t, trailTable: t, featureTex: t, ...(marks === undefined ? {} : { marks }) } as TerrainTextures;
}
const paints = (marks: boolean) => ({ road: false, trail: false, features: false, marks });
const on_ = (a: string, b: string, i: number): boolean => a[i] === b[i];
const before = (p: MaterialPlugin): string => (p.getCustomCode?.("fragment") as Record<string, string>).CUSTOM_FRAGMENT_BEFORE_LIGHTS as string;

describe("the ground's marks in the terrain's material", () => {
  it("leaves the material as it was where the game keeps none: eleven textures, no marks text, no define", () => {
    const plugin = terrainPlugin(emptyTerrainMaterialUniforms(), terrainTextures(), false, paints(false));
    expect(before(plugin)).not.toContain("groundMarks");
    expect(before(plugin)).not.toContain("marksInfo");
    expect(plugin.getSamplers?.()).toHaveLength(11);
    expect(plugin.defines).not.toHaveProperty("marks");
    const bound: unknown[] = [];
    plugin.bindTextures?.(bound as never);
    expect(bound).toHaveLength(11);
    // A texture handed over when none is asked for is not bound.
    const handed = terrainPlugin(emptyTerrainMaterialUniforms(), terrainTextures(fakeTexture()), false, paints(false));
    expect(handed.getSamplers?.()).toHaveLength(11);
  });

  it("reads the field as a twelfth texture with no sampler of its own, its snippet bound and ahead of the far light", () => {
    const marks = fakeTexture();
    for (const shared of [undefined, block()]) {
      const plugin = terrainPlugin(emptyTerrainMaterialUniforms(), terrainTextures(marks), false, paints(true), shared);
      const samplers = plugin.getSamplers?.() ?? [];
      expect(samplers).toHaveLength(TERRAIN_TEXTURE_ORDER.length + 1);
      expect(samplers[11]).toEqual({ texture: "groundMarks" });
      expect(plugin.defines).toMatchObject({ marks: true });
      const text = before(plugin);
      expect(text).toContain(shared === undefined ? "material.marksInfo" : `${FRAME_BLOCK}.marksInfo`);
      expect(text).toContain(shared === undefined ? "material.marksTexel" : `${FRAME_BLOCK}.marksTexel`);
      expect(text).not.toMatch(/(?<![.\w])marksInfo/);
      // Laid in as one piece between the paints and the far light's text, which the unmarked text ends with.
      const off = before(terrainPlugin(emptyTerrainMaterialUniforms(), terrainTextures(), false, paints(false), shared));
      let common = 0;
      while (common < off.length && on_(text, off, common)) common++;
      const laid = text.slice(common, text.length - (off.length - common));
      expect(laid).toContain("groundMarks");
      expect(text.slice(text.length - (off.length - common))).toBe(off.slice(common));
      expect(text.slice(0, common) + laid + off.slice(common)).toBe(text);
      const bound: { texture: Texture2D; sampler?: false }[] = [];
      plugin.bindTextures?.(bound);
      expect(bound).toHaveLength(12);
      expect(bound[11]).toEqual({ texture: marks, sampler: false });
      const active: Texture2D[] = [];
      plugin.getActiveTextures?.(active);
      expect(active).toHaveLength(12);
      expect(active[11]).toBe(marks);
    }
  });

  it("throws, saying so, where the marks are asked for and no texture is given", () => {
    expect(() => terrainPlugin(emptyTerrainMaterialUniforms(), terrainTextures(), false, paints(true))).toThrow(/ground marks/);
  });

  it("holds the two fields in the terrain's record and the frame's block, moving with the eye", () => {
    expect(TERRAIN_FIELDS.map((field) => field.name)).toEqual(expect.arrayContaining(["marksInfo", "marksTexel"]));
    expect(FRAME_MOVING_NAMES).toEqual(expect.arrayContaining(["marksInfo", "marksTexel"]));
    const names = FRAME_FIELDS.map((field) => field.name);
    expect(names.indexOf("marksInfo")).toBeGreaterThan(names.indexOf("wetSwash"));
    expect(FRAME_FIELDS.find((field) => field.name === "marksInfo")?.type).toBe("vec4<f32>");
    expect(FRAME_FIELDS.find((field) => field.name === "marksTexel")?.type).toBe("f32");
  });
});

describe("the marks' uniforms", () => {
  const base = { eye: null, wetness: 0, rain: 0, seconds: 0, sward: true, relief: true, road: null, trail: null, features: null } as const;
  it("are zero unless the input says, and the window as it says", () => {
    expect(emptyTerrainUniforms().marksInfo).toEqual([0, 0, 0, 0]);
    expect(emptyTerrainUniforms().marksTexel).toEqual([0]);
    for (const marks of [undefined, null]) {
      const u = terrainUniforms({ ...base, ...(marks === undefined ? {} : { marks }) });
      expect(u.marksInfo).toEqual([0, 0, 0, 0]);
      expect(u.marksTexel).toEqual([0]);
    }
    const u = terrainUniforms({ ...base, marks: { x: 12, z: -7, half: 51.2, turns: 1 / 102.4, texel: 1 / 1024 } });
    expect(u.marksInfo).toEqual([12, -7, 51.2, 1 / 102.4]);
    expect(u.marksTexel).toEqual([1 / 1024]);
    // Given again with none, the same record is cleared.
    terrainUniforms(base, u);
    expect(u.marksInfo).toEqual([0, 0, 0, 0]);
    expect(u.marksTexel).toEqual([0]);
  });
});

describe("the ground's marks in the foliage", () => {
  const vegetation = (extra: Partial<Vegetation>): Vegetation => ({
    eye: { x: 0, y: 0, z: 0 }, foliage: foliageLook("blade_test_mat", FOLIAGE_PROFILES.BLADES, 0.4, { sunShadowed: true }), match: true, light: true, fade: false,
    frame: { height: 720 }, conform: false, moss: null, deadwood: null, sky: true, ...extra,
  });
  const vertex = (p: MaterialPlugin): string => (p.getCustomCode?.("vertex") as Record<string, string>).CUSTOM_VERTEX_MAIN_END as string;

  it("changes nothing where the game keeps none", () => {
    const plugin = vegetationPlugin(vegetation({ shared: block() }));
    expect(vertex(plugin)).not.toContain("groundMarks");
    expect(vertex(plugin)).not.toContain("fAt");
    expect(plugin.defines).not.toHaveProperty("marks");
    expect(plugin.getSamplers).toBeUndefined();
  });

  it("lays the blades down by the field, read in the vertex stage from the frame's block", () => {
    const marks = fakeTexture();
    const plugin = vegetationPlugin(vegetation({ shared: block(), marks }));
    const text = vertex(plugin);
    expect(plugin.defines).toMatchObject({ marks: true });
    expect(text).toContain("let fAt=w.xz;");
    expect(text.indexOf("let fAt=w.xz;")).toBeLessThan(text.indexOf("windLean"));
    expect(text).toContain(`${FRAME_BLOCK}.marksInfo`);
    expect(text).not.toContain("material.marksInfo");
    expect(text).toContain("0.82*fMk.r");
    expect(text.indexOf("fDown")).toBeLessThan(text.indexOf("vFoliageH"));
    expect(plugin.getSamplers?.()).toEqual([{ texture: "groundMarks", sampler: "groundMarksSmp", visibility: "vertex" }]);
    const bound: { texture: Texture2D }[] = [];
    plugin.bindTextures?.(bound);
    expect(bound).toEqual([{ texture: marks }]);
    const active: Texture2D[] = [];
    plugin.getActiveTextures?.(active);
    expect(active).toEqual([marks]);
  });

  it("throws where the marks are given without the frame's block or without the foliage", () => {
    expect(() => vegetationPlugin(vegetation({ marks: fakeTexture() }))).toThrow(/block/);
    expect(() => vegetationPlugin(vegetation({ marks: fakeTexture(), shared: block(), foliage: null, light: false }))).toThrow(/foliage/);
  });
});

describe("the marks' texture", () => {
  it("writes one rectangle a dirty rectangle, at its origin and offset, and nothing when clean", async () => {
    vi.resetModules();
    const writes: unknown[][] = [];
    const device = { queue: { writeTexture: (...args: unknown[]) => void writes.push(args) } };
    const gpu = { id: "gpu texture" };
    vi.doMock("@babylonjs/lite", () => ({
      createTexture2DFromPixels: (_e: unknown, data: Uint8Array, w: number, h: number, options: unknown) => ({ texture: gpu, width: w, height: h, data, options }),
      getGpuDevice: () => device,
      releaseTexture: vi.fn(),
    }));
    const { createGroundMarksTexture } = await import("../../../src/game/lite/groundMarksTexture.js");
    const field = createGroundMarks(64, 0.25);
    centreMarks(field, 0, 0);
    takeDirty(field);
    const made = createGroundMarksTexture({} as never, field);
    expect((made.texture as unknown as { options: unknown }).options).toEqual({
      addressModeU: "repeat", addressModeV: "repeat", minFilter: "linear", magFilter: "linear", srgb: false, mipMaps: false,
    });
    made.upload();
    expect(writes).toHaveLength(0);
    // A twin field given the same stamp says which rectangles are dirty.
    const twin = createGroundMarks(64, 0.25);
    centreMarks(twin, 0, 0);
    takeDirty(twin);
    stampMarks(twin, -2, 0, 2, 0, 0.5, 1, 0);
    const rects = takeDirty(twin).map((r) => ({ ...r }));
    expect(rects.length).toBeGreaterThan(0);
    stampMarks(field, -2, 0, 2, 0, 0.5, 1, 0);
    made.upload();
    expect(writes).toHaveLength(rects.length);
    writes.forEach((args, i) => {
      const r = rects[i] as { x: number; y: number; w: number; h: number };
      expect(args[0]).toEqual({ texture: gpu, origin: { x: r.x, y: r.y } });
      expect(args[1]).toBe(field.data);
      expect(args[2]).toEqual({ offset: (r.y * 64 + r.x) * 4, bytesPerRow: 256, rowsPerImage: r.h });
      expect(args[3]).toEqual({ width: r.w, height: r.h });
    });
    writes.length = 0;
    made.upload();
    expect(writes).toHaveLength(0);
    vi.doUnmock("@babylonjs/lite");
    vi.resetModules();
  });
});
