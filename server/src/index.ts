#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createSignalingServer, parseRole, SIGNALING_PATH } from "./server.js";
import { parseIpRanges, type IpRange } from "./admission.js";
import { TELEMETRY_PATH } from "./telemetry.js";
import { FirestoreStore } from "./firestoreStore.js";
import { SharedRegistry } from "./sharedRegistry.js";
import { createAdminAuth, parseAllowlist } from "./adminAuth.js";
import { createAdminData } from "./adminData.js";
import { createPlacer } from "./place.js";
import { gamesOf, loadGameSettings, queriesDirOf } from "./gameSettings.js";

// Which game this is (the file `GAME_SETTINGS` names, else `server/game.json`
// or `game.json` under the directory the process runs in): read first, so a
// missing or malformed file stops the process before it listens.
const SETTINGS = loadGameSettings();
const GAMES = gamesOf(SETTINGS);

const PORT = Number(process.env.PORT ?? 8080);

// Which service this process is (`Role`): Terraform sets `signaling` on the
// one-instance service and `telemetry` on the one that scales; unset, as in
// development, the process serves both.
const ROLE = parseRole(process.env.ROLE);

// The git short sha the image was built from, baked in by the Dockerfile
// (`npm run deploy:server` passes it), so every telemetry row names the
// server's build beside the client's. Unset outside an image.
const BUILD_SHA = process.env.BUILD_SHA || "dev";

// Where the rooms live: `memory`, this process's own, which is right for one
// instance and is development's default; or `firestore`, the store every
// instance shares (`sharedRegistry.ts`, `firestoreStore.ts`), which Terraform
// sets on the signaling service so it can run on more than one instance.
// This instance's name is its Cloud Run revision and a fresh id, so two
// instances of one revision never share a seat.
const REGISTRY = process.env.REGISTRY === "firestore" ? "firestore" : "memory";
const INSTANCE = `${process.env.K_REVISION ?? "local"}-${randomUUID().slice(0, 8)}`;

// The admin page's readers (`adminAuth.ts`): the accounts on the list, and the
// Firebase project their ID tokens name. The page signs in on the shared admin
// host (admin.csarko.sh), so that project is the host's, `csarko-sh`, not this
// one (`_infra/modules/gcp-telemetry` sets it); the default is this project,
// for a build that signs in on its own. With no list, or no project to check
// a token against, the admin routes are not served at all. The data's project
// is still this one: the telemetry dataset lives in it, and the saved queries
// name it; the dataset is the bucket's linked one.
const ADMIN_EMAILS = parseAllowlist(process.env.ADMIN_EMAILS);
const PROJECT = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT || "";
const ADMIN_AUTH_PROJECT = process.env.ADMIN_AUTH_PROJECT || PROJECT;
const TELEMETRY_DATASET = process.env.TELEMETRY_DATASET || SETTINGS.telemetryDataset;
const ADMIN = ADMIN_EMAILS.length > 0 && PROJECT !== "" && ADMIN_AUTH_PROJECT !== "";

// Comma-separated, so a new domain is an environment change rather than a
// deploy of new code. An unset or empty variable keeps the game's own list (`allowedOrigins` of the settings file) —
// setting it to something meaningless should not silently open the server up.
const ALLOWED_ORIGINS =
  process.env.ALLOWED_ORIGINS?.split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin !== "") ?? [];

const allowedOrigins =
  ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS : SETTINGS.allowedOrigins;

// Addresses whose rows the telemetry route marks `tester` and `owner`: the
// owner's own, so their play is no part of the numbers while its errors are
// kept. Comma-separated addresses
// or CIDR prefixes, either family (`parseIpRanges`); Terraform sets it from
// the git-ignored tfvars. An entry that is neither stops the process here,
// with the entry named, rather than count what it was told to leave out.
// The list itself is never printed: the rows this process writes are kept.
let ignoreIps: IpRange[];
try {
  ignoreIps = parseIpRanges(process.env.TELEMETRY_IGNORE_IPS);
} catch (error) {
  console.error(`TELEMETRY_IGNORE_IPS: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

// Where a new session's address is placed by city: csarko.sh's analytics
// collector's place route and its token (`place.ts`). Without both, no
// session is placed; the address never leaves for anywhere else.
const PLACE_URL = process.env.PLACE_URL ?? "";
const PLACE_TOKEN = process.env.PLACE_TOKEN ?? "";
const placer = PLACE_URL !== "" && PLACE_TOKEN !== "" ? createPlacer({ url: PLACE_URL, token: PLACE_TOKEN }) : null;

// A failed promise nobody awaited is logged, not fatal: the rooms are in the
// store, so a restart buys nothing a log line does not, and a service that
// scales from zero should not be made to start again for one refused call.
process.on("unhandledRejection", (reason) => {
  console.error("unhandled rejection", reason);
});

const store = REGISTRY === "firestore" ? new FirestoreStore() : null;
// The shared registry is the signaling role's: it writes the store (its
// seats, its liveness) and the telemetry role's account may only read, so a
// telemetry process gets no registry and sweeps nothing. The store itself is
// still the admin page's live view.
const server = createSignalingServer(PORT, {
  allowedOrigins,
  role: ROLE,
  serverBuild: BUILD_SHA,
  ignoreIps,
  ...(placer !== null ? { placer } : {}),
  ...(store !== null && ROLE !== "telemetry" ? { registry: (o) => new SharedRegistry(store, { ...o, instance: INSTANCE }) } : {}),
  ...(ADMIN
    ? {
        admin: {
          auth: createAdminAuth({ projectId: ADMIN_AUTH_PROJECT, allowed: ADMIN_EMAILS }),
          games: Object.fromEntries(Object.entries(GAMES).map(([slug, game]) => [slug, game.names])),
          data: createAdminData({ projectId: PROJECT, dataset: TELEMETRY_DATASET, bucket: SETTINGS.telemetryBucket, app: SETTINGS.app, store, queriesDir: queriesDirOf(SETTINGS), games: GAMES }),
        },
      }
    : {}),
});
console.log(`allowing origins: ${allowedOrigins.join(", ")}`);
if (ignoreIps.length > 0) console.log(`ignoring telemetry from ${ignoreIps.length} address range(s)`);
if (placer !== null) console.log("placing each new session by city through the analytics collector");
const serving = [ROLE !== "telemetry" ? `signaling on ${SIGNALING_PATH}` : null, ROLE !== "signaling" ? `telemetry on ${TELEMETRY_PATH}` : null]
  .filter((line) => line !== null)
  .join(", ");
console.log(`${ROLE} server (build ${BUILD_SHA}, ${REGISTRY} rooms, instance ${INSTANCE}, admin routes ${ADMIN ? `on for ${ADMIN_EMAILS.length} account(s), tokens from ${ADMIN_AUTH_PROJECT}` : "off (no ADMIN_EMAILS)"}) listening on :${PORT}: ${serving}`);

// Cloud Run sends SIGTERM on scale-down and on every deploy. Shutting down
// deliberately means peers learn about it immediately instead of discovering it
// by timeout — but not gracefully: `close()` calls `terminate()` on every live
// socket, so what a peer actually sees is an abnormal 1006. That is a
// deliberate trade, since a half-open socket would otherwise hold the listener
// open until its own timeout. The client treats 1006 the same as any other
// close and reconnects, and `RoomRegistry`'s host grace period is what makes
// the gap harmless.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}
