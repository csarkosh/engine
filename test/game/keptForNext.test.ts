import { describe, expect, it } from "vitest";
import { createKeptForNext, keepRefused } from "../../src/game/keptForNext.js";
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
    // A session that starts stops the keeping and is numbered; its own ready lets go of what was kept for it.
    expect(shell).toContain("    keptSession = KEPT_FOR_NEXT.sessionStarts();");
    expect(shell).toContain("    const keptFor = keptSession;\n    const letKeptGo = (): void => KEPT_FOR_NEXT.sessionReady(keptFor);\n    void handle.ready.then(letKeptGo, letKeptGo);");
    // The ask is refused by the one rule.
    expect(shell).toContain("    const refused = keepRefused({");
  });

  it("lets go of what was kept at the ready of the session that took it, never at a late ready of the one that kept it", () => {
    const kept = createKeptForNext();
    const cold = kept.sessionStarts();
    kept.keep(true);
    kept.put("impostor", "high", "a", pictures, 32);
    // The cold open is ready: it asked to keep, so nothing goes.
    kept.sessionReady(cold);
    expect(kept.size).toBe(1);
    const drive = kept.sessionStarts();
    expect(drive).toBe(cold + 1);
    // The cold open's ready comes late, after the drive in started: nothing goes.
    kept.sessionReady(cold);
    expect(kept.get("impostor", "high", "a")).toBe(pictures);
    // The drive in, which took them and did not ask to keep, is ready: they go.
    kept.sessionReady(drive);
    expect(kept.size).toBe(0);
  });

  it("keeps what a session asked to keep for the one after it, past its own ready", () => {
    const kept = createKeptForNext();
    kept.sessionStarts();
    kept.keep(true);
    kept.put("rockCut", "medium", "r", [[], []], 10);
    const next = kept.sessionStarts();
    // The next asks to keep for the one after it: its ready lets nothing go.
    kept.keep(true);
    kept.sessionReady(next);
    expect(kept.size).toBe(1);
  });
});

describe("the shell's refusal of an ask to keep", () => {
  const fine = { sessionAddress: true, touch: false, canPlay: true, follower: false };
  it("takes an ask on a session's address, on a device that is not touch, that can play, from no follower", () => {
    expect(keepRefused(fine)).toBe(false);
  });
  it("refuses it off a session's address, on a touch device, under a verdict that is not \"can\" and for a follower", () => {
    expect(keepRefused({ ...fine, sessionAddress: false })).toBe(true);
    expect(keepRefused({ ...fine, touch: true })).toBe(true);
    expect(keepRefused({ ...fine, canPlay: false })).toBe(true);
    expect(keepRefused({ ...fine, follower: true })).toBe(true);
  });
});
