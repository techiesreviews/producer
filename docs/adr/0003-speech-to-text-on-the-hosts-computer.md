---
status: accepted
---

# Speech becomes text on the host's own computer

The default way to turn speech into text is a speech model (Moonshine base) that downloads once from this site and runs inside the host's browser, so the voices never leave the host's computer. The browser maker's own speech service is offered only as a second choice, past a warning that the sound goes to Google, Microsoft or Apple, and it only ever hears the host's microphone: the guest's voice is never sent to it.

Sources: TOOLS-150 (tested on Lex's own stream on 2026-11-09: Moonshine base on the processor matched the browser service's accuracy, about 16% word errors each, at under a second's delay, while the browser service sends the audio to Google), TOOLS-148 (Lex: the model downloads from our own site), commit 7b2d1a9 (TOOLS-163) and commit 9f1b56f (TOOLS-164).

## Considered Options

- The browser service as the default: the quickest text, but it breaks the rule that the guest's voice stays on the host's computer.
- A paid cloud speech service: costs money per show and also sends the voices away.
- Whisper models in the browser: on the processor they fell behind live speech (0.8 to 0.9 times real time in the TOOLS-150 test), and only base.en on a graphics chip kept up, with a 294 MB download.

## Consequences

- The first show needs a one-time download (about 82 MB) and some of the computer's processor while listening.
- Only English is supported for now; another language needs a larger model or a paid service.
- The host's click on "Guest agreed" decides whether the guest's voice is heard at all; the agent can never give that answer.
