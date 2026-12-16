// Local integration against the actual Prompter MCP, relay, tab link and suggestion queue.
// Transport and timers are controlled fixtures; no real service, microphone or physical-display claim.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { settle } from '../fakes.mjs';
import { rig } from './prompter-rig.mjs';
import { createCoaching } from '../../src/coaching.mjs';
const root = process.env.KIT_PROMPTER_ROOT;
const focus = process.argv[2];
let cases = 0;

// R10 feedback comes from real queue actions and real MCP results. Controlled
// feedback delay also covers an old tap arriving after B is already published.
if (!focus || focus.startsWith('r10-')) {
  const failures = [];
  for (const fault of ['equivalent', 'whitespace']) for (const tap of ['use', 'skip']) for (const stage of ['queued', 'visible', 'latest', 'unrelated', 'silence', 'Stop', 'End', 'plan', 'disconnect']) {
    if (focus && focus !== `r10-${fault}`) continue;
    const c = createCoaching();
    c.plan({ questions: ['Name the restore owner'], questionParts: [0], parts: [{ name: 'Release' }] });
    c.state({ listening: true, connected: true, part: 1, secondsLeft: 120 });
    const line = c.hear({ text: 'The restore failed and the alert did not arrive.' });
    const answer = cue => ({ revision: c.context().revision, covered: [], cue });
    const a = { kind: 'missed', idea: 'restore-owner', text: fault === 'whitespace' ? 'Who  owns the failed restore?' : 'Who owns the failed restore?', matches: [1], part: 1, line };
    const b = { ...a, idea: 'restore-reworded', text: 'Name the person responsible for restores.', ...(stage === 'unrelated' ? { kind: 'followup', idea: 'unrelated-alert', text: 'Who sees the missing alert?', matches: [] } : {}) };
    const invalidates = ['Stop', 'End', 'plan', 'disconnect'].includes(stage);
    let release, held = false, delayedTaps;
    const r = await rig({ realLimits: true, reading: true, publication: cue => c.publication(cue), onTaps(result) {
      if (stage === 'visible' && !delayedTaps && (result.used.length || result.skipped.length)) { delayedTaps = result; return; }
      const taps = stage === 'visible' && delayedTaps && c.view()?.idea === b.idea && r.queue.items.length ? delayedTaps : result;
      let changed = false;
      for (const item of taps.used) changed = c.tap(item.text, 'used') || changed;
      for (const item of taps.skipped) changed = c.tap(item.text, 'dismissed') || changed;
      if (changed) r.link.project(c.view()); // Same synchronous projection update as app onTaps/renderCard.
    }, async afterDelivery(cue) {
      if (!cue && !held) { held = true; await new Promise(resolve => { release = resolve; }); }
    } });
    try {
      assert.equal(c.accept(answer(a)), true); await r.link.project(c.view()); r.queue.open();
      assert.equal(r.queue.current.text, a.text.replace(/\s+/g, ' ').trim()); r.queue[tap]();
      assert.equal(c.accept(answer(b)), true);
      const pending = r.link.project(c.view());
      for (let i = 0; i < 100 && !held; i++) await settle();
      assert.ok(held, 'real clear applied but its ACK remains pending');
      assert.equal(c.view().text, b.text, 'B is on Producer before feedback');
      assert.deepEqual(r.queue.items, [], 'B must wait for actual clear ACK');
      const latest = { ...b, kind: 'followup', idea: 'unrelated-log', text: 'Who can inspect the log?', matches: [] };
      if (stage === 'latest') { assert.equal(c.accept(answer(latest)), true); r.link.project(c.view()); }
      if (stage === 'silence') { c.accept(answer(null)); r.link.project(null); }
      if (invalidates) {
        if (stage === 'plan') c.plan({ questions: ['Different plan'], questionParts: [0], parts: [{ name: 'New' }] });
        else c.state({ listening: stage === 'disconnect', connected: stage !== 'disconnect', part: 1, secondsLeft: 120 });
        r.link.project(null);
      }
      release(); await pending;
      if (invalidates) assert.equal(c.context().excluded.some(x => x.status === (tap === 'use' ? 'used' : 'dismissed')), false);
      else assert.ok(c.context().excluded.some(x => x.idea === a.idea && x.status === (tap === 'use' ? 'used' : 'dismissed')), 'actual returned tap excludes A');
      assert.equal(c.view()?.text ?? null, stage === 'latest' ? latest.text : stage === 'unrelated' ? b.text : null, 'equivalent B clears; unrelated latest C remains');
      assert.deepEqual(r.queue.items.map(x => x.text), stage === 'latest' ? [latest.text] : stage === 'unrelated' ? [b.text] : []);
      if (stage !== 'visible') assert.equal(r.events.filter(e => e === 'push applied').length, ['latest', 'unrelated'].includes(stage) ? 2 : 1, 'cached equivalent B never enters target queue');
      if (!invalidates) assert.equal(c.accept(answer({ ...a, idea: 'later-equivalent', text: 'Name the restore owner.' })), false);
      assert.equal(c.tap('Unpublished foreign text', 'used'), false);
      assert.equal(r.statuses.includes(429), false);
      cases++;
    } catch (error) { failures.push(`${fault}/${tap}/${stage}: ${error.message}`); }
    finally { release?.(); r.link.disconnect(); }
  }
  assert.deepEqual(failures, [], 'R10 actual target regressions');
}
if (!focus || focus === 'late-tap') for (const tap of ['use', 'skip']) for (const order of ['B', 'C', 'Stop', 'End']) {
  const c = createCoaching();
  c.plan({ questions: ['Name the restore owner', 'Explain alerts'], questionParts: [0, 0], parts: [{ name: 'Release' }] });
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 120 });
  const line = c.hear({ text: 'The restore failed and the alert did not arrive.' });
  const answer = cue => ({ revision: c.context().revision, covered: [], cue });
  const a = { kind: 'missed', idea: 'restore-owner', text: 'Who owns the failed restore?', matches: [1], part: 1, line };
  const b = { ...a, kind: 'followup', idea: 'alert-backup', text: 'Who sees the missing alert?', matches: [] };
  let release, held = false;
  const r = await rig({ realLimits: true, reading: true, publication: cue => c.publication(cue), onTaps({ used, skipped }) {
    for (const item of used) c.tap(item.text, 'used');
    for (const item of skipped) c.tap(item.text, 'dismissed');
  }, async afterDelivery(cue) {
    if (!cue && !held) { held = true; await new Promise(resolve => { release = resolve; }); }
  } });
  assert.equal(c.accept(answer(a)), true); await r.link.project(c.view()); r.queue.open();
  assert.equal(r.queue.current.text, a.text); r.queue[tap]();
  assert.equal(c.accept(answer(b)), true);
  const pending = r.link.project(c.view());
  for (let i = 0; i < 100 && !held; i++) await settle();
  assert.ok(held, 'actual clear response waits after collecting A tap');
  let latest = b;
  if (order === 'C') { latest = { ...b, idea: 'alert-third', text: 'Who can inspect the log?' }; c.accept(answer(latest)); r.link.project(c.view()); }
  if (order === 'Stop' || order === 'End') { c.state({ listening: false, connected: true, part: 1, secondsLeft: 120 }); r.link.project(null); }
  release(); await pending;
  if (order === 'Stop' || order === 'End') {
    assert.equal(c.view(), null); assert.deepEqual(r.queue.items, []);
    assert.equal(c.context().excluded.some(x => x.status === (tap === 'use' ? 'used' : 'dismissed')), false, 'late taps cannot enter a stopped listening run');
  } else {
    assert.equal(c.view().text, latest.text, 'A tap leaves latest Producer cue visible');
    assert.deepEqual(r.queue.items.map(x => x.text), [latest.text]);
    assert.ok(c.context().excluded.some(x => x.idea === a.idea && x.matches.includes(1) && x.status === (tap === 'use' ? 'used' : 'dismissed')));
    for (const equivalent of [{ ...a, text: 'A new wording for restores?' }, { ...a, idea: 'new-key' }, { ...a, idea: 'new-missed', text: 'Who is responsible for restores?' }]) assert.equal(c.accept(answer(equivalent)), false);
    assert.equal(c.tap('Unpublished foreign text', 'used'), false);
  }
  assert.equal(r.statuses.includes(429), false); r.link.disconnect(); cases++;
}
if (!focus || focus === 'direct-replacement') for (const reading of [false, true]) for (const delay of ['none', 'push', 'clear']) {
  let release, held = false;
  const r = await rig({ reading, realLimits: true, async afterDelivery(cue) {
    if (!held && ((delay === 'push' && cue?.text === 'Accepted synthetic cue A') || (delay === 'clear' && !cue))) {
      held = true; await new Promise(resolve => { release = resolve; });
    }
  } });
  const a = r.link.project({ text: 'Accepted synthetic cue A' });
  if (delay === 'push') {
    for (let i = 0; i < 100 && !held; i++) await settle();
    assert.ok(held);
  } else await a;
  r.queue.open();
  assert.equal(r.queue.current.text, 'Accepted synthetic cue A');
  const b = r.link.project({ text: 'Replacement synthetic cue B' });
  if (delay === 'clear') {
    for (let i = 0; i < 100 && !held; i++) await settle();
    assert.ok(held, 'direct replacement must send a clear before B');
    assert.equal(r.events.includes('push applied') && r.queue.items.length === 0, true);
  }
  if (delay !== 'none') {
    r.link.project({ text: 'Newest synthetic cue C' });
    release();
  }
  await b;
  const latest = delay === 'none' ? 'Replacement synthetic cue B' : 'Newest synthetic cue C';
  assert.deepEqual(r.queue.items.map(x => x.text), [latest], 'only the newest cue survives actual target delivery');
  assert.equal(r.queue.current.text, latest, 'an open reading cue cannot retain A');
  const lastPush = r.events.lastIndexOf('push applied');
  assert.equal(r.events[lastPush - 1], 'clear acknowledged', 'actual target acknowledges clear before replacement push');
  assert.equal(r.statuses.includes(429), false);
  await r.link.project(null);
  assert.deepEqual(r.queue.items, []);
  r.link.disconnect(); cases++;
}
if (!focus || focus === 'guest') for (const previousSolo of [false, true]) {
  const r = await rig({ guest: !previousSolo });
  if (previousSolo) {
    await r.link.project({ text: 'Previous synthetic solo cue' });
    await r.link.project(null);
    r.link.setProjectionEnabled(false);
  }
  const used = { kind: 'question', text: 'Which synthetic question was used?', number: 1 };
  const waiting = { kind: 'question', text: 'Which synthetic question is waiting?', number: 2 };
  await r.agentPush([used, waiting]); r.queue.open(); r.queue.use();
  const before = r.events.filter(x => x === 'clear applied').length;
  await r.elsewhere(); await r.returnHere();
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(r.events.filter(x => x === 'clear applied').length, before, 'guest switching sends zero browser clears');
  assert.deepEqual(r.queue.items.map(x => x.text), [waiting.text], 'waiting guest question survives');
  const reply = await r.agentPush([used, waiting]);
  assert.deepEqual(reply.used, [used], 'the actual agent receives the used tap');
  assert.deepEqual(r.queue.items.map(x => x.text), [waiting.text], 'the used question cannot recur');
  r.link.disconnect(); cases++;
}
if (!focus || focus === 'delayed-return') for (const reading of [false, true]) for (const replacement of [false, true]) {
  const r = await rig({ reading });
  await r.link.project({ text: 'Old synthetic cue A' });
  await r.elsewhere();
  r.otherQueue.push([{ kind: 'point', text: 'Other tab own synthetic cue' }]);
  await r.delayReturn();
  const next = replacement ? { text: 'Fresh synthetic cue B' } : null;
  const pending = r.link.project(next);
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(r.otherQueue.items.some(x => x.text === 'Fresh synthetic cue B'), false, 'waiting is not ownership: never publish B to the other actual tab');
  assert.deepEqual(r.queue.items.map(x => x.text), ['Old synthetic cue A']);
  r.releaseReturn(); await pending; await r.link.project(next);
  assert.deepEqual(r.queue.items.map(x => x.text), replacement ? ['Fresh synthetic cue B'] : [], 'confirmed original clears before replacement');
  if (replacement) assert.equal(r.queue.current.text, next.text);
  r.link.disconnect(); cases++;
}

