// Browser check for `kit specs privacy` (TOOLS-177): one whole show with a guest, in which made-up words that appear
// nowhere else are typed, said and answered, then a search for those words everywhere the page could have left them.
// The microphone, speech worker, relay, clipboard and save picker are the demo suite's stand-ins; the real speech
// model's storage is checked in speech.mjs, and the server's side in test/relay.test.mjs and test/deploy-config.test.mjs.
// A phone browser has no save picker, so there the report is a download. A second, solo show runs with the Prompter
// switch on (the default) and checks what the page sends to the Prompter.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { VIEWS, ownAddress, standIns } from "./demo.mjs";

const SAID = "zebra lantern harbour";
const GUEST = "Quillon Testperson";
const ASKED = "What did the marmalade engine teach you?";
const NOTE = "velvet compass";
const SECRETS = [SAID, GUEST, "marmalade engine", NOTE];
const PROMPTER = "https://prompter.techies.tools";
const PLAN = `Show: Privacy rehearsal\nGuest: ${GUEST}\n3 Intro\n5 Story\n1. ${ASKED}\n2. What came next?`;

/** Whether a request carries one of the made-up words, in its address, its headers or its body. */
const carries = (r) => {
  let address = r.url;
  try { address = decodeURIComponent(r.url); } catch { /* a badly encoded address is searched as it is */ }
  const all = [address, JSON.stringify(r.headers), r.body].join("\n");
  return SECRETS.some((s) => all.includes(s));
};
const watch = (context) => {
  const sent = [];
  context.on("request", (r) => sent.push({ method: r.method(), url: r.url(), headers: r.headers(), body: r.postData() ?? "" }));
  return sent;
};

/** Everything a page can keep in the browser, by name and with its content. */
const KEPT = async () => {
  const databases = (await indexedDB.databases()).map((d) => d.name);
  const files = [];
  try { for await (const name of (await navigator.storage.getDirectory()).keys()) files.push(name); } catch (error) { files.push(`could not look: ${error.name}`); }
  return {
    local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, databases, files,
    caches: await caches.keys(), workers: (await navigator.serviceWorker.getRegistrations()).length, name: window.name,
    history: JSON.stringify(history.state), address: location.href,
  };
};

