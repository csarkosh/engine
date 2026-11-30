import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELD_WAIT_MS, registerGameWorker } from "../../src/game/gameWorkerLink.js";

type Nav = Pick<Navigator, "serviceWorker">;

/** The registration's scope, as the browser reports it. */
const SCOPE = "https://games.example/portashton/";

/** A service worker container whose one worker holds `held` and answers as the real one does. */
function fakeNav(held: string[] | null, options: { active?: boolean } = {}) {
  const listeners = new Set<(event: { data: unknown }) => void>();
  const posted: unknown[] = [];
  const registered: { url: string; options: unknown }[] = [];
  let unregistered = 0;
  const worker = {
    postMessage(message: { type: string; paths?: string[] }, transfer?: MessagePort[]) {
      posted.push(message);
      if (message.type === "held") transfer?.[0]?.postMessage({ v: 1, type: "held", paths: held === null ? null : (message.paths ?? []).filter((p) => held.includes(p)) });
    },
  };
  const registration = {
    active: options.active === false ? null : worker,
    scope: SCOPE,
    unregister: async () => (unregistered++, true),
  };
  const container = {
    register: async (url: string, opts: unknown) => (registered.push({ url, options: opts }), registration),
    ready: options.active === false ? new Promise(() => {}) : Promise.resolve(registration),
    addEventListener: (_type: string, fn: (event: { data: unknown }) => void) => listeners.add(fn),
    removeEventListener: (_type: string, fn: (event: { data: unknown }) => void) => listeners.delete(fn),
    startMessages: () => {},
  };
  /** What the worker posts to every window: delivered to the page's listeners. */
  const fromWorker = (data: unknown) => listeners.forEach((fn) => fn({ data }));
  return { nav: { serviceWorker: container } as unknown as Nav, posted, registered, fromWorker, unregistered: () => unregistered };
}

