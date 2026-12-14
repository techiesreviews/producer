import test from 'node:test';
import assert from 'node:assert/strict';
import { readLoad, planText, loadArgs } from '../src/agent-load.mjs';
import { readPlan } from '../src/runorder.mjs';
import { createShowPlan } from '../src/showplan.mjs';

const source = { part: 1, title: 'Sample creator', url: 'https://example.com/watch?v=sample', summary: 'A sample walkthrough.', why: 'Useful for the first topic.' };
const args = { show: 'Sample', parts: [{ name: 'Opening', minutes: 2 }, { name: 'Discussion', minutes: 7 }], questions: [{ text: 'What matters?', part: 1 }], sources: [source] };

test('source cards survive agent, pasted plan, demo and host edits without hidden state', () => {
  const got = readLoad(args);
  assert.equal(got.ok, true, got.reason);
  assert.deepEqual(loadArgs(got.plan).sources, [source]);
  const text = planText(got.plan);
  assert.deepEqual(readPlan(text).sources, [source]);
  const show = createShowPlan({ demo: args });
  assert.deepEqual(show.agentLoad(args, 'Codex').result, { loaded: true, questions: 1, parts: 2 });
  assert.deepEqual(show.plan.sources, [source]);
  show.edit(show.text.replace('What matters?', 'What matters most?'));
  assert.deepEqual(show.plan.sources, [source]);
  show.edit('');
  assert.equal(show.pressDemo(), 'loaded');
  assert.deepEqual(show.plan.sources, [source]);
});

test('source cards reject unsafe links, ambiguous lines and invalid parts as a whole', () => {
  assert.equal(readLoad(args).ok, true);
  for (const patch of [
    { url: 'https:example.com' }, { url: 'https://example.com\\@evil.com' }, { url: 'javascript:alert(1)' }, { url: 'http://example.com/' }, { url: 'https://user:pass@example.com/' },
    { part: 0 }, { part: 3 }, { part: 1.5 }, { title: '' }, { summary: '' }, { why: '' },
    { title: 'A | B' }, { url: 'https://example.com/a|b' }, { unexpected: true },
  ]) assert.equal(readLoad({ ...args, sources: [{ ...source, ...patch }] }).ok, false, JSON.stringify(patch));
  assert.equal(readLoad({ ...args, sources: Array(31).fill(source) }).ok, false);
  assert.equal(readPlan('Source: Name | https://example.com/ | Summary | Why\n2 Opening').ok, false);
  assert.equal(readPlan('2 Opening\nSource: Name | javascript:alert(1) | Summary | Why').ok, false);
  assert.equal(readPlan('2 Opening\nSource: incomplete').ok, false);
});

test('a source lost on readback refuses the entire agent load', () => {
  const show = createShowPlan({ readBack: (text) => { const got = readPlan(text); delete got.sources; return got; } });
  assert.match(show.agentLoad(args, 'Codex').error, /could not be read back/);
});
