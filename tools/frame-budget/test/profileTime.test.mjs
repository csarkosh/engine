import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NATIVE, decodeMappings, functionAt, functionTable, originalPosition, profileTimes, readSourceMap } from "../lib/profileTime.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "profile-time.mjs");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A base64 VLQ, to make a map by hand. */
function vlq(n) {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = "";
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
}
/** `mappings` from lines of absolute [column, source, line, sourceColumn] segments. */
function encode(lines) {
  let source = 0;
  let line = 0;
  let sourceColumn = 0;
  return lines
    .map((segments) => {
      let column = 0;
      return segments
        .map(([c, s, l, sc]) => {
          const text = [c - column, s - source, l - line, sc - sourceColumn].map(vlq).join("");
          [column, source, line, sourceColumn] = [c, s, l, sc];
          return text;
        })
        .join(",");
    })
    .join(";");
}

const SOURCE = `export function outer() {
  inner();
}
const inner = (x: number): void => {
  leaf();
};
export async function* gen() {}
function leaf() {
}
`;

describe("decodeMappings", () => {
  it("decodes the specification's small cases", () => {
    expect(decodeMappings("AAAA;AACA")).toEqual([[[0, 0, 0, 0]], [[0, 0, 1, 0]]]);
    expect(decodeMappings("AAAA,CAAC")).toEqual([[[0, 0, 0, 0], [1, 0, 0, 1]]]);
    expect(decodeMappings("A,C;;")).toEqual([[[0], [1]], [], []]);
  });

  it("round-trips segments, going backwards and over a thousand columns", () => {
    const lines = [[[0, 0, 0, 0], [1500, 1, 40, 7], [1600, 0, 3, 2]], [], [[4, 2, 100000, 90000], [9, 0, 0, 0]]];
    expect(decodeMappings(encode(lines))).toEqual(lines);
  });

  it("refuses a character that is not base64", () => {
    expect(() => decodeMappings("AA!A")).toThrow(/base64/);
  });
});

describe("originalPosition", () => {
  const map = readSourceMap({ sources: ["../../src/a.ts", "../../src/b.ts"], mappings: `${encode([[[0, 0, 0, 0], [100, 1, 3, 0], [200, 0, 6, 0]]])};${vlq(50)}` });

  it("takes the last segment at or before the column, the line 1-based", () => {
    expect(originalPosition(map, 0, 0)).toEqual({ source: "../../src/a.ts", line: 1 });
    expect(originalPosition(map, 0, 99)).toEqual({ source: "../../src/a.ts", line: 1 });
    expect(originalPosition(map, 0, 100)).toEqual({ source: "../../src/b.ts", line: 4 });
    expect(originalPosition(map, 0, 5000)).toEqual({ source: "../../src/a.ts", line: 7 });
  });

  it("says nothing where the map has no source, or no segment, or no line", () => {
    expect(originalPosition(map, 1, 60)).toBeNull();
    expect(originalPosition(map, 1, 10)).toBeNull();
    expect(originalPosition(map, 7, 0)).toBeNull();
  });
});

describe("functionTable and functionAt", () => {
  const table = functionTable(SOURCE);

  it("finds function declarations, async and generator ones, and const arrows", () => {
    expect(table).toEqual([[1, "outer"], [4, "inner"], [7, "gen"], [8, "leaf"]]);
  });

  it("takes the nearest declaration at or above the line, (top) above them all", () => {
    expect(functionAt(table, 1)).toBe("outer");
    expect(functionAt(table, 3)).toBe("outer");
    expect(functionAt(table, 5)).toBe("inner");
    expect(functionAt(table, 9)).toBe("leaf");
    expect(functionAt([[5, "late"]], 2)).toBe("(top)");
  });
});

/** A profile of root -> [idle, outer -> inner -> leaf], and the names its nodes resolve to. */
const profile = {
  nodes: [
    { id: 1, callFrame: { functionName: "(root)", url: "" }, children: [2, 3] },
    { id: 2, callFrame: { functionName: "(idle)", url: "" } },
    { id: 3, callFrame: { functionName: "o", url: "https://x.test/assets/index-1.js", lineNumber: 0, columnNumber: 5 }, children: [4] },
    { id: 4, callFrame: { functionName: "i", url: "https://x.test/assets/index-1.js", lineNumber: 0, columnNumber: 150 }, children: [5] },
    { id: 5, callFrame: { functionName: "l", url: "https://x.test/assets/index-1.js", lineNumber: 0, columnNumber: 210 } },
  ],
  samples: [3, 4, 5, 5, 2],
  timeDeltas: [1000, 2000, 3000, 4000, 5000],
};

