// Types for `preset.mjs`, which a game's Vite config imports as `@csarkosh/engine/vite/preset`.
import type { Plugin, UserConfig } from "vite";

/** Makes every file under `engine/public/` part of the game's site, at its path under the game's base; with `decoderFiles`, the texture decoder's files are hashed assets whose built names are added to it. */
export declare function enginePublic(options?: { decoderFiles?: Set<string> }): Plugin;
/** The id of the page's block mapping each texture decoder file to its address, which `src/game/lite/ktx2Urls.ts` reads. */
export declare const KTX2_URLS_ID: string;
/** The id of the page's list of its files of code, which `src/game/codeAhead.ts` reads. */
export declare const CODE_AHEAD_ID: string;
/** The files of code a build made that the page does not load by itself: every chunk but the entries, by name, sorted. */
export declare function codeAheadFiles(bundle: Record<string, { type: string; fileName: string; isEntry?: boolean }>): string[];
/** Lists a build's files of code in its page, for the page to load ahead of the session that uses them. */
export declare function engineCodeAhead(): Plugin;
/** The id of the page's block naming the load manifest, which `src/game/loadManifest.ts` reads. */
export declare const LOAD_MANIFEST_ID: string;
/** The game's load set per quality tier, as source file names (`client/assets/models/oak.glb`). */
export interface LoadManifestOptions {
  loadSet?: { low?: string[]; medium?: string[]; high?: string[] };
}
/** The kind of the file at `path`, from its name alone: code, worker, decoder, model, texture, sound, video or other. */
export declare function fileKind(path: string, decoders?: ReadonlySet<string>): "code" | "worker" | "decoder" | "model" | "texture" | "sound" | "video" | "other";
/** Writes a manifest of every file a build emits, each with its built size and kind, and the game's load set per tier. */
export declare function engineLoadManifest(options: LoadManifestOptions, decoders?: ReadonlySet<string>): Plugin;
/** Emits the game's service worker (`src/sw/worker.ts`) as an unhashed, classic `sw.js` at the base, in a build only. */
export declare function engineServiceWorker(): Plugin;
/** The engine's part of a game's Vite config: the Lite version, the inline rule, the engine's public files and the page's list of its code, and with `loadManifest` the load manifest and the service worker. */
export declare function enginePreset(options?: { loadManifest?: LoadManifestOptions }): UserConfig;
