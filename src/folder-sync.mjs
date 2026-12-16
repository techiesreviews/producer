// Optional video-folder and LexTop Studio Helper sync (Phase 2): reads runningOrder (fallback prompter) into
// Producer's run order when the show is idle, and writes End & Report to producerReport when a folder is active.
// Uses the vendored TechiesVideoFolder bridge (bundled alongside suite-nav.js), with no direct network calls.
import { readPlan } from "./runorder.mjs";
import { readScript } from "./script-reader.mjs";
import { planText } from "./agent-load.mjs";

const cleanTitle = (value) => String(value || "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

function withShowTitle(text, title) {
  const name = cleanTitle(title);
  if (!name) return text;
  const candidate = `Show: ${name}\n${text}`;
  return readPlan(candidate).ok ? candidate : text;
}

/**
 * Parse a folder file's text (running-order.md or prompter.md) into Producer's plan text.
 * Tries Producer's own plan format first, then the prompter script reader, then heading-stripped plan lines.
 */
export function parseFolderPlan(rawText, { title = "" } = {}) {
  const raw = String(rawText ?? "");
  if (!raw.trim()) return { ok: false, reason: "Empty file." };

  const direct = readPlan(raw);
  if (direct.ok) {
    const text = direct.show ? raw : withShowTitle(raw, title);
    return { ok: true, text, plan: readPlan(text), format: "plan" };
  }

  const script = readScript(raw);
  if (script.ok) {
    const converted = planText({
      show: cleanTitle(title),
      guest: "",
      parts: script.parts,
      questions: script.questions.map((q) => q.text),
      questionParts: script.questions.map((q) => q.part),
    });
    const back = readPlan(converted);
    if (back.ok) return { ok: true, text: converted, plan: back, format: "script" };
  }

  // Fallback for running-order.md files with a top-level Markdown heading above plain plan lines.
  let headingTitle = "";
  const bodyLines = [];
  for (const line of raw.split(/\r?\n/)) {
    const heading = line.trim().match(/^#+\s+(.+)$/);
    if (heading) {
      if (!headingTitle) headingTitle = heading[1].replace(/\*+/g, "").trim();
      continue;
    }
    bodyLines.push(line);
  }
  const stripped = bodyLines.join("\n").trim();
  if (stripped) {
    const fallback = readPlan(stripped);
    if (fallback.ok) {
      const text = fallback.show ? stripped : withShowTitle(stripped, title || headingTitle);
      return { ok: true, text, plan: readPlan(text), format: "plan" };
    }
  }

  return { ok: false, reason: "No run order found in this folder." };
}

function extractRoleText(res) {
  if (typeof res === "string") return res;
  if (res && typeof res.text === "string") return res.text;
  return null;
}

/**
 * Manage optional video-folder and LexTop Studio Helper sync for Producer.
 * Never overwrites a started/live show; falls back cleanly when helper or File System Access API is absent.
 */
export function createFolderSync({
  getSuiteFolder = () => (typeof globalThis !== "undefined" ? globalThis.TechiesVideoFolder : null),
  pickDirectory = null,
  canLoad = () => true,
  hasUserPlan = () => false,
  onPlanLoaded = () => {},
  onChange = () => {},
} = {}) {
  const state = {
    source: null, // { kind: "helper", id, title } | { kind: "browser", folder, title }
    phase: "idle", // "idle" | "loading" | "loaded" | "empty" | "error"
    loadedRole: "",
    error: "",
    fromFolder: false,
  };
  let helperClient = null;
  let seq = 0;

  function client() {
    if (helperClient) return helperClient;
    const vf = getSuiteFolder?.();
    if (!vf || typeof vf.createHelperClient !== "function") return null;
    helperClient = vf.createHelperClient();
    return helperClient;
  }

  async function readRoleText(source, role) {
    if (source.kind === "browser") {
      return await source.folder.readRole(role);
    }
    const c = client();
    if (!c) return null;
    return extractRoleText(await c.readRole(source.id, role));
  }

  async function loadFromActive({ force = false } = {}) {
    if (!state.source) return { ok: false, reason: "No active video folder." };
    if (!canLoad()) return { ok: false, skipped: "live" };
    if (!force && hasUserPlan() && !state.fromFolder) return { ok: false, skipped: "user-plan" };

    const mySeq = ++seq;
    const source = state.source;
    state.phase = "loading";
    state.error = "";
    onChange();

    try {
      for (const role of ["runningOrder", "prompter"]) {
        const text = await readRoleText(source, role);
        if (mySeq !== seq) return { ok: false, skipped: "stale" };
        if (!canLoad()) {
          state.phase = state.loadedRole ? "loaded" : "idle";
          onChange();
          return { ok: false, skipped: "live" };
        }
        if (!text || !text.trim()) continue;
        const parsed = parseFolderPlan(text, { title: source.title });
        if (parsed.ok) {
          state.phase = "loaded";
          state.loadedRole = role;
          state.fromFolder = true;
          onPlanLoaded(parsed.text, { role, source, format: parsed.format });
          onChange();
          return { ok: true, role, text: parsed.text, format: parsed.format };
        }
      }
      if (mySeq !== seq) return { ok: false, skipped: "stale" };
      state.phase = "empty";
      state.loadedRole = "";
      onChange();
      return { ok: false, reason: "No running-order.md or prompter.md with a run order found." };
    } catch {
      if (mySeq !== seq) return { ok: false, skipped: "stale" };
      state.phase = "error";
      state.error = "Could not read this folder.";
      onChange();
      return { ok: false, reason: state.error };
    }
  }

  return {
    get active() { return Boolean(state.source); },
    get source() { return state.source; },
    get fromFolder() { return state.fromFolder; },

    markUserEdited() {
      state.fromFolder = false;
    },

    async onHelperReady(detail = {}) {
      const videos = Array.isArray(detail?.videos) ? detail.videos : [];
      const activeId = detail?.activeId || videos[0]?.id || "";
      if (!activeId) return { ok: false, skipped: "no-video" };
      // Keep an explicitly chosen browser folder active unless none is chosen yet.
      if (state.source?.kind === "browser") return { ok: false, skipped: "browser-active" };
      const video = videos.find((v) => v.id === activeId) || null;
      state.source = { kind: "helper", id: activeId, title: video?.title || video?.name || activeId };
      onChange();
      if (!canLoad()) return { ok: false, skipped: "live" };
      return loadFromActive({ force: false });
    },

    async onVideoSelect(detail = {}) {
      const id = detail?.id || detail?.video?.id || "";
      if (!id) return { ok: false, skipped: "no-video" };
      const title = detail?.video?.title || detail?.video?.name || id;
      state.source = { kind: "helper", id, title };
      state.loadedRole = "";
      onChange();
      if (!canLoad()) return { ok: false, skipped: "live" };
      return loadFromActive({ force: true });
    },

    async pickBrowserFolder() {
      if (!canLoad()) return { ok: false, skipped: "live" };
      if (typeof pickDirectory !== "function") return { ok: false, reason: "Folder picker is not available in this browser." };
      const vf = getSuiteFolder?.();
      if (!vf || typeof vf.openBrowserVideoFolder !== "function") return { ok: false, reason: "Video folder support is unavailable." };
      let handle;
      try {
        handle = await pickDirectory();
      } catch (err) {
        if (err?.name === "AbortError") return { ok: false, aborted: true };
        state.phase = "error";
        state.error = "Could not open that folder.";
        onChange();
        return { ok: false, reason: state.error };
      }
      try {
        const folder = await vf.openBrowserVideoFolder(handle);
        state.source = { kind: "browser", folder, title: folder.manifest?.title || folder.name || "Folder" };
        state.loadedRole = "";
        onChange();
        return loadFromActive({ force: true });
      } catch {
        state.phase = "error";
        state.error = "Could not read that folder.";
        onChange();
        return { ok: false, reason: state.error };
      }
    },

    async reload() {
      return loadFromActive({ force: true });
    },

    async saveReport(markdown) {
      if (!state.source) return { ok: false, reason: "No active video folder." };
      const text = String(markdown ?? "");
      try {
        if (state.source.kind === "browser") {
          const path = await state.source.folder.writeRole("producerReport", text);
          return { ok: true, path };
        }
        const c = client();
        if (!c) return { ok: false, reason: "Studio helper client is unavailable." };
        const res = await c.writeRole(state.source.id, "producerReport", text);
        return { ok: true, path: res?.path || "05 Script and notes/producer-report.md" };
      } catch {
        return { ok: false, reason: "Could not save producer-report.md to the video folder." };
      }
    },

    view({ locked = false, canPick = typeof pickDirectory === "function" } = {}) {
      const name = state.source?.title || "";
      const viaHelper = state.source?.kind === "helper";
      if (locked) {
        return {
          text: name ? `${name}` : "Open folder",
          state: state.phase === "loaded" ? "ok" : null,
          off: "The show has started, so the plan stays as it is.",
          tip: "",
          active: Boolean(state.source),
        };
      }
      if (state.phase === "loading") {
        return { text: "Loading folder…", state: "busy", off: null, tip: "", active: Boolean(state.source) };
      }
      if (state.phase === "loaded" && name) {
        const file = state.loadedRole === "prompter" ? "prompter.md" : "running-order.md";
        return {
          text: `${name} ✓`,
          state: "ok",
          off: null,
          tip: viaHelper
            ? `Loaded ${file} from Studio Helper. Click to ${canPick ? "pick a folder" : "reload"}.`
            : `Loaded ${file} from this folder. Click to pick another folder.`,
          active: true,
        };
      }
      if (state.phase === "empty" && name) {
        return {
          text: name,
          state: null,
          off: null,
          tip: "No running-order.md or prompter.md with a run order in this folder. Report can still save here.",
          active: true,
        };
      }
      if (state.phase === "error") {
        return { text: "Folder unreadable", state: "error", off: null, tip: state.error, active: Boolean(state.source) };
      }
      if (!canPick && !state.source) {
        return {
          text: "Open folder",
          state: null,
          off: "Folder picker needs Chrome or Edge, or LexTop Studio Helper.",
          tip: "",
          active: false,
        };
      }
      return {
        text: name || "Open folder",
        state: null,
        off: null,
        tip: "Open a video folder to load its run order and save the end report there.",
        active: Boolean(state.source),
      };
    },
  };
}
