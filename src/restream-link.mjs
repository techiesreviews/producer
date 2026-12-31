// Restream's receive-only socket. Everything belongs to this tab's memory and is forgotten on disconnect.
const RS_CHAT_URL = "wss://chat.api.restream.io/ws";
const RS_SOURCES = { 2: "Twitch", 13: "YouTube", 19: "Facebook", 20: "Facebook", 24: "DLive", 25: "Discord", 26: "LinkedIn", 27: "Trovo", 28: "X", 29: "Kick", 33: "Rumble" };
const RS_TEXT_TYPES = { 1: 25, 2: 24, 4: 2, 5: 13, 7: 13, 11: 19, 13: 20, 21: 26, 22: 27, 23: 13, 24: 28, 25: 29, 32: 33 };
const rsLine = (v, max) => typeof v === "string" && [...v].length <= max ? v.replace(/\s+/g, " ").trim() : "";

/** Only documented public text events. No images, markup, arbitrary upstream errors or unknown event types. */
export function readRestreamEvent(raw) {
  if (typeof raw !== "string" || raw.length > 32_768) return null;
  let action;
  try { action = JSON.parse(raw); } catch { return null; }
  const p = action?.payload, e = p?.eventPayload;
  if (action?.action !== "event" || !e || RS_TEXT_TYPES[p.eventTypeId] !== p.eventSourceId || !RS_SOURCES[p.eventSourceId]
    || e.contentModifiers?.whisper || e.bot === true || !Number.isFinite(action.timestamp) || action.timestamp < 0 || action.timestamp > 8_640_000_000_000) return null;
  const text = rsLine(e.text, 500);
  const author = rsLine(e.author?.displayName ?? e.author?.nickname ?? e.author?.name ?? e.author?.username ?? "Viewer", 60);
  const connection = rsLine(p.connectionIdentifier, 300);
  if (!text || !author || !connection) return null;
  const time = new Date(action.timestamp * 1000).toISOString();
  // eventIdentifier alone is not unique. Prefer the source's message id, otherwise use source/connection/time/content.
  const sourceId = rsLine(e.liveChatMessageId ?? e.twitchMessageId, 300);
  const key = JSON.stringify([p.eventSourceId, connection, sourceId || [action.timestamp, author, text]]);
  return { author, text, platform: RS_SOURCES[p.eventSourceId], time, key };
}

export function restreamButton({ stream, link }) {
  const text = "Connect Restream chat";
  const off = stream !== "restream" ? "Viewer chat works with Restream streams only. Wave.video does not share its chat with Producer." : "";
  if (off) return { text, off, state: null, tip: off };
  if (link.available === false) return { text: "Restream chat · not available yet", state: null, off: "Restream sign-in is not configured for this address yet.", tip: "" };
  if (link.phase === "waiting" && link.reason) return { text: "Restream signed in · check live stream", state: "error", tip: `${link.reason} Disconnect and clear chat.`, off: "" };
  const stays = "Chat stays on this computer unless you turn on AI picks.";
  const active = `${link.established ? "Disconnect and clear chat." : "Disconnect."} ${stays}`; // before a first opening a press keeps the questions
  const states = {
    signing: ["Signing in to Restream…", "busy", "Cancel sign-in"],
    connecting: ["Connecting chat…", "busy", active],
    waiting: ["Restream signed in · waiting for messages", "ok", active],
    on: ["Restream chat connected ✓", "ok", active],
    reconnecting: ["Restream chat · reconnecting…", "busy", active],
    failed: ["Chat not connected · try again", "error", link.reason],
  };
  const [label, state, tip] = states[link.phase] ?? [text, null, link.reason || "No AI. Nothing is stored."];
  return { text: label, state, tip, off: link.available === null ? "Checking Restream sign-in availability." : "" };
}