export async function run({ browser, base, out }) {
  const checks = [];
  const screenshots = [];

  for (const view of VIEWS.filter((v) => v.name === "desktop-light" || v.name === "phone-light")) {
    const { name, ...options } = view;
    const context = await browser.newContext({ ...ownAddress(options), acceptDownloads: true });
    try {
      const page = await context.newPage();
      const sent = watch(context);
      const downloads = [];
      const logged = [];
      page.on("download", (d) => downloads.push(d));
      page.on("console", (m) => logged.push(m.text()));
      await page.addInitScript(standIns);
      if (options.isMobile) await page.addInitScript(() => { delete window.showSaveFilePicker; });
      await page.goto(base);
      const press = (selector) => { const el = page.locator(selector).first(); return options.isMobile ? el.tap() : el.click(); };
      const ready = (id) => page.waitForFunction((i) => document.getElementById(i).dataset.state === "ok", id);

      await press('#modeSeg [data-v="guest"]');
      await press("#planBtn");
      await page.locator("#planIn").fill(PLAN);
      await page.locator("#prompterSw").evaluate((b) => b.click()); // the producer alone
      await press("#connectBtn");
      await page.waitForFunction(() => window.__relay.sockets[0]?.readyState === 1);
      await press("#micBtn");
      await ready("micBtn");

      // Rule 1: the guest is asked first. Everything else is ready, so the missing answer alone keeps the screen shut.
      if ((await page.locator("#tabBtn").getAttribute("aria-disabled")) !== "true") { await press("#tabBtn"); await ready("tabBtn"); }
      await press("#speechBtn");
      await ready("speechBtn");
      const go = page.locator("#goBtn");
      assert.deepEqual([await go.getAttribute("aria-disabled"), await go.getAttribute("data-tip")], ["true", "Answer Guest agreed first."], `${name}: the screen is shut and asks for the guest's answer`);
      await press("#guestSeg button");
      assert.notEqual(await go.getAttribute("aria-disabled"), "true", `${name}: the answer opens it`);
      await press("#goBtn");

      // Rule 2: Stop is on the screen while the page listens (speech.mjs checks the sign's words).
      await page.locator("#runBtn").waitFor();
      const sign = page.locator("#stopBtn");
      assert.ok(await sign.isVisible(), `${name}: Stop is on the screen while the page listens`);
      await press("#runBtn");
      await page.evaluate(([said]) => {
        window.__cue = window.__relay.call("wait_for_cue", { seq: 0, holdMs: 25000 });
        window.__speech.emit({ type: "text", source: "host", piece: 1, final: true, text: `We once built a ${said} together.`, start: 0, end: 31.5 });
        window.__speech.emit({ type: "pause", source: "host", at: 31.5 });
      }, [SAID]);
      const cue = await page.evaluate(() => window.__cue);
      assert.ok(JSON.stringify(cue).includes(SAID), `${name}: the words reach the host's own agent, so the search below looks for something that was really there`);

      // Rule 2, the other half: Stop ends the microphone and the tab at once.
      await press("#stopBtn");
      assert.deepEqual(await page.evaluate(() => [...new Set(window.__tracks.map((t) => t.readyState))]), ["ended"], `${name}: Stop ends every microphone and tab track`);

      await press("#askedBtn");
      await press("#endBtn");
      await page.locator("#reportTitle").waitFor();
      await page.evaluate((note) => window.__relay.call("post_report", { topics: [note], asked: [], clips: [{ at: "0:02", note }] }), NOTE);
      await page.getByText(NOTE).first().waitFor();
      const file = join(out, `privacy-${name}-report.png`);
      await page.screenshot({ path: file, fullPage: true });
      screenshots.push(file);

      // Rules 5 to 7: after the whole show the browser holds nothing, and no file was made without a press.
      const kept = await page.evaluate(KEPT);
      const empty = { local: {}, session: {}, cookie: "", databases: [], files: [], caches: [], workers: 0, name: "", history: "null", address: `${base.replace(/\/$/, "")}/` };
      assert.deepEqual(kept, empty, `${name}: the browser holds nothing of the show`);
      assert.deepEqual(await context.cookies(), [], `${name}: no cookie, not even one a script cannot read`);
      assert.equal(await page.evaluate(() => window.__saved), undefined, `${name}: no report file without Save report`);
      assert.equal(downloads.length, 0, `${name}: and no download`);

      // Rules 3 and 4: the words left the page through the relay to the host's agent only.
      assert.deepEqual(sent.filter(carries).map((r) => r.url), [], `${name}: no request carries what was typed or said`);
      const elsewhere = [...new Set(sent.map((r) => new URL(r.url).origin))].filter((o) => o !== new URL(base).origin);
      assert.deepEqual(elsewhere, [], `${name}: no request to another site`);
      assert.deepEqual(await page.evaluate(() => [...new Set(window.__relay.sockets.map((s) => new URL(s.url, location.href).pathname))]), ["/api/relay"], `${name}: one kind of live connection, the relay`);
      assert.deepEqual(logged.filter((l) => SECRETS.some((s) => l.includes(s))), [], `${name}: nothing said is written to the browser's console`);

      // Rule 6: Save report writes the file the host asked for, and only then.
      await press("#saveBtn");
      let saved;
      if (options.isMobile) {
        const download = downloads[0] ?? await page.waitForEvent("download");
        saved = await readFile(await download.path(), "utf8");
        assert.equal(downloads.length, 1, `${name}: one press, one file`);
      } else {
        await page.waitForFunction(() => window.__saved);
        saved = await page.evaluate(() => window.__saved);
      }
      assert.ok(saved.includes(SAID), `${name}: the saved file holds what was heard`);

      // Closing the tab: a new one in the same browser knows nothing of the show.
      await page.close();
      const again = await context.newPage();
      await again.addInitScript(standIns);
      await again.goto(base);
      const left = await again.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll("input, textarea")].map((el) => el.value).join("\n"));
      assert.deepEqual(SECRETS.filter((s) => left.includes(s)), [], `${name}: a new tab shows nothing of the last show`);
      assert.deepEqual(await again.evaluate(KEPT), empty, `${name}: and the browser still holds nothing`);
      checks.push(`${name}: a whole show leaves nothing in the browser, its words go to the host's agent only, Stop ends every track, and a new tab starts empty`);
    } finally { await context.close(); }
  }
  checks.push(await withPrompter({ browser, base }));
  return { checks, screenshots };
}

