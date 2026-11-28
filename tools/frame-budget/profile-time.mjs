#!/usr/bin/env node
// The time a V8 `.cpuprofile` of a built game spends under named functions: inclusive (a sample
// counts once for each named function anywhere on its stack) and self, in seconds, with the share of
// the busy time (everything but `(idle)`). The build's source maps find the source line of each
// profile node, and the function is the nearest declaration at or above that line in the source file.
//
//   node engine/tools/frame-budget/profile-time.mjs <profile.cpuprofile> --maps <dir of *.js.map> --sources <dir> [--sources <dir> …] --functions a,b,c [--json] [--allow-unresolved]
//
// --maps      the build's source maps, named after the script they map (assets/index-x.js -> index-x.js.map)
// --sources   a directory holding source files the maps name; give it once for each root (the game's
//             own source, and the engine's, a checkout or node_modules/@csarkosh/engine). A map's
//             source path is matched to a file by its longest tail under any root, at least two
//             segments (../../src/sim/a.ts is looked for as src/sim/a.ts, then sim/a.ts).
//             The files must be the revision the build came from.
// --functions the functions to report, by name
// --json      prints { total, idle, busy, unresolved, native, unnamed, functions: { <name>: { inclusive, self, share, seen } } } (seconds)
// --allow-unresolved  go on, with exit code 0, when over half the busy time is in frames whose source
//             file was not found (otherwise the warning on stderr is followed by exit code 2)
//
// Besides each function the output has a line for the busy time in frames with no source file found,
// the busy time in frames with no script, and the busy time in files found but under no declaration.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, posix, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { NATIVE, functionAt, functionTable, originalPosition, profileTimes, readSourceMap } from "./lib/profileTime.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    maps: { type: "string" },
    sources: { type: "string", multiple: true },
    functions: { type: "string" },
    json: { type: "boolean", default: false },
    "allow-unresolved": { type: "boolean", default: false },
  },
});
if (positionals.length !== 1 || !values.maps || !values.sources?.length || !values.functions) {
  process.stderr.write("usage: profile-time.mjs <profile.cpuprofile> --maps <dir> --sources <dir> [--sources <dir> …] --functions a,b,c [--json] [--allow-unresolved]\n");
  process.exit(2);
}
const wanted = values.functions.split(",").map((name) => name.trim()).filter(Boolean);
const profile = JSON.parse(readFileSync(positionals[0], "utf8"));

/** Every file under `dir` (but a `.git` folder). */
function filesUnder(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(path));
    else found.push(path);
  }
  return found;
}
// Each file under each root, by every tail of its path from the whole of it down to its name; the
// first root to hold a tail keeps it.
const byTail = new Map();
for (const root of values.sources) {
  for (const path of filesUnder(root)) {
    const parts = relative(root, path).split(sep);
    for (let i = 0; i < parts.length; i++) {
      const tail = parts.slice(i).join("/");
      if (!byTail.has(tail)) byTail.set(tail, path);
    }
  }
}

const maps = new Map();
const mapFor = (script) => {
  if (!maps.has(script)) {
    const path = join(values.maps, `${script}.map`);
    maps.set(script, existsSync(path) ? readSourceMap(JSON.parse(readFileSync(path, "utf8"))) : null);
  }
  return maps.get(script);
};
const tables = new Map();
const notFound = new Set();
/** The declarations of the source file a map names, by the longest tail of its path that a file
 * under a root has; null when there is none. */
function tableFor(source) {
  if (!tables.has(source)) {
    const parts = posix.normalize(source.replace(/^[a-z-]+:\/+/i, "")).split("/").filter((part) => part !== ".." && part !== "." && part !== "");
    let file;
    for (let i = 0; i < Math.max(1, parts.length - 1) && file === undefined; i++) file = byTail.get(parts.slice(i).join("/"));
    if (file === undefined) notFound.add(source);
    tables.set(source, file === undefined ? null : functionTable(readFileSync(file, "utf8")));
  }
  return tables.get(source);
}

function nameOf(node) {
  const frame = node.callFrame;
  if (!frame.url) return NATIVE;
  let script;
  try {
    script = basename(new URL(frame.url).pathname);
  } catch {
    return null;
  }
  const map = mapFor(script);
  const at = map === null ? null : originalPosition(map, frame.lineNumber, frame.columnNumber);
  if (at === null) return null;
  const table = tableFor(at.source);
  return table === null ? null : functionAt(table, at.line);
}

const times = profileTimes(profile, nameOf);
const seconds = (microseconds) => microseconds / 1e6;
const rows = wanted.map((name) => {
  const inclusive = times.inclusive.get(name) ?? 0;
  return { name, inclusive: seconds(inclusive), self: seconds(times.self.get(name) ?? 0), share: times.busy === 0 ? 0 : inclusive / times.busy, seen: times.inclusive.has(name) };
});
const share = (microseconds) => (times.busy === 0 ? 0 : microseconds / times.busy);
if (values.json) {
  const functions = Object.fromEntries(rows.map(({ name, ...row }) => [name, row]));
  const rest = { unresolved: seconds(times.unresolved), native: seconds(times.native), unnamed: seconds(times.unnamed) };
  process.stdout.write(JSON.stringify({ total: seconds(times.total), idle: seconds(times.idle), busy: seconds(times.busy), ...rest, functions }, null, 2) + "\n");
} else {
  const out = (text) => process.stdout.write(`${text}\n`);
  out(`profile ${seconds(times.total).toFixed(1)} s, idle ${seconds(times.idle).toFixed(1)} s, busy ${seconds(times.busy).toFixed(1)} s`);
  for (const row of [...rows].sort((a, b) => b.inclusive - a.inclusive)) {
    out(`${row.inclusive.toFixed(2).padStart(7)} s ${(100 * row.share).toFixed(1).padStart(5)}% of busy  ${row.name} (self ${row.self.toFixed(2)} s)${row.seen ? "" : " never seen"}`);
  }
  const line = (microseconds, what) => out(`${seconds(microseconds).toFixed(2).padStart(7)} s ${(100 * share(microseconds)).toFixed(1).padStart(5)}% of busy  ${what}`);
  line(times.unresolved, "in frames whose source file was not found");
  line(times.native, "in frames with no script (the engine's own, the garbage collector)");
  line(times.unnamed, "in files found, under no named function");
}
if (times.busy > 0 && times.unresolved / times.busy > 0.5) {
  const examples = [...notFound].slice(0, 3);
  process.stderr.write(
    `warning: ${(100 * share(times.unresolved)).toFixed(0)}% of the busy time is in frames whose source file was not found` +
      `${examples.length > 0 ? `; paths the maps name that were not found under --sources: ${examples.join(", ")}` : " (no source map for their scripts under --maps)"}\n`,
  );
  if (!values["allow-unresolved"]) process.exitCode = 2;
}