if (!focus) {
// The real tab reports waiting before its initial socket opens. The bridge must distinguish no-tab from uncertainty.
for (const ending of [false, 'Stop', 'End']) {
  const r = await rig({ initialSocket: true });
  await r.waitDelay();
  assert.equal(r.target.state, 'waiting');
  r.link.project({ text: 'Obsolete before initial socket' });
  for (let i = 0; i < 10; i++) await settle();
  assert.equal(r.link.view().state, 'waiting', 'explicit initial no-tab must not detach');
  r.link.project(null);
  const latest = r.link.project(ending ? null : { text: 'Latest after initial socket' });
  if (ending) r.link.disconnect();
  r.release(); await latest;
  for (let i = 0; i < 10; i++) await settle();
  assert.deepEqual(r.queue.items.map(x => x.text), ending ? [] : ['Latest after initial socket']);
  assert.equal(r.events.includes('push applied'), !ending, 'no late delivery after Stop/End');
  if (!ending) assert.deepEqual(r.events, ['clear applied', 'clear acknowledged', 'push applied']);
  r.link.disconnect(); cases++;
}
for (const options of [{ beforeRequest: true }, { beforeReply: true }, { beforeSocket: true }]) {
  const r = await rig(options);
  r.link.project({ text: 'Synthetic live follow-up' }); await r.waitDelay();
  r.link.project({ text: 'Obsolete queued replacement' });
  const cleared = r.link.project(null);
  r.release(); await cleared;
  assert.deepEqual(r.queue.items, []);
  assert.deepEqual(r.events, ['push applied', 'clear applied', 'clear acknowledged']);
  for (let i = 0; i < 10; i++) await settle();
  assert.deepEqual(r.queue.items, [], 'no delayed push after acknowledged clear');
  r.link.disconnect(); cases++;
}
for (const reading of [false, true]) for (const options of [{ beforeRequest: true }, { beforeReply: true }, { beforeSocket: true }]) {
  const r = await rig({ ...options, reading });
  r.link.project({ text: 'Old synthetic cue A' }); await r.waitDelay();
  r.link.project(null);
  const latest = r.link.project({ text: 'Fresh synthetic cue B' });
  r.release(); await latest;
  assert.deepEqual(r.queue.items.map(x => x.text), ['Fresh synthetic cue B']);
  assert.deepEqual(r.events, ['push applied', 'clear applied', 'clear acknowledged', 'push applied']);
  assert.equal(r.queue.items[r.queue.at].text, 'Fresh synthetic cue B');
  r.link.disconnect(); cases++;
}
for (const action of ['Stop', 'End']) {
  const r = await rig({ beforeSocket: true });
  const pushed = r.link.project({ text: `Synthetic ${action} race` }); await r.waitDelay();
  r.link.disconnect();
  assert.equal(r.target.state, 'off');
  assert.deepEqual(r.queue.items, []);
  r.release(); await pushed;
  for (let i = 0; i < 10; i++) await settle();
  assert.deepEqual(r.queue.items, []);
  assert.equal(r.events.includes('push applied'), false, `${action}: detached real tab link ignores delayed push`);
  cases++;
}
}
if (!focus || focus === 'tab-switch') for (const reading of [false, true]) for (const ending of [false, 'Stop', 'End']) for (const replacement of ending ? [false] : [false, true]) {
  const r = await rig({ beforeReply: true, reading });
  const pushed = r.link.project({ text: 'Old synthetic cue A' }); await r.waitDelay();
  r.link.project(null);
  await r.elsewhere();
  if (ending) r.link.disconnect();
  r.release(); await pushed;
  if (ending) {
    await r.returnHere();
    assert.deepEqual(r.queue.items, [], `${ending}: switched tab cannot recover a late cue`);
  } else {
    const next = replacement ? { text: 'Fresh synthetic cue B' } : null;
    r.link.project(next);
    await r.returnHere();
    await r.link.project(next);
    assert.deepEqual(r.queue.items.map(x => x.text), replacement ? ['Fresh synthetic cue B'] : []);
    assert.deepEqual(r.events, ['push applied', 'clear applied', 'clear acknowledged', 'clear applied', 'clear acknowledged', ...(replacement ? ['push applied'] : [])]);
    if (replacement) assert.equal(r.queue.items[r.queue.at].text, 'Fresh synthetic cue B');
  }
  r.link.disconnect(); cases++;
}
if (!focus || focus === 'rate-limit') {
  const r = await rig({ initialSocket: true, initialDelayMs: 2250, realLimits: true });
  await r.waitDelay();
  let replaced = false;
  r.retryHook(() => { if (!replaced) { replaced = true; r.link.project({ text: 'Latest rate-limited synthetic cue' }); } });
  await r.link.project({ text: 'Obsolete initial synthetic cue' });
  await r.link.project({ text: 'Latest rate-limited synthetic cue' });
  assert.deepEqual(r.queue.items.map(x => x.text), ['Latest rate-limited synthetic cue']);
  await r.link.project(null);
  assert.equal(r.statuses.includes(429), false, 'actual target limits retain capacity for immediate clear');
  assert.equal(r.link.view().state, 'on', 'an immediate clear keeps the link attached');
  assert.deepEqual(r.queue.items, []);
  // Replacing the no-tab attempt now retains its clear barrier through the first no-tab clear reply.
  assert.deepEqual(r.events, ['clear acknowledged', 'clear applied', 'clear acknowledged', 'push applied', 'clear applied', 'clear acknowledged']);
  r.link.disconnect(); cases++;
}

