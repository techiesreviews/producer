// The viewer chat (src/chat.mjs, TOOLS-336): the check both sides run on the agent's post_chat, the page's model (the
// button's phase, the messages, the question on the card, the agent's pick, Use, Answered and Skip) and the words on
// the setup's Connect Restream chat button. Made-up names only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeTimers } from "./fakes.mjs";
import { CHAT_LIMITS, CHAT_WAIT_MS, chatButton, chatStampOf, createChat, readChat } from "../src/chat.mjs";

test("direct chat works without AI; consent binds picks to a session and known messages", () => {
  const chat = createChat();
  chat.directState("waiting");
  chat.directMessage({ author: "Sample viewer", text: "How would you start?", platform: "YouTube", time: "2026-12-15T19:00:00Z" });
  assert.equal(chat.view().messages.length, 1);
  assert.equal(chat.aiContext(), null);
  const message = { author: "Sample viewer", text: "How would you start?", platform: "YouTube", time: "2026-12-15T19:00:00Z", pick: "Fits the opening" };
  assert.ok(chat.agentPost({ messages: [message] }).error);
  chat.setPicks(true);
  const first = chat.aiContext();
  assert.equal(first.messages.length, 1);
  assert.ok(chat.agentPost({ chatSession: "old-session", messages: [message] }).error);
  assert.ok(chat.agentPost({ chatSession: first.session, messages: [{ ...message, text: "Invented question?" }] }).error);
  assert.equal(chat.agentPost({ chatSession: first.session, messages: [message] }).result.shown, 1);
  assert.equal(chat.view().pick.text, message.text);
  chat.setPicks(false);
  assert.equal(chat.view().pick, null);
  assert.ok(chat.agentPost({ chatSession: first.session, messages: [message] }).error);
  chat.setPicks(true);
  assert.notEqual(chat.aiContext().session, first.session);
  chat.agentLink("off");
  assert.equal(chat.view().phase, "on", "agent disconnect cannot end direct chat");
  assert.equal(chat.aiContext(), null);
  chat.mark(chat.view().messages[0].id, "card");
  assert.equal(chat.view().card.text, message.text);
  chat.disconnect({ clear: true });
  assert.equal(chat.view().messages.length, 0);
});

test("R1-3: delayed direct picks cannot enter the own-agent alternative", () => {
  const chat = createChat();
  chat.directState("waiting");
  const message = { author: "Sample viewer", text: "How do we begin?", key: "direct-first" };
  chat.directMessage(message);
  chat.setPicks(true);
  const session = chat.aiContext().session;
  chat.disconnect({ clear: true });
  chat.ask("Sample agent", () => true);
  assert.match(chat.agentPost({ chatSession: session, messages: [{ author: message.author, text: message.text, pick: "Old pick" }] }).error, /earlier|direct/);
  assert.equal(chat.view().messages.length, 0);
  assert.equal(chat.view().pick, null);
  assert.equal(chat.agentPost({ messages: [{ author: "Agent viewer", text: "New question?" }] }).result.shown, 1);
  chat.disconnect();
});

test("R1-7: direct message IDs distinguish identical messages, including reconnect replay", () => {
  const chat = createChat();
  const message = { author: "Sample viewer", text: "How do we begin?", time: "2026-12-15T19:00:00Z" };
  chat.directState("waiting");
  chat.directMessage({ ...message, key: "source-1" });
  chat.directMessage({ ...message, key: "source-2" });
  assert.equal(chat.view().messages.length, 2);
  chat.mark(chat.view().messages[0].id, "answered", "0:15");
  chat.directState("reconnecting");
  chat.directMessage({ ...message, key: "source-1" });
  assert.equal(chat.view().messages.length, 2);
  assert.equal(chat.view().messages[0].s, "answered");
  chat.setPicks(true);
  const context = chat.aiContext();
  assert.equal(context.messages.length, 1);
  assert.equal(chat.agentPost({ chatSession: context.session, messages: [{ ...context.messages[0], pick: "Still open" }] }).result.shown, 1);
  assert.equal(chat.view().pick.id, chat.view().messages[1].id);
});

const msg = (text, over = {}) => ({ author: "Person 1", platform: "YouTube", text, time: "2026-12-01T19:20:00Z", ...over });

/** A chat the host connected, on fake timers. */
function connected() {
  const now = { t: 0 };
  const timers = fakeTimers(now);
  const chat = createChat({ timers });
  assert.equal(chat.ask("Claude Code", () => true), true);
  return { chat, timers };
}

test("readChat: messages with author and text, the optional fields made one line, and nothing else", () => {
  const read = readChat({ messages: [msg("  How do you\n test a restore? ", { question: true, pick: " fits the backup part " })] });
  assert.deepEqual(read, { ok: true, chat: { messages: [{ author: "Person 1", platform: "YouTube", text: "How do you test a restore?", time: "2026-12-01T19:20:00Z", question: true, pick: "fits the backup part" }] } });
  assert.deepEqual(readChat({}), { ok: true, chat: { messages: [] } }, "an empty call is fine: nothing new");
  assert.deepEqual(readChat({ messages: [{ author: "A", text: "hi" }] }).chat, { messages: [{ author: "A", text: "hi" }] }, "an optional field left out stays out");
  assert.equal(readChat({ waiting: "no live event yet" }).chat.waiting, "no live event yet");
  assert.equal(readChat({ problem: "No Restream connection" }).chat.problem, "No Restream connection");
});

