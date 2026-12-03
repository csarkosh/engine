/**
 * Work too long for one frame, a step at a time: several jobs, each a generator, worked one after another in the order they came, for at most some
 * milliseconds of a frame, whichever asked. The skinned models' clip tables are baked by it (`lite/skinnedModels.ts`): six models that land together
 * are then not six blocks of the page, nor six slices in one frame.
 *
 * A step is never cut, so a frame's share can be passed by the last step of it. A page that draws no frames (hidden) is worked on by a timer.
 */
export type BakeTurns = {
  /** Works `steps` through, in its turn, and gives what it returns. `signal` aborted: rejected with its reason at the next step's turn, the generator closed. */
  run<T>(steps: Generator<unknown, T, void>, signal?: AbortSignal): Promise<T>;
};

export type BakeTurnsDeps = { readonly now: () => number; /** Calls back on the next frame. */ readonly frame: (run: () => void) => void };

/** How long a page that draws no frame waits for one before it works on (ms). */
const NO_FRAME_MS = 100;

const PAGE: BakeTurnsDeps = {
  now: () => performance.now(),
  frame(run) {
    let done = false;
    const once = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      run();
    };
    const timer = setTimeout(once, NO_FRAME_MS);
    requestAnimationFrame(once);
  },
};

export function createBakeTurns(frameMs: number, deps: BakeTurnsDeps = PAGE): BakeTurns {
  /** Each waiting job: works until `until`, and says whether it is over. */
  const jobs: ((until: number) => boolean)[] = [];
  let asked = false;
  const ask = (): void => {
    if (asked || jobs.length === 0) return;
    asked = true;
    deps.frame(() => {
      asked = false;
      const until = deps.now() + frameMs;
      while (jobs.length > 0 && (jobs[0] as (until: number) => boolean)(until)) {
        jobs.shift();
        if (deps.now() >= until) break;
      }
      ask();
    });
  };
  return {
    run(steps, signal) {
      return new Promise((resolve, reject) => {
        jobs.push((until) => {
          try {
            do {
              if (signal?.aborted === true) {
                steps.return(undefined as never);
                reject(signal.reason);
                return true;
              }
              const step = steps.next();
              if (step.done === true) {
                resolve(step.value);
                return true;
              }
            } while (deps.now() < until);
            return false;
          } catch (error) {
            reject(error);
            return true;
          }
        });
        ask();
      });
    },
  };
}
