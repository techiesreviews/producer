import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeTimers, settle } from './fakes.mjs';
import { createPrompterLink, PROMPTER_MESSAGES, PROMPTER_ORIGIN } from '../src/prompter-link.mjs';
const TOKEN = ['tp1', Date.now().toString(36), 'x'.repeat(43)].join('-');
async function rig(project, options = {}) {
  const win = { postMessage() {} };
  const link = createPrompterLink({ net: { token: async () => Response.json({ token: TOKEN }), open: () => win, project }, onChange() {}, timers: { setInterval() {}, clearInterval() {} }, ...options });
  link.setProjectionEnabled(true);
  await link.prepare(); link.open();
  link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state: 'on' } });
  return { link, win };
}
test('in-flight push completes before clear; obsolete queued pushes never reach target', async () => {
  const calls = []; let release;
  const { link } = await rig(async (token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (calls.length === 1) await new Promise(resolve => { release = resolve; });
    return { ok: true, used: [], skipped: [] };
  });
  link.project({ text: 'First live cue', idea: 'first', kind: 'followup' });
  await Promise.resolve();
  link.project({ text: 'Obsolete queued cue', idea: 'second', kind: 'followup' });
  const cleared = link.project(null);
  assert.deepEqual(calls, ['First live cue']);
  release(); await cleared;
  assert.deepEqual(calls, ['First live cue', 'clear']);
});
test('uncertain push failure disconnects; later push cannot restore target and state stays honest', async () => {
  const calls = [];
  const { link, win } = await rig(async () => { calls.push('failed'); throw Error('timeout'); });
  const posted = []; win.postMessage = m => posted.push(m);
  await link.project({ text: 'Live cue', idea: 'live', kind: 'timing' });
  assert.equal(link.view().state, 'failed');
  await link.project({ text: 'Late live cue', idea: 'late', kind: 'timing' });
  assert.equal(calls.length, 1);
  assert.deepEqual(posted, [{ type: PROMPTER_MESSAGES.disconnect }]);
});
test('a cue attempted before linking is still published after the tab is ready', async () => {
  const calls = [];
  const win = { postMessage() {} };
  const link = createPrompterLink({ net: { token: async () => Response.json({ token: TOKEN }), open: () => win, project: async (_token, cue) => { calls.push(cue.text); return { ok: true, used: [], skipped: [] }; } }, onChange() {}, timers: { setInterval() {}, clearInterval() {} } });
  link.setProjectionEnabled(true);
  const cue = { text: 'Still relevant after connecting' };
  await link.project(cue);
  link.setProjectionEnabled(true);
  await link.prepare(); link.open();
  link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state: 'on' } });
  await link.project(cue);
  assert.deepEqual(calls, [cue.text]);
});

test('a queued clear remains a barrier before a newer replacement', async () => {
  const calls = []; let release;
  const { link } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (calls.length === 1) await new Promise(resolve => { release = resolve; });
    return { ok: true, used: [], skipped: [] };
  });
  link.project({ text: 'Old cue' }); await Promise.resolve();
  link.project(null);
  const latest = link.project({ text: 'New cue' });
  release(); await latest;
  assert.deepEqual(calls, ['Old cue', 'clear', 'New cue']);
});
test('an opened tab waits for link confirmation then publishes the latest cue automatically', async () => {
  const calls = [];
  const win = { postMessage() {} };
  const link = createPrompterLink({ net: { token: async () => Response.json({ token: TOKEN }), open: () => win, project: async (_token, cue) => { calls.push(cue?.text ?? 'clear'); return { ok: true, used: [], skipped: [] }; } }, onChange() {}, timers: { setInterval() {}, clearInterval() {} } });
  link.setProjectionEnabled(true);
  await link.prepare(); link.open();
  await link.project({ text: 'Fresh cue' });
  assert.deepEqual(calls, []);
  link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.ready } });
  link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state: 'waiting' } });
  await link.project({ text: 'Fresh cue' });
  assert.deepEqual(calls, ['Fresh cue']);
});