describe("profileTimes", () => {
  const names = { 3: "outer", 4: "inner", 5: "leaf" };
  const times = profileTimes(profile, (node) => names[node.id] ?? null);

  it("splits total into idle and busy", () => {
    expect([times.total, times.idle, times.busy]).toEqual([15000, 5000, 10000]);
  });

  it("counts a sample once for each named function on its stack, inclusive, and once to its own, self", () => {
    expect(Object.fromEntries(times.inclusive)).toEqual({ outer: 10000, inner: 9000, leaf: 7000 });
    expect(Object.fromEntries(times.self)).toEqual({ outer: 1000, inner: 2000, leaf: 7000 });
  });

  it("tells busy time with no source file, with no script and under no declaration from the named", () => {
    const by = { 3: "outer", 4: null, 5: "(top)", 1: NATIVE };
    const mixed = { ...profile, samples: [3, 4, 5, 1, 2], timeDeltas: [1000, 2000, 3000, 4000, 5000] };
    const t = profileTimes(mixed, (node) => by[node.id] ?? null);
    expect([t.busy, t.unresolved, t.unnamed, t.native]).toEqual([10000, 2000, 3000, 4000]);
    expect(t.inclusive.has(NATIVE)).toBe(false);
    expect(t.inclusive.get("outer")).toBe(6000);
  });

  it("counts a function recurring on a stack once", () => {
    const again = profileTimes(profile, () => "same");
    expect(again.inclusive.get("same")).toBe(10000);
    expect(again.self.get("same")).toBe(10000);
  });
});

