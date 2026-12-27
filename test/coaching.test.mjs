import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCoaching } from '../src/coaching.mjs';

// Synthetic speech and agent judgments, not a recognizer or a semantic model test.
const PLAN = { questions: ['Explain the first release', 'Name the restore owner', 'Describe next year'], questionParts: [0, 0, 1], parts: [{ name: 'Release', minutes: 3 }, { name: 'Next year', minutes: 2 }] };
function rig() {
  let time = 10_000;
  const c = createCoaching({ now: () => time });
  c.plan(PLAN);
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 120 });
  const line = c.hear({ text: 'Our first version sent a daily reminder. Next year we will keep that small scope. The restore still needs an owner.', speaker: 'host' });
  const response = (cue = null, covered = []) => ({ revision: c.context().revision, covered, cue });
  const cue = (extra = {}) => ({ kind: 'followup', idea: 'reminder-delivery', text: 'What happens when a reminder cannot be delivered?', why: 'Daily reminders need a failure path', part: 1, line, matches: [], ...extra });
  return { c, line, response, cue, advance: (ms) => { time += ms; } };
}
test('no speech or listening means silence; loading the plan does not hear anything', () => {
  const c = createCoaching(); c.plan(PLAN);
  assert.equal(c.view(), null);
  assert.deepEqual(c.context().recent, []);
  assert.equal(c.accept({ revision: c.context().revision, cue: { kind: 'timing', text: 'Move on', idea: 'move', part: 1, line: 1, matches: [] } }), false);
});
test('ordinary prepared headings, including agent-declared paraphrases, never become a follow-up', () => {
  const { c, response, cue } = rig();
  assert.equal(c.accept(response(cue({ text: PLAN.questions[0] }))), false);
  assert.equal(c.accept(response(cue({ text: 'How did the app begin?', matches: [1] }))), false);
  assert.equal(c.view(), null);
});
test('agent speech coverage persists across paraphrase and out-of-order parts; Said is separate', () => {
  const { c, response, line, cue } = rig();
  c.accept(response(null, [{ question: 1, line }, { question: 3, line }]));
  assert.deepEqual(c.context().covered.map(x => x.question), [1, 3]);
  c.state({ listening: true, connected: true, part: 2, secondsLeft: 90 });
  assert.equal(c.accept(response(cue({ kind: 'missed', part: 2, matches: [3] }))), false);
  assert.equal(c.context().recent[0].text.includes('daily reminder'), true);
});
test('only one genuinely missed current/completed detail, when time permits; future is not missed', () => {
  const { c, response, cue } = rig();
  assert.equal(c.accept(response(cue({ kind: 'missed', matches: [3] }))), false);
  assert.equal(c.accept(response(cue({ kind: 'missed', matches: [2] }))), true);
  assert.equal(c.view().kind, 'missed');
  c.dismiss('used');
  assert.equal(c.accept(response(cue({ kind: 'missed', idea: 'another-wording', matches: [2] }))), false);
});
test('unexpected relevant speech may ground one unanswered follow-up; no cue clears it', () => {
  const { c, response, cue } = rig();
  assert.equal(c.accept(response(cue())), true);
  assert.equal(c.view().text, cue().text);
  c.accept(response());
  assert.equal(c.view(), null);
});
test('used/dismissed equivalents stay excluded by stable idea, text or prepared identity', () => {
  for (const kind of ['used', 'dismissed']) {
    const { c, response, cue } = rig();
    c.accept(response(cue())); c.dismiss(kind);
    assert.equal(c.accept(response(cue({ text: 'Who sees delivery failures?' }))), false);
    assert.equal(c.accept(response(cue({ idea: 'new-key' }))), false);
    assert.equal(c.context().excluded[0].status, kind);
  }
});
test('context change, new speech, expired answer, Stop/End cannot restore a cue', () => {
  const { c, response, cue, advance } = rig();
  const old = response(cue()); c.accept(old);
  c.hear({ text: 'Now a different subject.', speaker: 'host' });
  assert.equal(c.view(), null); assert.equal(c.accept(old), false);
  assert.equal(c.context().excluded[0].status, 'stale');
  const expired = response(cue()); advance(61_000);
  assert.equal(c.accept(expired), false);
  c.state({ listening: false, connected: true, part: 1, secondsLeft: 90 });
  assert.equal(c.accept(response(cue())), false);
  c.state({ listening: true, connected: false, part: 1, secondsLeft: 90 });
  assert.equal(c.accept(response(cue())), false);
});
test('near-end timing is allowed; too little time blocks follow-ups and reminders; no navigation', () => {
  const { c, response, cue } = rig();
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 15 });
  assert.equal(c.accept(response(cue())), false);
  assert.equal(c.accept(response(cue({ kind: 'timing', text: 'Wrap up when you are ready.' }))), true);
  assert.equal(c.context().part, 1);
});
test('invented evidence, unassigned prepared parts and mismatched revision fail closed', () => {
  const { c, response, cue } = rig();
  assert.equal(c.accept(response(cue({ line: 999 }))), false);
  assert.equal(c.accept({ ...response(cue()), revision: -1 }), false);
  c.plan({ ...PLAN, questionParts: [null, null, null] });
  c.hear({ text: 'We still need a restore owner.', speaker: 'host' });
  assert.equal(c.accept(response(cue({ kind: 'missed', matches: [2] }))), false);
});
test('changing part or restarting listening never makes old speech fresh again', () => {
  const { c, response, cue, advance } = rig();
  advance(61_000);
  c.state({ listening: true, connected: true, part: 2, secondsLeft: 15 });
  assert.equal(c.accept(response(cue({ kind: 'timing', part: 2, text: 'Wrap up when you are ready.' }))), false);
  c.state({ listening: false, connected: true, part: 2, secondsLeft: 15 });
  c.state({ listening: true, connected: true, part: 2, secondsLeft: 15 });
  assert.equal(c.accept(response(cue({ kind: 'timing', part: 2, text: 'Wrap up when you are ready.' }))), false);
});

