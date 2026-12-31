// Browser checks for `kit specs tablet` (TOOLS-173): a computer and a tablet, each its own browser, paired through the real
// Worker and room (test/pair-kit.mjs). The computer's microphone and agent are the demo suite's stand-ins.
import assert from "node:assert/strict";
import { join } from "node:path";
import { PAIR_LIMITS } from "../../src/pair-protocol.mjs";
import { pairSite } from "../pair-kit.mjs";
import { FAINT, unnamed } from "./a11y.mjs";
import { ownAddress, standIns } from "./demo.mjs";

const TABLETS = [
  { name: "tablet-dark", colorScheme: "dark", viewport: { width: 1180, height: 820 } },
  { name: "tablet-light", colorScheme: "light", viewport: { width: 820, height: 1180 } },
  { name: "phone-dark", colorScheme: "dark", viewport: { width: 390, height: 844 } },
];
const PLAN = "Show: Tablet rehearsal\nGuest: Maya\n3 Intro\n5 Pricing\n2 Wrap-up\n1. How did you price it?\n2. What went wrong first?\n3. What comes next?";

/** The page's pairing sockets, passed to the Worker in this process; every other socket stays the stand-in's. */
const pairSockets = () => {
  const Other = window.WebSocket;
  const lines = new Map();
  let next = 0;
  window.__pairSizes = [];
  window.__pair = { lines, got: (id, kind, value) => {
    const ws = lines.get(id);
    if (kind === "message" && value.includes('"screen"')) window.__screen = value;
    if (kind === "message") ws.dispatchEvent(new MessageEvent("message", { data: value }));
    else if (ws.readyState !== 3) { ws.readyState = 3; ws.dispatchEvent(Object.assign(new Event("close"), { code: value })); }
  } };
  window.WebSocket = class {
    constructor(url, protocols) {
      if (new URL(url).pathname !== "/api/pair") return new Other(url, protocols);
      const ws = Object.assign(new EventTarget(), { readyState: 0 });
      const id = ++next;
      lines.set(id, ws);
      ws.send = (text) => { window.__pairSizes.push(text.length); window.__pairSend(id, text); };
      ws.close = () => { if (ws.readyState !== 3) { ws.readyState = 3; window.__pairClose(id); } };
      window.__pairOpen(id, protocols).then(() => { if (ws.readyState === 0) { ws.readyState = 1; ws.dispatchEvent(new Event("open")); } });
      return ws;
    }
  };
  // Remembers whether the page keeps the screen on.
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => {
    window.__awake = true;
    return Object.assign(new EventTarget(), { release: async () => { window.__awake = false; } });
  } } });
};

/** Stands for the deployed site: the browser sees this address, the local server answers. */
const PUBLIC = "https://preview-producer.techies.tools";

