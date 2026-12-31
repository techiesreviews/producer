import { test } from "node:test";
import assert from "node:assert/strict";
import { createRestreamLink, readRestreamEvent, restreamButton } from "../src/restream-link.mjs";

const origin = "https://producer.techies.tools";
const event = (text = "What should we try?", extra = {}) => JSON.stringify({ action: "event", timestamp: 1797350000, payload: { connectionIdentifier: "youtube:fixture", eventIdentifier: "not-unique", eventSourceId: 13, eventTypeId: 5, eventPayload: { author: { displayName: "Sample viewer" }, liveChatMessageId: "fixture-message", text }, ...extra } });
function fixture() {
  let time = 0; let next = 0;
  const jobs = new Map(), sockets = [], messages = [], calls = [];
  const timers = { setTimeout(fn, ms) { jobs.set(++next, { fn, at: time + ms }); return next; }, clearTimeout(id) { jobs.delete(id); } };
  const advance = async (ms) => { time += ms; for (const [id, job] of [...jobs]) if (job.at <= time) { jobs.delete(id); await job.fn(); } };
  const popup = { closed: false, location: { replace(url) { this.url = url; } }, close() { this.closed = true; } };
  const net = { async request(path, body) {
    calls.push({ path, body });
    if (path === "start") return { state: "fixture-state", url: "https://api.restream.io/login?state=fixture-state" };
    return { accessToken: `fixture-access-${calls.length}`, refreshToken: `fixture-refresh-${calls.length}`, expiresIn: 120 };
  }, socket(url) {
    const socket = { url, readyState: 0, close() { this.closed = true; }, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; }, emit(type, data) { this.handlers[type]?.(data); } };
    sockets.push(socket); return socket;
  } };
  const link = createRestreamLink({ origin, net, open: () => popup, now: () => time, timers, onMessage: (m) => messages.push(m) });
  const callback = (data = {}, from = popup, site = origin) => link.callback({ source: from, origin: site, data: { type: "producer-restream", state: "fixture-state", code: "fixture-code", ...data } });
  const connect = async () => { await link.connect(); await callback(); sockets.at(-1).emit("open"); };
  return { link, net, calls, sockets, messages, popup, callback, connect, advance, jobs };
}

test("only documented text events render; unknown, invalid, oversized, private events are ignored", () => {
  assert.equal(readRestreamEvent(event()).author, "Sample viewer");
  assert.equal(readRestreamEvent(event()).platform, "YouTube");
  for (const raw of ["bad JSON", "null", event("x", { eventTypeId: 999 }), event("x", { eventSourceId: 999 }), event("x".repeat(501)), JSON.stringify({ action: "reply_created", payload: { text: "ignored" } }), event("x", { eventSourceId: 2, eventTypeId: 4, eventPayload: { text: "secret", contentModifiers: { whisper: true } } })]) assert.equal(readRestreamEvent(raw), null);
});

test("failed revocation and destination problems remain on their control", async () => {
  const f = fixture(); await f.connect();
  f.net.request = async () => { throw Error("sensitive detail"); };
  await f.link.disconnect();
  const control = restreamButton({ stream: "restream", link: f.link.view() });
  assert.match(control.tip, /could not confirm sign-out/);
  assert.equal(f.jobs.size, 0);
  const destination = restreamButton({ stream: "restream", link: { phase: "waiting", available: true, reason: "Check the destination in Restream." } });
  assert.equal(destination.state, "error");
  assert.match(destination.tip, /Check the destination/);
});

