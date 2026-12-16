// Browser checks for `kit specs suite`: the header suite switcher and the optional local LexTop Studio Helper
// (127.0.0.1:47830) on the built page through the real Worker. Generic local fixtures only; no real helper files.
// Checks: the page starts cleanly with no helper running (no request to the helper, no console error, no page
// error, the menu trigger quiet and the helper dot hidden); opening the menu is the explicit connect, and a
// refused helper leaves the menu's suite navigation working with the quiet absent state; with a stand-in helper
// answering on the pinned helper origin the same explicit open connects (dot and tooltip say so, the video list and
// the run order from runningOrder load), and a lost helper clears the connected state on the control.
import assert from "node:assert/strict";

const HELPER = "http://127.0.0.1:47830";
const PLAN = "Show: Fixture Session\n3 Intro\n1. What should we try?";

const helperState = (page) => page.evaluate(() => {
  const suite = document.querySelector("techies-suite");
  const root = suite?.shadowRoot;
  const dot = root?.querySelector(".helper-dot");
  const trigger = root?.querySelector(".trigger");
  const pop = root?.querySelector(".pop");
  const videoRow = root?.querySelector(".video-row");
  const select = root?.querySelector(".video-select");
  return {
    connected: Boolean(dot && !dot.hidden),
    dotHidden: dot ? dot.hidden : null,
    title: trigger?.title ?? null,
    popoverOpen: pop ? !pop.hidden : null,
    videoRowHidden: videoRow ? videoRow.hidden : null,
    videos: select ? [...select.options].map((o) => o.textContent) : [],
    apps: root ? [...root.querySelectorAll(".app")].map((a) => a.textContent.trim()) : [],
    hrefs: root ? [...root.querySelectorAll(".app")].map((a) => a.getAttribute("href")) : [],
  };
});

const openMenu = (page) => page.evaluate(() => document.querySelector("techies-suite").shadowRoot.querySelector(".trigger").click());