test('a new listening period cannot cite speech from before Stop', () => {
  const { c, response, cue } = rig();
  c.state({ listening: false, connected: true, part: 1, secondsLeft: 120 });
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 120 });
  c.hear({ text: 'A new unrelated thought.' });
  assert.equal(c.accept(response(cue())), false);
});
test('valid coverage from a pending answer survives newer speech, but its cue stays stale', () => {
  const { c, response, cue, line } = rig();
  const pending = response(cue(), [{ question: 1, line }]);
  c.hear({ text: 'The next sentence arrives while the agent thinks.' });
  assert.equal(c.accept(pending), false);
  assert.deepEqual(c.context().covered.map(x => x.question), [1]);
  assert.equal(c.view(), null);
});
test('part names cannot be repeated as supposedly new follow-ups', () => {
  const { c, response, cue } = rig();
  assert.equal(c.accept(response(cue({ text: 'Next year' }))), false);
});
test('accepted cues expire using their cited speech time, and time remaining', () => {
  const { c, response, cue, advance } = rig();
  advance(45_000);
  c.state({ listening: true, connected: true, part: 2, secondsLeft: 120 });
  assert.equal(c.accept(response(cue({ part: 2 }))), true);
  advance(16_000);
  assert.equal(c.view(), null);
  const r = rig();
  assert.equal(r.c.accept(r.response(r.cue())), true);
  assert.equal(r.c.state({ listening: true, connected: true, part: 1, secondsLeft: 20 }), true);
  assert.equal(r.c.view(), null);
});
test('manual selection keeps coverage but suppresses replies until a fresh request', () => {
  const { c, response, cue, line } = rig();
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 120, manual: true });
  const pending = response(cue(), [{ question: 1, line }]);
  assert.equal(c.accept(pending), false);
  assert.deepEqual(c.context().covered.map(x => x.question), [1]);
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 120, manual: false });
  assert.equal(c.accept(pending), false);
  assert.equal(c.view(), null);
});

