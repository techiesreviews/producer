// Let the agent load the show (src/agent-load.mjs): what a good plan is, what is refused and why, the plan as pasted
// text the host can edit, and the words on step 3's button in each state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LOAD_LIMITS, LOAD_MAX_BYTES, loadArgs, loadButton, planText, readLoad } from "../src/agent-load.mjs";
import { planButton, readPlan } from "../src/runorder.mjs";

const GOOD = {
  show: "Sample Show",
  guest: "Sample Guest",
  questions: ["How did it start?", "What went wrong first?"],
  parts: [{ name: "Intro", minutes: 5 }, { name: "Main talk", minutes: 30 }],
  notes: "Ask about the early days.",
};

test("source validation names the source, failed field and correction without echoing credentials", () => {
  const source = { part: 1, title: "Creator", url: "https://example.com/", summary: "Summary", why: "Why" };
  for (const [field, limit] of [["title", 160], ["summary", 240], ["why", 240], ["url", 2000]]) {
    const text = field === "url" ? source.url.padEnd(limit, "a") : "a".repeat(limit);
    assert.equal(readLoad({ ...GOOD, sources: [source, { ...source, [field]: text }] }).ok, true);
    const result = readLoad({ ...GOOD, sources: [source, { ...source, [field]: text + "a" }] });
    assert.equal(result.ok, false);
    assert.match(result.reason, new RegExp(`Source 2.*${field}.*${limit}.*characters`, "i"));
  }
  const url = "https://sample-user:never-echo-this@example.com/";
  const credentials = readLoad({ ...GOOD, sources: [source, { ...source, url }] });
  assert.equal(credentials.ok, false);
  assert.match(credentials.reason, /Source 2.*URL.*username.*password/i);
  assert.doesNotMatch(credentials.reason, /sample-user|never-echo-this/);
  for (const [patch, reason] of [[{ part: 3 }, /part.*1.*2/i], [{ title: "" }, /title.*text/i], [{ url: "http://example.com/" }, /HTTPS/i], [{ summary: "one\ntwo" }, /summary.*line breaks/i]]) {
    const result = readLoad({ ...GOOD, sources: [{ ...source, ...patch }] });
    assert.equal(result.ok, false);
    assert.match(result.reason, reason);
  }
});

test("a good plan is read as it is", () => {
  const r = readLoad(GOOD);
  assert.equal(r.ok, true);
  assert.deepEqual(r.plan, { ...GOOD, questionParts: [null, null] });
});

test("URL corrections distinguish protocol, backslashes and literal spaces", () => {
  const source = { part: 1, title: "Creator", summary: "Summary", why: "Why" };
  const reason = url => readLoad({ ...GOOD, sources: [{ ...source, url }] }).reason;
  assert.match(reason("http://example.com/"), /HTTPS/);
  assert.doesNotMatch(reason("http://example.com/"), /backslash|space/i);
  assert.match(reason("https://example.com/one\\two"), /backslash/i);
  assert.doesNotMatch(reason("https://example.com/one\\two"), /HTTPS|space/i);
  assert.match(reason("https://example.com/one two"), /space/i);
  assert.doesNotMatch(reason("https://example.com/one two"), /HTTPS|backslash/i);
});

test("only the parts are needed: the rest may be left out", () => {
  const r = readLoad({ parts: [{ name: "Chat", minutes: 20 }] });
  assert.deepEqual(r, { ok: true, plan: { show: "", guest: "", questions: [], parts: [{ name: "Chat", minutes: 20 }], questionParts: [], notes: "" } });
});

test("lines are tidied: spaces and line breaks in a name become one space, notes keep their lines", () => {
  const r = readLoad({ show: "  A \n\n show  ", guest: "G\tH", questions: ["  One\ntwo ?  "], parts: [{ name: " A\nB ", minutes: 3 }], notes: "line one\r\nline two\u0000 " });
  assert.equal(r.plan.show, "A show");
  assert.equal(r.plan.guest, "G H");
  assert.deepEqual(r.plan.questions, ["One two ?"]);
  assert.equal(r.plan.parts[0].name, "A B");
  assert.equal(r.plan.notes, "line one\nline two");
});

