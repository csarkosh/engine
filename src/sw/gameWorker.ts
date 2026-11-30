/**
 * What the game's service worker does, as functions over the worker's own `caches`, `fetch` and `clients`, handed
 * in, so that node can test it with small fakes. `worker.ts` wires the worker's events to these.
 *
 * The worker keeps the game's hashed files: every GET under `<base>assets/` is answered from its cache, or else
 * fetched, handed to the page as it came, and stored when it is whole. The bytes of a body coming from the network
 * are counted as they arrive and posted to the game's windows (those under the scope, no other game's), so the
 * loading readout can show a download that is in fact under way. Nothing outside `<base>assets/` is touched: the
 * page, `sw.js`, another game's path and another origin all go to the network as if there were no worker.
 *
 * The cache is made only when the worker installs or activates (`prepare`). A worker whose cache is gone (turned
 * off, cleared by the browser) or will not open keeps nothing and counts nothing: every fetch goes to the network
 * as it would without it, and it tells the page it is not keeping files, so the page counts its download another
 * way. One whose network fails fails as the network did.
 *
 * The page asks it which files it holds, to clean up what the current manifest no longer has, and to turn itself
 * off (`../game/gameWorkerLink.ts`). Every message either way carries the protocol's version, `v: 1`; a worker
 * ignores a message of another version, since a new worker can claim a page of an older deploy.
 */

/** The folder of the game's hashed files, under the base. */
const ASSETS = "assets/";

/** A file's count is posted at most once in this many milliseconds; its final count always is. */
export const POST_EVERY_MS = 50;

/** What the page may ask of the worker. */
export type GameWorkerMessage = { v: 1; type: "held"; paths: string[] } | { v: 1; type: "prune"; keep: string[] } | { v: 1; type: "off" };

/** The worker's answer to `held`: the asked paths it holds, in the order asked, or null where it is keeping no files. */
export type GameWorkerReply = { v: 1; type: "held"; paths: string[] | null };

/**
 * What the worker posts to the game's windows as a file arrives: its bytes so far (a running total), then that it is
 * whole; a file answered from the cache posts only that it is whole. `scope` is the worker's, for a page to drop
 * another worker's posts.
 */
export type GameWorkerPost = { v: 1; scope: string; type: "bytes"; path: string; loaded: number } | { v: 1; scope: string; type: "done"; path: string };

/** The parts of a Cache the worker uses. */
export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
  keys(): Promise<readonly Request[]>;
  delete(request: Request | string): Promise<boolean>;
}

/** The parts of Cache Storage the worker uses. */
export interface CachesLike {
  open(name: string): Promise<CacheLike>;
  has(name: string): Promise<boolean>;
  delete(name: string): Promise<boolean>;
}

/** What the worker needs of its global scope to answer a fetch. */
export interface WorkerDeps {
  caches: CachesLike;
  fetch(request: Request): Promise<Response>;
  clients: { matchAll(options?: { type?: "window"; includeUncontrolled?: boolean }): Promise<readonly { readonly url: string; postMessage(message: unknown): void }[]> };
  /** Keeps the worker alive until the promise settles: the event's `waitUntil`, called while its answer is still pending. */
  waitUntil?(promise: Promise<unknown>): void;
  /** The clock the posts are spaced by, in milliseconds; `Date.now` when not given. */
  now?(): number;
}

/** What the worker needs to answer the page's messages. */
export interface MessageDeps {
  caches: CachesLike;
  /** Unregisters this worker: its registration's `unregister`. */
  unregister(): Promise<unknown>;
}

/** The name of the cache the worker scoped to `scope` (its registration's scope URL) keeps the game's files in. The page's link names it the same way. */
export function cacheName(scope: string): string {
  return `files:${scope}`;
}

/** Makes the worker's cache, on install and on activate: the only places it is made. A cache that will not open is left unmade. */
export async function prepare(base: string, deps: { caches: Pick<CachesLike, "open"> }): Promise<void> {
  try {
    await deps.caches.open(cacheName(base));
  } catch {
    // The worker then keeps nothing, and the page counts its download without it.
  }
}