test('only explicit no-tab retries; queued clear and latest replacement retain order', async () => {
  const calls = []; let release;
  const { link } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (calls.length === 1) {
      await new Promise(resolve => { release = resolve; });
      return { ok: false, retry: 'no-tab' };
    }
    return { ok: true, used: [], skipped: [] };
  });
  link.project({ text: 'No-tab obsolete cue' }); await Promise.resolve();
  link.project(null);
  const latest = link.project({ text: 'Latest valid cue' });
  release(); await latest;
  assert.deepEqual(calls, ['No-tab obsolete cue', 'clear', 'Latest valid cue']);
  assert.equal(link.view().state, 'on');
  link.disconnect();
});
test('a confirmed no-tab gets a bounded retry; unknown outcomes never retry', async () => {
  for (const safe of [true, false]) {
    const clock = { t: 0 };
    const timers = fakeTimers(clock);
    let calls = 0;
    const { link } = await rig(async () => {
      calls++;
      if (calls === 1) return safe ? { ok: false, retry: 'no-tab' } : { ok: false };
      return { ok: true, used: [], skipped: [] };
    }, { now: () => clock.t, timers });
    const sending = link.project({ text: 'Fresh cue after socket opens' });
    await settle();
    await timers.tick(1499);
    assert.equal(calls, 1, 'no early retry');
    await timers.tick(1);
    await sending;
    assert.equal(calls, safe ? 2 : 1, 'only confirmed non-delivery retries after 1.5 s');
    assert.equal(link.view().state, safe ? 'on' : 'failed');
    link.disconnect();
  }
});
test('persistent no-tab stops within a small retry budget', async () => {
  const clock = { t: 0 };
  const timers = fakeTimers(clock);
  const attempts = [];
  const { link } = await rig(async () => {
    attempts.push(clock.t);
    return { ok: false, retry: 'no-tab' };
  }, { now: () => clock.t, timers });
  const sending = link.project({ text: 'No socket ever opens' });
  await settle();
  await timers.tick(11 * 1500);
  assert.deepEqual(attempts, Array.from({ length: 12 }, (_, i) => i * 1500));
  assert.equal(timers.pending(), 0, 'no retry or tab watch left');
  await sending;
  assert.equal(link.view().state, 'failed');
});


test('a direct replacement uses the reserved clear before its push waits, and silence cancels that push', async () => {
  const calls = [], waits = []; let time = 0;
  const { link } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear'); return { ok: true, used: [], skipped: [] };
  }, { now: () => time, timers: { setInterval() {}, clearInterval() {}, setTimeout(fn, ms) { waits.push({ fn, ms }); return waits.length; }, clearTimeout() {} } });
  // Five accepted cues plus their four replacement clears use nine requests.
  for (let i = 0; i < 5; i++) await link.project({ text: `Synthetic cue ${i}` });
  const waiting = link.project({ text: 'Rate-limited replacement' });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(waits.length, 1);
  assert.equal(calls.at(-1), 'clear', 'the replacement clears immediately using the tenth request');
  assert.equal(calls.length, 10);
  const cleared = link.project(null);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  // The target is already empty. Let the conservative redundant clear reach its next valid window.
  time = 10_000; waits.at(-1).fn();
  await cleared; await waiting;
  assert.equal(calls.includes('Rate-limited replacement'), false);
  assert.equal(calls.at(-1), 'clear');
  link.disconnect();
});


for (const replacement of [false, true]) test(`a clear acknowledged across connection changes remains pending on return (${replacement})`, async () => {
  const calls = []; let release;
  const { link, win } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (calls.length === 2) await new Promise(resolve => { release = resolve; });
    return { ok: true, used: [], skipped: [] };
  });
  const state = state => link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state } });
  await link.project({ text: 'Old cue A' });
  const clear = link.project(null); await Promise.resolve();
  state('elsewhere');
  // Return before the old acknowledgment arrives: readiness alone cannot establish identity.
  state('waiting'); state('on');
  const next = replacement ? { text: 'New cue B' } : null;
  link.project(next); release(); await clear; await link.project(next);
  assert.deepEqual(calls, ['Old cue A', 'clear', 'clear', ...(replacement ? ['New cue B'] : [])]);
  link.disconnect();
});

test('completed attempts retain their full rate window from acknowledgment, not send time', async () => {
  let time = 0;
  const calls = [], waits = [];
  const { link } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear'); time += calls.length === 1 ? 330 : 25;
    return { ok: true, used: [], skipped: [] };
  }, { now: () => time, timers: { setInterval() {}, clearInterval() {}, clearTimeout() {},
    setTimeout(fn, ms) { waits.push(ms); time += ms; queueMicrotask(fn); return waits.length; } } });
  for (let i = 0; i < 10; i++) await link.project({ text: `Synthetic cue ${i}` });
  assert.equal(waits[0], 10_000 - 8 * 25, 'the first acknowledgment keeps its full ten seconds');
  await link.project(null);
  assert.equal(calls.at(-1), 'clear'); link.disconnect();
});


