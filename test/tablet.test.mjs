// The tablet screen (TOOLS-173), the pages' side without a browser: the link that pairs, comes back and ends, and the
// sender that sends a changed screen once. test/browser/tablet.mjs tries both pages together.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeTimers } from "./fakes.mjs";
import { nodeSockets, pairSite } from "./pair-kit.mjs";
import { createPairLink, PAIR_PING_MS } from "../src/pair-link.mjs";
import { isPairCode, PAIR_CODE_MS, PAIR_LIMITS, PAIR_SIDE } from "../src/pair-protocol.mjs";
import { createTabletSender, pressForTablet, tabletKey, tabletText, TABLET_SEND_MS } from "../src/tablet-host.mjs";

let clients = 0;

function side(name, site, now) {
  const net = nodeSockets(site);
  const timers = fakeTimers(now);
  const states = [];
  const heard = [];
  const it = { net, timers, states, heard, fresh: 0, tried: 0, offline: false };
  const socket = (protocols) => { it.tried += 1; if (it.offline) throw new Error("offline"); return net.socket(protocols); };
  it.link = createPairLink({ side: name, socket, timers, onChange: (v) => states.push(v.state), onFresh: () => { it.fresh += 1; }, onMessage: (m) => heard.push(m) });
  return it;
}
function two() {
  const now = { t: Date.now() };
  const site = pairSite({ now, ip: `203.0.113.${++clients}` });
  return { site, now, host: side(PAIR_SIDE.host, site, now), tablet: side(PAIR_SIDE.tablet, site, now) };
}
async function joined() {
  const it = two();
  it.host.link.start();
  await it.site.flush();
  it.tablet.link.start(it.host.link.view().code);
  await it.site.flush();
  assert.deepEqual([it.host.link.view().state, it.tablet.link.view().state], ["on", "on"]);
  return it;
}

test("a computer gets a code, a tablet joins with it, and screens and taps cross", async () => {
  const { host, tablet, site } = two();
  host.link.start();
  assert.equal(host.link.view().state, "opening");
  await site.flush();
  const { state, code } = host.link.view();
  assert.equal(state, "waiting");
  assert.ok(isPairCode(code));
  tablet.link.start(code);
  await site.flush();
  assert.deepEqual([host.states, tablet.states], [["opening", "waiting", "on"], ["opening", "on"]]);
  assert.equal(host.link.send({ type: "screen", main: "a private question" }), true);
  tablet.link.send({ type: "tap", do: "asked", key: "k" });
  await site.flush();
  assert.deepEqual(tablet.heard, [{ type: "screen", main: "a private question" }]);
  assert.deepEqual(host.heard, [{ type: "tap", do: "asked", key: "k" }]);
  assert.doesNotMatch(JSON.stringify(site.stored()), /private question|asked/, "the server keeps neither");
});

test("a wrong code is refused, and the next try with the right one works", async () => {
  const { host, tablet, site } = two();
  host.link.start();
  await site.flush();
  tablet.link.start(host.link.view().code === "222222" ? "333333" : "222222");
  await site.flush();
  assert.equal(tablet.link.view().state, "refused");
  tablet.link.start(host.link.view().code);
  await site.flush();
  assert.equal(tablet.link.view().state, "on");
});

test("a tablet that loses its network comes back by itself, without a code", async () => {
  const { host, tablet, site } = await joined();
  await tablet.net.made.at(-1).drop();
  await site.flush();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["away", "lost"]);
  assert.equal(tablet.link.send({ type: "tap", do: "asked" }), false, "a tap meanwhile goes nowhere, not later");
  await tablet.timers.tick(500);
  await site.flush();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["on", "on"]);
});

test("a computer that loses its network comes back too, and a woken page does not wait for its turn", async () => {
  const { host, tablet, site } = await joined();
  await host.net.made.at(-1).drop();
  await site.flush();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["lost", "away"]);
  host.link.wake();
  await site.flush();
  assert.deepEqual([host.link.view().state, tablet.link.view().state], ["on", "on"]);
});

test("a network that dies without a word is noticed by the missing answer to the keepalive", async () => {
  const { tablet, site } = await joined();
  await tablet.timers.tick(PAIR_PING_MS);
  await site.flush();
  assert.equal(tablet.link.view().state, "on", "an answered keepalive changes nothing");
  tablet.net.made.at(-1).send = () => {};
  await tablet.timers.tick(PAIR_PING_MS * 2);
  assert.ok(tablet.states.includes("lost"));
});

test("a tablet back after a silent drop gets the whole screen, though the computer never saw it leave", async () => {
  const { host, tablet, site } = await joined();
  assert.equal(host.fresh, 1);
  // The network is gone without a word: nothing goes out any more, not even the goodbye.
  const dead = tablet.net.made.at(-1);
  dead.send = () => {};
  dead.close = () => { dead.readyState = 3; };
  await tablet.timers.tick(PAIR_PING_MS * 2);
  await tablet.timers.tick(500);
  await site.flush();
  assert.equal(tablet.link.view().state, "on");
  assert.deepEqual(host.states, ["opening", "waiting", "on"], "the computer was connected all along");
  assert.equal(host.fresh, 2, "and is asked for the whole screen again");
});

