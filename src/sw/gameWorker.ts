/**
 * What the game's service worker does, as functions over the worker's own `caches`, `fetch` and `clients`, handed
 * in, so that node can test it with small fakes. `worker.ts` wires the worker's events to these.
 *
 * The worker keeps the game's hashed files: every GET under `<base>assets/` is answered from its cache, or else
 * fetched, handed to the page as it came, and stored when it is whole. The bytes of a body coming from the network
 * are counted as they arrive and posted to every window of the game, so the loading readout can show a download
 * that is in fact under way. Nothing outside `<base>assets/` is touched: the page, `sw.js`, another game's path
 * and another origin all go to the network as if there were no worker. A worker that cannot open its cache or
 * store a file still hands the page what the network gave; one whose network fails fails as the network did.
 *
 * The page asks it which files it holds, to clean up what the current manifest no longer has, and to turn itself
 * off (`../game/gameWorkerLink.ts`).
 */

/** The folder of the game's hashed files, under the base. */
const ASSETS = "assets/";

/** A file's count is posted at most once in this many milliseconds; its final count always is. */
export const POST_EVERY_MS = 50;

/** What the page may ask of the worker. */
export type GameWorkerMessage = { type: "held"; paths: string[] } | { type: "prune"; keep: string[] } | { type: "off" };

/** The worker's answer to `held`: the asked paths it holds, in the order asked. */
export type GameWorkerReply = { type: "held"; paths: string[] };

/** What the worker posts to every window as a file arrives: its bytes so far (a running total), then that it is whole. */
export type GameWorkerPost = { type: "bytes"; path: string; loaded: number } | { type: "done"; path: string };

/** The parts of a Cache the worker uses. */
export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
  keys(): Promise<readonly Request[]>;
  delete(request: Request | string): Promise<boolean>;
}

/** What the worker needs of its global scope to answer a fetch. */
export interface WorkerDeps {
  caches: { open(name: string): Promise<CacheLike>; delete(name: string): Promise<boolean> };
  fetch(request: Request): Promise<Response>;
  clients: { matchAll(options?: { type?: "window"; includeUncontrolled?: boolean }): Promise<readonly { postMessage(message: unknown): void }[]> };
  /** Keeps the worker alive until the promise settles: the event's `waitUntil`, called while its answer is still pending. */
  waitUntil?(promise: Promise<unknown>): void;
  /** The clock the posts are spaced by, in milliseconds; `Date.now` when not given. */
  now?(): number;
}

/** What the worker needs to answer the page's messages. */
export interface MessageDeps {
  caches: WorkerDeps["caches"];
  /** Unregisters this worker: its registration's `unregister`. */
  unregister(): Promise<unknown>;
}

/** The name of the cache the worker scoped to `scope` (its registration's scope URL) keeps the game's files in. */
export function cacheName(scope: string): string {
  return `files:${scope}`;
}

/** The path of `url` under the base (`assets/oak-3f2a.glb`) where it is one of the game's hashed files, else null. */
function assetPath(url: string, base: string): string | null {
  if (!base.endsWith("/") || !url.startsWith(base + ASSETS)) return null;
  const path = url.slice(base.length);
  // A hashed file is named by its path alone; an address with a query or a fragment is left to the network.
  return path.includes("?") || path.includes("#") ? null : path;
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
  return serve(request, path, cacheName(base), deps);
}

/**
 * Whether a response is whole and the worker's to keep: a plain 200 with a body, not an opaque or partial one, and
 * not one reached by a redirect (served later to a request that refuses redirects, it would fail that request).
 */
function storable(response: Response): boolean {
  return response.ok && response.status === 200 && response.type !== "opaque" && response.type !== "opaqueredirect" && !response.redirected && response.body !== null;
}