if (!focus || focus === 'travelling-clear') for (const reading of [false, true]) for (const replacement of [false, true]) {
  const r = await rig({ beforeRequest: true, delayClear: true, reading });
  await r.link.project({ text: 'Old synthetic cue A' });
  const clear = r.link.project(null); await r.waitDelay();
  await r.elsewhere();
  r.release(); await clear;
  assert.deepEqual(r.otherEvents, ['clear applied'], 'the second actual tab acknowledges the travelling clear');
  assert.deepEqual(r.otherQueue.items, [], 'each tab owns a separate actual queue');
  assert.deepEqual(r.queue.items.map(x => x.text), ['Old synthetic cue A'], 'the original tab has not received a clear yet');
  const next = replacement ? { text: 'Fresh synthetic cue B' } : null;
  await r.link.project(next);
  await r.returnHere(); await r.link.project(next);
  assert.deepEqual(r.queue.items.map(x => x.text), replacement ? ['Fresh synthetic cue B'] : [], 'the original tab clears on return before any replacement');
  assert.deepEqual(r.events, ['push applied', 'clear acknowledged', 'clear applied', 'clear acknowledged', 'clear applied', 'clear acknowledged', ...(replacement ? ['push applied'] : [])]);
  if (replacement) assert.equal(r.queue.items[r.queue.at].text, 'Fresh synthetic cue B');
  assert.deepEqual(r.otherQueue.items, [], 'returning never publishes to the inactive tab');
  r.link.disconnect(); cases++;
}
if (!focus || ['jitter-limit', 'jitter-minute'].includes(focus)) for (const span of focus === 'jitter-minute' ? [60_000] : [10_000, 60_000]) {
  const r = await rig({ initialSocket: true, initialDelayMs: 2000, realLimits: true,
    requestMs: n => n === 0 ? 240 : 20, responseMs: n => n % 3 === 0 ? 90 : 5 });
  await r.waitDelay();
  await r.link.project({ text: 'Initial synthetic cue' });
  let latest;
  if (span === 60_000) {
    // Fill the minute reserve with real clear barriers across two actual tabs.
    // Pace from target arrivals so burst capacity alone cannot mask the minute bound.
    await r.link.project(null);
    while (r.statuses.length < 59) {
      if (r.statuses.length === 58) { await r.link.project({ text: 'Synthetic minute reserve fill' }); break; }
      const burstDelay = r.arrivals.length < 10 ? 0 : r.arrivals.at(-10) + 10_000 - r.time();
      if (burstDelay > 0) r.advance(burstDelay);
      await r.elsewhere(); await r.returnHere(); await r.link.project(null);
    }
    assert.ok(r.time() - r.start < span, 'all 59 attempts remain in the initial minute');
    r.advance(span - (r.time() - r.start));
    latest = { text: 'Latest synthetic minute cue' };
  } else {
    for (let i = 0; i < 6; i++) await r.link.project({ text: `Synthetic jitter cue ${i}` });
    latest = { text: 'Latest synthetic burst cue' };
  }
  await r.link.project(latest);
  assert.equal(r.queue.items[r.queue.at]?.text, latest.text);
  if (span === 60_000) {
    assert.equal(r.arrivals.length, 61, 'the replacement first uses the sixtieth request to clear, then waits to push');
    assert.ok(r.arrivals[60] >= r.completed[1] + span, 'the replacement push waits for acknowledgment-based minute capacity after its reserved clear');
  }
  await r.link.project(null);
  assert.equal(r.statuses.includes(429), false, `${span}ms: actual target memory/sliding limits retain immediate-clear capacity under jitter`);
  assert.equal(r.link.view().state, 'on'); assert.deepEqual(r.queue.items, []);
  assert.ok(r.time() - r.arrivals[0] >= span, 'the requested rate window was crossed');
  assert.equal(r.events.at(-1), 'clear acknowledged');
  r.link.disconnect(); cases++;
}

