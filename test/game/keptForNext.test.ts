import { describe, expect, it } from "vitest";
import { KEPT_BUDGET, KEPT_BUDGET_LEAN, createKeptForNext, keepRefusal, keepRefused, keptBudget, keptRow } from "../../src/game/keptForNext.js";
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

  it("keeps on the low tier, under the smaller budget", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    kept.put("rockCut", "low", "rock", [[], []], 100);
    expect(kept.size).toBe(1);
    expect(kept.get("rockCut", "low", "rock")).toEqual([[], []]);
    // Over the low tier's budget, a cut is not kept.
    kept.put("rockCut", "low", "huge", [[], []], KEPT_BUDGET_LEAN);
    expect(kept.get("rockCut", "low", "huge")).toBeUndefined();
    expect(kept.bytes()).toBe(100);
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
    // The ask is refused by the one rule, the refusal told to the keep; a touch device is granted it with the smaller budget.
    expect(shell).toContain("    const refused = keepRefusal({");
    expect(shell).toContain("      memoryGb: (navigator as { deviceMemory?: number }).deviceMemory,\n    });\n    if (refused !== null) {\n      KEPT_FOR_NEXT.refused(refused);\n      return false;\n    }\n    KEPT_FOR_NEXT.keep(true, touch);");
    // The ready row says what the session used of what was kept for it.
    expect(shell).toContain("          ...keptRow(KEPT_FOR_NEXT.used()),");
    // The skinned models' clip tables and the model files.
    const skinned = sourceText("game/lite/skinnedModels.ts");
    expect(skinned).toContain('const keptTable = KEPT_FOR_NEXT.get<readonly PreparedVatBakeResult[]>("clipTable", null, tableKey);');
    expect(skinned).toContain('KEPT_FOR_NEXT.put("clipTable", null, tableKey, prepared, preparedBytes(prepared));');
    expect(skinned).toContain('readyMarksNow().used("clipTables");');
    expect(skinned).toContain("const file = await keptModelFile(url, () => fetchRetried(");
    const models = sourceText("game/lite/forestModels.ts");
    expect(models).toContain('const kept = KEPT_FOR_NEXT.get<ArrayBuffer>("modelFile", null, url);');
    expect(models).toContain('KEPT_FOR_NEXT.put("modelFile", null, url, file, file.byteLength);');
    expect(models).toContain('readyMarksNow().used("modelFiles");');
    expect(models).toContain("const file = await keptModelFile(url, () => fetchedOrAhead(");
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
  const fine = { sessionAddress: true, canPlay: true, follower: false, memoryGb: 8 };
  it("grants an ask on a session's address, that can play, from no follower, on a device of 4 GB or more or that says nothing of it", () => {
    expect(keepRefused(fine)).toBe(false);
    expect(keepRefusal(fine)).toBeNull();
    expect(keepRefusal({ ...fine, memoryGb: 4 })).toBeNull();
    expect(keepRefusal({ ...fine, memoryGb: undefined })).toBeNull();
  });
  it("refuses it off a session's address, under a verdict that is not \"can\", for a follower, and under 4 GB", () => {
    expect(keepRefusal({ ...fine, sessionAddress: false })).toBe("refused");
    expect(keepRefusal({ ...fine, canPlay: false })).toBe("refused");
    expect(keepRefusal({ ...fine, follower: true })).toBe("refused");
    expect(keepRefusal({ ...fine, memoryGb: 2 })).toBe("memory");
    expect(keepRefused({ ...fine, memoryGb: 2 })).toBe(true);
    // A device too small and off an address is refused for the address.
    expect(keepRefusal({ ...fine, sessionAddress: false, memoryGb: 2 })).toBe("refused");
  });
});

