import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from './browser/coaching-replacement.mjs';

test('replacement proof without the actual target reports a skip and contributes zero passes', async () => {
  const previous = process.env.KIT_PROMPTER_ROOT;
  delete process.env.KIT_PROMPTER_ROOT;
  try {
    const result = await run({});
    assert.deepEqual(result.checks, []);
    assert.deepEqual(result.screenshots, []);
    assert.deepEqual(result.skipped, ['KIT_PROMPTER_ROOT is required']);
  } finally {
    if (previous === undefined) delete process.env.KIT_PROMPTER_ROOT;
    else process.env.KIT_PROMPTER_ROOT = previous;
  }
});