test("readChat: what the Worker cleaned passes the page's own check again, unchanged (the page checks it a second time)", () => {
  for (const args of [{ messages: [{ author: "A", text: "hi" }] }, { messages: [msg("Why?", { pick: "fits" })] }, { waiting: "no live stream yet" }, { problem: "No Restream connection" }, {}]) {
    const once = readChat(args);
    assert.equal(once.ok, true, JSON.stringify(args));
    assert.deepEqual(readChat(once.chat), once, `cleaned twice is the same: ${JSON.stringify(args)}`);
  }
});

test("readChat: lengths count characters as a person sees them (an emoji is one), as the tool's schema does", () => {
  const text = `${"😀".repeat(400)} ok?`;
  assert.equal(readChat({ messages: [{ author: "Person 1", text }] }).ok, true, "a 404-character message of emoji fits under 500");
  assert.equal(readChat({ messages: [{ author: "Person 1", text: "😀".repeat(501) }] }).ok, false, "501 characters do not");
});

test("readChat: refuses what does not fit, with a plain reason", () => {
  const no = (args) => { const r = readChat(args); assert.equal(r.ok, false, JSON.stringify(args)); return r.reason; };
  assert.match(no(null), /messages/);
  assert.match(no([]), /messages/);
  assert.match(no({ guestAgreed: true }), /"guestAgreed" is not a post_chat field/);
  assert.match(no({ messages: [{ text: "hi" }] }), /author/);
  assert.match(no({ messages: [{ author: "A" }] }), /text/);
  assert.match(no({ messages: [msg("x".repeat(CHAT_LIMITS.text + 1))] }), /text/);
  assert.match(no({ messages: [msg("hi", { url: "https://example.com" })] }), /"url" is not a message field/);
  assert.match(no({ messages: [msg("hi", { question: "yes" })] }), /true or false/);
  assert.match(no({ messages: [msg("hi", { pick: "" })] }), /pick/);
  assert.match(no({ messages: Array.from({ length: CHAT_LIMITS.messages + 1 }, (_, i) => msg(`m${i}`)) }), /at most 50/);
  assert.match(no({ waiting: "x".repeat(CHAT_LIMITS.note + 1) }), /waiting/);
});

test("the chat only takes messages once the host connected it, and not after the host switched it off", () => {
  const chat = createChat({ timers: fakeTimers({ t: 0 }) });
  assert.match(chat.agentPost({ messages: [msg("hi")] }).error, /has not connected the viewer chat/);
  assert.equal(chat.view().messages.length, 0);
  assert.equal(chat.ask("Claude Code", () => false), false, "no agent took the cue: nothing changes");
  assert.equal(chat.view().phase, "off");
  assert.equal(chat.ask("Claude Code", () => true), true);
  assert.equal(chat.view().phase, "asking");
  assert.deepEqual(chat.agentPost({ messages: [msg("hi")] }), { result: { shown: 1 } });
  assert.equal(chat.view().phase, "on");
  chat.disconnect();
  assert.equal(chat.view().phase, "off");
  assert.match(chat.agentPost({ messages: [msg("again")] }).error, /switched it off/);
  assert.equal(chat.view().messages.length, 1, "what was shown stays on the screen");
});

test("messages: a question ends with a question mark or is marked by the agent; a repeat is shown once", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("Hello from Accra"), msg("How often do you test a restore?"), msg("Tell us about rooms", { question: true }), msg("Is this live?", { question: false })] }, "12:03");
  chat.agentPost({ messages: [msg("How often do you test a restore?")] }, "12:40");
  const v = chat.view();
  assert.deepEqual(v.messages.map((m) => [m.text, m.q, m.s, m.at]), [
    ["Hello from Accra", false, "", "12:03"],
    ["How often do you test a restore?", true, "open", "12:03"],
    ["Tell us about rooms", true, "open", "12:03"],
    ["Is this live?", false, "", "12:03"],
  ]);
  assert.equal(v.open, 2, "the open count is the questions waiting");
  assert.equal(v.messages[1].who, "Person 1");
  assert.equal(v.messages[1].where, "YouTube");
});

