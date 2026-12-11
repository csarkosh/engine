/**
 * The forest's and the ground cover's models and maps on Babylon Lite,
 * loaded by Lite's own loaders from the game's asset URLs: a model's file as
 * the geometry and the textures of each of its LODs, and a bark set's or the
 * moss's KTX2 map.
 *
 * A model's file is fetched once and handed to Lite's glTF loader as bytes,
 * which uploads its textures and keeps each mesh's positions, normals,
 * coordinates and triangles. Two things a bucket needs the loader does not
 * hand over: a mesh's vertex tangents and what the file says of its
 * material's specular weight, both read from the same bytes
 * (`glbParts.ts`). Each LOD's geometry is then stood where the file's node
 * tree puts it, the loader's handedness mirror included (`modelBake.ts`),
 * for a mesh that draws thin instances must stand at the origin; the
 * loader's own meshes, which nothing draws, are let go.
 */
import {
  disposeMeshGpu, enableKtx2WorkerDecoding, getContainerMeshes, getMeshGeometry, loadGltf, loadKtx2Texture2D, setKtx2DecoderUrl,
  type EngineContext, type LoadGltfOptions, type Mesh, type PbrMaterialProps, type SceneNode, type Texture2D,
} from "@babylonjs/lite";
import { glbParts, type GlbPart } from "../glbParts.js";
import { bakeGeometry, boundsOf, chainMatrix, type PlacedNode } from "../modelBake.js";
import type { Vec3 } from "../instancePose.js";
import { BASE } from "../router.js";
import { ktx2Urls } from "./ktx2Urls.js";
import { fetchedOrAhead } from "../filesAhead.js";
import { pageTurns } from "../downloadTurns.js";
import { modelLoadTold } from "../loadReport.js";
import { KEPT_FOR_NEXT } from "../keptForNext.js";
import { readyMarksNow } from "../readyMarks.js";

/** One primitive of a LOD: its geometry at the origin, what its file says of its material, and the loader's textures of it. */
export type ModelPart = {
  facts: GlbPart;
  positions: Float32Array;
  normals: Float32Array;
  /** The file's coordinates, or zeros for a primitive that has none (it reads no map). */
  uvs: Float32Array;
  /** xyzw a vertex, or null where the file has none. */
  tangents: Float32Array | null;
  indices: Uint32Array;
  /** The box of the baked positions. */
  min: Vec3;
  max: Vec3;
  /** The file's own colour and normal maps, as the loader uploaded them. */
  colour: Texture2D | undefined;
  normal: Texture2D | undefined;
  /** The file's base colour factor, linear: white where it gives none. */
  factor: readonly [number, number, number];
  /** The loader's own material of the primitive, for a mesh drawn with the file's material as it is. */
  material: PbrMaterialProps;
  /** The names of the nodes the primitive hangs under, the model's root first. */
  nodes: readonly string[];
  /** The primitive's own frame in the model's: the matrix its geometry was stood by. */
  local: Float32Array;
};

/** A model's LODs by the name of their node. */
export type LoadedModel = ReadonlyMap<string, readonly ModelPart[]>;

/** The chain of nodes from `node` down to the node named `name`, or null where the tree has none. */
function chainTo(node: SceneNode, name: string, above: readonly SceneNode[]): SceneNode[] | null {
  const here = [...above, node];
  if (node.name === name) return here;
  for (const child of node.children) {
    const found = chainTo(child, name, here);
    if (found !== null) return found;
  }
  return null;
}

/** Every mesh under `node` with the chain of nodes down to it, in the order the loader hangs them. */
function meshesUnder(node: SceneNode, above: readonly SceneNode[], meshes: ReadonlySet<SceneNode>, out: { mesh: Mesh; chain: SceneNode[] }[]): void {
  const here = [...above, node];
  if (meshes.has(node)) out.push({ mesh: node as Mesh, chain: here });
  for (const child of node.children) meshesUnder(child, here, meshes, out);
}