describe("the keep's budget", () => {
  it("is 160 MiB on the low tier or a touch device and 320 MiB elsewhere", () => {
    expect(KEPT_BUDGET_LEAN).toBe(160 * 1024 * 1024);
    expect(KEPT_BUDGET).toBe(320 * 1024 * 1024);
    expect(keptBudget("low", false)).toBe(KEPT_BUDGET_LEAN);
    expect(keptBudget("high", true)).toBe(KEPT_BUDGET_LEAN);
    expect(keptBudget(null, true)).toBe(KEPT_BUDGET_LEAN);
    expect(keptBudget("medium", false)).toBe(KEPT_BUDGET);
    expect(keptBudget(null, false)).toBe(KEPT_BUDGET);
  });

  it("keeps on a touch device, under the smaller budget", () => {
    const kept = createKeptForNext();
    kept.keep(true, true);
    kept.put("modelFile", null, "a.glb", new ArrayBuffer(8), 100 * 1024 * 1024);
    kept.put("modelFile", null, "b.glb", new ArrayBuffer(8), 100 * 1024 * 1024);
    expect(kept.get("modelFile", "high", "a.glb")).toBeDefined();
    expect(kept.get("modelFile", "high", "b.glb")).toBeUndefined();
  });

  it("makes room from the kinds that save less, the last put of the least saving first, and turns away what cannot fit", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    const mib = 1024 * 1024;
    kept.put("modelFile", null, "a.glb", "a", 100 * mib);
    kept.put("modelFile", null, "b.glb", "b", 100 * mib);
    kept.put("rockCut", "medium", "r", "r", 50 * mib);
    expect(kept.bytes()).toBe(250 * mib);
    // A clip table of 100 MiB: the last file put goes to make room, the first stays.
    kept.put("clipTable", null, "t", "t", 100 * mib);
    expect(kept.get("clipTable", null, "t")).toBe("t");
    expect(kept.get("modelFile", null, "b.glb")).toBeUndefined();
    expect(kept.get("modelFile", null, "a.glb")).toBe("a");
    expect(kept.bytes()).toBe(250 * mib);
    // A file that would need a thing saving more to go is turned away.
    kept.put("modelFile", null, "c.glb", "c", 100 * mib);
    expect(kept.get("modelFile", null, "c.glb")).toBeUndefined();
    // A billboard of 250 MiB cannot fit even with every file and cut gone: nothing is let go of for it.
    kept.put("impostor", "medium", "giant", "g", 250 * mib);
    expect(kept.get("impostor", "medium", "giant")).toBeUndefined();
    expect(kept.bytes()).toBe(250 * mib);
    // The low tier's smaller budget: a cut at low lets the medium cut go, then the files make room.
    kept.put("rockCut", "low", "s", "s", 10 * mib);
    expect(kept.get("rockCut", "medium", "r")).toBeUndefined();
    expect(kept.get("modelFile", null, "a.glb")).toBeUndefined();
    expect(kept.bytes()).toBe(110 * mib);
  });

  it("keeps the things of no tier when one of a new tier is put, and reads them at any tier", () => {
    const kept = createKeptForNext();
    kept.keep(true);
    kept.put("clipTable", null, "t", "t", 8);
    kept.put("impostor", "high", "a", pictures, 32);
    kept.put("impostor", "medium", "a", pictures, 32);
    expect(kept.get("clipTable", "low", "t")).toBe("t");
    expect(kept.get("clipTable", null, "t")).toBe("t");
    expect(kept.get("impostor", "high", "a")).toBeUndefined();
    expect(kept.bytes()).toBe(40);
    // A thing of a tier is never read with no tier.
    expect(kept.get("impostor", null, "a")).toBeUndefined();
  });
});

describe("what a session used of what was kept for it", () => {
  it("says the things the drive in used, once a thing, with their bytes", () => {
    const kept = createKeptForNext();
    kept.sessionStarts();
    kept.keep(true);
    kept.put("clipTable", null, "t", "t", 3 * 1024 * 1024);
    kept.put("modelFile", null, "a.glb", "a", 1024 * 1024);
    kept.put("impostor", "low", "b", pictures, 32);
    kept.sessionStarts();
    expect(kept.used()).toEqual({ hits: 0, bytes: 0, off: "missed" });
    kept.get("clipTable", null, "t");
    kept.get("clipTable", null, "t");
    kept.get("modelFile", null, "a.glb");
    kept.get("impostor", "medium", "b");
    expect(kept.used()).toEqual({ hits: 2, bytes: 4 * 1024 * 1024, off: null });
    expect(keptRow(kept.used())).toEqual({ keptHits: 2, keptMB: 4 });
    // The next session starts afresh.
    kept.sessionStarts();
    expect(kept.used().hits).toBe(0);
  });

  it("says why it used nothing: never asked, refused, too little memory, let go, nothing made", () => {
    const kept = createKeptForNext();
    kept.sessionStarts();
    expect(kept.used().off).toBe("unasked");
    kept.sessionStarts();
    expect(keptRow(kept.used())).toEqual({ keptHits: 0, keptMB: 0, keptOff: "unasked" });
    kept.refused("refused");
    kept.sessionStarts();
    expect(kept.used().off).toBe("refused");
    kept.refused("memory");
    kept.sessionStarts();
    expect(kept.used().off).toBe("memory");
    kept.keep(true);
    kept.put("clipTable", null, "t", "t", 8);
    kept.keep(false);
    kept.sessionStarts();
    expect(kept.used().off).toBe("dropped");
    kept.keep(true);
    kept.sessionStarts();
    expect(kept.used().off).toBe("empty");
  });

  it("says the budget where it turned something away, whether the session used the rest or nothing", () => {
    const kept = createKeptForNext();
    kept.keep(true, true);
    kept.put("modelFile", null, "a.glb", "a", 8);
    kept.put("modelFile", null, "huge.glb", "h", KEPT_BUDGET_LEAN);
    kept.sessionStarts();
    expect(kept.used().off).toBe("budget");
    kept.get("modelFile", null, "a.glb");
    expect(kept.used()).toEqual({ hits: 1, bytes: 8, off: "budget" });
  });

  it("lets what the drive in used go at its ready, and keeps what a session asked to keep past it", () => {
    const kept = createKeptForNext();
    kept.sessionStarts();
    kept.keep(true, true);
    kept.put("clipTable", null, "t", "t", 8);
    kept.put("rockCut", "low", "r", [[], []], 8);
    const drive = kept.sessionStarts();
    expect(kept.get("clipTable", null, "t")).toBe("t");
    kept.sessionReady(drive);
    expect(kept.size).toBe(0);
    expect(kept.used().hits).toBe(1);
  });
});
