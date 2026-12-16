import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp, INSTRUCTIONS } from '../src/mcp.mjs';
import { connectMessage } from '../src/agent-message.mjs';
import { newToken } from '../src/token.mjs';
import { TOOL } from '../src/protocol.mjs';
import { createAgentLink } from '../src/agent-link.mjs';
import { fakeTimers, pageSockets, relayWith } from './fakes.mjs';

const open = { async limit() { return { success: true }; } };
async function call(name, args, result) {
  let received;
  const { token } = newToken();
  const response = await handleMcp(new Request('https://producer.test/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }), { limiter: open, guard: open, relayFor: () => ({ op: async message => { received = message; return { status: 'ok', result }; } }) });
  return { body: await response.json(), received };
}
const COACHING = { revision: 4, covered: [{ question: 2, line: 8 }], cue: null };
test('MCP carries explicit no-cue and evidence-based coverage in both answer paths', async () => {
  for (const name of [TOOL.wait, TOOL.suggest]) {
    const r = await call(name, { seq: 2, coaching: COACHING }, { idle: true, seq: 2, shown: 0 });
    assert.deepEqual(r.received.args.coaching, COACHING);
    assert.equal(r.received.args.seq, 2);
    assert.equal(r.body.result.isError, undefined);
  }
});
test('MCP context/cues preserve solo speech context; no obsolete send-no-suggestions instruction', async () => {
  const coaching = { revision: 4, recent: [{ line: 8, speaker: 'host', text: 'Synthetic speech' }], covered: [{ question: 2, evidence: 'Synthetic speech' }], excluded: [], part: 1, secondsLeft: 21, plan: { questions: [], parts: [] } };
  for (const name of [TOOL.context, TOOL.wait]) {
    const r = await call(name, {}, { solo: true, seq: 1, cue: 'pause', coaching });
    assert.deepEqual(r.body.result.structuredContent.coaching, coaching);
    assert.doesNotMatch(r.body.result.content[0].text, /send no suggestions|takes no suggestions/i);
  }
  assert.match(INSTRUCTIONS, /paraphrase/i);
  assert.match(INSTRUCTIONS, /browser owns/i);
  const copied = connectMessage({ origin: 'https://producer.test', token: 'fixture' });
  assert.match(copied, /browser owns/i);
  assert.match(copied, /cue.*null/i);
});
test('latest cue only: delayed answer cannot replace current, including coaching-only answers', async () => {
  const now = { t: Date.now() }; const kit = relayWith(now);
  const net = pageSockets(kit, () => ({ ok: true, born: now.t }));
  const link = createAgentLink({ net: { ...net, token: async () => Response.json(newToken(now.t)) }, now: () => now.t, timers: fakeTimers(now) });
  const answers = []; link.onSuggestions(a => answers.push(a));
  await link.connect();
  // Drive the real page-link call handler through its relay socket.
  const sock = net.sockets[0];
  const emit = message => sock.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  emit({ type: 'call', id: 'ctx', tool: TOOL.context, args: {} });
  link.send({ cue: 'pause', transcript: [], coaching: { revision: 3, recent: [{ line: 8, speaker: 'host', text: 'Original synthetic speech.' }] } });
  link.send({ cue: 'pause', transcript: [], coaching: { revision: 4, recent: [{ line: 8, speaker: 'host', text: 'Current synthetic speech.' }] } });
  emit({ type: 'call', id: 'old', tool: TOOL.wait, args: { seq: 1, coaching: { ...COACHING, revision: 3 } } });
  assert.equal(answers.length, 1);
  assert.equal(answers[0].coverageOnly, true);
  assert.equal(answers[0].requested.revision, 3);
  emit({ type: 'call', id: 'new', tool: TOOL.wait, args: { seq: 2, coaching: COACHING } });
  assert.equal(answers.length, 2);
  assert.deepEqual(answers[1].coaching, COACHING);
  assert.equal(answers[1].coverageOnly, undefined);
  link.disconnect();
});
test('coaching acknowledgment reports one accepted cue instead of the empty guest-suggestion count', async () => {
  const r = await call(TOOL.suggest, { seq: 2, coaching: COACHING }, { shown: 1 });
  assert.equal(r.body.result.structuredContent.shown, 1);
});
