// Real pointer/keyboard recovery on the built page; synthetic relay and target, no external service.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { standIns } from './solo.mjs';
import { run as restart } from './prompter-restart.mjs';
import { run as guestRecovery } from './prompter-restart-guest.mjs';
const TARGET = 'https://prompter.techies.tools';
const TOKEN = ['tp1', 'standin', 'A'.repeat(32)].join('-');
export async function run({ browser, base, out, widths = [390, 1366] }) {
  const checks = [], screenshots = [];
  for (const input of ['keyboard', 'mouse']) for (const phone of [false, true].filter(phone => widths.some(width => phone ? width === 390 : width > 390))) for (const colorScheme of ['light', 'dark']) {
    const name = `${input}-${phone ? 'phone' : 'desktop'}-${colorScheme}`;
    const context = await browser.newContext({ viewport: { width: phone ? 390 : widths.find(width => width > 390), height: phone ? 844 : 900 }, colorScheme, extraHTTPHeaders: { 'cf-connecting-ip': `2001:db8:625:${checks.length + 1}::1` } });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    let failedRequest;
    const browserCues = [];
    await context.route(`${base}/api/prompter-cue`, route => { browserCues.push(route.request().postDataJSON()); return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, used: [], skipped: [] }) }); });
    let fail = true;
    await context.route(`${TARGET}/**`, async route => {
      const cors = { 'access-control-allow-origin': base, 'access-control-allow-methods': 'POST' };
      if (route.request().url().endsWith('/api/agent-token')) {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        if (fail) { failedRequest = route; return; }
        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ token: TOKEN }) });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Synthetic Prompter</title><script>
        window.__token = null;
        addEventListener('message', e => {
          if (e.origin !== ${JSON.stringify(base)} || e.source !== opener) return;
          if (e.data.type === 'prompter:token') { __token = e.data.token; opener.postMessage({ type: 'prompter:link', state: 'waiting' }, e.origin); }
        });
        opener.postMessage({ type: 'prompter:ready' }, ${JSON.stringify(base)});
      </script>` });
    });
    const page = await context.newPage(); await page.addInitScript(standIns); await page.goto(base);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.locator('#modeSeg [data-v="guest"]').click();
    const connection = page.locator(colorScheme === 'dark' ? '#mcpBtn' : '#connectBtn');
    await page.keyboard.press('Tab'); await connection.focus();
    assert.equal(await connection.getAttribute('aria-describedby'), 'tip');
    await page.keyboard.press('Enter');
    if (colorScheme === 'light') {
      await connection.hover();
      await page.waitForFunction(() => document.querySelector('#tip[data-on]')?.textContent === 'Copying…'); // the Prompter's answer is still awaited, so nothing is copied yet
    } else await page.locator('#mcpBtn[aria-describedby="tip"]').waitFor();
    for (let i = 0; i < 50 && !failedRequest; i++) await page.waitForTimeout(10); // Intentional bounded poll of the Node-side intercepted-request latch; no page locator observes it.
    assert.ok(failedRequest);
    fail = false;
    await failedRequest.fulfill({ status: 503, headers: { 'access-control-allow-origin': base }, body: 'Synthetic unavailable' });
    const retry = page.locator('#prompterSw');
    await page.waitForFunction(() => document.getElementById('prompterSw').textContent === 'Retry my Prompter');
    assert.equal(await page.locator('#tip').getAttribute('data-on'), null, 'Retry clears the connection tooltip');
    assert.equal(await retry.getAttribute('data-tip'), 'Your Prompter could not be reached. Your questions show here only.');
    assert.equal(await page.locator('#prompterSay').textContent(), 'Your Prompter could not be reached. Your questions show here only.');
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).length > 0);
    const original = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(original.length > 0 && !original.includes(TARGET));
    await page.waitForFunction(([id, tip]) => document.getElementById(id).dataset.tip === tip, colorScheme === 'dark' ? ['mcpBtn', 'Line copied'] : ['connectBtn', 'Message copied']);
    assert.equal(await page.locator('#tip').getAttribute('data-on'), null, 'the finished copy does not open a tooltip over Retry');
    await page.evaluate(() => window.__relay.call('get_context'));
    const shot = join(out, `retry-${name}.png`); await page.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
    const opened = context.waitForEvent('page'); opened.catch(() => {}); // Prevent a transient unhandled rejection during the click; awaiting the original promise below still propagates failure.
    if (input === 'mouse') await retry.click({ timeout: 2000 });
    else { await retry.focus(); await page.keyboard.press('Enter'); }
    const tab = await opened;
    await tab.waitForFunction(() => window.__token !== null);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.includes(TARGET) && copied.includes(TOKEN), 'guest Retry copies the complete handoff, including the target token');
    assert.equal(await tab.evaluate(() => window.__token), TOKEN);
    assert.equal(await retry.getAttribute('role'), 'switch');
    assert.equal(await page.locator('#modeSeg [data-v="guest"]').getAttribute('aria-pressed'), 'true');
    await tab.evaluate(origin => {
      for (const state of ['elsewhere', 'waiting', 'on']) opener.postMessage({ type: 'prompter:link', state }, origin);
    }, base);
    await page.waitForFunction(() => document.getElementById('prompterSw').dataset.tip.startsWith('Your agent is linked'));
    await page.waitForTimeout(30); // Intentional negative-assertion observation window after the three link messages; forbidden guest projection must stay absent.
    assert.deepEqual(browserCues, [], 'guest UI never grants browser projection during tab switching');
    checks.push(`${name}: guest Retry copies both connections and opens the matching target, with keyboard focus on the connection; subsequent guest tab switches send no browser clear`);
    await context.close();
  }
  const restarted = await restart({ browser, base, out, widths, paceNextSuite: true });
  checks.push(...restarted.checks); screenshots.push(...restarted.screenshots);
  const guest = await guestRecovery({ browser, base, paceNextSuite: true });
  checks.push(...guest.checks);
  return { checks, screenshots, ...(restarted.skipped ? { skipped: restarted.skipped } : {}) };
}