describe("the page's link to the game's service worker", () => {
  beforeEach(() => {
    vi.stubEnv("PROD", true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("gives null and never throws where service workers are missing or registration fails", async () => {
    expect(await registerGameWorker("/portashton/", {} as Nav)).toBeNull();
    expect(await registerGameWorker("/portashton/", undefined)).toBeNull();
    const refused = { serviceWorker: { register: () => Promise.reject(new DOMException("blocked", "SecurityError")) } } as unknown as Nav;
    expect(await registerGameWorker("/portashton/", refused)).toBeNull();
    const throwing = {
      get serviceWorker(): never {
        throw new Error("denied");
      },
    } as unknown as Nav;
    expect(await registerGameWorker("/portashton/", throwing)).toBeNull();
  });

  it("registers nothing outside a production build", async () => {
    vi.stubEnv("PROD", false);
    const { nav, registered } = fakeNav([]);
    expect(await registerGameWorker("/portashton/", nav)).toBeNull();
    expect(registered).toEqual([]);
  });

  it("registers sw.js at the base, scoped to the base", async () => {
    const { nav, registered } = fakeNav([]);
    expect(await registerGameWorker("/portashton/", nav)).not.toBeNull();
    expect(registered).toEqual([{ url: "/portashton/sw.js", options: { scope: "/portashton/" } }]);
  });

  it("asks the worker which files it holds and hears bytes", async () => {
    const { nav, fromWorker, posted } = fakeNav(["assets/a.js", "assets/c.glb"]);
    const link = (await registerGameWorker("/portashton/", nav))!;
    expect(await link.held(["assets/a.js", "assets/b.ktx2", "assets/c.glb"])).toEqual(new Set(["assets/a.js", "assets/c.glb"]));
    expect(posted).toEqual([{ v: 1, type: "held", paths: ["assets/a.js", "assets/b.ktx2", "assets/c.glb"] }]);

    const bytes: [string, number][] = [];
    const done: string[] = [];
    const stopBytes = link.onBytes((path, loaded) => bytes.push([path, loaded]));
    link.onDone((path) => done.push(path));
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/b.ktx2", loaded: 4096 });
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/b.ktx2", loaded: "lots" });
    fromWorker({ v: 1, scope: SCOPE, type: "something", path: "assets/b.ktx2" });
    // Another game's worker on the same origin, and a worker of another protocol: both unheard.
    fromWorker({ v: 1, scope: "https://games.example/dayhike/", type: "bytes", path: "assets/b.ktx2", loaded: 1 });
    fromWorker({ v: 2, scope: SCOPE, type: "bytes", path: "assets/b.ktx2", loaded: 2 });
    fromWorker({ type: "done", path: "assets/b.ktx2" });
    fromWorker({ v: 1, scope: SCOPE, type: "done", path: "assets/b.ktx2" });
    stopBytes();
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/b.ktx2", loaded: 8192 });
    expect(bytes).toEqual([["assets/b.ktx2", 4096]]);
    expect(done).toEqual(["assets/b.ktx2"]);
  });

  it("tells a listener that subscribes late the last count of each file, and the files already whole", async () => {
    const { nav, fromWorker } = fakeNav([]);
    const link = (await registerGameWorker("/portashton/", nav))!;
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/a.js", loaded: 100 });
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/a.js", loaded: 300 });
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/b.glb", loaded: 50 });
    fromWorker({ v: 1, scope: SCOPE, type: "done", path: "assets/a.js" });
    fromWorker({ v: 1, scope: SCOPE, type: "done", path: "assets/c.ktx2" });
    // Another scope's posts are not remembered either.
    fromWorker({ v: 1, scope: "https://games.example/dayhike/", type: "done", path: "assets/d.js" });
    const bytes: [string, number][] = [];
    const done: string[] = [];
    link.onBytes((path, loaded) => bytes.push([path, loaded]));
    link.onDone((path) => done.push(path));
    expect(bytes).toEqual([["assets/a.js", 300], ["assets/b.glb", 50]]);
    expect(done).toEqual(["assets/a.js", "assets/c.ktx2"]);
    fromWorker({ v: 1, scope: SCOPE, type: "bytes", path: "assets/b.glb", loaded: 80 });
    expect(bytes.at(-1)).toEqual(["assets/b.glb", 80]);
    // A listener that throws on the replay is the page's own: the next still hears it all.
    link.onDone(() => {
      throw new Error("listener");
    });
    const again: string[] = [];
    link.onDone((path) => again.push(path));
    expect(again).toEqual(["assets/a.js", "assets/c.ktx2"]);
  });

  it("cannot say what is held (null) when the worker keeps no files", async () => {
    const { nav } = fakeNav(null);
    const link = (await registerGameWorker("/portashton/", nav))!;
    expect(await link.held(["assets/a.js"])).toBeNull();
  });

  it("cannot say what is held (null) when the worker does not answer in time", async () => {
    vi.useFakeTimers();
    const { nav } = fakeNav(["assets/a.js"], { active: false });
    const link = (await registerGameWorker("/portashton/", nav))!;
    const held = link.held(["assets/a.js"]);
    await vi.advanceTimersByTimeAsync(HELD_WAIT_MS);
    expect(await held).toBeNull();
  });

  it("asks the worker to prune to the manifest's files, and to turn itself off", async () => {
    const { nav, posted } = fakeNav([]);
    const link = (await registerGameWorker("/portashton/", nav))!;
    link.prune(["assets/a.js", "assets/room-c3.glb"]);
    link.off();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted).toEqual([{ v: 1, type: "prune", keep: ["assets/a.js", "assets/room-c3.glb"] }, { v: 1, type: "off" }]);
  });

  it("unregisters from the page when no worker is active yet to turn off", async () => {
    const { nav, posted, unregistered } = fakeNav([], { active: false });
    const link = (await registerGameWorker("/portashton/", nav))!;
    link.off();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted).toEqual([]);
    expect(unregistered()).toBe(1);
  });
});