export async function run({ browser, base }) {
  const checks = [];
  const ok = (name) => checks.push(name);
  let client = 0;
  const ownAddress = (options) => ({ ...options, extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:51:${++client}::1` } });

  // 1. Helper absent at startup: no probe, no failed request, no console or page error.
  {
    const context = await browser.newContext(ownAddress({ colorScheme: "light", viewport: { width: 1366, height: 900 } }));
    const page = await context.newPage();
    const problems = [];
    const failed = [];
    const helperRequests = [];
    page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problems.push(`console ${m.type()}: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
    page.on("requestfailed", (r) => failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`));
    page.on("request", (r) => { if (r.url().startsWith(HELPER)) helperRequests.push(`${r.method()} ${r.url()}`); });
    await page.goto(`${base}/`);
    await page.waitForTimeout(900); // longer than the helper probe's 450 ms timeout
    const state = await helperState(page);
    assert.deepEqual(helperRequests, [], "absent at startup: the page does not request the optional helper");
    assert.deepEqual(failed, [], "absent at startup: no failed request");
    assert.deepEqual(problems, [], "absent at startup: no console error or page error");
    assert.deepEqual({ connected: state.connected, dotHidden: state.dotHidden, title: state.title, popoverOpen: state.popoverOpen }, { connected: false, dotHidden: true, title: "Techies apps", popoverOpen: false }, "absent at startup: the control stays quiet");
    ok("helper absent at startup: clean page with no helper request, no console error and a quiet suite trigger");
    await context.close();
  }

  // 2. Helper absent with the explicit open: a refused health probe is attempted and the menu still works.
  {
    const context = await browser.newContext(ownAddress({ colorScheme: "dark", viewport: { width: 1366, height: 900 } }));
    const page = await context.newPage();
    const helperRequests = [];
    const failed = [];
    page.on("request", (r) => { if (r.url().startsWith(HELPER)) helperRequests.push(`${r.method()} ${r.url()}`); });
    page.on("requestfailed", (r) => failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`));
    await page.route(`${HELPER}/**`, (route) => route.abort("connectionrefused"));
    await page.goto(`${base}/`);
    await page.waitForTimeout(600);
    assert.deepEqual(helperRequests, [], "absent before opening: still no helper request");
    await openMenu(page);
    await page.waitForTimeout(700);
    const state = await helperState(page);
    assert.equal(state.popoverOpen, true, "the suite menu opens without a helper");
    assert.deepEqual(state.apps, ["Plan & Thumbnail", "Script", "Prompter", "Producer", "Video Review"], "suite navigation stays available without a helper");
    assert.ok(state.hrefs.every((href) => /^https:\/\/[a-z0-9-]+\.techies\.tools/.test(href)), "the app links keep their suite addresses");
    assert.equal(state.connected, false, "a refused helper stays disconnected");
    assert.equal(state.title, "Techies apps", "the trigger keeps its absent tooltip");
    assert.equal(state.dotHidden, true, "the helper dot stays hidden");
    assert.equal(state.videoRowHidden, true, "no video list without a helper");
    assert.deepEqual(helperRequests, [`GET ${HELPER}/api/health`], "opening the menu made the one explicit health request");
    assert.deepEqual(failed, [`GET ${HELPER}/api/health net::ERR_CONNECTION_REFUSED`], "the refusal is the real failed request, not hidden");
    ok("helper absent on explicit open: one health request is refused and the menu keeps working in the absent state");
    await context.close();
  }

  // 3. Helper present (generic local fixture answers): explicit open connects, loads the plan, then a lost helper disconnects.
  {
    const context = await browser.newContext(ownAddress({ colorScheme: "light", viewport: { width: 1366, height: 900 } }));
    const page = await context.newPage();
    const helperRequests = [];
    page.on("request", (r) => { if (r.url().startsWith(HELPER)) helperRequests.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    let polls = 0;
    await page.route(`${HELPER}/**`, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/health") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      if (url.pathname === "/api/videos") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ videos: [{ id: "vid-1", title: "Fixture episode" }] }) });
      if (url.pathname === "/api/active") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: "vid-1" }) });
      if (url.pathname === "/api/videos/vid-1/role/runningOrder") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ text: PLAN }) });
      if (url.pathname === "/api/events/poll") {
        if (polls++ === 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ seq: 1, events: [] }) });
        }
        return route.abort("connectionrefused");
      }
      return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
    });
    await page.goto(`${base}/`);
    await page.waitForTimeout(600);
    assert.deepEqual(helperRequests, [], "present helper: still no request before the explicit open");
    assert.equal(await page.locator("#planIn").inputValue(), "", "no plan before connecting");
    await openMenu(page);
    await page.waitForFunction(() => {
      const root = document.querySelector("techies-suite")?.shadowRoot;
      const dot = root?.querySelector(".helper-dot");
      const trigger = root?.querySelector(".trigger");
      return dot && !dot.hidden && trigger?.title === "Studio helper connected";
    }, null, { timeout: 5000 });
    await page.waitForFunction(() => {
      const root = document.querySelector("techies-suite")?.shadowRoot;
      const row = root?.querySelector(".video-row");
      const select = root?.querySelector(".video-select");
      return row && !row.hidden && select && select.options.length > 0;
    }, null, { timeout: 5000 });
    const connected = await helperState(page);
    assert.equal(connected.connected, true, "the explicit open connects");
    assert.equal(connected.popoverOpen, true, "the menu stays open");
    assert.equal(connected.videoRowHidden, false, "the video row appears");
    assert.deepEqual(connected.videos, ["Fixture episode"], "the stand-in helper's video is listed");
    await page.waitForFunction((plan) => document.querySelector("#planIn")?.value === plan, PLAN, { timeout: 5000 });
    assert.equal(await page.locator("#planIn").inputValue(), PLAN, "the run order from the helper's runningOrder loaded into the plan");
    ok("helper present: explicit open connects, lists its video and loads the run order");
    await page.waitForFunction(() => {
      const root = document.querySelector("techies-suite")?.shadowRoot;
      const dot = root?.querySelector(".helper-dot");
      const trigger = root?.querySelector(".trigger");
      return dot?.hidden === true && trigger?.title === "Techies apps";
    }, null, { timeout: 5000 });
    const lost = await helperState(page);
    assert.equal(lost.connected, false, "a lost helper clears the connected state");
    assert.equal(lost.dotHidden, true, "the helper dot hides again");
    assert.equal(lost.title, "Techies apps", "the trigger returns to its absent tooltip");
    assert.equal(lost.popoverOpen, true, "the menu remains usable after the helper drops");
    assert.deepEqual(lost.apps, ["Plan & Thumbnail", "Script", "Prompter", "Producer", "Video Review"], "suite navigation remains after disconnecting");
    assert.ok(polls >= 2, "the lost helper was noticed on polling");
    ok("helper lost: the connected state clears on the control and suite navigation stays usable");
    await context.close();
  }

  return { checks, screenshots: [] };
}
