import { describe, expect, it } from "vitest";
import "../../src/sim/montane.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { CLUTTER_CLASS_COUNT, clutterInCell } from "../../src/sim/clutter.js";
import { activeTerrainVariantName } from "../../src/sim/terrain.js";
import { TREE_CELL, treeInCell, type TreeInstance } from "../../src/sim/vegetation.js";
import { clutterReachFor, clutterWindowAt } from "../../src/game/clutterField.js";
import { CLUTTER_STRIP_INTS, instanceAt } from "../../src/game/clutterWire.js";
import { CELLS_CHECKED, TREE_WIRE_VALUES, cellsAgree, createBandCollector, forestCellsAt, forestCellsWith, nearRadiusFor } from "../../src/game/forestField.js";
import { clutterStripsAt, createSceneryServer, sceneryTransfer, type PreparedScenery, type WorldSceneryRequest } from "../../src/game/preparedScenery.js";
import type { WorldPrepReply } from "../../src/game/worldWork.js";
import { finish } from "../../src/game/syncJobs.js";
import { sourceText } from "../helpers/source.js";
import { timeLimit } from "../../testing/timeLimit.js";

registerOlympic(null);

/** A made-up forest: a tree in about one cell in three, its numbers from its cell. */
function fakeTree(cx: number, cz: number): TreeInstance | null {
  const h = Math.imul(cx * 73856093 ^ cz * 19349663, 2654435761) >>> 0;
  if (h % 3 !== 0) return null;
  return {
    x: cx * TREE_CELL + (h % 997) / 100, z: cz * TREE_CELL + (h % 991) / 100, groundH: (h % 1000) / 7, groundDx: 0.01 * (h % 13), groundDz: -0.02 * (h % 7),
    species: h % 4, scale: 0.8 + (h % 50) / 100, cohort: h % 5, hash: (h % 10007) / 10007, variant: h % 2,
  };
}

describe("the forest's cells round a session's start, made ahead", () => {
  it("are every cell a collect there samples, with what each holds", () => {
    let calls = 0;
    const ahead = forestCellsWith((cx, cz) => {
      calls++;
      return fakeTree(cx, cz);
    }, 503, -217, 120);
    const count = ahead.has.length;
    expect(ahead.cells.length).toBe(count * 2);
    expect(count).toBe(calls);
    const trees = ahead.has.reduce((n, has) => n + has, 0);
    expect(ahead.trees.length).toBe(trees * TREE_WIRE_VALUES);
    expect(count).toBeGreaterThan(10_000);
  });

  it("are remembered by the page's collector, which then samples none of them and collects what it would have", () => {
    const ahead = forestCellsWith(fakeTree, 503, -217, 120);
    const seeded = createBandCollector(1, fakeTree);
    expect(finish(seeded.seedSlices(ahead))).toBe(ahead.has.length);
    const bands = seeded.collect(503, -217, 120);
    expect(seeded.sampled).toBe(0);
    // A step into the next cell samples only the disc's leading edge.
    seeded.collect(503 + TREE_CELL, -217, 120);
    expect(seeded.sampled).toBeGreaterThan(0);
    expect(seeded.sampled).toBeLessThan(2000);
    const plain = createBandCollector(1, fakeTree);
    expect(bands).toEqual(plain.collect(503, -217, 120));
  });

  it("leave a cell the collector already remembers as it is", () => {
    const ahead = forestCellsWith(fakeTree, 0, 0, 120);
    const collector = createBandCollector(1, fakeTree);
    collector.collect(0, 0, 120);
    expect(finish(collector.seedSlices(ahead))).toBe(0);
  });

});

describe("the clutter's first answer round a session's start, made ahead", () => {
  it("asks every class's window at the tier's reach, a strip a class", () => {
    const strips = clutterStripsAt(120.5, -33, "medium");
    expect(strips.length).toBe(CLUTTER_CLASS_COUNT * CLUTTER_STRIP_INTS);
    for (let cls = 0; cls < CLUTTER_CLASS_COUNT; cls++) {
      const w = clutterWindowAt(cls, 120.5, -33, clutterReachFor("medium"));
      expect([...strips.subarray(cls * CLUTTER_STRIP_INTS, (cls + 1) * CLUTTER_STRIP_INTS)]).toEqual([cls, w.x0, w.x1, w.z0, w.z1]);
    }
  });

});

describe("the forest's cells made on another thread, checked before they are trusted", () => {
  it("are the real terrain's trees, to the bit: what the worker makes is what the page's collector finds", () => {
    // The engine's own terrain, as the world's worker and the page both register it.
    const ahead = forestCellsAt(1, 40, 40, 120);
    expect(cellsAgree(ahead, (cx, cz) => treeInCell(1, cx, cz), ahead.has.length)).toBe(true);
    const seeded = createBandCollector(1);
    finish(seeded.seedSlices(ahead));
    const bands = seeded.collect(40, 40, 120);
    expect(seeded.sampled).toBe(0);
    expect(bands).toEqual(createBandCollector(1).collect(40, 40, 120));
  });

  it("agree where a few cells sampled again are the same, and not where one tree differs by a bit or a cell's holding does", () => {
    const ahead = forestCellsWith(fakeTree, 0, 0, 120);
    expect(cellsAgree(ahead, fakeTree)).toBe(true);
    // One tree's x moved by the least step: found where the check samples that cell.
    const first = ahead.has.indexOf(1);
    expect(first).toBe(0);
    const moved = { ...ahead, trees: ahead.trees.slice() };
    moved.trees[0] = moved.trees[0]! + Number.EPSILON * Math.max(1, Math.abs(moved.trees[0]!));
    expect(cellsAgree(moved, fakeTree)).toBe(false);
    // A sampler that finds another forest.
    expect(cellsAgree(ahead, (cx, cz) => fakeTree(cx + 1, cz))).toBe(false);
    // Arrays that do not fit each other.
    expect(cellsAgree({ ...ahead, trees: ahead.trees.subarray(0, ahead.trees.length - TREE_WIRE_VALUES) }, fakeTree)).toBe(false);
    expect(cellsAgree({ ...ahead, cells: ahead.cells.subarray(2) }, fakeTree)).toBe(false);
  });

  it("are checked with a few dozen samples, not all of them", () => {
    const ahead = forestCellsWith(fakeTree, 0, 0, 120);
    let calls = 0;
    cellsAgree(ahead, (cx, cz) => {
      calls++;
      return fakeTree(cx, cz);
    });
    expect(calls).toBeGreaterThanOrEqual(CELLS_CHECKED);
    expect(calls).toBeLessThanOrEqual(CELLS_CHECKED + 1);
  });
});

