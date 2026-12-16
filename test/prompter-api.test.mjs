import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handlePrompterCue } from '../src/prompter-api.mjs';
import { newToken } from '../src/token.mjs';
const ORIGIN = 'https://producer.techies.tools';
const targetToken = ['tp1', Date.now().toString(36), 'x'.repeat(43)].join('-');
const { token, born } = newToken();
const relayFor = () => ({ op: async () => ({ status: 'ok' }) });
const request = (body, extra = {}) => new Request(`${ORIGIN}/api/prompter-cue`, { method: 'POST', headers: { origin: ORIGIN, authorization: `Bearer ${token}`, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
test('only fixed Prompter push/clear, authenticated same-origin, bounded bodies and no upstream text leaks', async () => {
  const calls = [];
  const net = async (url, init) => { calls.push({ url, init }); return Response.json({ result: { structuredContent: { ...(JSON.parse(init.body).params.name === 'clear_suggestions' ? { cleared: true } : { shown: true }), used: [], skipped: [] } } }); };
  const r = await handlePrompterCue(request({ token: targetToken, operation: 'push', text: 'Who owns the restore?' }), { relayFor, fetch: net });
  assert.equal(r.status, 200);
  assert.equal(calls[0].url, 'https://prompter.techies.tools/mcp');
  assert.deepEqual(JSON.parse(calls[0].init.body).params, { name: 'push_suggestions', arguments: { items: [{ kind: 'point', text: 'Who owns the restore?' }] } });
  const clear = await handlePrompterCue(request({ token: targetToken, operation: 'clear' }), { relayFor, fetch: net });
  assert.equal(clear.status, 200);
  assert.equal(JSON.parse(calls[1].init.body).params.name, 'clear_suggestions');
  for (const [body, headers, status] of [
    [{ token: targetToken, operation: 'open', url: 'https://example.com' }, {}, 400],
    [{ token: targetToken, operation: 'push', text: 'x'.repeat(161) }, {}, 400],
    [{ token: targetToken, operation: 'clear' }, { origin: 'https://example.com' }, 403],
    [{ token: targetToken, operation: 'clear' }, { authorization: '' }, 401],
    [{ token: targetToken, operation: 'clear', url: 'https://example.com' }, {}, 400],
  ]) assert.equal((await handlePrompterCue(request(body, headers), { relayFor, fetch: net })).status, status);
  assert.equal(calls.length, 2);
  const failure = await handlePrompterCue(request({ token: targetToken, operation: 'clear' }), { relayFor, fetch: async () => Response.json({ error: { message: 'do not echo this upstream data' } }) });
  assert.equal(failure.status, 502);
  assert.doesNotMatch(await failure.text(), /upstream data/);
});
test('oversize and stalled upstream fail within bounds, with no logging or persistence', async () => {
  const large = request({ token: targetToken, operation: 'push', text: 'x'.repeat(5000) });
  assert.equal((await handlePrompterCue(large, { relayFor })).status, 413);
  const failed = await handlePrompterCue(request({ token: targetToken, operation: 'clear' }), { relayFor, fetch: async (_url, init) => { assert.ok(init.signal); throw Error('network'); } });
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get('Cache-Control'), 'no-store');
});
test('clear requires the target to acknowledge cleared:true, not merely an HTTP success', async () => {
  const r = await handlePrompterCue(request({ token: targetToken, operation: 'clear' }), { relayFor, fetch: async () => Response.json({ result: { structuredContent: { used: [], skipped: [] } } }) });
  assert.equal(r.status, 502);
});

test('revoked Producer tokens cannot push or clear, and never reach upstream', async () => {
  let calls = 0;
  for (const operation of ['push', 'clear']) {
    const r = await handlePrompterCue(request({ token: targetToken, operation, ...(operation === 'push' ? { text: 'Cue' } : {}) }), {
      relayFor: () => ({ op: async () => ({ status: 'unauthorized' }) }),
      fetch: async () => { calls++; return Response.json({}); },
    });
    assert.equal(r.status, 401);
  }
  assert.equal(calls, 0);
});

test('Worker rejects both operations on a genuinely revoked relay token without forwarding', async () => {
  const { relayWith } = await import('./fakes.mjs');
  const { default: worker } = await import('../src/worker.mjs');
  const kit = relayWith({ t: Date.now() });
  const tab = await kit.tab(born);
  let upstream = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => { upstream++; return Response.json({ result: { structuredContent: { cleared: true, used: [], skipped: [] } } }); };
  try {
    const env = { RELAY: { idFromName: n => n, get: () => ({ op: m => kit.relay.op(m) }) } };
    assert.equal((await worker.fetch(request({ token: targetToken, operation: 'clear' }), env)).status, 200, 'the active page can clear');
    assert.equal(upstream, 1);
    upstream = 0;
    await kit.relay.webSocketMessage(tab, JSON.stringify({ type: 'revoke' }));
    assert.equal((await kit.relay.op({ op: 'auth', born })).status, 'unauthorized');
    for (const operation of ['push', 'clear']) {
      const r = await worker.fetch(request({ token: targetToken, operation, ...(operation === 'push' ? { text: 'Synthetic cue' } : {}) }), env);
      assert.equal(r.status, 401);
    }
    assert.equal(upstream, 0);
  } finally { globalThis.fetch = original; }
});

test('a token with no active Producer page cannot use the cue bridge', async () => {
  const { relayWith } = await import('./fakes.mjs');
  const { default: worker } = await import('../src/worker.mjs');
  const kit = relayWith({ t: Date.now() });
  let upstream = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => { upstream++; return Response.json({ result: { structuredContent: { cleared: true, used: [], skipped: [] } } }); };
  try {
    const env = { RELAY: { idFromName: n => n, get: () => ({ op: m => kit.relay.op(m) }) } };
    assert.equal((await worker.fetch(request({ token: targetToken, operation: 'clear' }), env)).status, 401);
    assert.equal(upstream, 0);
  } finally { globalThis.fetch = original; }
});

test('only the exact target no-tab rejection exposes a safe retry result', async () => {
  const noTab = 'The prompter is not open. Ask the person to open the prompter in the browser where they pressed Wait for MCP, and keep that tab open.';
  for (const [message, status] of [[noTab, 409], ['The prompter did not answer in time. Try again.', 502], [`${noTab} uncertain`, 502]]) {
    let calls = 0;
    const r = await handlePrompterCue(request({ token: targetToken, operation: 'push', text: 'Synthetic cue' }), { relayFor, fetch: async () => {
      calls++;
      return Response.json({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: message }] } });
    } });
    assert.equal(r.status, status);
    if (status === 409) assert.deepEqual(await r.json(), { ok: false, retry: 'no-tab' });
    assert.equal(calls, 1, 'bridge never repeats a request itself');
  }
});
test('Worker rejects push and clear after a connected page closes without revoking', async () => {
  const { relayWith } = await import('./fakes.mjs');
  const { default: worker } = await import('../src/worker.mjs');
  const kit = relayWith({ t: Date.now() });
  const tab = await kit.tab(born);
  let upstream = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    upstream++;
    return Response.json({ result: { structuredContent: { ...(JSON.parse(init.body).params.name === 'push_suggestions' ? { shown: true } : { cleared: true }), used: [], skipped: [] } } });
  };
  const env = { RELAY: { idFromName: n => n, get: () => ({ op: m => kit.relay.op(m) }) } };
  try {
    for (const operation of ['push', 'clear']) assert.equal((await worker.fetch(request({ token: targetToken, operation, ...(operation === 'push' ? { text: 'Active synthetic cue' } : {}) }), env)).status, 200);
    assert.equal(upstream, 2, 'active connected-page controls');
    await kit.relay.webSocketClose(tab, 1000, 'closed without revoke', true);
    assert.equal((await kit.relay.op({ op: 'auth', born })).status, 'ok', 'token is not revoked');
    upstream = 0;
    for (const operation of ['push', 'clear']) assert.equal((await worker.fetch(request({ token: targetToken, operation, ...(operation === 'push' ? { text: 'Closed synthetic cue' } : {}) }), env)).status, 401);
    assert.equal(upstream, 0, 'closed-page requests never reach Prompter');
  } finally { globalThis.fetch = original; }
});
