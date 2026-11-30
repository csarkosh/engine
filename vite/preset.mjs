// What the engine needs of a game's Vite build, so that a game names it once: the Babylon Lite
// version the page's telemetry carries, the rule for which assets are never inlined, and the
// engine's own public files (`engine/public`, the KTX2 decoder the forest's textures are read
// with). A game's config merges it with its own lines:
//
//   export default mergeConfig(enginePreset(), defineConfig({ ... }));
//
// Plain JavaScript with JSDoc types, not TypeScript: a Vite config loads it from the installed
// package, where Node does not strip types.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liteVersion } from './liteVersion.mjs';

/** The engine's package folder. */
const ENGINE = new URL('../', import.meta.url);
/** The folder of the texture decoder's files under the public folder. */
const KTX2_DIR = 'libs/ktx2/';
/** The id of the page's block mapping each texture decoder file to its address (`src/game/lite/ktx2Urls.ts` reads it by the same id). */
export const KTX2_URLS_ID = 'engine-ktx2-urls';

/** The engine's public files, served and built at their paths under this folder. */
const PUBLIC = fileURLToPath(new URL('public/', ENGINE));

/** Content types of the files the engine's public folder holds, by extension. */
const TYPES = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.css': 'text/css',
  '.html': 'text/html',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * Never inline a model, and never inline a ground texture. `game/assetUrls.ts`
 * imports every shipped .glb with `?url`, and `groundLayers.ts`
 * imports every `assets/textures/ground.*.webp` of a game the same way, so Vite
 * content-hashes them — but Vite turns a `?url` asset under `assetsInlineLimit`
 * (4096 bytes by default) into a base64 `data:` URI instead, no separate
 * request and no cacheable URL either. That is not a hypothetical margin on
 * either side: `clutter.fungus_b.glb` is 4,236 bytes, only 140 over the limit;
 * and centring the RAH texture's AO channel on its own mean (groundMaps.mjs's
 * `packRAH`) — needed so a near-white, low-
 * variance source AO like asphalt's stops darkening the ground unequally per
 * layer — shrank `ground.asphalt.rah.webp` from ~6.5 KB to 2,784 bytes,
 * UNDER the limit, where it would otherwise silently drop out of the hashed,
 * cached set the same way a model would (`tools/deploy/verify.mjs`'s texture
 * check exists to catch exactly this in production). Returning `false` for
 * both opts them out; `undefined` leaves every other asset on the default
 * limit.
 *
 * @param {string} file
 * @returns {false | undefined}
 */
function assetsInlineLimit(file) {
  return file.endsWith('.glb') || (file.endsWith('.webp') && file.includes('/textures/ground.')) ? false : undefined;
}

/** Every file under `dir`, as paths relative to it with `/` separators, sorted. @param {string} dir @returns {string[]} */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  /** @type {string[]} */
  const found = [];
  /** @param {string} d */
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(dir, path).split(sep).join(posix.sep));
    }
  };
  walk(dir);
  return found.sort();
}

/**
 * Makes every file under `engine/public/` part of the game's site at the same path under the
 * game's `base`: in a build each is emitted as it is, its name unhashed and its bytes untouched;
 * the dev server and `vite preview` answer a request for it. The game's own `publicDir` is not
 * touched.
 *
 * With `options.decoderFiles` (a game that asks for the load manifest), the texture decoder's files
 * under `libs/ktx2/` are instead emitted as hashed assets under `assets/`, keeping their extensions; the
 * built names are added to `decoderFiles` for the manifest to class them by, and the page gets a block of
 * JSON under `KTX2_URLS_ID` mapping each file's bare name to its address under the base.
 *
 * @param {{ decoderFiles?: Set<string> }} [options]
 * @returns {import("vite").Plugin}
 */
