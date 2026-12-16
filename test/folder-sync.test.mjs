import { test } from "node:test";
import assert from "node:assert/strict";
import { createFolderSync, parseFolderPlan } from "../src/folder-sync.mjs";
import { createHelperClient, DEFAULT_HELPER_URL, openBrowserVideoFolder, SIX_ROLE_PATHS } from "../src/suite/video-folder.js";

/** In-memory FileSystemDirectoryHandle fake for testing openBrowserVideoFolder + folder-sync. */
function fakeDir(name, tree = {}) {
  const entries = new Map();
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === "string") entries.set(k, fakeFile(k, v));
    else entries.set(k, fakeDir(k, v));
  }
  return {
    kind: "directory",
    name,
    entries,
    async *values() {
      for (const entry of entries.values()) yield entry;
    },
    async getDirectoryHandle(sub, { create = false } = {}) {
      if (entries.has(sub)) {
        const hit = entries.get(sub);
        if (hit.kind === "directory") return hit;
        throw Object.assign(new Error("Not a directory"), { name: "TypeMismatchError" });
      }
      if (!create) throw Object.assign(new Error(`Missing dir ${sub}`), { name: "NotFoundError" });
      const created = fakeDir(sub, {});
      entries.set(sub, created);
      return created;
    },
    async getFileHandle(sub, { create = false } = {}) {
      if (entries.has(sub)) {
        const hit = entries.get(sub);
        if (hit.kind === "file") return hit;
        throw Object.assign(new Error("Not a file"), { name: "TypeMismatchError" });
      }
      if (!create) throw Object.assign(new Error(`Missing file ${sub}`), { name: "NotFoundError" });
      const created = fakeFile(sub, "");
      entries.set(sub, created);
      return created;
    },
  };
}

function fakeFile(name, initial = "") {
  let content = initial;
  return {
    kind: "file",
    name,
    get content() { return content; },
    async getFile() {
      return {
        name,
        size: content.length,
        lastModified: 0,
        async text() { return content; },
        async arrayBuffer() { return new TextEncoder().encode(content).buffer; },
      };
    },
    async createWritable() {
      let next = "";
      return {
        async write(data) { next = String(data); },
        async close() { content = next; },
        async abort() {},
      };
    },
  };
}

const SAMPLE_RUN_ORDER = [
  "Show: Techies Live 42",
  "10 Intro",
  "20 Deep dive",
  "1. What broke first?",
].join("\n");

const SAMPLE_PROMPTER = [
  "### **1 · INTRO · 00:00**",
  "Welcome back everyone.",
  "Why did we build this?",
  "### **2 · DEMO · 05:00**",
  "Let us test the live run order.",
  "Does it stay fast?",
].join("\n");

test("parseFolderPlan reads Producer plan text, prompter script format, and Markdown-headed running orders", () => {
  const direct = parseFolderPlan("10 Intro\n20 Main\n1. First point?", { title: "Episode 9" });
  assert.equal(direct.ok, true);
  assert.equal(direct.format, "plan");
  assert.equal(direct.plan.show, "Episode 9");
  assert.equal(direct.plan.parts.length, 2);

  const script = parseFolderPlan(SAMPLE_PROMPTER, { title: "Field Test 04" });
  assert.equal(script.ok, true);
  assert.equal(script.format, "script");
  assert.equal(script.plan.show, "Field Test 04");
  assert.equal(script.plan.parts.length, 2);
  assert.deepEqual(script.plan.questions, ["Why did we build this?", "Does it stay fast?"]);

  const headed = parseFolderPlan("# Live Episode\n10 Opening\n15 Q&A\n1. Ready?", {});
  assert.equal(headed.ok, true);
  assert.equal(headed.plan.show, "Live Episode");
  assert.equal(headed.plan.parts.length, 2);

  assert.equal(parseFolderPlan("just some prose with no parts").ok, false);
});

