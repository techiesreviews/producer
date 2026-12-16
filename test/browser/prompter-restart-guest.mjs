// Built Producer and actual target MCP/relay/queue; popup transport, speech and agent are fixtures.
import assert from 'node:assert/strict';
import { standIns } from './solo.mjs';
const TARGET = 'https://prompter.techies.tools';

export async function run({ browser, base, paceNextSuite = true }) {
  if (!process.env.KIT_PROMPTER_ROOT) return { checks: [], screenshots: [], skipped: ['KIT_PROMPTER_ROOT is required'] };
  const { rig } = await import('../integration/prompter-rig.mjs');
  const checks = [];
  let lastProducerTokenAt = 0;
  for (const kind of ['paste', 'mcp']) for (const repeatWaiting of [false, true]) {
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await context.addInitScript({ content: `
      (${standIns.toString()})();
      WebSocket.OPEN = 1; WebSocket.CLOSING = 2;
      window.fixtureAudio = [];
      navigator.mediaDevices.getUserMedia = async () => {
        const audio = new AudioContext(), stream = audio.createMediaStreamDestination().stream;
        fixtureAudio.push({ audio, stream }); return stream;
      };
    ` });
    const targets = [], rigs = [], browserPushes = [];
    await context.exposeBinding('fixtureDisconnect', ({ page }) => rigs[targets.indexOf(page)]?.target.disconnect());
    await context.route(`${TARGET}/**`, async route => {
      if (new URL(route.request().url()).pathname === '/api/agent-token') {
        const current = await rig({ guest: true }); rigs.push(current);
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': base }, body: JSON.stringify({ token: current.token }) });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Synthetic target handshake</title><script>
        window.__token = null;
        addEventListener('message', e => {
          if (e.source !== opener || e.origin !== ${JSON.stringify(base)}) return;
          if (e.data.type === 'prompter:disconnect') { window.fixtureDisconnect(); return; }
          if (e.data.type === 'prompter:token') { __token = e.data.token; opener.postMessage({ type: 'prompter:link', state: 'on' }, e.origin); }
        });
        opener.postMessage({ type: 'prompter:ready' }, ${JSON.stringify(base)});
      </script>` });
    });
    const page = await context.newPage();
    page.on('request', request => {
      if (request.url() === `${base}/api/prompter-cue`) browserPushes.push(request);
      if (request.url() === `${base}/api/agent-token`) lastProducerTokenAt = Date.now();
    });
    const connect = page.locator(kind === 'mcp' ? '#mcpBtn' : '#connectBtn');
    async function openTarget(button) {
      const opening = context.waitForEvent('page');
      await button.click(); const target = await opening; targets.push(target);
      await target.waitForFunction(() => window.__token !== null);
      await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your agent is linked'));
      return target;
    }
    try {
      await page.goto(base);
      await page.clock.install(); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
      await page.locator('#planBtn').click();
      await page.locator('#planIn').fill('Show: Synthetic guest recovery\n30 Release\n1. Who owns the fallback?');
      await page.locator('#manualBtn').click(); await page.locator('#backBtn').click();
      await openTarget(connect); await page.evaluate(() => window.__relay.call('get_context'));
      const originalMessage = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(originalMessage.includes(rigs[0].token));
      await page.locator('#speechBtn').click(); await page.locator('#goBtn').click();
      await page.locator('#stopBtn').click();
      await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Stop');
      await page.locator('#stopBtn').click();
      await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Listen');
      await page.locator('#backBtn').click();
      await openTarget(page.locator('#prompterSw'));
      const soloReplacement = await targets[1].evaluate(() => window.__token);
      assert.equal(soloReplacement, rigs[1].token);
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), originalMessage, 'solo browser recovery does not secretly rewrite an agent command');
      if (repeatWaiting) {
        await page.evaluate(() => { window.__originalAgent = window.__relay.sockets.at(-1); });
        await page.clock.fastForward(61_000);
        await page.waitForFunction(() => document.getElementById('connectBtn').textContent.includes('Waiting') || document.getElementById('mcpBtn').textContent.includes('Waiting'));
        await connect.click();
        await page.evaluate(() => window.__relay.call('get_context'));
        assert.equal(await page.evaluate(() => window.__relay.sockets.at(-1) === window.__originalAgent), true, 'copying while Waiting reuses the old Producer connection');
      }
      await page.locator('#modeSeg [data-v="guest"]').click();
      assert.match(await page.locator('#connectBtn').innerText(), /^Copy connect message(?:\nslower)?$/, 'switching to guest after solo replacement requires a fresh agent handoff');
      await openTarget(connect); await page.evaluate(() => window.__relay.call('get_context'));
      const freshMessage = await page.evaluate(() => navigator.clipboard.readText());
      assert.notEqual(freshMessage, originalMessage);
      const currentToken = await targets[2].evaluate(() => window.__token);
      assert.ok(freshMessage.includes(currentToken));
      assert.ok(!freshMessage.includes(rigs[0].token) && !freshMessage.includes(soloReplacement));
      const current = rigs.find(r => r.token === currentToken);
      await current.agentPush([{ kind: 'question', number: 1, text: 'Who owns guest recovery?' }]);
      assert.deepEqual(current.queue.items.map(item => item.text), ['Who owns guest recovery?'], 'agent using the fresh handoff reaches the actual guest target queue');
      assert.ok(rigs.slice(0, 2).every(r => r.queue.items.length === 0));
      assert.equal(browserPushes.length, 0, 'unstarted solo and guest queues never grant browser projection');
      await connect.click();
      checks.push(`${kind}${repeatWaiting ? ' after Waiting copy and original agent resumption' : ''}: Stop and solo Retry before Start require a fresh guest agent/target handoff and deliver one guest question through actual target MCP/relay`);
    } finally {
      for (const r of rigs) r.link.disconnect();
      for (const p of context.pages()) await p.evaluate(async () => { for (const { audio, stream } of window.fixtureAudio ?? []) { stream.getTracks().forEach(t => t.stop()); await audio.close(); } }).catch(() => {}); // A target may have closed during Disconnect; continue closing the remaining owned fixtures.
      await context.close();
    }
  }
  // Shared local-client token capacity must recover before the next suite; do not spoof identities or relax limits.
  if (paceNextSuite && lastProducerTokenAt) await new Promise(resolve => setTimeout(resolve, Math.max(0, lastProducerTokenAt + 60_001 - Date.now())));
  return { checks, screenshots: [] };
}