test("the agent's pick: only its newest pick is offered; an older pick never comes back; a pick on a done question is let go", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("Who tells the client at night?", { pick: "fits Room 4: tell the client" }), msg("Does it work for one person?")] });
  assert.equal(chat.view().pick.text, "Who tells the client at night?");
  assert.equal(chat.view().pick.pick, "fits Room 4: tell the client");
  // A later pick of an older message (sent again with pick) takes over.
  chat.agentPost({ messages: [msg("Does it work for one person?", { pick: "fits the recap" })] });
  assert.equal(chat.view().pick.text, "Does it work for one person?");
  const id = chat.view().pick.id;
  assert.equal(chat.view().messages.find((m) => m.text === "Who tells the client at night?").pick, "", "the older pick is let go: it was for a point that has passed");
  chat.mark(id, "card");
  assert.equal(chat.view().pick, null, "the pick on the card leaves the pick row, and no older pick comes back");
  chat.mark(id, "answered", "20:10");
  assert.equal(chat.view().pick, null);
  const first = chat.view().messages.find((m) => m.text === "Who tells the client at night?").id;
  chat.mark(first, "skipped", "20:11");
  chat.agentPost({ messages: [msg("Who tells the client at night?", { pick: "again" })] });
  assert.equal(chat.view().pick, null, "a skipped question is not picked again");
  chat.agentPost({ messages: [msg("Great stream", { pick: "a thank-you worth a word" })] });
  assert.equal(chat.view().pick.text, "Great stream", "a picked plain message counts as a question the agent found worth answering");
  assert.equal(chat.view().pick.q, true);
});

test("Use, Answered and Skip: one question on the card; each press again undoes itself", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("First?"), msg("Second?")] });
  const [a, b] = chat.view().messages.map((m) => m.id);
  chat.mark(a, "card");
  assert.equal(chat.view().card.id, a);
  chat.mark(b, "card");
  assert.deepEqual(chat.view().messages.map((m) => m.s), ["open", "card"], "Use on another question swaps it in");
  chat.mark(b, "card");
  assert.equal(chat.view().card, null, "Use again takes it off");
  chat.mark(a, "card");
  chat.mark(a, "answered", "21:00");
  assert.equal(chat.view().card, null, "an answered question leaves the card");
  assert.deepEqual([chat.view().messages[0].s, chat.view().messages[0].doneAt], ["answered", "21:00"]);
  chat.mark(a, "answered");
  assert.deepEqual([chat.view().messages[0].s, chat.view().messages[0].doneAt], ["open", ""], "Answered again reopens it");
  chat.mark(b, "skipped", "21:05");
  assert.equal(chat.view().open, 1);
  assert.equal(chat.mark(999, "card"), false);
  chat.agentPost({ messages: [msg("plain chat")] });
  assert.equal(chat.mark(chat.view().messages.at(-1).id, "card"), false, "plain chat has no buttons");
});

test("a message's time: the stamp the page gives for each message (its own time against the show clock), else the arrival", () => {
  const { chat } = connected();
  const stamp = (m) => (m.time === "2026-12-01T19:01:00Z" ? "1:00" : m.time === "2026-12-01T18:59:00Z" ? "before" : "41:10");
  chat.agentPost({ messages: [msg("Old one?", { time: "2026-12-01T19:01:00Z" }), msg("Earlier?", { time: "2026-12-01T18:59:00Z" }), msg("No time?", { time: undefined })] }, stamp);
  assert.deepEqual(chat.view().messages.map((m) => m.at), ["1:00", "before", "41:10"]);
});

test("chatStampOf: a message's own ISO time against the show clock; before Start, unreadable or later times fall back", () => {
  const start = Date.parse("2026-12-01T19:00:00Z");
  const now = start + 300_000; // five minutes in
  const run = { started: true, clock: 300 };
  assert.equal(chatStampOf("2026-12-01T19:01:00Z", { started: false, clock: 0 }, now), "before", "before Start");
  assert.equal(chatStampOf("2026-12-01T18:58:00Z", run, now), "before", "an ISO time before Start");
  assert.equal(chatStampOf("2026-12-01T18:59:50Z", run, now), "0:00", "a few seconds before Start (clocks drift): the start");
  assert.equal(chatStampOf("2026-12-01T19:01:00Z", run, now), "1:00", "60 s after Start");
  assert.equal(chatStampOf("2026-12-01T20:01:00+01:00", run, now), "1:00", "with a time zone");
  assert.equal(chatStampOf("2026-12-01T19:09:00Z", run, now), "5:00", "later than now: now");
  for (const odd of ["Dec 1 19:01", "2 min ago", "19:01", "", undefined]) assert.equal(chatStampOf(odd, run, now), "5:00", `unreadable ${JSON.stringify(odd)}: the time it came`);
});

test("a long chat keeps the newest messages: past the cap the oldest plain messages go; questions always stay", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("First question?", { time: "t0" })] });
  for (let i = 0; i < 41; i++) chat.agentPost({ messages: Array.from({ length: 50 }, (_, k) => msg(`hello ${i * 50 + k}`, { time: `t${i * 50 + k}` })) });
  const v = chat.view();
  assert.equal(v.messages.length, 2000, "never more than the cap");
  assert.equal(v.messages[0].text, "First question?", "the question stays");
  assert.equal(v.messages.at(-1).text, "hello 2049", "the newest plain message is shown");
  assert.equal(v.messages.some((m) => m.text === "hello 0"), false, "the oldest plain messages went");
  assert.deepEqual(chat.agentPost({ messages: [msg("one more", { time: "x" })] }), { result: { shown: 1 } });
});

