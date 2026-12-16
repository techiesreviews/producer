// Local integration against the actual Prompter MCP, relay, tab link and suggestion queue.
// Transport and timers are controlled fixtures; no real service, microphone or physical-display claim.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { fakeCtx, settle } from '../fakes.mjs';
import { pairs } from '../runtime.mjs';
import { newToken } from '../../src/token.mjs';
import { createPrompterLink, PROMPTER_MESSAGES, PROMPTER_ORIGIN } from '../../src/prompter-link.mjs';
import { handlePrompterCue } from '../../src/prompter-api.mjs';
const root = process.env.KIT_PROMPTER_ROOT;
if (!root) throw Error('KIT_PROMPTER_ROOT required');
const targetImport = file => import(pathToFileURL(join(root, 'src', file)));
const { Relay } = await targetImport('relay.mjs');
const { handleMcp } = await targetImport('mcp.mjs');
const { newToken: targetToken } = await targetImport('token.mjs');
const { relayLink } = await targetImport('relay-link.mjs');
const { suggestionQueue } = await targetImport('suggestions.mjs');
const { memoryLimiter } = await targetImport('guard.mjs');
const { slidingWindow } = await targetImport('limiter.mjs');

const clock = { setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {} };
let clients = 0;
const realDateNow = Date.now;
export async function rig({ onTaps = () => {}, publication = () => () => {}, guest = false, beforeRequest = false, beforeReply = false, beforeSocket = false, initialSocket = false, reading = false, realLimits = false, initialDelayMs = 0, delayClear = false, requestMs = () => 0, responseMs = () => 0, beforeDelivery = async () => {}, afterDelivery = async () => {} } = {}) {
  const relay = new Relay(fakeCtx(), {});
  const { token, born } = targetToken();
  const producer = newToken();
  const queue = suggestionQueue();
  const otherQueue = suggestionQueue();
  const otherEvents = [];
  const events = [];
  let release, delayed = false;
  let rateNow = Date.now();
  const rateStart = rateNow;
  const client = `192.0.2.${++clients}`;
  // All real guards share the transport clock; no limiter or limit is replaced.
  if (realLimits) Date.now = () => rateNow;
  const statuses = [];
  const arrivals = [];
  const completed = [];
  const window = slidingWindow(undefined, () => rateNow);
  // Every case uses the actual target limits. The realLimits option also controls
  // Producer's clock and retry scheduling for the full-window stress cases.
  const guard = memoryLimiter(undefined, undefined, () => rateNow);
  const limiter = { limit: async () => window.hit() };
  let retryHook = () => {};
  let delayReturn = false, returnRelease, returnWaits = 0, returnHook = () => {};
  const projectionClock = realLimits ? { ...clock, setTimeout(fn, ms) {
    rateNow += ms;
    if (initialDelayMs && rateNow - rateStart >= initialDelayMs && release) { const go = release; release = null; go(); }
    retryHook();
    if (returnRelease && returnHook() !== false) { const go = returnRelease; returnRelease = null; go?.(); }
    return setTimeout(fn, 0);
  } } : clock;
  const pause = async () => { delayed = true; await new Promise(resolve => { release = resolve; }); };
  let didDelay = false;
  class Socket extends EventTarget {
    static OPEN = 1; static CLOSING = 2;
    constructor() {
      super(); this.readyState = 0;
      const returning = delayReturn; delayReturn = false;
      queueMicrotask(async () => {
        if (returning) await new Promise(resolve => { returnWaits++; returnRelease = resolve; });
        if (initialSocket && !didDelay) { didDelay = true; await pause(); }
        pairs.onCreate = server => {
          this.server = server;
          const close = server.close.bind(server);
          server.close = (code, reason) => {
            close(code, reason); this.readyState = 3;
            const event = new Event('close'); Object.assign(event, { code, reason });
            this.dispatchEvent(event);
          };
          const save = server.send.bind(server);
          server.send = text => {
            save(text);
            queueMicrotask(async () => {
              const message = JSON.parse(text);
              if (beforeSocket && !didDelay && message.type === 'call' && message.tool === (delayClear ? 'clear_suggestions' : 'push_suggestions')) { didDelay = true; await pause(); }
              this.dispatchEvent(new MessageEvent('message', { data: text }));
            });
          };
        };
        await relay.fetch(new Request('https://relay/tab', { headers: { Upgrade: 'websocket', 'X-Token-Born': String(born) } }));
        pairs.onCreate = undefined;
        this.readyState = 1; this.dispatchEvent(new Event('open'));
      });
    }
    send(text) { void relay.webSocketMessage(this.server, text); }
    close() { this.readyState = 3; }
  }
  let target, producerLink, stateListener = () => {};
  const win = { postMessage(message) { if (message.type === PROMPTER_MESSAGES.disconnect) target.disconnect(); } };
  target = relayLink({ WebSocket: Socket, clock, store: { get() {}, set() {}, del() {} }, url: 'wss://prompter.test/api/relay', tools: {
    push_suggestions({ items }) { events.push('push applied'); const taps = queue.push(items); if (reading && events.length === 1) queue.open(); return { result: { shown: queue.shown(), ...taps } }; },
    clear_suggestions() { events.push('clear applied'); return { result: queue.clear() }; },
  }, changed() { if (target) stateListener(target.state); if (target && producerLink) producerLink.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state: target.state } }); if (target?.state === 'off') { queue.clear(); events.push('disconnect cleared'); } } });
  target.adopt(token);
  for (let i = 0; i < 10; i++) await settle();
  const deliver = async (_token, cue) => {
      const response = await handlePrompterCue(new Request('https://producer.techies.tools/api/prompter-cue', { method: 'POST', headers: { Origin: 'https://producer.techies.tools', 'cf-connecting-ip': client, Authorization: `Bearer ${producer.token}` }, body: JSON.stringify({ token, operation: cue ? 'push' : 'clear', ...(cue ? { text: cue.text } : {}) }) }), { relayFor: () => ({ op: async () => ({ status: 'ok' }) }), fetch: async (url, init) => {
        if (beforeRequest && !didDelay && (delayClear ? !cue : cue)) { didDelay = true; await pause(); }
        await beforeDelivery(cue, statuses.length);
        rateNow += requestMs(statuses.length);
        arrivals.push(rateNow);
        const answer = await handleMcp(new Request(url, init), { guard, limiter, relayFor: () => ({ op: message => relay.op(message) }) });
        statuses.push(answer.status);
        await afterDelivery(cue, statuses.length - 1);
        if (beforeReply && !didDelay && (delayClear ? !cue : cue)) { didDelay = true; await pause(); }
        rateNow += responseMs(statuses.length - 1);
        completed.push(rateNow);
        return answer;
      } });
      const answer = await response.json();
      if (!response.ok && response.status !== 409) throw Error('unconfirmed');
      if (!cue) events.push('clear acknowledged');
      return answer;
    };
  const link = createPrompterLink({ net: { token: async () => Response.json({ token }), open: () => win, project: async (token, cue) => { const acknowledge = publication(cue); const result = await deliver(token, cue); if (result.ok) acknowledge(); return result; } }, onTaps, onChange() {}, timers: projectionClock, now: () => rateNow });
  const disconnect = link.disconnect;
  link.disconnect = () => { disconnect(); if (realLimits) Date.now = realDateNow; };
  link.setProjectionEnabled(!guest);
  producerLink = link;
  await link.prepare(); link.open(); link.heard({ origin: PROMPTER_ORIGIN, source: win, data: { type: PROMPTER_MESSAGES.link, state: initialSocket ? 'waiting' : 'on' } });
  const waitDelay = async () => { for (let i = 0; i < 100 && !delayed; i++) await settle(); assert.ok(delayed); };
  const other = relayLink({ WebSocket: Socket, clock, store: { get() {}, set() {}, del() {} }, url: 'wss://prompter.test/api/relay', tools: {
    push_suggestions({ items }) { otherEvents.push('push applied'); const taps = otherQueue.push(items); if (reading) otherQueue.open(); return { result: { shown: otherQueue.shown(), ...taps } }; },
    clear_suggestions() { otherEvents.push('clear applied'); return { result: otherQueue.clear() }; },
  }, changed() { if (other.state === 'off') { otherQueue.clear(); otherEvents.push('disconnect cleared'); } } });
  return { token, deliver, onState: fn => { stateListener = fn; }, link, queue, otherQueue, events, otherEvents, statuses, arrivals, completed, time: () => rateNow, start: rateStart, advance: ms => { rateNow += ms; }, waitDelay, release: () => release(), target,
    retryHook: fn => { retryHook = fn; },
    returnHook: fn => { returnHook = fn; },
    releaseReturn() { const go = returnRelease; returnRelease = null; go?.(); },
    async delayReturn() { if (!target.token) { target.useHere(); return; } const before = returnWaits; delayReturn = true; target.useHere(); assert.equal(target.state, 'waiting'); await Promise.resolve(); assert.equal(returnWaits, before + 1, 'the original socket entered the controlled return barrier'); },
    async agentPush(items) {
      const answer = await handleMcp(new Request(`${PROMPTER_ORIGIN}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'push_suggestions', arguments: { items } } }) }), { guard, limiter, relayFor: () => ({ op: message => relay.op(message) }) });
      assert.equal(answer.status, 200); return (await answer.json()).result.structuredContent;
    },
    async elsewhere() { other.adopt(token); for (let i = 0; i < 10; i++) await settle(); assert.equal(target.state, 'elsewhere'); },
    async returnHere() { target.useHere(); for (let i = 0; i < 10; i++) await settle(); },
    async returnOtherAfterRevoke() { if (other.token) other.useHere(); for (let i = 0; i < 10; i++) await settle(); assert.equal(other.state, 'off'); },
  };
}

