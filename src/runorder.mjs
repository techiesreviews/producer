// The plan's format, one thing per line (blank lines are fine):
//   Show: Techies Live        the show's name (optional)
//   Guest: Jane Doe           the guest's name (optional)
//   10 Intro                  a part of the run order: its planned minutes, then its name ("10 min Intro" too);
//                             a line that starts with minutes is a part even when it ends with ? ("10 Any questions?")
//   1. How did it start?      a question: numbered (1. or 1)), or any other line ending with a question mark
// A question written under a part belongs to that part (the search groups by it), once the plan puts questions under at
// least two different parts. A plan that lists every part first and the questions after them has them all under one
// part (the last), so it says nothing about which part a question belongs to and its questions belong to no part.

/** The short example under the paste box: one line of each kind. */
export const PLAN_EXAMPLE = ["Show: Techies Live", "Guest: Jane Doe", "10 Intro", "20 Her story", "1. How did it start?"];

/** Source cards use a portable line under their part, with no markup or fetched previews. */
export const SOURCE_LIMITS = { count: 30, title: 160, url: 2000, summary: 240, why: 240 };
export function readSource(value, parts, onProblem = () => {}) {
  const no = (reason, field) => { onProblem(reason, field); return null; };
  if (!value || typeof value !== "object" || Array.isArray(value)) return no("Send a source object with part, title, URL, summary and why.");
  if (Object.keys(value).some((k) => !["part", "title", "url", "summary", "why"].includes(k))) return no("Use only part, title, url, summary and why in each source.");
  if (!Number.isSafeInteger(value.part) || value.part < 1 || value.part > parts) return no(`The source part must be a whole number from 1 to ${parts}.`);
  const source = { part: value.part };
  for (const key of ["title", "url", "summary", "why"]) {
    const text = value[key];
    if (typeof text !== "string" || !text.trim()) return no(`The source ${key} needs non-empty text.`);
    if (text.length > SOURCE_LIMITS[key]) return no(`Keep the source ${key} within ${SOURCE_LIMITS[key]} characters.`, key);
    if (/[|\u0000-\u001f\u007f]/.test(text)) return no(`The source ${key} must not contain pipes, line breaks or control characters.`);
    source[key] = text.trim();
  }
  try {
    if (!/^https:\/\//i.test(source.url)) return no("Use an HTTPS source URL.");
    if (source.url.includes("\\")) return no("Remove backslashes from the source URL.");
    const url = new URL(source.url);
    if (url.username || url.password) return no("Use a source URL without a username or password.");
    if (url.protocol !== "https:") return no("Use an HTTPS source URL.");
    if (/\s/.test(source.url)) return no("Encode spaces in the source URL.");
  } catch { return no("Use a valid HTTPS source URL."); }
  return source;
}

const PLAN_NAMED = /^(show|guest)\s*:\s*(.*)$/i;
const PLAN_BULLET = /^[-*•]\s+/;
const PLAN_NUMBERED = /^(?:q?\d{1,3})\s*[.)]\s*(\S.*)$/i;
const PLAN_PART = /^([1-9]\d{0,2})\s*(?:minutes|minute|mins|min|m)?\.?\s+(\S.*)$/i;

/**
 * Reads a pasted plan. Gives { ok: true, show, guest, parts: [{ name, minutes }], questions, questionParts, questionUnder } when every
 * line is clear and there is at least one part (questionParts: per question, the index of its part, or null;
 * questionUnder: per question, the index of the part written above it, or null, whatever the plan's layout); { ok: false, line, text } naming the first unclear line (from 1);
 * { ok: false, noParts: true } when nothing gives a run order; { ok: false, empty: true } for nothing pasted.
 */