test("popup origin/source/state checks, denial, single use and expiry precede exchange", async () => {
  const f = fixture();
  await f.link.connect();
  await f.callback({}, {}, origin);
  await f.callback({}, f.popup, "https://foreign.example");
  assert.equal(f.calls.length, 1);
  await f.callback({ state: "mismatch" });
  assert.equal(f.calls.length, 1);
  assert.equal(f.link.view().phase, "failed");
  const denied = fixture(); await denied.link.connect(); await denied.callback({ code: "", state: "" });
  assert.equal(denied.link.view().phase, "failed");
  assert.equal(denied.calls.length, 1);
  const good = fixture(); await good.connect(); await good.callback();
  assert.equal(good.calls.length, 2);
  const expired = fixture(); await expired.link.connect(); await expired.advance(300_001); await expired.callback();
  assert.equal(expired.calls.length, 1);
});

test("waiting, receiving, dedup and reconnect backoff work without an agent; late sockets are ignored", async () => {
  const f = fixture(); await f.connect();
  assert.equal(f.link.view().phase, "waiting");
  const first = f.sockets[0];
  first.emit("message", { data: event() }); first.emit("message", { data: event() }); first.emit("message", { data: "bad JSON" });
  assert.equal(f.messages.length, 1);
  assert.equal(f.link.view().phase, "on");
  first.emit("close", { code: 1006 });
  assert.equal(f.link.view().phase, "reconnecting");
  await f.advance(1000);
  assert.equal(f.sockets.length, 2);
  first.emit("message", { data: event("Late question?", { eventIdentifier: "late" }) });
  f.sockets[1].emit("open"); f.sockets[1].emit("message", { data: event() });
  assert.equal(f.messages.length, 1);
  assert.match(f.sockets[1].url, /^wss:\/\/chat.api.restream.io\/ws\?accessToken=/);
  assert.equal(typeof f.sockets[1].send, "undefined", "integration never sends chat upstream");
});

test("token rotation closes old socket; disconnect clears timers/tokens; late exchange is revoked", async () => {
  const f = fixture(); await f.connect();
  const first = f.sockets[0];
  await f.advance(90_000);
  assert.equal(f.calls.at(-1).path, "refresh");
  assert.equal(first.closed, true);
  assert.notEqual(f.sockets.at(-1).url, first.url);
  await f.link.disconnect();
  assert.equal(f.link.view().phase, "off");
  assert.equal(f.calls.at(-1).path, "disconnect");
  assert.equal(f.jobs.size, 0);
  await f.advance(500_000);
  assert.equal(f.link.view().phase, "off");
  const late = fixture(); await late.link.connect();
  let finish;
  const original = late.net.request;
  late.net.request = (path, body) => path === "exchange" ? new Promise((resolve) => { finish = resolve; }) : original(path, body);
  const pending = late.callback(); await late.link.disconnect();
  finish({ accessToken: "fixture-late", refreshToken: "fixture-late-r", expiresIn: 3600 }); await pending;
  assert.equal(late.link.view().phase, "off");
  assert.equal(late.sockets.length, 0);
  assert.equal(late.calls.at(-1).body.refreshToken, "fixture-late-r");
});

test("reconnect is bounded; heartbeat loss reconnects; refresh failure drops credentials", async () => {
  const f = fixture(); await f.connect();
  await f.advance(60_001);
  assert.equal(f.link.view().phase, "reconnecting");
  for (const delay of [1000, 2000, 4000, 8000, 16000, 30000]) {
    await f.advance(delay);
    f.sockets.at(-1).emit("close", { code: 1006 });
  }
  assert.equal(f.link.view().phase, "failed");
  const expired = fixture(); await expired.connect();
  expired.net.request = async () => { throw Error("sensitive upstream message"); };
  await expired.advance(90_000);
  assert.equal(expired.link.view().phase, "failed");
  assert.doesNotMatch(JSON.stringify(expired.link.view()), /sensitive|fixture-access|fixture-refresh/);
});

const connectionInfo = (connectionIdentifier, connectionUuid, status = "connected") => JSON.stringify({ action: "connection_info", payload: { connectionIdentifier, connectionUuid, status } });
const connectionClosed = (connectionUuid) => JSON.stringify({ action: "connection_closed", payload: { connectionUuid } });

