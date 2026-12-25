// Browser check for `kit specs privacy` (TOOLS-177): one whole show with a guest, in which made-up words that appear
// nowhere else are typed, said and answered, then a search for those words everywhere the page could have left them.
// The microphone, speech worker, relay, clipboard and save picker are the demo suite's stand-ins; the real speech
// model's storage is checked in speech.mjs, and the server's side in test/relay.test.mjs and test/deploy-config.test.mjs.
import assert from "node:assert/strict";
import { join } from "node:path";
import { VIEWS, ownAddress, standIns } from "./demo.mjs";

const SAID = "zebra lantern harbour";
const GUEST = "Quillon Testperson";
const ASKED = "What did the marmalade engine teach you?";
const NOTE = "velvet compass";
const SECRETS = [SAID, GUEST, "marmalade engine", NOTE];
const PLAN = `Show: Privacy rehearsal\nGuest: ${GUEST}\n3 Intro\n5 Story\n1. ${ASKED}\n2. What came next?`;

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
    const context = await browser.newContext(ownAddress(options));
    try {
      const page = await context.newPage();
      const sent = [];
      const logged = [];
      context.on("request", (r) => sent.push({ url: r.url(), body: r.postData() ?? "" }));
      page.on("console", (m) => logged.push(m.text()));
      await page.addInitScript(standIns);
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

      // Rule 1: the guest is asked first. Without an answer the screen does not open and nothing listens.
      const go = page.locator("#goBtn");
      assert.equal(await go.getAttribute("aria-disabled"), "true", `${name}: the screen stays shut until the guest step is answered`);
      await press("#guestSeg button");
      if ((await page.locator("#tabBtn").getAttribute("aria-disabled")) !== "true") { await press("#tabBtn"); await ready("tabBtn"); }
      await press("#speechBtn");
      await ready("speechBtn");
      await press("#goBtn");

      // Rule 2: the listening sign is on screen while the page listens.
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

      // Rules 3 and 4: the words left the page through the relay to the host's agent only.
      assert.deepEqual(sent.filter((r) => SECRETS.some((s) => decodeURIComponent(r.url).includes(s) || r.body.includes(s))).map((r) => r.url), [], `${name}: no request carries what was typed or said`);
      const elsewhere = [...new Set(sent.map((r) => new URL(r.url).origin))].filter((o) => o !== new URL(base).origin);
      assert.deepEqual(elsewhere, [], `${name}: no request to another site`);
      assert.deepEqual(await page.evaluate(() => [...new Set(window.__relay.sockets.map((s) => new URL(s.url, location.href).pathname))]), ["/api/relay"], `${name}: one kind of live connection, the relay`);
      assert.deepEqual(logged.filter((l) => SECRETS.some((s) => l.includes(s))), [], `${name}: nothing said is written to the browser's console`);

      // Rule 6: Save report writes the file the host asked for, and only then.
      await press("#saveBtn");
      await page.waitForFunction(() => window.__saved);
      assert.ok((await page.evaluate(() => window.__saved)).includes(SAID), `${name}: the saved file holds what was heard`);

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
  return { checks, screenshots };
}
