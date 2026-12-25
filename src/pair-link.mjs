// One side of a paired computer and tablet (TOOLS-173, src/pair-protocol.mjs): asks for a code or uses one, and comes back
// by itself after a dropped network with the ticket it was given. The code and the ticket stay in this page's memory.
import { PAIR_CLOSE, PAIR_SIDE, pairProtocols } from "./pair-protocol.mjs";
import { RELAY_CLOSE } from "./protocol.mjs";

/** The room answers this keepalive itself. No sign of life for two of them: the network is gone, so connect again. */
export const PAIR_PING_MS = 20_000;
const PAIR_RETRY_MAX_MS = 10_000;
/** Tries to tell the room that this side disconnected while its network was away: about five minutes. */
const PAIR_BYE_TRIES = 30;
/** The room answers a goodbye by closing the socket. No answer in this time: the network is gone. */
const PAIR_BYE_MS = 5_000;
const pairWait = (tries) => Math.min(PAIR_RETRY_MAX_MS, 500 * 2 ** tries);

/**
 * createPairLink({ side, socket(protocols), onChange(view), onFresh(), onMessage(message), timers }). view() is { state, code }:
 * off; opening (asking for a code, or trying one); waiting (a computer's code nobody typed yet); on (both sides are here);
 * away (the other side dropped off); lost (this side did, and tries again); failed (no connection at all); refused (no
 * such code); tries (too many codes typed); ended (either side disconnected, or the time is up). onFresh() is called each
 * time the other side comes in, also when this side never noticed it was gone: its page may have missed something.
 */
export function createPairLink({ side, socket, onChange = () => {}, onFresh = () => {}, onMessage = () => {}, timers = globalThis }) {
  let state = "off";
  let code = "";
  let ticket = "";
  let ws = null;
  let met = false; // the other side was here before
  let alive = false; // something came in since the last keepalive
  let retry = 0;
  let retryTimer;
  let pingTimer;

  const view = () => ({ state, code });
  function set(next) {
    if (next === state) return;
    state = next;
    onChange(view());
  }
  function rest(next) {
    timers.clearTimeout(retryTimer);
    timers.clearInterval(pingTimer);
    const old = ws;
    ws = null;
    try { old?.close(1000, "bye"); } catch { /* closed */ }
    code = "";
    ticket = "";
    met = false;
    retry = 0;
    set(next);
  }
  function dropped() {
    ws = null;
    timers.clearInterval(pingTimer);
    if (!ticket) return rest("failed");
    set("lost");
    timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(open, pairWait(retry++));
  }
  function heard(message) {
    if (message?.type === "code" || message?.type === "joined") {
      if (message.type === "code") code = message.code;
      ticket = message.ticket;
    } else if (message?.type === "other") {
      met ||= message.on;
      set(message.on ? "on" : met || side === PAIR_SIDE.tablet ? "away" : "waiting");
      if (message.on) onFresh();
    } else if (message?.type !== "pong") onMessage(message);
  }
  /** Tells the room it is over, on this socket or (with a ticket) on a new one, until the room confirms it. */
  function goodbye(held, sock, tries = 0) {
    let done = false;
    const again = () => {
      if (done) return;
      done = true;
      if (held.ticket && tries < PAIR_BYE_TRIES) timers.setTimeout(() => goodbye(held, connect(held), tries + 1), pairWait(tries));
    };
    const end = () => {
      try { sock.send('{"type":"end"}'); } catch { /* closed: its close event tries again */ }
      timers.setTimeout(() => {
        if (done) return;
        again();
        try { sock.close(1000, "bye"); } catch { /* closed */ }
      }, PAIR_BYE_MS);
    };
    if (!sock) return again();
    sock.addEventListener("close", (e) => { if (e.code === RELAY_CLOSE.ended || e.code === PAIR_CLOSE.refused) done = true; else again(); });
    if (sock.readyState === 1) end(); else sock.addEventListener("open", end);
  }
  function connect(held) {
    try { return socket(pairProtocols({ side, ...held })); } catch { return null; }
  }
  function open() {
    timers.clearTimeout(retryTimer);
    const sock = connect({ code, ticket });
    if (!sock) return dropped();
    ws = sock;
    alive = true;
    timers.clearInterval(pingTimer);
    pingTimer = timers.setInterval(() => {
      if (!alive) { try { sock.close(); } catch { /* closed */ } return dropped(); }
      alive = false;
      try { if (sock.readyState === 1) sock.send('{"type":"ping"}'); } catch { /* closed */ }
    }, PAIR_PING_MS);
    sock.addEventListener("message", (e) => {
      if (ws !== sock) return;
      alive = true;
      retry = 0;
      let message;
      try { message = JSON.parse(e.data); } catch { return; }
      heard(message);
    });
    sock.addEventListener("close", (e) => {
      if (ws !== sock) return;
      if (e.code === PAIR_CLOSE.refused) return rest("refused");
      if (e.code === PAIR_CLOSE.tries && !ticket) return rest("tries");
      if (e.code === RELAY_CLOSE.ended || e.code === RELAY_CLOSE.elsewhere) return rest("ended");
      dropped();
    });
  }

  return {
    view,
    /** A computer asks for a code; a tablet tries the one typed. */
    start(typed = "") {
      rest("opening");
      code = typed;
      open();
    },
    /** Disconnects both sides: the room is erased and the code and tickets are worth nothing. */
    stop() {
      const held = { code, ticket };
      const sock = ws?.readyState < 2 ? ws : null;
      if (sock) ws = null; // goodbye closes it, once the room heard
      rest("off");
      if (sock || held.ticket) goodbye(held, sock ?? connect(held));
    },
    /** The network or the page is back: try now rather than when the wait is over. */
    wake() {
      if (state === "lost") open();
    },
    /** True when the message went out to the other side. */
    send(message) {
      if (state !== "on" || ws?.readyState !== 1) return false;
      try { ws.send(JSON.stringify(message)); return true; } catch { return false; }
    },
  };
}
