// Negative browser checks for `kit specs suite`: the unapproved suite menu, folder controls and Studio Helper
// are absent from the built page (TOOLS-624). Chromium through the real Worker; only the fake relay (for the agent
// load check) and a missing save picker (for the manual download check) are stand-ins. No screenshots of unapproved UI.
// Checks: a clean load makes no Helper or off-site request, shows no suite/folder UI, navigation links or theme
// state, writes nothing to browser storage and reports no console or policy error; synthetic
// techies:helperready/videoselect events cannot change a manual, demo or agent plan or request the Helper; the page
// never navigates away; manual Save report still downloads the report with no picker.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MANUAL_PLAN = "Show: Fixture Session\n3 Intro\n1. What should we try?";
const AGENT_SHOW = {
  show: "Safety Sample",
  guest: "Sample Guest",
  questions: ["How did it start?", "Who paid first?"],
  parts: [{ name: "Intro", minutes: 3 }, { name: "Wrap-up", minutes: 4 }],
  notes: "Sample notes.",
};
const CLEAN = {
  suiteElement: false,
  suiteCustomElement: false,
  folderButtons: false,
  folderWords: false,
  suiteLinks: 0,
  suiteNames: false,
  bridge: false,
  themed: false,
  local: 0,
  session: 0,
  cookie: "",
  databases: 0,
  caches: 0,
  serviceWorker: false,
  serviceWorkers: 0,
};

