import { describe, expect, it } from "vitest";
import { createClientSession, PARTY_RTT_STALE_MS } from "../../src/net/client.js";
import { FakeNetwork } from "../../src/net/fakeNetwork.js";
import type { NetGame, SnapshotCore } from "../../src/net/game.js";
import { createHostSession } from "../../src/net/host.js";
import { PERFECT_NETWORK } from "../../src/net/transport.js";
import {
  MAX_PARTY_RTT_ENTRIES,
  MAX_PARTY_RTT_ID_BYTES,
  MessageType,
  decodeWireEvent,
  encodeWireEvent,
} from "../../src/net/wire.js";
import type { InputCommand } from "../../src/sim/core.js";
import type { PlayerCore, SimWorld } from "../../src/sim/tick.js";

/** The sessions on a game that has no world to speak of: every move is the game's own and does nothing. */
type World = SimWorld<PlayerCore>;
const world = (authoritative: boolean): World => ({
  state: { tick: 0, players: new Map(), nextEntityId: 1, rngSeed: 1 },
  boxes: {} as never,
  ground: null,
  forest: null,
  authoritative,
  waterLevel: null,
});
const GAME: NetGame<World, PlayerCore, SnapshotCore, null, never> = {
  protocolVersion: 1,
  rules: {
    spawn: () => ({ pos: { x: 0, y: 0, z: 0 }, yaw: 0 }),
    newPlayer: (id, at) => ({ id, pos: at.pos, vel: { x: 0, y: 0, z: 0 }, yaw: at.yaw, pitch: 0, grounded: true, lastProcessedInput: 0 }),
    held: () => false,
    move: () => true,
    hostStep: () => undefined,
  },
  encodeSnapshot: () => new ArrayBuffer(1),
  decodeSnapshot: () => ({ tick: 0, lastProcessedInput: 0, players: [] }),
  encodeEvent: () => new ArrayBuffer(1),
  decodeEvent: () => null,
  snapshot: () => ({ tick: 0, lastProcessedInput: 0, players: [] }),
  tracked: () => [],
  pressed: () => null,
  correct: () => undefined,
  blend: (a) => a,
  view: () => null,
};
const STAND: InputCommand = { seq: 1, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
const ID_A = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const ID_B = "aaaaaaaa-4f89-41d3-9a0c-0305e82c3302";
const HOST_ID = "hhhhhhhh-4f89-41d3-9a0c-0305e82c3300";

describe("the PartyRtt message", () => {
  it("round-trips, a whole ms each, clamped to 0..65535", () => {
    const entries = [
      { peerId: HOST_ID, rttMs: 0 },
      { peerId: ID_A, rttMs: 41.6 },
      { peerId: ID_B, rttMs: 1e9 },
      { peerId: "c", rttMs: -5 },
    ];
    const back = decodeWireEvent(encodeWireEvent({ t: MessageType.PartyRtt, entries }));
    expect(back).toEqual({
      t: MessageType.PartyRtt,
      entries: [
        { peerId: HOST_ID, rttMs: 0 },
        { peerId: ID_A, rttMs: 42 },
        { peerId: ID_B, rttMs: 65535 },
        { peerId: "c", rttMs: 0 },
      ],
    });
  });

  it("takes 2 + 39 bytes a player with 36-character ids", () => {
    for (const n of [0, 1, 3, 5]) {
      const entries = Array.from({ length: n }, (_, i) => ({ peerId: ID_A.slice(0, 35) + i, rttMs: i }));
      expect(encodeWireEvent({ t: MessageType.PartyRtt, entries }).byteLength).toBe(2 + 39 * n);
    }
  });

  it("leaves out what it cannot say: past the roster's maximum, an empty id, an id over the bound", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ peerId: `p${i}`, rttMs: i }));
    const event = decodeWireEvent(encodeWireEvent({ t: MessageType.PartyRtt, entries: many }));
    expect(event.t === MessageType.PartyRtt && event.entries.length).toBe(MAX_PARTY_RTT_ENTRIES);
    const odd = [{ peerId: "", rttMs: 1 }, { peerId: "x".repeat(MAX_PARTY_RTT_ID_BYTES + 1), rttMs: 2 }, { peerId: "ok", rttMs: 3 }];
    expect(decodeWireEvent(encodeWireEvent({ t: MessageType.PartyRtt, entries: odd }))).toEqual({
      t: MessageType.PartyRtt,
      entries: [{ peerId: "ok", rttMs: 3 }],
    });
  });

  it("refuses malformed bytes", () => {
    const good = new Uint8Array(encodeWireEvent({ t: MessageType.PartyRtt, entries: [{ peerId: "ab", rttMs: 7 }] }));
    const decode = (bytes: number[] | Uint8Array) => () => decodeWireEvent(new Uint8Array(bytes).buffer);
    expect(decode(good)).not.toThrow();
    expect(decode([MessageType.PartyRtt])).toThrow(); // no count
    expect(decode(good.subarray(0, good.length - 1))).toThrow(); // cut short
    expect(decode([...good, 0])).toThrow(); // trailing byte
    expect(decode([MessageType.PartyRtt, 6])).toThrow(); // over the roster's maximum
    expect(decode([MessageType.PartyRtt, 1, 0, 0, 0])).toThrow(); // an empty id
    expect(decode([MessageType.PartyRtt, 1, 255, 1, 2])).toThrow(); // an id longer than the bound, and than the bytes
    expect(decode([MessageType.PartyRtt, 1, MAX_PARTY_RTT_ID_BYTES + 1, ...new Array(MAX_PARTY_RTT_ID_BYTES + 3).fill(65)])).toThrow();
    expect(decode([MessageType.PartyRtt, 2, 1, 65, 0, 0])).toThrow(); // a second entry that is not there
  });
});

