import { describe, expect, it } from "vitest";
import { BLOCK_MIN_MS, FRAME_MS, watchBlocks, type BlockSource } from "../../src/game/mainBlocks.js";

/** A page that reports long tasks: the test sends them. */
function longTaskPage(): { source: BlockSource; send: (start: number, duration: number) => void; disconnected: () => number } {
  let heard: ((start: number, duration: number) => void) | null = null;
  let disconnected = 0;
  return {
    source: {
      longTasks: () => true,
      observeLongTasks(fn) {
        heard = fn;
        return () => void disconnected++;
      },
      frame: () => {
        throw new Error("no frames are asked for where long tasks are heard");
      },
      cancelFrame: () => undefined,
    },
    send: (start, duration) => heard?.(start, duration),
    disconnected: () => disconnected,
  };
}

/** A page with animation frames alone: the test runs them at the times it names. */
function framePage(): { source: BlockSource; run: (time: number) => void; asked: () => number; cancelled: () => number[]; callbacks: Set<unknown> } {
  let next: ((time: number) => void) | null = null;
  let asked = 0;
  const cancelled: number[] = [];
  const callbacks = new Set<unknown>();
  return {
    source: {
      longTasks: () => false,
      observeLongTasks: () => {
        throw new Error("no long tasks here");
      },
      frame(fn) {
        next = fn;
        callbacks.add(fn);
        return ++asked;
      },
      cancelFrame: (id) => void cancelled.push(id),
    },
    run: (time) => {
      const fn = next;
      next = null;
      fn?.(time);
    },
    asked: () => asked,
    cancelled: () => cancelled,
    callbacks,
  };
}

describe("the main thread's blocks while a session waits for its world", () => {
  it("counts long tasks of 50 ms or more, their sum and the longest, by long tasks", () => {
    const page = longTaskPage();
    const watch = watchBlocks(page.source);
    expect(watch.by).toBe("longtask");
    page.send(100, 49.9);
    page.send(200, BLOCK_MIN_MS);
    page.send(400, 180.4);
    expect(watch.read(null, null)).toEqual({ blockMs: 230, blockMaxMs: 180, settleBlockMs: 0, blockBy: "longtask" });
  });

  it("counts between two marks only the part of each block inside them", () => {
    const page = longTaskPage();
    const watch = watchBlocks(page.source);
    page.send(100, 100); // 100-200: before
    page.send(250, 100); // 250-350: half inside
    page.send(400, 60); // 400-460: inside
    page.send(500, 200); // 500-700: half inside
    expect(watch.read(300, 600).settleBlockMs).toBe(50 + 60 + 100);
    // A mark not yet come counts to the end.
    expect(watch.read(300, Infinity).settleBlockMs).toBe(50 + 60 + 200);
    expect(watch.read(null, 600).settleBlockMs).toBe(0);
  });

  it("stops hearing when stopped, keeps what it heard, and stops once", () => {
    const page = longTaskPage();
    const watch = watchBlocks(page.source);
    page.send(0, 80);
    watch.stop();
    page.send(100, 300);
    watch.stop();
    expect(page.disconnected()).toBe(1);
    expect(watch.read(null, null).blockMs).toBe(80);
  });

  it("where there are no long tasks, counts a gap between frames over 50 ms as a block, less a frame", () => {
    const page = framePage();
    const watch = watchBlocks(page.source);
    expect(watch.by).toBe("frames");
    page.run(1000);
    page.run(1016);
    page.run(1066); // a gap of 50: no block
    page.run(1266); // a gap of 200: a block of 184, from 1082 to 1266
    page.run(1282);
    expect(watch.read(1100, 1200)).toEqual({ blockMs: 200 - FRAME_MS, blockMaxMs: 184, settleBlockMs: 100, blockBy: "frames" });
    // One function for every frame: nothing is made a frame.
    expect(page.callbacks.size).toBe(1);
    watch.stop();
    expect(page.cancelled()).toEqual([page.asked()]);
    const asked = page.asked();
    page.run(5000);
    expect(page.asked()).toBe(asked);
    expect(watch.read(null, null).blockMs).toBe(184);
  });

  it("never throws into the page: a source that fails leaves an empty watch", () => {
    const failing: BlockSource = {
      longTasks: () => {
        throw new Error("no");
      },
      observeLongTasks: () => () => undefined,
      frame: () => 0,
      cancelFrame: () => undefined,
    };
    const watch = watchBlocks(failing);
    expect(watch.read(0, 1)).toEqual({ blockMs: 0, blockMaxMs: 0, settleBlockMs: 0, blockBy: "frames" });
    expect(() => watch.stop()).not.toThrow();
    const refusing: BlockSource = { ...longTaskPage().source, observeLongTasks: () => () => { throw new Error("gone"); } };
    expect(() => watchBlocks(refusing).stop()).not.toThrow();
  });

  it("runs under Node on the page's own source, with nothing to hear", () => {
    const watch = watchBlocks();
    expect(watch.read(null, null).blockMs).toBe(0);
    watch.stop();
  });
});
