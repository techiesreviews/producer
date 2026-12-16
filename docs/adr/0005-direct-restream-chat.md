---
status: accepted
---

# Direct Restream chat with optional AI picks

TOOLS-175 resumes the original direct-sign-in plan now that Producer has a stable address.
It supersedes ADR 0004's temporary requirement to read all viewer chat through the host's agent.
The host can receive messages, identify questions and press Use without an AI connection.

Producer requires a dedicated Restream app with only `chat.read`. An existing app with broader permissions
must not be reused. Restream documents app permissions in its developer settings, not request-time downscoping.
The expected live callback is `https://producer.techies.tools/auth/restream/callback`.

The Worker exchanges and refreshes tokens using its Cloudflare secret. The browser keeps token pairs and
the sign-in verifier only in memory. The callback scrubs its query before messaging the opener.
The browser verifies the origin, popup identity, state and expiry and consumes the pending attempt once.
The Worker verifies a signed state bound to the browser's secret verifier and exact callback origin.
An in-memory replay guard supplements Restream's single-use authorization code.
No show content or credentials enter server storage, browser storage or logs.

The page's connection policy adds only `wss://chat.api.restream.io/ws`. Chat travels from Restream to the page.
The page sends no replies or writes. The Worker calls only the fixed OAuth token and revocation endpoints.

AI picks starts off. Consent allows the connected agent to see open viewer questions and pick a known message.
Each consent session has a new identifier. Opt-out, chat disconnect and agent disconnect reject old picks.
The explicit agent alternative remains available and retains the existing provider-independent relay.

Sources: TOOLS-175's supplied card and current authorization, and the official Restream
[login](https://developers.restream.io/authentication/authorize-dialog),
[token](https://developers.restream.io/authentication/code-exchange),
[refresh](https://developers.restream.io/authentication/refreshing-tokens) and
[chat](https://developers.restream.io/chat/getting-started) documentation, checked 16 December 2026.

No credentials were installed or real account grants changed for this implementation.
Two authorized accounts, actual live delivery and real sign-out still require verification.
