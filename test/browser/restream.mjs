// Actual Chromium page and callback document, with synthetic OAuth and receive-only sockets.
// No real Restream account, microphone, studio capture or external chat request is used.
import assert from "node:assert/strict";
import { join } from "node:path";
import { runRecovery } from "../fixtures/restream-recovery.mjs";

const QUESTION = "How would you choose the first feature?";
function standIns() {
  const sockets = [], replies = new Map(); let seq = 0;
  class FixtureSocket extends EventTarget {
    constructor(url) {
      super(); this.url = String(url); this.readyState = 0; sockets.push(this);
      if (!this.url.startsWith("wss://chat.api.restream.io") || !window.__fixture.holdChatOpen) queueMicrotask(() => this.open());
    }
    open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
    emit(data) { this.dispatchEvent(new MessageEvent("message", { data: typeof data === "string" ? data : JSON.stringify(data) })); }
    send(raw) {
      if (this.url.startsWith("wss://chat.api.restream.io")) throw Error("No chat writes allowed");
      const m = JSON.parse(raw); if (m.type === "result") replies.get(m.id)?.(m);
    }
    close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
  }
  window.WebSocket = FixtureSocket;
  window.__fixture = {
    sockets,
    chat: () => sockets.filter((s) => s.url.startsWith("wss://chat.api.restream.io")).at(-1),
    call: (tool, args = {}) => new Promise((resolve) => {
      const id = `fixture-${++seq}`; replies.set(id, resolve);
      sockets.filter((s) => s.url.includes("/api/relay")).at(-1).emit({ type: "call", id, tool, args });
    }),
    message(text, id = "fixture-question") {
      this.chat().emit({ action: "event", timestamp: 1797350000, payload: { connectionIdentifier: "youtube:fixture", eventIdentifier: "not-unique", eventSourceId: 13, eventTypeId: 5, eventPayload: { author: { displayName: "Sample viewer" }, liveChatMessageId: id, text } } });
    },
  };
}

