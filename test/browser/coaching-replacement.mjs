// The built Producer and actual built Prompter UI, with synthetic speech and agent judgments.
// Actual target MCP/relay/queues/limiters run locally; only their transport into the browser is controlled.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { standIns } from './solo.mjs';
const TARGET = 'https://prompter.techies.tools';
export async function run({ browser, base, out, widths = [390, 1280], feedback = false }) {
  const checks = [], screenshots = [], failures = [];
  let fixtureClient = 0;
  const root = process.env.KIT_PROMPTER_ROOT;
  if (!root) {
    console.log('coaching-replacement skipped: KIT_PROMPTER_ROOT is required');
    return { checks, screenshots, skipped: ['KIT_PROMPTER_ROOT is required'] };
  }
  const { rig } = await import('../integration/prompter-rig.mjs');
  const { build } = await import(pathToFileURL(join(root, 'scripts/build.mjs')));
  const built = build(join(out, 'actual-prompter'));
  // Expose the real queue for assertions only. The target's own tools and renderer remain unchanged.
  const html = built.html.replace('\n})();\n</script>', `
    window.__targetQueue = ask;
    addEventListener('message', e => {
      if (e.source !== opener || e.origin !== ${JSON.stringify(base)} || e.data.type !== 'prompter:token') return;
      liveLink.adopt(e.data.token);
      queueMicrotask(() => window.__relay.call('get_open_script').then(() => opener.postMessage({ type: 'prompter:link', state: 'on' }, e.origin)));
    });
    opener.postMessage({ type: 'prompter:ready' }, ${JSON.stringify(base)});
  })();\n</script>`);
  assert.notEqual(html, built.html, 'the assertion bridge must be present in the test artifact');
  for (const scenario of (feedback ? ['equivalent-queued', 'equivalent-visible', 'whitespace-queued', 'whitespace-visible'] : ['unrelated'])) for (const width of widths) for (const colorScheme of ['light', 'dark']) for (const tap of (process.env.KIT_REPLACEMENT_TAP ? [process.env.KIT_REPLACEMENT_TAP] : (feedback ? ['use', 'skip'] : ['none', 'use', 'skip']))) {
    const name = `${scenario}-${width === 390 ? 'phone' : 'desktop'}-${colorScheme}-${tap}`;
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme, extraHTTPHeaders: { 'cf-connecting-ip': `2001:db8:624:${++fixtureClient}::1` } });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await context.addInitScript({ content: `
      if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {} });
      (${standIns.toString()})();
      WebSocket.OPEN = 1; WebSocket.CLOSING = 2;
    ` });
    let target, releaseClear, clearReached, heldTaps;
    const pendingClear = new Promise(resolve => { clearReached = resolve; });
    const errors = [];
    context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    const operations = [];
    const r = await rig({ async afterDelivery(cue) {
      const answer = await target.evaluate(cue => window.__relay.call(cue ? 'push_suggestions' : 'clear_suggestions', cue ? { items: [{ kind: 'point', text: cue.text }] } : {}), cue);
      assert.equal(answer.error, undefined);
    } });
    await context.route(`${TARGET}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/agent-token') return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': base }, body: JSON.stringify({ token: r.token }) });
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (path.startsWith('/fonts/')) return route.fulfill({ contentType: 'font/woff2', body: readFileSync(join(built.dir, path)) });
      return route.fulfill({ status: 404, body: '' });
    });
    await context.route(`${base}/api/prompter-cue`, async route => {
      const body = route.request().postDataJSON();
      operations.push(body.operation);
      let answer = await r.deliver(r.token, body.operation === 'push' ? { text: body.text } : null);
      if (feedback && body.operation === 'clear' && !heldTaps) {
        heldTaps = answer; clearReached();
        if (scenario.endsWith('queued')) await new Promise(resolve => { releaseClear = resolve; });
        else answer = { ...answer, used: [], skipped: [] };
      } else if (feedback && scenario.endsWith('visible') && body.operation === 'push' && heldTaps) {
        assert.deepEqual(r.queue.items.map(x => x.text), [body.text], 'B is actually published before delayed feedback');
        assert.deepEqual(await target.evaluate(() => __targetQueue.items.map(x => x.text)), [body.text]);
        answer = { ...answer, used: heldTaps.used, skipped: heldTaps.skipped };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
    });
    const page = await context.newPage();
    try {
      await page.goto(base);
      await page.clock.install(); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
      await page.locator('#planBtn').click();
      await page.locator('#planIn').fill('Show: Synthetic replacement\n20 Release\n1. Name the restore owner\n2. Explain the daily reminder\n20 Next steps\n3. Describe the next release');
      await page.locator('#manualBtn').click(); await page.locator('#backBtn').click();
      const opened = context.waitForEvent('page');
      await page.locator('#connectBtn').click(); target = await opened;
      await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your agent is linked'));
      await page.evaluate(() => window.__relay.call('get_context'));
      await page.locator('#speechBtn').click(); await page.locator('#goBtn').click();
      await page.locator('#stopBtn').click(); await page.locator('#runBtn').click();
      await page.evaluate(() => window.__speech.emit({ type: 'text', source: 'host', piece: 1, final: true, text: 'The restore failed because no alert reached the maintainer.', start: 0, end: 31 }));
      async function request(first = false) {
        await page.evaluate(first => {
          window.__pendingCue = window.__relay.call('wait_for_cue', { seq: window.__seq ?? 0 });
          if (first) window.__speech.emit({ type: 'pause', source: 'host' });
        }, first);
        // Solo keeps this existing control hidden; invoke its real click handler, as in the reviewer reproduction.
        if (!first) await page.locator('#suggestBtn').evaluate(button => button.click());
        return page.evaluate(async () => {
          let c = (await window.__pendingCue).result;
          while (c.cue === 'read_chat') c = (await window.__relay.call('wait_for_cue', { seq: c.seq })).result;
          window.__seq = c.seq; return c;
        });
      }
      async function accept(c, idea, text, matches = [], waitTarget = true) {
        const answer = await page.evaluate(({ c, idea, text, matches }) => window.__relay.call('post_suggestions', { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue: { kind: matches.length ? 'missed' : 'followup', idea, text, part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches } } }), { c, idea, text, matches });
        assert.equal(answer.result.shown, 1);
        await page.waitForFunction(text => document.getElementById('qMain').textContent === text, text);
        if (waitTarget) await target.waitForFunction(text => document.querySelector('.ask-text').textContent === text.replace(/\s+/g, ' ').trim() && !document.querySelector('.ask-box').hidden, text);
      }
      const a = await request(true);
      const originalText = scenario.startsWith('whitespace') ? 'Who  receives a failed restore alert?' : 'Who receives a failed restore alert?';
      await accept(a, 'alert-owner', originalText, [1]);
      await target.locator('.ask-veil').click({ position: { x: 5, y: 5 } });
      await target.locator('.ask-pill').click();
      assert.equal(await target.locator('.ask-box').isVisible(), true, 'A is explicitly opened for reading');
      if (tap !== 'none') {
        await target.locator(`[data-action="ask-${tap}"]`).click();
        r.queue[tap]();
      }
      await page.clock.runFor(11_000); // Advance the actual app clock past Suggest now cooldown without adding speech.
      const b = await request();
      assert.deepEqual(b.coaching.recent, a.coaching.recent, 'B uses the same still-valid speech, without a new line');
      if (feedback) {
        const text = 'Name the person responsible for restores.';
        await accept(b, 'restore-reworded', text, [1], false);
        await pendingClear;
        if (scenario.endsWith('queued')) {
          assert.equal(await page.locator('#qMain').innerText(), text, 'Producer B remains while confirmed clear ACK waits');
          assert.deepEqual(r.queue.items, [], 'equivalent B cannot enter target before clear ACK');
          assert.deepEqual(await target.evaluate(() => __targetQueue.items), []);
          const pendingShot = join(out, `coaching-feedback-pending-${name}.png`);
          await page.screenshot({ path: pendingShot, fullPage: true }); screenshots.push(pendingShot);
          releaseClear();
        }
        await page.waitForFunction(() => document.getElementById('qMain').textContent === 'No live cue', null, { timeout: 3000 });
        await target.waitForFunction(() => __targetQueue.items.length === 0 && document.querySelector('.ask-box').hidden, null, { timeout: 3000 });
        assert.deepEqual(r.queue.items, [], 'actual MCP target clears equivalent B');
        assert.equal(operations.filter(x => x === 'push').length, scenario.endsWith('queued') ? 1 : 2, 'queued B never publishes; visible B is cleared');
        const state = (await page.evaluate(() => window.__relay.call('get_context'))).result.coaching;
        assert.ok(state.excluded.some(x => x.idea === 'alert-owner' && x.matches.includes(1) && x.status === (tap === 'use' ? 'used' : 'dismissed')));
        await page.clock.runFor(11_000);
        const next = await request();
        const rejected = await page.evaluate(c => window.__relay.call('post_suggestions', { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue: { kind: 'missed', idea: 'different-restore-wording', text: 'Name who owns restores.', part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches: [1] } } }), next);
        assert.equal(rejected.result.shown, 0, 'later equivalent is rejected after actual returned tap');
        await page.waitForTimeout(20); // Let the rejection's projection settle while the app clock remains paused.
        assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
        assert.deepEqual(r.queue.items, []);
        for (const [surface, p] of [['producer', page], ['prompter', target]]) {
          const shot = join(out, `coaching-feedback-cleared-${surface}-${name}.png`);
          await p.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
        }
        checks.push(`${name}: actual Used/Skip feedback clears equivalent B on both built surfaces and both actual queues; target whitespace identity, pending clear ACK, delayed feedback after B publication and later-equivalent rejection`);
        continue;
      }
      await accept(b, 'alert-backup', 'Who takes over when the maintainer misses that alert?');
      const text = 'Who takes over when the maintainer misses that alert?';
      assert.deepEqual(await target.evaluate(() => __targetQueue.items.map(x => x.text)), [text], 'the actual built target queue contains only B');
      assert.deepEqual(r.queue.items.map(x => x.text), [text], 'the actual MCP target queue also contains only B');
      assert.deepEqual(operations, ['push', 'clear', 'push']);
      assert.deepEqual(r.events, ['push applied', 'clear applied', 'clear acknowledged', 'push applied'], 'clear is acknowledged before the replacement reaches the actual relay target');
      for (const [surface, p] of [['producer', page], ['prompter', target]]) {
        const shot = join(out, `coaching-replacement-${surface}-${name}.png`);
        await p.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
      }
      if (tap !== 'none') {
        const state = (await page.evaluate(() => window.__relay.call('get_context'))).result.coaching;
        assert.ok(state.excluded.some(x => x.idea === 'alert-owner' && x.matches.includes(1) && x.status === (tap === 'use' ? 'used' : 'dismissed')), 'replacement clear ACK must exclude A while B remains visible');
        await page.clock.runFor(11_000);
        const next = await request();
        const rejected = await page.evaluate(c => window.__relay.call('post_suggestions', { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue: { kind: 'missed', idea: 'different-restore-wording', text: 'Name the person responsible for restores.', part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches: [1] } } }), next);
        assert.equal(rejected.result.shown, 0, 'later prepared equivalent A is rejected');
      }
      checks.push(`${name}: accepted A explicitly open for reading; 11 seconds without speech; Suggest now accepts B from the same speech; both built surfaces show B, both actual queues contain only B, and clear acknowledgment precedes B; ${tap} tap suppresses A equivalents without dismissing B`);
    } catch (error) {
      // Preserve both surfaces and queue state when the regression fails, including the red-first proof.
      if (target) {
        const proof = { producer: await page.locator('#qMain').innerText(), targetText: await target.locator('.ask-text').innerText(), targetQueue: await target.evaluate(() => window.__targetQueue?.items), relayQueue: r.queue.items, events: r.events, operations };
        writeFileSync(join(out, `replacement-failure-${name}.json`), JSON.stringify(proof, null, 2));
        await page.screenshot({ path: join(out, `replacement-failure-producer-${name}.png`), fullPage: true });
        await target.screenshot({ path: join(out, `replacement-failure-prompter-${name}.png`), fullPage: true });
      }
      if (feedback) { failures.push(`${name}: ${error.message}`); continue; }
      throw Error(`${error.message}; target errors: ${errors.join('; ')}; target body: ${target ? (await target.locator('body').innerText()).slice(0, 400) : 'not opened'}`);
    } finally { releaseClear?.(); r.link.disconnect(); await context.close(); }
  }
  assert.deepEqual(failures, [], 'R10 built Producer and actual built Prompter regressions');
  return { checks, screenshots };
}
