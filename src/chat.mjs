// readChat validates post_chat on both the Worker and page. Helpers use a chat prefix because the build inlines
// page modules into one scope.
import { CUE, TOOL } from "./protocol.mjs";
import { clockText } from "./runorder.mjs";

/** What one post_chat may carry: messages in one call, and the characters of each field. */
export const CHAT_LIMITS = { messages: 50, author: 60, platform: 30, text: 500, time: 40, pick: 120, note: 200 };
/** The agent gets this long to answer "Connect Restream chat"; then the button says so (a later answer still counts). */
export const CHAT_WAIT_MS = 120_000;
/** Messages kept in memory at most: past it the oldest plain message goes for each new one; questions always stay. */
const CHAT_KEPT = 2000;
const CHAT_FIELDS = ["messages", "waiting", "problem", "chatSession"];
const CHAT_MESSAGE_FIELDS = ["author", "platform", "text", "time", "question", "pick"];

const chatLine = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
// Characters as a person sees them (an emoji is one), as the tool's JSON schema counts them, not UTF-16 units.
const chatFits = (v, max) => typeof v === "string" && chatLine(v) !== "" && [...chatLine(v)].length <= max;

/**
 * The agent's post_chat, checked: { ok: true, chat: { messages: [{ author, text, platform?, time?, question?, pick? }],
 * waiting?, problem? } } with every line made one line and an optional field only when it was given, so what the Worker
 * passes on passes the page's own check again unchanged; or { ok: false, reason } (a plain line for the agent).
 */
export function readChat(args) {
  const no = (reason) => ({ ok: false, reason });
  if (!args || typeof args !== "object" || Array.isArray(args)) return no("Send the chat as { messages: [{ author, platform, text, time, question, pick }] }.");
  const extra = Object.keys(args).find((k) => !CHAT_FIELDS.includes(k));
  if (extra) return no(`"${extra}" is not a ${TOOL.chat} field. Use messages, waiting or problem.`);
  if (args.chatSession !== undefined && !/^[\w-]{1,80}$/.test(args.chatSession)) return no("Send the current chatSession from the page.");
  for (const k of ["waiting", "problem"]) {
    if (args[k] !== undefined && !chatFits(args[k], CHAT_LIMITS.note)) return no(`"${k}" is one short line, at most ${CHAT_LIMITS.note} characters.`);
  }
  const list = args.messages ?? [];
  if (!Array.isArray(list) || list.length > CHAT_LIMITS.messages) return no(`"messages" is a list of at most ${CHAT_LIMITS.messages} chat messages: send the newest ones.`);
  const messages = [];
  for (const m of list) {
    if (!m || typeof m !== "object" || Array.isArray(m)) return no("Each message is { author, text } with optional platform, time, question and pick.");
    const field = Object.keys(m).find((k) => !CHAT_MESSAGE_FIELDS.includes(k));
    if (field) return no(`"${field}" is not a message field. Use author, platform, text, time, question and pick.`);
    if (!chatFits(m.author, CHAT_LIMITS.author)) return no(`Each message needs "author", at most ${CHAT_LIMITS.author} characters.`);
    if (!chatFits(m.text, CHAT_LIMITS.text)) return no(`Each message needs "text", at most ${CHAT_LIMITS.text} characters.`);
    if (m.platform !== undefined && !chatFits(m.platform, CHAT_LIMITS.platform)) return no(`"platform" is a short name, at most ${CHAT_LIMITS.platform} characters.`);
    if (m.time !== undefined && !chatFits(m.time, CHAT_LIMITS.time)) return no(`"time" is the message's time as the chat gave it, at most ${CHAT_LIMITS.time} characters.`);
    if (m.question !== undefined && typeof m.question !== "boolean") return no("\"question\" is true or false.");
    if (m.pick !== undefined && !chatFits(m.pick, CHAT_LIMITS.pick)) return no(`"pick" is a few words why this question fits what comes next, at most ${CHAT_LIMITS.pick} characters.`);
    messages.push({
      author: chatLine(m.author),
      ...(m.platform !== undefined ? { platform: chatLine(m.platform) } : {}),
      text: chatLine(m.text),
      ...(m.time !== undefined ? { time: chatLine(m.time) } : {}),
      ...(m.question !== undefined ? { question: m.question } : {}),
      ...(m.pick !== undefined ? { pick: chatLine(m.pick) } : {}),
    });
  }
  const notes = Object.fromEntries(["waiting", "problem"].filter((k) => args[k] !== undefined).map((k) => [k, chatLine(args[k])]));
  return { ok: true, chat: { messages, ...notes, ...(args.chatSession !== undefined ? { chatSession: args.chatSession } : {}) } };
}

