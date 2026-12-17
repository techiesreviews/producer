import { CALL_STATUS } from "./protocol.mjs";

// One click sets up the Prompter too (TOOLS-464, option a): with "Show questions on my Prompter too" on, the connect
// click also gets a token from the Prompter's own /api/agent-token (it answers CORS for this site's two addresses only),
// puts it in the copied line or message for the agent, and opens the Prompter linked (`#producer`). The token never
// travels in an address: the Prompter tab says ready to the page that opened it, and only that tab, at the Prompter's
// address, gets the token by message, once. The tab tells its link state back (never the token); Disconnect here tells
// it to disconnect too, so its token gets 401 from then on. Nothing is stored: a reload starts over.
// The message names and the address match the Prompter's src/wire.mjs (PRODUCER_MESSAGES, PRODUCER_ORIGINS).
// The inlined page script keeps this file's code as it is (the build drops only `export`).

/** The Prompter's address: the one outside address this page calls (its CSP connect-src names it, nothing wider). */
export const PROMPTER_ORIGIN = "https://prompter.techies.tools";
/** The messages between this page and the Prompter tab it opened. */
export const PROMPTER_MESSAGES = { ready: "prompter:ready", token: "prompter:token", link: "prompter:link", disconnect: "prompter:disconnect" };

/** The switch's own words: the setting, and the reasons it shows on itself, in the host's words. */
export const PROMPTER_SW = "Show questions on my Prompter too";
export const PROMPTER_TIPS = {
  fetching: "Getting your Prompter ready…",
  opened: "Opening your Prompter…",
  waiting: "Your Prompter is open. Waiting for your agent to link to it.",
  on: "Your agent is linked to your Prompter: your questions show there too.",
  elsewhere: "Your Prompter is linked in another of its tabs.",
  failed: "Your Prompter could not be reached. Your questions show here only.",
  stopped: "Your Prompter is disconnected. Retry to link it again.",
  blocked: "Your browser blocked the Prompter tab. Click to open it.",
  held: "Copy the message first, then click to open your Prompter.",
  ended: "Your Prompter tab disconnected. Your questions show here only.",
};
/** The link's turns a screen reader hears on #prompterSay; the steps on the way there stay quiet. */
export const PROMPTER_SAID = ["on", "elsewhere", "failed", "stopped", "blocked", "held", "ended"];
const PROMPTER_IDLE_ON = "On: connecting also opens your Prompter, linked, and your agent shows its questions there.";
const PROMPTER_IDLE_OFF = "Off: your agent shows its questions here only.";
/** The tab waits for a click on the control (the browser blocked it, or the copy failed). */
const ASKS = ["blocked", "held", "failed", "stopped"];
/** The states that draw a breathing dot while the tab opens and waits for the agent. */
const BUSY = ["fetching", "opened", "waiting"];

/** Whether the tab waits for a click on the control. */
export function prompterAsks(state) {
  return ASKS.includes(state);
}

/**
 * What the Prompter switch shows for one link state, as plain data: the page draws it, so nothing here touches the page.
 * `state` is prompter.view().state, `agentState` the agent's, and `on` the switch's own setting.
 * `asks`: the tab waits for a click on the control; `locked`: an agent is connecting or connected, so the switch cannot
 * change (recovery still can); `checked` is null while it asks, because it is a button then, not a switch.
 */
export function prompterSwitchView({ state, agentState, on }) {
  const asks = prompterAsks(state);
  const locked = agentState !== "off" && !asks;
  return {
    asks,
    locked,
    role: asks ? "button" : "switch",
    checked: asks ? null : on,
    text: asks ? (["failed", "stopped"].includes(state) ? "Retry my Prompter" : "Open my Prompter") : PROMPTER_SW,
    tip: `${PROMPTER_TIPS[state] ?? (on ? PROMPTER_IDLE_ON : PROMPTER_IDLE_OFF)}${locked ? " Disconnect first to change it." : ""}`,
    mark: BUSY.includes(state) ? "think" : state === "on" ? "ok" : null,
    said: PROMPTER_SAID.includes(state) ? PROMPTER_TIPS[state] : "",
  };
}

