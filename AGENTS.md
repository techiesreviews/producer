# producer

A live host's private "producer" screen: a static page plus one Cloudflare Worker, no accounts, nothing stored, an agent relay like the Prompter's Wait for MCP. Public repo: https://github.com/techiesreviews/producer. Owner: Lex (non-technical; explain in plain words). Status: the page shell, the first-run setup screen (step 1 "Show type", a solo show first (TOOLS-336), then "I stream with", browser detection, the switched-off pattern), the Worker's agent relay, step 3 "AI agent" (Claude Code, Codex and T3 Code, the paste message and Connect with MCP, Test, Disconnect), "Guest agreed" (with a guest only), "Viewer chat" (direct read-only Restream sign-in, optional AI picks and the explicit own-agent alternative), the microphone, the speech model, speech to text in the browser, the browser's own speech service as a warned opt-in (computers only), the listening sign, the plan step "Show, points & plan" ("questions" with a guest) (pasted by hand, loaded by the agent with its load_show tool, or the built-in demo show with one click) and the run order with the show clock, the cues to the agent at pauses (with the speed measured) the Next question card ("Your next point" on a solo show, with the viewer chat under the run order and the agent's pick of a viewer question with Use), and End & report with the end report screen, Copy and Save report on `dev`, nothing deployed; the plan is in `docs/wayfinder/producer/`.

## Rules

- Agent Kit (the shared kit, `scripts/agents/kit`) for all coding: `kit doctor` first, then the commands that fit the work. Delegated work must carry this requirement.
- This repo is public. Never commit a key, token, password, private note or the Restream app secret (it lives only in Cloudflare). `test/repo-guard.test.mjs` checks the obvious cases; it does not replace care.
- Nothing is stored: no server-side storage of talk, chat or questions, and no logging of request bodies. `test/deploy-config.test.mjs`, `test/build.test.mjs` and `test/worker.test.mjs` guard this and the page policy: never weaken them. The outside HTTPS address the page may call is the Prompter's exact `https://prompter.techies.tools` in `connect-src` (its token route, for "Show questions on my Prompter too"; TOOLS-464, option a, Lex's choice); The only additional connection exception is the exact `wss://chat.api.restream.io/ws` receive-only chat endpoint (TOOLS-175). Nothing wider, no wildcard; `test/build.test.mjs` pins both.
- Build only what is asked. No feature and no screen until the mock-up has Lex's approval.
- Cloudflare free plan only. Do not deploy or change Cloudflare resources unless the lead says so. `wrangler.jsonc` and `.github/workflows/deploy-preview.yml` are written, not run: the Cloudflare token waits for TOOLS-144.
- Layout and checks: README, section "How it is built".
- Orbit board: follow the card standard (`orbit-card-standard.md` in the fleet repo) when you create or change a card. Only lead models write to the board.
- Design: the kit's house style (`docs/house-style.md` in the folder `scripts/agents/kit --home` prints). Anything a person sees shows its state on the control itself: no toasts, no explainers.
- Public status and plans stay plain English in `docs/wayfinder/producer/`.
- The producer's words are in `GLOSSARY.md` and its hard-to-reverse decisions in `docs/adr/`: use those words, and read the decisions before changing what they cover.

Kitchen rulebook: `scripts/agents/kit rulebook` (stations, who decides, builder and reviewer pins).
Agent commands: `scripts/agents/kit --help`; `scripts/agents/kit <command> --help` for one.

Review loop: `scripts/agents/kit rulebook`, section "Review loop" (3 fix rounds, 5 only for risk; stop when only nits are left; one reviewer; a findings ledger in the PR).

## Messages to Lex
<!-- messages-to-lex:start v2 -->
- Only what matters to him. Start with the question, or what he must do (test, do or answer).
- Number the choices. Add a recommendation when it fits.
- Short, plain, full sentences (he is not technical), under 120 words. He asks if he wants more context.
- Leave out internal process (review rounds, waivers, SHAs, file paths) unless he must act on it.
- Example: "Shall I remove the old export button? Both buttons do the same. I recommend removing it."
<!-- messages-to-lex:end -->