export function readPlan(text) {
  const plan = { ok: true, show: "", guest: "", parts: [], questions: [], questionParts: [] };
  const sources = [];
  const under = []; // per question, the index of the last part above it (-1 for none)
  const lines = String(text).split(/\r?\n/);
  let any = false;
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim().replace(PLAN_BULLET, "");
    if (!line) continue;
    any = true;
    const named = line.match(PLAN_NAMED);
    const numbered = line.match(PLAN_NUMBERED);
    const part = line.match(PLAN_PART);
    if (/^source:/i.test(line)) {
      const fields = line.slice(line.indexOf(":") + 1).split("|").map((s) => s.trim());
      let sourceProblem;
      let sourceField;
      // Check the fields before placement, so a misplaced source keeps its field-limit warning.
      const sourcePart = plan.parts.length || 1;
      const source = fields.length === 4 && readSource({ part: sourcePart, title: fields[0], url: fields[1], summary: fields[2], why: fields[3] }, sourcePart, (reason, field) => {
        sourceProblem = reason;
        sourceField = field;
      });
      if (source && !plan.parts.length) sourceProblem = "Place the source below a part in the run order.";
      if (!source || !plan.parts.length || sources.length >= SOURCE_LIMITS.count) {
        return { ok: false, line: i + 1, text: raw.trim(), source: true, ...(sourceProblem ? { sourceProblem } : {}), ...(sourceField ? { sourceField } : {}) };
      }
      sources.push(source);
    }
    else if (named && named[2].trim()) plan[named[1].toLowerCase()] = named[2].trim();
    else if (numbered) { plan.questions.push(numbered[1].trim()); under.push(plan.parts.length - 1); }
    else if (part) plan.parts.push({ name: part[2].trim(), minutes: Number(part[1]) });
    else if (line.endsWith("?")) { plan.questions.push(line); under.push(plan.parts.length - 1); }
    else return { ok: false, line: i + 1, text: raw.trim() };
  }
  if (!any) return { ok: false, empty: true };
  if (!plan.parts.length) return { ok: false, noParts: true };
  const grouped = new Set(under.filter((i) => i >= 0)).size >= 2;
  plan.questionParts = under.map((i) => (grouped && i >= 0 ? i : null));
  plan.questionUnder = under.map((i) => (i >= 0 ? i : null));
  if (sources.length) plan.sources = sources;
  return plan;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cutLine = (text, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const PLAN_HOW = "A part is minutes, then a name (10 Intro); a question is numbered (1.) or ends with ?.";

/** What the "Paste it myself" button says about the pasted plan: its state, its words and its tooltip. */
export function planButton(plan, { solo = false } = {}) {
  if (plan.ok) {
    const what = [plan.questions.length ? plural(plan.questions.length, solo ? "point" : "question") : "", plural(plan.parts.length, "part")].filter(Boolean);
    return { state: "ok", text: `${what.join(" · ")} ✓`, tip: "Click to change the plan." };
  }
  if (plan.noParts) return { state: "error", text: "No parts with minutes", tip: `Add the run order, one part per line. ${PLAN_HOW}` };
  if (plan.sourceField) {
    const field = plan.sourceField === "url" ? "link" : plan.sourceField;
    return { state: "error", text: `Source line ${plan.line}: ${field} too long`, tip: `Keep the source ${field} within ${SOURCE_LIMITS[plan.sourceField]} characters.` };
  }
  if (plan.source) return { state: "error", text: `Source line ${plan.line} not clear`, tip: plan.sourceProblem || `Use Source: title | HTTPS link | summary | why, below its part. At most ${SOURCE_LIMITS.count} sources.` };
  if (plan.line) return { state: "error", text: `Line ${plan.line} not clear`, tip: `Line ${plan.line}: "${cutLine(plan.text)}". ${PLAN_HOW}` };
  return { state: null, text: "Paste it myself", tip: solo ? "Paste your show name, points and run order." : "Paste your show name, guest, questions and run order." };
}

/** The top bar's show line: the show and the guest when the plan names them; a solo show says "solo" instead of a guest. */
export function showLine(plan, { solo = false } = {}) {
  if (!plan?.ok) return "· no show loaded yet";
  const parts = [plan.show, !solo && plan.guest && `guest ${plan.guest}`].filter(Boolean);
  return `· ${parts.length ? parts.join(" · ") : plural(plan.parts.length, "part")}${solo ? " · solo" : ""}`;
}

/** Whole seconds as minutes and seconds (62:05); with sign, a plus or a minus in front unless it is zero. */
export function clockText(seconds, sign = false) {
  const whole = Math.trunc(seconds);
  const abs = Math.abs(whole);
  const text = `${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
  if (!sign || whole === 0) return text;
  return `${whole > 0 ? "+" : "−"}${text}`;
}

/** Where the show is, for a cue to the agent: the part on now (from 1), its name and whole minutes left (0 once over). */
export function runPosition(view) {
  const i = view.rows.findIndex((row) => row.state === "now");
  if (i < 0) return undefined;
  return { segment: i + 1, title: view.rows[i].name, minutesLeft: Math.max(0, Math.ceil(view.rows[i].left / 60)) };
}

/**
 * The run order of a plan's parts, timed from the moment Start is pressed. Next part ends the current part at that
 * moment (its real time is kept) and starts the next; on the last part it ends the plan, and the clock goes on.
 * Times are milliseconds from one clock (Date.now()); view(now) gives what the screen shows at that moment.
 */
export function createRunOrder(parts) {
  let startedAt = null;
  const ends = [];
  const planned = (i) => parts[i].minutes * 60;

  return {
    start(now) {
      if (startedAt === null) startedAt = now;
    },
    next(now) {
      if (startedAt === null) { startedAt = now; return; }
      if (ends.length < parts.length) ends.push(now);
    },
    view(now) {
      const started = startedAt !== null;
      const finished = ends.length === parts.length;
      const current = started && !finished ? ends.length : -1;
      const at = (i) => (i === 0 ? startedAt : ends[i - 1]);
      const real = (i) => (ends[i] - at(i)) / 1000;
      let delta = null;
      if (started) {
        const done = ends.map((_, i) => real(i) - planned(i)).reduce((a, b) => a + b, 0);
        const over = current >= 0 ? Math.max(0, (now - at(current)) / 1000 - planned(current)) : 0;
        const after = finished ? (now - ends[ends.length - 1]) / 1000 : 0;
        delta = Math.trunc(done + over + after);
      }
      const rows = parts.map((part, i) => {
        const row = { name: part.name, minutes: part.minutes, state: "later", text: clockText(planned(i)), tone: "", fill: 0 };
        if (i < ends.length) {
          const d = real(i) - planned(i);
          Object.assign(row, { state: "done", text: clockText(d, true), tone: Math.trunc(d) > 0 ? "late" : Math.trunc(d) < 0 ? "early" : "" });
        } else if (i === current) {
          const inPart = (now - at(i)) / 1000;
          const left = planned(i) - inPart;
          Object.assign(row, { state: "now", fill: Math.min(1, inPart / planned(i)), left });
          Object.assign(row, left >= 0 ? { text: `${clockText(Math.ceil(left))} left` } : { text: `${clockText(-left)} over`, tone: "late" });
        } else if (i === (started ? current + 1 : 0)) {
          row.state = "next";
        }
        return row;
      });
      return {
        started,
        finished,
        clock: started ? Math.trunc((now - startedAt) / 1000) : 0,
        delta,
        rows,
        button: !started ? "Start" : finished ? null : "Next part",
      };
    },
  };
}
