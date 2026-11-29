import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LobbyState } from "../../src/net/lobby.js";
import { createRoster } from "../../src/game/roster.js";
import { rosterModel, rosterRtts } from "../../src/game/rosterModel.js";

const HOST = "host-id";
const ME = "me-id";
const THEM = "them-id";
const lobby = (members: string[], role: "host" | "client" = "client"): LobbyState => ({
  id: "lobby",
  role,
  hostId: HOST,
  members: members.map((id) => ({ id, name: id })),
  route: "",
});
const model = (state: LobbyState | null, rtts?: ReadonlyMap<string, number>) =>
  rosterModel({
    lobby: state,
    selfId: ME,
    selfName: "Me",
    inviteUrl: (id) => `https://x/${id}`,
    inGame: true,
    paused: false,
    attempt: null,
    ...(rtts === undefined ? {} : { rtts }),
  });

describe("the roster's round trips", () => {
  it("rows carry rttMs by lobby id, null where it is not known", () => {
    const view = model(lobby([HOST, ME, THEM]), new Map([[HOST, 0], [ME, 31]]));
    expect(view.rows.map((r) => [r.id, r.rttMs])).toEqual([[HOST, 0], [ME, 31], [THEM, null]]);
  });

  it("is null for everyone when alone, or with no session, or no lobby", () => {
    expect(model(lobby([HOST], "host"), new Map([[HOST, 0]])).rows[0]?.rttMs).toBeNull();
    expect(model(lobby([HOST, ME])).rows.map((r) => r.rttMs)).toEqual([null, null]);
    expect(model(null).rows).toEqual([{ id: ME, name: "Me", isHost: false, isSelf: true, rttMs: null }]);
    expect(rosterRtts(null, new Map([[ME, 1]])).size).toBe(0);
  });
});

// A DOM of just what the roster touches, since the suite runs in node.
class El {
  children: El[] = [];
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style = { width: "", setProperty: () => undefined };
  classList = { toggle: () => undefined };
  className = "";
  textContent = "";
  offsetHeight = 0;
  constructor(readonly tag: string) {}
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  getAttribute(k: string) { return k === "data-peer-id" ? (this.dataset.peerId ?? null) : (this.attrs.get(k) ?? null); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  append(...c: El[]) { this.children.push(...c); }
  replaceChildren(...c: El[]) { this.children = c; }
  addEventListener() {}
  remove() {}
  all(tag: string): El[] { return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]); }
  querySelectorAll() { return this.all("li").filter((li) => li.dataset.peerId !== undefined); }
}

describe("the roster's rows in the page", () => {
  let body: El;
  beforeEach(() => {
    body = new El("body");
    vi.stubGlobal("document", {
      createElement: (tag: string) => new El(tag),
      body,
      documentElement: new El("html"),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const rows = () => (body.all("aside")[0] as El).all("li");
  const attr = () => rows().map((li) => li.getAttribute("data-rtt-ms"));
  const mount = () => createRoster({ onInvite: () => undefined, onRetry: () => undefined, onRename: () => undefined });

  it("writes data-rtt-ms on each row, absent when null, and moves it in place", () => {
    const roster = mount();
    roster.setView(model(lobby([HOST, ME, THEM]), new Map([[HOST, 0], [ME, 31]])));
    expect(rows().map((li) => li.dataset.peerId)).toEqual([HOST, ME, THEM]);
    expect(attr()).toEqual(["0", "31", null]);

    const before = rows();
    roster.setRtts(new Map<string, number | null>([[HOST, 0], [ME, 45], [THEM, 120]]));
    expect(attr()).toEqual(["0", "45", "120"]);
    expect(rows()).toEqual(before); // the same elements: nothing was repainted

    roster.setRtts(new Map<string, number | null>([[HOST, null], [ME, 45]]));
    expect(attr()).toEqual([null, "45", null]);
  });
});
