/**
 * What a visit must download, known before it starts.
 *
 * The build (the preset's `engineLoadManifest`) writes a manifest of every file it emitted, each with
 * its size as served, its kind and its source where known, and the game's load set for each quality tier: the files a visit at that tier
 * fetches. The page names the manifest's address in a block of JSON under `LOAD_MANIFEST_ID`. A page with
 * no such block (a development server, an older build) has no manifest, and reads as `null`.
 */

/** The id of the page's block naming the manifest, as the build wrote it. */
export const LOAD_MANIFEST_ID = "engine-load-manifest";

/** What a file is, as the loading readout groups it. */
export type FileKind = "code" | "worker" | "decoder" | "model" | "texture" | "sound" | "video" | "other";

/** One tier name of the load set. */
export type LoadTier = "low" | "medium" | "high";

/**
 * The build's manifest, its paths relative to the build's base (`assets/oak-3f2a.glb`). Each file's `bytes` is its size
 * as served; `src` is the source it was built from, relative to the Vite root (`assets/models/oak.glb`, `index.html`),
 * where the build knows it: what maps a resource timing back to the game's own name for the file.
 */
export interface LoadManifest {
  version: 1;
  files: Record<string, { bytes: number; kind: FileKind; src?: string }>;
  load: Record<LoadTier, string[]>;
  /** The game's service worker is retired: the build's `sw.js` is the stub that unregisters it, and the page asks the worker to turn itself off (`GameWorkerLink.off`). */
  workerOff?: boolean;
}

/** The kind of the file at `path`, from its name alone; the build's `fileKind` gives the same answers. `decoders` holds the built names of the texture decoder's files where the build hashed them. */
export function fileKind(path: string, decoders?: ReadonlySet<string>): FileKind {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot);
  // The texture decoder's files, and only they: a built chunk is code however it is named.
  if (path.startsWith("libs/ktx2/") || decoders?.has(path) === true) return "decoder";
  if (ext === ".js" || ext === ".mjs") return /worker/.test(name) ? "worker" : "code";
  if (ext === ".glb" || ext === ".gltf") return "model";
  if ([".ktx2", ".basis", ".webp", ".png", ".jpg", ".jpeg", ".avif"].includes(ext)) return "texture";
  if ([".mp3", ".ogg", ".wav", ".m4a", ".opus"].includes(ext)) return "sound";
  if (ext === ".mp4" || ext === ".webm") return "video";
  return "other";
}

/** The address of the manifest the page names, or null where it names none or the block is no address. */
export function loadManifestUrl(doc: Pick<Document, "getElementById">): string | null {
  const text = doc.getElementById(LOAD_MANIFEST_ID)?.textContent;
  if (text === null || text === undefined || text === "") return null;
  try {
    const parsed: unknown = JSON.parse(text);
    const url = typeof parsed === "object" && parsed !== null ? (parsed as { url?: unknown }).url : undefined;
    return typeof url === "string" && url !== "" ? url : null;
  } catch {
    return null;
  }
}

/** Fetches and reads the manifest at `url`: null on any failure (no network, a bad status, bad JSON, another version). */
export async function readLoadManifest(url: string, fetcher: typeof fetch = fetch): Promise<LoadManifest | null> {
  try {
    const response = await fetcher(url);
    if (!response.ok) return null;
    const parsed: unknown = await response.json();
    if (typeof parsed !== "object" || parsed === null) return null;
    const m = parsed as Partial<LoadManifest>;
    if (m.version !== 1 || typeof m.files !== "object" || m.files === null || typeof m.load !== "object" || m.load === null) return null;
    return m as LoadManifest;
  } catch {
    return null;
  }
}