/**
 * The model at `url`, the LODs under its nodes named `lods`. A node the file
 * does not name is a LOD of no parts. It throws where the file cannot be
 * fetched (after `fetchRetried`'s tries) or read, or where the loader's meshes are not the file's
 * primitives vertex for vertex. `textures` is how its maps are loaded
 * (`modelTextureOptions`): capped for the tier, and shared with every other
 * model that carries the same image.
 */
export async function loadModel(engine: EngineContext, url: string, lods: readonly string[], signal: AbortSignal, textures?: LoadGltfOptions): Promise<LoadedModel> {
  return (await loadModelFile(engine, url, lods, signal, textures)).model;
}

/**
 * `loadModel`, with the file's own bytes beside the model, for whoever reads
 * more of the file than its LODs. The loading bar is told of the download as
 * it starts, as its bytes are in and as the model is made or fails
 * (`modelLoadTold`).
 */
export function loadModelFile(
  engine: EngineContext, url: string, lods: readonly string[], signal: AbortSignal, textures?: LoadGltfOptions,
): Promise<{ model: LoadedModel; file: ArrayBuffer }> {
  return modelLoadTold(url, signal, (fetched) => readModelFile(engine, url, lods, signal, fetched, textures));
}

async function readModelFile(
  engine: EngineContext, url: string, lods: readonly string[], signal: AbortSignal, fetched: (bytes: number) => void, textures: LoadGltfOptions | undefined,
): Promise<{ model: LoadedModel; file: ArrayBuffer }> {
  const file = await keptModelFile(url, () => fetchedOrAhead(url, signal, (response) => response.arrayBuffer()));
  fetched(file.byteLength);
  // A model's textures are KTX2 (`KHR_texture_basisu`): Lite reads them with the decoder, which must know where its files are.
  pointKtx2Decoder();
  const container = await loadGltf(engine, file, textures);
  const all = getContainerMeshes(container);
  const meshes = new Set<SceneNode>(all);
  const model = new Map<string, ModelPart[]>();
  try {
    const root = container.entities[0] as SceneNode | undefined;
    for (const lod of lods) {
      const chain = root === undefined ? null : chainTo(root, lod, []);
      const found: { mesh: Mesh; chain: SceneNode[] }[] = [];
      if (chain !== null) meshesUnder(chain[chain.length - 1] as SceneNode, chain.slice(0, -1), meshes, found);
      const facts = glbParts(file, lod);
      if (facts.length !== found.length) throw new Error(`${url} ${lod}: ${found.length} meshes loaded for ${facts.length} primitives`);
      const parts = found.map(({ mesh, chain: nodes }, i) => {
        const geometry = getMeshGeometry(mesh);
        const fact = facts[i] as GlbPart;
        if (geometry === null) throw new Error(`${url} ${lod}: a mesh with no geometry kept`);
        if (geometry.positions.length !== fact.vertices * 3) throw new Error(`${url} ${lod}: ${geometry.positions.length / 3} vertices loaded for ${fact.vertices}`);
        const baked = { positions: geometry.positions, normals: geometry.normals, tangents: fact.tangents, indices: geometry.indices };
        const local = chainMatrix(nodes as unknown as PlacedNode[]);
        bakeGeometry(local, baked);
        const material = mesh.material as PbrMaterialProps;
        return {
          nodes: nodes.map((node) => node.name ?? ""), local,
          facts: fact, ...boundsOf(baked.positions),
          positions: baked.positions, normals: baked.normals, uvs: geometry.uvs ?? new Float32Array(fact.vertices * 2), tangents: baked.tangents,
          indices: baked.indices, colour: material.baseColorTexture, normal: material.normalTexture,
          factor: [material.baseColorFactor?.[0] ?? 1, material.baseColorFactor?.[1] ?? 1, material.baseColorFactor?.[2] ?? 1] as const,
          material,
        };
      });
      model.set(lod, parts);
    }
  } finally {
    // Nothing draws the loader's own meshes: their buffers go, their materials' textures stay.
    for (const mesh of all) disposeMeshGpu(mesh);
  }
  return { model, file };
}

