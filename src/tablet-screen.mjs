// The tablet's half of the tablet screen (TOOLS-173): draws what the computer sends into #pad and turns touches into taps.
// It holds no show of its own: when the tab closes, everything on it is gone.
import { keepRowFocus } from "./ui/rows.mjs";

/** The computer's clock went quiet this long while the show runs (a hidden tab is slowed down): ask it to look again. */
export const TABLET_QUIET_MS = 1_500;
/** End and Disconnect ask for a second press within this time. */
export const TABLET_SURE_MS = 4_000;
/** A tap shows as busy until the computer's answer, at most this long. */
const TABLET_BUSY_MS = 1_500;
const AWAY = "Your computer is not connected right now.";

/** `$` finds an element by id; `tooltip` is the page's one; send(tap) returns whether it went out; leave() disconnects. */
export function createTabletScreen({ $, tooltip, send, leave, timers = globalThis }) {
  const pad = $("pad");
  let screen = null;
  let linked = false;
  let quiet;
  const drawn = { alts: "", runs: "" };
  const sure = new Map(); // a button that waits for its second press: { timer, text }
  const busy = new Map();

  const node = (name, className, text = "") => Object.assign(document.createElement(name), { className, textContent: text });
  const write = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  const tone = (el, value) => { if (value) el.dataset.tone = value; else el.removeAttribute("data-tone"); };
  function calm(button) {
    timers.clearTimeout(busy.get(button));
    busy.delete(button);
    button.removeAttribute("data-busy");
  }
  function tap(button, message) {
    if (!linked || button.getAttribute("aria-disabled") === "true" || busy.has(button)) return;
    if (!send({ type: "tap", ...message })) return;
    button.setAttribute("data-busy", ""); // not aria-busy: Chrome then hides the name from a screen reader
    busy.set(button, timers.setTimeout(() => calm(button), TABLET_BUSY_MS));
  }
  function unsure(button) {
    const was = sure.get(button);
    if (!was) return;
    timers.clearTimeout(was.timer);
    sure.delete(button);
    was.words.textContent = was.text;
  }
  /** Runs act on the second press; the first one asks on the button itself. */
  function twice(button, words, question, act) {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      if (sure.has(button)) { unsure(button); act(); return; }
      sure.set(button, { words, text: words.textContent, timer: timers.setTimeout(() => unsure(button), TABLET_SURE_MS) });
      words.textContent = question;
    });
  }
  const offMark = () => Object.assign(node("span", "off-mark", "i"), { ariaHidden: "true", dir: "ltr" }); // its own direction: a Hebrew question keeps its own
  /** Switches a control off with its reason, or on again. A tooltip open on it follows. */
  function because(el, reason) {
    if ((el.dataset.tip ?? "") === reason) return;
    if (reason) { el.setAttribute("aria-disabled", "true"); el.dataset.tip = reason; } else { el.removeAttribute("aria-disabled"); el.removeAttribute("data-tip"); }
    if (el.getAttribute("aria-describedby") === "tip") { if (reason) tooltip.show(el); else tooltip.hide(); }
  }
  /** Without the computer a control rests, with the round "i" and the reason; with it, it is ready again. */
  function rests(el, place = el) {
    const mark = place.querySelector(".off-mark");
    if (linked) mark?.remove(); else if (!mark) place.prepend(offMark());
    because(el, linked ? "" : AWAY);
  }
  /** A button as the computer has it: its words, and switched off with the reason. */
  function button(el, { text, off = "" }, className) {
    const reason = linked ? off : AWAY;
    const key = `${text}|${reason}`;
    if (el.dataset.drawn !== key) {
      el.dataset.drawn = key;
      el.replaceChildren(...(reason ? [offMark(), " "] : []), text);
      because(el, reason);
    }
    if (className && el.className !== className) el.className = className;
  }

  function drawCard({ card, agent }) {
    write("padTitle", card.title);
    write("padMain", card.main);
    $("padMain").toggleAttribute("data-empty", card.empty);
    write("padWhy", card.why);
    $("padWhy").hidden = !card.why;
    $("padSource").parentElement.hidden = !card.source;
    write("padSource", card.source?.text ?? "");
    $("padSource").className = card.source?.accent ? "chip chip--accent" : "chip";
    button($("padAsked"), card.asked);
    button($("padSkip"), card.skip);
    const alts = JSON.stringify(card.alts);
    if (alts !== drawn.alts) {
      drawn.alts = alts;
      const refocus = keepRowFocus($("padAlts"), $("padAsked"));
      $("padAlts").replaceChildren(...card.alts.map((alt) => {
        const row = node("button", "alt");
        row.type = "button";
        row.dataset.act = alt.act;
        row.append(Object.assign(node("span", "alt__q", alt.text), { dir: "auto" }));
        row.append(alt.chip ? node("span", alt.chip.accent ? "chip chip--accent" : "chip", alt.chip.text) : node("span", "tb tb--primary alt__use", "Use"));
        if (alt.why) row.append(Object.assign(node("span", "alt__why", alt.why), { dir: "auto" }));
        row.addEventListener("click", () => tap(row, { do: "alt", act: alt.act, text: alt.text }));
        return row;
      }));
      refocus();
    }
    for (const row of $("padAlts").children) rests(row, row.firstChild); // the rows stay, and with them the focus
    $("padFoot").hidden = !agent;
    $("padLight").hidden = !agent;
    if (!agent) return;
    $("padLight").className = agent.light;
    $("padLight").setAttribute("aria-label", agent.says);
    button($("padSuggest"), agent.suggest);
    $("padSuggest").toggleAttribute("data-thinks", agent.suggest.busy);
    rests($("padSlow"));
    $("padSlow").setAttribute("aria-checked", String(agent.slow));
    write("padTurns", agent.turns);
  }

  function drawRuns({ runs }) {
    $("padRuns").hidden = !runs;
    pad.toggleAttribute("data-one", !runs);
    if (!runs) return;
    $("padPart").hidden = !runs.button;
    button($("padPart"), { text: runs.button }, runs.now ? "tb" : "tb tb--primary");
    const names = JSON.stringify(runs.rows.map((r) => r.name));
    if (names !== drawn.runs) {
      drawn.runs = names;
      $("padList").replaceChildren(...runs.rows.map((r) => {
        const row = node("li", "run");
        const bar = node("span", "run__bar");
        bar.append(document.createElement("i"));
        row.append(Object.assign(node("span", "run__name", r.name), { dir: "auto" }), node("span", "run__t num"), bar);
        return row;
      }));
    }
    runs.rows.forEach((r, i) => {
      const row = $("padList").children[i];
      const [name, when, bar] = row.children;
      let planned = name.querySelector("small");
      if (r.planned && !planned) name.append(planned = node("small", "run__planned"));
      if (planned) { if (r.planned) planned.textContent = r.planned; else planned.remove(); }
      row.dataset.s = r.state;
      if (r.state === "now") row.setAttribute("aria-current", "step"); else row.removeAttribute("aria-current");
      if (when.textContent !== r.text) when.textContent = r.text;
      tone(when, r.tone);
      bar.hidden = r.state !== "now";
      bar.firstChild.style.transform = `scaleX(${Number(r.fill) || 0})`;
    });
  }

  function drawTop({ show, clock, listen, phase }) {
    write("showLine", show);
    const live = phase === "live";
    $("padClock").hidden = !live || !clock;
    if (clock) {
      write("padTime", clock.time);
      $("padDelta").hidden = !clock.runs;
      const said = `${clock.delta} ${clock.said}`;
      if ($("padDelta").textContent !== said) $("padDelta").replaceChildren(clock.delta, node("span", "sr", ` ${clock.said}`));
      tone($("padDelta"), clock.tone);
    }
    $("padListen").hidden = !live;
    $("padListen").dataset.on = String(listen.on);
    $("padDot").className = listen.on ? "dot dot--live" : "dot";
    write("padHears", listen.text);
    $("padGuest").hidden = !listen.guest;
    write("padGuest", listen.guest?.text ?? "");
    $("padGuest").className = listen.guest?.ok ? "chip chip--ok" : "chip";
    $("padStop").hidden = !listen.on;
    button($("padStop"), { text: "Stop" });
    $("padEnd").hidden = !live;
    if (!linked) unsure($("padEnd"));
    rests($("padEnd"));
  }

  /** Draws, and when that hides or removes what had the focus (the waiting text, End, Stop), the focus goes to the new screen's title. */
  function draw() {
    const held = document.activeElement;
    paint();
    if (!held || held === document.body) return;
    const now = document.activeElement;
    if (now === document.body || !now?.getClientRects().length) $(pad.hidden ? "padWaitTitle" : "padTitle").focus();
  }
  function paint() {
    const phase = screen?.phase ?? "setup";
    pad.hidden = phase !== "live";
    $("padWait").hidden = phase === "live";
    write("padWaitTitle", phase === "ended" ? "The show has ended" : "Connected");
    write("padWaitText", phase === "ended" ? "The report is on your computer." : "Open the producer screen on your computer to start.");
    if (!screen) return;
    drawTop(screen);
    if (phase !== "live") return;
    drawCard(screen);
    drawRuns(screen);
  }

  /** While the show clock runs, a computer that says nothing is asked to look again. */
  function listenOn() {
    timers.clearTimeout(quiet);
    if (!linked || screen?.phase !== "live" || !screen.clock?.runs) return;
    quiet = timers.setTimeout(() => { send({ type: "tap", do: "look" }); listenOn(); }, TABLET_QUIET_MS);
  }

  $("padAsked").addEventListener("click", () => tap($("padAsked"), { do: "asked", key: screen.card.key }));
  $("padSkip").addEventListener("click", () => tap($("padSkip"), { do: "skip", key: screen.card.key }));
  $("padSuggest").addEventListener("click", () => tap($("padSuggest"), { do: "suggest" }));
  $("padSlow").addEventListener("click", () => tap($("padSlow"), { do: "slow", on: !screen.agent.slow }));
  $("padPart").addEventListener("click", () => tap($("padPart"), { do: "part", now: screen.runs.now, button: screen.runs.button }));
  $("padStop").addEventListener("click", () => tap($("padStop"), { do: "stop" }));
  twice($("padEnd"), $("padEndText"), "Press again to end", () => tap($("padEnd"), { do: "end" }));
  twice($("padLink"), $("padLinkText"), "Press again to disconnect", leave);

  return {
    show(next) {
      screen = next;
      for (const el of [...busy.keys()]) calm(el);
      draw();
      listenOn();
    },
    /** on: both sides are here; away: the computer dropped off; lost: this tablet did. */
    link(state) {
      linked = state === "on";
      unsure($("padLink"));
      $("padLinkDot").className = linked ? "dot dot--ok" : "dot dot--think";
      write("padLinkText", linked ? "Computer" : state === "away" ? "Computer away" : "Reconnecting…");
      write("padLinkSay", linked ? "Computer connected" : state === "away" ? "Computer away" : "Reconnecting");
      draw();
      listenOn();
    },
    clear() {
      screen = null;
      linked = false;
      timers.clearTimeout(quiet);
      drawn.alts = "";
      drawn.runs = "";
      for (const el of [...sure.keys()]) unsure(el);
      for (const el of [...busy.keys()]) calm(el);
      for (const id of ["padTitle", "padMain", "padWhy", "padSource", "padHears", "padGuest", "padTurns", "padTime", "padDelta"]) $(id).textContent = "";
      $("padAlts").replaceChildren();
      $("padList").replaceChildren();
    },
  };
}
