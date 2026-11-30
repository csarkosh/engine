/**
 * The stub of the game's service worker: what the build emits as `sw.js` in place of the worker when the game's load
 * list says `workerOff` (`engineServiceWorker` in `vite/preset.mjs`). Installed over the worker, it takes over at once
 * (it skips waiting, so the old worker stops answering), deletes the worker's cache and unregisters itself
 * (`retire`). It answers no fetch, so every request goes to the network, and it claims no window.
 *
 * Built as `worker.ts` is: on its own, everything inlined, as one classic script.
 */
import { retire, type CachesLike } from "./gameWorker.js";

/** An event the worker can be kept alive for. */
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

/** The parts of the worker's global scope used here. */
interface StubScope {
  readonly registration: { readonly scope: string; unregister(): Promise<boolean> };
  readonly caches: CachesLike;
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (event: ExtendableEventLike) => void): void;
}

const scope = self as unknown as StubScope;

scope.addEventListener("install", (event) => {
  event.waitUntil(scope.skipWaiting());
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(retire(scope.registration.scope, { caches: scope.caches, unregister: () => scope.registration.unregister() }));
});
