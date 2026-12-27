// Test helper (not a test file): the real Worker with real pairing rooms in memory, and sockets into it. open(protocols,
// { message, close }) connects as a page would and returns { send, close }; drop() cuts it as a lost network does.
import { fakeCtx, Relay } from "./fakes.mjs";
import { pairs } from "./runtime.mjs";

const { default: worker } = await import("../src/worker.mjs");
const SITE = "https://producer.techies.tools";

// The stand-in runtime tells of one new socket at a time, so sockets are opened one after another.
let turn = Promise.resolve();

export function pairSite({ now = { t: Date.now() }, ip = "203.0.113.90" } = {}) {
  const rooms = new Map();
  // A socket can send or close as soon as it opens. Drain that work too.
  const pending = [];
  const track = (operation) => { pending.push(operation); };
  async function flush() {
    while (pending.length) await Promise.all(pending.splice(0));
  }
  const env = { ASSETS: { fetch: async () => new Response("page") }, RELAY: {
    idFromName: (name) => name,
    get(name) {
      if (!rooms.has(name)) {
        const ctx = fakeCtx();
        const relay = new Relay(ctx, {});
        relay.now = () => now.t;
        rooms.set(name, { ctx, relay });
      }
      return { fetch: (url, init) => { const room = rooms.get(name); return room.relay.fetch(new Request(url, init)).then((r) => Object.assign(r, { room })); } };
    },
  } };
  const open = (...args) => (turn = turn.catch(() => {}).then(() => openNow(...args))); // a failed one was the last caller's
  async function openNow(protocols, { message = () => {}, close = () => {} } = {}) {
    let server;
    pairs.onCreate = (ws) => {
      server = ws;
      const [send, shut] = [ws.send.bind(ws), ws.close.bind(ws)];
      ws.send = (text) => { send(text); queueMicrotask(() => message(text)); };
      ws.close = (code = 1000, reason = "") => { if (ws.closed) return; shut(code, reason); queueMicrotask(() => close(code)); };
    };
    let response;
    try {
      response = await worker.fetch(new Request(`${SITE}/api/pair`, { headers: { Upgrade: "websocket", Origin: SITE, "cf-connecting-ip": ip, "Sec-WebSocket-Protocol": protocols.join(", ") } }), env);
    } finally { pairs.onCreate = undefined; }
    const { room } = response;
    const gone = (code) => { if (server.closed) return; server.closed = true; return room?.relay.webSocketClose(server, code); };
    return {
      status: response.status,
      send: (text) => (text === '{"type":"ping"}' ? message('{"type":"pong"}') : room?.relay.webSocketMessage(server, text)),
      close: () => gone(1000),
      drop: () => { const closed = gone(1006); close(1006); return closed; },
    };
  }
  return { now, open, track, flush, stored: () => [...rooms.values()].map(({ ctx }) => Object.fromEntries(ctx.storage.data)) };
}

/** A browser WebSocket's shape over open(), for src/pair-link.mjs in Node. */
export function nodeSockets(site) {
  const made = [];
  return { made, socket(protocols) {
    const ws = Object.assign(new EventTarget(), { readyState: 0, protocols });
    const ready = site.open(protocols, {
      message: (data) => { if (ws.readyState < 2) ws.dispatchEvent(new MessageEvent("message", { data })); },
      close: (code) => { if (ws.readyState === 3) return; ws.readyState = 3; ws.dispatchEvent(Object.assign(new Event("close"), { code })); },
    }).then((line) => { ws.line = line; if (ws.readyState === 0) { ws.readyState = 1; ws.dispatchEvent(new Event("open")); } return line; });
    site.track(ready);
    ws.send = (text) => site.track(ready.then((line) => line.send(text)));
    ws.close = () => { if (ws.readyState === 3) return; ws.readyState = 3; site.track(ready.then((line) => line.close())); };
    ws.drop = () => ready.then((line) => line.drop());
    made.push(ws);
    return ws;
  } };
}