async function openPage(browser, base, site, options, path = "", served = "") {
  const context = await browser.newContext(ownAddress(options));
  if (served) await context.route(`${base}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: `${served}${pathname}${search}` }) });
  });
  const page = await context.newPage();
  const lines = new Map();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const tell = (id, kind, value) => page.evaluate((a) => window.__pair.got(...a), [id, kind, value]).catch(() => { /* the page is closing */ });
  let gate = null; // while it is there, no connection comes back
  await page.exposeFunction("__pairOpen", async (id, protocols) => {
    await gate;
    lines.set(id, await site.open(protocols, { message: (text) => tell(id, "message", text), close: (code) => tell(id, "close", code) }));
  });
  await page.exposeFunction("__pairSend", (id, text) => { lines.get(id).send(text); });
  await page.exposeFunction("__pairClose", (id) => { lines.get(id)?.close(); });
  await page.addInitScript(standIns);
  await page.addInitScript(pairSockets);
  await page.goto(`${base}/${path}`);
  return { context, page, problems, drop: () => [...lines.values()].at(-1).drop(),
    /** Drops the line and keeps it down until the returned function is called. */
    away() { let back; gate = new Promise((done) => { back = () => { gate = null; done(); }; }); [...lines.values()].at(-1).drop(); return back; } };
}

const words = (page, id, text) => page.waitForFunction(([i, t]) => document.getElementById(i).textContent.includes(t), [id, text], { timeout: 5000 })
  .catch(async (cause) => { throw new Error(`#${id} never says "${text}" but "${await page.locator(`#${id}`).textContent()}"`, { cause }); });

/** Every control on the screen a finger can press, smaller than 48px in height or width. */
const SMALL = () => [...document.querySelectorAll("button, input")].filter((el) => el.closest("#pad, #topPad, #join") && el.checkVisibility() && el.getClientRects().length)
  .map((el) => [el.id || el.textContent.trim(), el.getBoundingClientRect()]).filter(([, r]) => r.height < 47.5 || r.width < 47.5).map(([what, r]) => `${what} ${Math.round(r.width)}x${Math.round(r.height)}`);

/** Taps a control with an orange label, and looks at it in that same tap, while it waits for the computer's answer. */
async function tapOrange(page, selector) {
  const el = page.locator(selector).first();
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).addEventListener("click", (e) => {
    const el = e.currentTarget;
    const label = el.matches(".tb--primary") ? el : el.querySelector(".tb--primary");
    const faded = [];
    for (let n = label; n; n = n.parentElement) if (getComputedStyle(n).opacity !== "1") faded.push(n.id || n.className);
    window.__tapped = { orange: Boolean(label), waits: el.hasAttribute("data-busy"), faded, faint: ${FAINT} };
  }, { once: true })`);
  await el.tap();
  assert.deepEqual(await page.evaluate(() => window.__tapped), { orange: true, waits: true, faded: [], faint: [] }, `${selector}: a tapped orange label stays solid and readable`);
}

export async function run({ browser, base, out }) {
  const checks = [];
  const screenshots = [];

  await Promise.all(TABLETS.map(async ({ name, ...options }, i) => {
    const site = pairSite({ ip: `203.0.113.${200 + i}` });
    const desk = await openPage(browser, base, site, { viewport: { width: 1366, height: 900 }, colorScheme: options.colorScheme });
    const pad = await openPage(browser, base, site, { ...options, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const shot = async (page, what) => {
      const path = join(out, `tablet-${name}-${what}.png`);
      await page.screenshot({ path });
      screenshots.push(path);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}, ${what}: nothing sticks out sideways`);
      assert.deepEqual(await page.evaluate(FAINT), [], `${name}, ${what}: every text is readable`);
      assert.deepEqual(await unnamed(page), [], `${name}, ${what}: every control has a name`);
    };
    try {
      const computer = desk.page;
      const tablet = pad.page;
      const tap = (id) => tablet.locator(`#${id}`).tap();

      // The computer gives a code, the tablet joins with it.
      await computer.locator("#pairBtn").click();
      await words(computer, "pairBtn", "Waiting for tablet");
      const code = (await computer.locator("#pairCode").textContent()).replace(" ", "");
      assert.match(code, /^[2-9A-Z]{6}$/, `${name}: a six-character code`);
      const at = computer.locator("#pairAt");
      assert.ok(await at.isHidden(), `${name}: a local address, which a tablet cannot reach, does not show`);
      await computer.locator("#pairBtn").scrollIntoViewIfNeeded();
      await shot(computer, "code-on-the-computer");
      // The same page at a public address shows it next to the code, on a computer and in a phone-size window.
      const live = await openPage(browser, PUBLIC, pairSite({ ip: `203.0.113.${210 + i}` }), { viewport: { width: 1366, height: 900 }, colorScheme: options.colorScheme }, "", base);
      await live.page.locator("#pairBtn").click();
      await words(live.page, "pairBtn", "Waiting for tablet");
      assert.ok(await live.page.locator("#pairAt").isVisible(), `${name}: the web address shows next to the code`);
      assert.equal(await live.page.locator("#pairAt").textContent(), new URL(PUBLIC).host, `${name}: it is the address to open on the tablet`);
      assert.match(await live.page.locator("#pairCode").textContent(), /^[2-9A-Z]{3} [2-9A-Z]{3}$/, `${name}: with its code`);
      await shot(live.page, "address-on-the-computer");
      await live.page.setViewportSize({ width: 390, height: 844 });
      await live.page.locator("#pairInfo").scrollIntoViewIfNeeded();
      await shot(live.page, "address-on-a-phone-size");
      assert.deepEqual(live.problems, [], `${name}: no error at the public address`);
      await live.context.close();
      await tap("secondBtn");
      await tablet.locator("#joinIn").fill("222 222");
      await tap("joinBtn");
      await words(tablet, "joinBtn", "Code not found");
      await tablet.locator("#joinIn").fill(`${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase());
      assert.deepEqual(await tablet.evaluate(SMALL), [], `${name}: every control on the join screen is 48px or more`);
      assert.equal(await tablet.locator("#scanBtn").getAttribute("data-tip"), "Comes later", `${name}: Scan code says it is not built yet, in the API key's words`);
      await shot(tablet, "join");
      await tap("joinBtn");
      await words(computer, "pairBtn", "Tablet connected");
      await words(tablet, "padWaitTitle", "Connected");
      assert.ok(await computer.locator("#pairCode").isHidden(), `${name}: the used code goes`);
      assert.ok(await computer.locator("#pairAt").isHidden(), `${name}: and the address with it`);
      assert.ok(await computer.locator("#secondBtn").isHidden(), `${name}: a paired computer is not a tablet too`);
      assert.equal(await tablet.evaluate(() => document.activeElement.id), "padWaitTitle", `${name}: the focus moves on with the screen`);
      assert.equal(await tablet.evaluate(() => window.__awake), true, `${name}: the tablet's screen stays on`);
      const again = await openPage(browser, base, site, options, "#join");
      await again.page.locator("#joinIn").fill(code);
      await again.page.locator("#joinIn").press("Enter");
      await words(again.page, "joinBtn", "Code not found");
      await again.context.close();

      // A show with a guest: the tablet shows the card and the run order, and its touches move the show.
      await computer.locator('#modeSeg [data-v="guest"]').click();
      await computer.locator("#planBtn").click();
      await computer.locator("#planIn").fill(PLAN);
      const ready = async (id) => { await computer.locator(`#${id}`).click(); await computer.waitForFunction((b) => document.getElementById(b).dataset.state === "ok", id); };
      await computer.locator("#guestSeg button").first().click();
      for (const id of ["micBtn", "tabBtn", "speechBtn"]) await ready(id);
      await computer.locator("#goBtn").click();
      await words(tablet, "padMain", "How did you price it?");
      assert.equal(await tablet.evaluate(() => document.activeElement.id), "padTitle", `${name}: the focus goes along to the show`);
      await words(tablet, "padPart", "Start");
      await tapOrange(tablet, "#padPart");
      await words(computer, "runBtn", "Next part");
      await words(tablet, "padPart", "Next part");
      assert.deepEqual(await tablet.locator("#padList .run__name").evaluateAll((all) => all.map((el) => el.firstChild.data)), ["Intro", "Pricing", "Wrap-up"]);
      assert.deepEqual(await tablet.evaluate(SMALL), [], `${name}: every control on the show screen is 48px or more`);
      await shot(tablet, "show");

      // Stop on the tablet ends the listening on the computer; starting it again is the computer's.
      await words(tablet, "padHears", "Listening");
      await tap("padStop");
      await computer.waitForFunction(() => document.getElementById("listen").dataset.on === "false");
      assert.deepEqual(await computer.evaluate(() => [...new Set(window.__tracks.map((t) => t.readyState))]), ["ended"], `${name}: Stop ends every microphone and tab track`);
      await words(tablet, "padHears", "Not listening");
      assert.ok(await tablet.locator("#padStop").isHidden());
      assert.equal(await tablet.evaluate(() => document.activeElement.id), "padTitle", `${name}: Stop is gone, the focus stays on the screen`);

      const started = Date.now();
      await tap("padAsked");
      await words(computer, "qMain", "What went wrong first?");
      await words(tablet, "padMain", "What went wrong first?");
      const took = Date.now() - started;
      assert.ok(took < 1000, `${name}: Asked is on both screens within a second (${took} ms)`);
      const swapped = await tablet.locator("#padAlts .alt__q").first().textContent();
      await tablet.locator("#padAlts .alt").first().focus();
      await tablet.locator("#padAlts .alt").first().tap();
      await words(computer, "qMain", swapped);
      await words(tablet, "padMain", swapped);
      assert.ok(await tablet.evaluate(() => document.activeElement === document.querySelector("#padAlts .alt")), `${name}: the focus is on the row that took the place of the pressed one`);
      await tap("padSlow");
      await computer.waitForFunction(() => document.getElementById("slowBtn").getAttribute("aria-checked") === "true");
      await tablet.waitForFunction(() => document.getElementById("padSlow").getAttribute("aria-checked") === "true");

      // A tap meant for a card the computer no longer shows does nothing.
      const before = await computer.locator("#qMain").textContent();
      await tablet.evaluate((t) => { const [id] = [...window.__pair.lines.keys()].slice(-1); window.__pairSend(id, t); }, JSON.stringify({ type: "tap", do: "asked", key: "question:1:How did you price it?" }));
      await tablet.evaluate(() => { const [id] = [...window.__pair.lines.keys()].slice(-1); window.__pairSend(id, JSON.stringify({ type: "tap", do: "part", now: "Wrap-up", button: "Next part" })); });
      await tap("padSkip"); // sent after both, so once it is done they were read
      await computer.waitForFunction((was) => document.getElementById("qMain").textContent !== was, before);
      assert.equal(await computer.locator('#runList [data-s="now"] .run__name').evaluate((el) => el.firstChild.data), "Intro", `${name}: a late tap does not move the run order`);

      // The network drops: the tablet says so, its buttons rest, and it comes back by itself.
      await pad.drop();
      await words(tablet, "padLinkText", "Reconnecting");
      await words(computer, "pairBtn", "Tablet is away");
      assert.equal(await tablet.locator("#padAsked").getAttribute("aria-disabled"), "true", `${name}: no taps without the computer`);
      const resting = await tablet.locator("#padAlts .alt, #padSlow, #padEnd").evaluateAll((all) => all.map((el) => [el.getAttribute("aria-disabled"), el.dataset.tip, el.querySelectorAll(".off-mark").length]));
      assert.ok(resting.length > 1);
      for (const one of resting) assert.deepEqual(one, ["true", "Your computer is not connected right now.", 1], `${name}: the rows, Slow down and End rest too, and say why`);
      await words(tablet, "padLinkText", "Computer");
      await tablet.waitForFunction(() => document.getElementById("padLinkText").textContent === "Computer" && !document.getElementById("padAsked").hasAttribute("aria-disabled"));
      assert.equal(await tablet.locator("#pad .off-mark, #pad .alt[aria-disabled], #padSlow[aria-disabled], #padEnd[aria-disabled], #padEnd .off-mark").evaluateAll((all) => all.filter((el) => !el.closest("#padSuggest")).length), 0, `${name}: and everything is ready again`);

      // The end asks twice, and the report stays on the computer.
      await tap("padEnd");
      await words(tablet, "padEndText", "Press again to end");
      assert.ok(await computer.locator("#report").isHidden(), `${name}: one press does not end the show`);
      await tap("padEnd");
      await computer.locator("#reportTitle").waitFor();
      await words(tablet, "padWaitTitle", "The show has ended");
      assert.equal(await tablet.evaluate(() => document.activeElement.id), "padWaitTitle", `${name}: the focus goes to the end screen`);
      await shot(tablet, "ended");

      // Disconnect on the tablet, twice pressed: both sides know, the words are gone and the server keeps nothing.
      await tap("padLink");
      await tap("padLink");
      await words(computer, "pairBtn", "Pairing ended · pair again");
      await tablet.locator("#joinTitle").waitFor();
      assert.equal(await tablet.evaluate(() => window.__awake), false, `${name}: the tablet may sleep again`);
      const left = await tablet.evaluate(() => document.body.innerText + document.getElementById("pad").textContent + JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
      for (const said of ["How did you price it?", "What went wrong first?", "Tablet rehearsal"]) assert.ok(!left.includes(said), `${name}: the tablet forgets "${said}"`);
      assert.deepEqual(site.stored().filter((kept) => Object.keys(kept).length), [], `${name}: the server keeps nothing`);
      assert.deepEqual([...desk.problems, ...pad.problems], []);
      checks.push(`${name}: pairs once with a code, shows the show, a touch acts on both screens within a second, comes back after a dropped network, and disconnects clean`);
    } finally { await Promise.all([desk.context.close(), pad.context.close()]); }
  }));
  checks.push(await longWords({ browser, base, out, screenshots }));
  return { checks, screenshots };
}