describe("the worker's server of the scenery round a start", () => {
  const VARIANT = activeTerrainVariantName();
  const request = (id: number, extra: Partial<WorldSceneryRequest> = {}): WorldSceneryRequest => ({ id, kind: "scenery", seed: 1, variant: VARIANT, tier: "low", x: 40, z: 40, ...extra });

  function serve(madeFor: () => { seed: number; variant: string } | null = () => ({ seed: 1, variant: VARIANT })) {
    const posted: { reply: WorldPrepReply; transfer: ArrayBuffer[] }[] = [];
    let clock = 0;
    // Each look at the clock moves it a millisecond: a step works a few looks, then gives the worker back.
    const server = createSceneryServer((reply, transfer) => posted.push({ reply, transfer }), madeFor, () => clock++);
    return { server, posted };
  }

  it("works a step at a time, giving the worker back between, and posts the scenery after its last, its buffers transferred", () => {
    const { server, posted } = serve();
    server.ask(request(5));
    expect(server.working).toBe(true);
    let steps = 0;
    while (posted.length === 0 && server.step()) steps++;
    expect(steps).toBeGreaterThan(10);
    expect(server.working).toBe(false);
    expect(server.step()).toBe(false);
    const { reply, transfer } = posted[0]!;
    expect(reply.kind).toBe("scenery");
    const scenery = (reply as Extract<WorldPrepReply, { kind: "scenery" }>).scenery as PreparedScenery;
    expect(scenery.start).toEqual({ x: 40, z: 40 });
    expect(scenery.forest).toEqual(forestCellsAt(1, 40, 40, nearRadiusFor("low")));
    expect(transfer).toEqual(sceneryTransfer(scenery));
    // The clutter: every class's window, each cell's own instance.
    expect(scenery.clutter!.strips).toEqual(clutterStripsAt(40, 40, "low"));
    const { answer } = scenery.clutter!;
    for (let i = 0; i < answer.cells.length / 3; i += 97) {
      expect(instanceAt(answer, i)).toEqual(clutterInCell(1, answer.cells[i * 3]!, answer.cells[i * 3 + 1]!, answer.cells[i * 3 + 2]!));
    }
  }, timeLimit(20_000));

  it("drops a request stopped, served or queued, and posts nothing for it", () => {
    const { server, posted } = serve();
    server.ask(request(1));
    server.ask(request(2));
    server.step();
    server.stop(1);
    server.stop(2);
    expect(server.working).toBe(false);
    expect(server.step()).toBe(false);
    expect(posted).toEqual([]);
  });

  it("fails a request for a world the worker has not made, and serves the next", () => {
    const { server, posted } = serve(() => null);
    server.ask(request(3));
    expect(server.step()).toBe(true);
    expect(posted[0]!.reply).toMatchObject({ id: 3, kind: "failed" });
    expect(server.working).toBe(false);
  });
});

describe("the scenery made ahead, asked and taken", () => {
  it("is a request of its own after the scene, served when the worker has nothing else, and taken before the first lists if it is in", () => {
    expect(sourceText("game/worldAhead.ts")).toContain("made: minted ? prep.scene(tier) : withScenery(prep, tier)");
    const work = sourceText("game/worldWork.ts");
    expect(work).toContain("      if (order.step() || scenery.step()) next();");
    expect(work).not.toContain("prepareScenery(");
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("        ahead: fittingScenery(prepared, forest.seed)?.then((made) => made?.forest ?? null) ?? null,");
    expect(renderer).toContain("        ahead: fittingScenery(prepared, forest.seed)?.then((made) => made?.clutter ?? null) ?? null,");
    // Not held past the forest's and the clutter's making by the scene the renderer keeps.
    expect(renderer).toContain("      if (prepared !== null) delete prepared.sceneryAhead;");
    expect(renderer.indexOf("delete prepared.sceneryAhead")).toBeGreaterThan(renderer.indexOf("made?.clutter ?? null"));
    const forest = sourceText("game/lite/forestMeshes.ts");
    expect(forest).toContain('        if (!collector.agrees(ahead)) readyMarks.used("forestBandsRejected");\n        else if ((yield* collector.seedSlices(ahead)) > 0) readyMarks.used("forestBands");');
    const clutter = sourceText("game/lite/clutterMeshes.ts");
    expect(clutter).toContain('if (ahead !== null && (yield* made.take(ahead.strips, ahead.answer, x, z))) readyMarks.used("clutter");');
  });
});
