/**
 * The admin routes' data on Google Cloud (`admin.ts` `AdminData`): the saved
 * queries run as BigQuery jobs against the linked dataset, and the open rooms
 * read from the store the signaling instances share. The service account
 * holds `bigquery.jobUser`, `logging.viewAccessor` and `datastore.viewer`
 * for exactly these (`_infra/modules/gcp-telemetry`).
 *
 * BigQuery's first TiB of queries a month is free; a query here scans the
 * range it is given, kilobytes to megabytes.
 */

import { BigQuery } from "@google-cloud/bigquery";
import type { AdminData, Json, LiveView, Row } from "./admin.js";
import { KPI_WEEKS, shapeKpis } from "./adminKpis.js";
import { forBigQuery, MissingQueryError, NOW_QUERY, readQuery } from "./adminQueries.js";
import type { Store } from "./store.js";

export type AdminDataOptions = {
  projectId: string;
  /** The linked dataset the telemetry bucket is read through. */
  dataset: string;
  /** The log bucket the saved queries name in their table (`GameSettings.telemetryBucket`). */
  bucket: string;
  /** The game's id on the shared admin host, for the index card (`GameSettings.app`). */
  app: string;
  /** The store the rooms live in; null answers the live view with nothing. */
  store: Store | null;
  queriesDir?: string;
  /**
   * Further games on the same service, by slug (`gameSettings.ts` `gamesOf`):
   * each reads its own queries directory, and has no rooms of its own, so its
   * live view and index card count none.
   */
  games?: Readonly<Record<string, { queriesDir: string }>>;
  now?: () => number;
  /** The BigQuery client; by default the real one. For tests. */
  bigquery?: Pick<BigQuery, "query">;
};

/** BigQuery's typed values as plain JSON: its timestamps, dates and wrapped integers as strings and numbers. */
export function plain(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") {
    const v = value as { value?: unknown; toJSON?: () => unknown };
    if ("value" in v && typeof v.value !== "object") return plain(v.value);
    if (typeof v.toJSON === "function") return plain(v.toJSON());
    const out: Record<string, Json> = {};
    for (const [k, inner] of Object.entries(value as Record<string, unknown>)) out[k] = plain(inner);
    return out;
  }
  return String(value);
}

export function createAdminData(options: AdminDataOptions): AdminData {
  const bq = options.bigquery ?? new BigQuery({ projectId: options.projectId });
  const now = options.now ?? (() => Date.now());
  const dirOf = (game: string | undefined): string | undefined => {
    if (game === undefined) return options.queriesDir;
    const entry = options.games?.[game];
    if (entry === undefined) throw new MissingQueryError(game);
    return entry.queriesDir;
  };
  const run = async (name: string, values: Record<string, number | string>, game?: string): Promise<Row[]> => {
    const prepared = forBigQuery(readQuery(name, dirOf(game)), options.projectId, options.dataset, options.bucket);
    const params: Record<string, number | string> = {};
    for (const p of prepared.params) params[p] = values[p] ?? "";
    const [rows] = await bq.query({ query: prepared.sql, params, useLegacySql: false });
    return (rows as Record<string, unknown>[]).map((row) => {
      const out: Row = {};
      for (const [k, v] of Object.entries(row)) out[k] = plain(v);
      return out;
    });
  };
  const rooms = async (): Promise<Omit<LiveView, "playing">> => {
    const at = now();
    if (options.store === null) return { at, instances: [], rooms: [] };
    const [rooms, instances] = await Promise.all([options.store.listRooms(), options.store.listInstances()]);
    return {
      at,
      instances,
      rooms: rooms.map(({ id, doc }) => ({ id, hostId: doc.hostId, createdAt: doc.createdAt, hostDroppedAt: doc.hostDroppedAt, peers: Object.keys(doc.peers).length })),
    };
  };
  // The live view: the rooms, and the sessions heard from in the last two minutes. A failed
  // read of the second is logged and answered as null, so the rooms still show.
  const live = async (game?: string): Promise<LiveView> => {
    const [view, playing] = await Promise.all([
      game === undefined ? rooms() : Promise.resolve({ at: now(), instances: [], rooms: [] }),
      run(NOW_QUERY, {}, game).catch((error: unknown) => {
        // A game's own missing file is an answer (not found), not a read that failed.
        if (game !== undefined && error instanceof MissingQueryError) throw error;
        console.error("admin: the now query failed", error);
        return null;
      }),
    ]);
    return { ...view, playing };
  };
  return {
    query: (name, days, zone, game) => run(name, { days, tz: zone }, game),
    // Each lookup's file names its parameter after its id (`sid`, `vid`, `game`).
    lookup: (name, id, game) => run(name, { sid: id, vid: id, game: id }, game),
    live,
    // The index card: the `kpis` query over the weeks its trends span, by the
    // caller's calendar, and the lobbies open now from the same store the live
    // view reads (not its sessions: the card counts lobbies).
    // A game under a slug reads its own `kpis` file, counts no lobbies, and is `game-<slug>` on the host.
    async kpis(zone, game) {
      const [rows, view] = await Promise.all([run("kpis", { days: KPI_WEEKS * 7, tz: zone }, game), game === undefined ? rooms() : Promise.resolve({ rooms: [] })]);
      return shapeKpis(game === undefined ? options.app : `game-${game}`, rows, view.rooms.length, now(), zone);
    },
  };
}