test("the same words from the same name on two platforms are two messages; a question mark in other scripts counts", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("Is there a template?", { platform: "YouTube" }), msg("Is there a template?", { platform: "Twitch" })] });
  assert.deepEqual(chat.view().messages.map((m) => m.where), ["YouTube", "Twitch"]);
  chat.agentPost({ messages: [msg("هل يوجد قالب؟"), msg("有模板吗？"), msg("¿Hay una plantilla?")] });
  assert.deepEqual(chat.view().messages.slice(2).map((m) => m.q), [true, true, true], "Arabic, full-width and Spanish question marks");
});

test("Use on another question lets the pick on the card go too", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("A?", { pick: "fits" }), msg("B?")] });
  const [a, b] = chat.view().messages.map((m) => m.id);
  chat.mark(a, "card");
  chat.mark(b, "card");
  assert.equal(chat.view().pick, null, "the turned-down pick does not come back");
});

test("Back to your point lets the agent's pick go: it comes back only when the agent picks it again", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [msg("Who tells the client?", { pick: "fits Room 4" })] });
  const { id } = chat.view().pick;
  chat.mark(id, "card");
  chat.mark(id, "card");
  assert.equal(chat.view().pick, null, "taken off the card: no pick row");
  assert.equal(chat.view().messages[0].s, "open", "still an open question in the chat");
  chat.agentPost({ messages: [msg("Who tells the client?", { pick: "fits Room 4 again" })] });
  assert.equal(chat.view().pick.pick, "fits Room 4 again");
});

test("waiting for the live stream, a problem, and no answer in time", async () => {
  const { chat, timers } = connected();
  chat.agentPost({ messages: [], waiting: "no live stream yet" });
  assert.deepEqual([chat.view().phase, chat.view().note], ["waiting", "no live stream yet"]);
  chat.agentPost({ messages: [msg("hi")] });
  assert.equal(chat.view().phase, "on", "the first message ends the wait");
  chat.agentPost({ waiting: "stream ended" });
  assert.equal(chat.view().phase, "on", "a connected chat stays connected");

  const other = connected();
  other.chat.agentPost({ problem: "I have no Restream connection." });
  assert.deepEqual([other.chat.view().phase, other.chat.view().reason], ["failed", "I have no Restream connection."]);
  assert.equal(other.chat.ask("Claude Code", () => true), true, "a press tries again");

  const slow = connected();
  await slow.timers.tick(CHAT_WAIT_MS - 1);
  assert.equal(slow.chat.view().phase, "asking");
  await slow.timers.tick(1);
  assert.equal(slow.chat.view().phase, "failed");
  assert.match(slow.chat.view().reason, /No answer from Claude Code in 2 minutes/);
  slow.chat.agentPost({ messages: [msg("late")] });
  assert.equal(slow.chat.view().phase, "on", "a late answer still counts");
  assert.equal(timers.pending(), 0);
});

test("the agent going away ends the chat; a quiet loop does not", () => {
  const { chat } = connected();
  chat.agentPost({ messages: [] });
  chat.agentLink("waiting", "Claude Code");
  assert.equal(chat.view().phase, "on");
  chat.agentLink("off", "Claude Code");
  assert.deepEqual([chat.view().phase, chat.view().reason], ["failed", "Claude Code disconnected, so the chat stopped. Connect your agent, then try again."]);
  const moved = connected();
  moved.chat.agentLink("elsewhere");
  assert.equal(moved.chat.view().phase, "failed");
});

test("the panel's chat button on the producer screen never points to the setup (it is out of sight there)", () => {
  const chat = { phase: "off", name: "", reason: "", note: "" };
  for (const [agent, phase] of [["off", "off"], ["waiting", "off"], ["off", "failed"], ["off", "asking"]]) {
    const said = chatButton({ stream: "restream", agent, chat: { ...chat, phase }, name: "Claude Code", inPanel: true });
    assert.equal(said.off, "Your agent is not connected. The chat comes through your agent.", `${agent}/${phase}`);
    assert.doesNotMatch(`${said.text} ${said.tip} ${said.off}`, /set ?up|step \d/i, `${agent}/${phase}: no word about the setup`);
  }
  assert.equal(chatButton({ stream: "restream", agent: "off", chat, name: "Claude Code" }).off, "Connect your agent first (step 3).", "the setup's own button still names its step");
});

