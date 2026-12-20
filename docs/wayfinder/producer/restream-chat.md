# Direct Restream chat

TOOLS-175 adds direct receive-only chat beside the existing rundown. It does not require an AI agent.
The setup and live chat controls show connection state. A missing configuration is unavailable, rather than
pretending a host has signed in. The manual rundown and timer continue through a chat failure.

## Dedicated configuration

The lead must arrange a separate Producer Restream app. Select only `chat.read` in that app's developer
settings. Do not reuse Creator Studio or change its grant. A `scope` parameter on the login URL is not a
documented way to reduce its permissions. Producer also refuses token responses whose scope is not exactly `chat.read`.

The Worker expects these values in Cloudflare:

| Name | Value |
| --- | --- |
| `RESTREAM_CLIENT_ID` | The dedicated Producer app's client identifier |
| `RESTREAM_CLIENT_SECRET` | The dedicated app secret, installed as a Cloudflare secret |
| `RESTREAM_SCOPES` | Exactly `chat.read` |
| `RESTREAM_REDIRECT_URI` | Exactly this site's HTTPS origin plus `/auth/restream/callback` |

The live callback is `https://producer.techies.tools/auth/restream/callback`. A preview needs its own
exact registered callback and matching configuration. No credentials belong in the repository or browser code.
This change installs none and makes no Cloudflare or Restream account changes.

## What stays in memory

The browser generates a secret verifier and sends its SHA-256 challenge to the Worker. The Worker signs
a five-minute state with the dedicated app secret. The state binds the challenge, origin, expiry and nonce.
The popup's callback removes code and state from its address before sending them to its exact same-origin opener.
The opener checks popup identity, origin, state, expiry and single use before posting the code and verifier to the Worker.

The Worker validates the signature and verifier and consumes the nonce in memory. Restream consumes the code
once across Worker instances. OAuth requests have bounded bodies, fixed upstream destinations, a timeout and
a per-client in-memory rate limit. Errors never contain upstream responses. No request-body logging is added.

Token pairs live in the tab. Refresh replaces both tokens and the socket. Disconnect stops reconnects,
clears the tab's credentials and viewer data and asks Restream to revoke the pair. A delayed exchange or refresh
after disconnect is discarded and its new pair is revoked. A failed revocation is disclosed in the control's tooltip.
Reloading requires sign-in again. Failed reconnects and failed or cancelled sign-in retries retain the current
show's question ledger, including answered and skipped questions. Cancelling after popup approval, during the
exchange or before the first socket opens also keeps the ledger. The first socket opening establishes the session.
Explicit sign-out from that session clears the ledger, including during a later refresh or reconnect. A source reset
also clears it.
End & report stops the connection while retaining questions for the report. A temporary availability-probe
failure offers retry; an explicit missing-configuration response keeps sign-in unavailable.

The WebSocket accepts only documented public text events. It ignores unknown events, malformed payloads,
oversized messages, bots and private whispers. It displays text without markup and fetches no images.
Deduplication uses the source message identifier when supplied, otherwise source, connection, time, author and text.
Restream warns that `eventIdentifier` alone is not unique. Reconnect backs off from 1 to 30 seconds and stops
after six failed attempts. Missing heartbeats trigger reconnect after 60 seconds. Distinct message identifiers
remain distinct in the ledger even when author, text and timestamp match. On source changes, the agent's replay
matches the existing author, platform, time and text because its protocol has no source message ID. It uses the
first matching genuine row and retains the host's answer, skip, completion time and order. The first direct identity
can attach to an agent row; a second distinct direct identity creates a separate row. Each destination is tracked by
`connectionIdentifier`, with its current `connectionUuid`. A close removes only the matching current UUID.
Late closes for replaced connections are ignored. A valid replacement clears that destination's warning.

## AI consent and the alternative

AI picks starts off. When enabled with a connected agent, the existing relay supplies at most 20 open
questions as `viewerChat`, with a fresh consent session. The agent copies a known question into `post_chat`,
adds its reason as `pick` and copies the session into `chatSession`. It must not retrieve chat itself in this mode.
Producer rejects invented messages and replies from earlier consent sessions. Opt-out and disconnect clear picks.
Sharing can always be switched off while enabled, including when the agent goes quiet or a refreshed socket
is still connecting. Consent stays visibly on until
the host opts out or a disconnect ends it; temporary delivery availability cannot change that setting. Both MCP and the
copied-command polling path carry consented questions without waiting for speech. Tagged direct-chat replies
are rejected in the agent alternative. The host still presses Use. The transcript and ordinary prepared-question assistant retain their existing behavior.

Read through my agent is the explicit earlier alternative. It shares chat with that agent's provider and uses
the existing `read_chat` cue and `post_chat` tool. It starts only when the host chooses it. Direct chat remains
independent of an agent disconnect. A failed alternative keeps its reason and retry on the live control. An
explicit retry can wait for an agent that went quiet without showing it as connected. Setup keeps direct sign-in
usable without an agent; ending the alternative restores direct sign-in on both screens.
No new model subscription, AI service or external chat write is introduced.

## Evidence and remaining checks

`test/restream-oauth.test.mjs`, `test/restream-link.test.mjs`, `test/chat.test.mjs` and `test/mcp.test.mjs`
cover sign-in security, token rotation, cleanup, invalid events, reconnect and consent with synthetic fixtures.
`scripts/agents/kit specs restream` runs the actual page and callback document in Chromium on desktop and phone,
light and dark. It proves manual question use and timer operation with AI disconnected, then optional picks.
`kit shots --steps test/ux/restream.json --width 390,1280 --out <directory>` runs the same fixture and creates
real captures, contact sheets and measured layout findings for `kit ux`.

Load demo show includes generic simulated viewer messages. The control names the simulation. It never signs in.
After Start, more made-up viewers write during the first 45 seconds and the chat drops once for six seconds.
Clearing the demo chat stops the rest.
The demo has no episode, client payload or account details. Its simulated rows have separate identities and
are removed when either real source is chosen. Genuine show history is retained through that transition.

Fixtures are not authorized real accounts. Still required after configuration and independent review:
sign in and out with two authorized accounts, deliver one actual viewer message once, interrupt and recover
the live connection, check real token refresh and sign-out, and verify on the host's show computer.
Scripted speech tests use the existing supplied fixture. They do not prove a real microphone, OBS or agent's judgment.

Protocol references, checked 16 December 2026:
[app setup](https://developers.restream.io/guide/getting-started),
[login](https://developers.restream.io/authentication/authorize-dialog),
[exchange](https://developers.restream.io/authentication/code-exchange),
[refresh](https://developers.restream.io/authentication/refreshing-tokens),
[revocation](https://developers.restream.io/authentication/revoking-tokens),
[WebSocket](https://developers.restream.io/chat/getting-started),
[actions](https://developers.restream.io/chat/actions),
[connections](https://developers.restream.io/chat/connections) and
[events](https://developers.restream.io/chat/events).
