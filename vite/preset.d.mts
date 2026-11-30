// Types for `preset.mjs`, which a game's Vite config imports as `@csarkosh/engine/vite/preset`.
import type { Plugin, UserConfig } from "vite";

/**
 * Makes every file under `engine/public/` part of the game's site, at its path under the game's base; with `decoderFiles`, the texture decoder's files are hashed assets whose built names are added to it.
 * @param options @internal The preset's plumbing between this plugin and the load list's (`enginePreset({ loadManifest })`); a game passes none.
 */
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
/** What a game that opts in to the load list asks of it. */
export interface LoadManifestOptions {
  /**
   * The game's load set per quality tier, as Vite names the source files: relative to the Vite root
   * (`assets/models/oak.glb` for a root of `client/`), or by their built names. A name the build did not emit fails it.
   */
  loadSet?: { low?: string[]; medium?: string[]; high?: string[] };
  /**
   * The kill switch of the game's service worker: the load list says `workerOff: true`, and the build emits in place
   * of the worker a stub `sw.js` that deletes the worker's cache (`files:<scope>`), unregisters itself, answers no
   * fetch and claims no window. One deploy with it set retires the worker on every device that next visits.
   *
   * Never drop the `loadManifest` opt-in to remove the worker: the build then emits no `sw.js` at all, the site's
   * rewrite to the page answers the browser's check for it with a 200 of HTML, which is no script, and the old
   * worker stays installed. Set `workerOff` instead, and keep it set.
   */
  workerOff?: boolean;
}
/**
 * The kind of the file at `path`, from its name alone: code, worker, decoder, model, texture, sound, video or other.
 * @param decoders The built names of the texture decoder's files where the build hashed them (`enginePublic`'s `decoderFiles`): each is a decoder's however it is named.
 */
export declare function fileKind(path: string, decoders?: ReadonlySet<string>): "code" | "worker" | "decoder" | "model" | "texture" | "sound" | "video" | "other";
/**
 * Writes a manifest of every file a build emits, each with its size as served, its kind and its source where known (`src`), and the game's load set per tier; fails the config where `build.assetsDir` is not `assets`.
 * @param decoders @internal The preset's plumbing from `enginePublic`; a game passes none.
 */
export declare function engineLoadManifest(options: LoadManifestOptions, decoders?: ReadonlySet<string>): Plugin;
/** Builds the game's service worker (`src/sw/worker.ts`), or its stub (`src/sw/stub.ts`), apart from the game, everything inlined, as one classic script, and gives its text. */
export declare function buildServiceWorker(which?: "worker" | "stub"): Promise<string>;
/** Emits the game's service worker, built apart from the game, as an unhashed, classic `sw.js` at the base, in a build only; with `workerOff`, the stub that retires it. */
export declare function engineServiceWorker(buildWorker?: (which: "worker" | "stub") => Promise<string>, options?: { workerOff?: boolean }): Plugin;
/** The engine's part of a game's Vite config: the Lite version, the inline rule, the engine's public files and the page's list of its code, and with `loadManifest` the load manifest and the service worker. */
export declare function enginePreset(options?: { loadManifest?: LoadManifestOptions }): UserConfig;