/** A full ISO 8601 time with its zone, as Restream gives it ("2026-12-01T19:01:00Z"); anything else is not read as a time. */
const CHAT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** Computer clocks drift from Restream's: a message this little before Start counts as the start. */
const CHAT_DRIFT_S = 15;
/** A time that says its zone, at its end: the same instant wherever the computer is. */
const CHAT_ZONED = /(Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i;

/**
 * A message's time on the show clock ("1:00"): its own ISO time against the run order's view at `now`, never later than
 * now; "before" for one from before Start (or any message while the clock has not started); the time it came (now)
 * when its time is not a full ISO time.
 */
export function chatStampOf(time, view, now) {
  if (!view?.started) return "before";
  const said = typeof time === "string" && CHAT_ISO.test(time) ? Date.parse(time) : NaN;
  if (!Number.isFinite(said)) return clockText(view.clock);
  const since = (said - (now - view.clock * 1000)) / 1000;
  if (since < -CHAT_DRIFT_S) return "before";
  return clockText(Math.min(Math.max(0, since), view.clock));
}

/** A message's state: "" for plain chat; a question is "open", "card" (on the card), "answered" or "skipped". */
const chatIsQuestion = (text) => /[?？؟]\s*$/.test(text); // also the full-width and the Arabic question mark

/**
 * createChat({ waitMs, onChange, timers }): ask(name, send) is the host's press on Connect Restream chat (send() sends
 * the cue and says whether the agent took it); agentPost(args, at) the agent's post_chat (at: the show time now, "m:ss",
 * or "", or a function of the message: its own time against the show clock), giving { result } or { error }; disconnect() the host's press on a connected button; agentLink(state, name)
 * the agent link's state. mark(id, what, at) is a question's buttons: "card" (Use), "answered" or "skipped".
 * view() gives { phase, name, reason, note, messages, card, pick, open, asked }, phase being off, asking, waiting, on or
 * failed. onChange is called when the wait runs out on its own.
 */
export function createChat({ waitMs = CHAT_WAIT_MS, onChange = () => {}, timers = globalThis } = {}) {
  const link = { phase: "off", name: "", reason: "", note: "", timer: 0, asked: false };
  const messages = [];
  // Only direct IDs and demo keys go in bySource. A viewer name can itself begin with "direct:" or "demo:".
  const bySource = new Map();
  const bySignature = new Map(); // Sets keep arrival order when distinct IDs have the same words and time.
  const simulatedRows = new Set();
  const zoneless = new Map(); // a time without a zone keeps its first reading, so a new time zone on the computer changes nothing
  let nextId = 1;
  let card = null; // the id of the question on the card
  let pickSeq = 0;
  let doneSeq = 0;
  let direct = false;
  let consent = "";

  const find = (id) => messages.find((m) => m.id === id) ?? null;
  const stopTimer = () => timers.clearTimeout(link.timer);
  const failed = (reason) => { stopTimer(); Object.assign(link, { phase: "failed", reason, note: "" }); };

  const instantOf = (time) => {
    if (typeof time !== "string" || CHAT_ZONED.test(time)) return Date.parse(time);
    if (!zoneless.has(time)) zoneless.set(time, Date.parse(time));
    return zoneless.get(time);
  };
  const messageKey = (m) => {
    const instant = instantOf(m.time);
    const time = Number.isFinite(instant) ? instant : (m.time ?? "");
    return `${m.author}\n${m.platform ?? ""}\n${time}\n${m.text}`.toLowerCase();
  };
  function remove(got, arriving) {
    messages.splice(messages.indexOf(got), 1);
    if (bySource.get(got.key) === got) bySource.delete(got.key);
    const matches = bySignature.get(got.signature);
    matches.delete(got);
    if (!matches.size) bySignature.delete(got.signature);
    simulatedRows.delete(got);
    // Its time goes with the last message that has it (one just arriving counts).
    if (got.time !== arriving && zoneless.has(got.time) && !messages.some((m) => m.time === got.time)) zoneless.delete(got.time);
    if (card === got.id) card = null;
  }
  function match(signature, source) {
    // At most one demo copy can precede the oldest genuine row.
    for (const row of bySignature.get(signature) ?? []) {
      if (simulatedRows.has(row)) continue;
      if (!source) return row;
      // Only the first direct ID can claim a row without an ID.
      if (bySource.get(row.key) === row) return;
      row.key = source;
      bySource.set(source, row);
      return row;
    }
  }
  function add(m, stamp, simulated = false) {
    const source = !simulated && m.key ? `direct:${m.key}` : "";
    const known = source && bySource.get(source);
    if (known) return update(known, m);
    const signature = messageKey(m);
    const key = simulated ? `demo:${signature}` : source || signature;
    let got = simulated ? bySource.get(key) : match(signature, source);
    if (got) return update(got, m);
    // Past the cap the oldest plain message goes (a question always stays), so the newest chat keeps coming.
    if (messages.length >= CHAT_KEPT) {
      const old = messages.findIndex((x) => !x.q);
      if (old >= 0) remove(messages[old], m.time);
    }
    const q = m.question ?? chatIsQuestion(m.text);
    // Kept on the row: a time without a zone gives another signature once the computer's time zone changes.
    got = { id: nextId++, key, signature, who: m.author, where: m.platform ?? "", text: m.text, time: m.time ?? "", at: typeof stamp === "function" ? stamp(m) : stamp, q, s: q ? "open" : "", doneAt: "", done: 0, pick: "", picked: 0 };
    messages.push(got);
    if (source || simulated) bySource.set(key, got);
    if (simulated) simulatedRows.add(got);
    if (!bySignature.has(signature)) bySignature.set(signature, new Set());
    bySignature.get(signature).add(got);
    return update(got, m);
  }
  function update(got, m) {
    // The agent's pick makes it a question it found worth asking; a pick on a question already done is let go.
    if ((m.question || m.pick) && !got.q) { got.q = true; got.s = "open"; }
    // One pick at a time: a new pick lets the older ones go (they were for a point that has passed).
    if (m.pick && got.s === "open") {
      for (const other of messages) if (other !== got) other.pick = "";
      Object.assign(got, { pick: m.pick, picked: ++pickSeq });
    }
    return true;
  }

  return {
    directState(phase, reason = "") {
      direct = true; stopTimer();
      Object.assign(link, { phase, reason, name: "Restream", asked: true });
    },
    directMessage(message, at = "", { simulated = false } = {}) {
      if (!direct || link.phase === "off") return;
      add(message, at, simulated);
      link.phase = "on";
    },
    discardSimulated() {
      for (const row of simulatedRows) remove(row);
    },
    setPicks(yes) {
      consent = yes ? crypto.randomUUID() : "";
      for (const m of messages) m.pick = "";
    },
    aiContext() {
      if (!direct || !consent || !["on", "waiting", "reconnecting"].includes(link.phase)) return null;
      return { session: consent, messages: messages.filter((m) => m.q && m.s === "open").slice(-20).map((m) => ({ author: m.who, text: m.text, ...(m.where ? { platform: m.where } : {}), ...(m.time ? { time: m.time } : {}) })) };
    },
    ask(name, send) {
      if (link.phase === "asking" || link.phase === "on" || link.phase === "waiting") return false;
      if (!send()) return false;
      direct = false; consent = "";
      stopTimer();
      Object.assign(link, { phase: "asking", name, reason: "", note: "", asked: true });
      link.timer = timers.setTimeout(() => {
        if (link.phase !== "asking") return;
        failed(`No answer from ${name} in ${Math.round(waitMs / 60_000)} minutes. Check ${name}, then try again.`);
        onChange();
      }, waitMs);
      return true;
    },

    agentPost(args, at = "") {
      if (link.phase === "off") return { error: `The host has not connected the viewer chat, or switched it off. Stop reading the chat until a cue says ${CUE.chat}.` };
      const read = readChat(args);
      if (!read.ok) return { error: read.reason };
      const { messages: list, waiting, problem } = read.chat;
      if (direct) {
        if (!consent || read.chat.chatSession !== consent || !["on", "waiting", "reconnecting"].includes(link.phase)) return { error: "AI picks are off, or this answer belongs to an earlier chat session." };
        // Validate the entire batch before applying any picks. A later identical question may still be open.
        const known = list.map((m) => {
          let demo;
          for (const row of bySignature.get(messageKey(m)) ?? []) {
            if (row.s !== "open") continue;
            if (!simulatedRows.has(row)) return row;
            demo = row;
          }
          return demo; // A demo show can also use picks.
        });
        if (waiting || problem || known.includes(undefined)) return { error: "Pick only a viewer question already supplied by Producer. Do not retrieve or add chat." };
        list.forEach((m, i) => { if (m.pick) update(known[i], m); });
        return { result: { shown: list.length } };
      }
      if (read.chat.chatSession !== undefined) return { error: "This direct-chat pick belongs to an earlier chat session." };
      if (problem) {
        failed(problem);
        return { result: { shown: 0 } };
      }
      stopTimer();
      let shown = 0;
      for (const m of list) if (add(m, at)) shown += 1;
      if (waiting && !list.length && link.phase !== "on") Object.assign(link, { phase: "waiting", note: waiting, reason: "" });
      else Object.assign(link, { phase: "on", note: "", reason: "" });
      return { result: { shown } };
    },

    disconnect({ clear = false } = {}) {
      stopTimer();
      consent = "";
      for (const m of messages) m.pick = "";
      if (clear) { messages.length = 0; bySource.clear(); bySignature.clear(); simulatedRows.clear(); zoneless.clear(); card = null; }
      Object.assign(link, { phase: "off", reason: "", note: "" });
    },

    agentLink(state, name) {
      if (direct) {
        if (state !== "on" && state !== "waiting") { consent = ""; for (const m of messages) m.pick = ""; }
        return;
      }
      if (state === "on" || link.phase === "off" || link.phase === "failed") return;
      // A quiet loop may come back: the chat waits for it. A gone agent ends the chat.
      if (state === "off") failed(`${name || link.name} disconnected, so the chat stopped. Connect your agent, then try again.`);
      else if (state === "elsewhere") failed("Your agent moved to another tab, so the chat stopped.");
    },

    mark(id, what, at = "") {
      const m = find(id);
      if (!m?.q) return false;
      if (what === "card") {
        // Off the card again: the agent's pick on it is let go (it comes back only if the agent picks it again).
        if (m.s === "card") { Object.assign(m, { s: "open", pick: "" }); card = null; return true; }
        const old = card !== null ? find(card) : null;
        if (old && old !== m) Object.assign(old, { s: "open", pick: "" }); // turned down: the pick on it goes too
        Object.assign(m, { s: "card", doneAt: "", done: 0 });
        card = m.id;
        return true;
      }
      if (what !== "answered" && what !== "skipped") return false;
      if (m.s === what) Object.assign(m, { s: "open", doneAt: "", done: 0 });
      else {
        Object.assign(m, { s: what, doneAt: at, done: ++doneSeq });
        if (card === m.id) card = null;
      }
      return true;
    },

    cardId() { return card; },
    view() {
      const onCard = card !== null ? find(card) : null;
      // The agent's newest pick that is still open (not on the card, answered or skipped).
      let pick = null;
      for (const m of messages) if (m.pick && m.s === "open" && (!pick || m.picked > pick.picked)) pick = m;
      return {
        phase: link.phase,
        name: link.name,
        reason: link.reason,
        note: link.note,
        asked: link.asked,
        picksEnabled: direct && Boolean(consent),
        messages: messages.map((m) => ({ ...m })),
        card: onCard ? { ...onCard } : null,
        pick: pick ? { ...pick } : null,
        open: messages.filter((m) => m.s === "open" || m.s === "card").length,
      };
    },
  };
}

/**
 * The "Connect Restream chat" button in the setup, from plain facts: the stream picked in "I stream with", the agent link's state,
 * the chat's view and the agent's name; inPanel for the chat panel's own button on the producer screen. off is the
 * reason it is switched off ("" when it can be pressed).
 */
export function chatButton({ stream, agent, chat, name, inPanel = false, canRequest = agent === "on" }) {
  // The panel's twin on the producer screen never names the setup's step: the setup is out of sight there.
  const noAgent = inPanel ? "Your agent is not connected. The chat comes through your agent." : "Connect your agent first (step 3).";
  const label = "Connect Restream chat";
  if (stream !== "restream") return { state: null, text: label, tip: "", off: "Viewer chat works with Restream streams only." };
  if (chat.phase === "on") return { state: "ok", text: "Restream chat connected ✓", tip: `${chat.name || name} reads your Restream chat. Disconnect chat.`, off: "" };
  if (chat.phase === "waiting") return { state: "busy", text: "Chat · waiting for your live stream", tip: `${chat.name || name}: ${chat.note}. Disconnect chat.`, off: "" };
  if (chat.phase === "asking" && (agent === "on" || agent === "waiting")) return { state: "busy", text: "Connecting chat…", tip: `Waiting for ${chat.name || name} to read your Restream chat.`, off: "" };
  if (chat.phase === "failed") return { state: "error", text: "Chat not connected · try again", tip: chat.reason, off: canRequest ? "" : noAgent };
  if (agent === "elsewhere") return { state: null, text: label, tip: "", off: "Your agent is connected in another tab." };
  if (agent !== "on") return { state: null, text: label, tip: "", off: noAgent };
  return { state: null, text: label, tip: `${name} reads your Restream chat with its own Restream connection and shows it here. Nothing is stored.`, off: "" };
}
