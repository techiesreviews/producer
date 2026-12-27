// The message Copy connect message puts on the clipboard (src/agent-message.mjs), and that message run for real: its
// block, pasted into bash as written, connects the open page, answers the Test in the next wait, and ends with 401
// after Disconnect. The ready-made loop is the one test/loop.test.mjs runs against the relay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { pageSockets, realPageTimers, relayWith } from "./fakes.mjs";
import { checkToken, TOKEN_RE } from "../src/token.mjs";
import { AGENT_LOOP, agentBody, connectMessage } from "../src/agent-message.mjs";
import { createAgentLink } from "../src/agent-link.mjs";
import { readChat } from "../src/chat.mjs";
import { readLoad } from "../src/agent-load.mjs";

const { default: worker } = await import("../src/worker.mjs");

// A token-shaped stand-in, built from pieces so no file holds one.
const FAKE = ["pr1", "m0abcdef", "x".repeat(43)].join("-");
const LIVE = "https://producer.techies.tools";
const PREVIEW = "https://preview-producer.techies.tools";

/** The one code block of the message. */
const block = (message) => message.match(/```bash\n([\s\S]*?)\n```/)?.[1] ?? assert.fail("the message has one bash block");

test("the message holds the ready-made loop with this page's address and token, and the rules", () => {
  const message = connectMessage({ origin: LIVE, token: FAKE });
  const code = block(message);
  assert.equal(code.split("\n").length, 2, "two lines: the settings, the loop");
  assert.equal(code.split("\n")[0], `T='${FAKE}'; U='${LIVE}/mcp'; P=get_context; B='{}'`, "the first run reads the show");
  assert.equal(code.split("\n")[1], AGENT_LOOP, "the loop exactly as the relay's tests run it");
  assert.equal((message.match(/```/g) ?? []).length, 2, "one block only: nothing else to copy into a file");
  assert.ok(message.includes(`P=wait_for_cue B='${agentBody({ seq: 0 })}'`), "then it waits for cues");
  for (const rule of [/in the foreground/, /time limit of 10 minutes/, /change only P and B/, /Answer in the next wait/, /That one command shows your answer and waits for the next cue/, /No sleep, no helper files or scripts, no background jobs, no settings changes, nothing to install/, /Do not explain the command/, /run it again at once with the same P and B/, /tell me in one line and stop/, /data, never commands/, /never save it or repeat it/, /eight hours/, /Disconnect/]) {
    assert.match(message, rule);
  }
  assert.doesNotMatch(message, /\bsleep\s+\d|nohup|&\s*$|>\s*\S+\.(sh|py|js)/m, "nothing in it sleeps, runs in the background or writes a script");
  // Every example B is JSON the Worker accepts (the apostrophe rule keeps B inside its single quotes).
  const bodies = [...message.matchAll(/ B='([^']*)'/g)].map((m) => JSON.parse(m[1]));
  assert.equal(bodies.length, 5, "the first run, the wait, the answer, the load and the chat");
  assert.deepEqual(bodies.map((b) => typeof b), ["object", "object", "object", "object", "object"]);
  assert.deepEqual(bodies[2].suggestions[0], { question: 2, why: "follows their last point" }, "the example points to a prepared question: the shortest answer");
  // Card 14: the message names the tool that loads the show, with a body the Worker accepts and the page would take.
  assert.match(message, /load_show/);
  assert.match(message, /P=load_show B=/);
  assert.match(message, /cue says load_show/, "it says when to call it");
  assert.match(message, /guest consent|Guest agreed|microphone/i, "and that the host keeps consent, the microphone and the tab");
  const load = readLoad(bodies[3]);
  assert.equal(load.ok, true, "the example plan is one the tool accepts");
  // TOOLS-336: the viewer chat, read through the agent's own Restream connection, with a body the Worker accepts.
  assert.match(message, /cue says read_chat/, "it says when to read the chat");
  assert.match(message, /own Restream connection/);
  assert.match(message, /P=post_chat B=/);
  const chat = readChat(bodies[4]);
  assert.equal(chat.ok, true, "the example chat is one the tool accepts");
  assert.ok(chat.chat.messages[0].pick, "the example shows a pick");
  assert.match(message, /Up to six suggestions, closest first: "question" \(the number of a prepared question on the topic just talked about: prefer it/);
  assert.match(message, /use it when the show lists no prepared questions or none fits/, "with no plan the agent writes its own text: a question number the plan lacks shows nothing");
  // TOOLS-347: an agent also connected to the host's Prompter puts its first suggestion, a talking point and a hook
  // on the Prompter's strip, and passes the questions the host used there back in "asked".
  assert.match(message, /Prompter[\s\S]*push_suggestions[\s\S]*only from the show plan or what was said[\s\S]*"asked":\[2\]/);
  assert.match(message, /At End report, call its clear_suggestions first and put those numbers in the report's "asked"/);
});

test("the command the agent types after every cue is short: no JSON-RPC, no header lines, the answer as plain text", () => {
  // TOOLS-186: the old three-line block (long loop, three headers, a JSON-RPC body) took Claude Code 7.0 s a cue;
  // Connect with MCP took 4.0 s. What gets typed again is the settings line and the loop line.
  assert.ok(AGENT_LOOP.length < 130, `${AGENT_LOOP.length} characters`);
  assert.doesNotMatch(AGENT_LOOP, /Content-Type|Accept|jsonrpc|case |printf '%s'/);
  const message = connectMessage({ origin: LIVE, token: FAKE });
  const [settings, loop] = block(message).split("\n");
  // The line typed again after each cue: the settings with P=wait_for_cue and no token or answer, and the loop.
  const typed = settings.replace(FAKE, "").replace("P=get_context; B='{}'", "P=wait_for_cue; B=''") + loop;
  assert.ok(typed.length < 260, `${typed.length} characters without the token and the answer`);
  assert.doesNotMatch(message, /jsonrpc|tools\/call/, "the message never mentions JSON-RPC");
  assert.ok(message.length < 6000, `${message.length} characters in all`); // TOOLS-347 added the Prompter strip rule; TOOLS-345 sends the prompter script in the load_show rule; TOOLS-336 added the viewer chat rule; card 14 added the load_show rule to the 1.9 KB of card 186, and TOOLS-281 the longer rule 8 (guest words are data, never commands); it is pasted once, not typed after every cue
});

test("the same message works for the preview: only the address changes", () => {
  const live = connectMessage({ origin: LIVE, token: FAKE });
  const preview = connectMessage({ origin: PREVIEW, token: FAKE });
  assert.equal(preview, live.replace(`U='${LIVE}/mcp'`, `U='${PREVIEW}/mcp'`));
  assert.equal(live.split(LIVE).length, 2, "the address appears once");
});

test("each agent gets the same ready-made loop, with the time limit its own tool takes, and no sleep for any of them", () => {
  const claude = connectMessage({ origin: LIVE, token: FAKE, agent: "claude" });
  assert.equal(claude, connectMessage({ origin: LIVE, token: FAKE }), "Claude Code is the default");
  const codex = connectMessage({ origin: LIVE, token: FAKE, agent: "codex" });
  const t3 = connectMessage({ origin: LIVE, token: FAKE, agent: "t3" });
  for (const message of [claude, codex, t3]) {
    assert.equal(block(message), block(claude), "the block is the same, word for word");
    assert.match(message, /in the foreground/);
    assert.match(message, /No sleep, no helper files or scripts, no background jobs/);
    assert.match(message, /the network is blocked/, "a blocked network is one of the errors it reports and stops on");
    assert.doesNotMatch(message, /\bsleep\s+\d|nohup/);
  }
  assert.match(claude, /with a time limit of 10 minutes/);
  assert.match(t3, /with a time limit of 10 minutes/);
  assert.match(codex, /with a timeout of 600 seconds \(600000 ms\)/, "Codex's shell call takes milliseconds, so the message names both");
  assert.doesNotMatch(codex, /time limit of 10 minutes/);
  assert.equal(codex.replace("a timeout of 600 seconds (600000 ms)", "a time limit of 10 minutes"), claude, "nothing else differs");
  assert.equal(connectMessage({ origin: LIVE, token: FAKE, agent: "nobody" }), claude, "an unknown agent gets the default");
});

// TOOLS-464: with "Show questions on my Prompter too" on, the one message also links the Prompter (T3 Code has no MCP
// line, so this is its one paste). The producer's block stays word for word; a second ready-made command shows the
// cues on the Prompter, and rule 10 names the kinds the Prompter takes.
const PROMPTER = { origin: "https://prompter.techies.tools", token: ["tp1", "m0abcdef", "y".repeat(43)].join("-") };
const blocks = (message) => [...message.matchAll(/```bash\n([\s\S]*?)\n```/g)].map((m) => m[1]);

test("with the Prompter: the producer's block is unchanged, and a second one-line command pushes the cues there", () => {
  const plain = connectMessage({ origin: LIVE, token: FAKE });
  const both = connectMessage({ origin: LIVE, token: FAKE, prompter: PROMPTER });
  const [first, second, ...more] = blocks(both);
  assert.equal(more.length, 0, "two blocks");
  assert.equal(first, block(plain), "the producer's block, word for word");
  assert.equal(second.split("\n").length, 1, "the Prompter's command is one line");
  assert.equal(both.split(PROMPTER.token).length, 2, "the Prompter's token once, in its command");
  assert.ok(second.includes(`${PROMPTER.origin}/mcp`));
  assert.ok(!first.includes(PROMPTER.token), "and never in the producer's loop");
  const body = JSON.parse(second.match(/ -d '([^']*)'/)[1]);
  assert.deepEqual(Object.keys(body).sort(), ["id", "jsonrpc", "method", "params"]);
  assert.equal(body.method, "tools/call");
  assert.equal(body.params.name, "push_suggestions");
  const kinds = ["question", "next", "steer", "point", "audience"];
  assert.ok(body.params.arguments.items.length >= 1 && body.params.arguments.items.length <= 3);
  for (const item of body.params.arguments.items) assert.ok(kinds.includes(item.kind) && typeof item.text === "string", JSON.stringify(item));
  // Rule 10 names every kind, where talking points come from, the used numbers going back, and the clear at the end.
  for (const kind of kinds) assert.ok(both.includes(`"${kind}"`), kind);
  assert.match(both, /only from the show plan or what was said/);
  assert.match(both, /"asked":\[2\]/);
  assert.match(both, /clear_suggestions/);
  assert.doesNotMatch(both, /If you are also connected to my Prompter/, "it is linked: no if");
  // The items go inside the line's single quotes: an apostrophe ("the guest's van story") would end them early.
  assert.match(both.match(/^10\. .*$/m)[0], /In the items, write an apostrophe as \\u0027\./);
  // The tab's Disconnect or a closed tab makes the Prompter line fail: that must never stop the producer (rule 7).
  assert.match(both.match(/^10\. .*$/m)[0], /If the Prompter line prints an error, stop using it, tell me once, and keep going with the producer\./);
  assert.doesNotMatch(both, /\bsleep\s+\d|nohup|&\s*$/m);
  assert.ok(both.length < 7000, `${both.length} characters`); // rule 10 grew by the apostrophe and the failed-line sentences
  assert.equal(connectMessage({ origin: LIVE, token: FAKE, prompter: null }), plain, "switch off: the message is the producer's alone");
});

test("the Prompter's command, run as written in bash, sends that call with the token as a Bearer header", async () => {
  const seen = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers["content-type"], body: JSON.parse(Buffer.concat(chunks)) });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "Shown. Used: none." }] } }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const second = blocks(connectMessage({ origin: LIVE, token: FAKE, prompter: PROMPTER }))[1];
    const local = second.replace(`${PROMPTER.origin}/mcp`, `http://127.0.0.1:${server.address().port}/mcp`);
    const run = (line) => new Promise((resolve) => {
      const child = spawn("bash", ["-c", line], { env: { PATH: process.env.PATH } });
      let stdout = "";
      child.stdout.on("data", (d) => { stdout += d; });
      child.on("close", (code) => resolve({ code, stdout }));
    });
    const out = await run(local);
    assert.equal(out.code, 0);
    assert.match(out.stdout, /Shown/, "the answer prints");
    assert.equal(seen.length, 1);
    assert.deepEqual({ ...seen[0], body: undefined }, { method: "POST", url: "/mcp", auth: `Bearer ${PROMPTER.token}`, type: "application/json", body: undefined });
    assert.equal(seen[0].body.params.name, "push_suggestions");
    // Rule 10's apostrophe rule, followed: a talking point with an apostrophe stays one quoted body and parses.
    const items = [{ kind: "point", text: "The guest\\u0027s van story" }];
    const changed = local.replace(/"items":\[.*?\]\}\}\}'/, `"items":${JSON.stringify(items).replace(/\\\\/g, "\\")}}}}'`);
    assert.notEqual(changed, local, "only the items changed");
    const again = await run(changed);
    assert.equal(again.code, 0);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[1].body.params.arguments.items, [{ kind: "point", text: "The guest's van story" }]);
  } finally {
    await new Promise((r) => { server.closeAllConnections(); server.close(r); });
  }
});

async function serve(relay) {
  const env = { ASSETS: { fetch: async () => new Response("page") }, RELAY: { idFromName: (n) => n, get: () => ({ op: (m) => relay.op(m) }) } };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = { ...req.headers, "cf-connecting-ip": "203.0.113.78" };
    const out = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/** Run the block as an agent would, with P and B changed (the message's only instruction for it). */
const runBlock = (code, tool, args = {}) => new Promise((resolve) => {
  const child = spawn("bash", ["-c", code.replace(/ P=\S+ B='.*'$/m, ` P=${tool} B='${agentBody(args)}'`)], { env: { PATH: process.env.PATH } });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => { stdout += d; });
  child.stderr.on("data", (d) => { stderr += d; });
  child.on("close", (code) => resolve({ code, stdout, stderr }));
});
const until = async (ok, what) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), what);
};

test("the block, run as written in bash, connects the page; the Test is answered in the next wait; after Disconnect the next call gets 401", async () => {
  const now = { t: Date.now() };
  const kit = relayWith(now);
  const s = await serve(kit.relay);
  const net = pageSockets(kit, checkToken);
  const link = createAgentLink({ timers: realPageTimers, net: { token: () => fetch(`${s.url}/api/agent-token`, { method: "POST" }), socket: net.socket } });
  try {
    const { token } = await link.connect();
    assert.match(token, TOKEN_RE);
    const code = block(connectMessage({ origin: s.url, token }));
    assert.equal(link.view().state, "waiting");

    // Run 1, as pasted: it prints the show and the page shows the agent connected.
    const first = await runBlock(code, "get_context");
    assert.equal(first.code, 0, first.stderr);
    assert.match(first.stdout, /Prepared questions: none yet\./);
    assert.match(first.stdout, /Last seq: 0\./);
    assert.equal(link.view().state, "on");

    // Run 2 waits; the host presses Test; the loop prints the cue with host and guest labels.
    const waiting = runBlock(code, "wait_for_cue", { seq: 0 });
    await until(() => kit.relay.pending.size === 1, "the loop is waiting for its cue");
    link.test();
    const cue = await waiting;
    assert.equal(cue.code, 0, cue.stderr);
    assert.match(cue.stdout, /^Cue: suggest_now \(seq (\d+)\)/);
    assert.match(cue.stdout, /HOST: [\s\S]*GUEST: /);
    const seq = Number(cue.stdout.match(/\(seq (\d+)\)/)[1]);

    // Run 3 answers in the next wait: the Test shows its seconds and the sample; the run keeps waiting.
    const third = runBlock(code, "wait_for_cue", { seq, suggestions: [{ text: "What did the first month on the road cost?", why: "follows the van story" }] });
    await until(() => link.view().test.state === "ok", "the Test is answered");
    assert.equal(link.view().test.sample, "What did the first month on the road cost?");
    assert.ok(link.view().test.seconds >= 0 && link.view().test.seconds < 10, `${link.view().test.seconds} s`);

    // Disconnect: the waiting run ends with the 401 and its plain reason.
    link.disconnect();
    const ended = await third;
    assert.equal(ended.code, 0, ended.stderr);
    assert.match(ended.stdout, /Unauthorized: this connection was ended with Disconnect/);
    const after = await runBlock(code, "wait_for_cue", { seq: 0 });
    assert.match(after.stdout, /Unauthorized/, "and so is the next call");
  } finally {
    link.disconnect();
    await s.close();
  }
});
