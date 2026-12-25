# Producer

A private screen for a live host: a helper beside a live stream or podcast that suggests the next question, keeps the run order on time and shows viewer questions.

- Public and free to use. Each host brings their own setup (their own stream, their own AI assistant).
- It runs in the browser, with one small Cloudflare Worker behind it. No accounts.
- Nothing is stored. Not the talk, not the chat, not the questions. Show content goes to the host's own agent when connected and, with "Show questions on my Prompter too" on, to the host's own Prompter tab. Direct viewer chat comes from Restream after sign-in. AI picks shares viewer questions only after consent. One warned opt-in sends the microphone's sound to the browser maker (see Privacy).
- It is a private screen for the host. It is never shown on stream.
- The host's own AI assistant connects through MCP, the same way the Prompter's "Wait for MCP" works.
- Sister project: the [Prompter](https://github.com/techiesreviews/prompter).
- Status: on `dev`: the top bar (name, Private chip), the shared tooltip and the first-run setup screen with its "I stream with" step and the browser it detects, in the Techies light and dark theme, the Worker's agent relay (`/mcp`, its short route `/mcp/<tool>`, `/api/agent-token`, `/api/relay`; see [the relay](docs/wayfinder/producer/agent-relay.md)), and the "AI agent" step: a pick of Claude Code, Codex or T3 Code (T3 Code is labelled slower; the API key stays off), two ways to connect (Copy connect message, a message with one short ready-made curl command for the agent, labelled slower, and Connect with MCP, one line for Claude Code or Codex, labelled recommended; T3 Code has no MCP line; see [the ways](docs/wayfinder/producer/agent-ways.md)), the button's waiting and connected states, Test (the seconds of one sample answer) and Disconnect; then "Guest agreed", the microphone with a level meter and the speech model, speech to text inside the browser (or, as an opt-in warned that the audio goes to Google, the browser's own speech service), and the live screen frame with the listening sign and Stop; the plan step "Show, questions & plan" ("Show, points & plan" on a solo show; the plan pasted by hand, see below) and, on the producer screen, the run order with the show clock (Start, Next part, time left, ahead or behind plan). The Sound step also shares the studio's browser tab with sound (Chrome and Edge on a computer; elsewhere and with OBS the button is switched off with the reason), kept apart from the microphone and labelled host and guest. And the cues: at a pause the page hands the connected agent what was heard since the last cue and keeps the agent's answer in memory (see [the cues](docs/wayfinder/producer/cues.md); measured with Claude Code: Connect with MCP meets the speed target, the copied message misses it). And on the producer screen, the Next question card: the next prepared question from the start, the agent's answer with a few words why and two to swap in, Asked and Skip, Suggest now with its state on the button, Slow down and a quiet thinking light. And the solo show (TOOLS-336), the default: setup step 1 "Show type" (Solo show or With a guest; a solo show has no guest step and no guest tab, and the list is the host's points), the "Viewer chat" step, with direct read-only Restream sign-in and an explicit own-agent alternative (see "The viewer chat" below), and on the producer screen "Live cue" quiet by default, Used and Dismiss for a contextual cue, and "Your point" with Said and Skip for a point chosen in search, the viewer chat under the run order with Use, Answered and Skip on each question, the agent's pick of a viewer question that fits what comes next (on the card, with Use), and an end report with the viewer questions answered and not answered and the points not said. Nothing is deployed; a temporary https link for testing comes from `npm run qa:tunnel` (see below).
- The design and the research are in [docs/wayfinder/producer](docs/wayfinder/producer/README.md).
- This repo is public: it never holds keys, tokens or private notes.

Solo coaching stays quiet by default: the card shows only a useful follow-up, missed detail or timing cue grounded in speech received by the host's agent. The prepared outline remains on the Prompter. Search still selects points manually. See [quiet solo coaching](docs/wayfinder/producer/coaching.md) for the contract, synthetic rehearsal and remaining real-show checks. Guest shows keep their question card.

## Privacy: what is kept, and where

The short version for hosts, what is stored and never stored, and the proof for each rule are in [docs/privacy.md](docs/privacy.md).

- By default the sound never leaves the computer. The microphone, and the studio tab's sound if the host shares it, are on from the Sound step, for the level meters only; they are turned into text (inside the browser) only after "Open producer screen", and the listening sign shows while that happens. It is never recorded or sent. Stop ends the microphone and the shared tab at once. The page never plays a sound.
- One exception, and only if the host picks it: the speech step's second way, "Browser service · audio goes to Google". It is the browser's own speech service (the Web Speech API), and the browser sends the microphone's sound to the company behind it to turn it into text.
- The choice carries that warning on itself, and the listening sign reads "browser service" while it is used. This page sends nothing itself and stores nothing of it; what the company keeps is its own policy, not ours.
- On a computer Chrome sends the sound to Google, Edge to Microsoft and Safari to Apple, and the choice names the right one; on a phone or tablet the choice is switched off (the service is offered on computers only; a tablet that asks for the desktop site can look like a computer, so there it may still be offered). Where the company is not known it says "audio leaves this computer". A browser that calls itself Chrome, such as Brave, is named Google even if its own service cannot be reached; it then says so on the choice.
- The browser service hears only the host's microphone. The guest's tab sound is never sent to it, because the guest agreed to being turned into text on this computer, so the tab-sound button is switched off while it is picked.
- Without headphones the host's microphone also picks up the guest from the speakers, and then the guest's voice goes to the company too. The choice's tooltip says so for a guest who said yes or no. Wear headphones, or ask the guest first.
- Picking "On this computer" again, or pressing Stop, ends it at once. Firefox has no such service, so there the choice is switched off too.
- What was heard stays in the page's memory as text, and is gone when the tab closes. While an agent is connected, the page hands it the text heard since the last cue, at a pause or when asked (see [the cues](docs/wayfinder/producer/cues.md)); it goes through this site's relay to the host's own agent and is not kept on the way.
- "Show questions on my Prompter too" is on by default. Then the connect click asks the [Prompter](https://prompter.techies.tools) for its own short-lived token (the outside HTTPS address used for the Prompter), hands it to the host's agent in the copied line or message and to the Prompter tab it opens by a window message, never in an address. The agent's suggestions then go through the Prompter's own relay to the host's Prompter tab; nothing is stored there either, and the Prompter drops the token after 8 hours. Turning the switch off before connecting keeps everything here.
- A paired tablet gets what the producer screen shows (the card, the run order, the clock and the listening sign), and sends back which button was touched. Both pass through the memory of this site's server. It stores two times and two scrambled keys per pairing, never the code or a word from the show, and erases them on Disconnect. A code works once and for ten minutes. The viewer chat does not go to the tablet, except a viewer question that is on the card or offered under it.
- The browser keeps the speech model (Moonshine base and its engine, about 81 MB) in this site's storage, so it downloads once from this site; the engine's small scripts (about 0.7 MB) load like any page script. Clearing the site's data in the browser removes it. Nothing else is stored in the browser.
- The show plan (show name, guest, questions, run order) stays in the page's memory only. It is never stored; it goes only to the host's connected agent when the agent asks for it (and the guest's name and the current part with each cue). It is gone when the tab closes.
- Direct viewer chat comes from Restream after sign-in and stays in the tab unless AI picks is turned on. The explicit agent fallback reads chat through the host's own agent, so that path also passes through the agent and its company. On the page it lives in memory only, like the plan, and is gone when the tab closes; a saved report keeps the viewer questions.
- The guest step ("Guest agreed") is the host's own click. With "No" or "Solo show" only the microphone is listened to and the sign says "host mic"; with a shared tab it says "host mic + guest tab".

## The show plan, pasted by hand

The plan step's "Paste it myself", opens a box. Paste plain text, one thing per line; blank lines are fine:

```
Show: Techies Live
Guest: Jane Doe
3 Intro
10 Her story
15 min Pricing & growth
1. How did it start?
Who was your first customer?
```

- `Show:` and `Guest:` name the show and the guest (both optional).
- A part of the run order is its planned minutes, then its name: `10 Intro` (also `10 min Intro` or `10m Intro`). A line that starts with minutes is a part, even when it ends with a question mark (`10 Any questions?`). A plan needs at least one part.
- A question written under a part line belongs to that part: the search box on the producer screen groups its matches by part. A plan that lists every part first and the questions after them says nothing about it, so its matches show in show order without part headings.
- A question is numbered (`1.` or `1)`) or is any other line ending with a question mark. Number a question that starts with a number (`1. 3 things you'd change?`), or it reads as a part. A line starting with `-` or `*` counts the same without it.
- The button shows what it read ("12 questions · 5 parts ✓"), or the first line it cannot read ("Line 4 not clear", with the rule in its tooltip).

On the producer screen, Start starts the show clock with the first part. Next part ends the current part at that moment (its real time is kept) and starts the next; on the last part it ends the plan. The current part shows its time left (or how far over); the clock shows how far ahead (green, minus) or behind (orange, plus) the plan is: done parts against their minutes, plus the time the current part runs over; after the last part, every minute the show goes on counts as behind. Once the clock runs, the plan is fixed: back in setup the box reads but takes no edits. A narrow window shows only the current and the next part, with All for the rest.

## The viewer chat

Press **Connect Restream chat** to sign in through a dedicated Producer app with only `chat.read` permission.
No AI agent is needed. The button shows signing in, signed in and waiting for messages, receiving,
reconnecting or failure. Without the dedicated app credentials, it reads **Restream chat · not available yet**.
The current account's Creator Studio app must not be reused. Its broader permissions are not reduced by a login parameter.

- Messages arrive through Restream's receive-only WebSocket. Producer sends no replies or chat writes.
- Questions ending in a question mark have Use, Answered and Skip. Questions only hides other chat.
- The rundown and timer continue if chat drops. Reconnect uses bounded backoff and ignores repeated or unknown events.
  Failed or cancelled sign-in retries retain the show's questions and answer history for the end report,
  including cancellation after popup approval or during the first socket handshake.
  A temporary availability-check failure offers retry; missing app configuration remains unavailable.
- **AI picks** starts off. Turning it on shares up to 20 open viewer questions and show context with the connected agent.
  The agent can pick an existing question. The host still presses Use. Turning it off, disconnecting the agent or
  disconnecting chat clears picks and rejects replies from earlier consent sessions. Sharing can be switched off
  while the agent is quiet or a refreshed connection is still opening. Both MCP and the copied command receive
  consented questions during quiet stretches.
- **Read through my agent** retains the earlier agent connection as an explicit alternative. That choice shares
  chat with the host's own agent and its provider and requires the agent's own Restream connection. A failed
  alternative keeps its retry and reason on the live control; setup also offers direct sign-in without AI.
  Ending the alternative makes direct sign-in available again without AI. Switching sources keeps genuine
  answered and skipped questions and reconciles replays.
- Disconnect stops the socket, clears credentials, timers and viewer data in this tab, and asks Restream to revoke
  the token pair. If Restream cannot confirm revocation, the control's tooltip says so. End & report instead keeps
  the viewer questions in the report until the page closes.
- Wave.video, OBS and Other keep the control switched off with the Restream-only reason in its tooltip.
- Load demo show includes made-up viewer messages. The control says **Demo chat · simulated**. No sign-in or AI is used.
  After Start, more made-up viewers write during the first 45 seconds. The chat also drops for six seconds and
  reconnects, so you can check that questions and the show clock stay and that a repeated message shows once.
  Leaving demo chat clears simulated viewers before either real source starts.

Credentials and chat live only in memory. There is no browser session or local storage, server token store,
request-body log or account history. Reloading requires another sign-in. Configuration and test limits are in
[Direct Restream chat](docs/wayfinder/producer/restream-chat.md).

## A temporary link for testing

Nothing is deployed yet, and the microphone and screen capture only work on https. To try the page with another person before there is a preview, one command makes a temporary https link:

```
npm run qa:tunnel
```

(or `scripts/qa-tunnel.sh`). It runs the Worker on your own computer, in wrangler's local mode, and puts a free Cloudflare quick tunnel in front of it. There is no Cloudflare account, no login, no deploy and nothing is uploaded. It serves the latest `origin/dev` in a temporary copy, checks the link through the tunnel (the page loads, `/mcp` answers 401 with no token, and a call from an agent goes through the relay to a stand-in page and back), then prints one line:

```
Link for the test: https://<three or four words>.trycloudflare.com
```

Send that link to the other person. It works until you press Ctrl+C or the time limit (8 hours, the life of an agent connection) passes; then both programs stop and the temporary copy is removed, and the link no longer works.

- Anyone who has the link can open the page while it runs. The page stores nothing. The address is random and the page asks search engines to stay away (`X-Robots-Tag: noindex`; the tunnel adds its own robots.txt lines).
- Other sources: `scripts/qa-tunnel.sh <branch, tag or commit>` serves that instead of `dev` (for a branch name, its copy on GitHub when there is one, else the local one; a tag or commit as it is, fetched from GitHub if this computer lacks it); `--here` serves this checkout as it is, with changes not yet committed (wrangler's build leaves a preview build in the ignored `dist/` folder there); `--hours N` and `--port N` change the limit and the local port.
- It refuses to start if the folder it would serve holds a secret file (`.env*`, `*.key`, `*.pem`, `.dev.vars*`), also one that git ignores, because wrangler reads those.
- Needs `cloudflared` (one file from Cloudflare, no account), `curl` and Node 24.2 or newer. The first run also downloads the speech model into the build cache; later runs start in a few seconds.
- The self-check is `scripts/qa-tunnel-check.mjs`. The tests (`test/qa-tunnel.test.mjs`, `test/qa-tunnel-check.test.mjs`) use stand-ins for wrangler and cloudflared.

## How it is built

- One Cloudflare Worker (`src/worker.mjs`) serves one static page and the agent relay: `src/mcp.mjs` (the MCP tools), `src/relay.mjs` (one Durable Object per hashed token, a short note only, or per hashed tablet code: the room between a computer and its tablet, `src/pair-room.mjs`), `src/token.mjs` (eight-hour tokens, own prefix and salt, the Authorization header) and `src/limiter.mjs` (60 a minute, 10 per 10 seconds, in memory; one IPv6 /64 counts as one client, also for the page's 10 tokens and 20 relay opens a minute). The agent protocol both sides share (the tool and cue names, the timings, the relay's close codes and statuses, the error codes, the line that keeps the guest's words data and the end report's check): `src/protocol.mjs`; `test/protocol.test.mjs` holds both sides to it and fails when another file types a tool or cue name, the wait's hold, the token's age, the relay's longest call, a close code, a JSON-RPC code, the relay statuses no-tab, superseded and unauthorized, or the subprotocol by hand. `node scripts/build.mjs` writes it to `dist/`: a single `index.html` with the styles and script inlined, a `_headers` file (page policy) and `robots.txt`. The page files say what they use with `import { … } from "./file.mjs"`; the build inlines them in one scope in the order of its `INLINED` list and drops those lines. The page asks for no outside file.
- The policy allows the microphone and screen capture for this site only, calls to this site only plus the Prompter's own address (`https://prompter.techies.tools`, for its token when "Show questions on my Prompter too" is on; TOOLS-464), a worker of this site only, no script but the page's own (and the audio tap's worklet, which the page makes from its own code as a blob address), and nothing else from outside. Observability is off; there is no KV, D1, R2 or any other store. The only Durable Objects are the relay (a short note per token or per paired tablet, erased by an alarm) and the request limit (memory only).
- `wrangler.jsonc` describes two Workers: `producer` (planned address `producer.techies.tools`) and `producer-preview` (planned address `preview-producer.techies.tools`). Nothing is deployed yet. `.github/workflows/deploy-preview.yml` puts a build of `dev` on the preview Worker, and only runs once the Cloudflare secrets exist.
- Theme tokens: `src/theme.css`. Page shell and setup screen: `src/page.html`, `src/app.css`, `src/app.js`. The shared tooltip: `src/ui/tooltip.mjs`. Browser detection (what this browser can do, with the reason for each switched-off feature): `src/browser.mjs`. The browser's own speech service, the opt-in second way to turn speech into text (it sends the sound to the browser maker, see Privacy; offered on computers only): `src/web-speech.mjs`. The agent connection on the page: `src/agent-ways.mjs` (each agent's ways, notes and the MCP line), `src/agent-message.mjs` (the message the host pastes) and `src/agent-link.mjs` (the token, the relay socket, the answers to the agent and Test). The connect copy (the clipboard write that starts inside the click, only the newest click copying, and the text to copy by hand when the write fails), with the clipboard passed in so `test/connect-copy.test.mjs` drives it with fakes: `src/connect-copy.mjs`. The page calls this site (`/api/agent-token`, `/api/relay` and the bounded solo push/clear bridge `/api/prompter-cue`) and, with "Show questions on my Prompter too" on, the Prompter's `/api/agent-token`; `src/prompter-link.mjs` opens the Prompter linked and hands it its token by message, never in an address (TOOLS-464, [the ways](docs/wayfinder/producer/agent-ways.md)). It stores nothing, so a reload starts the connection over. What the guest step, the open button and the listening sign say: `src/listen.mjs`. The listening session, the one owner of the host's microphone, the guest's shared tab, the speech engine (the model's worker or the browser's service) and the rules between them (no tab for a guest who said no, a solo show, OBS or the browser's service; Stop lets both go and Listen asks for the tab again; a late answer from the browser is let go; End & report lets everything go), with the browser's pieces passed in so `test/listening.test.mjs` drives it with fakes: `src/listening.mjs`. The audio tap, which gathers each source's sound off the page's main thread in an AudioWorklet (its code is part of the page's own script; the module loads while the browser asks for the sound, so the sound flows once granted): `src/audio-tap.mjs`. The show plan's format and the run order's clock: `src/runorder.mjs`. The built-in demo show that the plan step's Load demo show puts in the plan box (made up, stored nowhere): `src/demo.mjs`. The show's prompter script that the agent's load_show may send as it is (the run order from its timed headings, the questions joined over their short lines, each under its part): `src/script-reader.mjs`. The unapproved suite menu, video folder and Studio Helper source (`src/suite/*`, `src/folder-sync.mjs`) stays unbundled, unreferenced and unserved; the built page and its theme come only from the approved page shell, `src/theme.css` and `src/app.css`, with no browser storage and no localhost address. The show phase (which screen the show is on: setup, live or ended, read as data rather than from what is hidden; the top bar's Setup shows the setup while the show keeps running, and its main button reads Back to producer screen), with the show clock's ticker that runs while the show runs once Start is pressed (on the producer screen, or on the setup after Setup), and what End & report says about the agent: `src/showphase.mjs`. The show plan, the one owner of the plan step's plan box (the text, the plan as read, its run order, the agent's notes, who wrote it, the lock at Start and the agent's load exchange), whichever way the show arrives (pasted by hand, the demo show or the agent's load_show): `src/showplan.mjs`. The cue rules (when the agent is asked, and what it gets): `src/cues.mjs`, which never names how the agent is reached; `src/agent-link.mjs` is the agent's part (the relay, the cues it has not confirmed yet, the latest answer, whether the newest cue still waits for the agent's turn). The Next question card's rules (which question shows, what Suggest now and the thinking light say, the host's own pick from the search): `src/questions.mjs`. The search box over the whole question list (every word typed in the question, grouped by part, the words marked; no AI, nothing sent): `src/find.mjs`. The end report after End & report (the four numbers, plan against real, questions not asked, the agent's topics and clip moments, what was heard; on a solo show the viewer questions answered and not answered and the points not said instead) and the Markdown file Save report writes, built from one model so the file holds exactly what the screen shows: `src/report.mjs`. The viewer chat (the check both sides run on the agent's `post_chat`, the in-memory question ledger, manual actions and consent-bound picks): `src/chat.mjs`. Direct read-only Restream transport, message identifiers, destination connection UUIDs and bounded recovery: `src/restream-link.mjs`. The same-site OAuth endpoints and signed verifier-bound state: `src/restream-oauth.mjs`. The tablet screen: `src/pair-protocol.mjs` (the code and the limits, shared with the Worker), `src/pair-room.mjs` (the room between the two screens, inside the relay object), `src/pair-link.mjs` (one side's connection, which comes back by itself), `src/tablet-host.mjs` (the computer reads its own screen, sends it and presses its own buttons for a touch) and `src/tablet-screen.mjs` (what the tablet draws). The agent's report covers the talk up to the press; the speech worker's last piece, if it comes a moment later, joins What was heard only.
- Speech to text: the page hands the microphone's sound to a worker of this site (`src/speech/worker.mjs`, served as `/speech/worker.mjs` with its own policy: scripts and files of this site only). It cuts the sound at pauses (`segmenter.mjs`: pieces end after 0.6 s of silence, drafts about every second, a pause at about 1.5 s), resamples it to 16 kHz (`resample.mjs`), runs Moonshine base on the processor and stops a looping phrase (`repeat.mjs`). The model and its engine are pinned by size and SHA-256 in `scripts/speech-files.mjs`; `node scripts/build.mjs` fetches them once into a cache outside the repo (`~/.cache/producer-speech`, or `PRODUCER_SPEECH_CACHE`) and copies them into `dist/speech/`. A Worker static asset is at most 25 MiB, so the 42 MB decoder is served in two parts that the worker joins and checks. With the opt-in browser service picked, the model is not used: the page asks the browser's own speech service to use the host's microphone track (`src/web-speech.mjs`; whether stable Chrome and Edge honour that is still unverified, and a browser that ignores it opens its own microphone), its text goes through the same lines, cues and pauses, and the browser sends that sound to its maker (see Privacy).
- The temporary test link (not part of any deploy, run by hand): `scripts/qa-tunnel.sh` (started by `npm run qa:tunnel`) and its self-check `scripts/qa-tunnel-check.mjs`; their tests run in `scripts/agents/kit unit`, with stand-ins for wrangler, cloudflared and the Worker. See "A temporary link for testing".
- Checks: `scripts/agents/kit unit` (all of `test/*.test.mjs`; `test/speed.test.mjs` times the page's own share of a cue with a stand-in agent), `scripts/agents/kit specs` (the page in a real browser, desktop and phone, light and dark, and in Firefox; the cues suite hands the page lines and a pause and plays the agent; the questions suite plays the agent's answers on the Next question card; the back suite presses Setup on the producer screen and checks that the clock and the listening keep running and Back to producer screen brings it back as it was; the search suite types in the box over a 72-question plan and checks the matches by part, the pick on the card, Enter, Asked and Skip, and that nothing is sent or stored; the report suite plays a show to End & report, the agent's report, Copy and Save report, and checks that nothing of the show is left in the browser after the tab closes; the privacy suite plays a whole show with made-up words and searches for them everywhere the page could have left them; the tablet suite pairs a computer and a tablet, each its own browser, and checks that a touch acts on both screens, that a dropped network comes back, and that nothing is left after Disconnect; the solo suite plays a solo show with the agent reading the chat: Show type, Connect Restream chat, the chat with Use, Answered and Skip, the agent's pick on the card, and the solo end report; the speech suite plays a recorded two-person clip, `test/fixtures/two-voices.wav`, as the microphone and checks the delay, the word errors, Stop and what is stored; the service suite puts a stand-in for the browser's speech service in place and checks the opt-in, the sign, Stop, failures and that nothing is requested or stored) and `scripts/agents/kit size`.

Licence: MIT, see [LICENSE](LICENSE).

## Rehearse a run order without listening

Load the demo show or paste a plan in **Show, points & plan**, then press **Open without listening**.
The existing screen opens with **Listen** switched off. **Start** starts the show clock; **Next part** advances the
run order. Search selects a prepared point; **Said** and **Skip** finish that point and return the solo card to silence. The current part shows its planned
minutes and time left (or time over). The clock shows elapsed time and the difference from the plan:
negative means ahead, positive means behind. That difference includes completed parts and the current overrun;
it does not guess whether the host has finished speaking. **End & report** shows the measured run order.

A source card belongs under its part in the pasted plan:

```text
Show: Sample discussion
2 Opening
1. What should we try?
Source: Sample creator | https://example.com/first-steps | A made-up walkthrough. | An example for this topic.
7 Discussion
2. What would we change?
```

Each `Source:` line has four fields separated by `|`: title, HTTPS link, short summary, and why it fits.
Do not put pipes or line breaks inside a field. At most 30 source cards; title 160 characters, URL 2000,
summary and reason 240 each. Links with embedded credentials are refused. Cards follow the current run-order
part, or the first part before Start. Links open in separate tabs with no opener or referrer. Producer fetches
no preview and adds no source host to its connection policy.

The agent's existing `load_show` accepts optional `sources`: a list of `{ part, title, url, summary, why }`,
where `part` counts from 1. `get_context` returns the cards. Their `Source:` lines survive copying the plan
box into a local text file and pasting it into a fresh tab. Closing or reloading Producer still loses the show
(the browser asks first while a show runs or its report is not saved); keep that file yourself. This adds no server storage, automatic reload, new service or microphone permission.
Listening remains a separate choice, using the existing setup and the host's own agent. Manual timer checks
do not establish that an agent listened to or understood real audio.