async function serve(request: Request, path: string, name: string, deps: WorkerDeps): Promise<Response> {
  let cache: CacheLike | null = null;
  try {
    cache = await deps.caches.open(name);
    const held = await cache.match(request.url);
    if (held !== undefined) return held;
  } catch {
    // A cache that will not open or answer costs only the keeping: the file comes from the network.
    cache = null;
  }
  const response = await deps.fetch(request);
  if (!storable(response)) return response;
  let copy: Response;
  try {
    copy = response.clone();
  } catch {
    return response;
  }
  // The page gets the network's own response, untouched; the worker counts and keeps a copy of its body.
  const kept = keep(copy, path, request.url, cache, deps).catch(() => undefined);
  try {
    deps.waitUntil?.(kept);
  } catch {
    // An event that can no longer be extended leaves the keeping to finish while the worker lives.
  }
  return response;
}

/** Reads `copy`'s body as it arrives, counting it, into the cache (or into nothing where there is none). */
async function keep(copy: Response, path: string, url: string, cache: CacheLike | null, deps: WorkerDeps): Promise<void> {
  const body = copy.body;
  if (body === null) return;
  const meter = byteMeter(path, deps);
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
    if (cache === null) await drain(counted);
    else await cache.put(url, new Response(counted, { status: copy.status, statusText: copy.statusText, headers: copy.headers }));
  } catch {
    // A store that fails (no room, a body cut off) loses only the keeping: the page has its own copy.
  }
  await meter.posted();
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<void> {
  const reader = stream.getReader();
  while (!(await reader.read()).done);
}

/** Counts one file's bytes and posts the count, spaced by `POST_EVERY_MS`, then its final count and that it is whole. */
function byteMeter(path: string, deps: WorkerDeps) {
  const now = deps.now ?? Date.now;
  let loaded = 0;
  let sent = 0;
  let last = -Infinity;
  // Posted one after another, so a window hears the counts in the order they rose.
  let chain: Promise<void> = Promise.resolve();
  const post = (message: GameWorkerPost) => {
    chain = chain.then(() => tell(message, deps));
  };
  return {
    add(bytes: number) {
      loaded += bytes;
      const t = now();
      if (t - last < POST_EVERY_MS) return;
      last = t;
      sent = loaded;
      post({ type: "bytes", path, loaded });
    },
    finish() {
      if (loaded !== sent) post({ type: "bytes", path, loaded });
      sent = loaded;
      post({ type: "done", path });
    },
    posted: () => chain,
  };
}

/** Posts `message` to every window of the game, the ones not yet controlled too; a failure posts nothing. */
async function tell(message: GameWorkerPost, deps: WorkerDeps): Promise<void> {
  try {
    for (const client of await deps.clients.matchAll({ type: "window", includeUncontrolled: true })) client.postMessage(message);
  } catch {
    // A count that cannot be posted is only a count: the file still arrives.
  }
}

/** The strings of `value` where it is an array, else null. */
function strings(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
}

/**
 * The worker's answer to a message from the page, or null where it sends none. `held` answers with the asked paths
 * it holds (none where its cache will not open); `prune` deletes every file it holds under `<base>assets/` that
 * `keep` does not name (the page passes the whole current manifest's list, so a file outside the load is kept);
 * `off` deletes its cache and unregisters it. Anything else is ignored.
 */
export async function answer(message: unknown, base: string, deps: MessageDeps): Promise<GameWorkerReply | null> {
  if (typeof message !== "object" || message === null) return null;
  const m = message as { type?: unknown; paths?: unknown; keep?: unknown };
  const name = cacheName(base);
  if (m.type === "held") {
    const asked = strings(m.paths) ?? [];
    try {
      const cache = await deps.caches.open(name);
      const held = new Set((await cache.keys()).map((request) => assetPath(request.url, base)));
      return { type: "held", paths: asked.filter((path) => held.has(path)) };
    } catch {
      return { type: "held", paths: [] };
    }
  }
  if (m.type === "prune") {
    const keep = strings(m.keep);
    if (keep === null) return null;
    const kept = new Set(keep);
    try {
      const cache = await deps.caches.open(name);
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
    try {
      await deps.caches.delete(name);
    } catch {
      // Unregistered all the same: a cache nothing uses is the browser's to evict.
    }
    try {
      await deps.unregister();
    } catch {
      // Nothing more the worker can do of itself; a stub `sw.js` that unregisters is the next step.
    }
    return null;
  }
  return null;
}
