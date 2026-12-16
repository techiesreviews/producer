// Both rendered surfaces, with synthetic speech/agent and a local stand-in target tab.
// Actual Prompter MCP/relay/socket ordering is checked separately by integration/prompter-cues.mjs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { standIns } from './solo.mjs';
const TARGET = 'https://prompter.techies.tools';
const TOKEN = ['tp1', 'standin', 'B'.repeat(32)].join('-');
export async function run({ browser, base, out, widths = [390, 1366] }) {
  const checks = [], screenshots = [];
  for (const phone of [false, true].filter(phone => widths.some(width => phone ? width === 390 : width > 390))) for (const colorScheme of ['light', 'dark']) {
    const name = `${phone ? 'phone' : 'desktop'}-${colorScheme}`;
    const context = await browser.newContext({ viewport: { width: phone ? 390 : widths.find(width => width > 390), height: phone ? 844 : 900 }, colorScheme, extraHTTPHeaders: { 'cf-connecting-ip': `2001:db8:626:${checks.length + 1}::1` } });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    let target, holdReply = false, releaseReply;
    const operations = [];
    await context.route(`${TARGET}/**`, route => {
      if (route.request().url().endsWith('/api/agent-token')) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': base }, body: JSON.stringify({ token: TOKEN }) });
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Synthetic cue surface</title><p id="cue"></p><script>
        addEventListener('message', e => {
          if (e.origin !== ${JSON.stringify(base)} || e.source !== opener) return;
          if (e.data.type === 'prompter:token') opener.postMessage({ type: 'prompter:link', state: 'waiting' }, e.origin);
          if (e.data.type === 'prompter:disconnect') document.getElementById('cue').textContent = '';
        });
        opener.postMessage({ type: 'prompter:ready' }, ${JSON.stringify(base)});
      </script>` });
    });
    await context.route(`${base}/api/prompter-cue`, async route => {
      const body = route.request().postDataJSON();
      operations.push(body.operation);
      await target.evaluate(text => { document.getElementById('cue').textContent = text; }, body.operation === 'push' ? body.text : '');
      if (holdReply && body.operation === 'push') { holdReply = false; await new Promise(resolve => { releaseReply = resolve; }); }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, used: [], skipped: [] }) });
    });
    const page = await context.newPage(); await page.addInitScript(standIns); await page.goto(base);
    await page.clock.install(); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.locator('#planBtn').click();
    await page.locator('#planIn').fill('Show: Synthetic surface checks\n20 Release\n1. Name the restore owner\n2. Explain the daily reminder\n20 Next steps\n3. Describe the next release');
    await page.locator('#manualBtn').click(); await page.locator('#backBtn').click();
    const opened = context.waitForEvent('page');
    await page.locator('#connectBtn').click(); target = await opened;
    await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your Prompter is open'));
    await page.evaluate(() => window.__relay.call('get_context'));
    await page.locator('#speechBtn').click(); await page.locator('#goBtn').click();
    await page.locator('#stopBtn').click(); await page.locator('#runBtn').click();
    let piece = 0;
    async function speech(text) { await page.evaluate(({ text, piece }) => window.__speech.emit({ type: 'text', source: 'host', piece, final: true, text, start: piece * 32, end: piece * 32 + 31 }), { text, piece: ++piece }); }
    async function request() {
      await page.evaluate(() => { window.__pendingCue = window.__relay.call('wait_for_cue', { seq: window.__seq ?? 0 }); window.__speech.emit({ type: 'pause', source: 'host' }); });
      return page.evaluate(async () => { let c = (await window.__pendingCue).result; while (c.cue === 'read_chat') c = (await window.__relay.call('wait_for_cue', { seq: c.seq })).result; window.__seq = c.seq; return c; });
    }
    const answer = (c, extra = {}) => page.evaluate(({ c, extra }) => window.__relay.call('post_suggestions', { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue: null, ...extra } }), { c, extra });
    const cue = (c, idea, text) => ({ kind: 'followup', idea, text, part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches: [] });
    async function surfaces(text) {
      await page.waitForFunction(text => document.getElementById('qMain').textContent === (text || 'No live cue'), text);
      await target.waitForFunction(text => document.getElementById('cue').textContent === text, text);
    }
    await speech('The release maintainer takes responsibility for restores.');
    const original = await request();
    const originalLine = original.coaching.recent.at(-1).line;
    for (let i = 0; i < 31; i++) await speech(`Later synthetic sentence ${i} about the daily reminder.`);
    await page.clock.fastForward(61_000);
    await speech('There is still something to discuss before finishing.');
    let c = await request();
    assert.equal(c.coaching.recent.some(x => x.line === originalLine), false);
    const reminder = { ...cue(c, 'restore-owner', 'Name who owns the restore.'), kind: 'missed', matches: [1] };
    const accepted = await answer(c, { cue: reminder });
    assert.equal(accepted.result.shown, 1, 'fresh reminder is accepted before the delayed coverage arrives');
    await surfaces(reminder.text);
    const active = join(out, `coaching-surfaces-active-${name}.png`); await page.screenshot({ path: active, fullPage: true }); screenshots.push(active);
    await answer(original, { covered: [{ question: 1, line: originalLine }] });
    await surfaces('');
    await page.clock.runFor(1000); await surfaces('');
    assert.deepEqual(operations.slice(-2), ['push', 'clear']);
    checks.push(`${name}: delayed original bounded coverage clears a displayed matching reminder on Producer and target after the original line leaves history`);

    // Expire Date.now without firing the clock first. A normal Used pointerdown reads cardKey/view.
    await page.clock.fastForward(61_000); await speech('We discovered a separate delivery failure.'); c = await request();
    const buttonCue = cue(c, 'button-expiry', 'Who notices a delivery failure?');
    await answer(c, { cue: buttonCue }); await surfaces(buttonCue.text);
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 60_001));
    await page.locator('#askedBtn').click();
    assert.equal(await page.locator('#qMain').innerText(), buttonCue.text, 'the button read happens before a rendered clock update');
    await page.evaluate(() => window.__relay.call('get_context'));
    await page.clock.runFor(1000); await surfaces('');
    checks.push(`${name}: expiry read by a normal button press leaves both-surface clock clear pending`);

    await page.clock.fastForward(61_000); await speech('There is another unanswered failure path.'); c = await request();
    const ackCue = cue(c, 'ack-expiry', 'Who can inspect the failure path?');
    holdReply = true;
    await answer(c, { cue: ackCue }); await surfaces(ackCue.text);
    for (let i = 0; i < 50 && !releaseReply; i++) await page.waitForTimeout(10); // Intentional bounded poll of the Node-side intercepted-request latch; no page locator observes it.
    assert.ok(releaseReply);
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 60_001));
    const replied = page.waitForResponse(r => r.url().endsWith('/api/prompter-cue') && r.request().postDataJSON().operation === 'push');
    releaseReply();
    await (await replied).finished();
    await page.waitForTimeout(20); // Let the response JSON and onTaps read finish while the app clock remains paused.
    assert.equal(await page.locator('#qMain').innerText(), ackCue.text, 'expired acknowledgment read precedes the rendered clock update');
    await page.evaluate(() => window.__relay.call('get_context'));
    await page.clock.runFor(1000); await surfaces('');
    checks.push(`${name}: expired delivery acknowledgment cannot consume the next clock clear`);
    await page.clock.fastForward(61_000); await speech('There is a separate notification failure.'); c = await request();
    const chatCue = cue(c, 'chat-expiry', 'Who receives a notification failure?');
    await answer(c, { cue: chatCue }); await surfaces(chatCue.text);
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 60_001));
    // Invoke the explicit agent alternative's real handler while the clock is paused; setup navigation itself renders expiry.
    await page.locator('#chatAgentBtn').evaluate(button => button.click());
    await surfaces('');
    await page.clock.runFor(1000); await surfaces('');
    assert.deepEqual(operations.slice(-2), ['push', 'clear']);
    checks.push(`${name}: preparing viewer chat after expiry clears both surfaces before the next clock update`);
    await page.keyboard.press('Escape');
    const shot = join(out, `coaching-cleared-${name}.png`); await page.screenshot({ path: shot, fullPage: true, animations: 'disabled' }); screenshots.push(shot);
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
    await context.close();
  }
  return { checks, screenshots };
}
