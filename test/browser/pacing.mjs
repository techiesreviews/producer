import assert from 'node:assert/strict';
import { join } from 'node:path';

const PLAN = 'Show: Sample desk\n2 Opening\n1. What matters?\nSource: AI | https://example.com/watch?v=sample | A sample walkthrough. | Useful for this topic.\n7 Discussion\n2. What next?\nSource: Other source | https://example.org/ | Other summary. | Other reason.';

export async function run({ browser, base, out }) {
  const checks = [], screenshots = [];
  for (const phone of [false, true]) for (const colorScheme of ['light', 'dark']) {
    const name = `${phone ? 'phone' : 'desktop'}-${colorScheme}`;
    const context = await browser.newContext({ viewport: { width: phone ? 390 : 1366, height: phone ? 844 : 900 }, colorScheme, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage();
    const requests = [], errors = [];
    page.on('request', r => requests.push(new URL(r.url()).pathname));
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.__capture = { microphone: 0, share: 0 };
      navigator.mediaDevices.getUserMedia = () => { window.__capture.microphone++; throw Error('Must not capture a microphone'); };
      navigator.mediaDevices.getDisplayMedia = () => { window.__capture.share++; throw Error('Must not share a screen'); };
    });
    await page.goto(base);
    await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    assert.equal(await page.locator('#manualBtn').getAttribute('aria-disabled'), 'true');
    await page.locator('#planBtn').click();
    await page.locator('#planIn').fill(PLAN);
    assert.equal(await page.locator('#planBtn').innerText(), '2 points · 2 parts ✓');
    assert.equal(await page.locator('#manualBtn').getAttribute('data-tip'), null, 'valid input clears the disabled manual-open reason');
    await page.locator('#planIn').fill(PLAN.replace('A sample walkthrough.', '<img src=x onerror=alert(1)>'));
    assert.equal(await page.locator('#runSources img').count(), 0);
    assert.match(await page.locator('#runSources').textContent(), /<img src=x/);
    await page.locator('#planIn').fill(PLAN);
    await page.locator('#manualBtn').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#live').isVisible(), true);
    assert.equal(await page.locator('#stopBtn').innerText(), 'Listen');
    assert.equal(await page.locator('#stopBtn').getAttribute('aria-disabled'), 'true');
    assert.equal(await page.locator('#stopBtn').getAttribute('data-tip'), 'Load the speech model first.');
    await page.locator('#stopBtn').click({ force: true });
    assert.equal(await page.locator('#runSources a').innerText(), 'AI');
    if (phone) {
      const target = await page.locator('#runSources a').boundingBox();
      assert.ok(target.width >= 44 && target.height >= 44, 'a two-letter source title has a 44px touch target');
    }
    assert.equal(await page.locator('#runSources a').getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await page.locator('#runSources a').getAttribute('target'), '_blank');
    assert.equal(await page.locator('#runSources a').getAttribute('href'), 'https://example.com/watch?v=sample');
    // A user-opened source has no opener and receives no referrer; background loading never requests it.
    await context.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Sample source</title>' }));
    const opened = context.waitForEvent('page');
    await page.locator('#runSources a').focus();
    await page.keyboard.press('Enter');
    const popup = await opened;
    await popup.waitForLoadState();
    assert.deepEqual(await popup.evaluate(() => [window.opener === null, document.referrer]), [true, '']);
    await popup.close();
    await page.locator('#runBtn').click();
    await page.clock.fastForward(30_000);
    assert.equal(await page.locator('#clockTime').innerText(), '0:30');
    assert.match(await page.locator('#runList [aria-current] .run__t').innerText(), /1:30 left/);
    assert.match(await page.locator('#runList [aria-current] .run__name').innerText(), /2 min planned/);
    assert.equal(await page.locator('#runList [data-s="next"] .run__name').innerText(), 'Discussion');
    await page.locator('#runBtn').click();
    assert.match(await page.locator('#clockDelta').innerText(), /−1:30/);
    assert.equal(await page.locator('#runSources a').innerText(), 'Other source');
    await page.clock.fastForward(520_000);
    assert.match(await page.locator('#clockDelta').innerText(), /\+0:10/);
    assert.match(await page.locator('#runList [aria-current] .run__t').innerText(), /1:40 over/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const shot = join(out, `pacing-${name}.png`);
    await page.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
    await page.locator('#backBtn').click();
    await page.locator('#goBtn').click();
    assert.equal(await page.locator('#clockTime').innerText(), '9:10');
    await page.locator('#endBtn').click();
    assert.equal(await page.locator('#report').isVisible(), true);
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
    assert.deepEqual(await page.evaluate(() => window.__capture), { microphone: 0, share: 0 });
    assert.deepEqual([...new Set(requests)], ['/', '/api/restream/configuration']);
    assert.deepEqual(errors, []);
    checks.push(`${name}: paste sources, keyboard manual open, no audio/model, current/next/planned, elapsed/remaining, ahead/behind, setup return, report, no storage or outside requests`);
    await context.close();
  }
  for (const missingMicrophone of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript((missing) => {
      window.__capture = { microphone: 0, share: 0 };
      const add = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function(type, fn, options) {
        if (this.id === 'stopBtn' && type === 'click') window.__listenHandler = fn;
        return add.call(this, type, fn, options);
      };
      navigator.mediaDevices.getUserMedia = missing ? undefined : () => { window.__capture.microphone++; throw Error('Must not capture a microphone'); };
      navigator.mediaDevices.getDisplayMedia = () => { window.__capture.share++; throw Error('Must not share a screen'); };
      window.Worker = class {
        constructor() { this.listeners = []; window.__manualWorker = this; }
        addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
        postMessage() {}
        terminate() {}
      };
    }, missingMicrophone);
    await page.goto(base);
    await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.locator('#speechBtn').click();
    await page.locator('#planBtn').click();
    await page.locator('#planIn').fill(PLAN);
    await page.locator('#manualBtn').click();
    await page.locator('#runBtn').click();
    await page.evaluate((missing) => {
      const data = missing ? { type: 'ready' } : { type: 'error', reason: 'Download failed during silent rehearsal.' };
      window.__manualWorker.listeners.forEach(fn => fn({ data }));
    }, missingMicrophone);
    assert.equal(await page.locator('#live').isVisible(), true, 'unused speech setup must not stop a manual show');
    await page.clock.fastForward(1000);
    assert.equal(await page.locator('#clockTime').innerText(), '0:01');
    assert.equal(await page.locator('#stopBtn').getAttribute('aria-disabled'), 'true');
    if (missingMicrophone) assert.match(await page.locator('#stopBtn').getAttribute('data-tip'), /does not let web pages use a microphone/);
    await page.locator('#stopBtn').dispatchEvent('click');
    await page.evaluate(() => {
      if (typeof window.__listenHandler !== 'function') throw Error('Listen handler not registered');
      window.__listenHandler.call(document.querySelector('#stopBtn'), new MouseEvent('click'));
    });
    assert.deepEqual(await page.evaluate(() => window.__capture), { microphone: 0, share: 0 });
    const shot = join(out, missingMicrophone ? 'pacing-no-microphone.png' : 'pacing-unused-model-failed.png');
    await page.screenshot({ path: shot, fullPage: true }); screenshots.push(shot);
    checks.push(missingMicrophone ? 'ready model does not enable Listen without microphone support; zero capture/share calls' : 'unused speech download failure preserves manual show and advancing clock; zero capture/share calls');
    await context.close();
  }
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__capture = { microphone: 0, share: 0 };
      navigator.mediaDevices.getUserMedia = () => { window.__capture.microphone++; return Promise.reject(new DOMException('Blocked', 'NotAllowedError')); };
      navigator.mediaDevices.getDisplayMedia = () => { window.__capture.share++; throw Error('Must not share'); };
      window.Worker = class {
        constructor() { this.listeners = []; window.__manualWorker = this; }
        addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
        postMessage() {}
        terminate() {}
      };
    });
    await page.goto(base);
    await page.locator('#speechBtn').click();
    await page.locator('#planBtn').click();
    await page.locator('#planIn').fill(PLAN);
    await page.locator('#manualBtn').click();
    await page.evaluate(() => window.__manualWorker.listeners.forEach(fn => fn({ data: { type: 'ready' } })));
    await page.locator('#stopBtn').click();
    await page.waitForFunction(() => document.querySelector('#stopBtn').dataset.state === 'error');
    await page.evaluate(() => window.__manualWorker.listeners.forEach(fn => fn({ data: { type: 'error', reason: 'Model failed after blocked microphone.' } })));
    assert.equal(await page.locator('#setup').isVisible(), true, 'model failure after a failed Listen returns to Setup');
    assert.deepEqual(await page.evaluate(() => window.__capture), { microphone: 1, share: 0 });
    checks.push('blocked microphone followed by model failure returns to Setup; one failed capture, no share');
    await context.close();
  }
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__late = { starts: 0, stream: null, give: null };
      navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
        window.__late.give = () => {
          const audio = new AudioContext();
          const tone = audio.createOscillator();
          const destination = audio.createMediaStreamDestination();
          tone.connect(destination); tone.start();
          window.__late.stream = destination.stream;
          resolve(destination.stream);
        };
      });
      navigator.mediaDevices.getDisplayMedia = () => { throw Error('Must not share'); };
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() { window.__late.starts++; }
        abort() {}
      };
      window.Worker = class {
        constructor() { this.listeners = []; window.__late.worker = this; }
        addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
        postMessage(message) { if (message.type === 'load') queueMicrotask(() => this.listeners.forEach(fn => fn({ data: { type: 'ready' } }))); }
        terminate() {}
      };
    });
    await page.goto(base);
    await page.locator('#speechBtn').click();
    await page.waitForFunction(() => document.querySelector('#speechBtn').dataset.state === 'ok');
    await page.locator('#planBtn').click();
    await page.locator('#planIn').fill(PLAN);
    await page.locator('#manualBtn').click();
    await page.locator('#stopBtn').click();
    await page.waitForFunction(() => window.__late.give !== null);
    await page.evaluate(() => window.__late.worker.listeners.forEach(fn => fn({ data: { type: 'error', reason: 'Failed during permission choice.' } })));
    assert.equal(await page.locator('#setup').isVisible(), true);
    await page.locator('#engineSeg [data-v="browser"]').click();
    assert.equal(await page.locator('#engineSeg [data-v="browser"]').getAttribute('aria-pressed'), 'true', 'browser service is selected before the late permission grant');
    await page.evaluate(() => window.__late.give());
    await page.waitForFunction(() => window.__late.starts > 0 || window.__late.stream.getTracks().every(track => track.readyState === 'ended'));
    assert.equal(await page.evaluate(() => window.__late.starts), 0, 'cancelled late permission never starts browser recognition');
    assert.equal(await page.evaluate(() => window.__late.stream.getTracks().every(track => track.readyState === 'ended')), true);
    checks.push('model failure cancels pending microphone; browser-service switch and late grant never start hidden recognition');
    await context.close();
  }
  return { checks, screenshots };
}
