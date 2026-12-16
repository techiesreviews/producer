// Synthetic speech and scripted agent judgments on the built page. No real microphone or semantic-quality claim.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { standIns } from './solo.mjs';
const PLAN = 'Show: Synthetic coaching demo\n3 Release\n1. Explain the first release\n2. Name the restore owner\n2 Next year\n3. Describe next year';
export async function run({ browser, base, out, widths = [390, 1366] }) {
  const checks = [], screenshots = [];
  for (const phone of [false, true].filter(phone => widths.some(width => phone ? width === 390 : width > 390))) for (const colorScheme of ['light', 'dark']) {
    const name = `${phone ? 'phone' : 'desktop'}-${colorScheme}`;
    const context = await browser.newContext({ viewport: { width: phone ? 390 : widths.find(width => width > 390), height: phone ? 844 : 900 }, colorScheme, extraHTTPHeaders: { 'cf-connecting-ip': `2001:db8:624:${phone ? 2 : 1}${colorScheme === 'dark' ? 1 : 0}::1` }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage(); await page.addInitScript(standIns);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(base); await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.locator('#planBtn').click(); await page.locator('#planIn').fill(PLAN);
    await page.locator('#manualBtn').click();
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
    assert.equal(await page.locator('#stopBtn').innerText(), 'Listen');
    assert.equal(await page.locator('#runBtn').innerText(), 'Start');
    assert.equal(await page.locator('#alts .alt').count(), 0);
    const quiet = join(out, `coaching-quiet-${name}.png`); await page.screenshot({ path: quiet, fullPage: true }); screenshots.push(quiet);
    checks.push(`${name}: loaded plan without listening stays quiet; manual plan and clock available`);
    await page.locator('#findIn').fill('first release');
    assert.doesNotMatch(await page.locator('#findList').innerText(), /On card/, 'a hidden plan fallback is not on the card');
    await page.locator('#findIn').press('Escape');
    await page.locator('#backBtn').click();
    await page.locator('#prompterSw').evaluate(b => b.click());
    await page.locator('#connectBtn').click();
    await page.waitForFunction(() => window.__relay.sockets.length === 1);
    await page.evaluate(() => window.__relay.call('get_context'));
    await page.locator('#speechBtn').click();
    await page.locator('#goBtn').click(); await page.locator('#stopBtn').click(); await page.locator('#runBtn').click();
    async function speech(text, piece) {
      await page.evaluate(({ text, piece }) => {
        window.__speech.emit({ type: 'text', source: 'host', piece, final: true, text, start: piece * 32, end: piece * 32 + 31 });
      }, { text, piece });
    }
    async function cue() {
      await page.evaluate(() => { window.__pendingCue = window.__relay.call('wait_for_cue', { seq: window.__seq ?? 0 }); window.__speech.emit({ type: 'pause', source: 'host' }); });
      return page.evaluate(async () => { let r = (await window.__pendingCue).result; while (r.cue === 'read_chat') r = (await window.__relay.call('wait_for_cue', { seq: r.seq })).result; window.__seq = r.seq; return r; });
    }
    async function answer(c, extra = {}) {
      return page.evaluate(({ c, extra }) => window.__relay.call('post_suggestions', { seq: c.seq, coaching: { revision: c.coaching.revision, covered: [], cue: null, ...extra } }), { c, extra });
    }
    const followup = c => ({ kind: 'followup', idea: 'reminder-delivery', text: 'Who sees a reminder delivery failure?', why: 'A new failure path', part: c.coaching.part, line: c.coaching.recent.at(-1).line, matches: [] });
    await speech('Our first version sent a daily reminder. Next year we will keep that same small scope.', 1);
    let c = await cue();
    assert.equal(c.coaching.plan.questions[2].part, 2);
    const line = c.coaching.recent.at(-1).line;
    await answer(c, { covered: [{ question: 1, line }, { question: 3, line }], cue: followup(c) });
    assert.equal(await page.locator('#qMain').innerText(), followup(c).text);
    assert.equal(await page.locator('#askedBtn').innerText(), 'Used');
    await page.locator('#skipBtn').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
    await answer(c, { cue: followup(c) });
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
    checks.push(`${name}: new grounded follow-up; keyboard dismissal suppresses repeated answer`);
    await page.clock.fastForward(61_000);
    await speech('Before we finish the release part, the restore still needs somebody responsible.', 2);
    c = await cue();
    assert.deepEqual(c.coaching.covered.map(x => x.question), [1, 3]);
    await answer(c, { cue: { ...followup(c), kind: 'missed', idea: 'future', matches: [3] } });
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
    await answer(c, { cue: { ...followup(c), kind: 'missed', idea: 'restore-owner', text: 'Name who owns the restore.', matches: [2] } });
    // One answer per seq: deliver a fresh cue to test a genuinely missed detail.
    await page.clock.fastForward(61_000); await speech('The release is now complete, except for that responsibility.', 3); c = await cue();
    await answer(c, { cue: { ...followup(c), kind: 'missed', idea: 'restore-owner', text: 'Name who owns the restore.', matches: [2] } });
    assert.equal(await page.locator('#qMain').innerText(), 'Name who owns the restore.');
    await page.locator('#askedBtn').click();
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue');
    await answer(c, { cue: { ...followup(c), kind: 'timing', idea: 'release-wrap', why: 'The release discussion is complete', text: 'Wrap up when you are ready.' } });
    await page.clock.fastForward(61_000); await speech('That completes everything I wanted to say about the release.', 4); c = await cue();
    await answer(c, { cue: { ...followup(c), kind: 'timing', idea: 'release-wrap', why: 'The release discussion is complete', text: 'Wrap up when you are ready.' } });
    assert.equal(await page.locator('#qMain').innerText(), 'Wrap up when you are ready.');
    assert.match(await page.locator('#runList [aria-current] .run__name').innerText(), /Release/);
    const shot = join(out, `coaching-${name}.png`); await page.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
    await page.locator('#backBtn').click();
    await page.locator('#chatAgentBtn').click();
    await page.locator('#goBtn').click();
    await page.evaluate(() => window.__relay.call('post_chat', { messages: [{ author: 'Synthetic viewer', platform: 'YouTube', text: 'Who can test this?', pick: 'fits this discussion' }] }));
    await page.locator('#alts [data-act="pick"]').click();
    await page.locator('#askedBtn').click();
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue', 'a viewer-question detour cannot restore a stale coaching cue');
    // A genuinely unanswered request arrives while a manual point owns the card.
    await page.clock.fastForward(61_000);
    await speech('The release maintainer owns restores. This discussion is finished.', 5);
    c = await cue();
    const manualLine = c.coaching.recent.at(-1).line;
    await page.locator('#findIn').fill('restore owner');
    await page.locator('#findList [data-n="2"]').click();
    await answer(c, { covered: [{ question: 2, line: manualLine }], cue: { ...followup(c), kind: 'timing', idea: 'hidden-manual', text: 'Close this discussion when ready.' } });
    const afterManual = await page.evaluate(() => window.__relay.call('get_context'));
    assert.ok(afterManual.result.coaching.covered.some(x => x.question === 2), 'manual selection preserves verified speech coverage');
    assert.equal(await page.locator('#qMain').innerText(), 'Name the restore owner');
    await page.locator('#askedBtn').click();
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue', 'manual Said cannot reveal a hidden answer');
    checks.push(`${name}: pending manual-selection answer retains coverage without surfacing a cue`);

    await page.clock.fastForward(61_000);
    await speech('We can now leave the release discussion.', 6);
    c = await cue();
    assert.ok(c.coaching.covered.some(x => x.question === 2));
    await page.locator('#stopBtn').click();
    await answer(c, { cue: { ...followup(c), kind: 'timing', idea: 'late-stop', text: 'Close this discussion when ready.' } });
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue', 'an unanswered request delivered after Stop stays silent');

    await page.clock.fastForward(1001);
    await page.locator('#stopBtn').click();
    await page.waitForFunction(() => document.getElementById('stopBtn').textContent === 'Stop');
    await speech('This is a new listening period, with nothing else to add.', 7);
    await page.clock.fastForward(61_000);
    await speech('The release is complete and ready to close.', 8);
    c = await cue();
    await page.locator('#endBtn').click();
    await answer(c, { cue: { ...followup(c), kind: 'timing', idea: 'late-end', text: 'Close this discussion when ready.' } });
    assert.equal(await page.locator('#report').isVisible(), true);
    assert.equal(await page.locator('#qMain').innerText(), 'No live cue', 'an unanswered request delivered after End stays silent');
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
    assert.deepEqual(errors, []);
    checks.push(`${name}: paraphrased/early speech coverage preserved; future suppressed; timing does not advance; Stop/End reject late answer; no storage`);
    await context.close();
  }
  return { checks, screenshots };
}