test('pending request retains bounded evidence for coverage after the recent window moves on', () => {
  const { c, response, line } = rig();
  const requested = c.context();
  const pending = response(null, [{ question: 3, line }]);
  for (let n = 0; n < 31; n++) c.hear({ text: `Synthetic later sentence ${n}.` });
  assert.equal(c.context().recent.some(x => x.line === line), false);
  assert.equal(c.accept(pending, { requested, coverageOnly: true }), false);
  assert.deepEqual(c.context().covered.map(x => x.question), [3]);
  c.plan({ ...PLAN, questions: ['Different plan'] });
  c.accept(pending, { requested, coverageOnly: true });
  assert.deepEqual(c.context().covered, []);
});

test('delayed bounded coverage invalidates a displayed matching reminder after original speech leaves history', () => {
  const { c, line, cue, response } = rig();
  const requested = c.context();
  const delayed = response(null, [{ question: 2, line }]);
  for (let n = 0; n < 31; n++) c.hear({ text: `Later synthetic sentence ${n}.` });
  const currentLine = c.context().recent.at(-1).line;
  assert.equal(c.accept(response(cue({ kind: 'missed', matches: [2], line: currentLine }))), true);
  assert.ok(c.view());
  c.accept(delayed, { requested, coverageOnly: true });
  assert.equal(c.view(), null, 'coverage immediately suppresses the matching displayed reminder');
  assert.equal(c.state({ listening: true, connected: true, part: 1, secondsLeft: 120 }), true, 'clock still owes both surfaces an invalidation');
  assert.equal(c.view(), null);
});
test('sent revision and evidence bounds reject foreign cue and coverage before mutation', () => {
  const { c, line, cue } = rig();
  const requested = c.context();
  const second = c.hear({ text: 'A later line outside the sent request.' });
  const foreign = { revision: c.context().revision, covered: [{ question: 2, line: second }], cue: cue({ line: second }) };
  assert.equal(c.accept(foreign, { requested }), false);
  assert.deepEqual(c.context().covered, []);
  assert.equal(c.view(), null);
  const current = c.context();
  const bounded = { ...current, recent: current.recent.filter(x => x.line === line) };
  assert.equal(c.accept(foreign, { requested: bounded }), false, 'even a matching revision cannot cite unsent speech');
  assert.deepEqual(c.context().covered, []);
  assert.equal(c.view(), null);
});
test('reading expiry for a button or delivery acknowledgment leaves clock invalidation pending', () => {
  const { c, response, cue, advance } = rig();
  c.accept(response(cue()));
  advance(60_001);
  assert.equal(c.view(), null, 'button target read sees no expired cue');
  assert.equal(c.view(), null, 'delivery acknowledgment read sees no expired cue');
  assert.equal(c.state({ listening: true, connected: true, part: 1, secondsLeft: 90 }), true);
  assert.equal(c.state({ listening: true, connected: true, part: 1, secondsLeft: 89 }), false, 'invalidation is consumed by state update only');
});


test('a matching requested revision validates all evidence before any coverage or cue mutation', () => {
  for (const reference of ['cue', 'coverage']) {
    const { c, line, cue, response } = rig();
    const requested = c.context();
    const shown = cue();
    assert.equal(c.accept(response(shown)), true);
    const invalid = response(reference === 'cue' ? cue({ line: 999 }) : shown, [{ question: 2, line: reference === 'coverage' ? 999 : line }]);
    assert.equal(c.accept(invalid, { requested }), false);
    assert.deepEqual(c.context().covered, [], 'invalid reference rejects the entire response');
    assert.equal(c.view().text, shown.text, 'invalid response cannot clear the current cue');
  }
});

