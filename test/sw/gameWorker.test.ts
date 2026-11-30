import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { cacheName as linkCacheName } from "../../src/game/gameWorkerLink.js";
import { answer, cacheName, prepare, respond, retire, type WorkerDeps } from "../../src/sw/gameWorker.js";
import { buildServiceWorker, engineServiceWorker, enginePreset } from "../../vite/preset.mjs";
import { timeLimit } from "../../vite/timeLimit.mjs";

/** The worker's scope, as the registration reports it: the game's base on its origin. */
const BASE = "https://games.example/portashton/";

/** A Cache over a map of request URLs, each body held as bytes. */
class FakeCache {
  readonly store = new Map<string, { body: Uint8Array; status: number; headers: Headers }>();
  /** How a put fails: after reading the whole body (no room), or by cancelling the body after its first chunk. */
  failPut: "none" | "full" | "partway" = "none";
  async match(request: Request | string): Promise<Response | undefined> {
    const held = this.store.get(typeof request === "string" ? request : request.url);
    return held === undefined ? undefined : new Response(held.body.slice(), { status: held.status, headers: held.headers });
  }
  async put(request: Request | string, response: Response): Promise<void> {
    if (this.failPut === "partway") {
      const reader = response.body!.getReader();
      await reader.read();
      await reader.cancel();
      throw new Error("AbortError");
    }
    const body = new Uint8Array(await response.arrayBuffer());
    if (this.failPut === "full") throw new Error("QuotaExceededError");
    this.store.set(typeof request === "string" ? request : request.url, { body, status: response.status, headers: response.headers });
  }
  async keys(): Promise<Request[]> {
    return [...this.store.keys()].map((url) => new Request(url));
  }
  async delete(request: Request | string): Promise<boolean> {
    return this.store.delete(typeof request === "string" ? request : request.url);
  }
}

/** Cache Storage over named fake caches. */
function fakeCaches() {
  const named = new Map<string, FakeCache>();
  const deleted: string[] = [];
  return {
    named,
    deleted,
    async open(name: string) {
      let cache = named.get(name);
      if (cache === undefined) named.set(name, (cache = new FakeCache()));
      return cache;
    },
    async has(name: string) {
      return named.has(name);
    },
    async delete(name: string) {
      deleted.push(name);
      return named.delete(name);
    },
  };
}

/** Cache Storage that is blocked: every call fails. */
const blockedCaches = () => ({
  open: () => Promise.reject(new Error("SecurityError")),
  has: () => Promise.reject(new Error("SecurityError")),
  delete: () => Promise.reject(new Error("SecurityError")),
});

/** Two of the game's windows, and Day Hike's on the same origin, each recording what the worker posts it. */
function fakeClients() {
  const posted: unknown[][] = [[], []];
  const other: unknown[] = [];
  const windows = [
    { url: `${BASE}`, list: posted[0]! },
    { url: `${BASE}?seat=2`, list: posted[1]! },
    { url: "https://games.example/dayhike/", list: other },
  ];
  return {
    posted,
    other,
    async matchAll() {
      return windows.map((w) => ({ url: w.url, postMessage: (message: unknown) => w.list.push(message) }));
    },
  };
}

/** A body that arrives as `sizes.length` chunks of those sizes. */
function chunked(sizes: number[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      const size = sizes[i++];
      if (size === undefined) controller.close();
      else controller.enqueue(new Uint8Array(size).fill(i));
    },
  });
}

/**
 * Deps over fakes, with the worker's cache made as on install unless `prepared` is false; the network answers
 * `answerWith` and records its calls; the clock steps `step` ms a read.
 */
async function setup(answerWith: () => Promise<Response> | Response, { step = 100, prepared = true } = {}) {
  const caches = fakeCaches();
  const clients = fakeClients();
  const network: string[] = [];
  const kept: Promise<unknown>[] = [];
  let t = 0;
  const deps: WorkerDeps = {
    caches,
    clients,
    fetch: async (request) => {
      network.push(request.url);
      return answerWith();
    },
    waitUntil: (p) => kept.push(p),
    now: () => (t += step),
  };
  if (prepared) await prepare(BASE, deps);
  /** Everything the worker asked to be kept alive for, settled. */
  const settled = async () => {
    await Promise.allSettled(kept);
  };
  const cache = () => caches.named.get(cacheName(BASE));
  return { caches, cache, clients, network, deps, settled, messages: { caches, unregister: async () => true } };
}

