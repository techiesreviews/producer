// Built Producer and actual built Prompter, with local MCP/relay/queues and controlled transport.
// Speech, microphone and agent judgments are synthetic. This is not hosted or hardware proof.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { standIns } from './solo.mjs';
const TARGET = 'https://prompter.techies.tools';

export async function run({ browser, base, out, widths = [390, 1280], paceNextSuite = false }) {
  const checks = [], screenshots = [];
  let lastProducerTokenAt = 0;
  const root = process.env.KIT_PROMPTER_ROOT;
  if (!root) return { checks, screenshots, skipped: ['KIT_PROMPTER_ROOT is required'] };
  const { rig } = await import('../integration/prompter-rig.mjs');
  const { build } = await import(pathToFileURL(join(root, 'scripts/build.mjs')));
  const built = build(join(out, 'restart-prompter'));
  const html = built.html.replace('\n})();\n</script>', `
    window.__targetQueue = ask;
    addEventListener('message', e => {
      if (e.source !== opener || e.origin !== ${JSON.stringify(base)}) return;
      if (e.data.type === 'prompter:disconnect') { liveLink.disconnect(); window.fixtureDisconnect(); }
      if (e.data.type !== 'prompter:token') return;
      liveLink.adopt(e.data.token);
      queueMicrotask(() => window.__relay.call('get_open_script').then(() => opener.postMessage({ type: 'prompter:link', state: 'on' }, e.origin)));
    });
    opener.postMessage({ type: 'prompter:ready' }, ${JSON.stringify(base)});
  })();\n</script>`);
  assert.notEqual(html, built.html);
  for (const width of widths) for (const colorScheme of ['light', 'dark']) {
    const name = `${width === 390 ? 'phone' : 'desktop'}-${colorScheme}`;
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await context.addInitScript({ content: `
      if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {} });
      (${standIns.toString()})();
      WebSocket.OPEN = 1; WebSocket.CLOSING = 2;
      window.fixtureAudio = [];
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.failMic) throw new DOMException('Synthetic denied microphone', 'NotAllowedError');
        if (window.holdMic) await new Promise(resolve => { window.releaseMic = resolve; });
        const audio = new AudioContext();
        const stream = audio.createMediaStreamDestination().stream;
        fixtureAudio.push({ audio, stream });
        return stream;
      };
    ` });
    const targets = [], rigs = [], operations = [];
    let holdPush = false, releasePush, heldReply, finishHeldReply, holdToken = false, releaseToken;
    await context.exposeBinding('fixtureDisconnect', ({ page }) => rigs[targets.indexOf(page)]?.target.disconnect());
    await context.route(`${TARGET}/**`, async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/agent-token') {
        if (holdToken) { holdToken = false; await new Promise(resolve => { releaseToken = resolve; }); }
        const current = await rig({ async afterDelivery(cue) {
          const target = targets[rigs.indexOf(current)];
          const reply = await target.evaluate(cue => window.__relay.call(cue ? 'push_suggestions' : 'clear_suggestions', cue ? { items: [{ kind: 'point', text: cue.text }] } : {}), cue);
          assert.equal(reply.error, undefined);
        } });
        // Capture each relay separately; later recovery must never reuse the retired relay.
        rigs.push(current);
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': base }, body: JSON.stringify({ token: current.token }) });
      }
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (path.startsWith('/fonts/')) return route.fulfill({ contentType: 'font/woff2', body: readFileSync(join(built.dir, path)) });
      return route.fulfill({ status: 404, body: '' });
    });
    await context.route(`${base}/api/prompter-cue`, async route => {
      const body = route.request().postDataJSON();
      const index = rigs.findIndex(r => r.token === body.token);
      assert.notEqual(index, -1);
      operations.push({ index, operation: body.operation });
      const r = rigs[index];
      const answer = await r.deliver(r.token, body.operation === 'push' ? { text: body.text } : null);
      const held = holdPush && body.operation === 'push';
      if (held) {
        holdPush = false;
        heldReply = new Promise(resolve => { finishHeldReply = resolve; });
        await new Promise(resolve => { releasePush = resolve; });
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
      if (held) finishHeldReply();
    });
    const page = await context.newPage();
    page.on('request', request => { if (request.url() === `${base}/api/agent-token`) lastProducerTokenAt = Date.now(); });
    let piece = 0;
    const activeTracks = () => page.evaluate(() => fixtureAudio.flatMap(x => x.stream.getTracks()).filter(t => t.readyState === 'live').length);
    async function openTarget(button) {
      const opened = context.waitForEvent('page');
      await button.click(); const target = await opened; targets.push(target);
      await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your agent is linked'));
      return target;
    }
    async function request(text, { manual = false } = {}) {
      // The late-success case needs the existing manual cooldown while the old 15-second fetch is still live.
      // Other cases exercise automatic pauses. The hidden handler is a fixture, not a visible solo control.
      await page.clock.fastForward(manual ? 11_000 : 61_000);
      await page.evaluate(({ text, piece, manual }) => {
        window.__pendingCue = window.__relay.call('wait_for_cue', { seq: window.__seq ?? 0 });
        window.__speech.emit({ type: 'text', source: 'host', piece, final: true, text, start: piece * 32, end: piece * 32 + 31 });
        window.__speech.emit({ type: 'pause', source: 'host' });
        if (manual) {
          if (document.getElementById('suggestBtn').getAttribute('aria-disabled') === 'true') throw Error('Manual fixture request is not ready');
          document.getElementById('suggestBtn').click();
        }
      }, { text, piece: ++piece, manual });
      return page.evaluate(async () => {
        let c = (await window.__pendingCue).result;
        while (c.cue === 'read_chat') c = (await window.__relay.call('wait_for_cue', { seq: c.seq })).result;
        window.__seq = c.seq; return c;
      });
    }
    const answer = (c, suffix) => page.evaluate(({ c, suffix }) => window.__relay.call('post_suggestions', { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue: { kind: 'followup', idea: `synthetic-${suffix}`, text: `Who handles synthetic failure ${suffix}?`, why: 'A new failure path', part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches: [] } } }), { c, suffix });
    async function clearTargets() {
      for (let i = 0; i < targets.length; i++) {
        if (!targets[i].isClosed() && targets[i].url().startsWith(TARGET)) await targets[i].waitForFunction(() => __targetQueue.items.length === 0 && document.querySelector('.ask-box').hidden && document.querySelector('.ask-pill').hidden);
        assert.deepEqual(rigs[i].queue.items, []);
      }
    }
    async function delivered(index, suffix) {
      await targets[index].waitForFunction(text => __targetQueue.items.length === 1 && document.querySelector('.ask-text').textContent === text && !document.querySelector('.ask-box').hidden, `Who handles synthetic failure ${suffix}?`);
      assert.deepEqual(rigs[index].queue.items.map(x => x.text), [`Who handles synthetic failure ${suffix}?`]);
    }
    try {
      await page.goto(base); await page.clock.install(); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
      await page.locator('#planBtn').click();
      await page.locator('#planIn').fill('Show: Synthetic restart rehearsal\n30 Release\n1. Explain release testing\n30 Next steps\n2. Describe next year');
      await page.locator('#manualBtn').click(); await page.locator('#backBtn').click();
      await openTarget(page.locator('#connectBtn'));
      await page.evaluate(() => window.__relay.call('get_context'));
      await page.locator('#speechBtn').click(); await page.locator('#goBtn').click();
      await page.locator('#stopBtn').click(); await page.locator('#runBtn').click();
      holdPush = true;
      let c = await request('The first release failed when its restore alert disappeared.');
      await answer(c, 'original'); await delivered(0, 'original');
      await page.locator('#stopBtn').click();
      assert.equal(await activeTracks(), 0, 'Stop releases every synthetic microphone track immediately');
      assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
      await clearTargets();
      if (width === 390 && colorScheme === 'light') await targets[0].close();
      else if (width === 390) await targets[0].goto('about:blank');
      else await targets[0].evaluate(origin => opener.postMessage({ type: 'prompter:link', state: 'elsewhere' }, origin), base);
      const stoppedPages = context.pages().length;
      await page.locator('#stopBtn').click(); // Listen can finish before the old push acknowledgment.
      await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Stop');
      assert.equal(context.pages().length, stoppedPages, 'Listen never opens a target from a checked preference');
      const stale = await answer(c, 'stale'); assert.equal(stale.result.shown, 0);
      const holdThroughFresh = width > 390 && colorScheme === 'light';
      if (!holdThroughFresh) { releasePush(); releasePush = null; await heldReply; }
      await page.locator('#backBtn').click();
      assert.equal(await page.locator('#prompterSw').innerText(), 'Retry my Prompter', 'Stop must expose the existing explicit recovery control');
      assert.equal(await page.locator('#prompterSw').getAttribute('data-tip'), 'Your Prompter is disconnected. Retry to link it again.');
      assert.equal(await page.locator('#prompterSay').textContent(), 'Your Prompter is disconnected. Retry to link it again.');
      assert.notEqual(await page.locator('#prompterSw').getAttribute('aria-disabled'), 'true');
      const pendingShot = join(out, `restart-reconnect-${name}.png`);
      await page.keyboard.press('Escape'); await page.screenshot({ path: pendingShot, fullPage: true }); screenshots.push(pendingShot);
      await openTarget(page.locator('#prompterSw'));
      await clearTargets(); // Reconnection alone must not replay the old cue.
      await page.locator('#goBtn').click();
      c = await request('A separate deployment failed because its fallback contact was missing.', { manual: holdThroughFresh });
      assert.notEqual(c.coaching.recent.at(-1).text, 'The first release failed when its restore alert disappeared.');
      assert.equal((await answer(c, 'fresh')).result.shown, 1);
      if (holdThroughFresh) {
        assert.equal(await page.locator('#qMain').innerText(), 'Who handles synthetic failure fresh?');
        const oldResponse = page.waitForResponse(response => response.url() === `${base}/api/prompter-cue` && response.request().postDataJSON().token === rigs[0].token && response.request().postDataJSON().operation === 'push');
        releasePush(); releasePush = null;
        let timer;
        try { await Promise.race([heldReply, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Retired response did not settle')), 3000); })]); }
        finally { clearTimeout(timer); }
        const response = await oldResponse;
        assert.equal(response.status(), 200, 'the retired successful reply is released before its fetch abort deadline');
        await response.finished();
      }
      assert.equal(await page.locator('#qMain').innerText(), 'Who handles synthetic failure fresh?');
      await delivered(1, 'fresh');
      assert.equal(operations.filter(x => x.index === 1 && x.operation === 'push').length, 1, 'retired acknowledgment cannot duplicate the fresh cue');
      assert.equal(operations.filter(x => x.index === 0 && x.operation === 'push').length, 1);
      const shot = join(out, `restart-fresh-${name}.png`);
      await page.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
      const targetShot = join(out, `restart-fresh-prompter-${name}.png`);
      await targets[1].screenshot({ path: targetShot, fullPage: true }); screenshots.push(targetShot);
      // A pending agent answer from a second restart cannot revive stopped speech.
      c = await request('A third failure concerned ownership of the notification backup.');
      await page.locator('#stopBtn').click(); await clearTargets();
      assert.equal((await answer(c, 'late-answer')).result.shown, 0);
      await page.locator('#stopBtn').click();
      await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Stop');
      assert.equal(context.pages().length, stoppedPages + 1, 'repeated Listen still opens no tab');
      await page.locator('#stopBtn').click();
      // Failed microphone restart cannot attach or publish to the retired target.
      await page.evaluate(() => { window.failMic = true; });
      await page.locator('#stopBtn').click();
      await page.waitForFunction(() => document.getElementById('stopBtn').textContent.includes('Listen') && document.getElementById('stopBtn').dataset.state === 'error');
      assert.equal(await activeTracks(), 0); await clearTargets();
      await page.locator('#backBtn').click();
      if (colorScheme === 'light' && width === 390) {
        await openTarget(page.locator('#prompterSw'));
        await page.evaluate(() => { window.failMic = false; }); await page.locator('#goBtn').click();
        await page.locator('#stopBtn').click();
        await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Stop');
        c = await request('The final distinct failure lost its escalation contact during a release.');
        assert.equal((await answer(c, 'before-end')).result.shown, 1);
        await delivered(2, 'before-end');
        await page.locator('#endBtn').click();
      } else if (colorScheme === 'light') {
        // Explicit opt-out is performed through Disconnect, as required by the existing locked switch.
        await page.locator('#connectBtn').click(); await page.locator('#prompterSw').click();
        assert.equal(await page.locator('#prompterSw').getAttribute('aria-checked'), 'false');
        await targets[1].close();
        await page.evaluate(() => { window.failMic = false; }); await page.locator('#goBtn').click();
        await page.locator('#stopBtn').click();
        await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Stop');
        assert.equal(context.pages().length, stoppedPages, 'opt-out and a closed target cannot reopen on Listen');
        await page.locator('#endBtn').click();
      } else {
        // End/Disconnect invalidate a recovery token still travelling from the fixed target route.
        holdToken = true;
        await page.locator('#prompterSw').click();
        await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Getting'));
        if (width === 390) await page.locator('#endBtn').click(); else await page.locator('#connectBtn').click();
        const tokenReply = page.waitForResponse(response => response.url().endsWith('/api/agent-token') && response.url().startsWith(TARGET));
        releaseToken(); releaseToken = null;
        await (await tokenReply).finished();
        await page.waitForFunction(() => !document.getElementById('prompterSw').dataset.tip.startsWith('Getting'));
        assert.equal(context.pages().length, stoppedPages + 1, 'late recovery cannot open a target after End or Disconnect');
        if (width !== 390) await page.locator('#endBtn').click();
      }
      await clearTargets();
      assert.ok(rigs.filter((_, i) => i < targets.length).every(r => r.target.state === 'off'), 'all opened target relay links are retired');
      assert.equal(await page.locator('#report').isVisible(), true);
      assert.equal(await activeTracks(), 0);
      assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
      checks.push(`${name}: pending push/answer, quick Listen, stale rejection, explicit Retry, ${holdThroughFresh ? 'fresh manual fixture after 11 seconds and successful retired reply' : 'distinct automatic fresh pause after cooldown'}, real bridge and both actual target queues/surfaces, repeated restart, failed mic, opt-out/closed target or End/Disconnect during recovery; no automatic tabs or storage`);
    } finally {
      releasePush?.(); releaseToken?.();
      for (const r of rigs) r.link.disconnect();
      for (const p of context.pages()) await p.evaluate(async () => { for (const { audio, stream } of window.fixtureAudio ?? []) { stream.getTracks().forEach(t => t.stop()); await audio.close(); } }).catch(() => {}); // A target may have closed during Disconnect; continue closing the remaining owned fixtures.
      await context.close();
    }
  }
  // These contexts share the local server's real client identity. Let their token window
  // expire before the next suite rather than changing identity or weakening the limiter.
  if (paceNextSuite && lastProducerTokenAt) await new Promise(resolve => setTimeout(resolve, Math.max(0, lastProducerTokenAt + 60_001 - Date.now())));
  return { checks, screenshots };
}
