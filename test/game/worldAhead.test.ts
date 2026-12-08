import { describe, expect, it } from "vitest";
import type { PreparedScene } from "../../src/game/preparedScene.js";
import type { QualityTier } from "../../src/game/quality.js";
import { askedTier, createWorldAhead, type WorldMadeFrom } from "../../src/game/worldAhead.js";
import type { WorldPrep, WorldPrepOutcome } from "../../src/game/worldPrep.js";

/** Workers that record what they were started and asked for. */
function fakes() {
  const started: { from: WorldMadeFrom; scenes: QualityTier[]; disposed: number; prep: WorldPrep }[] = [];
  let minted = 0;
  const ahead = createWorldAhead({
    mint: () => `token-${++minted}`,
    // The seed is the token's number, unless the address's query names one.
    from: (token, search) => ({ seed: search.includes("seed=") ? Number(search.split("seed=")[1]) : Number(token.split("-")[1]), variant: search.includes("montane") ? "montane" : "olympic" }),
    start(from) {
      const record = {
        from,
        scenes: [] as QualityTier[],
        disposed: 0,
        prep: {
          ready: new Promise<WorldPrepOutcome>(() => undefined),
          scene(tier: QualityTier) {
            record.scenes.push(tier);
            return Promise.resolve<PreparedScene | null>(null);
          },
          scenery: () => Promise.resolve(null),
          handOver: () => null,
          dispose() {
            record.disposed++;
          },
        } satisfies WorldPrep,
      };
      started.push(record);
      return record.prep;
    },
  });
  return { ahead, started, minted: () => minted };
}

