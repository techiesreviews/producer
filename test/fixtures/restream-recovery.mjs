// Synthetic adverse-ordering checks in the actual page. No account, audio or studio capture.
import assert from "node:assert/strict";
import { join } from "node:path";
import { checkLifecycle, LIFECYCLE_CASES } from "./restream-lifecycle.mjs";

export async function runRecovery({ browser, base, out, widths, standIns, only = "" }) {
  const checks = [], screenshots = [], records = [], layoutFindings = [];
  const cases = ["history", "alternative", "stale", "quiet", "availability", "marks", ...LIFECYCLE_CASES];
  let client = 100;
  for (const width of widths) for (const theme of ["light", "dark"]) for (const scenario of cases.filter((s) => !only || s === only)) {
    const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, colorScheme: theme, isMobile: width < 500, hasTouch: width < 500, extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:175:${++client}::2` } });
    try {
      await context.addInitScript(standIns);
      const routing = { login: "success", holdExchange: false, exchanges: [], requests: [], expiresIn: scenario === "refresh" ? 120 : 3600 };
      let login = "success", probeFails = scenario === "availability";
      const page = await context.newPage(), errors = [];
      page.setDefaultTimeout(10000);
      page.setDefaultNavigationTimeout(10000);
      page.on("pageerror", (error) => errors.push(error.message));
      await context.route(`${base}/api/restream/**`, async (route) => {
        const path = new URL(route.request().url()).pathname.split("/").at(-1);
        routing.requests.push({ path, body: route.request().postDataJSON() });
        if (path === "exchange" && routing.holdExchange) { routing.exchanges.push(route); routing.exchangeEntered?.(); return; }
        if (path === "exchange" && routing.exchangeFails) return route.fulfill({ status: 503, json: { error: "Synthetic exchange failed" } });
        if (path === "configuration" && probeFails) return route.fulfill({ status: 503, json: { error: "Temporary fixture failure" } });
        const response = path === "configuration" ? { available: true } : path === "start" ? { state: "fixture-state", url: "https://api.restream.io/login?state=fixture-state" } : path === "disconnect" ? { disconnected: true } : { accessToken: "fixture-access", refreshToken: "fixture-refresh", expiresIn: routing.expiresIn };
        await route.fulfill({ json: response });
      });
      await context.route("https://api.restream.io/login?**", (route) => routing.login === "denied"
        ? route.fulfill({ status: 302, headers: { location: `${base}/auth/restream/callback?error=access_denied&state=fixture-state` } })
        : login === "success" && routing.login === "success"
          ? route.fulfill({ status: 302, headers: { location: `${base}/auth/restream/callback?code=fixture-code&state=fixture-state` } })
          : route.fulfill({ contentType: "text/html", body: "<title>Synthetic sign-in</title>" }));
      if (["history", "quiet", ...LIFECYCLE_CASES].includes(scenario)) await page.clock.install();
      await page.goto(base);
      const call = async (tool, args = {}) => {
        let timer;
        try {
          return await Promise.race([
            page.evaluate(([t, a]) => window.__fixture.call(t, a), [tool, args]),
            new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${scenario}: synthetic ${tool} did not answer`)), 10000); }),
          ]);
        } finally { clearTimeout(timer); }
      };
      const connectChat = async () => {
        await page.locator("#chatBtn").click();
        await page.waitForFunction(() => document.querySelector("#chatBtn").textContent.includes("waiting for messages"));
      };
      const plan = async () => {
        await page.locator("#planBtn").click();
        await page.locator("#planIn").fill("Show: Sample discussion\n2 Opening\n1. Choose one useful feature\n3 Discussion\n2. Test the first version");
        await page.locator("#manualBtn").click();
      };
      const connectAgent = async () => {
        await page.locator("#prompterSw").click();
        await page.locator("#connectBtn").click();
        await page.waitForFunction(() => window.__fixture.sockets.some((s) => s.url.includes("/api/relay")));
        await call("get_context");
      };
      const shot = async (screen, selector = "#sChat") => {
        await page.keyboard.press("Escape"); await page.evaluate(() => document.activeElement?.blur());
        await page.locator(selector).scrollIntoViewIfNeeded();
        const findings = await page.evaluate(() => {
          const found = [];
          for (const selector of ["#chatBtn", "#chatAgentBtn", "#chatAiSw", "#chatState button"]) {
            const el = document.querySelector(selector); if (!el?.checkVisibility()) continue;
            const b = el.getBoundingClientRect(), min = matchMedia("(pointer: coarse)").matches ? 44 : 24;
            if (b.width < min || b.height < min) found.push({ kind: "tap-target", selector, detail: `${b.width} × ${b.height}; minimum ${min}px` });
            if (b.left < -1 || b.right > innerWidth + 1) found.push({ kind: "overflow", selector, detail: `Control outside ${innerWidth}px viewport` });
          }
          return found;
        });
        layoutFindings.push(...findings.map((finding) => ({ screen, width, theme, finding })));
        assert.equal(findings.length, 0, `${scenario}: controls fit and keep usable targets`);
        const path = join(out, `restream-${width}-${theme}-${screen}.png`);
        await page.screenshot({ path }); screenshots.push(path); records.push({ screen, width, theme, path });
      };
      if (LIFECYCLE_CASES.includes(scenario)) {
        await checkLifecycle({ scenario, page, context, routing, call, connectChat, connectAgent, plan, shot });
      } else if (scenario === "availability") {
        await page.waitForFunction(() => !document.querySelector("#chatBtn").dataset.tip?.includes("Checking Restream"));
        assert.equal(await page.locator("#chatBtn").getAttribute("aria-disabled"), null, "R1-8: temporary check failure permits retry");
        assert.match(await page.locator("#chatBtn").textContent(), /try again/);
        await shot("probe-retry");
        probeFails = false;
        await connectChat();
      } else if (scenario === "marks") {
        await page.waitForFunction(() => !document.querySelector("#chatBtn").hasAttribute("aria-disabled"));
        for (const selector of ["#chatAgentBtn", "#chatAiSw"]) {
          assert.equal(await page.locator(selector).getAttribute("aria-disabled"), "true");
          assert.equal(await page.locator(`${selector} .off-mark`).count(), 1, "R1-10: unavailable control has the reused information mark");
        }
        await shot("information-marks");
      } else if (scenario === "history") {
        await connectChat(); await plan();
        await page.locator("#runBtn").click();
        await page.evaluate(() => {
          window.__fixture.message("Answered question?", "answer");
          window.__fixture.message("Skipped question?", "skip");
          window.__fixture.message("Open question?", "open");
        });
        await page.locator("#chatList .msg").nth(0).getByRole("button", { name: "Answered", exact: true }).click();
        await page.locator("#chatList .msg").nth(1).getByRole("button", { name: "Skip", exact: true }).click();
        await page.evaluate(() => window.__fixture.chat().close());
        for (const delay of [1000, 2000, 4000, 8000, 16000, 30000]) {
          await page.clock.fastForward(delay);
          await page.evaluate(() => window.__fixture.chat().close());
        }
        await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("try again"));
        assert.equal(await page.locator('#chatList .msg[data-s="answered"]').count(), 1);
        login = "hold";
        const popupEvent = context.waitForEvent("page");
        await page.locator("#chatState button").click();
        const popup = await popupEvent;
        await popup.waitForURL("https://api.restream.io/login?**");
        assert.equal(await page.locator("#chatList .msg").count(), 3, "R1-1: retry cannot erase current-show ledger before sign-in");
        await popup.close(); await page.clock.fastForward(501);
        await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("try again"));
        assert.equal(await page.locator('#chatList .msg[data-s="answered"]').count(), 1);
        assert.equal(await page.locator('#chatList .msg[data-s="skipped"]').count(), 1);
        // Cancelling the retry from its own control is also a cancellation, not sign-out.
        const cancelledFromControl = context.waitForEvent("page");
        await page.locator("#chatState button").click();
        const held = await cancelledFromControl;
        await held.waitForURL("https://api.restream.io/login?**");
        await page.locator("#chatState button").click();
        assert.equal(await page.locator("#chatList .msg").count(), 3, "R1-1: cancelling sign-in on its control retains history");
        await page.locator("#runBtn").click();
        assert.match(await page.locator("#runList").textContent(), /Discussion/);
        await shot("cancelled-retry", "#chat");
        await page.locator("#endBtn").click();
        assert.match(await page.locator("#ansList").textContent(), /Answered question/);
        assert.match(await page.locator("#notAnsList").textContent(), /Skipped question.*skipped/);
        assert.match(await page.locator("#notAnsList").textContent(), /Open question/);
        assert.match(await page.locator("#reportStats").textContent(), /1\s*viewer questions answered/);
        await shot("preserved-report", "#report");
      } else if (scenario === "alternative") {
        await plan(); await page.locator("#backBtn").click(); await connectAgent();
        await page.locator("#chatAgentBtn").click();
        await call("post_chat", { waiting: "Synthetic stream waiting" });
        await page.locator("#chatAgentBtn").click();
        assert.match(await page.locator("#chatBtn").textContent(), /Connect Restream chat/, "R1-2: ending alternative restores direct sign-in");
        await page.locator("#connectBtn").click();
        assert.equal(await page.locator("#chatBtn").getAttribute("aria-disabled"), null);
        await connectChat();
        await page.locator("#chatBtn").click();
        const previousRelays = await page.evaluate(() => window.__fixture.sockets.filter((s) => s.url.includes("/api/relay")).length);
        await page.locator("#connectBtn").click();
        await page.waitForFunction((previous) => {
          const relays = window.__fixture.sockets.filter((s) => s.url.includes("/api/relay"));
          return relays.length > previous && relays.at(-1).readyState === 1;
        }, previousRelays);
        await call("get_context");
        await page.locator("#chatAgentBtn").click();
        await call("post_chat", { problem: "Synthetic agent chat unavailable" });
        assert.equal(await page.locator("#chatBtn").getAttribute("aria-disabled"), null);
        await shot("alternative-failed");
        await connectChat();
      } else {
        await connectChat(); await plan(); await page.locator("#backBtn").click(); await connectAgent();
        await page.evaluate(() => window.__fixture.message("Current question?", "current"));
        await page.locator("#chatAiSw").click();
        const allowed = (await call("get_context")).result.viewerChat;
        const picked = { ...allowed.messages[0], pick: "Synthetic pick" };
        if (scenario === "stale") {
          await page.locator("#chatBtn").click();
          await page.locator("#chatAgentBtn").click();
          const answer = await call("post_chat", { chatSession: allowed.session, messages: [picked] });
          assert.match(answer.error, /earlier|direct/, "R1-14: old direct consent cannot cross to agent alternative");
          assert.equal(await page.locator("#chatList .msg").count(), 0);
          assert.equal(await page.locator('.alt[data-act="pick"]').count(), 0);
          await call("post_chat", { messages: [{ author: "New viewer", text: "New alternative question?" }] });
          assert.equal(await page.locator("#chatList .msg").count(), 1);
        } else {
          await page.clock.fastForward(60001);
          assert.equal(await page.locator("#chatAiSw").getAttribute("aria-checked"), "true");
          assert.equal(await page.locator("#chatAiSw").getAttribute("aria-disabled"), null, "R1-6: enabled sharing permits opt-out while agent quiet");
          await shot("quiet-opt-out");
          await page.locator("#chatAiSw").click();
          assert.match((await call("post_chat", { chatSession: allowed.session, messages: [picked] })).error, /off|earlier/);
          assert.equal((await call("get_context")).result.viewerChat, undefined, "late agent return cannot restore consent");
          // Source changes while quiet invalidate consent too.
          await page.locator("#chatAiSw").click();
          const old = (await call("get_context")).result.viewerChat;
          await page.clock.fastForward(60001);
          await page.locator('#streamSeg [data-v="wave"]').click();
          await page.locator('#streamSeg [data-v="restream"]').click();
          assert.equal(await page.locator("#chatAiSw").getAttribute("aria-checked"), "false");
          assert.ok((await call("post_chat", { chatSession: old.session, messages: [picked] })).error);
          assert.equal((await call("get_context")).result.viewerChat, undefined);
        }
      }
      assert.deepEqual(errors, [], "no runtime errors in recovery sequence");
      checks.push(`${width}-${theme}: ${scenario} recovery sequence passed`);
    } finally { await context.close(); }
  }
  return { checks, screenshots, records, layoutFindings };
}
