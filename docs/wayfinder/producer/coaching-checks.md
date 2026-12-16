# Solo coaching checks, 15 December 2026

The build adds quiet coaching inside the existing Producer screen. It does not establish readiness for a live show.

## What the checks prove

The built-page checks use a synthetic show, fixture speech and scripted agent judgments. They cover desktop and phone, light and dark. They do not test a real agent's understanding of speech.

| Situation | Checked result |
| --- | --- |
| Plan loaded without listening | No live cue. The plan, clock and source cards remain available. |
| Ordinary next prepared point | No automatic card or row repeating it. Search still selects a reference point. |
| Paraphrased idea or later idea answered early | Agent-supplied speech coverage persists across parts and suppresses matching reminders. |
| Missed detail | Only an uncovered point assigned to the current or a completed part can qualify. Future or unassigned points fail closed. |
| Unexpected relevant speech | One grounded follow-up can appear. A no-cue answer is valid. |
| Part nearly over | A timing cue can appear. Next part remains the host's click. |
| Used, dismissed or stale cue | Its idea and prepared equivalents stay excluded. New speech, part changes and viewer-question detours clear the old context. Part changes never refresh old speech. |
| Stop, End or late response | Producer stays quiet. The linked Prompter detaches and ignores delayed writes. |
| Prompter push racing with clear | The actual Prompter MCP, relay, tab link and suggestion queue were exercised locally with controlled transport. A clear waits for the earlier push's acknowledgment. No delayed push restored a cue after clear acknowledgment. |
| Guest, manual controls, imports and privacy | Existing regression checks remain in use. No real microphone or OBS recording is used by these tests. |

## Run the checks

Use `scripts/agents/kit unit`, `scripts/agents/kit unit --affected`, `scripts/agents/kit specs --affected` and `scripts/agents/kit size`.

`kit specs coaching` captures both silence and a timing cue at desktop and phone widths, in light and dark. Its speech and agent are fixtures. The existing speech suite uses Chromium's fake capture device with the recorded test clip. Those recognition measurements do not measure live coaching latency.

The local Prompter boundary check is `node test/integration/prompter-cues.mjs`, run under `kit go`. Set `KIT_PROMPTER_ROOT` to a local Prompter source folder. The check prints that source's commit and exercises delayed request, reply and socket delivery, plus Stop and End. It makes no production request and needs no real token. It checks the existing target code without changing it.

`kit shots --steps docs/agents/coaching.steps.json --width 390,1280 --out <folder>` runs the coaching flows and records actual screenshots and contact sheets. The separate `kit specs coaching-replacement` check, with `KIT_PROMPTER_ROOT`, renders the actual built Prompter and uses its MCP, relay, queues and rate limiters locally. Its eight additional images remain in that specs evidence folder, alongside the normal four-suite UX captures. It opens cue A for reading, advances 11 seconds without new speech, presses Suggest now and accepts B from the same recent speech. Both queues must contain only B, and the clear acknowledgment must precede B. Transport, speech and agent judgments are controlled fixtures. `kit ux --no-review` packages those scripted checks and images; it is not UX approval. Independent visual review remains with the parent.

## Before a live-ready claim

Rehearse on the actual show computer with the real microphone, host agent and physical Prompter. Check recognition, semantic coverage, cue usefulness, end-to-end delay, Stop and End. Existing import or manual-clock proof cannot establish these outcomes. No live deployment is part of this builder's work.