export function enginePublic(options) {
  const hashed = options?.decoderFiles;
  /** The game's base, as the config resolved it. */
  let base = '/';
  /** Whether this is a build (a development server emits nothing). */
  let building = false;
  /** Built name by bare file name of the decoder's files, once a build has emitted them. @type {Map<string, string>} */
  const decoderBuilt = new Map();
  /** @param {string} name */
  const isDecoder = (name) => hashed !== undefined && name.startsWith(KTX2_DIR);
  /** @type {import("vite").Connect.NextHandleFunction} */
  const middleware = (req, res, next) => {
    let path;
    try {
      path = decodeURIComponent((req.url ?? '').split(/[?#]/)[0] ?? '');
    } catch {
      return next();
    }
    if (!path.startsWith(base)) return next();
    const name = path.slice(base.length);
    if (name === '' || name.split(/[/\\]/).includes('..')) return next();
    const file = join(PUBLIC, ...name.split('/'));
    if (relative(PUBLIC, file).startsWith('..') || !existsSync(file) || !statSync(file).isFile()) return next();
    res.statusCode = 200;
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  };
  return {
    name: 'engine-public',
    configResolved(config) {
      base = config.base;
      building = config.command === 'build';
    },
    buildStart() {
      if (hashed === undefined || !building) return;
      decoderBuilt.clear();
      for (const name of filesUnder(PUBLIC).filter(isDecoder)) {
        const bare = name.slice(KTX2_DIR.length);
        const ref = this.emitFile({ type: 'asset', name: bare, source: readFileSync(join(PUBLIC, ...name.split('/'))) });
        const built = this.getFileName(ref);
        decoderBuilt.set(bare, built);
        hashed.add(built);
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler() {
        if (decoderBuilt.size === 0) return undefined;
        const urls = Object.fromEntries([...decoderBuilt].map(([bare, built]) => [bare, `${base}${built}`]));
        const json = JSON.stringify(urls).replaceAll('<', '\\u003c');
        return [{ tag: 'script', attrs: { type: 'application/json', id: KTX2_URLS_ID }, children: json, injectTo: 'head' }];
      },
    },
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
    generateBundle() {
      for (const name of filesUnder(PUBLIC)) {
        if (isDecoder(name)) continue;
        this.emitFile({ type: 'asset', fileName: name, source: readFileSync(join(PUBLIC, ...name.split('/'))) });
      }
    },
  };
}

/** The id of the page's list of its files of code (`src/game/codeAhead.ts` reads it by the same id). */
export const CODE_AHEAD_ID = 'engine-code-ahead';

/**
 * The files of code a build made that the page does not load by itself: every chunk but the entries, by name, sorted.
 * A worker's script is no chunk of the page's build and is not among them.
 *
 * @param {Record<string, { type: string, fileName: string, isEntry?: boolean }>} bundle
 * @returns {string[]}
 */
export function codeAheadFiles(bundle) {
  return Object.values(bundle)
    .filter((file) => file.type === 'chunk' && file.isEntry !== true && file.fileName.endsWith('.js'))
    .map((file) => file.fileName)
    .sort();
}

/**
 * Lists a build's files of code in its page, for the page to load ahead of the session that uses them
 * (`src/game/codeAhead.ts`): a block of JSON in the head, the addresses under the build's base. A build splits
 * the game into a few hundred small files that are otherwise asked for one after another, each where it is first
 * used. A development server has no bundle and lists nothing.
 *
 * @returns {import("vite").Plugin}
 */
export function engineCodeAhead() {
  let base = '/';
  return {
    name: 'engine-code-ahead',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (ctx.bundle === undefined) return undefined;
        const urls = codeAheadFiles(ctx.bundle).map((name) => `${base}${name}`);
        // No `<` can end the block early: an address has none, and one that did is written as its escape.
        const json = JSON.stringify(urls).replaceAll('<', '\\u003c');
        return [{ tag: 'script', attrs: { type: 'application/json', id: CODE_AHEAD_ID }, children: json, injectTo: 'head' }];
      },
    },
  };
}

/**
 * What a game that opts in to the load list asks of it (`enginePreset({ loadManifest })`); `vite/preset.d.mts` documents each.
 *
 * @typedef {{ loadSet?: { low?: string[], medium?: string[], high?: string[] }, workerOff?: boolean }} LoadManifestOptions
 */

/** The id of the page's block naming the load manifest (`src/game/loadManifest.ts` reads it by the same id). */
export const LOAD_MANIFEST_ID = 'engine-load-manifest';

/** Stands for the manifest's address in the page until the build has named the file. */
const MANIFEST_PLACEHOLDER = '__ENGINE_LOAD_MANIFEST__';

/**
 * The kind of the file at `path`, from its name alone: `code`, `worker`, `decoder`, `model`, `texture`,
 * `sound`, `video` or `other`. `src/game/loadManifest.ts` holds the same rule for the page.
 *
 * @param {string} path
 * @param {ReadonlySet<string>} [decoders] The built names of the texture decoder's files where the build hashed them
 *   (`enginePublic`'s `decoderFiles`): each is a decoder's however it is named. Unhashed, they are known by their folder.
 * @returns {"code" | "worker" | "decoder" | "model" | "texture" | "sound" | "video" | "other"}
 */
export function fileKind(path, decoders) {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const ext = extname(name);
  // The texture decoder's files, and only they: a built chunk is code however it is named.
  if (path.startsWith(KTX2_DIR) || decoders?.has(path) === true) return 'decoder';
  if (ext === '.js' || ext === '.mjs') return /worker/.test(name) ? 'worker' : 'code';
  if (ext === '.glb' || ext === '.gltf') return 'model';
  if (['.ktx2', '.basis', '.webp', '.png', '.jpg', '.jpeg', '.avif'].includes(ext)) return 'texture';
  if (['.mp3', '.ogg', '.wav', '.m4a', '.opus'].includes(ext)) return 'sound';
  if (ext === '.mp4' || ext === '.webm') return 'video';
  return 'other';
}

/**
 * Writes a manifest of every file a build emits, for the page to know before loading what a visit
 * downloads (`src/game/loadManifest.ts`): each file's built size and kind, the source it was built from where
 * the build says (`src`), and the game's load set per quality tier. The set names source files as Vite names
 * them, relative to the Vite root (`assets/models/oak.glb` for a root of `client/`), or by their built names; the
 * manifest holds their built names. Every file of code and every worker is in every tier's set without being
 * named, and a video or a file of the texture decoder is in none (it is listed, so a prune keeps it). A name the
 * build does not have fails the build. The manifest does not list itself, the page, source maps or `sw.js`. The
 * page's block of JSON names the hashed manifest. A development server has no bundle and writes none.
 *
 * Sizes are read after every other plugin's `generateBundle`, Vite's own included (which rewrites a chunk's list of
 * the files it preloads), so each is the size of the file as served. The game's service worker keeps only what is
 * under `assets/`, so a build whose `build.assetsDir` is another folder fails as its config is resolved.
 *
 * @param {LoadManifestOptions} options
 * @param {ReadonlySet<string>} [decoders] The built names of the decoder's files, where `enginePublic` hashed them.
 * @returns {import("vite").Plugin}
 */
export function engineLoadManifest(options, decoders) {
  let base = '/';
  let root = '';
  const loadSet = options?.loadSet ?? {};
  /**
   * The source a built file came from, relative to the root with `/` separators, where the build says: an asset's
   * first original file, or a chunk's facade module; a virtual module or a chunk of many modules has none.
   *
   * @param {{ type: string, originalFileNames?: readonly string[], facadeModuleId?: string | null }} file
   * @returns {string | undefined}
   */
  const sourceOf = (file) => {
    if (file.type === 'asset') return file.originalFileNames?.[0] || undefined;
    const id = file.facadeModuleId;
    if (typeof id !== 'string' || id === '' || id.startsWith('\0')) return undefined;
    const path = id.split('?')[0] ?? '';
    if (!isAbsolute(path)) return undefined;
    return root === '' ? undefined : relative(root, path).split(sep).join(posix.sep);
  };
  return {
    name: 'engine-load-manifest',
    enforce: 'post',
    configResolved(config) {
      base = config.base;
      root = config.root ?? '';
      const dir = config.build?.assetsDir;
      if (dir !== undefined && dir !== 'assets') {
        throw new Error(`engine-load-manifest: build.assetsDir is "${dir}", but the game's service worker keeps only the files under assets/; leave it as "assets"`);
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (ctx.bundle === undefined) return undefined;
        // The manifest is not yet named when the page is written; `generateBundle` fills the address in.
        const json = JSON.stringify({ url: `${base}${MANIFEST_PLACEHOLDER}` });
        return [{ tag: 'script', attrs: { type: 'application/json', id: LOAD_MANIFEST_ID }, children: json, injectTo: 'head' }];
      },
    },
    // After every other plugin's, Vite's own too: its import analysis rewrites each chunk's preload list here.
    generateBundle: { order: 'post', handler: writeManifest },
  };

  /**
   * @this {import("vite").Rollup.PluginContext}
   * @param {unknown} _output
   * @param {import("vite").Rollup.OutputBundle} bundle
   */
  function writeManifest(_output, bundle) {
    /** @type {Record<string, { bytes: number, kind: ReturnType<typeof fileKind>, src?: string }>} */
    const files = {};
    /** Built names by source name. @type {Map<string, string>} */
    const bySource = new Map();
    /** @type {string[]} */
    const always = [];
    for (const [key, file] of Object.entries(bundle)) {
      const name = file.fileName ?? key;
      if (name === 'sw.js' || /\.(html|map)$/.test(name) || /(^|\/)load-files[^/]*\.json$/.test(name)) continue;
      const content = file.type === 'chunk' ? file.code : file.source;
      const kind = fileKind(name, decoders);
      const src = sourceOf(file);
      files[name] = { bytes: Buffer.byteLength(content), kind, ...(src === undefined ? {} : { src }) };
      // The decoder's files are listed, so a prune keeps them, but are in no tier's set: a visit fetches only those its
      // GPU's format needs, some from workers the page never sees, so a download that waited on all would never end.
      if (kind === 'code' || kind === 'worker') always.push(name);
      bySource.set(name, name);
      for (const original of file.originalFileNames ?? []) bySource.set(original, name);
    }
    /** @param {string[] | undefined} wanted */
    const tier = (wanted) => {
      const set = new Set(always);
      for (const source of wanted ?? []) {
        const built = bySource.get(source);
        if (built === undefined) this.error(`engine-load-manifest: the load set names "${source}", which the build did not emit`);
        else if (files[built]?.kind !== 'video' && files[built]?.kind !== 'decoder') set.add(built);
      }
      return Object.keys(files).filter((name) => set.has(name));
    };
    const load = { low: tier(loadSet.low), medium: tier(loadSet.medium), high: tier(loadSet.high) };
    const manifest = { version: 1, files, load, ...(options?.workerOff === true ? { workerOff: true } : {}) };
    const ref = this.emitFile({ type: 'asset', name: 'load-files.json', source: JSON.stringify(manifest) });
    const address = `${base}${this.getFileName(ref)}`;
    for (const file of Object.values(bundle)) {
      if (file.type !== 'asset' || !String(file.fileName).endsWith('.html')) continue;
      const text = typeof file.source === 'string' ? file.source : Buffer.from(file.source).toString('utf8');
      if (!text.includes(MANIFEST_PLACEHOLDER)) this.error(`engine-load-manifest: the page ${file.fileName} has no block naming the manifest to fill in`);
      file.source = text.replaceAll(`${base}${MANIFEST_PLACEHOLDER}`, address);
    }
  }
}

/** The entries of the game's service worker (`src/sw/worker.ts`) and of its stub (`src/sw/stub.ts`), either emitted as `sw.js`. */
const SW_ENTRIES = {
  worker: fileURLToPath(new URL('src/sw/worker.ts', ENGINE)),
  stub: fileURLToPath(new URL('src/sw/stub.ts', ENGINE)),
};

/**
 * Builds the game's service worker (`src/sw/worker.ts`), or with `which` of `stub` the stub that deletes its cache and
 * unregisters it (`src/sw/stub.ts`), on its own, apart from the game's build: a build of its own with no plugins,
 * everything inlined, as one classic script (an IIFE), so no module the page also imports can be split out of it into
 * a chunk it would have to import. A classic script runs in every browser that has service workers. Gives the
 * script's text.
 *
 * @param {"worker" | "stub"} [which]
 * @returns {Promise<string>}
 */
export async function buildServiceWorker(which = 'worker') {
  // Vite is the game's own, loaded only when a build asks for the worker.
  const { build } = await import('vite');
  const result = await build({
    configFile: false,
    root: fileURLToPath(ENGINE),
    mode: 'production',
    logLevel: 'silent',
    publicDir: false,
    plugins: [],
    build: {
      write: false,
      copyPublicDir: false,
      emptyOutDir: false,
      minify: true,
      sourcemap: false,
      reportCompressedSize: false,
      lib: { entry: SW_ENTRIES[which], formats: ['iife'], name: 'engineServiceWorker', fileName: () => 'sw.js' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ('output' in r ? r.output : []));
  const chunks = outputs.filter((o) => o.type === 'chunk');
  const sw = chunks.find((o) => o.fileName === 'sw.js');
  if (sw === undefined || chunks.length !== 1) throw new Error(`engine-service-worker: the worker's build gave ${chunks.map((c) => c.fileName).join(', ') || 'no chunk'}, not one sw.js`);
  return sw.code;
}

/**
 * Emits the game's service worker as `sw.js` at the base, unhashed, so the page can register it at one address
 * that every deploy replaces. The worker is built apart from the game (`buildServiceWorker`) and emitted as an
 * asset. With `options.workerOff` it emits the stub instead (`src/sw/stub.ts`): installed over the worker, it deletes
 * the worker's cache and unregisters it, answers no fetch and claims no window. The load list leaves `sw.js` out.
 * A development server builds none.
 *
 * @param {(which: "worker" | "stub") => Promise<string>} [buildWorker] Gives the script; `buildServiceWorker` unless a test hands one in.
 * @param {{ workerOff?: boolean }} [options]
 * @returns {import("vite").Plugin}
 */
export function engineServiceWorker(buildWorker = buildServiceWorker, options) {
  const which = options?.workerOff === true ? 'stub' : 'worker';
  return {
    name: 'engine-service-worker',
    apply: 'build',
    async buildStart() {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: await buildWorker(which) });
    },
    generateBundle(_output, bundle) {
      if (bundle['sw.js']?.type !== 'asset') this.error('engine-service-worker: the build emitted no sw.js');
    },
  };
}

/**
 * The engine's part of a game's Vite config.
 *
 * @param {{ loadManifest?: LoadManifestOptions }} [options]
 *   `loadManifest` adds the load manifest plugin and the game's service worker (`sw.js`); without it the preset
 *   is exactly what it was.
 * @returns {import("vite").UserConfig}
 */
export function enginePreset(options) {
  const asked = options?.loadManifest !== undefined;
  /** The built names of the decoder's files, shared by the plugin that emits them and the one that classes them. */
  const decoders = new Set();
  return {
    define: {
      // The version of Babylon Lite the page is drawn with, as the engine pins it: the fork's tag,
      // which names its patches, where the installed package's own version says only which
      // release they stand on. Every telemetry row carries it (`shell.ts`).
      __LITE_VERSION__: JSON.stringify(liteVersion(readFileSync(new URL('package.json', ENGINE), 'utf8'))),
      // The engine's own version, from its package: what a load's compile is remembered under (`loadReadout.ts`).
      __ENGINE_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('package.json', ENGINE), 'utf8')).version),
    },
    build: { assetsInlineLimit },
    // The engine ships as source. Installed as a package it would be pre-bundled by the dev server as
    // any dependency is, which cannot follow its workers, its shader text or its globs: left out of
    // that, it is served and transformed as the game's own modules are.
    optimizeDeps: { exclude: ['@csarkosh/engine'] },
    // And vitest, which leaves an installed package's modules untransformed, transforms the engine's.
    test: { server: { deps: { inline: [/@csarkosh\/engine/] } } },
    plugins: [enginePublic(asked ? { decoderFiles: decoders } : undefined), engineCodeAhead(), ...(asked ? [engineLoadManifest(options.loadManifest, decoders), engineServiceWorker(undefined, { workerOff: options.loadManifest.workerOff })] : [])],
  };
}
