// Adjacent lifecycle boundaries, exercised through the real page controls with synthetic OAuth and sockets.
import assert from "node:assert/strict";

export const LIFECYCLE_CASES = ["exchange", "handshake", "replay", "refresh", "agent-failure", "demo-agent", "demo-failure", "demo-direct"];

export async function checkLifecycle({ scenario, page, context, routing, call, connectChat, connectAgent, plan, shot }) {
  const live = page.locator("#chatState button");
  const rows = page.locator("#chatList .msg");
  const setup = async () => { if (await page.locator("#live").isVisible()) await page.locator("#backBtn").click(); };
  const resume = async () => { if (await page.locator("#setup").isVisible()) await page.locator("#goBtn").click(); };
  const emit = (text, id) => page.evaluate(([text, id]) => window.__fixture.message(text, id), [text, id]);
  const heartbeat = () => page.evaluate(() => window.__fixture.chat().emit({ action: "heartbeat" }));
  const holdSocket = () => page.evaluate(() => { window.__fixture.holdChatOpen = true; });
  const seed = async () => {
    await emit("Answered question?", "answer"); await emit("Skipped question?", "skip"); await emit("Open question?", "open");
    await rows.nth(0).getByRole("button", { name: "Use", exact: true }).click();
    await page.locator("#askedBtn").click();
    await rows.nth(1).getByRole("button", { name: "Skip", exact: true }).click();
  };
  const ledger = async () => {
    assert.equal(await rows.count(), 3, `${scenario}: the current-show ledger survives`);
    assert.equal(await page.locator('#chatList .msg[data-s="answered"]').count(), 1);
    assert.equal(await page.locator('#chatList .msg[data-s="skipped"]').count(), 1);
  };
  const exhaust = async () => {
    await page.evaluate(() => window.__fixture.chat().close());
    for (const delay of [1000, 2000, 4000, 8000, 16000, 30000]) {
      await page.clock.fastForward(delay);
      await page.evaluate(() => window.__fixture.chat().close());
    }
    assert.match(await live.textContent(), /try again/);
  };
  const report = async () => {
    await page.locator("#endBtn").click();
    assert.match(await page.locator("#ansList").textContent(), /Answered question/);
    assert.match(await page.locator("#notAnsList").textContent(), /Skipped question.*skipped/);
    assert.match(await page.locator("#notAnsList").textContent(), /Open question/);
    assert.equal(await page.locator("#ansList li").count(), 1);
    assert.equal(await page.locator("#notAnsList li").count(), 2);
    await shot(`${scenario}-report`, "#report");
  };
  if (scenario.startsWith("demo-")) {
    await page.locator("#demoBtn").click();
    const simulated = await page.locator("#chatList .msg__x").allTextContents();
    assert.ok(simulated.length > 0);
    if (scenario === "demo-direct") {
      await page.locator("#chatBtn").click(); // End the explicit demo.
      assert.equal(await rows.count(), 0);
      routing.login = "hold";
      const popupEvent = context.waitForEvent("page");
      await page.locator("#chatBtn").click();
      const popup = await popupEvent; await popup.waitForURL("https://api.restream.io/login?**");
      await page.locator("#chatBtn").click();
    } else {
      await connectAgent();
      await page.locator("#chatAgentBtn").click();
      assert.equal(await rows.count(), 0, "R2-10: switching demo to a real source clears simulated viewers");
      if (scenario === "demo-failure") {
        await call("post_chat", { problem: "Synthetic agent connection failed" });
        assert.equal(await rows.count(), 0);
        await page.locator("#chatAgentBtn").click();
      }
      await call("post_chat", { messages: [{ author: "Real-source fixture", text: "Actual source question?" }] });
    }
    await page.locator("#manualBtn").click();
    await page.locator("#endBtn").click();
    const reportText = await page.locator("#ansList, #notAnsList").allTextContents();
    for (const text of simulated) assert.ok(!reportText.join(" ").includes(text), "R2-10: no simulated viewer enters a real-source report");
    if (scenario !== "demo-direct") assert.match(reportText.join(" "), /Actual source question/);
    await shot(`${scenario}-report`, "#report");
    return;
  }
  if (scenario === "agent-failure") {
    await connectAgent(); await plan();
    await setup(); await page.locator("#chatAgentBtn").click(); await resume();
    await page.clock.fastForward(120001); // Both chat timeout and quiet agent.
    assert.match(await live.textContent(), /try again/, "R2-9: live failure remains visible instead of silently changing source");
    assert.match(await live.getAttribute("data-tip"), /No answer/);
    assert.equal(await live.getAttribute("aria-disabled"), null, "quiet agent can retry");
    await shot("live-agent-timeout", "#chat");
    await live.click();
    assert.match(await live.textContent(), /Connecting/);
    await call("post_chat", { problem: "Synthetic agent chat unavailable" });
    assert.match(await live.textContent(), /try again/);
    assert.match(await live.getAttribute("data-tip"), /Synthetic agent chat unavailable/);
    await live.click();
    await call("post_chat", { waiting: "Synthetic stream waiting" });
    await call("post_chat", { problem: "Synthetic second failure" });
    await setup();
    assert.match(await page.locator("#chatBtn").textContent(), /Connect Restream chat/);
    assert.equal(await page.locator("#chatBtn").getAttribute("aria-disabled"), null);
    assert.match(await page.locator("#chatAgentBtn").getAttribute("data-tip"), /Synthetic second failure/);
    await shot("setup-agent-failed");
    await page.locator("#connectBtn").click(); // Disconnect the established agent before creating a fresh connection.
    await page.locator("#connectBtn").click();
    assert.equal(await page.locator("#chatAgentBtn").getAttribute("aria-disabled"), "true", "R3-7: setup retry waits for the fresh agent's first call");
    await resume();
    assert.equal(await live.getAttribute("aria-disabled"), "true", "R3-7: live retry cannot claim an unaccepted request");
    await live.evaluate((button) => button.click());
    assert.match(await live.textContent(), /try again/);
    await shot("fresh-agent-retry-waits", "#chat");
    await call("get_context");
    assert.equal(await live.getAttribute("aria-disabled"), null);
    await live.click();
    assert.match(await live.textContent(), /Connecting/);
    await call("post_chat", { problem: "Synthetic recovered-agent failure" });
    await setup();
    await page.locator("#chatAgentBtn").click(); // Retry explicitly, then end the alternative using its existing control.
    await page.locator("#chatAgentBtn").click();
    await page.locator("#connectBtn").click(); // Independent direct sign-in works with no agent.
    await connectChat(); await resume();
    assert.match(await live.textContent(), /waiting for messages/);
    return;
  }
  await connectChat(); await plan(); await page.locator("#runBtn").click(); await seed();
  if (scenario === "exchange" || scenario === "handshake") {
    await exhaust(); await ledger();
    if (scenario === "exchange") {
      routing.login = "hold";
      const popupEvent = context.waitForEvent("page"); await live.click();
      const popup = await popupEvent; await popup.waitForURL("https://api.restream.io/login?**");
      await page.clock.fastForward(300001);
      assert.match(await live.getAttribute("data-tip"), /timed out/); await ledger();
      routing.login = "denied"; await live.click();
      await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("try again"));
      await ledger();
      routing.login = "success"; routing.exchangeFails = true; await live.click();
      await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("try again"));
      await ledger(); routing.exchangeFails = false;
      routing.holdExchange = true;
    } else await holdSocket();
    let entered;
    const exchangeEntered = new Promise((resolve) => { entered = resolve; }); routing.exchangeEntered = entered;
    await live.click();
    if (scenario === "exchange") await exchangeEntered;
    else await page.waitForFunction(() => window.__fixture.chat().readyState === 0 && document.querySelector("#chatState button").textContent.includes("Connecting"));
    await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("Connecting"));
    await live.click();
    await ledger(); // Exact R2-6 cancellation after valid callback, before final exchange or initial socket open.
    await shot(`${scenario}-cancelled`, "#chat");
    if (scenario === "exchange") {
      const firstRevoke = page.waitForRequest((request) => request.url().endsWith("/disconnect") && request.postDataJSON()?.refreshToken === "fixture-cancelled-r");
      await routing.exchanges[0].fulfill({ json: { accessToken: "fixture-cancelled", refreshToken: "fixture-cancelled-r", expiresIn: 3600 } });
      await firstRevoke; await ledger(); // Obsolete success before a new sign-in also cannot restore a session.
      let again;
      const secondExchange = new Promise((resolve) => { again = resolve; }); routing.exchangeEntered = again;
      await live.click(); await secondExchange;
      await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("Connecting"));
      await live.click(); await ledger();
      routing.holdExchange = false;
      await live.click(); // A newer grant succeeds before the second obsolete exchange response.
      await page.waitForFunction(() => document.querySelector("#chatState button").textContent.includes("waiting for messages"));
      const count = await page.evaluate(() => window.__fixture.sockets.length);
      const revoked = page.waitForRequest((request) => request.url().endsWith("/disconnect") && request.postDataJSON()?.refreshToken === "fixture-obsolete-r");
      await routing.exchanges[1].fulfill({ json: { accessToken: "fixture-obsolete", refreshToken: "fixture-obsolete-r", expiresIn: 3600 } });
      await revoked;
      assert.equal(await page.evaluate(() => window.__fixture.sockets.length), count, "obsolete exchange cannot replace the new socket");
      await ledger();
      await emit("Answered question?", "answer"); await ledger();
    } else {
      await page.evaluate(() => { window.__fixture.chat().open(); window.__fixture.message("Obsolete handshake?", "obsolete"); });
      await ledger();
    }
    await page.locator("#runBtn").click();
    assert.match(await page.locator("#runList").textContent(), /Discussion/);
    await report();
  } else if (scenario === "replay") {
    await emit("Open question?", "second-distinct-id");
    await exhaust(); await setup(); await connectAgent(); await page.locator("#chatAgentBtn").click();
    const instant = new Date(1797350000 * 1000);
    const times = [instant.toISOString().replace(".000Z", "Z"), new Date(instant.getTime() + 3600000).toISOString().replace("Z", "+01:00"), instant.toISOString()];
    const replay = ["Answered question?", "Skipped question?", "Open question?"].map((text, index) => ({ author: "Sample viewer", platform: "YouTube", time: times[index], text, pick: "Synthetic replay" }));
    await call("post_chat", { problem: "Synthetic alternative failure" });
    await page.locator("#chatAgentBtn").click();
    await call("post_chat", { messages: replay });
    assert.equal(await rows.count(), 4, "R2-7: cross-source replay keeps distinct direct IDs without duplicate legacy rows");
    assert.equal(await page.locator('#chatList .msg[data-s="answered"]').count(), 1);
    assert.equal(await page.locator('#chatList .msg[data-s="skipped"]').count(), 1);
    await page.locator("#chatAgentBtn").click(); // End the alternative, retain real history.
    await connectChat();
    for (const [text, id] of [["Answered question?", "answer"], ["Skipped question?", "skip"], ["Open question?", "open"], ["Open question?", "second-distinct-id"]]) await emit(text, id);
    assert.equal(await rows.count(), 4);
    await resume(); await page.locator("#endBtn").click();
    assert.equal(await page.locator("#ansList li").count(), 1);
    assert.equal(await page.locator("#notAnsList li").count(), 3);
    assert.doesNotMatch(await page.locator("#notAnsList").textContent(), /Answered question/);
    await shot("replay-report", "#report");
  } else if (scenario === "refresh") {
    await setup(); await connectAgent(); await page.locator("#chatAiSw").click();
    const allowed = (await call("get_context")).result.viewerChat;
    const picked = { ...allowed.messages[0], pick: "Synthetic late pick" };
    await call("post_chat", { chatSession: allowed.session, messages: [picked] });
    await page.clock.fastForward(50000); await heartbeat();
    await page.clock.fastForward(10001); // Agent quiet, but Restream remains healthy.
    await holdSocket();
    await page.clock.fastForward(29999); // Actual refresh timer: 120-second grant, refresh at 90 seconds.
    await page.waitForFunction(() => window.__fixture.chat().readyState === 0);
    assert.ok(routing.requests.some((request) => request.path === "refresh"));
    assert.match(await page.locator("#chatBtn").textContent(), /Connecting/);
    assert.equal(await page.locator("#chatAiSw").getAttribute("aria-checked"), "true", "R2-8: refresh cannot make existing consent look OFF");
    assert.equal(await page.locator("#chatAiSw").getAttribute("aria-disabled"), null, "R2-8: consent stays controllable while refreshing and quiet");
    await shot("refresh-quiet-consent");
    await page.locator("#chatAiSw").click();
    const off = async () => {
      assert.equal(await page.locator("#chatAiSw").getAttribute("aria-checked"), "false");
      assert.equal((await call("get_context")).result.viewerChat, undefined);
      assert.match((await call("post_chat", { chatSession: allowed.session, messages: [picked] })).error, /off|earlier/);
      assert.equal(await page.locator('.alt[data-act="pick"]').count(), 0);
    };
    await off();
    await page.evaluate(() => { const sockets = window.__fixture.sockets.filter((s) => s.url.startsWith("wss://chat.api.restream.io")); sockets[0].open(); sockets[0].emit({ action: "heartbeat" }); sockets.at(-1).open(); });
    await heartbeat(); await off();
    await page.evaluate(() => window.__fixture.chat().close());
    await page.clock.fastForward(1000);
    await off();
    await page.evaluate(() => window.__fixture.chat().open()); await heartbeat(); await off();
    await ledger(); await resume(); await shot("refresh-opted-out", "#chat");
    await setup();
    // An established session's replacement handshake is sign-out, not cancellation of a fresh grant.
    await page.clock.fastForward(89000);
    await page.waitForFunction(() => window.__fixture.chat().readyState === 0);
    await page.locator("#chatBtn").click();
    assert.equal(await rows.count(), 0, "established sign-out during refresh still clears the ledger");
  }
}
