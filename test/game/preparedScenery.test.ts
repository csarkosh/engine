import { describe, expect, it } from "vitest";
import "../../src/sim/montane.js";
import { registerOlympic } from "../../src/sim/olympic.js";
import { CLUTTER_CLASS_COUNT, CLUTTER_GRASS, CLUTTER_ROCK, clutterInCell } from "../../src/sim/clutter.js";
import { activeTerrainVariantName } from "../../src/sim/terrain.js";
import { TREE_CELL, type TreeInstance } from "../../src/sim/vegetation.js";
import { clutterReachFor, clutterWindowAt } from "../../src/game/clutterField.js";
import { CLUTTER_STRIP_INTS, instanceAt } from "../../src/game/clutterWire.js";
import { TREE_WIRE_VALUES, createBandCollector, forestCellsWith } from "../../src/game/forestField.js";
import { clutterAnswerNow, clutterStripsAt } from "../../src/game/preparedScenery.js";
import { finish } from "../../src/game/syncJobs.js";
import { sourceText } from "../helpers/source.js";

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

  it("is the worker's answer, served at once, holding each cell's own instance", () => {
    const strips = Int32Array.from([CLUTTER_GRASS, 0, 5, 0, 5, CLUTTER_ROCK, -2, 1, 3, 4]);
    const answer = clutterAnswerNow(1, activeTerrainVariantName(), strips);
    expect(answer).not.toBeNull();
    const found: string[] = [];
    for (let i = 0; i < answer!.cells.length / 3; i++) {
      const inst = instanceAt(answer!, i);
      const [cls, cx, cz] = [answer!.cells[i * 3]!, answer!.cells[i * 3 + 1]!, answer!.cells[i * 3 + 2]!];
      expect(inst).toEqual(clutterInCell(1, cls, cx, cz));
      found.push(`${cls}:${cx}:${cz}`);
    }
    const expected: string[] = [];
    for (const [cls, x0, x1, z0, z1] of [[CLUTTER_GRASS, 0, 5, 0, 5], [CLUTTER_ROCK, -2, 1, 3, 4]] as const) {
      for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) if (clutterInCell(1, cls, cx, cz) !== null) expected.push(`${cls}:${cx}:${cz}`);
    }
    expect(found).toEqual(expected);
  });

});

describe("the scenery made ahead, asked and taken", () => {
  it("is asked with the address's world only, made in the scene's reply, and taken before the first lists", () => {
    expect(sourceText("game/worldAhead.ts")).toContain("made: minted ? prep.scene(tier) : prep.scene(tier, true)");
    const work = sourceText("game/worldWork.ts");
    expect(work).toContain("const scene = request.scenery === true ? { ...made, scenery: prepareScenery(request.seed, request.variant, request.tier, made.start) } : made;");
    const renderer = sourceText("game/lite/renderer.ts");
    expect(renderer).toContain("        ahead: fittingScenery(prepared, forest.seed)?.forest ?? null,");
    expect(renderer).toContain("        ahead: fittingScenery(prepared, forest.seed)?.clutter ?? null,");
    // Not held past the forest's and the clutter's making by the scene the renderer keeps.
    expect(renderer).toContain("      if (prepared !== null) delete prepared.scenery;");
    expect(renderer.indexOf("delete prepared.scenery")).toBeGreaterThan(renderer.indexOf("fittingScenery(prepared, forest.seed)?.clutter"));
    const forest = sourceText("game/lite/forestMeshes.ts");
    expect(forest).toContain('if ((yield* collector.seedSlices(ahead)) > 0) readyMarks.used("forestBands");');
    const clutter = sourceText("game/lite/clutterMeshes.ts");
    expect(clutter).toContain('if (yield* made.take(ahead.strips, ahead.answer, x, z)) readyMarks.used("clutter");');
  });
});
