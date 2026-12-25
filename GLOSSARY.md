# Producer

A host's private screen during a live stream or podcast, never shown on the stream. It keeps the show's plan and clock in view and, with the host's own AI agent, offers the next question or point and the viewer questions worth taking.

## People

**Host**:
The person running the show, and the only person who uses the producer screen.
_Avoid_: User, streamer, presenter

**Guest**:
A person the host talks with on a show. A guest never sees or touches the producer screen.
_Avoid_: Co-host, speaker

**Guest agreed**:
The host's own answer, before a show with a guest, that the guest said yes to their voice being heard. The answer is either Yes or "No · my mic only", and only the host can give it.
_Avoid_: Consent box, permission

**Viewer**:
A person watching the stream who may write in the viewer chat.
_Avoid_: Audience member, chatter

## The show

**Show**:
One live stream or podcast recording, from setup to end report.
_Avoid_: Session, episode, event

**Show type**:
The host's first choice in setup: a **Solo show** (the default) or a show **With a guest**.
_Avoid_: Mode, format

**Show plan**:
What the host brings to the show: its name, the guest, the parts, and the prepared questions or points, with notes. Setup calls this step "Show, points & plan" on a solo show and "Show, questions & plan" with a guest.
_Avoid_: Outline, script, rundown

**Part**:
One timed stretch of the show plan, such as "10 Intro" (ten minutes, called Intro).
_Avoid_: Section, segment, block

**Run order**:
The list of parts in the order they happen, with the part on now and the part next.
_Avoid_: Agenda, timeline

**Show clock**:
The clock that starts when the host presses Start, moves on with Next part, and says whether the show is ahead of or behind the plan.
_Avoid_: Timer, countdown

**Prepared question**:
A question written in the show plan before a show with a guest, numbered in plan order and filed under its part.
_Avoid_: Planned question, script question

**Point**:
What a prepared question is on a solo show: something the host means to say. The host marks it Said or Skip.
_Avoid_: Talking point, topic, bullet

**Demo show**:
A short made-up show plan, named as a demo, that the host loads with one click to try the whole screen without a real plan.
_Avoid_: Sample, example show, test data

**Show phase**:
Where the show is: setup, live, or ended.
_Avoid_: State, stage, step

## The producer screen

**Producer screen**:
The live view the host keeps open during the show: the next question card, the run order, the viewer chat and the listening sign. Its top bar has a Setup button; setup then offers "Back to producer screen".
_Avoid_: Dashboard, overlay, live view

**Next question card**:
The card that holds the one question to ask now, with the alternatives to swap in, Asked and Skip. On a solo show it is titled "Live cue" and stays quiet by default. A point chosen in search is titled "Your point" with Said and Skip.
_Avoid_: Question box, suggestion card

**Suggestion**:
A prepared question or point the agent picks for now, shown with a few words why.
_Avoid_: Recommendation, hint, tip

**Live cue**:
One useful solo follow-up, genuinely missed detail or timing nudge grounded in speech received by the host's agent. The host marks it Used or Dismiss. No cue is valid; the normal next prepared point stays in the Prompter.
_Avoid_: Next point, automatic script, semantic certainty

**Relevant now**:
The prepared questions the agent finds on the topic just talked about, listed under the search box by part. The best of them takes the next question card.
_Avoid_: Related questions, matches

**Host's pick**:
A question the host chose themself, from the search or the rows to swap in. It stays on the card, "Picked by you", until the host presses Asked or Skip, whatever the agent suggests.
_Avoid_: Pinned question, override

**Search all questions**:
The box under Asked and Skip that finds any prepared question as the host types, with no AI involved and nothing sent anywhere.
_Avoid_: Filter, find

**Suggest now**:
The button that asks the agent for a suggestion at once, instead of at the next pause.
_Avoid_: Refresh, ask AI

**Slow down**:
The switch that makes the agent's suggestions come half as often.
_Avoid_: Quiet mode, throttle

**Thinking light**:
The quiet light that shows the agent is working on a suggestion, while the current question stays on the card.
_Avoid_: Spinner, loader

**End & report**:
The button that ends the show and opens the end report.
_Avoid_: Stop show, finish

**End report**:
What the producer gives the host after the show: the questions or points covered and not covered, the viewer questions answered and not answered, the run order as it went, and the agent's topics and clip moments. The host copies it or saves it as a file.
_Avoid_: Summary, recap, show notes

**Clip moment**:
A moment the agent marks in the end report as worth cutting into a short clip, with its time and a note.
_Avoid_: Highlight, timestamp

## Listening

