// Solo coaching state. Meaning is judged by the host's own agent, not by keyword matching here.
// Evidence references, freshness, time and host dismissals are checked locally. Memory only.
export const COACHING_MAX_AGE_MS = 60_000;

/** Validate the entire reply against the page-owned request before any state can change. */
export function coachingEvidenceMatches(answer, requested) {
  if (!requested || !Number.isSafeInteger(answer?.revision) || answer.revision !== requested.revision || !Array.isArray(requested.recent)) return false;
  const evidence = line => Number.isSafeInteger(line) && requested.recent.some(item => item.line === line);
  return Array.isArray(answer.covered ?? []) && (answer.covered ?? []).every(item => evidence(item?.line)) && (!answer.cue || evidence(answer.cue.line));
}

export function createCoaching({ now = () => Date.now() } = {}) {
  let plan = { questions: [], parts: [], questionParts: [] };
  let signature = '';
  let revision = 0;
  let serial = 0;
  let planRevision = 0;
  let listeningAfter = 0;
  let mainHeardAt = -Infinity;
  let lastSpeechAt = -Infinity;
  let state = { listening: false, connected: false, part: null, secondsLeft: 0, manual: false };
  let recent = [];
  const covered = new Map();
  const excluded = [];
  let main = null;
  let publicationRun = 0;
  const published = new Map();
  // Match Prompter readSuggestions: collapse whitespace and trim, preserving case and punctuation.
  const publicationKey = text => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : null;
  const resetPublications = () => { publicationRun++; published.clear(); };
  const words = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const archive = (status) => {
    if (main) excluded.push({ idea: main.idea, text: main.text, matches: [...main.matches], status });
    main = null;
  };
  const invalidate = () => { archive('stale'); revision++; };
  const plannedPart = n => Number.isInteger(plan.questionParts?.[n - 1]) ? plan.questionParts[n - 1] + 1 : null;
  const validNumber = (n) => Number.isSafeInteger(n) && n > 0 && n <= plan.questions.length;
  const blocked = (cue) => excluded.some((x) => x.idea === cue.idea || words(x.text) === words(cue.text) || cue.matches.some(n => x.matches.includes(n)));
  const eligible = cue => !cue.matches.some(n => covered.has(n)) && state.listening && state.connected && !state.manual && cue.part === state.part && now() - mainHeardAt <= COACHING_MAX_AGE_MS && (cue.kind === 'timing' ? state.secondsLeft <= 30 : state.secondsLeft >= 30);
  return {
    plan(value) {
      const next = value ?? { questions: [], parts: [], questionParts: [] };
      const key = JSON.stringify([next.questions, next.parts, next.questionParts]);
      if (key === signature) return;
      resetPublications();
      signature = key; plan = next; recent = []; lastSpeechAt = -Infinity; covered.clear(); excluded.length = 0; invalidate(); planRevision = revision;
    },
    state(next) {
      let changed = ['listening', 'connected', 'part', 'manual'].some(k => state[k] !== (k === 'manual' ? Boolean(next[k]) : next[k]));
      if ((!next.listening && state.listening) || (!next.connected && state.connected)) resetPublications();
      if (changed) invalidate();
      if (state.listening !== next.listening) { lastSpeechAt = -Infinity; listeningAfter = serial; }
      state = { ...next, manual: Boolean(next.manual) };
      if (main && !eligible(main)) { archive('stale'); changed = true; }
      return changed;
    },
    hear({ text, speaker = 'host' }) {
      if (!state.listening || typeof text !== 'string' || !text.trim()) return null;
      invalidate();
      const line = ++serial;
      lastSpeechAt = now();
      recent.push({ line, speaker, heardAt: lastSpeechAt, text: text.trim().slice(0, 4000) });
      while (recent.length > 30 || recent.reduce((n, l) => n + l.text.length, 0) > 12000) recent.shift();
      return line;
    },
    listening() { return state.listening; },
    context() {
      return { revision, ...state, plan: { questions: plan.questions.map((text, i) => ({ n: i + 1, text, part: plannedPart(i + 1) })), parts: plan.parts }, recent: recent.map(({ heardAt, ...line }) => ({ ...line })), covered: [...covered.values()].map(x => ({ ...x })), excluded: excluded.map(x => ({ ...x, matches: [...x.matches] })) };
    },
    accept(answer, { requested, coverageOnly = false } = {}) {
      if (requested && !coachingEvidenceMatches(answer, requested)) return false;
      if (!answer || !Number.isSafeInteger(answer.revision) || answer.revision < planRevision || answer.revision > revision) return false;
      // A sent request owns its evidence even when newer speech has left the recent window.
      // The relay supplies this snapshot; an agent cannot supply or replace it.
      const lines = requested ? requested.recent : recent;
      for (const item of answer.covered ?? []) if (validNumber(item.question)) {
        const line = lines?.find(l => l.line === item.line);
        if (line) covered.set(item.question, { question: item.question, evidence: line.text.slice(0, 240) });
      }
      if (coverageOnly || answer.revision !== revision || !state.listening || !state.connected || state.manual || !state.part || !recent.length || now() - lastSpeechAt > COACHING_MAX_AGE_MS) return false;
      const evidence = line => lines?.some(l => l.line === line) && recent.some(l => l.line === line && l.line > listeningAfter);
      main = null;
      const c = answer.cue;
      if (!c || !['followup', 'missed', 'timing'].includes(c.kind) || typeof c.text !== 'string' || !c.text.trim() || c.text.length > 160 || c.text.trim().split(/\s+/).length > 16 || typeof c.idea !== 'string' || !/^[a-z0-9-]{1,80}$/.test(c.idea) || c.part !== state.part || !evidence(c.line) || now() - recent.find(l => l.line === c.line).heardAt > COACHING_MAX_AGE_MS || !Array.isArray(c.matches) || !c.matches.every(validNumber)) return false;
      const cue = { ...c, text: c.text.trim(), matches: [...new Set(c.matches)] };
      if (blocked(cue) || cue.matches.some(n => covered.has(n))) return false;
      if (cue.kind === 'followup' && (cue.matches.length || [...plan.questions, ...plan.parts.map(p => p.name)].some(t => words(t) === words(cue.text)))) return false;
      if (cue.kind === 'missed' && (cue.matches.length !== 1 || !plannedPart(cue.matches[0]) || plannedPart(cue.matches[0]) > state.part)) return false;
      if (cue.kind === 'timing' ? state.secondsLeft > 30 || cue.matches.length : state.secondsLeft < 30) return false;
      mainHeardAt = recent.find(l => l.line === cue.line).heardAt;
      main = cue;
      return true;
    },
    // Capture the accepted identity when sending, but remember it only after confirmed delivery.
    publication(cue) {
      const accepted = main;
      const run = publicationRun;
      const valid = cue && accepted && JSON.stringify(cue) === JSON.stringify(accepted);
      return () => {
        if (!valid || run !== publicationRun) return;
        published.set(publicationKey(accepted.text), accepted);
        // The target permits at most 60 requests per minute. Keep only the latest 64 identities in memory.
        while (published.size > 64) published.delete(published.keys().next().value);
      };
    },
    tap(text, status) {
      const key = publicationKey(text);
      const cue = published.get(key);
      if (!cue || !['used', 'dismissed'].includes(status)) return false;
      published.delete(key);
      excluded.push({ idea: cue.idea, text: cue.text, matches: [...cue.matches], status });
      // A replacement may already own the card when a clear returns the previous cue's tap.
      if (main && blocked(main)) main = null;
      revision++;
      return true;
    },
    dismiss(status = 'dismissed') {
      if (!main) return false;
      archive(status);
      invalidate();
      return true;
    },
    clear() { invalidate(); },
    // Reads suppress stale content without consuming the next rendered-surface invalidation.
    view() { return main && eligible(main) ? { ...main, matches: [...main.matches] } : null; },
  };
}
