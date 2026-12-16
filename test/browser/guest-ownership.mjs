// Exercise the real setup boundary. KIT_PROMPTER_ROOT additionally uses the actual target relay and guest queues.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { standIns } from './solo.mjs';
const TARGET = 'https://prompter.techies.tools';
export async function run({ browser, base, out, widths = [390, 1280] }) {
  const checks = [], screenshots = [];
  const actual = process.env.KIT_PROMPTER_ROOT ? await import('../integration/prompter-rig.mjs') : null;
  for (const previousSolo of [true, false]) for (const width of widths) for (const colorScheme of ['light', 'dark']) {
    const r = actual ? await actual.rig({ guest: true }) : null;
    const token = r?.token ?? ['tp1', 'standin', 'B'.repeat(32)].join('-');
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    let target, releaseClear;
    const delivered = [];
    await context.route(`${TARGET}/**`, route => route.request().url().endsWith('/api/agent-token')
      ? route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': base }, body: JSON.stringify({ token }) })
      : route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Synthetic target handshake</title><script>
        addEventListener('message', e => {
          if (e.source === opener && e.origin === ${JSON.stringify(base)} && e.data.type === 'prompter:token') opener.postMessage({ type: 'prompter:link', state: 'on' }, e.origin);
        });
        opener.postMessage({ type: 'prompter:ready' }, ${JSON.stringify(base)});
      </script>` }));
    await context.route(`${base}/api/prompter-cue`, async route => {
      const body = route.request().postDataJSON();
      // Hold before actual target delivery, not merely before the HTTP acknowledgment.
      await new Promise(resolve => { releaseClear = resolve; });
      delivered.push(body.operation);
      const answer = r ? await r.deliver(token, body.operation === 'push' ? { text: body.text } : null) : { ok: true, used: [], skipped: [] };
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
    });
    const page = await context.newPage(); await page.addInitScript(standIns);
    await page.addInitScript(() => {
      const original = window.fetch;
      window.__projectionCalls = [];
      window.fetch = (...args) => { if (args[0] === '/api/prompter-cue') __projectionCalls.push(JSON.parse(args[1].body)); return original(...args); };
    });
    try {
      await page.goto(base);
      if (!previousSolo) await page.locator('#modeSeg [data-v="guest"]').click();
      const opened = context.waitForEvent('page');
      await page.locator('#connectBtn').click(); target = await opened;
      await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your agent is linked'));
      await page.evaluate(() => window.__relay.call('get_context'));
      if (r) { await r.elsewhere(); await r.returnHere(); }
      await target.evaluate(origin => {
        opener.postMessage({ type: 'prompter:link', state: 'elsewhere' }, origin);
        opener.postMessage({ type: 'prompter:link', state: 'waiting' }, origin);
        opener.postMessage({ type: 'prompter:link', state: 'on' }, origin);
      }, base);
      // A round trip through the original tab follows its queued window messages.
      await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your agent is linked'));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (previousSolo) await page.locator('#modeSeg [data-v="guest"]').click();
      const used = { kind: 'question', text: 'Which synthetic guest question was used?', number: 1 };
      const waiting = { kind: 'question', text: 'Which synthetic guest question is waiting?', number: 2 };
      if (r) { await r.agentPush([used, waiting]); r.queue.open(); r.queue.use(); }
      // Release a dangerous request only after the actual guest tap and waiting question exist.
      if (releaseClear) { const finished = page.waitForResponse(response => response.url().endsWith('/api/prompter-cue')); releaseClear(); await (await finished).finished(); }
      if (r) {
        assert.deepEqual(r.queue.items.map(x => x.text), [waiting.text], 'travelling solo clear must not erase the actual waiting guest question');
        const reply = await r.agentPush([used, waiting]);
        assert.deepEqual(reply.used, [used], 'the actual guest agent receives the used tap');
        assert.deepEqual(r.queue.items.map(x => x.text), [waiting.text], 'the used guest question cannot recur');
      }
      assert.deepEqual(await page.evaluate(() => __projectionCalls), [], 'unlocked show type grants no browser delivery, including solo-to-guest transitions');
      assert.deepEqual(delivered, []);
      const shot = join(out, `guest-ownership-${previousSolo ? 'solo-to-guest' : 'fresh'}-${width === 390 ? 'phone' : 'desktop'}-${colorScheme}.png`);
      await page.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
      checks.push(`${previousSolo ? 'solo-to-guest' : 'fresh guest'}: unlocked setup sends no browser clear; ${r ? 'actual relay, guest waiting question, used tap and nonrecurrence' : 'browser boundary (actual target is covered with KIT_PROMPTER_ROOT)'}`);
    } finally { releaseClear?.(); r?.link.disconnect(); await context.close(); }
  }
  return { checks, screenshots };
}
