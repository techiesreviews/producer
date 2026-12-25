// The computer's half of the tablet screen (TOOLS-173): reads what the producer screen shows, sends it when it changed, and
// presses the same buttons for a tap. The tablet decides nothing: a tap names what it was meant for, and does nothing when
// the computer shows something else by then.

/** Changes this close together travel as one. */
export const TABLET_SEND_MS = 120;
const TABLET_TEXT_MAX = 600;
const TABLET_NAME_MAX = 120;

export function tabletText(text, max = TABLET_TEXT_MAX) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`; // never half of a two-part character, as most emoji are
}
/** What a card is known by, short enough for a tap. It comes back as it went, so it is never cleaned up. */
export const tabletKey = (key) => (key ?? "").slice(0, TABLET_TEXT_MAX);
/** A button's own words, without the round "i" of a switched-off one. */
const tabletWords = (el) => tabletText([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(""));
const tabletButton = (el) => ({ text: tabletWords(el), off: el.getAttribute("aria-disabled") === "true" ? tabletText(el.dataset.tip) || "Not now." : "", busy: el.dataset.state === "busy" });
const tabletPart = (row) => (row ? tabletText(tabletWords(row.querySelector(".run__name")), TABLET_NAME_MAX) : "");

/** What the tablet draws, read from the page. `$` finds an element by id; `phase` is setup, live or ended. */
export function readTabletScreen($, { phase, key }) {
  const chip = (el) => (el ? { text: tabletText(el.textContent), accent: el.classList.contains("chip--accent") } : null);
  const delta = $("clockDelta");
  const rows = $("runList");
  return {
    type: "screen",
    phase,
    show: tabletText($("showLine").textContent),
    clock: $("clock").hidden ? null : { time: $("clockTime").textContent, runs: !delta.hidden, delta: delta.hidden ? "" : tabletWords(delta), said: tabletText(delta.querySelector(".sr")?.textContent), tone: delta.dataset.tone ?? "" },
    listen: {
      on: $("listen").dataset.on === "true",
      text: $("listenOn").hidden ? tabletText($("listenOff").textContent) : `Listening · ${tabletText($("listenSrc").textContent)}`,
      guest: $("guestChip").hidden ? null : { text: tabletText($("guestChip").textContent), ok: $("guestChip").classList.contains("chip--ok") },
      busy: $("stopBtn").dataset.state === "busy",
    },
    card: {
      title: tabletText($("nextTitle").textContent),
      key: tabletKey(key),
      main: tabletText($("qMain").textContent),
      empty: $("qMain").hasAttribute("data-empty"),
      why: $("qWhy").hidden ? "" : tabletText($("qWhy").textContent),
      source: $("qSrc").parentElement.hidden ? null : chip($("qSrc")),
      asked: tabletButton($("askedBtn")),
      skip: tabletButton($("skipBtn")),
      alts: ($("alts").hidden ? [] : [...$("alts").children]).map((b) => ({ act: b.dataset.act, text: tabletText(b.querySelector(".alt__q").textContent), why: tabletText(b.querySelector(".alt__why")?.textContent), chip: chip(b.querySelector(".chip")) })),
    },
    agent: $("nextFoot").hidden ? null : {
      light: $("thinkDot").className, says: $("thinkDot").getAttribute("aria-label") ?? "",
      suggest: tabletButton($("suggestBtn")), slow: $("slowBtn").getAttribute("aria-checked") === "true", turns: tabletText($("turnChip").textContent),
    },
    runs: $("runs").hidden ? null : {
      button: $("runBtn").hidden ? "" : tabletText($("runBtn").textContent),
      now: tabletPart(rows.querySelector('[data-s="now"]')),
      rows: [...rows.children].map((row) => ({
        name: tabletPart(row), planned: tabletText(row.querySelector(".run__planned")?.textContent), state: row.dataset.s,
        text: row.querySelector(".run__t").textContent, tone: row.querySelector(".run__t").dataset.tone ?? "",
        fill: Number(/scaleX\(([\d.]+)\)/.exec(row.querySelector(".run__bar > i").style.transform)?.[1] ?? 0),
      })),
    },
  };
}

/** Presses the computer's own button for a tap. False when the tap was for something the computer no longer shows. */
export function pressForTablet($, tap, { phase, key }) {
  const press = (el) => { el.click(); return true; };
  if (phase !== "live") return false;
  switch (tap?.do) {
    case "asked": case "skip":
      return Boolean(key) && tap.key === tabletKey(key) && press($(tap.do === "asked" ? "askedBtn" : "skipBtn"));
    case "alt": {
      const row = [...$("alts").children].find((b) => b.dataset.act === tap.act && tabletText(b.querySelector(".alt__q").textContent) === tap.text);
      return row ? press(row) : false;
    }
    case "suggest": return !$("nextFoot").hidden && press($("suggestBtn"));
    case "slow": return !$("nextFoot").hidden && ($("slowBtn").getAttribute("aria-checked") === "true") !== tap.on && press($("slowBtn"));
    case "part": return !$("runBtn").hidden && tabletPart($("runList").querySelector('[data-s="now"]')) === tap.now && tabletText($("runBtn").textContent) === tap.button && press($("runBtn"));
    case "stop": return $("listen").dataset.on === "true" && press($("stopBtn"));
    case "end": return press($("endBtn"));
    default: return false;
  }
}

/** Sends a screen when it differs from the last one sent: at once after a quiet moment, else at the end of the wait. */
export function createTabletSender({ read, send, now = () => Date.now(), timers = globalThis }) {
  let last = "";
  let at = -Infinity;
  let timer = null;
  function go() {
    timers.clearTimeout(timer);
    timer = null;
    const screen = read();
    const text = JSON.stringify(screen);
    if (text === last) return;
    at = now();
    if (send(screen)) last = text;
  }
  return {
    changed() {
      if (timer !== null) return;
      const wait = at + TABLET_SEND_MS - now();
      if (wait <= 0) go(); else timer = timers.setTimeout(go, wait);
    },
    /** A tablet that just came (back) has nothing yet: send all of it. */
    fresh() { last = ""; go(); },
    stop() { timers.clearTimeout(timer); timer = null; last = ""; },
  };
}