for (const status of ["error", "connecting", "connected"]) for (const closeFirst of [false, true]) {
  test(`SL-1: retired ${status} status cannot replace the current destination (closed first: ${closeFirst})`, async () => {
    const f = fixture(); await f.connect();
    const emit = (data) => f.sockets.at(-1).emit("message", { data });
    emit(connectionInfo("youtube:fixture", "old"));
    if (closeFirst) emit(connectionClosed("old"));
    emit(connectionInfo("youtube:fixture", "replacement"));
    emit(connectionInfo("youtube:fixture", "old", status));
    emit(connectionClosed("old"));
    assert.equal(f.link.view().reason, "", "old status and close cannot change the healthy replacement");
    emit(connectionInfo("youtube:fixture", "replacement", "error"));
    assert.match(f.link.view().reason, /destination/, "current errors still show");
    emit(connectionInfo("youtube:fixture", "replacement"));
    assert.equal(f.link.view().reason, "", "current recovery still clears its error");
    emit(connectionClosed("replacement"));
    assert.match(f.link.view().reason, /destination/, "the replacement remains the current destination");
    f.sockets.at(-1).emit("close"); await f.advance(1000);
    f.sockets.at(-1).emit("open");
    emit(connectionInfo("youtube:fixture", "old", "error"));
    assert.equal(f.link.view().reason, "", "socket recovery within the same sign-in retains retired identities");
    await f.link.disconnect();
    await f.connect();
    emit(connectionInfo("youtube:fixture", "old", "error"));
    assert.match(f.link.view().reason, /destination/, "a new sign-in does not inherit retired identities");
    await f.link.disconnect();
  });
}

test("R1-4: only the current destination UUID closes; replacement open clears its warning", async () => {
  const f = fixture(); await f.connect();
  const emit = (data) => f.sockets.at(-1).emit("message", { data });
  emit(connectionInfo("youtube:fixture", "old-connection"));
  emit(connectionInfo("youtube:fixture", "replacement"));
  emit(connectionClosed("old-connection"));
  assert.equal(f.link.view().reason, "", "old close cannot break the replacement");
  emit(connectionClosed("unknown-connection"));
  emit(JSON.stringify({ action: "connection_info", payload: { status: "error" } }));
  assert.equal(f.link.view().reason, "", "unknown and malformed connection events are ignored");
  emit(connectionClosed("replacement"));
  assert.match(f.link.view().reason, /destination/);
  emit(connectionInfo("youtube:fixture", "new-replacement"));
  assert.equal(f.link.view().reason, "");
  emit(connectionInfo("twitch:fixture", "twitch-error", "error"));
  emit(connectionInfo("youtube:fixture", "new-replacement"));
  assert.match(f.link.view().reason, /destination/, "one healthy destination cannot clear another's error");
  emit(connectionInfo("twitch:fixture", "twitch-replacement"));
  assert.equal(f.link.view().reason, "");
  await f.link.disconnect();
  await f.connect();
  emit(connectionClosed("new-replacement"));
  assert.equal(f.link.view().reason, "", "new sign-in does not inherit destination identities");
  await f.link.disconnect();
});

test("R1-8: temporary configuration failure is retryable, missing configuration stays unavailable", async () => {
  const f = fixture(); const original = f.net.request;
  f.net.request = async () => { throw Error("fixture temporary failure"); };
  await f.link.configuration();
  assert.notEqual(f.link.view().available, false);
  let control = restreamButton({ stream: "restream", link: f.link.view() });
  assert.equal(control.off, "");
  assert.match(control.text, /try again/);
  f.net.request = original;
  await f.connect();
  assert.equal(f.link.view().phase, "waiting");
  await f.link.disconnect();
  f.net.request = async () => ({ available: false });
  await f.link.configuration();
  control = restreamButton({ stream: "restream", link: f.link.view() });
  assert.match(control.text, /not available yet/);
  assert.ok(control.off);
});

