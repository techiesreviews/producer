// Pair a tablet (TOOLS-173), the server's side: a code works once, ends, and cannot be guessed; the room passes the
// screen and the taps and stores neither.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastServer, relayWith, T0 } from "./fakes.mjs";
import { pairs } from "./runtime.mjs";
import { isPairCode, newPairCode, PAIR_CLOSE, PAIR_CODE_MS, PAIR_LIMITS, PAIR_PROTOCOL, pairCodeOf, pairProtocols, readPairProtocols, showPairCode, pairAddress } from "../src/pair-protocol.mjs";
import { RELAY_CLOSE, TOKEN_MAX_AGE_MS } from "../src/protocol.mjs";

const { default: worker } = await import("../src/worker.mjs");
const SITE = "https://producer.techies.tools";
const CODE = "K7M4QX";
const SECRET = "a private question nobody may store";
const parsed = (ws) => ws.sent.map((m) => (typeof m === "string" ? JSON.parse(m) : m));
const last = (ws) => parsed(ws).at(-1);

/** A room on a fake object. enter(room) connects a side and returns { response, ws }. */
function roomWith(now = { t: T0 }) {
  const kit = relayWith(now);
  const enter = async (room) => {
    const response = await kit.relay.fetch(new Request("https://relay/pair", { headers: { Upgrade: "websocket", "X-Pair": JSON.stringify({ code: CODE, ...room }) } }));
    return { response, ws: response.status === 101 ? lastServer() : null };
  };
  const say = (ws, message) => kit.relay.webSocketMessage(ws, typeof message === "string" ? message : JSON.stringify(message));
  return { ...kit, now, enter, say };
}
async function paired(now) {
  const room = roomWith(now);
  const host = (await room.enter({ side: "host" })).ws;
  const tablet = (await room.enter({ side: "tablet" })).ws;
  return { ...room, host, tablet, hostTicket: parsed(host)[0].ticket, tabletTicket: parsed(tablet)[0].ticket };
}

test("a code: six letters and digits nobody mixes up, read back however it is typed", () => {
  // Feed distinct draws. Two real random draws can legitimately give the same code.
  const codes = Array.from({ length: 500 }, (_, i) => newPairCode((bytes) => {
    bytes.set([i % 29, Math.floor(i / 29), 28, 27, 26, 25]);
    return bytes;
  }));
  for (const code of codes) assert.match(code, /^[2-9A-HJKMNP-TW-Z]{6}$/);
  assert.equal(new Set(codes).size, 500);
  assert.equal(pairCodeOf(" k7m-4qx "), CODE);
  assert.equal(showPairCode(CODE), "K7M 4QX");
  for (const wrong of ["", "K7M4Q", "K7M4QXX", "K7M4Q0", "K7M4QI", "k7m4qx"]) assert.equal(isPairCode(wrong), false, wrong);
});

test("the socket's subprotocols carry the side, the code and the ticket, and nothing else gets through", () => {
  const ticket = "t".repeat(43);
  assert.deepEqual(readPairProtocols(pairProtocols({ side: "host" }).join(", ")), { side: "host", code: "", ticket: "" });
  assert.deepEqual(readPairProtocols(pairProtocols({ side: "tablet", code: CODE, ticket }).join(", ")), { side: "tablet", code: CODE, ticket });
  for (const bad of ["", "producer, s.host", "producer-pair", "producer-pair, s.guest", "producer-pair, s.tablet", "producer-pair, s.tablet, c.nope", `producer-pair, s.host, c.${CODE}`, `producer-pair, s.host, k.${ticket}`, `producer-pair, s.host, c.${CODE}, k.short`]) {
    assert.equal(readPairProtocols(bad), null, bad);
  }
});