test("Connect Restream chat: switched off with its reason, then ready, connecting, connected, waiting or failed", () => {
  const chat = (over = {}) => ({ phase: "off", name: "", reason: "", note: "", ...over });
  const name = "Claude Code";
  assert.deepEqual(chatButton({ stream: "obs", agent: "on", chat: chat(), name }), { state: null, text: "Connect Restream chat", tip: "", off: "Viewer chat works with Restream streams only." });
  assert.equal(chatButton({ stream: "restream", agent: "off", chat: chat(), name }).off, "Connect your agent first (step 3).");
  assert.equal(chatButton({ stream: "restream", agent: "elsewhere", chat: chat(), name }).off, "Your agent is connected in another tab.");
  const ready = chatButton({ stream: "restream", agent: "on", chat: chat(), name });
  assert.deepEqual([ready.text, ready.off, ready.state], ["Connect Restream chat", "", null]);
  assert.match(ready.tip, /its own Restream connection/);
  assert.deepEqual(chatButton({ stream: "restream", agent: "on", chat: chat({ phase: "asking", name }), name }), { state: "busy", text: "Connecting chat…", tip: "Waiting for Claude Code to read your Restream chat.", off: "" });
  assert.deepEqual(chatButton({ stream: "restream", agent: "on", chat: chat({ phase: "on", name }), name }), { state: "ok", text: "Restream chat connected ✓", tip: "Claude Code reads your Restream chat. Disconnect chat.", off: "" });
  const waiting = chatButton({ stream: "restream", agent: "on", chat: chat({ phase: "waiting", name, note: "no live stream yet" }), name });
  assert.deepEqual([waiting.state, waiting.text], ["busy", "Chat · waiting for your live stream"]);
  assert.match(waiting.tip, /no live stream yet/);
  assert.deepEqual(chatButton({ stream: "restream", agent: "on", chat: chat({ phase: "failed", reason: "No Restream connection." }), name }), { state: "error", text: "Chat not connected · try again", tip: "No Restream connection.", off: "" });
  assert.equal(chatButton({ stream: "restream", agent: "on", chat: chat({ phase: "on", name }), name: "Codex" }).tip, "Claude Code reads your Restream chat. Disconnect chat.", "the agent that connected is named");
});


for (const time of ["2026-12-15T19:00:00Z", "2026-12-15T20:00:00+01:00", "2026-12-15T14:00:00-05:00"]) {
  test(`R3-6: equivalent timestamp ${time} cannot reopen answered or skipped direct questions`, () => {
    const chat = createChat();
    const message = { author: "Sample viewer", platform: "YouTube", text: "How would you test it?", time: "2026-12-15T19:00:00.000Z" };
    chat.directState("waiting");
    chat.directMessage({ ...message, key: "answered" }, "0:01");
    chat.directMessage({ ...message, text: "What comes next?", key: "skipped" }, "0:02");
    chat.mark(chat.view().messages[0].id, "answered", "1:00");
    chat.mark(chat.view().messages[1].id, "skipped", "1:01");
    const saved = chat.view().messages;
    chat.disconnect(); chat.ask("Sample agent", () => true);
    chat.agentPost({ messages: saved.map((row) => ({ author: row.who, platform: row.where, text: row.text, time, pick: "Earlier question" })) });
    assert.deepEqual(chat.view().messages, saved);
    assert.equal(chat.view().pick, null);
    chat.disconnect(); chat.directState("waiting");
    chat.directMessage({ ...message, key: "another-direct-id", time }, "2:00");
    assert.equal(chat.view().messages.length, 3, "distinct direct IDs remain distinct at the same instant");
    chat.directMessage({ ...message, time: "2026-12-15T19:00:01.000Z", key: "later-message" }, "2:01");
    assert.equal(chat.view().messages.length, 4, "different instants remain distinct");
  });
}

test("R3-7: a failed chat retries only when this agent connection can accept its request", () => {
  const options = { stream: "restream", agent: "waiting", chat: { phase: "failed", reason: "Previous connection ended" }, name: "Sample agent" };
  assert.ok(chatButton({ ...options, canRequest: false }).off, "a fresh waiting connection cannot accept retry");
  assert.equal(chatButton({ ...options, canRequest: true }).off, "", "an established quiet connection can accept retry");
});

test("R2-7: cross-source replay keeps the ledger, completion order and distinct direct IDs", () => {
  const chat = createChat();
  const a = { author: "Sample viewer", text: "First?", platform: "YouTube", time: "2026-12-15T19:00:00Z" };
  const b = { ...a, text: "Second?" };
  chat.directState("waiting");
  chat.directMessage({ ...a, key: "first" }, "0:01");
  chat.directMessage({ ...b, key: "second" }, "0:02");
  chat.directMessage({ ...a, key: "distinct-identical" }, "0:03");
  const [first, second] = chat.view().messages;
  chat.mark(first.id, "card");
  chat.mark(first.id, "answered", "1:00");
  chat.mark(second.id, "skipped", "1:01");
  const saved = chat.view().messages;
  chat.directState("failed");
  chat.disconnect();
  chat.ask("Sample agent", () => true);
  chat.agentPost({ problem: "Synthetic connection failed" });
  chat.ask("Sample agent", () => true);
  chat.agentPost({ messages: [{ ...a, pick: "Replayed answer" }, { ...b, pick: "Replayed skip" }] }, "2:00");
  assert.deepEqual(chat.view().messages, saved, "cross-source replay cannot duplicate or resurrect completed rows");
  assert.equal(chat.view().pick, null);
  chat.disconnect();
  chat.directState("waiting");
  for (const [message, key] of [[a, "first"], [b, "second"], [a, "distinct-identical"]]) chat.directMessage({ ...message, key }, "3:00");
  assert.deepEqual(chat.view().messages, saved, "direct return keeps identities and completion order");
});