/** net.request is this site's JSON proxy; net.socket never sends. open must run inside the user's click. */
export function createRestreamLink({ net, origin, open, onChange = () => {}, onMessage = () => {}, timers = globalThis, now = () => Date.now() }) {
  let phase = "off", reason = "", available = true, epoch = 0, established = false;
  // The first open establishes the session. Later refresh/reconnect handshakes remain part of that session.
  let popup = null, pending = null, pair = null, ws = null, retry = 0;
  let refreshJob = 0, retryJob = 0, heartbeatJob = 0, signJob = 0, popupJob = 0;
  const seen = new Map();
  const destinations = new Map();
  const closedDestinations = new Set();
  const retiredConnections = new Set();
  const destinationProblem = () => closedDestinations.size || [...destinations.values()].some((d) => d.status === "error")
    ? "A Restream destination is not connected. Check your live stream in Restream." : "";
  const view = () => ({ phase, reason, available, established });
  const set = (p, r = "") => { phase = p; reason = r; onChange(view()); };
  function closeSocket() {
    const old = ws; ws = null;
    timers.clearTimeout(heartbeatJob);
    try { old?.close(); } catch { /* already closed */ }
  }
  function clear() {
    for (const id of [refreshJob, retryJob, heartbeatJob, signJob, popupJob]) timers.clearTimeout(id);
    closeSocket(); popup?.close(); popup = null; pending = null;
  }
  async function revoke(value) {
    if (!value?.refreshToken) return;
    await net.request("disconnect", { refreshToken: value.refreshToken });
  }
  function fail(message) {
    const old = pair; pair = null; epoch++; clear();
    set("failed", message);
    if (old) void revoke(old).catch(() => {}); // The failed session is stopped and its error is visible; best-effort cleanup must not replace that failure.
  }
  function dropped(socket, version) {
    if (ws !== socket || version !== epoch) return;
    closeSocket();
    if (++retry > 6) { fail("Restream chat could not reconnect. Check your connection, then sign in again."); return; }
    set("reconnecting");
    retryJob = timers.setTimeout(() => { if (version === epoch) connectSocket(version); }, Math.min(1000 * 2 ** (retry - 1), 30_000));
  }
  function connectSocket(version) {
    if (version !== epoch || !pair) return;
    closeSocket();
    destinations.clear(); closedDestinations.clear();
    let socket;
    try { socket = net.socket(`${RS_CHAT_URL}?accessToken=${encodeURIComponent(pair.accessToken)}`); } catch { fail("Restream chat could not open. Try signing in again."); return; }
    ws = socket;
    const alive = () => ws === socket && version === epoch;
    const heartbeat = () => {
      timers.clearTimeout(heartbeatJob);
      heartbeatJob = timers.setTimeout(() => dropped(socket, version), 60_000);
    };
    heartbeat(); // bounds the opening handshake too
    socket.addEventListener("open", () => { if (alive()) { established = true; set("waiting"); heartbeat(); } });
    socket.addEventListener("message", ({ data }) => {
      if (!alive() || typeof data !== "string" || data.length > 32_768) return;
      let action; try { action = JSON.parse(data); } catch { return; }
      if (action?.action === "heartbeat") { heartbeat(); retry = 0; return; }
      if (action?.action === "connection_info" || action?.action === "connection_closed") {
        const p = action.payload;
        const uuid = rsLine(p?.connectionUuid, 300);
        if (!uuid) return;
        if (action.action === "connection_info") {
          const identifier = rsLine(p.connectionIdentifier, 300);
          if (!identifier || !["connecting", "connected", "error"].includes(p.status)) return;
          if (retiredConnections.has(uuid)) return;
          const previous = destinations.get(identifier);
          if (previous && previous.uuid !== uuid) retiredConnections.add(previous.uuid);
          destinations.set(identifier, { uuid, status: p.status });
          closedDestinations.delete(identifier);
        } else {
          const current = [...destinations.entries()].find(([, d]) => d.uuid === uuid);
          if (!current) return; // A replaced or unknown connection cannot close its successor.
          retiredConnections.add(uuid);
          destinations.delete(current[0]);
          closedDestinations.add(current[0]);
        }
        heartbeat();
        const problem = destinationProblem();
        set(problem ? "waiting" : phase, problem);
        return;
      }
      const message = readRestreamEvent(data);
      if (!message) return;
      heartbeat(); retry = 0;
      const problem = destinationProblem();
      set(problem ? "waiting" : "on", problem);
      if (seen.has(message.key)) return;
      seen.set(message.key, true);
      if (seen.size > 4000) seen.delete(seen.keys().next().value);
      onMessage(message);
    });
    socket.addEventListener("error", () => dropped(socket, version));
    socket.addEventListener("close", () => dropped(socket, version));
  }
  async function accept(value, version) {
    if (!value || typeof value.accessToken !== "string" || typeof value.refreshToken !== "string" || !Number.isFinite(value.expiresIn) || value.expiresIn < 60) throw Error("session");
    if (version !== epoch) { await revoke(value).catch(() => {}); return; } // This obsolete grant was never adopted; cleanup failure must not change the newer session or expose token details.
    pair = value;
    timers.clearTimeout(retryJob);
    timers.clearTimeout(refreshJob);
    refreshJob = timers.setTimeout(async () => {
      if (version !== epoch || !pair) return;
      try { await accept(await net.request("refresh", { refreshToken: pair.refreshToken }), version); }
      catch { if (version === epoch) fail("Restream sign-in expired. Sign in again to continue reading chat."); }
    }, Math.max(1000, (value.expiresIn - 30) * 1000));
    set("connecting"); connectSocket(version);
  }
  return {
    view,
    async configuration() {
      available = null; onChange(view());
      try { available = (await net.request("configuration")).available === true; }
      catch { available = true; set("failed", "Restream sign-in availability could not be checked. Try again."); }
      onChange(view());
    },
    async connect() {
      if (available === false || !["off", "failed"].includes(phase)) return;
      epoch++; const version = epoch;
      clear(); pair = null; established = false; destinations.clear(); closedDestinations.clear(); retiredConnections.clear(); retry = 0;
      popup = open();
      if (!popup) { set("failed", "Your browser blocked the Restream window. Allow pop-ups, then try again."); return; }
      set("signing");
      const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
      const challenge = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
      try {
        const value = await net.request("start", { challenge });
        if (version !== epoch) return;
        const login = new URL(value.url);
        if (login.origin !== "https://api.restream.io" || login.pathname !== "/login" || typeof value.state !== "string" || !value.state) throw Error("login");
        pending = { state: value.state, verifier, expires: now() + 300_000 };
        popup.location.replace(value.url);
        signJob = timers.setTimeout(() => { if (version === epoch) fail("Restream sign-in timed out. Try again."); }, 300_000);
        const watch = () => {
          if (version !== epoch || !pending) return;
          if (popup?.closed) { fail("Restream sign-in was cancelled. Try again."); return; }
          popupJob = timers.setTimeout(watch, 500);
        };
        popupJob = timers.setTimeout(watch, 500);
      } catch { if (version === epoch) fail("Restream sign-in could not start. Try again later."); }
    },
    async callback(event) {
      if (!pending || event.origin !== origin || event.source !== popup || event.data?.type !== "producer-restream") return;
      const request = pending, version = epoch, { code, state } = event.data;
      pending = null;
      clear();
      if (!code || typeof code !== "string" || code.length > 2048 || state !== request.state || request.expires <= now()) { fail("Restream sign-in was cancelled, expired or did not match. Try again."); return; }
      set("connecting");
      try { await accept(await net.request("exchange", { code, state, verifier: request.verifier }), version); }
      catch { if (version === epoch) fail("Restream sign-in failed. Try again."); }
    },
    async disconnect() {
      const old = pair; pair = null; established = false; epoch++; clear(); seen.clear(); destinations.clear(); closedDestinations.clear(); retiredConnections.clear(); set("off");
      try { await revoke(old); }
      catch { if (phase === "off") set("off", "Chat stopped here. Restream could not confirm sign-out. Remove Producer from your Restream applications if needed."); }
    },
  };
}
