// A fixed Prompter push/clear bridge. The browser owns ordering and holds both short-lived tokens.
// Tokens and cues pass through memory only. There are no arbitrary targets, tools, logs or stored bodies.
import { CALL_STATUS } from './protocol.mjs';
import { bearer } from './token.mjs';
import { clientOf, memoryLimiter } from './limiter.mjs';
import { PROMPTER_ORIGIN, prompterToken } from './prompter-link.mjs';
const cueGuard = memoryLimiter(60);
// Exact rejection from the fixed target's MCP callTab(no-tab). No delivery was attempted.
const PROMPTER_NO_TAB = 'The prompter is not open. Ask the person to open the prompter in the browser where they pressed Wait for MCP, and keep that tab open.';
const cueReply = (body, status) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
async function boundedCueBody(stream, max) {
  const reader = stream?.getReader();
  if (!reader) throw Error('body');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); throw Error('large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function handlePrompterCue(request, { fetch: send = globalThis.fetch, relayFor } = {}) {
  if (request.method !== 'POST') return cueReply({ error: 'Method not allowed' }, 405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return cueReply({ error: 'Forbidden' }, 403);
  const auth = bearer(request.headers.get('Authorization'));
  if (!auth || !relayFor) return cueReply({ error: 'Unauthorized' }, 401);
  if (!(await cueGuard.limit({ key: clientOf(request) })).success) return cueReply({ error: 'Too many requests' }, 429);
  try {
    if ((await relayFor(auth.token).op({ op: 'auth', born: auth.born, requireTab: true })).status !== CALL_STATUS.ok) return cueReply({ error: 'Unauthorized' }, 401);
  } catch { return cueReply({ error: 'Unauthorized' }, 401); }
  let body;
  try { body = await boundedCueBody(request.body, 4096); } catch (e) { return cueReply({ error: 'Invalid cue' }, e.message === 'large' ? 413 : 400); }
  if (!body || Object.keys(body).some(k => !['token', 'operation', 'text'].includes(k)) || !prompterToken(body.token) || !['push', 'clear'].includes(body.operation) || (body.operation === 'push' && (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 160)) || (body.operation === 'clear' && body.text !== undefined)) return cueReply({ error: 'Invalid cue' }, 400);
  const push = body.operation === 'push';
  try {
    // This compatibility date supports manual redirects. Reject their non-OK status below without following them.
    const result = await send(`${PROMPTER_ORIGIN}/mcp`, { method: 'POST', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12_000), headers: { Authorization: `Bearer ${body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: push ? 'push_suggestions' : 'clear_suggestions', arguments: push ? { items: [{ kind: 'point', text: body.text.trim() }] } : {} } }) });
    const answer = await boundedCueBody(result.body, 32_768);
    const data = answer?.result?.structuredContent;
    if (result.ok && answer?.jsonrpc === '2.0' && answer.id === 1 && !answer.error && answer.result?.isError === true && !data && answer.result.content?.length === 1 && answer.result.content[0]?.type === 'text' && answer.result.content[0].text === PROMPTER_NO_TAB) return cueReply({ ok: false, retry: CALL_STATUS.noTab }, 409);
    if (!result.ok || answer.error || answer.result?.isError || !data || !Array.isArray(data.used) || !Array.isArray(data.skipped) || (push ? typeof data.shown !== 'boolean' : data.cleared !== true)) throw Error('target');
    const taps = values => values.slice(0, 50).filter(v => typeof v?.text === 'string').map(v => ({ text: v.text.slice(0, 300) }));
    return cueReply({ ok: true, used: taps(data.used), skipped: taps(data.skipped) }, 200);
  } catch { return cueReply({ error: 'Prompter cue not confirmed' }, 502); }
}
