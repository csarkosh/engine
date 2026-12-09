import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { AddressInfo } from "node:net";
import type { webcrypto } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createAdminAuth } from "../src/adminAuth.js";
import { createAdminData } from "../src/adminData.js";
import { createSignalingServer, type SignalingServer } from "../src/server.js";
import type { Store } from "../src/store.js";

const AUTH_PROJECT = "csarko-sh";
const ORIGIN = "https://admin.csarko.sh";

let privateKey: webcrypto.CryptoKey;
let jwk: JWK;
beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});

async function bearer(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({ email: "me@example.com", email_verified: true })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(`https://securetoken.google.com/${AUTH_PROJECT}`)
    .setAudience(AUTH_PROJECT)
    .setSubject("uid1")
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 3600)
    .sign(privateKey);
  return `Bearer ${jwt}`;
}

/** A query file whose text says whose it is, so what ran shows in the SQL the fake BigQuery is given. */
const file = (dir: string, name: string, owner: string): void => writeFileSync(join(dir, `${name}.sql`), `SELECT '${owner}:${name}' AS q, 1 AS sessions -- ${owner}\n`);

describe("a game's admin routes under its slug", () => {
  let root: string;
  let server: SignalingServer;
  let base: string;
  const ran: string[] = [];
  const store = {
    listRooms: () => Promise.resolve([{ id: "r1", doc: { hostId: "h", createdAt: 0, hostDroppedAt: null, peers: { a: {} } } }]),
    listInstances: () => Promise.resolve([{ id: "i1", seenAt: 1 }]),
  } as unknown as Store;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "admin-games-"));
    const top = join(root, "top");
    const other = join(root, "other");
    mkdirSync(top);
    mkdirSync(other);
    // The top-level game has every file; the other game has some of them, and no `places`, `paths` or `match`.
    for (const name of ["funnel", "kpis", "now", "session", "visitor", "match", "paths"]) file(top, name, "top");
    for (const name of ["funnel", "kpis", "now", "session", "transition"]) file(other, name, "other");
    // `errors` is in the other game's name list below with no file; `paths` is a file in the top dir only.
    const bigquery = {
      query: ({ query }: { query: string }) => {
        ran.push(query.trim());
        return Promise.resolve([[{ sessions: 1 }]]);
      },
    };
    const data = createAdminData({
      projectId: "p",
      dataset: "d",
      bucket: "b",
      app: "game-top",
      store,
      queriesDir: top,
      games: { other: { queriesDir: other } },
      bigquery: bigquery as never,
    });
    server = createSignalingServer(0, {
      role: "all",
      log: () => undefined,
      admin: { auth: createAdminAuth({ projectId: AUTH_PROJECT, allowed: ["me@example.com"], keys: createLocalJWKSet({ keys: [jwk] }) }), data, games: { other: ["funnel", "errors", "transition"] } },
      postLimits: { capacity: 1000, refillPerSecond: 1000 },
    });
    await new Promise<void>((resolve) => server.http.once("listening", () => resolve()));
    base = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  const get = async (path: string) => fetch(`${base}${path}`, { headers: { origin: ORIGIN, authorization: await bearer() } });

  it("serves a slugged query from its own directory, and an unprefixed one from the top", async () => {
    ran.length = 0;
    expect((await get("/other/admin/query/funnel?days=7")).status).toBe(200);
    expect((await get("/admin/query/funnel?days=7")).status).toBe(200);
    expect(ran[0]).toContain("other:funnel");
    expect(ran[1]).toContain("top:funnel");
  });

  it("answers 404 to an unknown slug, whatever the route", async () => {
    for (const path of ["/nothing/admin/query/funnel", "/nothing/admin/kpis", "/nothing/admin/live", "/nothing/admin/session/s-1"]) expect((await get(path)).status, path).toBe(404);
  });

  it("answers 404 to a name outside the game's list, though the top-level game has it and the file exists", async () => {
    ran.length = 0;
    // `kpis` has a file in the other directory but is not in its list; `paths` is the top-level game's.
    expect((await get("/other/admin/query/kpis")).status).toBe(404);
    expect((await get("/other/admin/query/paths")).status).toBe(404);
    // A name only the other game lists is not the top-level game's.
    expect((await get("/admin/query/transition")).status).toBe(404);
    expect(ran).toEqual([]);
  });

  it("answers 404 to a listed name whose file is missing, never the top-level game's", async () => {
    ran.length = 0;
    expect((await get("/other/admin/query/errors")).status).toBe(404);
    expect((await get("/other/admin/visitor/v-1")).status).toBe(404);
    expect((await get("/other/admin/match/g-1")).status).toBe(404);
    expect(ran).toEqual([]);
  });

  it("reads a slugged lookup from the game's directory", async () => {
    ran.length = 0;
    expect((await get("/other/admin/session/s-1")).status).toBe(200);
    expect(ran[0]).toContain("other:session");
    expect((await get("/other/admin/query/transition?days=30")).status).toBe(200);
    expect(ran[1]).toContain("other:transition");
  });

  it("reads the slug's kpis.sql and counts none of the shared lobbies", async () => {
    ran.length = 0;
    const slugged = await (await get("/other/admin/kpis")).json() as { app: string; kpis: { key: string; value: number }[] };
    expect(ran[0]).toContain("other:kpis");
    expect(slugged.app).toBe("game-other");
    expect(slugged.kpis.find((k) => k.key === "lobbies")?.value).toBe(0);
    const top = await (await get("/admin/kpis")).json() as { app: string; kpis: { key: string; value: number }[] };
    expect(ran[1]).toContain("top:kpis");
    expect(top.app).toBe("game-top");
    expect(top.kpis.find((k) => k.key === "lobbies")?.value).toBe(1);
  });

  it("reads the slug's now.sql for the live view, with no rooms of the shared store", async () => {
    ran.length = 0;
    const slugged = await (await get("/other/admin/live")).json() as { rooms: unknown[]; playing: unknown[] };
    expect(ran[0]).toContain("other:now");
    expect(slugged.rooms).toEqual([]);
    expect(slugged.playing).toEqual([{ sessions: 1 }]);
    const top = await (await get("/admin/live")).json() as { rooms: unknown[] };
    expect(ran[1]).toContain("top:now");
    expect(top.rooms).toHaveLength(1);
  });

  it("answers 404 to the live view and the card of a game with no now.sql or kpis.sql", async () => {
    const dir = join(root, "bare");
    mkdirSync(dir);
    const data = createAdminData({ projectId: "p", dataset: "d", bucket: "b", app: "a", store: null, games: { bare: { queriesDir: dir } }, bigquery: { query: () => Promise.resolve([[]]) } as never });
    const bare = createSignalingServer(0, {
      role: "all",
      log: () => undefined,
      admin: { auth: createAdminAuth({ projectId: AUTH_PROJECT, allowed: ["me@example.com"], keys: createLocalJWKSet({ keys: [jwk] }) }), data, games: { bare: ["funnel"] } },
    });
    await new Promise<void>((resolve) => bare.http.once("listening", () => resolve()));
    try {
      const url = `http://127.0.0.1:${(bare.http.address() as AddressInfo).port}`;
      const auth = await bearer();
      for (const path of ["/bare/admin/live", "/bare/admin/kpis"]) expect((await fetch(url + path, { headers: { origin: ORIGIN, authorization: auth } })).status, path).toBe(404);
    } finally {
      await bare.close();
    }
  });

  it("keeps the same auth and CORS under a slug", async () => {
    expect((await fetch(`${base}/other/admin/live`, { headers: { origin: ORIGIN } })).status).toBe(401);
    expect((await fetch(`${base}/other/admin/live`, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    const pre = await fetch(`${base}/other/admin/live`, { method: "OPTIONS", headers: { origin: ORIGIN } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect((await get("/other/admin/live?tz=Mars/Olympus_Mons")).status).toBe(400);
  });
});