test("helper sync loads runningOrder on techies:helperready and falls back to prompter.md when runningOrder is absent", async () => {
  const files = {
    "vid-1": { runningOrder: SAMPLE_RUN_ORDER },
    "vid-2": { prompter: SAMPLE_PROMPTER },
  };
  const written = [];
  const fakeFetch = async (url, init = {}) => {
    assert.ok(url.startsWith(DEFAULT_HELPER_URL));
    const m = url.match(/\/api\/videos\/([^/]+)\/role\/([^/?]+)/);
    assert.ok(m, `unexpected url ${url}`);
    const [, id, role] = m.map(decodeURIComponent);
    if (init.method === "PUT") {
      written.push({ id, role, body: init.body });
      return new Response(JSON.stringify({ ok: true, path: SIX_ROLE_PATHS[role] }), { status: 200 });
    }
    const text = files[id]?.[role];
    if (text === undefined) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify({ status: 200, id, role, path: SIX_ROLE_PATHS[role], exists: true, text }), { status: 200 });
  };

  let loadedText = "";
  const sync = createFolderSync({
    getSuiteFolder: () => ({
      createHelperClient: () => createHelperClient({ fetchImpl: fakeFetch }),
      openBrowserVideoFolder,
    }),
    canLoad: () => true,
    hasUserPlan: () => Boolean(loadedText),
    onPlanLoaded: (text) => { loadedText = text; },
  });

  const r1 = await sync.onHelperReady({
    activeId: "vid-1",
    videos: [{ id: "vid-1", title: "Live 42" }, { id: "vid-2", title: "Field Test 04" }],
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.role, "runningOrder");
  assert.match(loadedText, /Show: Techies Live 42/);

  const r2 = await sync.onVideoSelect({ id: "vid-2", video: { id: "vid-2", title: "Field Test 04" } });
  assert.equal(r2.ok, true);
  assert.equal(r2.role, "prompter");
  assert.match(loadedText, /Show: Field Test 04/);
  assert.match(loadedText, /Why did we build this\?/);

  const saved = await sync.saveReport("# End report\nAll good.\n");
  assert.equal(saved.ok, true);
  assert.equal(saved.path, "05 Script and notes/producer-report.md");
  assert.deepEqual(written, [{ id: "vid-2", role: "producerReport", body: "# End report\nAll good.\n" }]);
});

test("live/started shows are never overwritten by helper ready, video select, or folder picker", async () => {
  let live = false;
  let loadedCount = 0;
  let plan = "10 Existing show";

  const sync = createFolderSync({
    getSuiteFolder: () => ({
      createHelperClient: () => ({
        async readRole() { return { text: SAMPLE_RUN_ORDER }; },
        async writeRole() { return { ok: true, path: "05 Script and notes/producer-report.md" }; },
      }),
      openBrowserVideoFolder,
    }),
    pickDirectory: async () => fakeDir("ep-1", { "05 Script and notes": { "running-order.md": SAMPLE_RUN_ORDER } }),
    canLoad: () => !live,
    hasUserPlan: () => Boolean(plan),
    onPlanLoaded: (text) => { plan = text; loadedCount += 1; },
  });

  // Hand-typed plan is preserved on passive helperready.
  const passive = await sync.onHelperReady({ activeId: "vid-1", videos: [{ id: "vid-1", title: "Ep 1" }] });
  assert.equal(passive.skipped, "user-plan");
  assert.equal(loadedCount, 0);

  // Once the show starts (live = true), explicit video select and folder picker are refused.
  live = true;
  const sel = await sync.onVideoSelect({ id: "vid-2", video: { id: "vid-2", title: "Ep 2" } });
  assert.equal(sel.skipped, "live");
  const pick = await sync.pickBrowserFolder();
  assert.equal(pick.skipped, "live");
  assert.equal(loadedCount, 0);
  assert.equal(plan, "10 Existing show");
  assert.equal(sync.view({ locked: true, canPick: true }).off, "The show has started, so the plan stays as it is.");
});

test("browser folder picker fallback reads 6-folder running-order.md / prompter.md and writes producer-report.md", async () => {
  const root = fakeDir("2026-12-16-live", {
    "05 Script and notes": {
      "prompter.md": SAMPLE_PROMPTER,
    },
  });

  let loaded = "";
  const sync = createFolderSync({
    getSuiteFolder: () => ({ createHelperClient, openBrowserVideoFolder }),
    pickDirectory: async () => root,
    canLoad: () => true,
    hasUserPlan: () => false,
    onPlanLoaded: (text) => { loaded = text; },
  });

  const picked = await sync.pickBrowserFolder();
  assert.equal(picked.ok, true);
  assert.equal(picked.role, "prompter");
  assert.match(loaded, /Show: 2026-12-16-live/);

  const saved = await sync.saveReport("# End report\nDone.\n");
  assert.equal(saved.ok, true);
  assert.equal(saved.path, "05 Script and notes/producer-report.md");
  const scriptDir = root.entries.get("05 Script and notes");
  assert.equal(scriptDir.entries.get("producer-report.md").content, "# End report\nDone.\n");
});

test("graceful fallback when neither helper nor browser folder picker is available", () => {
  const sync = createFolderSync({
    getSuiteFolder: () => null,
    pickDirectory: null,
    canLoad: () => true,
  });
  const view = sync.view({ locked: false, canPick: false });
  assert.equal(view.active, false);
  assert.match(view.off, /Chrome or Edge, or LexTop Studio Helper/);
});
