import { describe, expect, it } from "vitest";
import { answer, cacheName, respond, type WorkerDeps } from "../../src/sw/gameWorker.js";
import { engineServiceWorker, enginePreset } from "../../vite/preset.mjs";

/** The worker's scope, as the registration reports it: the game's base on its origin. */
const BASE = "https://games.example/portashton/";

/** A Cache over a map of request URLs, each body held as bytes. */
class FakeCache {
  readonly store = new Map<string, { body: Uint8Array; status: number; headers: Headers }>();
  failPut = false;
  async match(request: Request | string): Promise<Response | undefined> {
    const held = this.store.get(typeof request === "string" ? request : request.url);
    return held === undefined ? undefined : new Response(held.body.slice(), { status: held.status, headers: held.headers });
  }
  async put(request: Request | string, response: Response): Promise<void> {
    const body = new Uint8Array(await response.arrayBuffer());
    if (this.failPut) throw new Error("QuotaExceededError");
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
    async delete(name: string) {
      deleted.push(name);
      return named.delete(name);
    },
  };
}

/** Two window clients that record what the worker posts them. */
function fakeClients() {
  const posted: unknown[][] = [[], []];
  return {
    posted,
    async matchAll() {
      return posted.map((list) => ({ postMessage: (message: unknown) => list.push(message) }));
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

/** Deps over fakes; the network answers `answerWith` and counts its calls; the clock steps `step` ms a read. */
function setup(answerWith: () => Promise<Response> | Response, step = 100) {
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
  /** Everything the worker asked to be kept alive for, settled. */
  const settled = async () => {
    await Promise.allSettled(kept);
  };
  return { caches, clients, network, deps, settled };
}

const get = (path: string, init?: RequestInit) => new Request(`${BASE}${path}`, init);

describe("the game's service worker", () => {
  it("answers a held file from the cache without the network", async () => {
    const { caches, network, deps } = setup(() => new Response("network"));
    const cache = await caches.open(cacheName(BASE));
    await cache.put(`${BASE}assets/oak-3f2a.glb`, new Response("held"));
    const answered = respond(get("assets/oak-3f2a.glb"), BASE, deps);
    expect(answered).not.toBeNull();
    expect(await (await answered)!.text()).toBe("held");
    expect(network).toEqual([]);
  });

  it("names its cache for its scope", () => {
    expect(cacheName(BASE)).toBe("files:https://games.example/portashton/");
  });

  it("fetches a missing file once, stores it, and posts its bytes as they stream", async () => {
    const { caches, clients, network, deps, settled } = setup(() => new Response(chunked([4, 4, 2]), { status: 200 }));
    const page = await respond(get("assets/oak-3f2a.glb"), BASE, deps)!;
    expect((await page.arrayBuffer()).byteLength).toBe(10);
    await settled();
    const expected = [
      { type: "bytes", path: "assets/oak-3f2a.glb", loaded: 4 },
      { type: "bytes", path: "assets/oak-3f2a.glb", loaded: 8 },
      { type: "bytes", path: "assets/oak-3f2a.glb", loaded: 10 },
      { type: "done", path: "assets/oak-3f2a.glb" },
    ];
    expect(clients.posted).toEqual([expected, expected]);
    expect(caches.named.get(cacheName(BASE))?.store.get(`${BASE}assets/oak-3f2a.glb`)?.body.byteLength).toBe(10);
    const again = await respond(get("assets/oak-3f2a.glb"), BASE, deps)!;
    expect((await again.arrayBuffer()).byteLength).toBe(10);
    expect(network).toEqual([`${BASE}assets/oak-3f2a.glb`]);
  });

  it("posts a file's count at most once in 50 ms, and always its final count", async () => {
    const { clients, deps, settled } = setup(() => new Response(chunked([1, 1, 1, 1, 1, 1])), 20);
    await (await respond(get("assets/a.bin"), BASE, deps)!).arrayBuffer();
    await settled();
    const counts = clients.posted[0]!.map((m) => (m as { loaded?: number }).loaded);
    expect(counts).toEqual([1, 4, 6, undefined]);
  });

  it("leaves anything outside the base's assets alone", () => {
    const { deps } = setup(() => new Response("x"));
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
      const { caches, deps, settled } = setup(() => new Response("no", { status }));
      const page = await respond(get("assets/a.bin"), BASE, deps)!;
      expect(page.status).toBe(status);
      await settled();
      expect(caches.named.get(cacheName(BASE))?.store.size ?? 0).toBe(0);
    }
    const moved = setup(() => Object.defineProperty(new Response("moved"), "redirected", { value: true }));
    expect(await (await respond(get("assets/a.bin"), BASE, moved.deps)!).text()).toBe("moved");
    await moved.settled();
    expect(moved.caches.named.get(cacheName(BASE))?.store.size ?? 0).toBe(0);
  });

  it("fails as the network fails, and serves from the network where the cache will not open or store", async () => {
    const down = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(respond(get("assets/a.bin"), BASE, down.deps)!).rejects.toThrow("Failed to fetch");

    const blocked = setup(() => new Response(chunked([3])));
    blocked.deps.caches = {
      open: () => Promise.reject(new Error("SecurityError")),
      delete: () => Promise.reject(new Error("SecurityError")),
    };
    expect((await (await respond(get("assets/a.bin"), BASE, blocked.deps)!).arrayBuffer()).byteLength).toBe(3);
    await blocked.settled();
    expect(blocked.clients.posted[0]).toEqual([
      { type: "bytes", path: "assets/a.bin", loaded: 3 },
      { type: "done", path: "assets/a.bin" },
    ]);

    const full = setup(() => new Response(chunked([5, 5])));
    (await full.caches.open(cacheName(BASE))).failPut = true;
    expect((await (await respond(get("assets/a.bin"), BASE, full.deps)!).arrayBuffer()).byteLength).toBe(10);
    await full.settled();
  });

  it("says which of a list it holds", async () => {
    const { caches, deps } = setup(() => new Response("x"));
    const cache = await caches.open(cacheName(BASE));
    await cache.put(`${BASE}assets/a.js`, new Response("a"));
    await cache.put(`${BASE}assets/c.glb`, new Response("c"));
    const reply = await answer({ type: "held", paths: ["assets/a.js", "assets/b.ktx2", "assets/c.glb"] }, BASE, { ...deps, unregister: async () => true });
    expect(reply).toEqual({ type: "held", paths: ["assets/a.js", "assets/c.glb"] });
  });

  it("says it holds nothing where the cache will not open", async () => {
    const { deps } = setup(() => new Response("x"));
    deps.caches = { open: () => Promise.reject(new Error("SecurityError")), delete: async () => false };
    expect(await answer({ type: "held", paths: ["assets/a.js"] }, BASE, { ...deps, unregister: async () => true })).toEqual({ type: "held", paths: [] });
  });

  it("prunes what the current manifest no longer has, and keeps files outside the load", async () => {
    const { caches, deps } = setup(() => new Response("x"));
    const cache = await caches.open(cacheName(BASE));
    for (const path of ["assets/index-a1.js", "assets/oak-old.glb", "assets/room-c3.glb"]) await cache.put(`${BASE}${path}`, new Response(path));
    // The whole current manifest's list: the room's model is outside the load, and kept.
    expect(await answer({ type: "prune", keep: ["assets/index-a1.js", "assets/room-c3.glb", "assets/oak-new.glb"] }, BASE, { ...deps, unregister: async () => true })).toBeNull();
    expect([...cache.store.keys()]).toEqual([`${BASE}assets/index-a1.js`, `${BASE}assets/room-c3.glb`]);
  });

  it("clears itself and unregisters when turned off", async () => {
    const { caches, deps } = setup(() => new Response("x"));
    await (await caches.open(cacheName(BASE))).put(`${BASE}assets/a.js`, new Response("a"));
    let unregistered = 0;
    expect(await answer({ type: "off" }, BASE, { ...deps, unregister: async () => (unregistered++, true) })).toBeNull();
    expect(caches.deleted).toEqual([cacheName(BASE)]);
    expect(caches.named.size).toBe(0);
    expect(unregistered).toBe(1);
  });

  it("ignores a message it does not know", async () => {
    const { deps } = setup(() => new Response("x"));
    for (const message of [null, 3, "held", {}, { type: "held" }, { type: "prune" }, { type: "other" }]) {
      expect(await answer(message, BASE, { ...deps, unregister: async () => true })).toEqual(
        typeof message === "object" && message !== null && (message as { type?: unknown }).type === "held" ? { type: "held", paths: [] } : null,
      );
    }
  });
});

describe("the worker's build", () => {
  const names = (plugins: unknown) => (plugins as { name: string }[]).map((p) => p.name);

  it("is in the preset only when a game asks for the load manifest", () => {
    expect(names(enginePreset().plugins)).not.toContain("engine-service-worker");
    expect(names(enginePreset({ loadManifest: {} }).plugins)).toContain("engine-service-worker");
  });

  it("emits the worker's entry as an unhashed sw.js at the base, in a build only", () => {
    const plugin = engineServiceWorker();
    expect(plugin.apply).toBe("build");
    const emitted: { type: string; id: string; fileName: string }[] = [];
    (plugin.buildStart as unknown as (this: unknown) => void).call({ emitFile: (file: (typeof emitted)[number]) => (emitted.push(file), "ref") });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ type: "chunk", fileName: "sw.js" });
    expect(emitted[0]!.id.replaceAll("\\", "/")).toMatch(/\/src\/sw\/worker\.ts$/);
  });

  it("fails a build whose sw.js imports or exports, which a classic worker script cannot", () => {
    const plugin = engineServiceWorker();
    const hook = plugin.generateBundle as unknown as (this: unknown, o: unknown, b: unknown) => void;
    const errors: string[] = [];
    const context = {
      error: (message: string) => {
        errors.push(message);
        throw new Error(message);
      },
    };
    const chunk = (over: object) => ({ "sw.js": { type: "chunk", fileName: "sw.js", imports: [], dynamicImports: [], exports: [], ...over } });
    expect(() => hook.call(context, {}, chunk({}))).not.toThrow();
    expect(() => hook.call(context, {}, chunk({ imports: ["assets/shared-1a.js"] }))).toThrow(/sw\.js/);
    expect(() => hook.call(context, {}, chunk({ exports: ["respond"] }))).toThrow(/sw\.js/);
    expect(() => hook.call(context, {}, {})).toThrow(/sw\.js/);
    expect(errors).toHaveLength(3);
  });
});