if (!focus || focus === 'combined') for (const windowMs of [10_000, 60_000]) for (const action of ['replace', 'silence', 'Stop', 'End']) for (const returnBeforeAck of [false, true]) for (const delayedReturn of [false, true]) {
  let travellingResolve, ackResolve;
  let travelling, acknowledging;
  let armed = false;
  const r = await rig({ initialSocket: true, initialDelayMs: 2000, realLimits: true, reading: true,
    requestMs: n => n === 0 ? 240 : n % 2 ? 20 : 80,
    responseMs: n => n % 3 === 0 ? 90 : 5,
    async beforeDelivery(cue) {
      if (armed && !cue && !travelling) {
        travelling = true;
        await new Promise(resolve => { travellingResolve = resolve; });
      }
    },
    async afterDelivery(cue) {
      if (armed && !cue && !acknowledging) {
        acknowledging = true;
        await new Promise(resolve => { ackResolve = resolve; });
      }
    },
  });
  await r.waitDelay();
  await r.link.project({ text: 'Obsolete before readiness' });
  // Cross the selected window with real limiter traffic before the tab race.
  for (let i = 0; i < (windowMs === 60_000 ? 60 : 8); i++) await r.link.project({ text: `Synthetic warmup ${i}` });
  assert.ok(r.time() - r.start >= windowMs, 'rate scheduling crossed the selected actual target window');
  await r.link.project(null);
  await r.link.project({ text: 'Old synthetic cue A' });
  r.queue.open();
  armed = true;
  const clear = r.link.project(null);
  for (let i = 0; i < 100 && !travelling; i++) await settle();
  assert.ok(travelling, 'the clear itself is held before target delivery');
  await r.elsewhere();
  assert.deepEqual(r.queue.items.map(x => x.text), ['Old synthetic cue A']);
  travellingResolve();
  for (let i = 0; i < 100 && !acknowledging; i++) await settle();
  assert.ok(acknowledging, 'the second actual tab has applied clear but its acknowledgment is delayed');
  assert.deepEqual(r.otherEvents, ['clear applied']); assert.deepEqual(r.otherQueue.items, []);
  r.otherQueue.push([{ kind: 'point', text: 'Other tab own synthetic cue' }]);
  let provedDelayedReturn = false;
  r.returnHook(() => {
    assert.deepEqual(r.queue.items.map(x => x.text), ['Old synthetic cue A'], 'original retains A until its delayed socket connects');
    assert.equal(r.otherQueue.items.some(x => x.text === 'Fresh synthetic cue B'), false, 'wrong-tab HTTP success cannot publish B');
    provedDelayedReturn = true;
  });
  const returnOriginal = () => delayedReturn ? r.delayReturn() : r.returnHere();
  if (returnBeforeAck) await returnOriginal();
  const next = action === 'replace' ? { text: 'Fresh synthetic cue B' } : null;
  r.link.project(next);
  if (['Stop', 'End'].includes(action)) r.link.disconnect();
  ackResolve(); await clear;
  if (!returnBeforeAck) await returnOriginal();
  if (['Stop', 'End'].includes(action)) { r.releaseReturn(); for (let i = 0; i < 10; i++) await settle(); }
  else await r.link.project(next);
  if (delayedReturn && !['Stop', 'End'].includes(action)) assert.ok(provedDelayedReturn, 'the other actual tab acknowledged a probe before the original socket opened');
  assert.equal(r.statuses.includes(429), false, 'jitter and tab changes preserve real limiter capacity');
  assert.deepEqual(r.queue.items.map(x => x.text), action === 'replace' ? ['Fresh synthetic cue B'] : [], `${action}: original surface clears`);
  assert.equal(r.otherQueue.items.some(x => x.text === 'Fresh synthetic cue B'), false, `${action}: second surface never receives B`);
  if (action === 'replace') {
    assert.equal(r.queue.current.text, 'Fresh synthetic cue B', 'open-for-reading A is gone before B');
    assert.deepEqual(r.events.slice(-4), ['clear acknowledged', 'clear applied', 'clear acknowledged', 'push applied']);
    assert.equal(r.link.view().state, 'on');
  } else if (action === 'silence') {
    assert.equal(r.events.at(-1), 'clear acknowledged');
    assert.equal(r.link.view().state, 'on');
  } else {
    assert.equal(r.events.at(-1), 'clear acknowledged');
    assert.equal(r.link.view().state, 'off');
    // A closed elsewhere socket learns revocation on return, not while disconnected.
    await r.returnOtherAfterRevoke();
    assert.deepEqual(r.otherQueue.items, [], `${action}: returning other tab discovers revocation and clears its own queue`);
    assert.equal(r.events.filter(e => e === 'push applied').length, (windowMs === 60_000 ? 60 : 8) + 2, 'no late replacement after detach');
  }
  r.link.disconnect(); cases++;
}
if (!focus || focus === 'push-ack') for (const windowMs of [10_000, 60_000]) for (const action of ['replace', 'silence', 'dismiss', 'Stop', 'End']) for (const returnBeforeAck of [false, true]) {
  let releaseAck, reachedAck, ackHeld = false;
  const atAck = new Promise(resolve => { reachedAck = resolve; });
  const r = await rig({ realLimits: true, reading: true,
    requestMs: n => n % 2 ? 80 : 20, responseMs: n => n % 3 ? 5 : 90,
    async afterDelivery(cue) {
      if (cue?.text === 'Fresh synthetic cue B' && !ackHeld) {
        ackHeld = true; reachedAck(); await new Promise(resolve => { releaseAck = resolve; });
      }
    },
  });
  for (let i = 0; i < (windowMs === 60_000 ? 60 : 10); i++) await r.link.project({ text: `Synthetic warmup ${i}` });
  assert.ok(r.time() - r.start >= windowMs);
  await r.link.project({ text: 'Old synthetic cue A' });
  const pending = r.link.project({ text: 'Fresh synthetic cue B' });
  await atAck; // The replacement clear may exhaust burst capacity; wait for actual push delivery, not a fixed microtask count.
  assert.ok(ackHeld, JSON.stringify({ windowMs, action, returnBeforeAck, state: r.link.view(), statuses: r.statuses, events: r.events.slice(-8), time: r.time() - r.start }));
  await r.elsewhere();
  if (returnBeforeAck) await r.delayReturn();
  let probeChecked = false, wrongPush = false, pauses = 0;
  const next = action === 'replace' ? { text: 'Newest synthetic cue C' } : null;
  r.returnHook(() => {
    if (++pauses === 1 && returnBeforeAck) return false;
    wrongPush ||= r.otherQueue.items.some(x => x.text === 'Fresh synthetic cue B');
    assert.equal(r.otherQueue.items.some(x => x.text === 'Newest synthetic cue C'), false, 'waiting cannot publish replacement C');
    r.link.project(next);
    if (['Stop', 'End'].includes(action)) r.link.disconnect();
    probeChecked = true;
  });
  releaseAck();
  if (!returnBeforeAck) { await pending; await r.delayReturn(); }
  await pending; await r.link.project(next);
  assert.equal(wrongPush, false, 'a successful delayed push ACK must not retry B to the other actual tab');
  assert.ok(probeChecked, `clear probe runs before the original socket returns: ${windowMs}/${action}/${returnBeforeAck}; ${JSON.stringify(r.otherEvents)}; ${r.link.view().state}; pauses ${pauses}`);
  assert.ok(r.statuses.every(status => status === 200), 'every request succeeded: HTTP success is not tab ownership');
  assert.deepEqual(r.queue.items.map(x => x.text), action === 'replace' ? [next.text] : []);
  assert.deepEqual(r.otherQueue.items, [], 'dismissal/silence/Stop/End leaves no duplicated cue on the other tab');
  assert.equal(r.otherEvents.includes('push applied'), false, 'only clear probes can reach the other tab');
  r.link.disconnect(); cases++;
}
if (focus && !['r10-equivalent', 'r10-whitespace', 'late-tap', 'direct-replacement', 'guest', 'delayed-return', 'tab-switch', 'rate-limit', 'travelling-clear', 'jitter-limit', 'jitter-minute', 'combined', 'push-ack'].includes(focus)) throw Error('Unknown integration case');
console.log(`Target source ${execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()}`);
console.log(`RESULT: ok target-boundary ${cases} cases: delayed request/reply/socket, guest waiting/used taps, two independent tab queues, delayed return sockets, travelling clears, delayed successful push ACK across takeover, jitter across both rate windows, combined silence/replacement/dismissal/Stop/End; actual MCP/relay/tab-link/queue/limiters, controlled transport only`);