test("a code works once: the first tablet joins, a second one and a wrong code are refused", async () => {
  const { response, ws: host } = await roomWith().enter({ side: "host" });
  assert.equal(response.headers.get("Sec-WebSocket-Protocol"), PAIR_PROTOCOL);
  assert.deepEqual(parsed(host).map((m) => m.type), ["code", "other"]);

  const room = await paired();
  assert.deepEqual(parsed(room.tablet).map((m) => [m.type, m.on]), [["joined", undefined], ["other", true]]);
  assert.deepEqual(last(room.host), { type: "other", on: true });
  const second = (await room.enter({ side: "tablet" })).ws;
  assert.equal(second.code, PAIR_CLOSE.refused);
  assert.equal(last(room.tablet).type, "other", "the first tablet stays");

  const empty = roomWith();
  const guess = (await empty.enter({ side: "tablet" })).ws;
  assert.equal(guess.code, PAIR_CLOSE.refused);
  assert.equal(empty.ctx.storage.data.size, 0, "a wrong guess writes nothing");
});

test("two tablets that type the same code at the same moment: one gets in", async () => {
  const room = roomWith();
  await room.enter({ side: "host" });
  const both = await Promise.all([1, 2].map(async () => (await room.relay.fetch(new Request("https://relay/pair", { headers: { Upgrade: "websocket", "X-Pair": JSON.stringify({ side: "tablet", code: CODE }) } }))).status));
  assert.deepEqual(both, [101, 101]);
  assert.deepEqual(pairs.slice(-2).map((pair) => pair[1].code).sort(), [PAIR_CLOSE.refused, undefined], "the other is refused, not swapped in");
});

test("a code nobody typed ends after ten minutes; a paired room after eight hours", async () => {
  const room = roomWith();
  const host = (await room.enter({ side: "host" })).ws;
  assert.equal(room.ctx.alarm, T0 + PAIR_CODE_MS);
  room.now.t = T0 + PAIR_CODE_MS;
  const late = (await room.enter({ side: "tablet" })).ws;
  assert.equal(late.code, PAIR_CLOSE.refused, "refused before the alarm too");
  await room.relay.alarm();
  assert.equal(host.code, RELAY_CLOSE.ended);
  assert.equal(room.ctx.storage.data.size, 0);

  const long = await paired({ t: T0 });
  assert.equal(long.ctx.alarm, T0 + TOKEN_MAX_AGE_MS);
  long.now.t = T0 + PAIR_CODE_MS;
  await long.relay.alarm();
  assert.equal(long.ctx.getWebSockets().length, 2, "an early alarm changes nothing");
});

test("the screen goes to the tablet and a tap to the computer, and the room stores neither", async () => {
  const { ctx, host, tablet, say } = await paired();
  await say(host, { type: "screen", screen: { main: SECRET } });
  assert.deepEqual(last(tablet), { type: "screen", screen: { main: SECRET } });
  await say(tablet, { type: "tap", act: "asked", key: SECRET });
  assert.deepEqual(last(host), { type: "tap", act: "asked", key: SECRET });
  assert.deepEqual([...ctx.storage.data.keys()], ["pair"]);
  const note = ctx.storage.data.get("pair");
  assert.deepEqual(Object.keys(note).sort(), ["createdAt", "expiresAt", "host", "tablet"]);
  const stored = JSON.stringify(note);
  for (const secret of [SECRET, CODE, parsed(host)[0].ticket, parsed(tablet)[0].ticket]) assert.ok(!stored.includes(secret), "no words, code or ticket in storage");
});

test("neither side can send the other's messages, too much, or nonsense", async () => {
  const { host, tablet, say } = await paired();
  const [a, b] = [host.sent.length, tablet.sent.length];
  await say(tablet, { type: "screen", screen: {} });
  await say(host, { type: "tap", act: "end" });
  await say(tablet, { type: "tap", act: "x".repeat(PAIR_LIMITS.tablet) });
  await say(host, { type: "screen", screen: "x".repeat(PAIR_LIMITS.host) });
  await say(tablet, "not json");
  await say(tablet, "null");
  assert.deepEqual([host.sent.length, tablet.sent.length], [a, b]);
});

test("a side that drops comes back with its ticket, without a new code; the other hears both", async () => {
  const room = await paired();
  room.tablet.closed = true;
  await room.relay.webSocketClose(room.tablet, 1006);
  assert.deepEqual(last(room.host), { type: "other", on: false });
  const back = (await room.enter({ side: "tablet", ticket: room.tabletTicket })).ws;
  assert.deepEqual(parsed(back), [{ type: "other", on: true }]);
  assert.deepEqual(last(room.host), { type: "other", on: true });
  const swapped = (await room.enter({ side: "host", ticket: room.tabletTicket })).ws;
  assert.equal(swapped.code, RELAY_CLOSE.ended, "a tablet's ticket does not open the computer's side");
});