for (const status of ['used', 'dismissed']) test(`late published tap excludes A without erasing B (${status})`, () => {
  const { c, response, cue } = rig();
  const a = cue({ kind: 'missed', matches: [2] });
  c.accept(response(a)); const acknowledge = c.publication(c.view()); acknowledge();
  const b = cue({ idea: 'different-cue', text: 'Who can inspect the log?' }); c.accept(response(b));
  assert.equal(c.tap(a.text, status), true);
  assert.equal(c.view().text, b.text);
  assert.ok(c.context().excluded.some(x => x.idea === a.idea && x.status === status));
  for (const equivalent of [{ ...a, text: 'Another wording?' }, { ...a, idea: 'other-idea' }, { ...a, idea: 'other-prepared', text: 'Another owner?', matches: [2] }]) assert.equal(c.accept(response(equivalent)), false);
});
test('only acknowledged publications from the same listening run and plan accept taps', () => {
  const { c, response, cue } = rig(); const a = cue(); c.accept(response(a));
  assert.equal(c.tap(a.text, 'used'), false);
  const acknowledge = c.publication(c.view());
  assert.equal(c.tap('foreign cue', 'used'), false);
  c.state({ listening: false, connected: true, part: 1, secondsLeft: 120 }); acknowledge();
  assert.equal(c.tap(a.text, 'used'), false);
  c.state({ listening: true, connected: true, part: 1, secondsLeft: 120 });
  const line = c.hear({ text: 'Fresh speech for the new listening run.' }); c.accept(response(cue({ line })));
  const oldPlanAck = c.publication(c.view()); c.plan({ ...PLAN, questions: ['New show'] }); oldPlanAck();
  assert.equal(c.tap(a.text, 'dismissed'), false);
});

test('publication history is bounded and ignores a different accepted cue snapshot', () => {
  const { c, response, cue } = rig();
  const first = cue(); c.accept(response(first)); c.publication(c.view())();
  for (let n = 0; n < 65; n++) {
    c.accept(response(cue({ idea: `cue-${n}`, text: `Who handles synthetic problem ${n}?` })));
    c.publication(c.view())();
  }
  assert.equal(c.tap(first.text, 'used'), false, 'evicted identities are never broadly accepted');
  const latest = c.view(); c.publication({ ...latest, idea: 'unpublished' })();
  assert.equal(c.tap(latest.text, 'dismissed'), true);
  assert.equal(c.tap('Unpublished synthetic cue', 'used'), false);
});

for (const status of ['used', 'dismissed']) for (const equivalent of ['prepared', 'idea', 'text']) test(`R10-15: ${status} A clears equivalent ${equivalent} replacement B`, () => {
  const { c, response, cue } = rig();
  const a = cue({ kind: 'missed', matches: [2] });
  c.accept(response(a)); c.publication(c.view())();
  const b = cue({ kind: 'missed', idea: 'different-restore', text: 'Name who is responsible for restores.', matches: [2],
    ...(equivalent === 'idea' ? { idea: a.idea, matches: [1] } : equivalent === 'text' ? { text: a.text, matches: [1] } : {}) });
  assert.equal(c.accept(response(b)), true);
  assert.equal(c.tap(a.text, status), true);
  assert.equal(c.view(), null, 'a different cue object cannot retain the newly excluded equivalent');
  assert.equal(c.accept(response(b)), false);
});
for (const status of ['used', 'dismissed']) test(`R10-16: ${status} tap uses exact target whitespace identity`, () => {
  const { c, response, cue } = rig();
  const a = cue({ kind: 'missed', text: 'Who  owns\tthe restore?', matches: [2] });
  c.accept(response(a)); c.publication(c.view())();
  for (const foreign of ['who owns the restore?', 'Who owns the restore!', 'Who owns the restores?']) assert.equal(c.tap(foreign, status), false, 'case and punctuation stay exact');
  assert.equal(c.tap(' Who owns the restore?\n', status), true, 'only target whitespace collapse/trim is allowed');
  assert.equal(c.view(), null);
  assert.equal(c.accept(response(cue({ kind: 'missed', idea: 'restore-again', text: 'Name the restore owner.', matches: [2] }))), false);
  assert.equal(c.tap('Who owns the restore?', status), false, 'a consumed identity cannot be used twice');
});

test('the listening flag follows starts and stops between agent requests', () => {
  const coaching = createCoaching();
  assert.equal(coaching.listening(), false);
  for (const listening of [true, false, true]) {
    coaching.state({ listening, connected: true, part: 1, secondsLeft: 90 });
    assert.equal(coaching.listening(), listening);
    assert.equal(coaching.context().listening, listening);
  }
});