test("R2-7: a legacy row acquires its first direct identity without merging distinct direct IDs", () => {
  const { chat } = connected();
  const message = msg("Same question?");
  chat.agentPost({ messages: [message] }, "0:01");
  chat.mark(chat.view().messages[0].id, "answered", "0:05");
  const saved = chat.view().messages[0];
  chat.disconnect(); chat.directState("waiting");
  chat.directMessage({ ...message, key: "actual-first" });
  assert.equal(chat.view().messages.length, 1);
  assert.equal(chat.view().messages[0].id, saved.id);
  assert.equal(chat.view().messages[0].s, "answered");
  assert.equal(chat.view().messages[0].doneAt, "0:05");
  chat.directMessage({ ...message, key: "actual-second" });
  assert.equal(chat.view().messages.length, 2);
  assert.equal(chat.view().messages[1].s, "open");
});

test("a direct message stays separate from a matching demo row that came first", () => {
  const chat = createChat();
  chat.directState("on");
  const message = msg("Same question?");
  chat.directMessage(message, "before", { simulated: true });
  chat.directMessage({ ...message, key: "real" }, "0:01");
  const rows = chat.view().messages;
  assert.deepEqual(rows.map((m) => m.at), ["before", "0:01"]);
  chat.discardSimulated();
  assert.deepEqual(chat.view().messages, [rows[1]]);
});

test("after eviction, replaying the direct ID of a claimed agent row adds one new row", () => {
  const { chat } = connected();
  const message = msg("Original message");
  chat.agentPost({ messages: [message] });
  const originalId = chat.view().messages[0].id;
  chat.disconnect();
  chat.directState("waiting");
  const first = { ...message, key: "first" };
  chat.directMessage(first);
  for (let i = 1; i < 2000; i++) chat.directMessage({ ...msg(`Filler ${i}`), key: String(i) });
  assert.equal(chat.view().messages[0].id, originalId);
  chat.directMessage({ ...msg("Next message"), key: "next" });
  assert.ok(!chat.view().messages.some((m) => m.id === originalId));
  chat.directMessage(first, "2:00");
  const rows = chat.view().messages;
  assert.equal(rows.length, 2000);
  assert.equal(rows.at(-1).text, message.text);
  assert.equal(rows.at(-1).at, "2:00");
  assert.notEqual(rows.at(-1).id, originalId);
  assert.equal(rows.filter((m) => m.text === message.text).length, 1);
});

test("R2-8: consent remains controllable during connecting without enabling delivery", () => {
  const chat = createChat(); chat.directState("waiting");
  chat.directMessage(msg("Current question?")); chat.setPicks(true);
  const allowed = chat.aiContext();
  chat.directState("connecting"); chat.agentLink("waiting");
  assert.equal(chat.view().picksEnabled, true);
  assert.equal(chat.aiContext(), null, "delivery waits for the replacement socket");
  chat.setPicks(false);
  for (const phase of ["connecting", "reconnecting", "waiting", "on"]) {
    chat.directState(phase); chat.agentLink("on");
    assert.equal(chat.view().picksEnabled, false);
    assert.equal(chat.aiContext(), null);
    assert.ok(chat.agentPost({ chatSession: allowed.session, messages: [{ ...allowed.messages[0], pick: "Late pick" }] }).error);
    assert.equal(chat.view().pick, null);
  }
});

test("R2-9: a failed agent chat keeps its reason and permits retry while the agent is quiet", () => {
  const control = chatButton({ stream: "restream", agent: "waiting", canRequest: true, chat: { phase: "failed", reason: "Synthetic timeout" }, name: "Sample agent", inPanel: true });
  assert.equal(control.text, "Chat not connected · try again");
  assert.equal(control.state, "error");
  assert.equal(control.tip, "Synthetic timeout");
  assert.equal(control.off, "");
});

test("R2-10: leaving a demo discards only simulated rows and preserves genuine completion history", () => {
  const chat = createChat(); chat.directState("waiting");
  const message = msg("Which first step?");
  chat.directMessage({ ...message, key: "genuine" }, "0:01");
  chat.mark(chat.view().messages[0].id, "answered", "0:02");
  const saved = chat.view().messages;
  chat.disconnect(); chat.directState("on");
  chat.directMessage(message, "before", { simulated: true });
  assert.equal(chat.view().messages.length, 2);
  chat.discardSimulated(); chat.disconnect();
  assert.deepEqual(chat.view().messages, saved);
});

