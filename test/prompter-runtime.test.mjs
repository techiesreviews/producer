// Opt in with KIT_MINIFLARE_MODULE pointing to the existing Wrangler cache's Miniflare entry.
// No installation or Cloudflare connection is needed. The outbound service is a local fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

test('the pinned Workers runtime delivers cues and clears without following redirects', {
  skip: !process.env.KIT_MINIFLARE_MODULE && 'set KIT_MINIFLARE_MODULE to an installed Miniflare entry',
}, async () => {
  const { Miniflare, Response: RuntimeResponse, Log, LogLevel, convertV4MiniflareOptions } = await import(pathToFileURL(process.env.KIT_MINIFLARE_MODULE));
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  const compatibilityDate = config.match(/"compatibility_date":\s*"([\d-]+)"/)[1];
  let mode = 'ok', status = 200, location = false, calls = 0, escaped = 0;
  const modules = [{ type: 'ESModule', path: 'bridge-test.mjs', contents: `
    import { handlePrompterCue } from './src/prompter-api.mjs';
    import { newToken } from './src/token.mjs';
    export default { async fetch(input) {
      const operation = new URL(input.url).pathname === '/clear' ? 'clear' : 'push';
      const { token } = newToken();
      const request = new Request('https://producer.techies.tools/api/prompter-cue', {
        method: 'POST', headers: { Origin: 'https://producer.techies.tools', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ token: ['tp1', Date.now().toString(36), 'x'.repeat(43)].join('-'), operation, ...(operation === 'push' ? { text: 'Synthetic runtime cue' } : {}) })
      });
      return handlePrompterCue(request, { relayFor: () => ({ op: async () => ({ status: 'ok' }) }) });
    }};
  ` }];
  for (const name of ['prompter-api', 'prompter-link', 'token', 'limiter', 'protocol']) modules.push({
    type: 'ESModule', path: `src/${name}.mjs`, contents: readFileSync(new URL(`../src/${name}.mjs`, import.meta.url), 'utf8'),
  });
  const options = { modules, compatibilityDate, outboundService: async request => {
    calls++;
    if (request.url !== 'https://prompter.techies.tools/mcp') { escaped++; return new RuntimeResponse(null, { status: 500 }); }
    if (mode === 'network') throw new TypeError('Synthetic transport failure');
    const body = await request.json();
    const data = body.params.name === 'clear_suggestions' ? { cleared: true } : { shown: true };
    const answer = mode === 'malformed' ? {} : { result: { structuredContent: { ...data, used: [], skipped: [] }, ...(mode === 'tool-error' ? { isError: true } : {}) } };
    return new RuntimeResponse(mode === 'oversize' ? 'x'.repeat(32_769) : JSON.stringify(answer), {
      status, headers: { 'Content-Type': 'application/json', ...(location ? { Location: 'https://redirect.invalid/leak' } : {}) },
    });
  } };
  const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions({ ...options, log: new Log(LogLevel.NONE) }) : { ...options, log: new Log(LogLevel.NONE) });
  try {
    for (const operation of ['push', 'clear']) {
      const before = calls;
      const response = await mf.dispatchFetch(`http://localhost/${operation}`);
      assert.equal(response.status, 200, `${operation} succeeds through actual Workers fetch`);
      assert.equal(calls - before, 1, 'one upstream request reaches the fixed target');
      assert.deepEqual(await response.json(), { ok: true, used: [], skipped: [] });
    }
    for (const redirect of [301, 302, 303, 307, 308]) for (const withLocation of [false, true]) {
      status = redirect; location = withLocation;
      const before = calls;
      const response = await mf.dispatchFetch('http://localhost/push');
      assert.equal(response.status, 502, 'redirects fail even with a success-shaped MCP body');
      assert.equal(calls - before, 1, 'redirect destination is never contacted');
      assert.deepEqual(await response.json(), { error: 'Prompter cue not confirmed' });
    }
    location = false;
    for (const scenario of ['http', 'malformed', 'tool-error', 'oversize', 'network']) {
      mode = scenario; status = scenario === 'http' ? 503 : 200;
      const response = await mf.dispatchFetch('http://localhost/clear');
      assert.equal(response.status, 502, `${scenario} remains a safe failure`);
      assert.deepEqual(await response.json(), { error: 'Prompter cue not confirmed' });
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
    }
    assert.equal(escaped, 0, 'credentials and cues never reach any other destination');
  } finally { await mf.dispose(); }
});
