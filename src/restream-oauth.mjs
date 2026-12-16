// Dedicated chat.read app only. Credentials and show data are never persisted or logged.
import { clientOf, memoryLimiter } from "./limiter.mjs";

const RS_STATE_MS = 300_000;
const rsEncode = (value) => btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const rsBytes = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const rsText = (text) => new TextEncoder().encode(text);
const rsString = (v, max = 2048) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\s\x00-\x1f\x7f]/.test(v);
const rsReply = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", ...extra } });

// Read a bounded stream, rather than trusting Content-Length or buffering a whole response first.
async function rsJson(stream, cap = 8192) {
  if (!stream) throw Error("input");
  const reader = stream.getReader();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) { await reader.cancel(); throw Error("large"); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally { reader.releaseLock(); }
}

function rsConfigured(env, origin) {
  return rsString(env.RESTREAM_CLIENT_ID, 256) && rsString(env.RESTREAM_CLIENT_SECRET, 1024)
    && env.RESTREAM_SCOPES === "chat.read" && origin.startsWith("https://")
    && env.RESTREAM_REDIRECT_URI === `${origin}/auth/restream/callback`;
}

export const RESTREAM_CALLBACK_SCRIPT = `(() => {
  const query = new URLSearchParams(location.search);
  history.replaceState(null, "", location.pathname);
  const code = query.get("code") || "";
  const state = query.get("state") || "";
  if (window.opener && code.length <= 2048 && state.length <= 2048) {
    window.opener.postMessage({ type: "producer-restream", code, state }, location.origin);
    window.close();
  }
})();`;

/** Fixed callback document. Query values never enter markup; its only script scrubs them before messaging the opener. */
export async function restreamCallback(request) {
  if (request.method !== "GET") return rsReply({ error: "Method not allowed" }, 405, { Allow: "GET" });
  const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", rsText(RESTREAM_CALLBACK_SCRIPT)))));
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Restream sign-in</title><p>Return to Producer.</p><script>${RESTREAM_CALLBACK_SCRIPT}</script>`, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` },
  });
}

/** Injectable upstream and clock for synthetic fixtures. Only fixed token/revoke endpoints can be called. */
export function createRestreamAuth({ fetch: upstream = globalThis.fetch, now = () => Date.now() } = {}) {
  const guard = memoryLimiter(12);
  // An extra per-isolate replay guard. The provider also consumes authorization codes once across isolates.
  // Only random challenge hashes and expiration times live here, never codes, credentials or show data.
  const consumed = new Map();
  async function key(env) { return crypto.subtle.importKey("raw", rsText(env.RESTREAM_CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }
  async function token(env, fields) {
    const response = await upstream("https://api.restream.io/oauth/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Basic ${btoa(`${env.RESTREAM_CLIENT_ID}:${env.RESTREAM_CLIENT_SECRET}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });
    if (!response.ok) { await response.body?.cancel(); throw Error("upstream"); }
    const data = await rsJson(response.body, 16_384);
    if (data.scope !== "chat.read" || data.token_type?.toLowerCase() !== "bearer" || !rsString(data.access_token) || !rsString(data.refresh_token)
      || !Number.isFinite(data.expires_in) || data.expires_in < 60 || data.expires_in > 86_400) throw Error("upstream");
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in };
  }
  return async function handle(request, env) {
    const url = new URL(request.url), action = url.pathname.slice("/api/restream/".length);
    if (action === "configuration" && request.method === "GET") return rsReply({ available: Boolean(rsConfigured(env, url.origin)) });
    if (!["start", "exchange", "refresh", "disconnect"].includes(action)) return rsReply({ error: "Not found" }, 404);
    if (request.method !== "POST") return rsReply({ error: "Method not allowed" }, 405, { Allow: "POST" });
    if (request.headers.get("Origin") !== url.origin) return rsReply({ error: "Forbidden" }, 403);
    const verdict = await guard.limit({ key: clientOf(request) });
    if (!verdict.success) return rsReply({ error: "Too many requests" }, 429, { "Retry-After": "60" });
    if (!rsConfigured(env, url.origin)) return rsReply({ error: "Restream sign-in is not available on this address yet." }, 503);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return rsReply({ error: "Expected JSON" }, 415);
    let data;
    try { data = await rsJson(request.body); } catch (error) { return rsReply({ error: "Invalid request" }, error.message === "large" ? 413 : 400); }
    if (!data || typeof data !== "object" || Array.isArray(data)) return rsReply({ error: "Invalid request" }, 400);
    try {
      if (action === "start") {
        if (!/^[\w-]{43}$/.test(data.challenge ?? "")) return rsReply({ error: "Invalid sign-in request" }, 400);
        const payload = rsEncode(rsText(JSON.stringify({ challenge: data.challenge, origin: url.origin, expires: now() + RS_STATE_MS, nonce: crypto.randomUUID() })));
        const signature = rsEncode(await crypto.subtle.sign("HMAC", await key(env), rsText(payload)));
        const state = `${payload}.${signature}`;
        const login = new URL("https://api.restream.io/login");
        login.search = new URLSearchParams({ response_type: "code", client_id: env.RESTREAM_CLIENT_ID, redirect_uri: env.RESTREAM_REDIRECT_URI, state }).toString();
        return rsReply({ state, url: login.href });
      }
      if (action === "exchange") {
        if (!rsString(data.state) || !/^[a-f0-9]{64}$/.test(data.verifier ?? "") || !rsString(data.code)) return rsReply({ error: "Sign-in expired or did not match. Try again." }, 400);
        const [payload, signature, extra] = data.state.split(".");
        if (!payload || !signature || extra || !await crypto.subtle.verify("HMAC", await key(env), rsBytes(signature), rsText(payload))) throw Error("state");
        const state = JSON.parse(new TextDecoder().decode(rsBytes(payload)));
        const challenge = rsEncode(await crypto.subtle.digest("SHA-256", rsText(data.verifier)));
        if (state.origin !== url.origin || state.challenge !== challenge || !Number.isFinite(state.expires) || state.expires <= now() || state.expires > now() + RS_STATE_MS) throw Error("state");
        for (const [id, expires] of consumed) if (expires <= now()) consumed.delete(id);
        if (consumed.has(state.nonce) || consumed.size >= 4096) throw Error("state");
        consumed.set(state.nonce, state.expires);
        return rsReply(await token(env, { grant_type: "authorization_code", redirect_uri: env.RESTREAM_REDIRECT_URI, code: data.code }));
      }
      if (!rsString(data.refreshToken)) return rsReply({ error: "Invalid session" }, 400);
      if (action === "refresh") return rsReply(await token(env, { grant_type: "refresh_token", refresh_token: data.refreshToken }));
      const response = await upstream("https://api.restream.io/oauth/revoke", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token: data.refreshToken, token_type_hint: "refresh_token" }).toString(),
      });
      await response.body?.cancel();
      if (!response.ok) throw Error("upstream");
      return rsReply({ disconnected: true });
    } catch (error) {
      return rsReply({ error: error.message === "state" ? "Sign-in expired or did not match. Try again." : "Restream could not complete this request. Try signing in again." }, error.message === "state" ? 400 : 502);
    }
  };
}