test('guest ownership revokes queued solo clears without detaching the agent tab', async () => {
  const calls = []; let release;
  const { link, win } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (calls.length === 1) await new Promise(resolve => { release = resolve; });
    return { ok: true, used: [], skipped: [] };
  });
  const pushed = link.project({ text: 'Previous synthetic solo cue' }); await Promise.resolve();
  link.project(null);
  link.setProjectionEnabled(false);
  const state = state => link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state } });
  state('elsewhere'); state('waiting'); state('on');
  release(); await pushed;
  await link.project({ text: 'Must not take over guest questions' });
  assert.deepEqual(calls, ['Previous synthetic solo cue']);
  assert.equal(link.view().state, 'on');
  link.setProjectionEnabled(true);
  await link.project({ text: 'New synthetic solo cue' });
  assert.deepEqual(calls, ['Previous synthetic solo cue', 'New synthetic solo cue'], 'the old solo barrier cannot survive a guest interval');
  link.disconnect();
});


test('successful clears from an unconfirmed returning tab never authorize B and have a finite probe budget', async () => {
  const calls = []; let time = 0;
  const { link, win } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear'); return { ok: true, used: [], skipped: [] };
  }, { now: () => time, timers: { setInterval() {}, clearInterval() {}, clearTimeout() {}, setTimeout(fn, ms) { time += ms; queueMicrotask(fn); return 1; } } });
  await link.project({ text: 'Old synthetic cue A' });
  for (const state of ['elsewhere', 'waiting']) link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state } });
  await link.project({ text: 'Must not publish B' });
  assert.deepEqual(calls, ['Old synthetic cue A', ...Array(12).fill('clear')]);
  assert.equal(link.view().state, 'failed', 'unproven ownership detaches instead of accepting HTTP success');
});


test('a successful push ACK across takeover abandons its captured retry before probing another tab', async () => {
  const calls = []; let release, time = 0, waits = 0;
  let state;
  const { link, win } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (cue?.text === 'Fresh cue B' && !release) await new Promise(resolve => { release = resolve; });
    return { ok: true, used: [], skipped: [] };
  }, { now: () => time, timers: { setInterval() {}, clearInterval() {}, clearTimeout() {}, setTimeout(fn, ms) {
    time += ms;
    if (++waits === 2) state('on');
    queueMicrotask(fn); return waits;
  } } });
  state = state => link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state } });
  await link.project({ text: 'Old cue A' });
  const pending = link.project({ text: 'Fresh cue B' });
  for (let i = 0; i < 10 && !release; i++) await Promise.resolve();
  state('elsewhere'); state('waiting');
  release(); await pending;
  assert.deepEqual(calls, ['Old cue A', 'clear', 'Fresh cue B', 'clear', 'clear', 'clear', 'Fresh cue B']);
  assert.equal(link.view().state, 'on');
  await link.project(null);
  assert.equal(calls.at(-1), 'clear');
  link.disconnect();
});

test('a no-tab reply across takeover recalculates the clear before waiting to retry', async () => {
  const calls = [], pausesAfter = []; let release, state, time = 0;
  const { link, win } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (cue?.text === 'Fresh cue B' && !release) { await new Promise(resolve => { release = resolve; }); return { ok: false, retry: 'no-tab' }; }
    return { ok: true, used: [], skipped: [] };
  }, { now: () => time, timers: { setInterval() {}, clearInterval() {}, clearTimeout() {}, setTimeout(fn, ms) {
    pausesAfter.push(calls.at(-1)); time += ms; state('on'); queueMicrotask(fn); return 1;
  } } });
  state = state => link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state } });
  await link.project({ text: 'Old cue A' });
  const pending = link.project({ text: 'Fresh cue B' });
  for (let i = 0; i < 10 && !release; i++) await Promise.resolve();
  state('elsewhere'); state('waiting'); release(); await pending;
  assert.deepEqual(pausesAfter, ['clear'], 'ownership change must not postpone the immediate clear behind a captured push retry');
  assert.deepEqual(calls, ['Old cue A', 'clear', 'Fresh cue B', 'clear', 'clear', 'Fresh cue B']);
  link.disconnect();
});


test('direct replacements clear an open cue before publishing only the latest replacement', async () => {
  const calls = []; let release;
  const { link } = await rig(async (_token, cue) => {
    calls.push(cue?.text ?? 'clear');
    if (!cue && !release) await new Promise(resolve => { release = resolve; });
    return { ok: true, used: [], skipped: [] };
  });
  await link.project({ text: 'Accepted cue A' });
  const pending = link.project({ text: 'Replacement cue B' });
  await Promise.resolve();
  assert.deepEqual(calls, ['Accepted cue A', 'clear'], 'B must wait for the confirmed clear');
  link.project({ text: 'Latest cue C' });
  release(); await pending;
  assert.deepEqual(calls, ['Accepted cue A', 'clear', 'clear', 'Latest cue C']);
  link.disconnect();
});