describe("the next session's world, made before Play", () => {
  it("makes a token, starts that world's worker and asks its first scene at the tier given", () => {
    const { ahead, started } = fakes();
    ahead.warm("", "medium");
    expect(started).toHaveLength(1);
    expect(started[0]!.from).toEqual({ seed: 1, variant: "olympic" });
    expect(started[0]!.scenes).toEqual(["medium"]);
    // Play starts its session at that token, and the session takes the world, once.
    expect(ahead.token()).toBe("token-1");
    const taken = ahead.take("token-1", { seed: 1, variant: "olympic" });
    expect(taken?.prep).toBe(started[0]!.prep);
    expect(taken?.first?.tier).toBe("medium");
    expect(started[0]!.disposed).toBe(0);
    expect(ahead.take("token-1", { seed: 1, variant: "olympic" })).toBeNull();
  });

  it("asks for no scene where the tier is a check's to decide", () => {
    const { ahead, started } = fakes();
    ahead.warm("", null);
    expect(started[0]!.scenes).toEqual([]);
    expect(ahead.take("token-1", { seed: 1, variant: "olympic" })?.first).toBeNull();
  });

  it("does nothing when asked again with nothing changed", () => {
    const { ahead, started, minted } = fakes();
    ahead.warm("", "low");
    ahead.warm("", "low");
    ahead.warm("", "low");
    expect(started).toHaveLength(1);
    expect(minted()).toBe(1);
  });

  it("makes it again for the same token where the tier or the address's query has changed", () => {
    const { ahead, started, minted } = fakes();
    ahead.warm("", "low");
    ahead.warm("", "high");
    expect(started).toHaveLength(2);
    expect(started[0]!.disposed).toBe(1);
    expect(started[1]!.from).toEqual({ seed: 1, variant: "olympic" });
    expect(started[1]!.scenes).toEqual(["high"]);
    ahead.warm("?cmd=terrain montane", "high");
    expect(started[1]!.disposed).toBe(1);
    expect(started[2]!.from).toEqual({ seed: 1, variant: "montane" });
    expect(minted()).toBe(1);
    expect(ahead.token()).toBe("token-1");
  });

  it("gives Play a new token where no world is being made", () => {
    const { ahead, started } = fakes();
    expect(ahead.token()).toBe("token-1");
    expect(ahead.token()).toBe("token-2");
    expect(started).toHaveLength(0);
    expect(ahead.take("token-2", { seed: 2, variant: "olympic" })).toBeNull();
  });

  it("ends what was made for another session: another token, or the same token on another seed or terrain", () => {
    for (const [token, from] of [
      ["token-9", { seed: 9, variant: "olympic" }],
      ["token-1", { seed: 77, variant: "olympic" }],
      ["token-1", { seed: 1, variant: "montane" }],
    ] as const) {
      const { ahead, started } = fakes();
      ahead.warm("", "medium");
      expect(ahead.take(token, from), token).toBeNull();
      expect(started[0]!.disposed, token).toBe(1);
      // Nothing is held after: the next Play has a new token, and a world can be made ahead again.
      expect(ahead.token()).toBe("token-2");
      ahead.warm("", "medium");
      expect(started).toHaveLength(2);
    }
  });

  it("ends the worker when disposed, and a world taken is no longer its own to end", () => {
    const { ahead, started } = fakes();
    ahead.warm("", "medium");
    ahead.dispose();
    ahead.dispose();
    expect(started[0]!.disposed).toBe(1);
    ahead.warm("", "medium");
    ahead.take("token-2", { seed: 2, variant: "olympic" });
    ahead.dispose();
    expect(started[1]!.disposed).toBe(0);
  });

  it("says when the world being made has been, for what should not share the machine with its worker", async () => {
    const ends: { resolve(outcome: WorldPrepOutcome): void; reject(error: unknown): void }[] = [];
    const ahead = createWorldAhead({
      mint: () => "token",
      from: () => ({ seed: 1, variant: "olympic" }),
      start: () => ({
        ready: new Promise<WorldPrepOutcome>((resolve, reject) => ends.push({ resolve, reject })),
        scene: () => Promise.resolve<PreparedScene | null>(null),
        scenery: () => Promise.resolve(null),
        handOver: () => null,
        dispose: () => undefined,
      }),
    });
    // Nothing is being made: there is nothing to wait for.
    await ahead.whenMade();
    ahead.warm("", null);
    let made = false;
    void ahead.whenMade().then(() => {
      made = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(made).toBe(false);
    ends[0]!.resolve({ why: "done" } as WorldPrepOutcome);
    await ahead.whenMade();
    expect(made).toBe(true);
    // A worker that fails has ended too.
    ahead.warm("?seed=2", null);
    const second = ahead.whenMade();
    ends[1]!.reject(new Error("the worker broke"));
    await expect(second).resolves.toBeUndefined();
  });
});

/** Workers whose world and scene each end as the test says, and which record the worker each was started with. */
function settled() {
  const started: {
    from: WorldMadeFrom;
    worker: (() => Worker) | undefined;
    scenes: QualityTier[];
    scenery: string[];
    disposed: number;
    end(outcome: WorldPrepOutcome["why"]): void;
    scene(made: PreparedScene | null): void;
  }[] = [];
  let minted = 0;
  const ahead = createWorldAhead({
    mint: () => `token-${++minted}`,
    from: (token, search) => ({ seed: Number(token.split("-")[1]), variant: search.includes("montane") ? "montane" : "olympic" }),
    start(from, worker) {
      let end: (why: WorldPrepOutcome["why"]) => void = () => undefined;
      let scene: (made: PreparedScene | null) => void = () => undefined;
      const record = {
        from,
        worker,
        scenes: [] as QualityTier[],
        scenery: [] as string[],
        disposed: 0,
        end: (why: WorldPrepOutcome["why"]) => end(why),
        scene: (made: PreparedScene | null) => scene(made),
      };
      started.push(record);
      const ready = new Promise<WorldPrepOutcome>((resolve) => {
        end = (why) => resolve({ why } as WorldPrepOutcome);
      });
      const made = new Promise<PreparedScene | null>((resolve) => {
        scene = resolve;
      });
      return {
        ready,
        scene(tier: QualityTier) {
          record.scenes.push(tier);
          return made;
        },
        scenery(tier: QualityTier, at: { x: number; z: number }) {
          record.scenery.push(`${tier} ${at.x},${at.z}`);
          return Promise.resolve(null);
        },
        handOver: () => null,
        dispose() {
          record.disposed++;
        },
      } satisfies WorldPrep;
    },
  });
  return { ahead, started, minted: () => minted };
}

/** Lets the promises already settled run their callbacks. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}

const A_SCENE = { tier: "medium", start: { x: 1, z: 2 } } as PreparedScene;

describe("the next session's world at the address the page is at, made while a session plays", () => {
  it("makes the world for the address's own token, with the worker named, and hands it to the session started there", async () => {
    const { ahead, started, minted } = settled();
    const worker = (): Worker => ({}) as Worker;
    ahead.warmFor("token-7", "", "medium", worker);
    expect(minted()).toBe(0);
    expect(started).toHaveLength(1);
    expect(started[0]!.from).toEqual({ seed: 7, variant: "olympic" });
    expect(started[0]!.worker).toBe(worker);
    expect(started[0]!.scenes).toEqual(["medium"]);
    started[0]!.end("cached");
    started[0]!.scene(A_SCENE);
    await settle();
    const taken = ahead.take("token-7", { seed: 7, variant: "olympic" });
    expect(taken?.first?.tier).toBe("medium");
    await expect(taken!.first!.made).resolves.toEqual({ ...A_SCENE, sceneryAhead: expect.any(Promise) });
    expect(started[0]!.disposed).toBe(0);
    // Once: the next session at the address starts its own.
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })).toBeNull();
  });

  it("starts the default worker where none is named, and makes the world alone where no tier is given", () => {
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", null);
    expect(started[0]!.worker).toBeUndefined();
    expect(started[0]!.scenes).toEqual([]);
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })?.first).toBeNull();
  });

  it("does nothing when asked again with nothing changed, whatever worker is named; a new tier or query makes it again", () => {
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", "low");
    ahead.warmFor("token-7", "", "low");
    ahead.warmFor("token-7", "", "low", () => ({}) as Worker);
    expect(started).toHaveLength(1);
    ahead.warmFor("token-7", "", "high");
    expect(started).toHaveLength(2);
    expect(started[0]!.disposed).toBe(1);
    ahead.warmFor("token-7", "?cmd=terrain montane", "high");
    expect(started).toHaveLength(3);
    expect(started[1]!.disposed).toBe(1);
    expect(started[2]!.from).toEqual({ seed: 7, variant: "montane" });
    // Never two at once: each was ended before the next was started.
    expect(started.filter((made) => made.disposed === 0)).toHaveLength(1);
  });

  it("holds one world ahead at a time: another address's ends the first, and the landing page's ends the address's", () => {
    const { ahead, started } = settled();
    ahead.warm("", "medium");
    ahead.warmFor("token-7", "", "medium");
    expect(started[0]!.disposed).toBe(1);
    ahead.warmFor("token-8", "", "medium");
    expect(started[1]!.disposed).toBe(1);
    // Back on the landing page: what was made for the address goes, and the next Play's world is made for a token of its own.
    ahead.warm("", "medium");
    expect(started[2]!.disposed).toBe(1);
    expect(started).toHaveLength(4);
    expect(started[3]!.from.seed).toBe(2);
    expect(ahead.token()).toBe("token-2");
  });

  it("never hands an address's token to Play, nor keeps it once a session at another token starts", () => {
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", "medium");
    expect(ahead.token()).toBe("token-1");
    expect(ahead.take("token-1", { seed: 1, variant: "olympic" })).toBeNull();
    expect(started[0]!.disposed).toBe(1);
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })).toBeNull();
  });

  it("ends the address's world alone at endFor, and leaves the landing page's", () => {
    const { ahead, started } = settled();
    ahead.warm("", "medium");
    ahead.endFor();
    expect(started[0]!.disposed).toBe(0);
    expect(ahead.token()).toBe("token-1");
    ahead.warmFor("token-7", "", "medium");
    ahead.endFor();
    ahead.endFor();
    expect(started[1]!.disposed).toBe(1);
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })).toBeNull();
  });

  it("hands nothing where the address's world or its scene came to nothing, so the session starts its own worker", async () => {
    for (const why of ["failed", "timeout", "no-worker"] as const) {
      const { ahead, started } = settled();
      ahead.warmFor("token-7", "", "medium");
      started[0]!.end(why);
      await settle();
      expect(ahead.take("token-7", { seed: 7, variant: "olympic" }), why).toBeNull();
      expect(started[0]!.disposed, why).toBe(1);
    }
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", "medium");
    started[0]!.end("done");
    started[0]!.scene(null);
    await settle();
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })).toBeNull();
    expect(started[0]!.disposed).toBe(1);
  });

  it("hands over a world still being made: the session waits for it as for the landing page's", () => {
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", "medium");
    const taken = ahead.take("token-7", { seed: 7, variant: "olympic" });
    expect(taken).not.toBeNull();
    expect(started[0]!.disposed).toBe(0);
  });

  it("makes it again where a corrected ask names another worker by another key, and not where the key is the same", () => {
    const { ahead, started } = settled();
    const highway = (): Worker => ({}) as Worker;
    const town = (): Worker => ({}) as Worker;
    ahead.warmFor("token-7", "", "medium", highway, "start 10,900");
    ahead.warmFor("token-7", "", "medium", () => ({}) as Worker, "start 10,900");
    expect(started).toHaveLength(1);
    // The town failed and the next session starts in the town: the game asks again with the town's worker.
    ahead.warmFor("token-7", "", "medium", town, "town");
    expect(started).toHaveLength(2);
    expect(started[0]!.disposed).toBe(1);
    expect(started[1]!.worker).toBe(town);
    expect(started[1]!.scenes).toEqual(["medium"]);
    // An ask with no key is a change from one with a key, and the same again does nothing.
    ahead.warmFor("token-7", "", "medium");
    ahead.warmFor("token-7", "", "medium");
    expect(started).toHaveLength(3);
    expect(started[2]!.worker).toBeUndefined();
    expect(started.filter((made) => made.disposed === 0)).toHaveLength(1);
    const taken = ahead.take("token-7", { seed: 7, variant: "olympic" });
    expect(taken?.kind).toBe("address");
  });

  it("is withdrawn by the game: the next session at the address starts its own, and an ask after makes it again", () => {
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", "medium", undefined, "start 10,900");
    ahead.endFor();
    expect(started[0]!.disposed).toBe(1);
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })).toBeNull();
    ahead.warmFor("token-7", "", "medium", undefined, "start 10,900");
    expect(started).toHaveLength(2);
  });

  it("asks the scenery round the start once an address's scene is in, of the same worker, and not for the landing page's", async () => {
    const { ahead, started } = settled();
    ahead.warm("", "medium");
    ahead.warmFor("token-7", "", "high");
    expect(started[1]!.scenery).toEqual([]);
    started[1]!.end("cached");
    started[1]!.scene({ tier: "high", start: { x: 12, z: -40 } } as PreparedScene);
    await settle();
    expect(started[0]!.scenery).toEqual([]);
    expect(started[1]!.scenery).toEqual(["high 12,-40"]);
    // The scene the session takes carries the scenery as a promise: the scene does not wait for it.
    const taken = ahead.take("token-7", { seed: 7, variant: "olympic" });
    const scene = await taken!.first!.made;
    expect(scene?.sceneryAhead).toBeInstanceOf(Promise);
    await expect(scene!.sceneryAhead).resolves.toBeNull();
  });

  it("asks no scenery where the address's scene came to nothing", async () => {
    const { ahead, started } = settled();
    ahead.warmFor("token-7", "", "high");
    started[0]!.end("done");
    started[0]!.scene(null);
    await settle();
    expect(started[0]!.scenery).toEqual([]);
  });

  it("says whom a world handed over was made for", () => {
    const { ahead } = settled();
    ahead.warm("", "medium");
    expect(ahead.take("token-1", { seed: 1, variant: "olympic" })?.kind).toBe("landing");
    ahead.warmFor("token-7", "", null);
    expect(ahead.take("token-7", { seed: 7, variant: "olympic" })?.kind).toBe("address");
  });

  it("the landing page's world is handed over as before even where its worker failed", async () => {
    const { ahead, started } = settled();
    ahead.warm("", "medium");
    started[0]!.end("failed");
    await settle();
    expect(ahead.take("token-1", { seed: 1, variant: "olympic" })?.prep).toBeDefined();
  });
});

describe("the tier an address's ask makes the next session's first scene at", () => {
  it("is the tier asked, or none", () => {
    const never = (): never => {
      throw new Error("not asked");
    };
    expect(askedTier("high", never, never)).toBe("high");
    expect(askedTier(null, never, never)).toBeNull();
  });

  it("for the session's, is the tier the next start would be given with no check, not the one the session fell to", () => {
    // The session fell back from high to low; the next start, with no check, comes to medium.
    expect(askedTier("session", () => "medium", () => "low")).toBe("medium");
  });

  it("for the session's, is the session's own tier now where the next start's needs a check", () => {
    expect(askedTier("session", () => null, () => "low")).toBe("low");
  });
});
