#!/usr/bin/env node
// The time a V8 `.cpuprofile` of a built game spends under named functions: inclusive (a sample
// counts once for each named function anywhere on its stack) and self, in seconds, with the share of
// the busy time (everything but `(idle)`). The build's source maps find the source line of each
// profile node, and the function is the nearest declaration at or above that line in the source file.
//
//   node engine/tools/frame-budget/profile-time.mjs <profile.cpuprofile> --maps <dir of *.js.map> --sources <dir> --functions a,b,c [--json]
//
// --maps      the build's source maps, named after the script they map (assets/index-x.js -> index-x.js.map)
// --sources   a directory holding the source files the maps name, found by the tail of the path the
//             map gives (../../src/sim/a.ts is looked for as .../src/sim/a.ts)
// --functions the functions to report, by name
// --json      prints { total, idle, busy, functions: { <name>: { inclusive, self, share } } } (seconds)
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, posix, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { functionAt, functionTable, originalPosition, profileTimes, readSourceMap } from "./lib/profileTime.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { maps: { type: "string" }, sources: { type: "string" }, functions: { type: "string" }, json: { type: "boolean", default: false } },
});
if (positionals.length !== 1 || !values.maps || !values.sources || !values.functions) {
  process.stderr.write("usage: profile-time.mjs <profile.cpuprofile> --maps <dir> --sources <dir> --functions a,b,c [--json]\n");
  process.exit(2);
}
const wanted = values.functions.split(",").map((name) => name.trim()).filter(Boolean);
const profile = JSON.parse(readFileSync(positionals[0], "utf8"));

/** Every file under `dir` as a forward-slash path relative to it (no node_modules, no dot folders). */
function filesUnder(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(path));
    else found.push(path);
  }
  return found;
}
const sourceFiles = filesUnder(values.sources).map((path) => [relative(values.sources, path).split(sep).join("/"), path]);

const maps = new Map();
const mapFor = (script) => {
  if (!maps.has(script)) {
    const path = join(values.maps, `${script}.map`);
    maps.set(script, existsSync(path) ? readSourceMap(JSON.parse(readFileSync(path, "utf8"))) : null);
  }
  return maps.get(script);
};
const tables = new Map();
/** The declarations of the source file a map names (by the tail of its path), or an empty table. */
function tableFor(source) {
  if (!tables.has(source)) {
    const tail = posix.normalize(source).replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
    const file = sourceFiles.find(([name]) => name === tail || name.endsWith(`/${tail}`));
    tables.set(source, file === undefined ? [] : functionTable(readFileSync(file[1], "utf8")));
  }
  return tables.get(source);
}

function nameOf(node) {
  const frame = node.callFrame;
  if (!frame.url) return null;
  let script;
  try {
    script = basename(new URL(frame.url).pathname);
  } catch {
    return null;
  }
  const map = mapFor(script);
  const at = map === null ? null : originalPosition(map, frame.lineNumber, frame.columnNumber);
  return at === null ? null : functionAt(tableFor(at.source), at.line);
}

const times = profileTimes(profile, nameOf);
const seconds = (microseconds) => microseconds / 1e6;
const rows = wanted.map((name) => {
  const inclusive = times.inclusive.get(name) ?? 0;
  return { name, inclusive: seconds(inclusive), self: seconds(times.self.get(name) ?? 0), share: times.busy === 0 ? 0 : inclusive / times.busy };
});
if (values.json) {
  const functions = Object.fromEntries(rows.map(({ name, ...row }) => [name, row]));
  process.stdout.write(JSON.stringify({ total: seconds(times.total), idle: seconds(times.idle), busy: seconds(times.busy), functions }, null, 2) + "\n");
} else {
  process.stdout.write(`profile ${seconds(times.total).toFixed(1)} s, idle ${seconds(times.idle).toFixed(1)} s, busy ${seconds(times.busy).toFixed(1)} s\n`);
  for (const row of [...rows].sort((a, b) => b.inclusive - a.inclusive)) {
    process.stdout.write(`${row.inclusive.toFixed(2).padStart(7)} s ${(100 * row.share).toFixed(1).padStart(5)}% of busy  ${row.name} (self ${row.self.toFixed(2)} s)\n`);
  }
}
