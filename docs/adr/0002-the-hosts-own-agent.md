---
status: accepted
---

# The host's own AI agent, not an AI built into the producer

The producer has no AI of its own. The host connects their own agent (Claude Code, Codex or T3 Code) over MCP, as the Prompter's "Wait for MCP" does: the agent waits on the relay for the next cue and answers with suggestions. Lex chose this order on 2026-11-09: the host's own agent first; a paid mode, with an API key and a spending cap of about 5 euros per stream, comes later and must fit the same design.

Sources: TOOLS-148 and TOOLS-151 (Lex's choices of 2026-11-09: suggestions at pauses at most about once a minute plus Suggest now and Slow down; all three agents from day one, with an agent that cannot keep up switched off with a tooltip; each suggestion with a few words why; a quiet thinking light while the next prepared question stays on screen), `docs/wayfinder/producer/research/TOOLS-151-agent-connection.md` and commit 262628e (the relay and agent tools, TOOLS-166).

## Consequences

- A web page cannot call an agent, so the agent calls the page: it waits on the relay for each cue, and the relay only passes calls through.
- The speed of a suggestion depends on the host's agent and its settings, not on us (measured in `docs/wayfinder/producer/cues.md`).
- The rules for when a cue goes never name how the agent is reached, so the later API key mode can take the same cues.