/**
 * A model's file: the one a session before kept for this one (`keptForNext.ts`), else `fetch`'s, kept for the next
 * session where the game asked. A file is the same at every tier and in every world. Nothing reads it whole but
 * the loader and `glbParts`, which only read it, and it is never handed to a worker (a texture's bytes are copied
 * out of it first), so the one buffer serves both sessions. A file kept and found empty (let go by something else)
 * is fetched again. The copy the game asked for ahead, if any, is let go of where the kept one is read.
 */
export async function keptModelFile(url: string, fetch: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
  const kept = KEPT_FOR_NEXT.get<ArrayBuffer>("modelFile", null, url);
  if (kept !== undefined && kept.byteLength > 0) {
    readyMarksNow().used("modelFiles");
    // (Nobody reads the copy asked for ahead now: it is let go of with the rest at the session's ready.)
    return kept;
  }
  // The copy asked for at the session's start, where the game named this file among its first (`filesAhead.ts`).
  const file = await fetch();
  KEPT_FOR_NEXT.put("modelFile", null, url, file, file.byteLength);
  return file;
}

let decoderPointed = false;

/**
 * Points Lite's KTX2 decoder at the copies the game vendors under its own
 * base (`tools/vendor-ktx2.mjs`), every transcoder by name, so nothing
 * reaches for a CDN: a transcoder left unnamed keeps the address it was
 * built with. The addresses are the page's own where the build hashed the
 * files (`ktx2Urls`). Once a page, before the first map is read. The maps are
 * transcoded in Lite's pool of workers, from the same files into the same
 * formats: the page's thread hands the bytes over and takes the levels back.
 */
function pointKtx2Decoder(): void {
  if (decoderPointed) return;
  decoderPointed = true;
  const url = ktx2Urls(document, BASE);
  const wasm = (file: string): { WasmModuleURL: string } => ({ WasmModuleURL: url[file] ?? "" });
  setKtx2DecoderUrl(url["babylon.ktx2Decoder.js"] ?? "", {
    LiteTranscoder_UASTC_ASTC: wasm("uastc_astc.wasm"),
    LiteTranscoder_UASTC_BC7: wasm("uastc_bc7.wasm"),
    LiteTranscoder_UASTC_RGBA_UNORM: wasm("uastc_rgba8_unorm_v2.wasm"),
    LiteTranscoder_UASTC_RGBA_SRGB: wasm("uastc_rgba8_srgb_v2.wasm"),
    LiteTranscoder_UASTC_R8_UNORM: wasm("uastc_r8_unorm.wasm"),
    LiteTranscoder_UASTC_RG8_UNORM: wasm("uastc_rg8_unorm.wasm"),
    MSCTranscoder: { JSModuleURL: url["msc_basis_transcoder.js"] ?? "", WasmModuleURL: url["msc_basis_transcoder.wasm"] ?? "" },
    ZSTDDecoder: wasm("zstddec.wasm"),
  });
  enableKtx2WorkerDecoding();
}

/**
 * A KTX2 map from `url`, with the file's own smaller levels, tiling: a
 * colour map (`colour`) in an sRGB format, which the sampler decodes before
 * it filters; a normal or an occlusion, roughness and metalness map raw.
 * Lite fetches the file itself and reads a 2D map from no bytes of the
 * game's, so the whole call is one turn of the page's downloads
 * (`downloadTurns.ts`): its fetch, and the decode and upload after it.
 */
export function loadKtx2Map(engine: EngineContext, url: string, colour: boolean): Promise<Texture2D> {
  pointKtx2Decoder();
  return pageTurns.run(() => loadKtx2Texture2D(engine, url, colour));
}