describe("profile-time.mjs", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "profile-time-"));
    mkdirSync(join(dir, "maps"));
    mkdirSync(join(dir, "sources", "pkg", "src", "sim"), { recursive: true });
    writeFileSync(join(dir, "sources", "pkg", "src", "sim", "a.ts"), SOURCE);
    const mappings = encode([[[0, 0, 0, 0], [100, 0, 3, 0], [200, 0, 7, 0]]]);
    writeFileSync(join(dir, "maps", "index-1.js.map"), JSON.stringify({ version: 3, sources: ["../../src/sim/a.ts"], mappings }));
    writeFileSync(join(dir, "p.cpuprofile"), JSON.stringify(profile));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (...extra) => spawnSync(process.execPath, [SCRIPT, join(dir, "p.cpuprofile"), "--maps", join(dir, "maps"), "--sources", join(dir, "sources"), ...extra], { encoding: "utf8" });

  it("prints the named functions' inclusive seconds and share of busy, biggest first", () => {
    const r = run("--functions", "leaf,outer,inner,absent");
    expect(r.status).toBe(0);
    const lines = r.stdout.trim().split("\n");
    expect(lines[0]).toBe("profile 0.0 s, idle 0.0 s, busy 0.0 s");
    expect(lines[1]).toMatch(/^ {3}0\.01 s 100\.0% of busy {2}outer \(self 0\.00 s\)$/);
    const text = r.stdout;
    for (const name of ["outer", "inner", "leaf"]) expect(text).toMatch(new RegExp(`${name} \\(self`));
    expect(text).toMatch(/absent \(self 0\.00 s\) never seen/);
    expect(text).toContain("in frames whose source file was not found");
    expect(text).toContain("in frames with no script");
    expect(text).toContain("in files found, under no named function");
  }, 30000);

  it("finds a source named under node_modules in a second root, whatever the layout", () => {
    mkdirSync(join(dir, "engine", "src", "sim"), { recursive: true });
    writeFileSync(join(dir, "engine", "src", "sim", "a.ts"), SOURCE);
    writeFileSync(join(dir, "maps", "index-1.js.map"), JSON.stringify({ version: 3, sources: ["../../node_modules/@csarkosh/engine/src/sim/a.ts"], mappings: encode([[[0, 0, 0, 0], [100, 0, 3, 0], [200, 0, 7, 0]]]) }));
    mkdirSync(join(dir, "empty-game"), { recursive: true });
    const r = spawnSync(process.execPath, [SCRIPT, join(dir, "p.cpuprofile"), "--maps", join(dir, "maps"), "--sources", join(dir, "empty-game"), "--sources", join(dir, "engine"), "--functions", "leaf", "--json"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).functions.leaf.seen).toBe(true);
  }, 30000);

  describe("two roots with a file of the same tail", () => {
    // The game has its own src/sim/a.ts, the engine another: the engine's functions are outer, inner, leaf.
    const GAME_SOURCE = "function gameFn1() {}\nfunction gameFn2() {}\nfunction gameFn3() {}\nfunction gameFn4() {}\nfunction gameFn5() {}\nfunction gameFn6() {}\nfunction gameFn7() {}\nfunction gameFn8() {}\n";
    const both = (source, ...extra) => {
      mkdirSync(join(dir, "game", "src", "sim"), { recursive: true });
      mkdirSync(join(dir, "engine", "src", "sim"), { recursive: true });
      writeFileSync(join(dir, "game", "src", "sim", "a.ts"), GAME_SOURCE);
      writeFileSync(join(dir, "engine", "src", "sim", "a.ts"), SOURCE);
      writeFileSync(join(dir, "maps", "index-1.js.map"), JSON.stringify({ version: 3, sources: [source], mappings: encode([[[0, 0, 0, 0], [100, 0, 3, 0], [200, 0, 7, 0]]]) }));
      return spawnSync(process.execPath, [SCRIPT, join(dir, "p.cpuprofile"), "--maps", join(dir, "maps"), "--sources", join(dir, "game"), "--sources", join(dir, "engine"), "--functions", "outer,inner,leaf,gameFn4", "--json", ...extra], { encoding: "utf8" });
    };

    it("sends a node_modules path to the root whose own name matches, not the first root's file", () => {
      const r = both("../../node_modules/@csarkosh/engine/src/sim/a.ts");
      expect(r.status).toBe(0);
      const json = JSON.parse(r.stdout);
      expect(json.functions.leaf.seen).toBe(true);
      expect(json.functions.inner.seen).toBe(true);
      expect(json.functions.gameFn4.seen).toBe(false);
    }, 30000);

    it("does the same for a sibling checkout named in a relative path", () => {
      const json = JSON.parse(both("../engine/src/sim/a.ts").stdout);
      expect(json.functions.leaf.seen).toBe(true);
      expect(json.functions.gameFn4.seen).toBe(false);
    }, 30000);

    it("does not guess when the path fits both equally: counted as not found, named as ambiguous", () => {
      const r = both("../../src/sim/a.ts");
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("ambiguous");
      expect(r.stderr).toContain(join(dir, "game", "src", "sim", "a.ts"));
      expect(r.stderr).toContain(join(dir, "engine", "src", "sim", "a.ts"));
      const json = JSON.parse(r.stdout);
      expect(json.functions.leaf.seen).toBe(false);
      expect(json.functions.gameFn4.seen).toBe(false);
      expect(json.unresolved).toBeGreaterThan(0);
    }, 30000);
  });

  it("warns on stderr, naming sources not found, and exits 2 when most busy time has no source file", () => {
    writeFileSync(join(dir, "maps", "index-1.js.map"), JSON.stringify({ version: 3, sources: ["../../src/gone/x.ts"], mappings: encode([[[0, 0, 0, 0]]]) }));
    const r = run("--functions", "outer");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("warning: 100% of the busy time");
    expect(r.stderr).toContain("src/gone/x.ts");
    expect(r.stdout).toMatch(/100\.0% of busy {2}in frames whose source file was not found/);
    expect(r.stdout).toMatch(/outer \(self 0\.00 s\) never seen/);
    expect(run("--functions", "outer", "--allow-unresolved").status).toBe(0);
  }, 30000);

  it("prints JSON in seconds", () => {
    const r = run("--functions", "outer,inner,leaf,absent", "--json");
    const json = JSON.parse(r.stdout);
    expect(json.total).toBeCloseTo(0.015, 9);
    expect(json.idle).toBeCloseTo(0.005, 9);
    expect(json.busy).toBeCloseTo(0.01, 9);
    expect(json.functions.outer).toMatchObject({ inclusive: 0.01, share: 1, seen: true });
    expect(json.functions.outer.self).toBeCloseTo(0.001, 9);
    expect(json.functions.inner.inclusive).toBeCloseTo(0.009, 9);
    expect(json.functions.leaf.share).toBeCloseTo(0.7, 9);
    expect(json.functions.absent).toEqual({ inclusive: 0, self: 0, share: 0, seen: false });
    expect(json).toMatchObject({ unresolved: 0, unnamed: 0 });
  });

  it("asks for what it needs", () => {
    const r = spawnSync(process.execPath, [SCRIPT, join(dir, "p.cpuprofile")], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("usage");
  }, 30000);
});
