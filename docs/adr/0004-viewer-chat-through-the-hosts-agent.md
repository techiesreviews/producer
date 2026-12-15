---
status: superseded by 0005-direct-restream-chat.md
---

# Viewer chat comes through the host's agent, not a Restream login

The first design had the host sign in to Restream on the producer page, through a Restream developer app whose secret lives in Cloudflare (TOOLS-153). On 2026-11-18 Lex chose temporary test links instead of a fixed address for now, and a Restream app login needs a fixed address, so the host's own agent reads the stream's chat through its own Restream connection and hands it to the producer screen.

Sources: TOOLS-336 (Lex, 2026-11-18), `docs/wayfinder/producer/research/TOOLS-153-restream-chat-login.md` (the earlier design), commits d78c2c6 and 83357a6.

## Consequences

- Viewer chat needs a connected agent with its own Restream connection; without one the Viewer chat step is switched off with the reason.
- Only Restream chat is read.
- The producer never holds a Restream sign-in or the Restream app secret.