/** A host and two clients on a network of `latencyMs` each way, stepped a millisecond at a time. */
function party(latencyMs: number) {
  const net = new FakeNetwork({ ...PERFECT_NETWORK, latencyMs }, 1);
  const host = createHostSession(GAME, world(true), () => net.now, { levelId: "x", hostPeerId: HOST_ID });
  const [hostSideA, clientSideA] = net.createPair();
  const [hostSideB, clientSideB] = net.createPair();
  host.addPeer(ID_A, hostSideA);
  const a = createClientSession(GAME, world(false), clientSideA, () => net.now);
  host.addPeer(ID_B, hostSideB);
  const b = createClientSession(GAME, world(false), clientSideB, () => net.now);
  const run = (ms: number) => {
    for (let i = 0; i < ms; i++) {
      net.advance(1);
      host.tick(STAND);
      a.tick(STAND);
      b.tick(STAND);
    }
  };
  return { net, host, a, b, run };
}

describe("a party's round trips", () => {
  it("the host sends each peer the map once a ping interval, with each player's measured value", () => {
    const net = new FakeNetwork({ ...PERFECT_NETWORK, latencyMs: 15 }, 1);
    const host = createHostSession(GAME, world(true), () => net.now, { levelId: "x", hostPeerId: HOST_ID });
    const [hostSide, peerSide] = net.createPair();
    const heard: { at: number; entries: { peerId: string; rttMs: number }[] }[] = [];
    peerSide.onEvent((data) => {
      const event = decodeWireEvent(data);
      if (event.t === MessageType.PartyRtt) heard.push({ at: net.now, entries: event.entries });
      // Answer the host's pings, as a client does.
      if (event.t === MessageType.Ping) peerSide.sendEvent(encodeWireEvent({ t: MessageType.Pong, stamp: event.stamp, hostTick: 0 }));
    });
    host.addPeer(ID_A, hostSide);
    for (let i = 0; i < 3500; i++) {
      net.advance(1);
      host.tick(STAND);
    }
    // Sent at 1 ms, 1001 ms, 2001 ms and 3001 ms; each lands 15 ms later.
    expect(heard.map((h) => h.at)).toEqual([16, 1016, 2016, 3016]);
    // The first goes before any pong is back: only the host, at 0. Later ones carry the peer's 30 ms.
    expect(heard[0]?.entries).toEqual([{ peerId: HOST_ID, rttMs: 0 }]);
    expect(heard[1]?.entries).toEqual([{ peerId: HOST_ID, rttMs: 0 }, { peerId: ID_A, rttMs: 30 }]);
    expect(heard[3]?.entries).toEqual([{ peerId: HOST_ID, rttMs: 0 }, { peerId: ID_A, rttMs: 30 }]);
  });

  it("a host with no peer sends nothing", () => {
    const net = new FakeNetwork(PERFECT_NETWORK, 1);
    const host = createHostSession(GAME, world(true), () => net.now, { levelId: "x", hostPeerId: HOST_ID });
    net.advance(2000);
    host.tick(STAND);
    expect(host.partyRtt()).toEqual(new Map([[HOST_ID, 0]]));
  });

  it("the host says everyone's, its own 0, once a second", () => {
    const { host, run, net } = party(10);
    run(10);
    expect(host.partyRtt().get(HOST_ID)).toBe(0);
    expect(host.partyRtt().has(ID_A)).toBe(false); // no ping has come back yet
    run(1100);
    expect(host.partyRtt()).toEqual(new Map([[HOST_ID, 0], [ID_A, 20], [ID_B, 20]]));
    expect(net.now).toBeGreaterThan(1100);
  });

  it("a client keeps the host's map, its own entry from its own measurement", () => {
    const { a, b, run } = party(10);
    run(2300);
    // The host measured 20 ms each. Nothing on b's side sets b's own entry but b's own pongs, also 20 here.
    expect(a.partyRtt()).toEqual(new Map([[HOST_ID, 0], [ID_A, 20], [ID_B, 20]]));
    expect(b.partyRtt().get(ID_B)).toBe(Math.round(b.stats.rttMs));
  });

  it("a client's own entry is its own measure, not what the host says of it", () => {
    const net = new FakeNetwork({ ...PERFECT_NETWORK, latencyMs: 10 }, 1);
    const [hostSide, clientSide] = net.createPair();
    hostSide.onEvent((data) => {
      const event = decodeWireEvent(data);
      if (event.t === MessageType.Ping) hostSide.sendEvent(encodeWireEvent({ t: MessageType.Pong, stamp: event.stamp, hostTick: 0 }));
    });
    const client = createClientSession(GAME, world(false), clientSide, () => net.now);
    hostSide.sendEvent(encodeWireEvent({ t: MessageType.Welcome, entityId: 7, tick: 0, protocolVersion: 1, levelId: "x" }));
    hostSide.sendEvent(encodeWireEvent({ t: MessageType.Named, entityId: 7, peerId: ID_A }));
    hostSide.sendEvent(encodeWireEvent({
      t: MessageType.PartyRtt,
      entries: [{ peerId: HOST_ID, rttMs: 0 }, { peerId: ID_A, rttMs: 999 }, { peerId: ID_B, rttMs: 77 }],
    }));
    net.advance(15);
    expect(client.partyRtt().get(ID_A)).toBeUndefined(); // not measured yet: the host's echo is not used
    for (let i = 0; i < 100; i++) {
      net.advance(1);
      client.tick(STAND);
    }
    expect(client.partyRtt()).toEqual(new Map([[HOST_ID, 0], [ID_A, 20], [ID_B, 77]]));
  });

  it("a client survives a malformed PartyRtt", () => {
    const net = new FakeNetwork(PERFECT_NETWORK, 1);
    const [hostSide, clientSide] = net.createPair();
    const client = createClientSession(GAME, world(false), clientSide, () => net.now);
    hostSide.sendEvent(new Uint8Array([MessageType.PartyRtt, 200, 1]).buffer);
    net.advance(1);
    expect(client.partyRtt().size).toBe(0);
  });

  it("an entry the host has not repeated for 5 s is unknown, and the client's own too once its pongs stop", () => {
    const { a, host, net, run } = party(10);
    run(2300);
    expect(a.partyRtt().has(HOST_ID)).toBe(true);
    // The host goes quiet: nothing ticks but the clock.
    net.advance(PARTY_RTT_STALE_MS + 500);
    expect(a.partyRtt().size).toBe(0);
    expect(host.peerCount).toBe(2);
  });

  it("a player who left is dropped", () => {
    const { a, host, run } = party(10);
    run(2300);
    expect(a.partyRtt().has(ID_B)).toBe(true);
    host.removePeer(ID_B);
    run(30); // the PlayerLeft arrives well before the next map
    expect(a.partyRtt().has(ID_B)).toBe(false);
    run(1100);
    expect(a.partyRtt()).toEqual(new Map([[HOST_ID, 0], [ID_A, 20]]));
  });
});
