// Cloudflare Worker: serves the one static page from ./dist (the ASSETS binding) and answers /mcp and /api/*.
// Only the MCP routes (/mcp and /mcp/<tool>) use the MCP_LIMITER Durable Object; they, /api/relay and /api/prompter-cue authentication reach a RELAY object. It logs nothing,
// keeps nothing and reads only capped MCP and Prompter cue bodies: the page itself accepts GET and HEAD only.
import { clientOf, durableLimiter, memoryLimiter } from "./limiter.mjs";
import { handlePrompterCue } from "./prompter-api.mjs";
import { handleMcp } from "./mcp.mjs";
import { newPairCode, PAIR_CLOSE, PAIR_PROTOCOL, PAIR_SIDE, readPairProtocols } from "./pair-protocol.mjs";
import { pairRoomName } from "./pair-room.mjs";
import { RELAY_CLOSE, RELAY_PROTOCOL, RELAY_TOKEN_PREFIX } from "./protocol.mjs";
import { checkToken, newToken, relayName, TOKEN_RE } from "./token.mjs";
import { createRestreamAuth, restreamCallback } from "./restream-oauth.mjs";

export { McpLimiter } from "./limiter.mjs";
export { Relay } from "./relay.mjs";

// Per-instance guards for the page's own calls (in memory, keyed by client as limiter.mjs groups it, never stored).
// The page asks for a token when the host presses Copy connect message or Connect with MCP, and reconnects its relay
// with backoff (1, 2, 4 … 30 s), so a host never comes near these; a script that mints tokens or opens relays does.
const tokenGuard = memoryLimiter(10);
const relayGuard = memoryLimiter(20);
// A tablet's typed code: ten tries a minute in this instance, and 60 a minute (10 in ten seconds) across all of them
// through the limiter object. With 600 million codes that live ten minutes, guessing one is hopeless.
const pairCodeGuard = memoryLimiter(10);
const pairGuard = memoryLimiter(30);
const restreamAuth = createRestreamAuth();

const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const reply = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { ...noStore, ...extra } });
const foreign = (request, url) => {
  const origin = request.headers.get("Origin");
  return origin && origin !== url.origin;
};
async function limited(guard, request) {
  const verdict = await guard.limit({ key: clientOf(request) });
  return verdict.success ? null : reply({ error: "Too many requests" }, 429, { "Retry-After": "60" });
}

// A socket that is closed at once, so the page hears why (RELAY_CLOSE.ended makes it forget the token). No relay object is touched.
function closedSocket(code, reason, protocol = RELAY_PROTOCOL) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": protocol } });
}

async function relayStub(env, token) {
  return env.RELAY.get(env.RELAY.idFromName(await relayName(token)));
}

/** /api/pair: a computer starts or rejoins its room, a tablet joins with a code or rejoins (src/pair-room.mjs). */
async function pairSocket(request, env, url) {
  if (request.headers.get("Upgrade") !== "websocket") return reply({ error: "Expected a WebSocket" }, 426);
  // A page always names its origin on a socket; anything else is not this site's page.
  if (request.headers.get("Origin") !== url.origin) return reply({ error: "Forbidden" }, 403);
  const asked = readPairProtocols(request.headers.get("Sec-WebSocket-Protocol"));
  if (!asked) return reply({ error: "Unauthorized" }, 401);
  const key = `pair|${clientOf(request)}`;
  const types = asked.side === PAIR_SIDE.tablet && !asked.ticket; // only a typed code can be guessed
  const guards = types ? [pairCodeGuard, ...(env.MCP_LIMITER ? [durableLimiter(env.MCP_LIMITER)] : [])] : [pairGuard];
  for (const guard of guards) if (!(await guard.limit({ key })).success) return closedSocket(PAIR_CLOSE.tries, "Too many tries", PAIR_PROTOCOL);
  const enter = async (room) => env.RELAY.get(env.RELAY.idFromName(await pairRoomName(room.code))).fetch("https://relay/pair", { headers: { Upgrade: "websocket", "X-Pair": JSON.stringify(room) } });
  if (asked.code) return enter(asked);
  // A new code; one that is in use (409) is drawn again.
  let response;
  for (let i = 0; i < 4; i++) {
    response = await enter({ side: asked.side, code: newPairCode() });
    if (response.status !== 409) break;
  }
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === "/auth/restream/callback") return restreamCallback(request);
    if (pathname.startsWith("/api/restream/")) return restreamAuth(request, env);
    // /mcp is the MCP server; /mcp/<tool> is its short route for an agent that runs curl (card 186).
    if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
      const tool = pathname === "/mcp" || pathname === "/mcp/" ? undefined : pathname.slice("/mcp/".length);
      const stubs = new Map();
      const relayFor = (token) => ({
        async op(message) {
          if (!stubs.has(token)) stubs.set(token, await relayStub(env, token));
          return stubs.get(token).op(message);
        },
      });
      return handleMcp(request, { limiter: env.MCP_LIMITER && durableLimiter(env.MCP_LIMITER), relayFor, tool });
    }
    if (pathname === "/api/prompter-cue") return handlePrompterCue(request, { relayFor: token => ({ op: async message => (await relayStub(env, token)).op(message) }) });
    if (pathname === "/api/agent-token") {
      // A new agent token with the Worker's own time inside (see token.mjs). It touches no relay object.
      if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405, { Allow: "POST" });
      if (foreign(request, url)) return reply({ error: "Forbidden" }, 403);
      const refused = await limited(tokenGuard, request);
      if (refused) return refused;
      const { token, born } = newToken();
      return reply({ token, createdAt: born });
    }
    if (pathname === "/api/pair") return pairSocket(request, env, url);
    if (pathname === "/api/relay") {
      if (request.headers.get("Upgrade") !== "websocket") return reply({ error: "Expected a WebSocket" }, 426);
      if (foreign(request, url)) return reply({ error: "Forbidden" }, 403);
      const refused = await limited(relayGuard, request);
      if (refused) return refused;
      // The token travels as a subprotocol, never in the address: relayProtocols(token) of protocol.mjs.
      const protocols = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((p) => p.trim());
      const token = protocols.find((p) => p.startsWith(RELAY_TOKEN_PREFIX))?.slice(RELAY_TOKEN_PREFIX.length) ?? "";
      if (!protocols.includes(RELAY_PROTOCOL) || !TOKEN_RE.test(token)) return reply({ error: "Unauthorized" }, 401);
      // Past its time (or from the future): refused here, before any relay object is touched.
      const t = checkToken(token);
      if (!t.ok) return closedSocket(RELAY_CLOSE.ended, t.reason);
      const stub = await relayStub(env, token);
      return stub.fetch("https://relay/tab", { headers: { Upgrade: "websocket", "X-Token-Born": String(t.born) } });
    }
    if (pathname.startsWith("/api/")) return reply({ error: "Not found" }, 404);
    // The page: GET and HEAD only, refused before anything is read.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
    }
    return env.ASSETS.fetch(request);
  },
};
