/// <reference types="vite/client" />

// What the engine reads of a game's build and of the page it is loaded in: the
// build-time values a game's Vite config defines, and the globals a game's
// `index.html` may set up. A game's own ambient types refer to this file.

// Declaration merging onto vite/client's own ImportMetaEnv, so the variables are
// typed rather than reached through that interface's `any` index signature.
/** The version of Babylon Lite the page is built with, as `client/package.json`
 * pins it: the fork's tag (`v1.39.3-dayhike.7`), read by the build
 * (`vite.config.ts`, `engine/vite/preset.mjs`). Telemetry's `lite`. */
declare const __LITE_VERSION__: string;

/** The engine's own version, its package's (`0.2.51`), read by the build (`engine/vite/preset.mjs`): what a
 * load's compile is remembered under (`loadReadout.ts`). */
declare const __ENGINE_VERSION__: string;

/** lib-visits' client, when `index.html` loaded it: `page()` counts a route change as a view. */
interface Window {
  visits?: { page?: () => void; send?: (name: string, data?: Record<string, string | number | boolean>) => void };
}

interface ImportMetaEnv {
  readonly VITE_SIGNALING_URL?: string;
  /** The public site's base URL, e.g. https://games.csarko.sh/dayhike. Invites are built on it. */
  readonly VITE_WEB_BASE?: string;
  /** Where latest.json lives; unset in development, so no link and no banner. */
  readonly VITE_DOWNLOADS_URL?: string;
  /** The telemetry route on its Cloud Run service, e.g.
   * https://fps-telemetry-…-uw.a.run.app/t; unset in development, so a dev
   * page sends nothing unless `?telemetry=on` (`net/telemetry.ts`). */
  readonly VITE_TELEMETRY_URL?: string;
  /** The git short sha the client was built from, `-dirty` where the tree
   * was, set by the deploy's build (`tools/deploy/lib/buildClient.mjs`);
   * unset in development. Every telemetry row names it. */
  readonly VITE_BUILD_SHA?: string;
}