// The Worker limits tokens per client address; each context gets its own made-up /64 in the documentation range.
let nextClient = 0;
const ownAddress = (options) => ({ ...options, extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:61:${++nextClient}::1` } });

// A relay stand-in that plays an agent: window.__relay.call(tool, args) sends one call to the page and waits for its
// answer. Only used by the agent-plan preservation check.
function standIns() {
  const relay = { sockets: [], answers: new Map(), next: 1 };
  class RelaySocket extends EventTarget {
    constructor(url, protocols) {
      super();
      Object.assign(this, { url, protocols, readyState: 0 });
      relay.sockets.push(this);
      queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); });
    }
    emit(message) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) })); }
    send(text) {
      const m = JSON.parse(text);
      if (m.type === "result") relay.answers.get(m.id)?.(m);
    }
    close(code = 1000) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event("close"), { code }));
    }
  }
  relay.call = (tool, args = {}) => new Promise((resolve, reject) => {
    const id = `call-${relay.next++}`;
    const timer = setTimeout(() => { relay.answers.delete(id); reject(new Error(`no answer to ${tool}`)); }, 5000);
    relay.answers.set(id, (m) => { clearTimeout(timer); resolve(m); });
    relay.sockets.at(-1).emit({ type: "call", id, tool, args });
  });
  window.WebSocket = RelaySocket;
  window.__relay = relay;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
}

const helperRequests = (urls) => urls.filter((url) => /:47830(?:\/|$)|localhost/i.test(url));
const offSite = (urls, base) => urls.filter((url) => url !== base && !url.startsWith(`${base}/`));

async function openPage({ browser, base, options = {}, withStandIns = false, noPicker = false }) {
  const context = await browser.newContext(ownAddress(options));
  const page = await context.newPage();
  if (withStandIns) await page.addInitScript(standIns);
  if (noPicker) await page.addInitScript(() => { delete window.showSaveFilePicker; });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`));
  });
  const urls = [];
  const problems = [];
  const navigations = [];
  page.on("request", (r) => urls.push(r.url()));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problems.push(`console ${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  await page.goto(`${base}/`);
  return { context, page, base, urls, problems, navigations, afterLoad: navigations.length };
}

async function cleanFacts(page, context) {
  const facts = await page.evaluate(async () => {
    const links = [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href") || "");
    const text = document.body.innerText;
    return {
      suiteElement: Boolean(document.querySelector("techies-suite")),
      suiteCustomElement: Boolean(customElements.get("techies-suite")),
      folderButtons: Boolean(document.querySelector("#folderBtn")) || Boolean(document.querySelector("#saveFolderBtn")),
      folderWords: /Open folder|Save to folder/.test(text),
      suiteLinks: links.filter((href) => /techies\.tools/i.test(href)).length,
      suiteNames: /Plan & Thumbnail|Techies apps/.test(text),
      bridge: typeof window.TechiesVideoFolder !== "undefined",
      themed: document.documentElement.hasAttribute("data-theme") || document.body.hasAttribute("data-theme"),
      local: localStorage.length,
      session: sessionStorage.length,
      cookie: document.cookie,
      databases: (await indexedDB.databases()).length,
      caches: (await caches.keys()).length,
      serviceWorker: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
    };
  });
  return { ...facts, serviceWorkers: context.serviceWorkers().length };
}

function expectSafe(name, { page, base, urls, problems, navigations, afterLoad }) {
  assert.deepEqual(helperRequests(urls), [], `${name}: no Helper request was made`);
  assert.deepEqual(offSite(urls, base), [], `${name}: only this site was requested`);
  assert.deepEqual(problems, [], `${name}: no console error, warning or CSP violation`);
  assert.equal(navigations.length, afterLoad, `${name}: the page never navigated away`);
  assert.equal(page.url(), `${base}/`, `${name}: still at the page address`);
}

async function dispatchSynthetic(page) {
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("techies:helperready", {
      detail: { videos: [{ id: "helper-video", title: "Helper Show" }], activeId: "helper-video" },
    }));
    window.dispatchEvent(new CustomEvent("techies:videoselect", {
      detail: { id: "helper-video", video: { title: "Helper Show" } },
    }));
  });
  // Deliberate fixed wait, not a stand-in for a locator: the built page has no listener for either event, so this
  // window is where a delayed side effect of a reintroduced listener (a queued task, timer or request) would show
  // up before the absence checks below. It bounds that observation at 400 ms; it does not prove absence, and a
  // slower effect falls outside it.
  await page.waitForTimeout(400); // deliberate: bounded window for delayed side effects; not proof of absence
}

export async function run({ browser, base }) {
  const checks = [];
  const ok = (name) => checks.push(name);

  // 1. Clean load and synthetic events with no plan: no unapproved UI or bridge, no helper/off-site request,
  // no storage, no console or policy problem, no navigation.
  {
    const opened = await openPage({ browser, base, options: { colorScheme: "light", viewport: { width: 1366, height: 900 } } });
    const { context, page } = opened;
    assert.deepEqual(await cleanFacts(page, context), CLEAN, "clean load: no suite/folder UI, bridge, theme state or browser storage");
    await dispatchSynthetic(page);
    assert.deepEqual(await cleanFacts(page, context), CLEAN, "synthetic events: still no suite/folder UI, bridge, theme state or browser storage");
    assert.equal(await page.locator("#planIn").inputValue(), "", "synthetic helper/video events load no plan into an empty box");
    assert.equal(await page.locator("#showLine").textContent(), "· no show loaded yet", "synthetic events leave the top bar empty");
    expectSafe("clean load and synthetic events", opened);
    ok("clean load: no suite/folder UI, bridge, storage, Helper request or off-site request; synthetic events stay inert");
    await context.close();
  }

  // 2. A manual plan stays in the box through synthetic events, and manual Save report still downloads the report
  // through the browser's plain download path (no picker).
  {
    const opened = await openPage({
      browser,
      base,
      options: { colorScheme: "light", viewport: { width: 1366, height: 900 }, acceptDownloads: true },
      noPicker: true,
    });
    const { context, page } = opened;
    assert.deepEqual(await cleanFacts(page, context), CLEAN, "manual context starts clean");
    await page.locator("#planBtn").click();
    await page.locator("#planIn").fill(MANUAL_PLAN);
    assert.equal(await page.locator("#planBtn").textContent(), "1 point · 1 part ✓", "manual plan is read");
    await dispatchSynthetic(page);
    assert.equal(await page.locator("#planIn").inputValue(), MANUAL_PLAN, "synthetic events leave the manual plan untouched");
    assert.equal(await page.locator("#showLine").textContent(), "· Fixture Session · solo", "synthetic events leave the manual show line");
    assert.equal(await page.locator("#planBtn").textContent(), "1 point · 1 part ✓", "synthetic events do not change the manual plan button");

    await page.locator("#manualBtn").click();
    await page.locator("#live").waitFor({ state: "visible" });
    await page.locator("#endBtn").click();
    await page.locator("#report").waitFor({ state: "visible" });
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#saveBtn").click()]);
    const filename = download.suggestedFilename();
    assert.match(filename, /^producer-report-\d{4}-\d{2}-\d{2}\.md$/, "manual Save report still downloads a dated Markdown file");
    const markdown = readFileSync(await download.path(), "utf8");
    assert.match(markdown, /^# End report · Fixture Session\b/, "the download carries the manual show");
    assert.match(markdown, /## Run order · plan vs real\n\n- 3:00 · Intro · not run/, "the download carries the manual run order");
    assert.match(markdown, /What should we try\?/, "the download carries the manual point");
    assert.equal(await page.locator("#saveBtn").textContent(), `Saved ✓ · ${filename}`, "Save report reports the downloaded file");
    assert.deepEqual(await cleanFacts(page, context), CLEAN, "manual plan and report write nothing to browser storage");
    expectSafe("manual plan and download", opened);
    ok("manual plan survives synthetic events; no folder UI or report redirect; Save report still downloads");
    await context.close();
  }

  // 3. A demo plan stays in the box through synthetic events.
  {
    const opened = await openPage({ browser, base, options: { colorScheme: "dark", viewport: { width: 1366, height: 900 } } });
    const { context, page } = opened;
    await page.locator("#demoBtn").click();
    const demoPlan = await page.locator("#planIn").inputValue();
    const demoLine = await page.locator("#showLine").textContent();
    assert.ok(demoPlan.startsWith("Show: Demo – A small app's first year"), "the demo show loads");
    assert.match(demoLine, /Demo – A small app's first year/, "the top bar names the demo show");
    await dispatchSynthetic(page);
    assert.equal(await page.locator("#planIn").inputValue(), demoPlan, "synthetic events leave the demo plan untouched");
    assert.equal(await page.locator("#showLine").textContent(), demoLine, "synthetic events leave the demo show line");
    assert.equal(await page.locator("#demoBtn").textContent(), "Demo loaded ✓", "synthetic events leave the demo button loaded");
    assert.deepEqual(await cleanFacts(page, context), CLEAN, "demo plan leaves browser storage empty");
    expectSafe("demo plan", opened);
    ok("demo plan survives synthetic helper/video events with no helper request and no storage");
    await context.close();
  }

  // 4. An agent-loaded plan stays in the box through synthetic events.
  {
    const opened = await openPage({
      browser,
      base,
      options: { colorScheme: "light", viewport: { width: 1366, height: 900 } },
      withStandIns: true,
    });
    const { context, page } = opened;
    await page.locator("#prompterSw").evaluate((b) => b.click()); // the producer alone: no Prompter token request
    await page.locator("#connectBtn").click();
    await page.waitForFunction(() => window.__relay.sockets.length === 1 && window.__relay.sockets[0].readyState === 1);
    const loaded = await page.evaluate((show) => window.__relay.call("load_show", show), AGENT_SHOW);
    assert.deepEqual(loaded.result, { loaded: true, questions: 2, parts: 2 }, "the agent's show loads");
    const agentPlan = await page.locator("#planIn").inputValue();
    const agentLine = await page.locator("#showLine").textContent();
    const loadLabel = await page.locator("#loadBtn").textContent();
    assert.ok(agentPlan.startsWith("Show: Safety Sample"), "the agent's show is in the plan box");
    assert.match(agentLine, /Safety Sample/, "the top bar names the agent's show");
    assert.match(loadLabel, /Points loaded by your agent · 2 points · 2 parts/, "the load button reports the agent's show");
    await dispatchSynthetic(page);
    assert.equal(await page.locator("#planIn").inputValue(), agentPlan, "synthetic events leave the agent plan untouched");
    assert.equal(await page.locator("#showLine").textContent(), agentLine, "synthetic events leave the agent show line");
    assert.equal(await page.locator("#loadBtn").textContent(), loadLabel, "synthetic events leave the agent load button");
    assert.deepEqual(await cleanFacts(page, context), CLEAN, "agent plan leaves browser storage empty");
    expectSafe("agent plan", opened);
    ok("agent-loaded plan survives synthetic helper/video events with no helper request and no storage");
    await context.close();
  }

  return { checks, screenshots: [] };
}
