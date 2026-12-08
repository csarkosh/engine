import { describe, expect, it } from "vitest";
import { sourceText } from "../../helpers/source.js";

/**
 * Lite builds every renderable of a scene again, with its pipelines and its
 * bind groups, when a mesh in a new material joins the scene, and records
 * the frame's passes again. A card that joined as its own bake landed did
 * that once a bake: seven times a forest.
 */
describe("the billboards' cards joining the scene on Babylon Lite", () => {
  const source = sourceText("game/lite/forestMeshes.ts");
  const bake = source.slice(source.indexOf("async function bakeBillboard("), source.indexOf("  function dress("));

  it("are not made by a bake as it lands: the bake keeps its pictures for the step that makes every card", () => {
    expect(bake.length).toBeGreaterThan(500);
    expect(bake).not.toMatch(/\bdress\(/);
    expect(bake).not.toContain("fillBillboard(");
    expect(bake).toContain("landedCards.push({ board, slot, albedo: fields.albedo, normal: fields.normal });");
  });

  it("are made together once the last bake has settled, whether it landed or failed, and the models are adopted", () => {
    // Counted where a bake is asked for and where it ends, on every path out of it.
    expect(source).toContain("    baking++;\n    bakes.push(bakeBillboard(made, slot, box, pose, meshes));");
    expect(bake).toMatch(/finally \{[^}]*baking--;\s*if \(baking === 0 && adopted\) dressLanded\(\);/);
    // Bakes that all settled before the models were adopted are made as the adoption ends.
    expect(source).toContain("    adopted = true;\n    // Every bake is asked for by now: cards whose bakes all settled first are made here.\n    if (baking === 0) dressLanded();");
    // One place makes a card, and a forest that has gone or lost its device makes none.
    expect(source.match(/\bdress\(card\.board, card\.slot/g)).toHaveLength(1);
    expect(source.match(/\bdress\(board, /g)).toBeNull();
    expect(source).toContain("    const cards = landedCards.splice(0);\n    if (disposed || abandoned) return;");
  });

  it("say `ready` only once they are made, and keep the time their own bake took", () => {
    expect(bake).toContain("board.bake.ms = performance.now() - board.startedAt;");
    expect(bake).not.toContain('board.bake.state = "ready"');
    expect(source).toContain('      card.board.bake.state = "ready";');
  });

  it("count the bakes still to settle as `baking()`, which is 0 once every one has settled", () => {
    expect(source).toContain("    baking() {\n      return Math.max(0, baking);\n    },");
  });

  it("are made from the pictures a session before kept, where there are some, with no bake, in the same step as the rest", () => {
    const kept = bake.slice(bake.indexOf("if (kept !== undefined) {"), bake.indexOf("      return;\n    }") + 20);
    expect(kept).toContain("landedCards.push({ board, slot, albedo: kept.albedo, normal: kept.normal });");
    expect(kept).toContain("baking--;\n      if (baking === 0 && adopted) dressLanded();\n      return;");
    expect(kept).not.toContain("baker.");
    // Looked for before anything of the bake is made, and kept only once its fields are made.
    expect(bake.indexOf("KEPT_FOR_NEXT.get")).toBeLessThan(bake.indexOf("impostorBakeFrame("));
    expect(bake.indexOf("KEPT_FOR_NEXT.put")).toBeGreaterThan(bake.indexOf("fieldMaker.fields("));
  });

  it("say their first lists are handed over at the first rebuild's hand-over, or at once where none can come", () => {
    expect(source).toContain("    for (const show of shows) show();\n    listed();");
    // A load that failed, an abandon and a dispose let go of whoever waits.
    expect(source).toContain("    waiting = 0;\n    // No lists will come: whoever waits for the first is not held.\n    listed();");
    expect(source).toContain("      abandoned = true;\n      listed();");
    expect(source).toContain("      disposed = true;\n      listed();");
    // A rebuild that threw lets go of them too (`RebuildOptions.thrown`, its behaviour in rebuildJobs.test.ts).
    expect(source).toContain("    thrown: () => listed(),\n");
  });
});

describe("the ground clutter's first lists", () => {
  const source = sourceText("game/lite/clutterMeshes.ts");
  it("are told handed over once a rebuild's lists are shown and the culled ones have had their cut, or at once where none can come", () => {
    expect(source).toContain("    for (const bucket of made.all) if (!bucket.list.culled) show(bucket);\n    // The first lists are in once the culled ones have had their cut too (`cull`, the next frame's).\n    cutOwed = true;");
    expect(source).toContain("      lists.cut(pose, show);\n      if (cutOwed) {\n        cutOwed = false;\n        listed();\n      }");
    expect(source).toContain("    waiting = 0;\n    // No lists will come: whoever waits for the first is not held.\n    listed();");
    expect(source).toContain("      disposed = true;\n      listed();");
    expect(source).toContain("    thrown: () => listed(),\n");
  });
});

