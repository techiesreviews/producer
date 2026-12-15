import { test } from "node:test";
import assert from "node:assert/strict";
import { createRestreamAuth, RESTREAM_CALLBACK_SCRIPT } from "../src/restream-oauth.mjs";

const origin = "https://producer.techies.tools";
const env = { RESTREAM_CLIENT_ID: "fixture-client", RESTREAM_CLIENT_SECRET: "fixture-secret", RESTREAM_REDIRECT_URI: `${origin}/auth/restream/callback`, RESTREAM_SCOPES: "chat.read" };
const verifier = "a".repeat(64);
const challenge = async (v) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))).toString("base64url");
const tokens = (name = "one") => ({ access_token: `fixture-access-${name}`, refresh_token: `fixture-refresh-${name}`, expires_in: 3600, token_type: "Bearer", scope: "chat.read" });
const request = (path, body, headers = {}) => new Request(`${origin}/api/restream/${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
function fixture() {
  let time = 10_000;
  const calls = [];
  const auth = createRestreamAuth({ now: () => time, fetch: async (url, options) => {
    calls.push({ url, options });
    return url.endsWith("/revoke") ? new Response(null) : Response.json(tokens(calls.length));
  } });
  return { auth, calls, advance: (ms) => { time += ms; } };
}
const start = async (f, v = verifier) => (await f.auth(request("start", { challenge: await challenge(v) }), env)).json();

test("dedicated chat.read configuration is required; origins, methods and bounded input are enforced", async () => {
  const f = fixture();
  assert.equal((await f.auth(request("start", {}), {})).status, 503);
  assert.equal((await f.auth(request("start", {}), { ...env, RESTREAM_SCOPES: "chat.read chat.write" })).status, 503);
  assert.equal((await f.auth(request("start", {}, { Origin: "https://foreign.example" }), env)).status, 403);
  const noOrigin = request("start", {}); noOrigin.headers.delete("Origin");
  assert.equal((await f.auth(noOrigin, env)).status, 403);
  assert.equal((await f.auth(new Request(`${origin}/api/restream/start`), env)).status, 405);
  assert.equal((await f.auth(request("start", { padding: "x".repeat(9000) }), env)).status, 413);
  assert.equal(f.calls.length, 0);
});

test("state binds verifier, callback, expiry and one exchange; two sessions do not cross", async () => {
  const f = fixture();
  const a = await start(f);
  const b = await start(f, "b".repeat(64));
  const url = new URL(a.url);
  assert.equal(url.origin + url.pathname, "https://api.restream.io/login");
  assert.equal(url.searchParams.get("redirect_uri"), env.RESTREAM_REDIRECT_URI);
  assert.equal(url.searchParams.has("scope"), false, "permissions are configured on the dedicated app");
  assert.equal(url.searchParams.get("state"), a.state);
  assert.equal((await f.auth(request("exchange", { state: a.state, verifier: "b".repeat(64), code: "fixture-code" }), env)).status, 400);
  assert.equal(f.calls.length, 0);
  const response = await f.auth(request("exchange", { state: a.state, verifier, code: "fixture-code-a" }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const value = await response.json();
  assert.equal(value.accessToken, "fixture-access-1");
  assert.equal(f.calls[0].url, "https://api.restream.io/oauth/token");
  assert.equal(f.calls[0].options.redirect, "error");
  assert.equal(new URLSearchParams(f.calls[0].options.body).get("grant_type"), "authorization_code");
  assert.equal((await f.auth(request("exchange", { state: a.state, verifier, code: "fixture-code-a" }), env)).status, 400);
  assert.equal((await f.auth(request("exchange", { state: b.state, verifier: "b".repeat(64), code: "fixture-code-b" }), env)).status, 200);
  const expired = await start(f);
  f.advance(300_001);
  assert.equal((await f.auth(request("exchange", { state: expired.state, verifier, code: "fixture-expired" }), env)).status, 400);
  assert.equal(f.calls.length, 2);
});

test("refresh rotates both tokens; logout revokes pair; upstream errors and excess scopes never leak", async () => {
  const f = fixture();
  const refreshed = await f.auth(request("refresh", { refreshToken: "fixture-refresh-old" }), env);
  assert.equal((await refreshed.json()).refreshToken, "fixture-refresh-1");
  assert.equal(new URLSearchParams(f.calls[0].options.body).get("refresh_token"), "fixture-refresh-old");
  const logout = await f.auth(request("disconnect", { refreshToken: "fixture-refresh-1" }), env);
  assert.equal(logout.status, 200);
  assert.equal(f.calls[1].url, "https://api.restream.io/oauth/revoke");
  for (const result of [new Response("private upstream detail", { status: 400 }), Response.json({ ...tokens(), scope: "chat.read chat.write" })]) {
    const auth = createRestreamAuth({ fetch: async () => result });
    const reply = await auth(request("refresh", { refreshToken: "fixture-refresh" }), env);
    assert.ok(reply.status >= 400);
    assert.doesNotMatch(await reply.text(), /private|fixture-access|fixture-refresh|chat.write/);
  }
});

test("callback scrubs URL before messaging; carries no tokens, secret or storage", () => {
  assert.ok(RESTREAM_CALLBACK_SCRIPT.indexOf("replaceState") < RESTREAM_CALLBACK_SCRIPT.indexOf("postMessage"));
  assert.match(RESTREAM_CALLBACK_SCRIPT, /location.origin/);
  assert.doesNotMatch(RESTREAM_CALLBACK_SCRIPT, /localStorage|sessionStorage|access_token|client_secret|document.write|innerHTML/);
});

test("auth attempts are rate limited before any upstream call", async () => {
  const f = fixture();
  let last;
  for (let i = 0; i < 13; i++) last = await f.auth(request("start", { challenge: await challenge(verifier) }), env);
  assert.equal(last.status, 429);
});