/**
 * The path of `url` under the base (`assets/oak-3f2a.glb`) where it is one of the game's hashed files, else null. The
 * path is decoded, as the load list names its files (`assets/my oak-3f2a.glb`, where the address has `%20`); an address
 * that does not decode is left to the network.
 */
function assetPath(url: string, base: string): string | null {
  if (!base.endsWith("/") || !url.startsWith(base + ASSETS)) return null;
  const path = url.slice(base.length);
  // A hashed file is named by its path alone; an address with a query or a fragment is left to the network.
  if (path.includes("?") || path.includes("#")) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

/**
 * The worker's answer to `request`, or null where it is not the worker's to answer (the browser then fetches it as if
 * there were no worker). `base` is the worker's scope URL (`https://games.csarko.sh/portashton/`). Only a plain GET
 * under `<base>assets/` is answered: never a range request (a video's), never one that may only be read from the
 * browser's own cache.
 */
export function respond(request: Request, base: string, deps: WorkerDeps): Promise<Response> | null {
  if (request.method !== "GET" || request.headers.has("range") || request.cache === "only-if-cached") return null;
  const path = assetPath(request.url, base);
  if (path === null) return null;
  return serve(request, path, base, deps);
}

/**
 * Whether a response is whole and the worker's to keep for `path`: a plain 200 with a body, not an opaque or partial
 * one, not one reached by a redirect (served later to a request that refuses redirects, it would fail that request),
 * and not a page of HTML for a file that is no page: the site's rewrite to the game's page answers a file it does not
 * have with one, which kept under the file's name would be served for it ever after.
 */
function storable(response: Response, path: string): boolean {
  if (!response.ok || response.status !== 200 || response.type === "opaque" || response.type === "opaqueredirect" || response.redirected || response.body === null) return false;
  const type = (response.headers.get("content-type") ?? "").trim().toLowerCase();
  return !(type.startsWith("text/html") && !path.toLowerCase().endsWith(".html"));
}

/** Hands `promise` to the event's `waitUntil`, where the event can still be extended. */
function extend(promise: Promise<unknown>, deps: WorkerDeps): void {
  try {
    deps.waitUntil?.(promise);
  } catch {
    // An event that can no longer be extended leaves the work to finish while the worker lives.
  }
}

async function serve(request: Request, path: string, base: string, deps: WorkerDeps): Promise<Response> {
  const name = cacheName(base);
  let cache: CacheLike | null = null;
  try {
    // Opened only where it exists: opening makes a cache, and one turned off must stay gone.
    if (await deps.caches.has(name)) {
      cache = await deps.caches.open(name);
      const held = await cache.match(request.url);
      if (held !== undefined) {
        extend(tell({ v: 1, scope: base, type: "done", path }, base, deps), deps);
        return held;
      }
    }
  } catch {
    cache = null;
  }
  // No cache: the network's answer, kept by no one and counted by no one, as if there were no worker.
  if (cache === null) return deps.fetch(request);
  const response = await deps.fetch(request);
  if (!storable(response, path)) return response;
  let copy: Response;
  try {
    copy = response.clone();
  } catch {
    return response;
  }
  // The page gets the network's own response, untouched; the worker counts and keeps a copy of its body.
  extend(keep(copy, path, request.url, cache, base, deps).catch(() => undefined), deps);
  return response;
}

/** Reads `copy`'s body as it arrives, counting it, into the cache. */
async function keep(copy: Response, path: string, url: string, cache: CacheLike, base: string, deps: WorkerDeps): Promise<void> {
  const body = copy.body;
  if (body === null) return;
  const meter = byteMeter(path, base, deps);
  const counted = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        meter.add(chunk.byteLength);
        controller.enqueue(chunk);
      },
      flush() {
        meter.finish();
      },
    }),
  );
  try {
    await cache.put(url, new Response(counted, { status: copy.status, statusText: copy.statusText, headers: copy.headers }));
  } catch {
    // A store that fails (no room, a body cut off) loses only the keeping: the page has its own copy. The file is
    // still said to be done, so a readout waiting on it does not wait for ever.
    meter.finish();
  }
  await meter.posted();
}