test("Disconnect on either side ends the room: both close, the note is gone and the tickets are worth nothing", async () => {
  for (const side of ["host", "tablet"]) {
    const room = await paired();
    await room.say(room[side], { type: "end" });
    for (const ws of [room.host, room.tablet]) assert.equal(ws.code, RELAY_CLOSE.ended);
    assert.equal(room.ctx.storage.data.size, 0);
    const back = (await room.enter({ side: "tablet", ticket: room.tabletTicket })).ws;
    assert.equal(back.code, RELAY_CLOSE.ended);
  }
});

/** The Worker with rooms that record who came; `taken` answers 409 that many times first. */
function site({ taken = 0 } = {}) {
  const rooms = [];
  let left = taken;
  return {
    rooms,
    RELAY: {
      idFromName: (name) => name,
      get: (name) => ({ fetch: async (_, { headers }) => { rooms.push({ name, ...JSON.parse(headers["X-Pair"]) }); return new Response("", { status: left-- > 0 ? 409 : 200 }); } }),
    },
  };
}
const ask = (env, protocols, headers = {}) => worker.fetch(new Request(`${SITE}/api/pair`, { headers: { Upgrade: "websocket", Origin: SITE, "Sec-WebSocket-Protocol": protocols.join(", "), ...headers } }), env);

test("/api/pair: a new code per computer, drawn again when it is in use; other sites and nonsense stay out", async (t) => {
  let draws = 0;
  t.mock.method(crypto, "getRandomValues", (bytes) => bytes.fill(++draws));
  const env = site({ taken: 1 });
  await ask(env, pairProtocols({ side: "host" }), { "cf-connecting-ip": "2001:db8:9:1::1" });
  assert.equal(env.rooms.length, 2);
  assert.equal(draws, 2);
  assert.notEqual(env.rooms[0].code, env.rooms[1].code);
  assert.ok(env.rooms.every((r) => isPairCode(r.code) && /^[0-9a-f]{64}$/.test(r.name) && r.name !== r.code));
  for (const [headers, status] of [[{ Origin: "https://elsewhere.example" }, 403], [{ Origin: "" }, 403], [{ Upgrade: "" }, 426], [{ "Sec-WebSocket-Protocol": "producer" }, 401], [{ "Sec-WebSocket-Protocol": `producer-pair, s.host, c.${CODE}` }, 401]]) {
    const untouched = site();
    assert.equal((await ask(untouched, pairProtocols({ side: "host" }), headers)).status, status);
    assert.equal(untouched.rooms.length, 0);
  }
});

test("/api/pair: a typed code gets ten tries a minute; a tablet that comes back with its ticket is not counted", async () => {
  const env = site();
  const from = { "cf-connecting-ip": "2001:db8:9:2::1" };
  for (let i = 0; i < 10; i++) await ask(env, pairProtocols({ side: "tablet", code: CODE }), from);
  assert.equal(env.rooms.length, 10);
  const refused = await ask(env, pairProtocols({ side: "tablet", code: CODE }), from);
  assert.equal(refused.status, 101);
  const server = lastServer();
  assert.equal(server.code, PAIR_CLOSE.tries);
  assert.equal(env.rooms.length, 10, "the eleventh never reaches a room");
  await ask(env, pairProtocols({ side: "tablet", code: CODE, ticket: "t".repeat(43) }), from);
  assert.equal(env.rooms.length, 11);
});

test("the address beside the code: the site's own, and none that only this computer can reach", () => {
  const shown = (url) => pairAddress(new URL(url));
  assert.equal(shown("https://producer.techies.tools/"), "producer.techies.tools");
  assert.equal(shown("http://192.168.1.20:8787/"), "192.168.1.20:8787", "a tablet on the same network can open this one");
  for (const protocol of ["http", "https"]) for (const host of ["localhost", "producer.localhost", "127.0.0.1", "127.0.1.1", "0.0.0.0", "[::1]"]) {
    assert.equal(shown(`${protocol}://${host}:8787/`), "", `${protocol} ${host}`);
  }
});
