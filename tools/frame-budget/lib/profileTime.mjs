// The time a V8 `.cpuprofile` spends UNDER named functions, inclusive (a sample counts once for each
// named function anywhere on its stack), which is how a worker's time is split by what it computes.
// A profile of a built game names positions in the build; the build's source maps say where they are
// in the source, and the source says which function declaration that line is in. Pure: a source map's
// mappings decoded here (base64 VLQ, no dependency), the declarations of a source text, and a
// profile's samples walked to inclusive and self time per function name. `profile-time.mjs` reads
// the files.

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A source map's `mappings` as one list of segments a generated line, each `[column, source, line,
 * sourceColumn]` (all 0-based and absolute) or `[column]` for a position with no source. */
export function decodeMappings(mappings) {
  const lines = [[]];
  let column = 0;
  let source = 0;
  let line = 0;
  let sourceColumn = 0;
  let fields = [];
  let value = 0;
  let shift = 0;
  const flush = () => {
    if (fields.length === 0) return;
    column += fields[0];
    if (fields.length >= 4) {
      source += fields[1];
      line += fields[2];
      sourceColumn += fields[3];
      lines.at(-1).push([column, source, line, sourceColumn]);
    } else lines.at(-1).push([column]);
    fields = [];
  };
  for (const char of mappings) {
    if (char === "," || char === ";") {
      flush();
      if (char === ";") {
        lines.push([]);
        column = 0;
      }
      continue;
    }
    const digit = BASE64.indexOf(char);
    if (digit < 0) throw new Error(`not a base64 VLQ digit in the mappings: ${JSON.stringify(char)}`);
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) shift += 5;
    else {
      fields.push(value % 2 === 1 ? -(value - 1) / 2 : value / 2);
      value = 0;
      shift = 0;
    }
  }
  flush();
  return lines;
}

/** A source map ready to be asked for positions: `{ sources, lines }`. */
export const readSourceMap = (map) => ({ sources: map.sources ?? [], lines: decodeMappings(map.mappings ?? "") });

/** The original `{ source, line }` (the line 1-based) of a generated position (0-based line and
 * column, as a profile's call frames give them), or null where the map says nothing. */
export function originalPosition(map, line, column) {
  const segments = map.lines[line] ?? [];
  let found = null;
  for (let low = 0, high = segments.length - 1; low <= high; ) {
    const mid = (low + high) >> 1;
    if (segments[mid][0] <= column) {
      found = segments[mid];
      low = mid + 1;
    } else high = mid - 1;
  }
  if (found === null || found.length < 4) return null;
  return { source: map.sources[found[1]], line: found[2] + 1 };
}

const DECLARATION = /^\s*(?:export\s+)?(?:async\s+)?function\*?\s+([A-Za-z0-9_$]+)/;
const ARROW = /^\s*(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*(?::[^=]+)?=>/;

/** The function declarations of a source text, `[line, name]` (1-based) in line order: `function
 * name`, and `const name = (…) =>`. */
export function functionTable(text) {
  const table = [];
  text.split("\n").forEach((line, i) => {
    const found = line.match(DECLARATION) ?? line.match(ARROW);
    if (found) table.push([i + 1, found[1]]);
  });
  return table;
}

/** The name of the nearest declaration at or above `line` (1-based), `(top)` above the first. */
export function functionAt(table, line) {
  let name = "(top)";
  for (const [at, declared] of table) {
    if (at > line) break;
    name = declared;
  }
  return name;
}

/** A profile's time in microseconds: `{ total, idle, busy, inclusive, self }`, the last two Maps of
 * function name to time. `nameOf(node)` names a profile node's function (null for one that is not
 * known); each sample's time delta is counted to the node it names, once for every distinct name on
 * its stack (inclusive) and to its own name alone (self); `(idle)` samples are idle, not busy. */
export function profileTimes(profile, nameOf) {
  const parent = new Map();
  const nodes = new Map();
  for (const node of profile.nodes) {
    nodes.set(node.id, node);
    for (const child of node.children ?? []) parent.set(child, node.id);
  }
  const names = new Map([...nodes].map(([id, node]) => [id, nameOf(node)]));
  const result = { total: 0, idle: 0, busy: 0, inclusive: new Map(), self: new Map() };
  const add = (map, name, dt) => map.set(name, (map.get(name) ?? 0) + dt);
  profile.samples.forEach((id, i) => {
    const dt = profile.timeDeltas[i] ?? 0;
    result.total += dt;
    if (nodes.get(id)?.callFrame.functionName === "(idle)") return void (result.idle += dt);
    result.busy += dt;
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const name = names.get(at);
      if (name) seen.add(name);
    }
    for (const name of seen) add(result.inclusive, name, dt);
    const own = names.get(id);
    if (own) add(result.self, own, dt);
  });
  return result;
}
