import { describe, expect, it } from "vitest";
import { createKeptForNext } from "../../src/game/keptForNext.js";
import { sourceText } from "../helpers/source.js";

const pictures = { albedo: new Uint8Array(16), normal: new Uint8Array(16) };

describe("what a session makes, kept for the next one", () => {
  it("keeps nothing unless asked, and hands back what it keeps by kind, tier and key", () => {
    const kept = createKeptForNext();
    kept.put("impostor", "high", "forest_impostor_giant_0", pictures, 32);
    expect(kept.size).toBe(0);
    kept.keep(true);
    kept.put("impostor", "high", "forest_impostor_giant_0", pictures, 32);
    expect(kept.get("impostor", "high", "forest_impostor_giant_0")).toBe(pictures);
    // Another kind, key or tier misses.
    expect(kept.get("rockCut", "high", "forest_impostor_giant_0")).toBeUndefined();
    expect(kept.get("impostor", "high", "forest_impostor_snag")).toBeUndefined();
    expect(kept.get("impostor", "medium", "forest_impostor_giant_0")).toBeUndefined();
    expect(kept.bytes()).toBe(32);
  });

  it("keeps nothing on the low tier", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    kept.put("rockCut", "low", "rock", [[], []], 100);
    expect(kept.size).toBe(0);
  });

  it("holds one tier at a time: a thing put at another tier lets the rest go", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    kept.put("impostor", "high", "a", pictures, 32);
    kept.put("rockCut", "high", "b", [[], []], 8);
    kept.put("impostor", "medium", "a", pictures, 32);
    expect(kept.size).toBe(1);
    expect(kept.bytes()).toBe(32);
    expect(kept.get("rockCut", "high", "b")).toBeUndefined();
    expect(kept.get("impostor", "medium", "a")).toBe(pictures);
  });

  it("counts a key put again once", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    kept.put("impostor", "high", "a", pictures, 32);
    kept.put("impostor", "high", "a", pictures, 40);
    expect(kept.bytes()).toBe(40);
    expect(kept.size).toBe(1);
  });

  it("stops keeping as a session starts, which still reads what was kept; off lets it go", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    kept.put("impostor", "high", "a", pictures, 32);
    kept.sessionStarts();
    expect(kept.keeping()).toBe(false);
    expect(kept.get("impostor", "high", "a")).toBe(pictures);
    // What the new session makes is not kept until it asks.
    kept.put("impostor", "high", "b", pictures, 32);
    expect(kept.get("impostor", "high", "b")).toBeUndefined();
    kept.keep(false);
    expect(kept.size).toBe(0);
    expect(kept.bytes()).toBe(0);
    expect(kept.get("impostor", "high", "a")).toBeUndefined();
  });

  it("is used by the forest's billboards and the clutter's rock cuts, and let go by the shell where the rules say", () => {
    const forest = sourceText("game/lite/forestMeshes.ts");
    expect(forest).toContain('const kept = KEPT_FOR_NEXT.get<BakedPictures>("impostor", options.tier, name);');
    expect(forest).toContain('KEPT_FOR_NEXT.put("impostor", options.tier, name, { albedo: fields.albedo, normal: fields.normal } satisfies BakedPictures, fields.albedo.byteLength + fields.normal.byteLength);');
    expect(forest).toContain('readyMarks.used("impostors");');
    const clutter = sourceText("game/lite/clutterMeshes.ts");
    expect(clutter).toContain('const kept = KEPT_FOR_NEXT.get<[Geometry[], Geometry[]]>("rockCut", options.tier, key);');
    expect(clutter).toContain('KEPT_FOR_NEXT.put("rockCut", options.tier, key, levels, geometryBytes(levels));');
    expect(clutter).toContain('readyMarks.used("rockCuts");');
    const shell = sourceText("shell.ts");
    // Let go on the landing page (both of its renders), a withdrawn ask, an asked off, a visitor turned away.
    expect(shell.split("KEPT_FOR_NEXT.keep(false);").length - 1).toBe(5);
    expect(shell).toContain("    if (next.play) return;\n    ahead.dispose();\n    KEPT_FOR_NEXT.keep(false);");
    // A session that starts stops the keeping, and lets go of what was kept for it once it is ready, unless it asked.
    expect(shell).toContain("    KEPT_FOR_NEXT.sessionStarts();");
    expect(shell).toContain("      if (!KEPT_FOR_NEXT.keeping()) KEPT_FOR_NEXT.drop();");
    // Refused off a session's address, on a touch device, for a follower and for a visitor who cannot play.
    expect(shell).toContain('    if (parseRoute(location.pathname).kind !== "game" || side.landingUp() || touch) return false;');
  });
});
