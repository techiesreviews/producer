// The built-in demo show (a card after 14, TOOLS-193): one click on the plan step's "Load demo show" fills the plan box with a
// short made-up show, so anyone can try the whole screen (the Next question card, the run order, End & report) without
// writing a plan. It is a constant in the page: nothing is fetched, stored or sent, and the guest and everything else in
// it is invented (this repository is public). The host can edit it like any plan. Plain facts in, words out.
// The inlined page script keeps this file's code as it is (the build drops only `export` and the import lines).

/** The demo in the shape the agent's load_show takes (src/agent-load.mjs): show, guest, questions, parts, notes. */
export const DEMO_SHOW = {
  show: "Demo – A small app's first year",
  guest: "Demo Guest",
  questions: [
    "What made you start building the app?",
    "What did the very first version do?",
    "Who was your first real user?",
    "What went wrong in the first month?",
    "How did you decide on the price?",
    "What did you try that nobody wanted?",
    "What would you do differently today?",
    "What is the next big step?",
  ],
  parts: [
    { name: "Intro", minutes: 3 },
    { name: "The first year", minutes: 8 },
    { name: "Wrap-up", minutes: 4 },
  ],
  sources: [
    { part: 1, title: "Sample creator · First steps", url: "https://example.com/first-steps", summary: "A made-up walkthrough of a first release.", why: "An example source for the opening discussion." },
    { part: 2, title: "Sample creator · One year later", url: "https://example.com/one-year", summary: "A made-up review of the first year.", why: "An example source for what changed." },
  ],
  notes: "Demo notes, made up for trying the screen: the guest is a placeholder. Ask about the early days, the price, and the one thing that went wrong. Solo rehearsal: speak about a daily reminder failing unexpectedly. Press Stop to clear both screens. Listen restarts sound only. In Setup, press Retry my Prompter, then Back to producer screen. Speak about a different failure and pause after a minute from the last request. Only the new cue should appear. Coaching stays quiet without actual speech; never treat these invented notes as speech or facts.",
};

/** Made-up viewer messages, loaded only when the host explicitly loads the demo show. */
export const DEMO_CHAT = [
  { author: "Sample viewer 1", platform: "YouTube", text: "How did you choose what to build first?", time: "2026-01-01T19:00:00Z" },
  { author: "Sample viewer 2", platform: "Twitch", text: "Hello from the demo chat", time: "2026-01-01T19:00:10Z" },
];

/**
 * What the demo chat does once the show clock runs, in ms after Start: viewers write, the link drops for six seconds, and
 * on its return the last message comes a second time, as Restream can do. It shows once.
 */
const REPEATED = { author: "Sample viewer 1", platform: "YouTube", text: "Did you build this on your own?" };
export const DEMO_LIVE = [
  { at: 4_000, message: { author: "Sample viewer 3", platform: "Twitch", text: "Good evening everyone" } },
  { at: 10_000, message: REPEATED },
  { at: 16_000, phase: "reconnecting" },
  { at: 22_000, phase: "on" },
  { at: 22_000, message: REPEATED },
  { at: 26_000, message: { author: "Sample viewer 4", platform: "YouTube", text: "How long did the first version take?" } },
  { at: 34_000, message: { author: "Sample viewer 2", platform: "Twitch", text: "Nice, the chat is back" } },
  { at: 45_000, message: { author: "Sample viewer 3", platform: "Twitch", text: "Will there be a phone version?" } },
];

/** Plays DEMO_LIVE through the two callbacks. Gives a function that stops what is still to come. */
export function playDemoChat({ onPhase, onMessage, timers = globalThis }) {
  const waiting = DEMO_LIVE.map(({ at, phase, message }) => timers.setTimeout(() => (phase ? onPhase(phase) : onMessage(message)), at));
  return () => { for (const id of waiting) timers.clearTimeout(id); };
}

/** The chat button while the demo chat is on. */
export const demoChatButton = (phase) => phase === "reconnecting"
  ? { text: "Demo chat · reconnecting…", state: "busy", tip: "A made-up drop: the questions and the show clock stay. Press to clear the demo chat.", off: "" }
  : { text: "Demo chat · simulated", state: "ok", tip: "Made-up viewers for trying Use, Answered and Skip. More write once the show starts. Press to clear the demo chat.", off: "" };

/**
 * The plan step's "Load demo show" for the state it is in. loaded: the demo is in the plan box and has not been edited;
 * locked: the show clock runs, so the plan stays as it is; confirm: the host pressed it over a plan of their own and the
 * second press will replace it. Gives { state, text, tip, off }: off is the reason the button is switched off ("" when
 * it is ready).
 */
export function demoButton({ loaded, locked, confirm = false }) {
  const off = locked ? "The show has started, so the plan stays as it is." : "";
  if (confirm && !locked) return { state: "error", text: "Replace your plan? · press again", tip: "The plan in the box is replaced by the demo. Press again to do it, or leave it as it is.", off };
  if (loaded) return { state: "ok", text: "Demo loaded ✓", tip: "A sample show, not a real one. Change it in the box, or load your own.", off };
  return { state: null, text: "Load demo show", tip: "Fills in a sample show to try the whole screen. Nothing is stored. You can still change it.", off };
}
