// The room between a computer and its tablet, held by a Relay object of its own (named by the code, see pairRoomName).
// It stores one note, never the show: { createdAt, expiresAt, host, tablet }, the last two scrambled tickets, so a side
// that drops off the network can come back without a new code. The screen and the taps pass through memory.
import { PAIR_CLOSE, PAIR_CODE_MS, PAIR_LIMITS, PAIR_PROTOCOL, PAIR_SIDE } from "./pair-protocol.mjs";
import { RELAY_CLOSE, TOKEN_MAX_AGE_MS } from "./protocol.mjs";

const SALT = "techies-producer/pair/v1";
const NOTE = "pair";
const TAG = { [PAIR_SIDE.host]: "pair-host", [PAIR_SIDE.tablet]: "pair-tablet" };

const hex = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${SALT}|${text}`))), (b) => b.toString(16).padStart(2, "0")).join("");
/** The room's object name: a salted SHA-256 of the code, so the object never sees the code itself. */
export const pairRoomName = (code) => hex(`room|${code}`);
const newTicket = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function createPairRoom(ctx, now) {
  const sockets = (side) => ctx.getWebSockets(TAG[side]);
  const send = (side, message) => {
    const text = typeof message === "string" ? message : JSON.stringify(message);
    for (const ws of sockets(side)) { try { ws.send(text); } catch { /* closed */ } }
  };
  const close = (ws, code, reason) => { try { ws.close(code, reason); } catch { /* closed */ } };
  const note = async () => {
    const kept = (await ctx.storage.get(NOTE)) ?? null;
    return kept && now() < kept.expiresAt ? kept : null;
  };
  async function save(kept) {
    await ctx.storage.put(NOTE, kept);
    await ctx.storage.setAlarm(kept.expiresAt);
  }
  async function finish(reason) {
    for (const side of Object.values(PAIR_SIDE)) for (const ws of sockets(side)) close(ws, RELAY_CLOSE.ended, reason);
    await ctx.storage.deleteAlarm();
    await ctx.storage.deleteAll();
  }
  /** Lets a side in: its older socket goes, and it hears whether the other side is here. */
  function enter(side, server, hello) {
    const other = side === PAIR_SIDE.host ? PAIR_SIDE.tablet : PAIR_SIDE.host;
    for (const old of sockets(side)) close(old, RELAY_CLOSE.elsewhere, "Open elsewhere");
    ctx.acceptWebSocket(server, [TAG[side]]);
    for (const message of hello) { try { server.send(JSON.stringify(message)); } catch { /* closed */ } }
    try { server.send(JSON.stringify({ type: "other", on: sockets(other).length > 0 })); } catch { /* closed */ }
    send(other, { type: "other", on: true });
  }

  return {
    /** A side connects. A computer without a ticket starts the room (409 when the code is already in use). */
    async connect({ side, code, ticket }) {
      // The scrambling happens before the note is read: nothing may come between reading it and writing it, or two
      // tablets could both use one code.
      const fresh = ticket ? "" : newTicket();
      const scrambled = await hex(`ticket|${ticket || fresh}`);
      const kept = await note();
      const starts = side === PAIR_SIDE.host && !ticket;
      if (starts && kept) return new Response("This code is in use", { status: 409 });
      const [client, server] = Object.values(new WebSocketPair());
      const response = new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": PAIR_PROTOCOL } });
      if (starts) {
        const at = now();
        await save({ createdAt: at, expiresAt: at + PAIR_CODE_MS, host: scrambled, tablet: null });
        enter(side, server, [{ type: "code", code, ticket: fresh, endsInMs: PAIR_CODE_MS }]);
      } else if (kept && (ticket ? kept[side] === scrambled : kept.tablet === null)) {
        // The code is used up by the first tablet; the room then lasts as long as an agent's token.
        if (!ticket) await save({ ...kept, tablet: scrambled, expiresAt: kept.createdAt + TOKEN_MAX_AGE_MS });
        enter(side, server, ticket ? [] : [{ type: "joined", ticket: fresh }]);
      } else {
        server.accept();
        server.close(ticket ? RELAY_CLOSE.ended : PAIR_CLOSE.refused, "No such code");
      }
      return response;
    },

    /** The screen goes to the tablet and a tap to the computer; "end" from either side closes the room. */
    async message(ws, data) {
      const side = ctx.getTags(ws).includes(TAG.host) ? PAIR_SIDE.host : PAIR_SIDE.tablet;
      if (typeof data !== "string" || data.length > PAIR_LIMITS[side]) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message?.type === "end") return finish("disconnected");
      if (side === PAIR_SIDE.host && message?.type === "screen") send(PAIR_SIDE.tablet, data);
      if (side === PAIR_SIDE.tablet && message?.type === "tap") send(PAIR_SIDE.host, data);
    },

    /** A side is gone (its page closed, or the network dropped): the other hears it, and the room waits. */
    closed(ws, code) {
      close(ws, code === 1005 || code === 1006 ? 1000 : code, "bye");
      const [side, other] = ctx.getTags(ws).includes(TAG.host) ? [PAIR_SIDE.host, PAIR_SIDE.tablet] : [PAIR_SIDE.tablet, PAIR_SIDE.host];
      if (!sockets(side).some((s) => s !== ws)) send(other, { type: "other", on: false });
    },

    /** The code or the room is past its time. */
    async alarm() {
      const kept = await note();
      if (kept) return ctx.storage.setAlarm(kept.expiresAt);
      return finish("expired");
    },
  };
}

/** Whether a Relay object is such a room: by its note (the alarm) or by a socket's tag. */
export const isPairRoom = async (ctx) => Boolean(await ctx.storage.get(NOTE));
export const isPairSocket = (ctx, ws) => ctx.getTags(ws).some((tag) => Object.values(TAG).includes(tag));
