/**
 * What a WebGPU device is asked to make of shaders, counted as it is asked,
 * and who is told of the frames that asked.
 *
 * The game voids a frame in which a shader was compiled when it judges the
 * frame rate (`governor.ts`). WGSL has no event for a compile: a shader
 * module is handed to the device, which compiles it
 * when a pipeline first needs it, and a pipeline made the synchronous way
 * holds the frame that asked for it. So what `Renderer.onShaderCompiled`
 * tells of is a frame in which the device was asked for a shader module or
 * a pipeline.
 *
 * The count is taken at the device's own calls, by standing a function of
 * the same name on the device in front of each; nothing is counted or
 * called on a frame that makes nothing, and `stop` takes the functions off.
 * No engine: any object with those calls is counted, so it runs under Node.
 *
 * It also keeps the pipelines made, and how long the device was at it: what a
 * loading screen's readout counts as the graphics are prepared, and the time
 * it remembers to tell the browser's own shader cache from a cold compile
 * (`loadReadout.ts`).
 */

/** The calls counted: a device, or anything with the same ones. */
export type MakesDevice = {
  createShaderModule(descriptor: never): unknown;
  createRenderPipeline(descriptor: never): unknown;
  createRenderPipelineAsync(descriptor: never): Promise<unknown>;
  createComputePipeline(descriptor: never): unknown;
  createComputePipelineAsync(descriptor: never): Promise<unknown>;
};

/** What was asked for: shader modules, pipelines made while the caller waits, and pipelines asked for off the page's thread. */
export type Makes = { modules: number; pipelines: number; pipelinesAsync: number };

const NAMES = ["createShaderModule", "createRenderPipeline", "createRenderPipelineAsync", "createComputePipeline", "createComputePipelineAsync"] as const;

/**
 * The count that wears each device now, by its function that removes it: a device kept from one session's renderer
 * for the next (`keptDevice.ts`) is counted by the second's, and a count that never stopped would otherwise be
 * worn under it, the two counting every call. A count that begins on a device another wears removes that one first.
 */
const WORN = new WeakMap<object, () => void>();

export type DeviceMakes = {
  /** Everything asked for since the count began. */
  readonly total: Readonly<Makes>;
  /** Pipelines asked for off the page's thread that have not come back yet. */
  readonly pending: number;
  /** Pipelines made: those made while the caller waited, and those asked for off the page's thread that came back made. */
  readonly made: number;
  /**
   * How long, in milliseconds, the device was making pipelines: the calls made while the caller waited, and the
   * time any pipeline asked for off the page's thread was out, counted once however many were out together.
   */
  readonly makingMs: number;
  /**
   * Calls `fn` at the end of each frame that asked for a shader module or a pipeline (`frameEnd`), with the
   * pipelines made so far (`made`); the function returned stops it.
   */
  onMade(fn: (made: number) => void): () => void;
  /** Begins counting `device`'s calls; a device counted before it is let go of. */
  count(device: MakesDevice): void;
  /** The end of a frame, or of any stretch of work: tells the listeners if anything was asked for since the last one. True when it told. */
  frameEnd(): boolean;
  /** Takes the count off the device and lets every listener go. */
  stop(): void;
};

/** `now` is the clock the making is timed by, in milliseconds. */
export function createDeviceMakes(now: () => number = () => performance.now()): DeviceMakes {
  const total: Makes = { modules: 0, pipelines: 0, pipelinesAsync: 0 };
  const heard = new Set<(made: number) => void>();
  /** Whether anything was asked for since the last `frameEnd`. */
  let asked = false;
  let pending = 0;
  let made = 0;
  /** The making timed so far, and when the pipelines out now began to be (while `pending` is above 0). */
  let busyMs = 0;
  let outSince = 0;
  let counted: MakesDevice | null = null;
  const off = (): void => {
    if (counted === null) return;
    const own = counted as unknown as Record<string, unknown>;
    for (const name of NAMES) delete own[name];
    if (WORN.get(counted) === off) WORN.delete(counted);
    counted = null;
  };
  return {
    total,
    get pending() {
      return pending;
    },
    get made() {
      return made;
    },
    get makingMs() {
      return busyMs + (pending > 0 ? now() - outSince : 0);
    },
    onMade(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
    count(device) {
      off();
      WORN.get(device)?.();
      counted = device;
      WORN.set(device, off);
      const own = device as unknown as Record<string, (descriptor: never) => unknown>;
      for (const name of NAMES) {
        // The device's own call, found through its prototype: the function stood here is taken off again by `stop`.
        const call = own[name] as (descriptor: never) => unknown;
        own[name] = (descriptor: never): unknown => {
          asked = true;
          if (name === "createShaderModule") {
            total.modules++;
            return call.call(device, descriptor);
          }
          if (name === "createRenderPipeline" || name === "createComputePipeline") {
            total.pipelines++;
            const from = now();
            const answer = call.call(device, descriptor);
            // Timed only with nothing out: a pipeline out already has the time counted.
            if (pending === 0) busyMs += now() - from;
            made++;
            return answer;
          }
          total.pipelinesAsync++;
          const from = now();
          const answer = call.call(device, descriptor) as Promise<unknown>;
          // Out once the device has taken the ask (a call that throws leaves nothing out), timed from the ask itself.
          if (pending === 0) outSince = from;
          pending++;
          const back = (): void => {
            pending--;
            if (pending === 0) busyMs += now() - outSince;
            // A pipeline that lands is drawn with from the next frame: that frame is told of too.
            asked = true;
          };
          answer.then(
            () => {
              made++;
              back();
            },
            back,
          );
          return answer;
        };
      }
    },
    frameEnd() {
      if (!asked) return false;
      asked = false;
      for (const tell of [...heard]) tell(made);
      return true;
    },
    stop() {
      off();
      heard.clear();
    },
  };
}
