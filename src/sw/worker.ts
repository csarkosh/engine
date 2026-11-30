/**
 * The game's service worker, as the build emits it: `sw.js` at the game's base, registered by
 * `../game/gameWorkerLink.ts` with the base as its scope. It wires the worker's events to `gameWorker.ts` and does
 * nothing else. It takes over at once: a new worker skips waiting on install and claims the open windows on
 * activate, so a first visit's later fetches already go through it.
 *
 * It is a classic script, not a module (the build refuses a `sw.js` that imports or exports), so every browser that
 * has service workers can run it. The engine's types are the page's (the DOM's), so the few of the worker's own
 * that it needs are declared here.
 */
import { answer, respond, type CacheLike } from "./gameWorker.js";

/** An event the worker can be kept alive for. */
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

/** A fetch from a window or worker in the scope. */
interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

/** A message from a window, with the port it may be answered on. */
interface MessageEventLike extends ExtendableEventLike {
  readonly data: unknown;
  readonly ports: readonly MessagePort[];
}

/** The parts of the worker's global scope used here. */
interface WorkerScope {
  readonly registration: { readonly scope: string; unregister(): Promise<boolean> };
  readonly clients: {
    matchAll(options?: { type?: "window"; includeUncontrolled?: boolean }): Promise<readonly { postMessage(message: unknown): void }[]>;
    claim(): Promise<void>;
  };
  readonly caches: { open(name: string): Promise<CacheLike>; delete(name: string): Promise<boolean> };
  fetch(request: Request): Promise<Response>;
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (event: ExtendableEventLike) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
  addEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
}

const scope = self as unknown as WorkerScope;
/** The worker's scope URL: the game's base on its origin. */
const base = scope.registration.scope;
/** Set once the page has turned the worker off: from then on every fetch goes to the network. */
let off = false;

scope.addEventListener("install", (event) => {
  event.waitUntil(scope.skipWaiting());
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(scope.clients.claim());
});

scope.addEventListener("fetch", (event) => {
  if (off) return;
  let answered: Promise<Response> | null;
  try {
    answered = respond(event.request, base, {
      caches: scope.caches,
      fetch: (request) => scope.fetch(request),
      clients: scope.clients,
      waitUntil: (promise) => event.waitUntil(promise),
    });
  } catch {
    // Left to the network, as if there were no worker.
    return;
  }
  if (answered !== null) event.respondWith(answered);
});

scope.addEventListener("message", (event) => {
  const data = event.data;
  if (typeof data === "object" && data !== null && (data as { type?: unknown }).type === "off") off = true;
  const replied = answer(data, base, { caches: scope.caches, unregister: () => scope.registration.unregister() })
    .then((reply) => {
      if (reply !== null) event.ports[0]?.postMessage(reply);
    })
    .catch(() => undefined);
  event.waitUntil(replied);
});