/** A Prompter token, or null: it goes inside single quotes in a shell line, so nothing but its own shape is taken. */
export function prompterToken(value) {
  return typeof value === "string" && /^tp1-[0-9a-z]{4,12}-[A-Za-z0-9_-]{20,64}$/.test(value) ? value : null;
}

/**
 * How long the connect click waits for the Prompter's token: past it, the producer's own line or message goes without
 * the Prompter (a Prompter that hangs must not hold it back, nor use up the click's time for the copy and the new tab).
 */
export const PROMPTER_TOKEN_MS = 3000;

/** The link states the Prompter tab reports. Its "off" after the link began reads "ended" here. */
const TAB_STATES = ["waiting", "on", "elsewhere", "off"];
/** The states of a tab that is open and holds this round's token. */
const LIVE = ["opened", "waiting", "on", "elsewhere"];
/** The states with a token in hand that no tab holds yet: the next click uses it again (the Prompter has no route to revoke one). */
const UNOPENED = ["ready", "blocked", "held"];

/**
 * The Prompter half of one connection. `net.token()` asks the Prompter's token route (its HTTP Response), `net.open(url,
 * name)` opens the tab (window.open: a window, or null when the browser blocks it); `onChange(view)` after each change;
 * `timers` (setInterval, clearInterval) watch the open tab for closing.
 * States: off, fetching (the token is on its way), ready (token in hand, no tab yet), failed (no token), blocked (the
 * browser stopped the new tab; open() again from a fresh click), held (the copy failed: the tab waits for a click on the
 * switch), opened (the tab is loading), then the tab's own: waiting (for the agent), on (the agent is linked there),
 * elsewhere (a newer Prompter tab took it), ended (the tab disconnected or was closed), stopped (intentional Stop;
 * explicit Retry can prepare a fresh connection).
 * Use: `prepare()` in the connect click (resolves to the token or null, null too after PROMPTER_TOKEN_MS), `open()` once
 * the click's copy is done (`hold()` when it failed),
 * `heard(event)` for each window message, `disconnect()` for Disconnect, leaving the page or a failed connection.
 * `setProjectionEnabled(true)` grants delivery only after the solo show type is locked; guest queues stay agent-owned.
 */