/** A solo show with the Prompter switch left on: the page itself passes each suggestion to the host's Prompter tab. */
async function withPrompter({ browser, base }) {
  const TOKEN = ["tp1", "standin", "P".repeat(32)].join("-"); // made up
  const CUE = "Say what it cost.";
  const context = await browser.newContext(ownAddress({ viewport: { width: 1366, height: 900 } }));
  try {
    const sent = watch(context);
    await context.route(`${PROMPTER}/**`, (route) => route.request().url().endsWith("/api/agent-token")
      ? route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": base }, body: JSON.stringify({ token: TOKEN }) })
      : route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Stand-in Prompter</title><script>
          window.__got = [];
          addEventListener("message", (e) => { window.__got.push(e.data); if (e.data.type === "prompter:token") opener.postMessage({ type: "prompter:link", state: "waiting" }, e.origin); });
          opener.postMessage({ type: "prompter:ready" }, ${JSON.stringify(base)});
        </script>` }));
    await context.route(`${base}/api/prompter-cue`, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, used: [], skipped: [] }) }));
    const page = await context.newPage();
    await page.addInitScript(standIns);
    await page.goto(base);
    await page.locator("#planBtn").click();
    await page.locator("#planIn").fill(`Show: ${GUEST}\n20 Story\n1. ${ASKED}\n2. ${NOTE}`);
    assert.equal(await page.locator("#prompterSw").getAttribute("aria-checked"), "true", "the Prompter switch is on by default");
    const opened = context.waitForEvent("page");
    await page.locator("#connectBtn").click();
    const tab = await opened;
    await page.waitForFunction(() => document.getElementById("prompterSw").dataset.tip.startsWith("Your Prompter is open"));
    await page.evaluate(() => window.__relay.call("get_context"));
    for (const id of ["micBtn", "speechBtn"]) {
      await page.locator(`#${id}`).click();
      await page.waitForFunction((i) => document.getElementById(i).dataset.state === "ok", id);
    }
    await page.locator("#goBtn").click();
    await page.locator("#runBtn").click();
    const shown = await page.evaluate(async ([said, text]) => {
      const waiting = window.__relay.call("wait_for_cue", { seq: 0 });
      window.__speech.emit({ type: "text", source: "host", piece: 1, final: true, text: `We once built a ${said} together.`, start: 0, end: 31.5 });
      window.__speech.emit({ type: "pause", source: "host", at: 31.5 });
      let c = (await waiting).result;
      while (c.cue === "read_chat") c = (await window.__relay.call("wait_for_cue", { seq: c.seq })).result;
      const cue = { kind: "followup", idea: "cost", text, part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches: [] };
      return (await window.__relay.call("post_suggestions", { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue } })).result;
    }, [SAID, CUE]);
    assert.equal(shown.shown, 1, "the suggestion is on the screen");
    await page.waitForFunction((t) => document.getElementById("qMain").textContent === t, CUE);
    const cues = () => sent.filter((r) => r.url === `${base}/api/prompter-cue`).map((r) => JSON.parse(r.body));
    if (!cues().some((c) => c.operation === "push")) await page.waitForRequest((r) => r.url() === `${base}/api/prompter-cue` && r.postDataJSON().operation === "push");
    await page.locator("#endBtn").click();
    await page.locator("#reportTitle").waitFor();
    await page.evaluate((note) => window.__relay.call("post_report", { topics: [note], asked: [], clips: [] }), NOTE);
    await page.getByText(NOTE).first().waitFor();

    for (const c of cues()) assert.deepEqual(c, c.operation === "push" ? { token: TOKEN, operation: "push", text: CUE } : { token: TOKEN, operation: "clear" }, "the page passes on the suggestion's text and nothing else");
    assert.deepEqual(sent.filter(carries).map((r) => r.url), [], "Prompter on: no request carries the plan, what was said or the report");
    const got = await tab.evaluate(() => window.__got);
    assert.ok(got.some((m) => m.type === "prompter:token"), "Prompter on: its tab got the token, so the check below looks at real messages");
    for (const m of got) assert.deepEqual(m, m.type === "prompter:token" ? { type: "prompter:token", token: TOKEN } : { type: "prompter:disconnect" }, "Prompter on: its tab gets the token and the goodbye, nothing else");
    const outside = sent.filter((r) => new URL(r.url).origin !== new URL(base).origin);
    assert.deepEqual([...new Set(outside.map((r) => new URL(r.url).origin))], [PROMPTER], "Prompter on: the Prompter is the only other site");
    assert.deepEqual(outside.filter((r) => r.method !== "GET").map((r) => [r.method, r.url, r.body]), [["POST", `${PROMPTER}/api/agent-token`, ""]], "Prompter on: it gets one empty request for its token");
    assert.ok(outside.every((r) => !r.url.includes(TOKEN)), "Prompter on: the token is never in an address");
    return "desktop, solo with the Prompter switch on: the Prompter gets the suggestion's text only, never the plan, what was said or the report";
  } finally { await context.close(); }
}