test("overlapping cancelled exchange and new grant never replaces the new token pair", async () => {
  const f = fixture(); await f.link.connect();
  const original = f.net.request; let finish;
  f.net.request = (path, body) => path === "exchange" ? new Promise((resolve) => { finish = resolve; }) : original(path, body);
  const old = f.callback();
  await f.link.disconnect();
  f.net.request = original;
  await f.connect();
  const current = f.sockets.at(-1);
  finish({ accessToken: "fixture-obsolete", refreshToken: "fixture-obsolete-r", expiresIn: 3600 });
  await old;
  assert.equal(f.sockets.at(-1), current);
  assert.equal(f.link.view().phase, "waiting");
  assert.equal(f.calls.at(-1).body.refreshToken, "fixture-obsolete-r");
  await f.link.disconnect();
});


test("R2-6: the first socket opening establishes a session; refresh and recovery retain that boundary", async () => {
  const f = fixture();
  await f.link.connect();
  assert.equal(f.link.view().established, false);
  let finish;
  const original = f.net.request;
  f.net.request = (path, body) => path === "exchange" ? new Promise((resolve) => { finish = resolve; }) : original(path, body);
  const pending = f.callback();
  assert.equal(f.link.view().established, false, "popup approval is not an established chat session");
  finish({ accessToken: "fixture-initial", refreshToken: "fixture-initial-r", expiresIn: 120 }); await pending;
  assert.equal(f.link.view().established, false, "initial socket handshake is still cancellable");
  f.sockets.at(-1).emit("close"); await f.advance(1000);
  assert.equal(f.link.view().established, false, "initial handshake retry is still cancellable");
  f.sockets.at(-1).emit("open");
  assert.equal(f.link.view().established, true);
  f.net.request = original;
  await f.advance(89_000);
  assert.equal(f.link.view().phase, "connecting");
  assert.equal(f.link.view().established, true, "refresh handshake belongs to the established session");
  f.sockets.at(-1).emit("close");
  assert.equal(f.link.view().established, true, "reconnect belongs to the established session");
  await f.link.disconnect();
  assert.equal(f.link.view().established, false);
  assert.equal(f.jobs.size, 0);
});

test("a signed-in chat button says that pressing it disconnects, and clears the chat once a session was open", async () => {
  const f = fixture();
  const tip = () => restreamButton({ stream: "restream", link: f.link.view() }).tip;
  await f.link.connect(); await f.callback();
  assert.equal(f.link.view().phase, "connecting");
  assert.match(tip(), /^Disconnect\. /, "before the first opening there is no chat to clear");
  f.sockets.at(-1).emit("open");
  assert.match(tip(), /^Disconnect and clear chat\. /, "waiting for messages");
  f.sockets.at(-1).emit("message", { data: event() });
  assert.equal(f.link.view().phase, "on");
  assert.match(tip(), /^Disconnect and clear chat\. /, "connected");
  f.sockets.at(-1).emit("close");
  assert.equal(f.link.view().phase, "reconnecting");
  assert.match(tip(), /^Disconnect and clear chat\. /, "reconnecting");
  const problem = restreamButton({ stream: "restream", link: { phase: "waiting", available: true, established: true, reason: "Check your live stream in Restream." } });
  assert.equal(problem.tip, "Check your live stream in Restream. Disconnect and clear chat.");
  await f.link.disconnect();
});

test("a first connection that drops before it opens promises no clearing: pressing keeps the questions", async () => {
  const f = fixture();
  await f.link.connect(); await f.callback();
  f.sockets.at(-1).emit("close");
  assert.deepEqual([f.link.view().phase, f.link.view().established], ["reconnecting", false]);
  assert.match(restreamButton({ stream: "restream", link: f.link.view() }).tip, /^Disconnect\. /);
  await f.link.disconnect();
});
