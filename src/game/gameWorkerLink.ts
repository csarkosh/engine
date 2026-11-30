/**
 * The page's side of the game's service worker (`../sw/gameWorker.ts`): it registers `sw.js` at the game's base,
 * scoped to the base and nothing wider, asks the worker which of the manifest's files the device holds, hears the
 * bytes of each file as the worker streams it, and asks it to clean up or to turn itself off.
 *
 * Only a production build registers the worker (a development server serves no `sw.js`). Where there are no
 * service workers, or registration is blocked or fails, there is no link (`null`), and the page counts its download
 * without one. Nothing here throws. It imports only the worker's types, so no module of the page is shared with the
 * worker's build. Every message either way carries the protocol's version, `v: 1`.
 */
import type { GameWorkerMessage, GameWorkerPost, GameWorkerReply } from "../sw/gameWorker.js";

/** How long `held` waits for the worker's answer before giving up on it (null). */
export const HELD_WAIT_MS = 3000;

/** The name of the worker's cache for `scope`, as the worker names it (its own `cacheName`). */
export const cacheName = (scope: string): string => `files:${scope}`;

/** The page's link to a registered worker. */
export interface GameWorkerLink {
  /**
   * Which of `paths` (relative to the base, as the manifest names them) the worker holds; null where it cannot say:
   * no answer within `HELD_WAIT_MS`, or a worker keeping no files. On null the page counts its download without the
   * worker.
   */
  held(paths: readonly string[]): Promise<Set<string> | null>;
  /**
   * Calls `fn` with each count the worker posts of a file it is fetching: `loaded` is that file's bytes so far, not a
   * step. The link hears the worker from the moment it is made, so `fn` is first told, at once, the last count of
   * every file heard of before it subscribed. Returns a function that stops the calls.
   */
  onBytes(fn: (path: string, loaded: number) => void): () => void;
  /**
   * Calls `fn` when a file has wholly arrived, from the network or from the worker's cache (for the meter's
   * `complete`), first, at once, for every file that arrived before it subscribed. Returns a function that stops the calls.
   */
  onDone(fn: (path: string) => void): () => void;
  /** Asks the worker to delete every file it holds that `keep` does not name: pass the whole current manifest's list, not the load's. */
  prune(keep: readonly string[]): void;
  /** Asks the worker to delete its cache and unregister (the manifest's `workerOff`). */
  off(): void;
}

/** The parts of a registration the link uses. */
type Registration = Pick<ServiceWorkerRegistration, "active" | "scope" | "unregister">;

/**
 * Registers the game's worker at `${base}sw.js` with `{ scope: base }` (`base` as the build's, `/portashton/`), and
 * gives the link to it; null outside a production build, where service workers are missing, or where registration
 * is blocked or fails.
 */
export async function registerGameWorker(base: string, nav: Pick<Navigator, "serviceWorker"> | undefined = globalThis.navigator): Promise<GameWorkerLink | null> {
  if (!import.meta.env.PROD) return null;
  try {
    // Missing outside a secure context, whatever the type says.
    const container = nav?.serviceWorker as ServiceWorkerContainer | undefined;
    if (container === undefined || container === null || typeof container.register !== "function") return null;
    const registration = await container.register(`${base}sw.js`, { scope: base });
    return link(container, registration);
  } catch {
    return null;
  }
}

function link(container: ServiceWorkerContainer, registration: Registration): GameWorkerLink {
  const bytes = new Set<(path: string, loaded: number) => void>();
  const done = new Set<(path: string) => void>();
  /** The last count heard of each file, and the files heard whole, for a listener that subscribes after. */
  const lastBytes = new Map<string, number>();
  const whole = new Set<string>();
  container.addEventListener("message", (event: MessageEvent) => {
    const post = event.data as Partial<GameWorkerPost> | null;
    // Only this worker's posts, of this protocol: never another scope's, or an older or newer worker's.
    if (typeof post !== "object" || post === null || post.v !== 1 || post.scope !== registration.scope || typeof post.path !== "string") return;
    const path = post.path;
    if (post.type === "bytes" && typeof post.loaded === "number") {
      const loaded = post.loaded;
      lastBytes.set(path, loaded);
      for (const fn of [...bytes]) call(() => fn(path, loaded));
    } else if (post.type === "done") {
      whole.add(path);
      for (const fn of [...done]) call(() => fn(path));
    }
  });
  // A page hears its worker's posts only once it says it is listening, or once it has finished parsing.
  container.startMessages?.();

  /** The worker to talk to: the active one, else the one `ready` names once it is active. */
  const worker = async (): Promise<ServiceWorker | null> => registration.active ?? (await container.ready).active ?? null;
  /** Posts `message` to the active worker at once (so messages arrive in the order sent), else once one is active. */
  const send = (message: GameWorkerMessage) => {
    try {
      if (registration.active !== null) return registration.active.postMessage(message);
    } catch {
      return;
    }
    worker()
      .then((w) => w?.postMessage(message))
      .catch(() => undefined);
  };

  return {
    held(paths) {
      return new Promise((resolve) => {
        let channel: MessageChannel | null = null;
        let settled = false;
        const finish = (held: Set<string> | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          channel?.port1.close();
          resolve(held);
        };
        const timer = setTimeout(() => finish(null), HELD_WAIT_MS);
        const asked = new Set(paths);
        worker()
          .then((w) => {
            if (w === null) return finish(null);
            channel = new MessageChannel();
            channel.port1.onmessage = (event: MessageEvent) => {
              const reply = event.data as Partial<GameWorkerReply> | null;
              if (typeof reply !== "object" || reply === null || reply.v !== 1 || !Array.isArray(reply.paths)) return finish(null);
              finish(new Set(reply.paths.filter((p): p is string => typeof p === "string" && asked.has(p))));
            };
            w.postMessage({ v: 1, type: "held", paths: [...paths] } satisfies GameWorkerMessage, [channel.port2]);
          })
          .catch(() => finish(null));
      });
    },
    onBytes(fn) {
      for (const [path, loaded] of [...lastBytes]) call(() => fn(path, loaded));
      bytes.add(fn);
      return () => bytes.delete(fn);
    },
    onDone(fn) {
      for (const path of [...whole]) call(() => fn(path));
      done.add(fn);
      return () => done.delete(fn);
    },
    prune(keep) {
      send({ v: 1, type: "prune", keep: [...keep] });
    },
    off() {
      const active = registration.active;
      if (active !== null) {
        try {
          active.postMessage({ v: 1, type: "off" } satisfies GameWorkerMessage);
          return;
        } catch {
          // Done from the page instead, below.
        }
      }
      // With no active worker to ask (one still installing), the page clears the cache and unregisters it itself.
      registration.unregister().catch(() => undefined);
      globalThis.caches?.delete(cacheName(registration.scope)).catch(() => undefined);
    },
  };
}

/** Runs one listener, so that one that throws stops neither the others nor the page. */
function call(fn: () => void): void {
  try {
    fn();
  } catch {
    // The listener's own failure; the counts carry on.
  }
}