/** Counts one file's bytes and posts the count, spaced by `POST_EVERY_MS`, then its final count and that it is whole, once. */
function byteMeter(path: string, base: string, deps: WorkerDeps) {
  const now = deps.now ?? Date.now;
  let loaded = 0;
  let sent = 0;
  let last = -Infinity;
  let finished = false;
  // Posted one after another, so a window hears the counts in the order they rose.
  let chain: Promise<void> = Promise.resolve();
  const post = (message: GameWorkerPost) => {
    chain = chain.then(() => tell(message, base, deps));
  };
  return {
    add(bytes: number) {
      loaded += bytes;
      const t = now();
      if (t - last < POST_EVERY_MS) return;
      last = t;
      sent = loaded;
      post({ v: 1, scope: base, type: "bytes", path, loaded });
    },
    finish() {
      if (finished) return;
      finished = true;
      if (loaded !== sent) post({ v: 1, scope: base, type: "bytes", path, loaded });
      sent = loaded;
      post({ v: 1, scope: base, type: "done", path });
    },
    posted: () => chain,
  };
}

/** Posts `message` to every window under the scope, the ones not yet controlled too, and to no other; a failure posts nothing. */
async function tell(message: GameWorkerPost, base: string, deps: WorkerDeps): Promise<void> {
  try {
    for (const client of await deps.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      if (client.url.startsWith(base)) client.postMessage(message);
    }
  } catch {
    // A count that cannot be posted is only a count: the file still arrives.
  }
}

/** The strings of `value` where it is an array, else null. */
function strings(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
}

/** The worker's cache where it exists, else null; opening never makes one. */
async function existing(name: string, caches: CachesLike): Promise<CacheLike | null> {
  return (await caches.has(name)) ? caches.open(name) : null;
}

/**
 * The worker's answer to a message from the page, or null where it sends none. Only a message of version 1 is
 * answered. `held` answers with the asked paths it holds, or with null paths where it is keeping no files (its
 * cache gone or not opening); `prune` deletes every file it holds under `<base>assets/` that `keep` does not name
 * (the page passes the whole current manifest's list, so a file outside the load is kept); `off` deletes its cache
 * and unregisters it. Anything else is ignored.
 */
export async function answer(message: unknown, base: string, deps: MessageDeps): Promise<GameWorkerReply | null> {
  if (typeof message !== "object" || message === null) return null;
  const m = message as { v?: unknown; type?: unknown; paths?: unknown; keep?: unknown };
  if (m.v !== 1) return null;
  const name = cacheName(base);
  if (m.type === "held") {
    const asked = strings(m.paths) ?? [];
    try {
      const cache = await existing(name, deps.caches);
      if (cache === null) return { v: 1, type: "held", paths: null };
      const held = new Set((await cache.keys()).map((request) => assetPath(request.url, base)));
      return { v: 1, type: "held", paths: asked.filter((path) => held.has(path)) };
    } catch {
      return { v: 1, type: "held", paths: null };
    }
  }
  if (m.type === "prune") {
    const keep = strings(m.keep);
    if (keep === null) return null;
    const kept = new Set(keep);
    try {
      const cache = await existing(name, deps.caches);
      if (cache === null) return null;
      for (const request of await cache.keys()) {
        const path = assetPath(request.url, base);
        if (path !== null && !kept.has(path)) await cache.delete(request);
      }
    } catch {
      // What could not be pruned now is pruned on the next visit.
    }
    return null;
  }
  if (m.type === "off") {
    await retire(base, deps);
    return null;
  }
  return null;
}

/**
 * Deletes the worker's cache and unregisters it: what `off` does, and all the stub `sw.js` does (`stub.ts`), which a
 * build with the load list's `workerOff` emits in place of the worker. Never throws.
 */
export async function retire(base: string, deps: MessageDeps): Promise<void> {
  try {
    await deps.caches.delete(cacheName(base));
  } catch {
    // Unregistered all the same: a cache nothing uses is the browser's to evict.
  }
  try {
    await deps.unregister();
  } catch {
    // Nothing more the worker can do of itself; the next visit's registration of the stub tries again.
  }
}