**Listening sign**:
The sign on the producer screen that says what is being heard right now, such as "host mic" or "host mic + guest tab", with Stop and Listen.
_Avoid_: Recording light, mic status

**Studio tab**:
The browser tab of the host's streaming studio, shared with its sound so the producer hears the guest's voice apart from the host's microphone. Setup calls it "Share the studio tab with sound".
The listening sign calls it "guest tab" for short.
_Avoid_: Shared tab, tab audio

**Transcript**:
The words heard during the show, each line labelled host or guest. The host sees it in the end report as "What was heard".
_Avoid_: Captions, subtitles

**Speech model**:
The way of turning speech into text on the host's own computer, so the sound never leaves it. Setup offers it as "Load speech model". It is the default.
_Avoid_: Local engine, offline mode

**Browser service**:
The browser maker's own speech service, a second way of turning speech into text that sends the host's microphone sound to Google, Microsoft or Apple. The host turns it on only past a warning, and it never hears the guest.
_Avoid_: Cloud speech, online mode, web speech

**Cue**:
One moment the producer hands the agent what was heard since the last one: at a pause in the talk or on Suggest now it asks for a suggestion, and at End & report it asks for the end report.
_Avoid_: Trigger, ping, request

## The agent

**Agent**:
The host's own AI agent (Claude Code, Codex or T3 Code) that reads the cues and sends back suggestions. The producer has no AI of its own.
_Avoid_: Bot, model, "the AI"

**Connect with MCP**:
The recommended way to connect an agent: the host pastes one line into the agent and it connects directly.
_Avoid_: Add server, install

**Copy connect message**:
The slower way to connect an agent: the host pastes a longer message that tells the agent how to reach the producer.
_Avoid_: Prompt, instructions

**Agent token**:
The private key in the connect line or message that lets one agent reach one open producer screen. It lasts 8 hours.
_Avoid_: Password, API key, code

**Tablet screen**:
A tablet that shows the producer screen of the computer and presses its buttons. The show itself runs on the computer; the tablet holds none of it.
_Avoid_: Remote, mirror, second device

**Pairing code**:
The six characters the computer shows and the host types on the tablet to connect the two. It works once, for ten minutes.
_Avoid_: PIN, password, token

**Relay**:
The go-between that passes the agent's calls to the open producer screen and the answers back, without keeping them.
_Avoid_: Server, proxy, backend

**Test**:
The button that sends the agent a made-up cue to check it answers, before the show.
_Avoid_: Ping, warm-up

**Disconnect**:
The button that ends the agent's connection and makes its agent token useless.
_Avoid_: Log out, sign out

**Prompter link**:
The setting "Show questions on my Prompter too" (on by default): the same connect click opens the host's Prompter already linked, so the agent's suggestions show there as well. When both are linked the button reads "Connected: Producer + Prompter".
_Avoid_: Prompter sync, Prompter mode

**Let my agent load it**:
The plan step's button that has the agent fill in the show plan from the host's own outline or Prompter script. The host can still edit the result; "Paste it myself" is the other way in.
_Avoid_: Import, auto-fill

## Viewer chat

**Viewer chat**:
The stream's chat on Restream, read directly after sign-in without an AI agent. The host marks a message Use, Answered or Skip, and can show Questions only. Failed or cancelled retries keep the current show's question history for the end report. Explicit sign-out clears it.
_Avoid_: Comments, live chat, messages

**AI picks**:
An off-by-default switch that shares open viewer questions and show context with the connected agent. The host can turn it off while the agent is quiet. Old picks are rejected after opt-out or switching chat connections.

**Read through my agent**:
The explicit alternative that uses the host's agent and its own Restream connection. Ending or failing this alternative leaves direct sign-in available.

**Agent's pick**:
The viewer question the agent offers on the next question card, with Use, because it fits what comes next.
_Avoid_: Top question, featured comment

## Setup

**Setup**:
The first-run steps before a show: Show type, I stream with, AI agent, the show plan, Guest agreed (with a guest only), Viewer chat, Sound and Speech to text.
_Avoid_: Onboarding, wizard, settings

**I stream with**:
The setup step where the host names their streaming studio: Restream Studio, Wave.video, OBS or Other.
_Avoid_: Platform, streaming app

**Switched off**:
A control the host's browser or setup cannot use, shown greyed with a round "i" that says why, instead of hidden.
_Avoid_: Disabled, unavailable, hidden

**Temporary test link**:
A short-lived web address that runs the producer from the host's own computer for one test, with no deploy.
_Avoid_: Tunnel, preview link

**Test address**:
preview-producer.techies.tools, the planned address for trying changes before they reach producer.techies.tools.
_Avoid_: Staging, dev site