const get = (path: string, init?: RequestInit) => new Request(`${BASE}${path}`, init);
const bytes = (path: string, loaded: number) => ({ v: 1, scope: BASE, type: "bytes", path, loaded });
const done = (path: string) => ({ v: 1, scope: BASE, type: "done", path });

describe("the game's service worker", () => {
  it("answers a held file from the cache without the network, and says it is done", async () => {
    const { cache, clients, network, deps, settled } = await setup(() => new Response("network"));
    await cache()!.put(`${BASE}assets/oak-3f2a.glb`, new Response("held"));
    const answered = respond(get("assets/oak-3f2a.glb"), BASE, deps);
    expect(answered).not.toBeNull();
    expect(await (await answered)!.text()).toBe("held");
    await settled();
    expect(network).toEqual([]);
    expect(clients.posted).toEqual([[done("assets/oak-3f2a.glb")], [done("assets/oak-3f2a.glb")]]);
  });

  it("names its cache for its scope, as the page's link does", () => {
    expect(cacheName(BASE)).toBe("files:https://games.example/portashton/");
    expect(linkCacheName(BASE)).toBe(cacheName(BASE));
  });

  it("makes its cache when it installs, and only then", async () => {
    const { caches, deps } = await setup(() => new Response("x"), { prepared: false });
    expect(caches.named.size).toBe(0);
    await prepare(BASE, deps);
    expect([...caches.named.keys()]).toEqual([cacheName(BASE)]);
    await expect(prepare(BASE, { caches: blockedCaches() })).resolves.toBeUndefined();
  });

  it("fetches a missing file once, stores it, and posts its bytes as they stream", async () => {
    const { cache, clients, network, deps, settled } = await setup(() => new Response(chunked([4, 4, 2]), { status: 200 }));
    const page = await respond(get("assets/oak-3f2a.glb"), BASE, deps)!;
    expect((await page.arrayBuffer()).byteLength).toBe(10);
    await settled();
    const expected = [bytes("assets/oak-3f2a.glb", 4), bytes("assets/oak-3f2a.glb", 8), bytes("assets/oak-3f2a.glb", 10), done("assets/oak-3f2a.glb")];
    expect(clients.posted).toEqual([expected, expected]);
    expect(cache()?.store.get(`${BASE}assets/oak-3f2a.glb`)?.body.byteLength).toBe(10);
    const again = await respond(get("assets/oak-3f2a.glb"), BASE, deps)!;
    expect((await again.arrayBuffer()).byteLength).toBe(10);
    expect(network).toEqual([`${BASE}assets/oak-3f2a.glb`]);
  });

  it("posts to the game's windows only, never another game's on the same origin", async () => {
    const { clients, deps, settled } = await setup(() => new Response(chunked([3])));
    await (await respond(get("assets/a.bin"), BASE, deps)!).arrayBuffer();
    await settled();
    expect(clients.posted[0]).toEqual([bytes("assets/a.bin", 3), done("assets/a.bin")]);
    expect(clients.other).toEqual([]);
  });

  it("posts a file's count at most once in 50 ms, and always its final count", async () => {
    const { clients, deps, settled } = await setup(() => new Response(chunked([1, 1, 1, 1, 1, 1])), { step: 20 });
    await (await respond(get("assets/a.bin"), BASE, deps)!).arrayBuffer();
    await settled();
    const counts = clients.posted[0]!.map((m) => (m as { loaded?: number }).loaded);
    expect(counts).toEqual([1, 4, 6, undefined]);
  });

  it("leaves anything outside the base's assets alone", async () => {
    const { deps } = await setup(() => new Response("x"));
    for (const url of [
      BASE,
      `${BASE}index.html`,
      `${BASE}sw.js`,
      `${BASE}libs/ktx2/x.js`,
      "https://games.example/dayhike/assets/oak-3f2a.glb",
      "https://games.example/portashtonx/assets/oak-3f2a.glb",
      "https://other.example/portashton/assets/oak-3f2a.glb",
      `${BASE}assets/oak-3f2a.glb?v=2`,
    ]) {
      expect(respond(new Request(url), BASE, deps), url).toBeNull();
    }
    expect(respond(get("assets/oak-3f2a.glb", { method: "POST", body: "x" }), BASE, deps)).toBeNull();
    expect(respond(get("assets/title-f6.mp4", { headers: { range: "bytes=0-" } }), BASE, deps)).toBeNull();
  });

  it("hands the page an incomplete or failed answer as it came, and keeps none of it", async () => {
    for (const status of [404, 500, 206]) {
      const { cache, deps, settled } = await setup(() => new Response("no", { status }));
      const page = await respond(get("assets/a.bin"), BASE, deps)!;
      expect(page.status).toBe(status);
      await settled();
      expect(cache()?.store.size).toBe(0);
    }
    const moved = await setup(() => Object.defineProperty(new Response("moved"), "redirected", { value: true }));
    expect(await (await respond(get("assets/a.bin"), BASE, moved.deps)!).text()).toBe("moved");
    await moved.settled();
    expect(moved.cache()?.store.size).toBe(0);
  });

  it("never keeps a page of HTML under the name of a file that is no page", async () => {
    for (const type of ["text/html", "text/html; charset=utf-8", "TEXT/HTML"]) {
      const { cache, clients, deps, settled } = await setup(() => new Response("<!doctype html>", { status: 200, headers: { "content-type": type } }));
      const page = await respond(get("assets/oak-3f2a.glb"), BASE, deps)!;
      expect(await page.text()).toBe("<!doctype html>");
      await settled();
      expect(cache()?.store.size, type).toBe(0);
      expect(clients.posted, type).toEqual([[], []]);
    }
    const html = await setup(() => new Response("<p>", { status: 200, headers: { "content-type": "text/html" } }));
    await (await respond(get("assets/notes-1a.html"), BASE, html.deps)!).text();
    await html.settled();
    expect(html.cache()?.store.size).toBe(1);
    const glb = await setup(() => new Response("glTF", { status: 200, headers: { "content-type": "model/gltf-binary" } }));
    await (await respond(get("assets/oak-3f2a.glb"), BASE, glb.deps)!).text();
    await glb.settled();
    expect(glb.cache()?.store.size).toBe(1);
  });

  it("names a file by its decoded path, as the load list does, and leaves an address that will not decode to the network", async () => {
    const { cache, clients, deps, settled, messages } = await setup(() => new Response(chunked([3])));
    await (await respond(get("assets/my%20oak-3f2a.glb"), BASE, deps)!).arrayBuffer();
    await settled();
    expect(clients.posted[0]).toEqual([bytes("assets/my oak-3f2a.glb", 3), done("assets/my oak-3f2a.glb")]);
    expect([...cache()!.store.keys()]).toEqual([`${BASE}assets/my%20oak-3f2a.glb`]);
    expect(await answer({ v: 1, type: "held", paths: ["assets/my oak-3f2a.glb", "assets/my%20oak-3f2a.glb"] }, BASE, messages)).toEqual({ v: 1, type: "held", paths: ["assets/my oak-3f2a.glb"] });
    expect(respond(get("assets/bad%E0%A4%A-1.glb"), BASE, deps)).toBeNull();
    await answer({ v: 1, type: "prune", keep: ["assets/my oak-3f2a.glb"] }, BASE, messages);
    expect(cache()!.store.size).toBe(1);
  });

  it("fails as the network fails", async () => {
    const down = await setup(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(respond(get("assets/a.bin"), BASE, down.deps)!).rejects.toThrow("Failed to fetch");
  });

  it("with no cache, or one that will not open, serves from the network, keeps nothing, counts nothing", async () => {
    const none = await setup(() => new Response(chunked([3])), { prepared: false });
    expect((await (await respond(get("assets/a.bin"), BASE, none.deps)!).arrayBuffer()).byteLength).toBe(3);
    await none.settled();
    expect(none.caches.named.size).toBe(0);
    expect(none.clients.posted).toEqual([[], []]);

    const blocked = await setup(() => new Response(chunked([3])));
    blocked.deps.caches = blockedCaches();
    expect((await (await respond(get("assets/a.bin"), BASE, blocked.deps)!).arrayBuffer()).byteLength).toBe(3);
    await blocked.settled();
    expect(blocked.clients.posted).toEqual([[], []]);
  });

  it("still hands the page the whole file, and says it is done, where storing it fails", async () => {
    for (const failPut of ["full", "partway"] as const) {
      const { cache, clients, deps, settled } = await setup(() => new Response(chunked([5, 5])));
      cache()!.failPut = failPut;
      expect((await (await respond(get("assets/a.bin"), BASE, deps)!).arrayBuffer()).byteLength).toBe(10);
      await settled();
      expect(clients.posted[0]!.at(-1), failPut).toEqual(done("assets/a.bin"));
      expect(cache()!.store.size).toBe(0);
    }
  });

  it("says which of a list it holds", async () => {
    const { cache, messages } = await setup(() => new Response("x"));
    await cache()!.put(`${BASE}assets/a.js`, new Response("a"));
    await cache()!.put(`${BASE}assets/c.glb`, new Response("c"));
    const reply = await answer({ v: 1, type: "held", paths: ["assets/a.js", "assets/b.ktx2", "assets/c.glb"] }, BASE, messages);
    expect(reply).toEqual({ v: 1, type: "held", paths: ["assets/a.js", "assets/c.glb"] });
  });

  it("says it keeps nothing where its cache is gone or will not open, and makes none by asking", async () => {
    const gone = await setup(() => new Response("x"), { prepared: false });
    expect(await answer({ v: 1, type: "held", paths: ["assets/a.js"] }, BASE, gone.messages)).toEqual({ v: 1, type: "held", paths: null });
    expect(gone.caches.named.size).toBe(0);
    expect(await answer({ v: 1, type: "held", paths: ["assets/a.js"] }, BASE, { caches: blockedCaches(), unregister: async () => true })).toEqual({ v: 1, type: "held", paths: null });
  });

  it("prunes what the current manifest no longer has, and keeps files outside the load", async () => {
    const { cache, messages } = await setup(() => new Response("x"));
    for (const path of ["assets/index-a1.js", "assets/oak-old.glb", "assets/room-c3.glb"]) await cache()!.put(`${BASE}${path}`, new Response(path));
    // The whole current manifest's list: the room's model is outside the load, and kept.
    expect(await answer({ v: 1, type: "prune", keep: ["assets/index-a1.js", "assets/room-c3.glb", "assets/oak-new.glb"] }, BASE, messages)).toBeNull();
    expect([...cache()!.store.keys()]).toEqual([`${BASE}assets/index-a1.js`, `${BASE}assets/room-c3.glb`]);
  });

  it("clears itself and unregisters when turned off, and a fetch after grows no new cache", async () => {
    const { caches, cache, clients, deps, settled } = await setup(() => new Response(chunked([2])));
    await cache()!.put(`${BASE}assets/a.js`, new Response("a"));
    let unregistered = 0;
    expect(await answer({ v: 1, type: "off" }, BASE, { caches, unregister: async () => (unregistered++, true) })).toBeNull();
    expect(caches.deleted).toEqual([cacheName(BASE)]);
    expect(caches.named.size).toBe(0);
    expect(unregistered).toBe(1);
    // A page it still controls wakes it again: the fetch goes to the network, and nothing is made or posted.
    expect((await (await respond(get("assets/a.js"), BASE, deps)!).arrayBuffer()).byteLength).toBe(2);
    await settled();
    expect(caches.named.size).toBe(0);
    expect(clients.posted).toEqual([[], []]);
  });

  it("retires: deletes its cache and unregisters, and unregisters even where the cache will not delete", async () => {
    const { caches, cache } = await setup(() => new Response("x"));
    await cache()!.put(`${BASE}assets/a.js`, new Response("a"));
    let unregistered = 0;
    await retire(BASE, { caches, unregister: async () => (unregistered++, true) });
    expect(caches.deleted).toEqual([cacheName(BASE)]);
    expect(caches.named.size).toBe(0);
    expect(unregistered).toBe(1);
    await expect(retire(BASE, { caches: blockedCaches(), unregister: async () => (unregistered++, true) })).resolves.toBeUndefined();
    expect(unregistered).toBe(2);
    await expect(retire(BASE, { caches, unregister: () => Promise.reject(new Error("gone")) })).resolves.toBeUndefined();
  });

  it("ignores a message it does not know, or of another version", async () => {
    const { cache, messages } = await setup(() => new Response("x"));
    await cache()!.put(`${BASE}assets/a.js`, new Response("a"));
    for (const message of [null, 3, "held", {}, { v: 1 }, { v: 1, type: "prune" }, { v: 1, type: "other" }, { type: "off" }, { v: 2, type: "off" }, { v: 2, type: "held", paths: ["assets/a.js"] }, { type: "prune", keep: [] }]) {
      expect(await answer(message, BASE, messages), JSON.stringify(message)).toBeNull();
    }
    expect(cache()!.store.size).toBe(1);
    expect(await answer({ v: 1, type: "held" }, BASE, messages)).toEqual({ v: 1, type: "held", paths: [] });
  });
});

describe("the worker's build", () => {
  const names = (plugins: unknown) => (plugins as { name: string }[]).map((p) => p.name);

  it("is in the preset only when a game asks for the load manifest", () => {
    expect(names(enginePreset().plugins)).not.toContain("engine-service-worker");
    expect(names(enginePreset({ loadManifest: {} }).plugins)).toContain("engine-service-worker");
  });

  it("emits the worker, built apart from the game, as an unhashed sw.js at the base, in a build only", async () => {
    const plugin = engineServiceWorker(async () => "self.x=1;");
    expect(plugin.apply).toBe("build");
    const emitted: { type: string; fileName: string; source: string }[] = [];
    await (plugin.buildStart as unknown as (this: unknown) => Promise<void>).call({ emitFile: (file: (typeof emitted)[number]) => (emitted.push(file), "ref") });
    expect(emitted).toEqual([{ type: "asset", fileName: "sw.js", source: "self.x=1;" }]);
    const hook = plugin.generateBundle as unknown as (this: unknown, o: unknown, b: unknown) => void;
    const context = {
      error: (message: string) => {
        throw new Error(message);
      },
    };
    expect(() => hook.call(context, {}, { "sw.js": { type: "asset", fileName: "sw.js", source: "" } })).not.toThrow();
    expect(() => hook.call(context, {}, {})).toThrow(/sw\.js/);
  });

  it("emits the stub as sw.js in place of the worker when the game turns the worker off", async () => {
    for (const [options, expected] of [[undefined, "worker"], [{}, "worker"], [{ workerOff: false }, "worker"], [{ workerOff: true }, "stub"]] as const) {
      const plugin = engineServiceWorker(async (which) => `/*${which}*/`, options);
      const emitted: { fileName: string; source: string }[] = [];
      await (plugin.buildStart as unknown as (this: unknown) => Promise<void>).call({ emitFile: (file: (typeof emitted)[number]) => (emitted.push(file), "ref") });
      expect(emitted.map((f) => [f.fileName, f.source]), JSON.stringify(options)).toEqual([["sw.js", `/*${expected}*/`]]);
    }
    const off = enginePreset({ loadManifest: { workerOff: true } }).plugins as { name: string; buildStart?: unknown }[];
    expect(off.map((p) => p.name)).toContain("engine-service-worker");
  });

  it(
    "builds the stub as one classic script that answers no fetch, claims nothing, deletes the cache and unregisters",
    async () => {
      const code = await buildServiceWorker("stub");
      expect(() => new Script(code)).not.toThrow();
      const caches = fakeCaches();
      await caches.open(cacheName(BASE));
      await caches.open("files:https://games.example/dayhike/");
      const listeners = new Map<string, (event: { waitUntil(p: Promise<unknown>): void }) => void>();
      let unregistered = 0;
      let skipped = 0;
      let claimed = 0;
      const self = {
        registration: { scope: BASE, unregister: async () => (unregistered++, true) },
        caches,
        clients: { claim: async () => void claimed++, matchAll: async () => [] },
        skipWaiting: async () => void skipped++,
        addEventListener: (type: string, fn: (event: { waitUntil(p: Promise<unknown>): void }) => void) => listeners.set(type, fn),
      };
      new Script(code).runInNewContext({ self });
      expect([...listeners.keys()].sort()).toEqual(["activate", "install"]);
      const waits: Promise<unknown>[] = [];
      const event = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };
      listeners.get("install")!(event);
      await Promise.all(waits);
      expect([skipped, unregistered, caches.named.size]).toEqual([1, 0, 2]);
      listeners.get("activate")!(event);
      await Promise.all(waits);
      expect(unregistered).toBe(1);
      expect(claimed).toBe(0);
      expect(caches.deleted).toEqual([cacheName(BASE)]);
      expect([...caches.named.keys()]).toEqual(["files:https://games.example/dayhike/"]);
    },
    timeLimit(30_000),
  );

  it(
    "builds the worker as one classic script that imports and exports nothing",
    async () => {
      const code = await buildServiceWorker();
      // Compiled as a classic script, not run: an import or export statement would not parse.
      expect(() => new Script(code)).not.toThrow();
      expect(code).toContain("files:");
      expect(code).toContain("skipWaiting");
      expect(code).toContain("claim");
    },
    timeLimit(30_000),
  );
});
