/**
 * The saved queries (a game's own files, by default `tools/telemetry/queries/`), as the admin routes run
 * them: read from their files, the Log Analytics table name turned into the
 * linked dataset's, the `-- range` line's days turned into a parameter, the
 * zone the files are written in (`'America/New_York'`, every calendar day and
 * week they read) into the viewer's, and the lookups' ids (the session
 * query's `'SID'`, the visitor's `'VID'`, the match's `'GAME'`) into one
 * each. The files stay what a person pastes into the console, in New York
 * days; this is the only translation.
 *
 * Pure over the file's text, so the rewriting is tested on the files
 * themselves.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The queries over a range, each a card on the page (`kpis` is the index card too). */
export const QUERY_NAMES = ["funnel", "lobbies", "progress", "errors", "players", "paths", "kpis", "places", "machines"] as const;
/** The query over csarko.sh's analytics, not this game's telemetry, so without the shared exclusion (`places.sql`). */
export const OTHER_SOURCE_QUERIES: readonly QueryName[] = ["places"];
export type QueryName = (typeof QUERY_NAMES)[number];

/** The queries over one id: a session, a visitor (a browser) or a match (a game). */
export const LOOKUP_NAMES = ["session", "visitor", "match"] as const;
export type LookupName = (typeof LOOKUP_NAMES)[number];

/** The query with no range and no id: the sessions heard from in the last two minutes, for the live view (`now.sql`). */
export const NOW_QUERY = "now";

export function isQueryName(name: string): name is QueryName {
  return (QUERY_NAMES as readonly string[]).includes(name);
}

/**
 * The zone the saved queries are written in, and so the zone a route reads
 * its days in when the caller names none: an older caller and a pasted query
 * agree. The admin page names the viewer's own (`tz`).
 */
export const QUERY_ZONE = "America/New_York";
/** The zone as a SQL literal in a saved query, every occurrence of which becomes the `tz` parameter. */
const ZONE_LITERAL = `'${QUERY_ZONE}'`;

/** The table a saved query names, as Log Analytics spells it, in the game's log bucket. */
function consoleTable(bucket: string): RegExp {
  return new RegExp(`\`([a-z0-9-]+)\\.global\\.${bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\._AllLogs\``, "g");
}
/**
 * The range line: the days a query reads when pasted, which become the
 * parameter here. Most read seven; `kpis.sql` reads the twelve weeks its
 * trends need, so the count is whatever the file says, not a fixed seven.
 */
const RANGE_LINE = /INTERVAL \d+ DAY\), 'America\/New_York'\) -- range/g;
/** Each lookup's placeholder, a string literal when pasted, and the parameter it becomes. */
const LOOKUP_LINES: readonly { marker: string; param: LookupParam }[] = [
  { marker: "'SID' -- session", param: "sid" },
  { marker: "'VID' -- visitor", param: "vid" },
  { marker: "'GAME' -- match", param: "game" },
];
export type LookupParam = "sid" | "vid" | "game";

/** A zone name's shape: `UTC`, or an IANA `Area/Location` with up to one more part (`America/Argentina/Salta`, `Etc/GMT+5`). */
const ZONE_RE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/;

/**
 * The zone a request names (its `tz`): the queries' own when it names none,
 * null when the name is not the shape of one or not a zone this runtime
 * knows. Checked before it reaches a query, where it is a parameter, never
 * text.
 */
export function zoneOf(raw: string | null): string | null {
  if (raw === null) return QUERY_ZONE;
  if (raw.length > 64 || !ZONE_RE.test(raw)) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    return null;
  }
}

/**
 * A saved query made runnable from BigQuery: the dataset's view for the
 * console's (the game's log `bucket` named in the table), and the range, the zone or the lookup's id as a query
 * parameter. A placeholder may stand in a file more than once (the span and
 * the rows of a lookup, the zone in every date a query reads); the parameter
 * is named once.
 */
export function forBigQuery(sql: string, projectId: string, dataset: string, bucket: string): { sql: string; params: string[] } {
  const params: string[] = [];
  let out = sql.replace(consoleTable(bucket), () => `\`${projectId}.${dataset}._AllLogs\``);
  const ranged = out.replace(RANGE_LINE, "INTERVAL @days DAY), 'America/New_York')");
  if (ranged !== out) {
    out = ranged;
    params.push("days");
  }
  if (out.includes(ZONE_LITERAL)) {
    out = out.replaceAll(ZONE_LITERAL, "@tz");
    params.push("tz");
  }
  for (const { marker, param } of LOOKUP_LINES) {
    if (!out.includes(marker)) continue;
    out = out.replaceAll(marker, `@${param}`);
    params.push(param);
  }
  return { sql: out, params };
}

/**
 * The saved queries' directory where the game's settings name none: `tools/telemetry/queries`
 * under the directory the server runs in (`queriesDirOf` in `gameSettings.ts` says which
 * directory the settings name). Nothing reads a file there until an admin route is asked.
 */
export function queriesDir(root: string = process.cwd()): string {
  return join(root, "tools", "telemetry", "queries");
}

/** A saved query whose file is not in the directory asked: a slugged route answers it as not found, never from another game's file. */
export class MissingQueryError extends Error {
  constructor(readonly queryName: string) {
    super(`no saved query file for "${queryName}"`);
  }
}

export function readQuery(name: string, dir: string = queriesDir()): string {
  if (!/^[a-z]+$/.test(name)) throw new MissingQueryError(name);
  try {
    return readFileSync(join(dir, `${name}.sql`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new MissingQueryError(name);
    throw error;
  }
}