test("the card id follows Use, replacement, dismissal and chat removal", () => {
  const chat = createChat();
  chat.directState("on");
  for (const text of ["First?", "Second?"]) chat.directMessage({ author: "Demo", text }, "", { simulated: true });
  const [first, second] = chat.view().messages;
  const check = (id) => {
    assert.equal(chat.cardId(), id);
    assert.equal(chat.view().card?.id ?? null, id);
  };
  check(null);
  chat.mark(first.id, "card");
  check(first.id);
  chat.mark(second.id, "card");
  check(second.id);
  for (const action of ["card", "answered", "skipped"]) {
    chat.mark(second.id, action);
    check(null);
    chat.mark(second.id, "card");
  }
  chat.disconnect();
  check(second.id);
  chat.discardSimulated();
  check(null);
  chat.directState("on");
  chat.directMessage({ author: "Demo", text: "Another?" });
  chat.mark(chat.view().messages[0].id, "card");
  chat.disconnect({ clear: true });
  check(null);
});

test("new direct IDs do not reparse the chat history", (t) => {
  const chat = createChat();
  chat.directState("waiting");
  const parse = t.mock.method(Date, "parse");
  for (let i = 0; i < 100; i++) {
    chat.directMessage({ key: String(i), author: "Viewer", text: "Hello", time: "2026-12-15T19:00:00Z" });
  }
  assert.equal(chat.view().messages.length, 100);
  assert.ok(parse.mock.callCount() <= 100, "at most one timestamp parse per arrival");
});

test("the first direct ID claims an agent message across time zones and later IDs stay distinct", (t) => {
  const { chat } = connected();
  const message = msg("Same question?", { time: "2026-12-15T19:00:00Z" });
  chat.agentPost({ messages: [{ ...message, time: "2026-12-15T20:00:00+01:00" }] });
  const original = chat.view().messages[0];
  chat.disconnect();
  chat.directState("waiting");
  chat.directMessage({ ...message, key: "first" });
  assert.deepEqual(chat.view().messages.map((m) => m.id), [original.id]);

  const parse = t.mock.method(Date, "parse");
  for (let i = 0; i < 100; i++) chat.directMessage({ ...message, key: String(i) });
  assert.equal(chat.view().messages.length, 101);
  assert.ok(parse.mock.callCount() <= 100, "at most one timestamp parse per new ID after a match");
  chat.directMessage({ ...message, key: "first" });
  assert.equal(chat.view().messages.length, 101, "replaying the first ID still finds the original row");
});

test("lookup parses only incoming timestamps for direct IDs, keyless arrivals, agent batches and picks", (t) => {
  const chat = createChat();
  chat.directState("waiting");
  const parse = t.mock.method(Date, "parse");
  const counts = {};
  function count(name) {
    counts[name] = parse.mock.callCount();
    parse.mock.resetCalls();
  }
  for (let i = 0; i < 100; i++) chat.directMessage(msg(`Direct ${i}?`, { key: String(i) }));
  count("direct");
  for (let i = 0; i < 100; i++) chat.directMessage(msg(`Direct ${i}?`, { key: String(i) }));
  count("repeatedId");
  chat.setPicks(true);
  const { session } = chat.aiContext();
  const pick = msg("Direct 99?", { pick: "Last question" });
  assert.equal(chat.agentPost({ chatSession: session, messages: [pick] }).result.shown, 1);
  assert.equal(chat.view().pick.text, pick.text);
  count("directPick");
  for (let i = 0; i < 100; i++) chat.directMessage(msg(`Keyless ${i}`));
  count("keyless");
  chat.disconnect();
  chat.ask("Sample agent", () => true);
  const batch = Array.from({ length: 50 }, (_, i) => msg(`Agent ${i}`));
  assert.equal(chat.agentPost({ messages: batch }).result.shown, 50);
  count("agent");
  chat.agentPost({ messages: batch });
  count("replay");
  assert.equal(chat.view().messages.length, 250);
  t.diagnostic(JSON.stringify(counts));
  assert.deepEqual(counts, { direct: 100, repeatedId: 0, directPick: 1, keyless: 100, agent: 50, replay: 50 });
});

test("replay skips demo rows and follows the oldest genuine ID through promotion, eviction and reset", (t) => {
  const chat = createChat();
  chat.directState("waiting");
  const message = msg("Same words");
  chat.directMessage(message, "before", { simulated: true });
  chat.directMessage(message, "0:01");
  chat.directMessage({ ...message, key: "first" });
  chat.directMessage({ ...message, key: "second" }, "0:02");
  chat.discardSimulated();
  const [first, second] = chat.view().messages;
  assert.equal(first.key, "direct:first");
  assert.equal(second.key, "direct:second");
  for (let i = 0; i < 1998; i++) chat.directMessage(msg(`Other ${i}`, { key: String(i) }));
  chat.directMessage(msg("One more", { key: "extra" }));
  assert.equal(chat.view().messages[0].id, second.id);
  chat.disconnect();
  chat.ask("Sample agent", () => true);
  const parse = t.mock.method(Date, "parse");
  chat.agentPost({ messages: [{ ...message, pick: "Follow up" }] });
  assert.equal(chat.view().pick.id, second.id);
  chat.disconnect({ clear: true });
  chat.ask("Sample agent", () => true);
  chat.agentPost({ messages: [message] });
  const fresh = chat.view().messages;
  assert.equal(fresh.length, 1);
  assert.ok(fresh[0].id > second.id);
  assert.equal(parse.mock.callCount(), 2, "one lookup per arrival even after eviction or reset");
});