for (const [who, other] of [["host", "tablet"], ["tablet", "host"]]) {
  test(`the ${who} disconnects while its network is away: the room ends as soon as it can be told`, async () => {
    const it = await joined();
    it[who].offline = true;
    await it[who].net.made.at(-1).drop();
    await it.site.flush();
    it[who].link.stop();
    await it.site.flush();
    assert.deepEqual([it[who].link.view().state, it[other].link.view().state], ["off", "away"]);
    it[who].offline = false;
    await it[who].timers.tick(10_000);
    await it.site.flush();
    assert.deepEqual([it[who].link.view().state, it[other].link.view().state], ["off", "ended"]);
    assert.deepEqual(it.site.stored().filter((kept) => Object.keys(kept).length), []);
  });
}

test("a goodbye that gets lost on a dead connection is said again", async () => {
  const { host, tablet, site } = await joined();
  const dead = tablet.net.made.at(-1);
  dead.send = () => {};
  dead.close = () => { dead.readyState = 3; };
  tablet.link.stop();
  await site.flush();
  assert.deepEqual([tablet.link.view().state, host.link.view().state], ["off", "on"]);
  await tablet.timers.tick(6_000);
  await site.flush();
  assert.equal(host.link.view().state, "ended");
  assert.deepEqual(site.stored().filter((kept) => Object.keys(kept).length), []);
  const tries = tablet.net.made.length;
  await tablet.timers.tick(60_000);
  assert.equal(tablet.net.made.length, tries, "once it is heard, nothing more is sent");
});

test("a goodbye gives up after about five minutes without a network: the room then goes at its own end", async () => {
  const { host, tablet, site } = await joined();
  tablet.offline = true;
  await tablet.net.made.at(-1).drop();
  await site.flush();
  tablet.link.stop();
  for (let i = 0; i < 24; i++) await tablet.timers.tick(10_000);
  const before = tablet.tried;
  await tablet.timers.tick(10_000);
  assert.ok(tablet.tried > before, "after four minutes it still tries");
  for (let i = 0; i < 15; i++) await tablet.timers.tick(10_000);
  tablet.offline = false;
  const made = tablet.net.made.length;
  await tablet.timers.tick(60_000);
  await site.flush();
  assert.equal(tablet.net.made.length, made, "no more tries");
  assert.equal(host.link.view().state, "away");
  assert.equal(site.stored().filter((kept) => Object.keys(kept).length).length, 1);
});

test("a tablet that goes back while it is still joining does not leave the computer paired with nobody", async () => {
  const { host, tablet, site } = two();
  host.link.start();
  await site.flush();
  tablet.link.start(host.link.view().code);
  tablet.link.stop();
  await site.flush();
  assert.deepEqual([tablet.link.view().state, host.link.view().state], ["off", "ended"]);
});

for (const [who, other] of [["host", "tablet"], ["tablet", "host"]]) {
  test(`the ${who} disconnects: both sides end, and the code and tickets are gone`, async () => {
    const it = await joined();
    it[who].link.stop();
    await it.site.flush();
    assert.deepEqual([it[who].link.view(), it[other].link.view()], [{ state: "off", code: "" }, { state: "ended", code: "" }]);
    assert.deepEqual(it.site.stored().filter((kept) => Object.keys(kept).length), []);
    await it[other].timers.tick(60_000);
    assert.equal(it[other].link.view().state, "ended", "and it does not come back by itself");
  });
}

test("a code nobody typed in ten minutes no longer works", async () => {
  const { host, tablet, now, site } = two();
  host.link.start();
  await site.flush();
  const { code } = host.link.view();
  now.t += PAIR_CODE_MS + 1;
  tablet.link.start(code);
  await site.flush();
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

test("a text that is too long is cut with a mark, never through a two-part character", () => {
  for (const [max, args] of [[600, []], [120, [120]]]) {
    const cut = tabletText(`${"x".repeat(max - 2)}😀tail`, ...args);
    assert.equal(cut, `${"x".repeat(max - 2)}…`);
    assert.equal(tabletText("x".repeat(max), ...args), "x".repeat(max));
  }
});

test("Asked and Skip press the computer's button for the card they were meant for, whatever its text", () => {
  const pressed = [];
  const rows = [{ dataset: { act: "alt-1" }, querySelector: () => ({ textContent: "What  went\twrong?" }), click: () => pressed.push("alt") }];
  const $ = (id) => ({ click: () => pressed.push(id), children: rows });
  for (const key of ["question:1:How  did you\tprice it?", `question:2:${"long ".repeat(400)}`]) {
    const tap = JSON.parse(JSON.stringify({ do: "asked", key: tabletKey(key) }));
    assert.ok(JSON.stringify(tap).length < PAIR_LIMITS.tablet, "the room passes it on");
    assert.equal(pressForTablet($, tap, { phase: "live", key }), true);
    assert.equal(pressForTablet($, { ...tap, do: "skip" }, { phase: "live", key }), true);
    assert.equal(pressForTablet($, tap, { phase: "live", key: "question:3:Another" }), false, "a card that is gone");
    assert.equal(pressForTablet($, tap, { phase: "ended", key }), false);
  }
  assert.equal(pressForTablet($, { do: "asked", key: "" }, { phase: "live", key: null }), false, "no card");
  assert.equal(pressForTablet($, { do: "alt", act: "alt-1", text: "What went wrong?" }, { phase: "live" }), true);
  assert.equal(pressForTablet($, { do: "alt", act: "alt-1", text: "Something else" }, { phase: "live" }), false, "a row that changed");
  assert.deepEqual(pressed, ["askedBtn", "skipBtn", "askedBtn", "skipBtn", "alt"]);
});