test("a plan that is too big or not clear is refused whole, with a plain reason", () => {
  const refused = (args, reason) => {
    const r = readLoad(args);
    assert.equal(r.ok, false, String(JSON.stringify(args)).slice(0, 80));
    assert.match(r.reason, reason);
    assert.doesNotMatch(r.reason, /undefined|\[object|at \w+\.mjs/, "plain words only");
  };
  refused(undefined, /object/);
  refused([], /object/);
  refused("a plan", /object/);
  refused({}, /"parts" is needed/);
  refused({ parts: [] }, /"parts" is needed/);
  refused({ parts: "10 Intro" }, /"parts" is needed/);
  refused({ parts: [{ name: "Intro" }] }, /Part 1 \("Intro"\) needs whole minutes/);
  refused({ parts: [{ name: "Intro", minutes: 0 }] }, /whole minutes from 1 to 999/);
  refused({ parts: [{ name: "Intro", minutes: 1.5 }] }, /whole minutes/);
  refused({ parts: [{ name: "Intro", minutes: 1000 }] }, /whole minutes/);
  refused({ parts: [{ name: "Intro", minutes: "10" }] }, /whole minutes/);
  refused({ parts: [{ name: "  ", minutes: 5 }] }, /Part 1 needs a name/);
  refused({ parts: [{ minutes: 5 }] }, /Part 1 needs a name/);
  refused({ parts: [{ name: "x".repeat(LOAD_LIMITS.part + 1), minutes: 5 }] }, /name is too long/);
  refused({ parts: [{ name: "Intro", minutes: 5, extra: 1 }] }, /must be \{ "name"/);
  refused({ parts: Array.from({ length: LOAD_LIMITS.parts + 1 }, () => ({ name: "P", minutes: 1 })) }, /Too many parts\. Limit: 50/);
  refused({ ...GOOD, questions: "How?" }, /list of questions/);
  refused({ ...GOOD, questions: [""] }, /Question 1 must be some text/);
  refused({ ...GOOD, questions: [42] }, /Question 1 must be some text/);
  refused({ ...GOOD, questions: ["x".repeat(LOAD_LIMITS.question + 1)] }, /Question 1 \("x{40}…"\) is too long\. Limit: 300/);
  refused({ ...GOOD, questions: Array.from({ length: LOAD_LIMITS.questions + 1 }, () => "Why?") }, /Too many questions\. Limit: 100/);
  refused({ ...GOOD, show: 7 }, /"show" must be text/);
  refused({ ...GOOD, show: "s".repeat(LOAD_LIMITS.show + 1) }, /"show" is too long/);
  refused({ ...GOOD, guest: "g".repeat(LOAD_LIMITS.guest + 1) }, /"guest" is too long/);
  refused({ ...GOOD, notes: "n".repeat(LOAD_LIMITS.notes + 1) }, /"notes" is too long/);
});

test("too big: more than 200 KB of plan is refused, whatever fields it fills", () => {
  const big = { ...GOOD, notes: "n".repeat(LOAD_MAX_BYTES) };
  const r = readLoad(big);
  assert.equal(r.ok, false);
  assert.match(r.reason, /too big\. Limit: 200 KB/);
  // Counted in bytes, not characters: 70,000 three-byte characters are 210,000 bytes.
  assert.match(readLoad({ ...GOOD, notes: "€".repeat(70_000) }).reason, /too big/);
  assert.equal(readLoad(GOOD).ok, true);
});

test("the tool cannot set consent: there is no field for it, and any other field is refused", () => {
  for (const field of ["guestAgreed", "guest_agreed", "consent", "guestConsent", "agreed", "microphone", "mic", "tab", "shareTab", "listening", "start", "engine"]) {
    const r = readLoad({ ...GOOD, [field]: true });
    assert.equal(r.ok, false, field);
    assert.match(r.reason, new RegExp(`Unknown field "${field}"`));
    assert.match(r.reason, /Guest consent, the microphone and tab sharing are the host's own clicks/);
  }
  assert.equal(readLoad({ ...GOOD, guest: "Sample Guest" }).ok, true, "the guest's NAME is allowed; their consent is not a field");
  // An odd key cannot smuggle text into the reason beyond a short cut.
  assert.ok(readLoad({ ...GOOD, ["k".repeat(500)]: 1 }).reason.length < 300);
});

test("the plan as pasted text: the host's own format, read back the same", () => {
  assert.equal(planText(GOOD), "Show: Sample Show\nGuest: Sample Guest\n5 min Intro\n30 min Main talk\n1. How did it start?\n2. What went wrong first?");
  const back = readPlan(planText(GOOD));
  assert.equal(back.ok, true);
  assert.deepEqual({ show: back.show, guest: back.guest, parts: back.parts, questions: back.questions }, { show: GOOD.show, guest: GOOD.guest, parts: GOOD.parts, questions: GOOD.questions });
  assert.equal(planButton(back).text, "2 questions · 2 parts ✓");
});

test("awkward names still read back whole: names that start like minutes, numbers or labels", () => {
  const odd = {
    show: "Show: the sequel: part 2",
    guest: "Dr. 3 Sample",
    questions: ["2024 was wild. Why?", "Q3: what? Really", "- not a bullet", "Show: or guest: first?", "5 min of fame?", "1) Odd"],
    parts: [{ name: "min of history", minutes: 10 }, { name: "5 more", minutes: 4 }, { name: "Guest: live?", minutes: 12 }, { name: "m", minutes: 1 }, { name: "utes", minutes: 2 }, { name: "• dot", minutes: 3 }],
    notes: "",
  };
  const r = readLoad(odd);
  assert.equal(r.ok, true);
  const back = readPlan(planText(r.plan));
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.equal(back.show, odd.show);
  assert.equal(back.guest, odd.guest);
  assert.deepEqual(back.parts, odd.parts);
  assert.deepEqual(back.questions, odd.questions);
});

test("a show with no name and no guest, and the biggest allowed plan, still read back whole", () => {
  const r = readLoad({ parts: [{ name: "Only part", minutes: 999 }], questions: Array.from({ length: LOAD_LIMITS.questions }, (_, i) => `Question ${i + 1} ${"x".repeat(280)}?`) });
  assert.equal(r.ok, true);
  const back = readPlan(planText(r.plan));
  assert.equal(back.ok, true);
  assert.equal(back.show, "");
  assert.equal(back.questions.length, 100);
  assert.deepEqual(back.questions, r.plan.questions);
});

test("the button: switched off with its reason until an agent is connected", () => {
  const load = { phase: "idle", name: "Claude Code" };
  for (const agent of ["off", "waiting"]) {
    const b = loadButton({ agent, load });
    assert.deepEqual(b, { state: null, text: "Let my agent load it", tip: "", off: "Connect your agent first (step 3).", primary: true });
  }
  assert.equal(loadButton({ agent: "elsewhere", load }).off, "Your agent is connected in another tab.");
  const on = loadButton({ agent: "on", load });
  assert.equal(on.off, "");
  assert.equal(on.text, "Let my agent load it");
  assert.equal(on.tip, "Claude Code sends the show name, guest, questions and run order. You can still change them.");
});

test("the button: asking, loaded (as in the mock-up), and failed", () => {
  const asking = loadButton({ agent: "on", load: { phase: "asking", name: "Claude Code" } });
  assert.equal(asking.state, "busy");
  assert.equal(asking.text, "Agent is loading…");
  assert.equal(asking.primary, false, "orange is for the button ready to press");
  // A quiet link is an agent busy with the host's outline: the request stays shown. A gone agent ends it.
  assert.equal(loadButton({ agent: "waiting", load: { phase: "asking", name: "Claude Code" } }).text, "Agent is loading…");
  for (const agent of ["off", "elsewhere"]) assert.notEqual(loadButton({ agent, load: { phase: "asking", name: "Claude Code" } }).off, "", agent);
  const plan = readLoad({ ...GOOD, questions: Array.from({ length: 12 }, (_, i) => `Question ${i + 1}?`), parts: Array.from({ length: 5 }, (_, i) => ({ name: `Part ${i + 1}`, minutes: 5 })) }).plan;
  const loaded = loadButton({ agent: "on", load: { phase: "loaded", name: "Claude Code", plan } });
  assert.equal(loaded.state, "ok");
  assert.equal(loaded.text, "Questions loaded by your agent · 12 questions · 5 parts ✓", "as in the approved prototype (TOOLS-343)");
  assert.equal(loadButton({ agent: "on", load: { phase: "loaded", name: "Claude Code", plan }, solo: true }).text, "Points loaded by your agent · 12 points · 5 parts ✓", "a solo show's list is the host's points");
  assert.equal(loaded.tip, "Your agent loads the show by itself when it connects. Press to load it again.");
  assert.equal(loaded.primary, false);
  // The agent leaving does not undo what it loaded.
  assert.equal(loadButton({ agent: "off", load: { phase: "loaded", name: "Claude Code", plan } }).text, loaded.text);
  const one = loadButton({ agent: "on", load: { phase: "loaded", name: "Codex", plan: { show: "", guest: "", questions: [], parts: [{ name: "A", minutes: 1 }], notes: "" } } });
  assert.equal(one.text, "Show loaded by your agent · 1 part ✓");
  const failed = loadButton({ agent: "on", load: { phase: "failed", name: "Claude Code", reason: "No show came back." } });
  assert.deepEqual([failed.state, failed.text, failed.tip, failed.primary], ["error", "Not loaded · try again", "No show came back.", false]);
  // Once the show clock runs the plan is fixed: the button says so, whatever the agent does.
  assert.equal(loadButton({ agent: "on", load: { phase: "idle", name: "Claude Code" }, locked: true }).off, "The show has started, so the plan stays as it is.");
  const locked = loadButton({ agent: "on", load: { phase: "loaded", name: "Claude Code", plan }, locked: true });
  assert.deepEqual([locked.state, locked.tip], ["ok", "The show has started, so the plan stays as it is."], "what was loaded stays shown; it cannot be loaded again");
});

// TOOLS-345: a part per question, so the search groups the agent's show by part.
const PARTED = {
  show: "Sample Show",
  questions: [{ text: "How did it start?", part: 1 }, { text: "Who was first?", part: 1 }, { text: "What went wrong?", part: 3 }],
  parts: [{ name: "Intro", minutes: 5 }, { name: "Demo", minutes: 10 }, { name: "Main talk", minutes: 30 }],
};

test("a question may carry its part's number: the plan box writes it under its part, and it reads back there", () => {
  const r = readLoad(PARTED);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.plan.questions, ["How did it start?", "Who was first?", "What went wrong?"]);
  assert.deepEqual(r.plan.questionParts, [0, 0, 2]);
  assert.equal(planText(r.plan), "Show: Sample Show\n5 min Intro\n1. How did it start?\n2. Who was first?\n10 min Demo\n30 min Main talk\n3. What went wrong?");
  const back = readPlan(planText(r.plan));
  assert.deepEqual([back.questions, back.questionParts], [r.plan.questions, r.plan.questionParts]);
});

test("questions all in one part keep it: they go under it in the box (the page holds the parts the agent gave)", () => {
  const r = readLoad({ ...PARTED, questions: PARTED.questions.map((q) => ({ ...q, part: 2 })) });
  assert.deepEqual(r.plan.questionParts, [1, 1, 1]);
  assert.equal(planText(r.plan), "Show: Sample Show\n5 min Intro\n10 min Demo\n1. How did it start?\n2. Who was first?\n3. What went wrong?\n30 min Main talk");
  assert.deepEqual(readPlan(planText(r.plan)).questionParts, [null, null, null], "the text alone reads as a pasted plan does (TOOLS-344's rule)");
});

test("the Worker hands the page the plan as the tool's arguments again, and the page reads the same plan", () => {
  for (const args of [PARTED, GOOD, { parts: [{ name: "Chat", minutes: 20 }] }]) {
    const first = readLoad(args).plan;
    assert.deepEqual(readLoad(loadArgs(first)).plan, first);
  }
  assert.deepEqual(loadArgs(readLoad(GOOD).plan).questions, GOOD.questions, "questions without parts stay plain text");
});

test("parts per question that are not clear are refused with a plain reason", () => {
  const refused = (questions, reason) => assert.match(readLoad({ ...PARTED, questions }).reason, reason);
  refused([{ text: "One?", part: 1 }, "Two?"], /Give every question its part, or none of them/);
  refused([{ text: "One?", part: 4 }], /Question 1's part must be a part's number, from 1 to 3/);
  refused([{ text: "One?", part: 0 }], /from 1 to 3/);
  refused([{ text: "One?", part: "1" }], /from 1 to 3/);
  refused([{ text: "One?", part: null }], /from 1 to 3/);
  refused([{ text: "One?", part: 2 }, { text: "Two?", part: 1 }], /Question 2 is in an earlier part than question 1\. List the questions in show order/);
  refused([{ text: "One?", part: 1, why: "x" }], /Question 1 must be some text, or \{ "text"/);
  refused([{ part: 1 }], /Question 1 must be some text/);
  refused([["One?"]], /Question 1 must be some text, or/);
});
