---
status: accepted
---

# Nothing about a show is stored

The producer hears a host's and a guest's voices and reads their viewers' chat, so it keeps none of it: no accounts, no database or file storage in the Worker, no request logs. The show plan, the transcript, the suggestions and the end report live only in the host's open page and disappear when it closes; the host keeps the end report by copying or saving it. The relay keeps only a short note per agent token (when it was made, when it ends, whether it was ended, which agent), under a scrambled form of the token, in the relay's own storage; an alarm erases that note just after the token runs out (8 hours at most).

Sources: the map's design rules (`docs/wayfinder/producer/README.md`, "Same shape as the Prompter … no accounts, nothing stored"), TOOLS-148, and the guard tests in `test/deploy-config.test.mjs` ("no KV, D1, R2 or any other place to keep text", "no request log in either Worker").

## Consequences

- A host cannot reopen a past show, sync it across computers, or pick up after a reload: anything that needs this would break the promise and must go back to Lex first.
- The repo is public, so it never holds a key, token or private note.
