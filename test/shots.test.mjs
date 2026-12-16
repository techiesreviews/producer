import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readShotOptions, shotIndex } from '../scripts/agents/producer-shots.mjs';

test('shots requires explicit project steps and supported widths', () => {
  const read = () => JSON.stringify({ suites: ['coaching', 'coaching-surfaces'] });
  const options = readShotOptions(['--steps', 'docs/agents/coaching.steps.json', '--width', '390,1280', '--out', '.scratch/shots'], read);
  assert.deepEqual(options.widths, [390, 1280]);
  assert.deepEqual(options.suites, ['coaching', 'coaching-surfaces']);
  assert.throws(() => readShotOptions(['--steps', 'x', '--width', '0', '--out', 'x'], read), /width/);
  assert.throws(() => readShotOptions(['--out', 'x'], read), /steps/);
  assert.throws(() => readShotOptions(['--steps', 'x', '--out', 'x'], () => '{"suites":["../../wrong"]}'), /suite/);
});

test('shots indexes only real captures and never marks missing screenshots successful', () => {
  const report = [{ screen: 'coaching', width: 390, theme: 'dark', files: [{ path: 'real.png', bytes: 42 }] }];
  const index = shotIndex(report, [{ path: 'contact.webp', bytes: 30 }]);
  assert.equal(index.screens[0].ok, true);
  assert.deepEqual(index.files.map(file => file.path), ['real.png', 'contact.webp']);
  assert.throws(() => shotIndex([], []), /screenshots/);
  assert.throws(() => shotIndex([{ ...report[0], files: [] }], []), /screenshots/);
});

test('merged shots accepts the reviewed Restream steps beside coaching steps', () => {
  const options = readShotOptions(['--steps', 'test/ux/restream.json', '--width', '390,1366', '--out', '.scratch/shots'], () => '{"suite":"restream"}');
  assert.deepEqual(options.suites, ['restream']);
  assert.deepEqual(options.widths, [390, 1366]);
});
