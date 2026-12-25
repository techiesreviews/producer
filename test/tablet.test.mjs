// The tablet screen (TOOLS-173), the pages' side without a browser: the link that pairs, comes back and ends, and the
// sender that sends a changed screen once. test/browser/tablet.mjs tries both pages together.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeTimers } from "./fakes.mjs";
import { nodeSockets, pairSite } from "./pair-kit.mjs";
import { createPairLink, PAIR_PING_MS } from "../src/pair-link.mjs";
import { isPairCode, PAIR_CODE_MS, PAIR_SIDE } from "../src/pair-protocol.mjs";
import { createTabletSender, TABLET_SEND_MS } from "../src/tablet-host.mjs";

let clients = 0;
/** Long enough for the scrambling (which runs beside this thread) and the messages after it. */
const rest = () => new Promise((done) => { setTimeout(done, 25); });

function side(name, site, now) {
  const net = nodeSockets(site);
  const timers = fakeTimers(now);
  const states = [];
  const heard = [];
  const link = createPairLink({ side: name, socket: net.socket, timers, onChange: (v) => states.push(v.state), onMessage: (m) => heard.push(m) });
  return { link, net, timers, states, heard };
}
function two() {
  const now = { t: Date.now() };
  const site = pairSite({ now, ip: `203.0.113.${++clients}` });
  return { site, now, host: side(PAIR_SIDE.host, site, now), tablet: side(PAIR_SIDE.tablet, site, now) };
}
async function joined() {
  const it = two();
  it.host.link.start();
  await rest();
  it.tablet.link.start(it.host.link.view().code);
  await rest();
  assert.deepEqual([it.host.link.view().state, it.tablet.link.view().state], ["on", "on"]);
  return it;
}

test("a computer gets a code, a tablet joins with it, and screens and taps cross", async () => {
  const { host, tablet, site } = two();
  host.link.start();
  assert.equal(host.link.view().state, "opening");
  await rest();
  const { state, code } = host.link.view();
  assert.equal(state, "waiting");
  assert.ok(isPairCode(code));
  tablet.link.start(code);
  await rest();
  assert.deepEqual([host.states, tablet.states], [["opening", "waiting", "on"], ["opening", "on"]]);
  assert.equal(host.link.send({ type: "screen", main: "a private question" }), true);
  tablet.link.send({ type: "tap", do: "asked", key: "k" });
  await rest();
  assert.deepEqual(tablet.heard, [{ type: "screen", main: "a private question" }]);
  assert.deepEqual(host.heard, [{ type: "tap", do: "asked", key: "k" }]);
  assert.doesNotMatch(JSON.stringify(site.stored()), /private question|asked/, "the server keeps neither");
});

test("a wrong code is refused, and the next try with the right one works", async () => {
  const { host, tablet } = two();
  host.link.start();
  await rest();
  tablet.link.start("222222");
  await rest();
  assert.equal(tablet.link.view().state, "refused");
  tablet.link.start(host.link.view().code);
  await rest();
  assert.equal(tablet.link.view().state, "on");
});

test("a tablet that loses its network comes back by itself, without a code", async () => {
  const { host, tablet } = await joined();
  await tablet.net.made.at(-1).drop();
  await rest();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["away", "lost"]);
  assert.equal(tablet.link.send({ type: "tap", do: "asked" }), false, "a tap meanwhile goes nowhere, not later");
  await tablet.timers.tick(500);
  await rest();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["on", "on"]);
});

test("a computer that loses its network comes back too, and a woken page does not wait for its turn", async () => {
  const { host, tablet } = await joined();
  await host.net.made.at(-1).drop();
  await rest();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["lost", "away"]);
  host.link.wake();
  await rest();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["on", "on"]);
});

test("a network that dies without a word is noticed by the missing answer to the keepalive", async () => {
  const { tablet } = await joined();
  await tablet.timers.tick(PAIR_PING_MS);
  await rest();
  assert.equal(tablet.link.view().state, "on", "an answered keepalive changes nothing");
  tablet.net.made.at(-1).send = () => {};
  await tablet.timers.tick(PAIR_PING_MS * 2);
  assert.ok(tablet.states.includes("lost"));
});

for (const [who, other] of [["host", "tablet"], ["tablet", "host"]]) {
  test(`the ${who} disconnects: both sides end, and the code and tickets are gone`, async () => {
    const it = await joined();
    it[who].link.stop();
    await rest();
    assert.deepEqual([it[who].link.view(), it[other].link.view()], [{ state: "off", code: "" }, { state: "ended", code: "" }]);
    assert.deepEqual(it.site.stored().filter((kept) => Object.keys(kept).length), []);
    await it[other].timers.tick(60_000);
    assert.equal(it[other].link.view().state, "ended", "and it does not come back by itself");
  });
}

test("a code nobody typed in ten minutes no longer works", async () => {
  const { host, tablet, now } = two();
  host.link.start();
  await rest();
  const { code } = host.link.view();
  now.t += PAIR_CODE_MS + 1;
  tablet.link.start(code);
  await rest();
  assert.equal(tablet.link.view().state, "refused");
});

test("no connection at all: the computer says so and can try again", () => {
  const link = createPairLink({ side: PAIR_SIDE.host, socket: () => { throw new Error("offline"); } });
  link.start();
  assert.equal(link.view().state, "failed");
});

test("the sender: a change goes at once, more changes travel as one, and the same screen never twice", async () => {
  const now = { t: 1_000 };
  const timers = fakeTimers(now);
  let screen = { n: 1 };
  let open = true;
  const sent = [];
  const sender = createTabletSender({ read: () => screen, send: (s) => { if (open) sent.push(s.n); return open; }, now: () => now.t, timers });
  sender.changed();
  assert.deepEqual(sent, [1]);
  for (screen of [{ n: 2 }, { n: 3 }]) sender.changed();
  assert.deepEqual(sent, [1]);
  await timers.tick(TABLET_SEND_MS);
  assert.deepEqual(sent, [1, 3]);
  await timers.tick(1_000);
  sender.changed();
  assert.deepEqual(sent, [1, 3], "nothing new, nothing sent");
  open = false;
  screen = { n: 4 };
  sender.changed();
  open = true;
  await timers.tick(1_000);
  sender.changed();
  assert.deepEqual(sent, [1, 3, 4], "a screen that did not get out is sent later");
  sender.fresh();
  assert.deepEqual(sent, [1, 3, 4, 4], "a tablet that comes back gets all of it");
});