export async function run({ browser, base, out, widths = [1366, 390] }) {
  const recovery = await runRecovery({ browser, base, out, widths, standIns, only: process.env.PRODUCER_R2_CASE || process.env.PRODUCER_R1_CASE || "" });
  if (process.env.PRODUCER_R1_CASE || process.env.PRODUCER_R2_CASE) return recovery;
  const { checks, screenshots, records, layoutFindings } = recovery;
  let client = 0;
  for (const width of widths) for (const theme of ["light", "dark"]) {
    const name = `${width}-${theme}`;
    const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, colorScheme: theme, isMobile: width < 500, hasTouch: width < 500, extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:175:${++client}::1` } });
    try {
      const page = await context.newPage(), errors = [], sent = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await context.addInitScript(standIns);
      const shot = async (screen, selector) => {
        if (screen !== "unavailable") { await page.keyboard.press("Escape"); await page.evaluate(() => document.activeElement?.blur()); }
        if (selector) await page.locator(selector).scrollIntoViewIfNeeded();
        const findings = await page.evaluate(() => {
          const found = [];
          for (const selector of ["#chatBtn", "#chatAgentBtn", "#chatAiSw", "#chatState button"]) {
            const el = document.querySelector(selector); if (!el || !el.checkVisibility()) continue;
            const b = el.getBoundingClientRect();
            const min = matchMedia("(pointer: coarse)").matches ? 44 : 24;
            if (b.width < min || b.height < min) found.push({ kind: "tap-target", selector, detail: `${b.width.toFixed(1)} × ${b.height.toFixed(1)}; minimum ${min}px` });
            if (b.left < -1 || b.right > innerWidth + 1) found.push({ kind: "overflow", selector, detail: `Control outside ${innerWidth}px viewport` });
          }
          return found;
        });
        layoutFindings.push(...findings.map((finding) => ({ screen,width,theme,finding })));
        const path = join(out, `restream-${name}-${screen}.png`);
        await page.screenshot({ path, fullPage: false }); screenshots.push(path);
        records.push({ screen, width, theme, path });
      };
      // Honest missing-credentials state through the real Worker, before adding OAuth fixture routes.
      await page.goto(base);
      await page.waitForFunction(() => document.querySelector("#chatBtn").textContent.includes("not available yet"));
      assert.equal(await page.locator("#chatBtn").getAttribute("aria-disabled"), "true");
      await page.locator("#chatBtn").focus();
      await shot("unavailable", "#sChat");
      checks.push(`${name}: missing dedicated configuration stays unavailable on its control`);

      await context.route(`${base}/api/restream/**`, async (route) => {
        const path = new URL(route.request().url()).pathname.split("/").at(-1);
        const body = route.request().postDataJSON(); sent.push({ path, body });
        const response = path === "configuration" ? { available: true } : path === "start" ? { state: "fixture-state", url: "https://api.restream.io/login?state=fixture-state" } : path === "disconnect" ? { disconnected: true } : { accessToken: "fixture-access", refreshToken: "fixture-refresh", expiresIn: 3600 };
        await route.fulfill({ json: response });
      });
      await context.route("https://api.restream.io/login?**", (route) => route.fulfill({ status: 302, headers: { location: `${base}/auth/restream/callback?code=fixture-code&state=fixture-state` } }));
      await page.reload();
      await page.waitForFunction(() => !document.querySelector("#chatBtn").hasAttribute("aria-disabled"));
      assert.equal(await page.locator("#chatAiSw").getAttribute("aria-checked"), "false");
      await page.locator("#chatBtn").focus(); await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector("#chatBtn").textContent.includes("waiting for messages"));
      assert.equal(sent.filter((m) => m.path === "exchange").length, 1, "real callback posted once and closed");
      assert.equal(context.pages().length, 1, "owned OAuth popup closed");
      await shot("waiting", "#sChat");
      await page.locator("#planBtn").click();
      await page.locator("#planIn").fill("Show: Sample discussion\n2 Opening\n1. Choose one useful feature\n3 Discussion\n2. Test the first version");
      await page.locator("#manualBtn").click();
      await page.locator("#runBtn").click();
      await page.evaluate((text) => { window.__fixture.message(text); window.__fixture.message(text); window.__fixture.chat().emit("invalid JSON"); window.__fixture.chat().emit({ action: "unknown" }); }, QUESTION);
      await page.waitForFunction(() => document.querySelectorAll("#chatList .msg").length === 1);
      const row = page.locator("#chatList .msg").first();
      await row.getByRole("button", { name: "Use", exact: true }).click();
      assert.equal(await page.locator("#qMain").textContent(), QUESTION);
      await page.locator("#askedBtn").click();
      await page.evaluate(() => window.__fixture.message("<img src=x onerror=alert(1)>?", "fixture-markup"));
      assert.equal(await page.locator("#chatList img").count(), 0);
      await page.evaluate(() => window.__fixture.message("<img src=x onerror=alert(1)>?", "fixture-markup-2"));
      assert.equal(await page.locator("#chatList .msg").count(), 3, "R1-7: distinct message IDs with identical author/text/time both render");
      await page.locator("#chatList .msg").nth(2).getByRole("button", { name: "Skip", exact: true }).click();
      await page.locator("#runBtn").click();
      assert.match(await page.locator("#runList").textContent(), /Discussion/);
      await shot("receiving", "#chat");
      checks.push(`${name}: AI disconnected; question appears once; Use and Answered work; timer advances; unknown events ignored; markup stays text`);

      await page.evaluate(() => window.__fixture.chat().close());
      await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("reconnecting"));
      await shot("reconnecting", "#chat");
      await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("waiting for messages"));
      await page.evaluate((text) => window.__fixture.message(text), QUESTION);
      assert.equal(await page.locator("#chatList .msg").count(), 3, "replayed message is not duplicated");
      await page.evaluate(() => {
        const socket = window.__fixture.chat();
        for (const uuid of ["old", "replacement"]) socket.emit({ action: "connection_info", payload: { connectionIdentifier: "youtube:fixture", connectionUuid: uuid, status: "connected" } });
        socket.emit({ action: "connection_info", payload: { connectionIdentifier: "youtube:fixture", connectionUuid: "old", status: "error" } });
        socket.emit({ action: "connection_closed", payload: { connectionUuid: "old" } });
        socket.emit({ action: "connection_closed", payload: { connectionUuid: "unknown" } });
        socket.emit({ action: "connection_info", payload: { status: "error" } });
      });
      assert.match(await page.locator("#chatState button").textContent(), /connected/);
      await page.evaluate(() => window.__fixture.chat().emit({ action: "connection_closed", payload: { connectionUuid: "replacement" } }));
      assert.match(await page.locator("#chatState button").textContent(), /check live stream/);
      await page.evaluate(() => window.__fixture.chat().emit({ action: "connection_info", payload: { connectionIdentifier: "youtube:fixture", connectionUuid: "current", status: "connected" } }));
      assert.doesNotMatch(await page.locator("#chatState button").textContent(), /check live stream/);
      checks.push(`${name}: distinct IDs and reconnect replay; obsolete and unknown destination closes ignored; valid replacement clears warning`);

      // Connect a stand-in agent only after the independent chat and manual timer proof.
      await page.locator("#backBtn").click();
      await page.locator("#prompterSw").click();
      await page.locator("#connectBtn").click();
      await page.waitForFunction(() => window.__fixture.sockets.some((s) => s.url.includes("/api/relay")));
      const call = (tool, args) => page.evaluate(([t, a]) => window.__fixture.call(t, a), [tool, args]);
      const before = (await call("get_context")).result;
      assert.equal(before.viewerChat, undefined, "no questions shared before consent");
      assert.match(await page.locator("#chatAiSw").getAttribute("data-tip"), /share viewer questions and show context/, "enabled switch explains what consent shares");
      await page.locator("#chatAiSw").click();
      const allowed = (await call("get_context")).result.viewerChat;
      assert.equal(allowed.messages.length, 1, "only open questions shared");
      const picked = { ...allowed.messages[0], pick: "Fits the discussion" };
      assert.deepEqual((await call("post_chat", { chatSession: allowed.session, messages: [picked] })).result, { shown: 1 });
      await page.locator("#chatAiSw").click();
      assert.match((await call("post_chat", { chatSession: allowed.session, messages: [picked] })).error, /off|earlier/);
      await page.locator("#chatAiSw").click();
      assert.notEqual((await call("get_context")).result.viewerChat.session, allowed.session);
      await page.locator("#connectBtn").click();
      assert.equal(await page.locator("#chatAiSw").getAttribute("aria-checked"), "false");
      assert.match(await page.locator("#chatBtn").textContent(), /connected|waiting for messages/, "agent disconnect leaves the replacement destination signed in");
      checks.push(`${name}: consent required; known picks accepted; stale picks refused; agent disconnect leaves chat running`);
      await page.locator("#chatBtn").click();
      assert.equal(await page.locator("#chatList .msg").count(), 0, "sign-out clears viewer data");
      assert.equal(sent.filter((m) => m.path === "disconnect").length, 1);
      await page.locator('#streamSeg [data-v="wave"]').click();
      assert.match(await page.locator("#chatBtn").getAttribute("data-tip"), /Wave.video/);
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
      assert.deepEqual(errors, [], "no runtime errors");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no horizontal overflow");
      await shot("unavailable-stream", "#sChat");
      checks.push(`${name}: disconnect clears chat; Wave.video reason; no browser storage or horizontal overflow`);
    } finally { await context.close(); }
  }
  return { checks, screenshots, records, layoutFindings };
}
