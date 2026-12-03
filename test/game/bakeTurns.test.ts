import { describe, expect, it } from "vitest";
import { createBakeTurns } from "../../src/game/bakeTurns.js";

/** A clock moved by the work, and frames called by hand. */
function page(): { now: () => number; frame: (run: () => void) => void; spend: (ms: number) => void; draw: () => boolean } {
  let t = 0;
  const waiting: (() => void)[] = [];
  return {
    now: () => t,
    frame: (run) => void waiting.push(run),
    spend: (ms) => void (t += ms),
    draw() {
      const run = waiting.shift();
      run?.();
      return run !== undefined;
    },
  };
}

function* steps(p: { spend: (ms: number) => void }, n: number, out: string[], name: string): Generator<number, string, void> {
  for (let i = 0; i < n; i++) {
    p.spend(1);
    out.push(name);
    yield i;
  }
  return name;
}

describe("work done in turns", () => {
  it("does no more than its share of a frame, whoever asked, and one job after another", async () => {
    const p = page();
    const turns = createBakeTurns(4, p);
    const out: string[] = [];
    const a = turns.run(steps(p, 6, out, "a"));
    const b = turns.run(steps(p, 3, out, "b"));
    expect(out).toEqual([]);
    p.draw();
    expect(out).toEqual(["a", "a", "a", "a"]);
    p.draw();
    expect(out.join("")).toBe("aaaaaabb");
    while (p.draw());
    expect(await a).toBe("a");
    expect(await b).toBe("b");
    expect(out.join("")).toBe("aaaaaabbb");
  });

  it("asks for no frame while it has nothing to do, and for one again when asked", async () => {
    const p = page();
    const turns = createBakeTurns(4, p);
    const first = turns.run(steps(p, 1, [], "x"));
    while (p.draw());
    await first;
    expect(p.draw()).toBe(false);
    const second = turns.run(steps(p, 1, [], "y"));
    while (p.draw());
    expect(await second).toBe("y");
  });

  it("lets a job go that is aborted, and one that throws, and goes on with the next", async () => {
    const p = page();
    const turns = createBakeTurns(2, p);
    const stop = new AbortController();
    const out: string[] = [];
    let closed = false;
    const long = turns.run((function* (): Generator<number, string, void> {
      try {
        for (;;) {
          p.spend(1);
          yield 0;
        }
      } finally {
        closed = true;
      }
    })(), stop.signal);
    const bad = turns.run((function* (): Generator<number, string, void> {
      throw new Error("no");
    })());
    const next = turns.run(steps(p, 2, out, "n"));
    const gone = expect(long).rejects.toThrow("left");
    const failed = expect(bad).rejects.toThrow("no");
    p.draw();
    stop.abort(new Error("left"));
    while (p.draw());
    await gone;
    await failed;
    expect(closed).toBe(true);
    expect(await next).toBe("n");
  });
});