/** The longest show on the smallest screen: nothing sticks out, Asked still works, and it fits the room's limit. */
async function longWords({ browser, base, out, screenshots }) {
  const long = (words, size) => words.repeat(Math.ceil(size / words.length)).slice(0, size).trim();
  const first = `Why did you  pick\tthis ${long("rather long question about everything ", 670)}?`; // two spaces and a tab, as pasted
  const plan = [`Show: ${long("Showname", 80)}`, `Guest: ${long("Guestname", 80)}`, ...Array.from({ length: 40 }, (_, i) => `3 Part ${i + 1} ${long("about something ", 70)}`), `1. ${first}`, "2. מה למדת מהשנה הראשונה?", "3. What comes next?"].join("\n");
  const site = pairSite({ ip: "203.0.113.210" });
  const desk = await openPage(browser, base, site, { viewport: { width: 1366, height: 900 } });
  const pad = await openPage(browser, base, site, { viewport: { width: 390, height: 844 }, colorScheme: "dark", isMobile: true, hasTouch: true });
  try {
    await desk.page.locator("#planBtn").click();
    await desk.page.locator("#planIn").fill(plan);
    await desk.page.locator('#modeSeg [data-v="guest"]').click();
    await desk.page.locator("#pairBtn").click();
    await words(desk.page, "pairBtn", "Waiting for tablet");
    await pad.page.locator("#secondBtn").tap();
    await pad.page.locator("#joinIn").fill(await desk.page.locator("#pairCode").textContent());
    await pad.page.locator("#joinBtn").tap();
    await words(desk.page, "pairBtn", "Tablet connected");
    await desk.page.locator("#manualBtn").click();
    await words(pad.page, "padMain", "Why did you pick this");
    assert.match(await pad.page.locator("#padMain").textContent(), /…$/, "a cut question says so");
    assert.equal(await pad.page.locator("#padList .run").count(), 40);
    const size = await desk.page.evaluate(() => Math.max(...window.__pairSizes));
    assert.ok(size > 1000 && size < PAIR_LIMITS.host, `the longest show fits what the room passes on (${size})`);
    const file = join(out, "tablet-phone-dark-long-words.png");
    await pad.page.screenshot({ path: file });
    screenshots.push(file);
    assert.deepEqual(await pad.page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, [...document.querySelectorAll("#pad *, .top *")].filter((el) => el.checkVisibility() && !el.closest(".sr") && el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.id || el.className)]), [true, []], "long words: nothing sticks out sideways");
    const rtl = () => pad.page.locator("#padAlts .alt__q").filter({ hasText: "מה למדת" }).evaluate((el) => [getComputedStyle(el).direction, el.querySelectorAll(".off-mark").length]);
    assert.deepEqual(await rtl(), ["rtl", 0]);
    await pad.page.locator("#padAlts .alt").last().focus();
    const focused = () => pad.page.evaluate(() => document.activeElement.querySelector(".alt__q")?.lastChild.data);
    assert.equal(await focused(), "What comes next?");
    // The rows change by themselves: a viewer's question comes in front, and later all rows are gone.
    const redraw = (alts) => pad.page.evaluate((next) => {
      const screen = JSON.parse(window.__screen);
      screen.card.alts = [...next, ...(next.length ? screen.card.alts : [])];
      window.__pair.got([...window.__pair.lines.keys()].at(-1), "message", JSON.stringify(screen));
    }, alts);
    const real = await pad.page.evaluate(() => window.__screen);
    await pad.page.locator("#padAlts .alt").first().focus();
    const second = await focused();
    await redraw([{ act: "pick", text: "Who pays?", why: "AI pick", chip: null }]);
    assert.equal(await pad.page.locator("#padAlts .alt").count(), 3);
    assert.equal(await focused(), second, "a row that comes in front does not take the focus");
    await tapOrange(pad.page, "#padAlts .alt"); // a viewer's question is the row with an orange Use
    await redraw([]);
    assert.equal(await pad.page.evaluate(() => document.activeElement.id), "padAsked", "no rows left: Asked");
    await pad.page.evaluate((text) => window.__pair.got([...window.__pair.lines.keys()].at(-1), "message", text), real);
    await pad.page.locator("#padAlts .alt").last().focus();
    const back = pad.away();
    await words(pad.page, "padLinkText", "Reconnecting");
    assert.deepEqual(await rtl(), ["rtl", 1], "a resting Hebrew question keeps its direction");
    assert.equal(await focused(), "What comes next?", "the focus stays on its row while the computer is away");
    await pad.page.locator("#padAlts .alt").last().tap({ force: true }); // a switched-off row: Playwright would wait for it
    assert.match(await pad.page.locator("#tip[data-on]").textContent(), /not connected right now/, "a resting row says why");
    back();
    const gap = await pad.page.locator("#padAlts .alt__q").filter({ hasText: "מה למדת" }).evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el.lastChild);
      return el.querySelector(".off-mark").getBoundingClientRect().left - words.getBoundingClientRect().right;
    });
    assert.ok(gap >= 5, `the "i" stands clear of the Hebrew words (${gap}px)`);
    await pad.page.waitForFunction(() => document.getElementById("padLinkText").textContent === "Computer" && !document.getElementById("padAsked").hasAttribute("aria-disabled"));
    assert.equal(await focused(), "What comes next?", "and when it is back");
    assert.equal(await pad.page.locator("#tip[data-on]").count(), 0, "the old reason does not stay on a row that is ready again");
    await pad.page.locator("#padAsked").tap();
    await words(pad.page, "padMain", "מה למדת");
    await words(desk.page, "qMain", "מה למדת");

    // The tablet's page goes away for good: the computer hears it, rather than waiting for a tablet that cannot come back.
    // (The stand-in line dies with the page, so the page is told it leaves; a real reload was tried on the test version.)
    await pad.page.evaluate(() => { dispatchEvent(new PageTransitionEvent("pagehide")); });
    await words(desk.page, "pairBtn", "Pairing ended");
    assert.deepEqual(site.stored().filter((kept) => Object.keys(kept).length), [], "and the server keeps nothing");
    return "phone-dark: an 80-letter show name, a 700-letter question with a tab, a Hebrew question and 40 parts fit, Asked works, and a closed tablet page ends the pairing";
  } finally { await Promise.all([desk.context.close(), pad.context.close()]); }
}