export function createPrompterLink({ net, onChange, onTaps = () => {}, timers = globalThis, now = () => Date.now() }) {
  const link = { state: "off", token: null, tab: null, sent: false, round: 0, pending: null, watch: 0 };
  const set = (state) => { if (link.state !== state) { link.state = state; onChange(view()); } };
  const view = () => ({ state: link.state });
  const unwatch = () => { if (link.watch) timers.clearInterval(link.watch); link.watch = 0; };

  let projection = Promise.resolve();
  let projecting = false;
  let wanted = 0;
  let lastCue = '';
  let desired = null;
  let clears = 0;
  let cleared = 0;
  let connection = 0;
  let projectionEnabled = false;
  let ownership = 0;
  let reclaiming = false;
  // The host's show type explicitly grants browser ownership. Guest queues belong to the agent.
  function setProjectionEnabled(enabled) {
    if (projectionEnabled === enabled) return;
    projectionEnabled = enabled;
    ownership++;
    desired = null; wanted++; lastCue = ''; clears = enabled && reclaiming ? 1 : 0; cleared = 0;
    resumeProjection?.();
  }
  const attempts = [];
  const ready = () => projectionEnabled && link.token && link.tab && ['waiting', 'on'].includes(link.state);
  let resumeProjection = null;
  const pause = ms => new Promise(resolve => {
    let timer;
    const resume = () => {
      (timers.clearTimeout ?? clearTimeout)(timer);
      if (resumeProjection === resume) resumeProjection = null;
      resolve();
    };
    resumeProjection = resume;
    timer = (timers.setTimeout ?? setTimeout)(resume, ms);
  });
  // Match the target's sliding windows. Pushes leave one request for an immediate clear.
  // This includes canceled/replaced no-tab attempts, not just retries of one cue.
  function capacity(cue) {
    const time = now();
    while (attempts.length && time - attempts[0] >= 60_000) attempts.shift();
    let delay = 0;
    for (const [ms, limit] of [[10_000, cue ? 9 : 10], [60_000, cue ? 59 : 60]]) {
      const recent = attempts.filter(at => time - at < ms);
      if (recent.length >= limit) delay = Math.max(delay, recent[recent.length - limit] + ms - time);
    }
    return delay;
  }
  function project(cue) {
    if (!projectionEnabled) return projection;
    const text = cue?.text ?? '';
    const changed = text !== (desired?.text ?? '');
    if (changed) {
      wanted++;
      // The target preserves an open reading cue on push. Replacements must clear it first.
      if (!cue || desired) clears++;
    }
    desired = cue;
    if (changed) resumeProjection?.();
    return flushProjection();
  }
  // Clear barriers survive unready/elsewhere states until the actual target acknowledges them.
  // One drain owns delivery, so an acknowledgment cannot race a replacement or another drain.
  function flushProjection() {
    if (projecting || !ready() || (cleared === clears && (desired?.text ?? '') === lastCue)) return projection;
    projecting = true;
    const token = link.token;
    const round = link.round;
    const owner = ownership;
    projection = projection.then(async () => {
      try {
        while (round === link.round && owner === ownership && ready()) {
          const clear = cleared < clears;
          const cue = clear || reclaiming ? null : desired;
          if (!clear && (cue?.text ?? '') === lastCue) return;
          const version = wanted;
          const clearThrough = clears;
          const operationConnection = connection;
          for (let attempt = 0; attempt < 12;) {
            if (round !== link.round || owner !== ownership || !ready()) return;
            if (connection !== operationConnection || (cue && (reclaiming || version !== wanted))) break;
            const delay = capacity(cue);
            if (delay > 0) { await pause(delay); continue; }
            const deliveryConnection = connection;
            const owned = !reclaiming;
            let result;
            // The target counts arrival, which can be later than send. Completion is
            // a conservative bound for both windows, including no-tab and failed calls.
            try { result = await net.project(token, cue); }
            finally { attempts.push(now()); }
            if (round !== link.round || owner !== ownership) return;
            if (result?.ok) {
              // The original tab can lose and regain the relay while this request
              // travels. An acknowledgment from that interval cannot clear its barrier.
              if (owned && deliveryConnection === connection) {
                lastCue = cue?.text ?? '';
                if (clear) cleared = clearThrough;
              }
              onTaps(result);
              // Recalculate the barrier after any tab change. Never retry a captured
              // push while reclaiming, even when its old HTTP request succeeded.
              if (deliveryConnection !== connection || (cue && reclaiming)) break;
              // A clear can wake the original tab into "on", which only that tab reports
              // after receiving a relay call or the relay's remembered agent. A waiting
              // tab has no such proof: another tab may have answered this HTTP request.
              // Keep the barrier and probe with clears only until proof arrives. Never
              // treat that probe's acknowledgment as the original tab's fresh clear.
              if (reclaiming) {
                if (++attempt === 12) throw Error('unconfirmed');
                await pause(1500);
                continue;
              }
              break;
            }
            // Pushes retry only confirmed non-delivery. Unknown delivery still detaches.
            if (result?.retry !== CALL_STATUS.noTab || ++attempt === 12) throw Error('unconfirmed');
            if (connection !== operationConnection || (cue && (reclaiming || version !== wanted))) break;
            await pause(1500);
          }
        }
      } catch {
        if (round !== link.round || owner !== ownership) return;
        disconnect();
        set('failed');
      } finally {
        projecting = false;
        if ((round !== link.round || owner !== ownership) && ready()) flushProjection();
      }
    });
    return projection;
  }

  function prepare() {
    // A second click while the tab is open and linking: it already holds this token, so both stay.
    if (link.token && link.tab && !link.tab.closed && LIVE.includes(link.state)) return Promise.resolve(link.token);
    // A token no tab took yet (the tab was blocked, held back or not opened): the same one again, never a second left working.
    if (link.token && !link.tab && UNOPENED.includes(link.state)) { set("ready"); return Promise.resolve(link.token); }
    // A second click while the token is still on its way: the same request, never a second token.
    if (!link.pending) link.pending = ask();
    return link.pending;
  }

  async function ask() {
    unwatch();
    const round = ++link.round;
    wanted++; lastCue = ''; clears = 0; cleared = 0; reclaiming = false;
    link.token = null;
    link.tab = null;
    link.sent = false;
    set("fetching");
    let token = null;
    let timer;
    try {
      const ask = (async () => {
        const res = await net.token();
        return res.ok ? prompterToken((await res.json())?.token) : null;
      })();
      const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), PROMPTER_TOKEN_MS); });
      token = await Promise.race([ask, late]);
    } catch { /* the network or the Prompter is down: failed below */ } finally { clearTimeout(timer); }
    if (round !== link.round) return null; // Disconnect came first: the late token is dropped
    link.pending = null;
    link.token = token;
    set(token ? "ready" : "failed");
    return token;
  }

  function open() {
    if (!link.token || link.tab) return;
    // Always a new tab: an older Prompter tab reused by name would only change its hash, so it would never load again
    // and say ready.
    const tab = net.open(`${PROMPTER_ORIGIN}/#producer`, "_blank");
    if (!tab) { set("blocked"); return; }
    link.tab = tab;
    link.sent = false;
    set("opened");
    // A tab the host closes says nothing on its way out, so it is looked at: once closed, the link reads ended and
    // nothing here still says the Prompter is connected.
    link.watch = timers.setInterval(() => {
      if (link.tab !== tab || !tab.closed) return;
      unwatch();
      link.tab = null;
      link.token = null;
      link.sent = false;
      set("ended");
    }, 1000);
  }

  // The copy failed and the message box holds the text to copy by hand: a new tab now would take its focus, so the
  // switch opens it from a click instead.
  function hold() {
    if (link.token && !link.tab) set("held");
  }

  function heard(e) {
    if (!link.tab || e.origin !== PROMPTER_ORIGIN || !e.source || e.source !== link.tab) return;
    const type = e.data?.type;
    if (type === PROMPTER_MESSAGES.ready && link.token && !link.sent) {
      link.sent = true;
      link.tab.postMessage({ type: PROMPTER_MESSAGES.token, token: link.token }, PROMPTER_ORIGIN);
    } else if (type === PROMPTER_MESSAGES.link && TAB_STATES.includes(e.data.state)) {
      if (e.data.state === "elsewhere" && link.state !== "elsewhere") {
        connection++;
        reclaiming = true;
        if (projectionEnabled) clears++;
        lastCue = '';
      }
      if (e.data.state === "on" && reclaiming) {
        connection++;
        reclaiming = false;
      }
      set(e.data.state === "off" ? "ended" : e.data.state);
      if (ready()) { resumeProjection?.(); flushProjection(); }
      else resumeProjection?.();
    }
  }

  // Stop still retires the token and target immediately. Recovery is a fresh, explicit click.
  function disconnect({ retry = false } = {}) {
    const recover = retry && link.state !== "off";
    desired = null;
    wanted++; lastCue = ''; clears = 0; cleared = 0;
    link.round += 1;
    resumeProjection?.();
    link.pending = null;
    unwatch();
    if (link.tab) {
      try { link.tab.postMessage({ type: PROMPTER_MESSAGES.disconnect }, PROMPTER_ORIGIN); } catch { /* the tab is closed */ }
    }
    link.token = null;
    link.tab = null;
    link.sent = false;
    set(recover ? "stopped" : "off");
  }

  return { prepare, open, hold, heard, disconnect, view, project, setProjectionEnabled };
}