test("an author's prefix cannot turn a signature into a direct ID or a demo key", () => {
  const chat = createChat();
  chat.directState("waiting");
  const message = msg("Where next?", { author: "Direct: Viewer" });
  chat.directMessage(message, "before", { simulated: true });
  chat.directMessage({ ...message, key: "one" }, "0:05");
  chat.directMessage({ ...message, key: "two" }, "0:06");
  chat.setPicks(true);
  const { session } = chat.aiContext();
  chat.agentPost({ chatSession: session, messages: [{ ...message, pick: "Direct pick" }] });
  assert.equal(chat.view().pick.at, "0:05");
  chat.disconnect();
  chat.ask("Sample agent", () => true);
  chat.agentPost({ messages: [{ ...message, pick: "Next step" }] });
  assert.equal(chat.view().pick.at, "0:05");
  chat.agentPost({ messages: [{ ...message, author: "Demo:Direct: Viewer" }] }, "0:07");
  chat.discardSimulated();
  assert.deepEqual(chat.view().messages.map((m) => m.at), ["0:05", "0:06", "0:07"]);
});

test("a message without a zone can leave after the computer's time zone changes", (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = "Europe/Amsterdam";
  const chat = createChat();
  chat.ask("Sample agent", () => true);
  chat.agentPost({ messages: [msg("Hello from the road", { time: "2026-12-01T19:20:00" })] });
  chat.disconnect();
  chat.directState("waiting");
  process.env.TZ = "America/New_York";
  assert.notEqual(Date.parse("2026-12-01T19:20:00"), Date.parse("2026-12-01T19:20:00+01:00"), "the zone really changed");
  // The chat keeps 2,000 messages: the last one here pushes the oldest out.
  for (let i = 0; i < 2000; i++) chat.directMessage(msg(`Other ${i}`, { key: String(i) }));
  const { messages } = chat.view();
  assert.deepEqual([messages.length, messages[0].text, messages.at(-1).text], [2000, "Other 0", "Other 1999"]);
});

test("a time without a zone still finds its question after the computer's time zone changes", (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = "Europe/Amsterdam";
  const chat = createChat();
  chat.ask("Sample agent", () => true);
  const question = msg("How did you start?", { time: "2026-12-01T19:20:00" });
  chat.agentPost({ messages: [question] });
  chat.disconnect();
  chat.directState("waiting");
  chat.setPicks(true);
  process.env.TZ = "America/New_York";
  const { session, messages } = chat.aiContext();
  assert.deepEqual(chat.agentPost({ chatSession: session, messages: [{ ...messages[0], pick: "Fits the opening" }] }), { result: { shown: 1 } });
  assert.equal(chat.view().pick?.text, question.text, "the agent may pick the question it was given");
  // The same moment written with its zone is still the same message.
  chat.directMessage({ ...question, time: "2026-12-01T18:20:00Z", key: "first" });
  chat.disconnect();
  chat.ask("Sample agent", () => true);
  chat.agentPost({ messages: [question] });
  assert.equal(chat.view().messages.length, 1, "and a repeat does not show twice");
});

for (const last of ["Other", "Same time"]) {
  test(`a question keeps its zone-free time when a plain message of that time leaves (pushed out by: ${last})`, (t) => {
    const zone = process.env.TZ;
    t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
    process.env.TZ = "Europe/Amsterdam";
    const time = "2026-12-01T19:20:00";
    const chat = createChat();
    chat.ask("Sample agent", () => true);
    const plain = msg("Hello", { time });
    const question = msg("How did you start?", { time });
    // With "Other" the question stays behind; with "Same time" the arriving question is the only one left with that time.
    chat.agentPost({ messages: last === "Other" ? [plain, question] : [plain] });
    chat.disconnect();
    chat.directState("waiting");
    for (let i = chat.view().messages.length; i < 2000; i++) chat.directMessage(msg(`Other ${i}`, { key: String(i) }));
    if (last === "Other") chat.directMessage(msg("Other last", { key: "last" }));
    else chat.directMessage(question);
    assert.equal(chat.view().messages.some((m) => m.text === "Hello"), false, "the plain message left");
    chat.setPicks(true);
    process.env.TZ = "America/New_York";
    const { session, messages } = chat.aiContext();
    const given = messages.find((m) => m.text === question.text);
    assert.deepEqual(chat.agentPost({ chatSession: session, messages: [{ ...given, pick: "Fits the opening" }] }), { result: { shown: 1 } });
  });
}
