import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import vm from "node:vm";
import { join, resolve } from "node:path";
import { build, INLINED, LIVE_HOST, pageScript, PREVIEW_HOST, SPEECH_WORKER, STYLES } from "../scripts/build.mjs";
import { SPEECH_BYTES } from "../scripts/speech-files.mjs";

const scratch = (name) => resolve(import.meta.dirname, "../.scratch", name);
/** The Prompter's address (TOOLS-464): the one outside address the page may call. */
const PROMPTER = "https://prompter.techies.tools";
const RESTREAM_CHAT = "wss://chat.api.restream.io/ws";
const dist = build(scratch("test-dist")).dir;
const html = readFileSync(join(dist, "index.html"), "utf8");
const headers = readFileSync(join(dist, "_headers"), "utf8");
const between = (open, close) => html.slice(html.indexOf(open) + open.length, html.indexOf(close));
const script = between("<script>", "</script>");
const style = between("<style>", "</style>");
const hash = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const directives = (text) => new Map(text.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([name, ...values]) => [name, values]));
// The _headers file as rules: path -> { header: value }. A header set twice for one path would be two values.
const rules = new Map(headers.split(/^(?=\/)/m).filter(Boolean).map((block) => {
  const [path, ...lines] = block.split("\n");
  const pairs = lines.map((l) => l.match(/^ {2}([\w-]+): (.*)$/)).filter(Boolean).map(([, name, value]) => [name, value]);
  return [path.trim(), Object.fromEntries(pairs)];
}));
const header = (name) => [...rules.values()].find((r) => r[name])?.[name];

test("the build is the page, its headers, robots.txt and the speech folder", () => {
  assert.deepEqual(readdirSync(dist).sort(), ["_headers", "index.html", "robots.txt", "speech"]);
  assert.deepEqual(readdirSync(join(dist, "speech")).sort(), ["manifest.json", ...SPEECH_WORKER.map((f) => f.split("/").pop())].sort());
});

test("the speech worker is served as written, with a manifest; without the model files it lists no parts", () => {
  for (const file of SPEECH_WORKER) assert.equal(readFileSync(join(dist, "speech", file.split("/").pop()), "utf8"), readFileSync(resolve(import.meta.dirname, "..", file), "utf8"), file);
  const manifest = JSON.parse(readFileSync(join(dist, "speech/manifest.json"), "utf8"));
  assert.equal(manifest.bytes, SPEECH_BYTES);
  assert.ok(manifest.files.length > 0 && manifest.files.every((f) => f.parts.length === 0));
  assert.match(html, new RegExp(`Load speech model · ${Math.round(SPEECH_BYTES / 1e6)} MB<`), "the speech button names the download size");
});

test("the page is one self-contained file and asks for no outside file", () => {
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/i);
  assert.doesNotMatch(html, /@import|url\((?!["']?data:)/);
  // Literal addresses are pinned: SVG, two synthetic source-navigation examples, and the Prompter token/tab.
  // Source anchors never add a fetch or widen connect-src (both are checked separately below).
  assert.deepEqual([...html.matchAll(/https?:\/\/[^'"\s)]+/g)].map((m) => m[0]), ["http://www.w3.org/2000/svg", "https://api.restream.io", "https://example.com/first-steps", "https://example.com/one-year", PROMPTER]);
  assert.doesNotMatch(html, /<(img|iframe|object|embed|video|audio|source)\b/i);
  assert.ok(!html.includes("/*@") && !html.includes("<!--@"), "every build marker is replaced");
});

test("the inlined script is one valid program that holds the browser's speech service, and names no outside host for it", () => {
  assert.doesNotThrow(() => new vm.Script(script), "no name is declared twice across the inlined files");
  assert.match(script, /function createBrowserSpeech\b/, "the browser's speech service is in the page");
  // The service is the browser's own: the page names no address for it and its policy gains none (connect-src stays this
  // site and the Prompter's token route).
  assert.doesNotMatch(script, /google\.com|googleapis|gstatic/i);
  assert.deepEqual(directives(header("Content-Security-Policy")).get("connect-src"), ["'self'", PROMPTER, RESTREAM_CHAT]);
});

test("the page's sound runs through the audio tap's worklet, made from the page's own script, never through the old main-thread hook", () => {
  assert.doesNotMatch(script, /createScriptProcessor|onaudioprocess/, "the deprecated ScriptProcessorNode handled the sound on the page's main thread");
  assert.match(script, /function createListening\b/, "the listening session is in the page");
  assert.match(script, /audioWorklet\.addModule\(/);
  assert.match(script, /registerProcessor\(/, "the worklet's code is part of the page's own script, pinned by its hash");
  // The policy's blob: is for that one module: the page makes two blob addresses in all, the worklet's (the only
  // script) and Save report's Markdown file. Another script blob has to change this guard first.
  assert.equal(script.match(/URL\.createObjectURL\(new Blob\(/g)?.length, 2, "two blob addresses: the worklet and the saved report");
  assert.equal(script.match(/type: "text\/javascript"/g)?.length, 1, "and only the worklet's is a script");
  assert.equal(script.match(/type: "text\/markdown"/g)?.length, 1);
  assert.ok(INLINED.indexOf("src/audio-tap.mjs") >= 0 && INLINED.indexOf("src/listening.mjs") > INLINED.indexOf("src/audio-tap.mjs"));
});

test("the page keeps nothing, logs nothing and talks only to its own agent relay", () => {
  const banned = /\b(XMLHttpRequest|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|caches|serviceWorker|importScripts|cookie|console)\b|\bimport\s*\(/;
  assert.doesNotMatch(script, banned);
  assert.doesNotMatch(script, /^\s*(import|export)\s/m, "the inlined script is plain code");
  // Exact network calls: this site's agent token and the relay's WebSocket (card 08), and the Prompter's agent token (TOOLS-464),
  // a simple CORS token request. Solo cue publication uses a bounded authenticated same-site bridge. Nothing else.
  assert.deepEqual([...script.matchAll(/\bfetch\b[^)]*\)/g)].map((m) => m[0]), [
    "fetch(`${PROMPTER_ORIGIN}/api/agent-token`, { method: \"POST\", cache: \"no-store\" })",
    "fetch('/api/prompter-cue', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(15_000)",
    'fetch("/api/agent-token", { method: "POST", cache: "no-store" })',
    'fetch(`/api/restream/${path}`, { method: body === undefined ? "GET" : "POST", cache: "no-store", credentials: "same-origin", keepalive: path === "disconnect", signal: AbortSignal.timeout(12_000)',
  ], "four exact fetches: Prompter token, same-site cue bridge, Producer token and Restream endpoints");
  assertPageSockets(script);
  assert.match(script, /const RS_CHAT_URL = "wss:\/\/chat\.api\.restream\.io\/ws"/);
  assert.match(script, /net\.socket\(`\$\{RS_CHAT_URL\}\?accessToken=/);
  // One new tab: the Prompter, linked by `#producer` (never a token in the address), kept as this page's opened window
  // (no noopener) so the token goes to it by message.
  assert.deepEqual([...script.matchAll(/\bwindow\.open\([^)]*\)/g)].map((m) => m[0]), ["window.open(url, name)", 'window.open("about:blank", "_blank", "popup,width=520,height=720")']);
  assert.ok(script.includes("open: (url, name) => window.open(url, name)"), "the page passes the Prompter link its window.open as it is");
  // Source navigation isolates its new tab. The Prompter's window.open remains unchanged above because it needs messaging.
  assert.deepEqual([...script.matchAll(/rel: "[^"]*"/g)].map((m) => m[0]), ['rel: "noopener noreferrer"']);
  assert.doesNotMatch(script.replace('rel: "noopener noreferrer"', ""), /noopener|noreferrer/, "only the source anchor may isolate its tab; Prompter keeps its messaging window");
  assert.match(script, /`\$\{PROMPTER_ORIGIN\}\/#producer`, "_blank"/);
});

// Keep the socket guard independently mutation-testable against the exact built script.
function assertPageSockets(source) {
  assert.equal(source.split("socket: (url) => new WebSocket(url),").length, 2, "the Restream factory forwards its address unchanged");
  assert.equal([...source.matchAll(/\bWebSocket\b/g)].length, 3, "every WebSocket reference belongs to an authorized factory");
  assert.deepEqual([...source.matchAll(/\bnew\s+WebSocket\s*\(([^;]*?)\)/g)].map((m) => m[1]), ['`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/relay`, protocols', 'url', '`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/pair`, protocols'], "only relay, direct Restream and tablet pairing socket factories");
  // Pin references to the injected network objects too, rather than recognizing statements by punctuation.
  // This includes documentation comments, parameter bindings and supplied objects.
  // Aliases, computed properties and optional calls introduce or change a reference and fail this contract.
  assert.deepEqual([...source.matchAll(/\bnet\b(?:\.[A-Za-z_$][\w$]*)?/g)].map((m) => m[0]), [
    "net.request", "net.socket", "net", "net.request", "net.socket", "net.request", "net.request", "net.request", "net.request",
    "net.token", "net.open", "net", "net.project", "net.token", "net.open", "net", "net", "net.socket", "net.token", "net.socket", "net", "net", "net",
  ], "every network object reference belongs to the authorized transport contract");
  for (const call of [
    'net.socket(`${RS_CHAT_URL}?accessToken=${encodeURIComponent(pair.accessToken)}`)',
    'net.socket(relayProtocols(link.token))',
    'net.socket(relayProtocols(token))',
  ]) assert.equal(source.split(call).length, 2, "only the authorized relay protocol and exact Restream destination reach the factories");
  assert.equal([...source.matchAll(/\bRS_CHAT_URL\b/g)].length, 2);
  assert.ok(source.includes('const RS_CHAT_URL = "wss://chat.api.restream.io/ws";'));
}

test("R1-9: socket guard rejects an ordinary unauthorized semicolon statement", () => {
  for (const extra of ['new WebSocket("wss://unauthorized.example/ws");', 'new WebSocket("wss://unauthorized.example/ws") // comment', 'new window.WebSocket("wss://unauthorized.example/ws");', 'const alias = WebSocket; new alias("wss://unauthorized.example/ws");']) {
    assert.throws(() => assertPageSockets(script + `\n${extra}\n`), extra);
  }
  assert.throws(() => assertPageSockets(script.replace('net.socket(`${RS_CHAT_URL}?accessToken=', 'net.socket(`wss://unauthorized.example/ws?accessToken=')));
  assert.throws(() => assertPageSockets(script.replace('const RS_CHAT_URL = "wss://chat.api.restream.io/ws";', 'const RS_CHAT_URL = "wss://unauthorized.example/ws";')));
});

test("R3-8: the socket factory must forward its destination unchanged", () => {
  const changed = script.replace('socket: (url) => new WebSocket(url)', 'socket: (url) => { url = url.replace("/ws", "/other"); return new WebSocket(url); }');
  assert.notEqual(changed, script, "the fixture changes the real factory");
  assert.doesNotThrow(() => new Function(changed));
  assert.throws(() => assertPageSockets(changed), "changing the destination inside the factory is forbidden");
});

for (const extra of [
  'net.socket("wss://unauthorized.example/ws")',
  'net.socket?.("wss://unauthorized.example/ws")',
  'net?.socket("wss://unauthorized.example/ws")',
  'net?.socket?.("wss://unauthorized.example/ws")',
  'net["socket"]("wss://unauthorized.example/ws")',
  'net["sock" + "et"]("wss://unauthorized.example/ws")',
  'const openSocket = net.socket; openSocket("wss://unauthorized.example/ws")',
  'const { socket: openSocket } = net; openSocket("wss://unauthorized.example/ws")',
  'const alias = net; alias.socket("wss://unauthorized.example/ws")',
]) test(`R2-11: socket guard rejects ${extra}`, () => {
  assert.doesNotThrow(() => new Function(script + `\n${extra}\n`), "the mutation is valid JavaScript");
  assert.throws(() => assertPageSockets(script + `\n${extra}\n`));
});

test("the policy pins the page's own script and style by hash and allows nothing from outside", () => {
  assert.equal(rules.get("/")["Content-Security-Policy"], rules.get("/index.html")["Content-Security-Policy"], "the page's policy, at both of its addresses");
  const csp = directives(rules.get("/")["Content-Security-Policy"]);
  assert.deepEqual(csp.get("default-src"), ["'none'"]);
  // Its own inline script by hash, and blob: for the audio tap's AudioWorklet module, which has to be loaded by address.
  // The page makes that blob itself from its own pinned script, so no file of this site or any other runs as a script.
  assert.deepEqual(csp.get("script-src"), [hash(script), "blob:"]);
  assert.deepEqual(csp.get("style-src"), [hash(style)]);
  assert.deepEqual(csp.get("connect-src"), ["'self'", PROMPTER, RESTREAM_CHAT], "the page may call its own site (the relay and the token) and the Prompter's address (its token), nothing else");
  assert.deepEqual(csp.get("img-src"), ["data:"]);
  assert.deepEqual(csp.get("worker-src"), ["'self'"], "the speech worker, from this site only");
  for (const name of ["base-uri", "form-action", "frame-ancestors"]) assert.deepEqual(csp.get(name), ["'none'"], name);
  // The Prompter's exact address is the one outside address, in connect-src only: no wildcard, nothing else.
  const page = rules.get("/")["Content-Security-Policy"];
  assert.equal(page.split(PROMPTER).length, 2);
  assert.doesNotMatch(page.replace(` ${PROMPTER}`, "").replace(` ${RESTREAM_CHAT}`, ""), /\*|unsafe-|https?:|wss?:/);
  assert.equal(header("Cross-Origin-Opener-Policy"), undefined, "no COOP: it would cut the opened Prompter tab off from this page");
});

test("the speech worker's policy: scripts and files of this site and the engine's WebAssembly, nothing else", () => {
  const csp = directives(rules.get("/speech/*")["Content-Security-Policy"]);
  assert.deepEqual(csp.get("default-src"), ["'none'"]);
  assert.deepEqual(csp.get("script-src"), ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(csp.get("connect-src"), ["'self'"]);
  for (const name of ["base-uri", "form-action", "frame-ancestors"]) assert.deepEqual(csp.get(name), ["'none'"], name);
  assert.deepEqual([...csp.keys()].sort(), ["base-uri", "connect-src", "default-src", "form-action", "frame-ancestors", "script-src"]);
  assert.doesNotMatch(rules.get("/speech/*")["Content-Security-Policy"], /\*|unsafe-(?!eval')|https?:|blob:|data:/);
});

test("no path gets two policies: the page's rules and the worker's never overlap, and the wide rule sets none", () => {
  assert.deepEqual([...rules.keys()], ["/*", "/", "/index.html", "/speech/*"]);
  assert.equal(rules.get("/*")["Content-Security-Policy"], undefined);
  for (const [path, r] of rules) if (path !== "/*") assert.deepEqual(Object.keys(r), ["Content-Security-Policy"], path);
});

test("microphone and screen capture are allowed for this site only; the rest stays off", () => {
  const policy = new Map(header("Permissions-Policy").split(",").map((p) => {
    const [name, value] = p.trim().split("=");
    return [name, value.replace(/[()]/g, "").split(/\s+/).filter(Boolean)];
  }));
  assert.deepEqual(policy.get("microphone"), ["self"]);
  assert.deepEqual(policy.get("display-capture"), ["self"]);
  for (const off of ["camera", "geolocation", "payment", "usb"]) assert.deepEqual(policy.get(off), [], `${off} is off`);
  assert.doesNotMatch(header("Permissions-Policy"), /\*|https?:/);
  assert.equal(header("X-Content-Type-Options"), "nosniff");
  assert.equal(header("Referrer-Policy"), "no-referrer");
});

test("the live build lets search engines in; a preview build keeps them out", () => {
  assert.equal(LIVE_HOST, "producer.techies.tools");
  assert.equal(PREVIEW_HOST, "preview-producer.techies.tools");
  assert.equal(readFileSync(join(dist, "robots.txt"), "utf8"), "User-agent: *\nAllow: /\n");
  assert.equal(header("X-Robots-Tag"), undefined);
  const preview = build(scratch("test-dist-preview"), { host: PREVIEW_HOST });
  assert.equal(readFileSync(join(preview.dir, "robots.txt"), "utf8"), "User-agent: *\nDisallow: /\n");
  assert.match(preview.headers, /^ {2}X-Robots-Tag: noindex$/m);
  assert.equal(preview.html, html, "the page itself is the same");
  assert.equal(preview.headers.replace(/^ {2}X-Robots-Tag: noindex\n/m, ""), headers, "and so is every other header");
  for (const host of ["", "evil.example; script-src *", "x\n  Y: z", "localhost"]) assert.throws(() => build(scratch("test-dist-bad"), { host }), /not a host name/);
});

test("the command line: --host and --host=, and a bad flag stops it instead of building for the live site", () => {
  const file = resolve(import.meta.dirname, "../scripts/build.mjs");
  const out = scratch("test-dist-cli");
  const run = (...args) => spawnSync(process.execPath, [file, ...args], { encoding: "utf8" });
  for (const args of [[out, "--host", PREVIEW_HOST, "--no-speech"], ["--no-speech", `--host=${PREVIEW_HOST}`, out]]) {
    rmSync(out, { recursive: true, force: true });
    assert.equal(run(...args).status, 0, args.join(" "));
    assert.equal(readFileSync(join(out, "robots.txt"), "utf8"), "User-agent: *\nDisallow: /\n", args.join(" "));
  }
  for (const args of [[out, "--host"], [out, "--hsot", PREVIEW_HOST], [out, "extra-folder"], [out, "--no-speeches"]]) {
    rmSync(out, { recursive: true, force: true });
    assert.equal(run(...args).status, 2, args.join(" "));
    assert.throws(() => readdirSync(out), "nothing is written");
  }
});

test("page files import what they use; the build inlines them in order and drops each import line", () => {
  const files = {
    "src/a.mjs": "export const A = 1;\n",
    "src/b.mjs": 'import { A } from "./a.mjs";\nexport const B = A + 1;\n',
    "src/ui/c.mjs": 'import { B } from "../b.mjs";\nexport function c() { return B; }\n',
    "src/app.js": 'import { A } from "./a.mjs";\nimport { c } from "./ui/c.mjs";\nreturn c() + A;\n',
  };
  const read = (file) => files[file];
  const out = pageScript(["src/a.mjs", "src/b.mjs", "src/ui/c.mjs"], read);
  assert.doesNotMatch(out, /\bimport\b/);
  assert.equal(new Function(out.replace(/^\n\(\(\) => \{\n/, "").replace(/\n\}\)\(\);\n$/, ""))(), 3, "the names resolve in the one scope");
  assert.throws(() => pageScript(["src/b.mjs", "src/a.mjs"], read), /src\/b\.mjs imports \.\/a\.mjs, which is not inlined before it/);
  assert.throws(() => pageScript(["src/a.mjs"], () => 'import { X } from "./x.mjs";\n'), /not inlined before it/);
  assert.throws(() => pageScript(["src/a.mjs", "src/b.mjs"], (f) => (f === "src/b.mjs" ? 'import { A as Z } from "./a.mjs";\n' : files[f])), /aliased import/);
  assert.throws(() => pageScript(["src/a.mjs", "src/b.mjs"], (f) => (f === "src/b.mjs" ? 'import { Nope } from "./a.mjs";\n' : files[f])), /imports Nope from \.\/a\.mjs, which does not export it/);
  assert.throws(() => pageScript(["src/a.mjs"], (f) => (f === "src/app.js" ? 'import * as all from "./a.mjs";\n' : files[f])), /must not import anything/, "only the plain named form");
  const crlf = pageScript(["src/a.mjs", "src/b.mjs"], (f) => ({ "src/b.mjs": 'import { A } from "./a.mjs";\r\nexport const B = A + 1;\r\n', "src/app.js": "return B;\n" })[f] ?? files[f]);
  assert.doesNotMatch(crlf, /import \{/, "a file saved with Windows line endings loses its import line too");
  assert.match(crlf, /const B = A \+ 1;/);
});

test("R1-9/R1-11: the unapproved suite, folder and Helper build inputs and UI are excluded from the executable page", () => {
  assert.deepEqual(STYLES, ["src/theme.css", "src/app.css"], "only the approved theme and app styles are bundled");
  assert.ok(!INLINED.includes("src/folder-sync.mjs"), "the folder sync module is not bundled");
  assert.ok(INLINED.every((file) => !file.startsWith("src/suite/")), "suite scripts are not bundled");
  const buildSource = readFileSync(resolve(import.meta.dirname, "../scripts/build.mjs"), "utf8");
  for (const banned of ["src/suite", "folder-sync", "HELPER_ORIGIN", "127.0.0.1", "47830", "suiteScript", "suiteShadowStyle"]) {
    assert.ok(!buildSource.includes(banned), `build source does not mention ${banned}`);
  }
  const appSource = readFileSync(resolve(import.meta.dirname, "../src/app.js"), "utf8");
  for (const banned of ["folder-sync", "folderSync", "techies:helperready", "techies:videoselect", "showDirectoryPicker", "saveFolderBtn", "folderBtn"]) {
    assert.ok(!appSource.includes(banned), `app source does not mention ${banned}`);
  }
  const pageSource = readFileSync(resolve(import.meta.dirname, "../src/page.html"), "utf8");
  for (const banned of ["techies-suite", "folderBtn", "saveFolderBtn", "Open folder", "Save to folder"]) {
    assert.ok(!pageSource.includes(banned), `page source does not contain ${banned}`);
  }
  for (const banned of ["<techies-suite", "techies-suite", "folderBtn", "saveFolderBtn", "Open folder", "Save to folder", "enable-helper"]) {
    assert.ok(!html.includes(banned), `built page does not contain ${banned}`);
  }
  for (const banned of ["techies:helperready", "techies:videoselect", "TechiesSuiteElement", "SUITE_APPS", "folderSync", "showDirectoryPicker", "127.0.0.1", "47830", "localhost"]) {
    assert.ok(!script.includes(banned), `built script does not contain ${banned}`);
  }
  assert.ok(!style.includes("--font-ui") && !style.includes("--font-mono"), "suite theme tokens are not bundled");
  assert.doesNotMatch(html, /<a\b[^>]+techies\.tools/i, "the page shows no suite navigation links");
});

test("R1-9/R1-10: the built script and policy have no Helper address, localhost, or suite storage path", () => {
  const csp = directives(rules.get("/")["Content-Security-Policy"]);
  assert.deepEqual(csp.get("connect-src"), ["'self'", PROMPTER, RESTREAM_CHAT], "only this site, the Prompter token route and Restream chat may be called");
  assert.doesNotMatch(header("Content-Security-Policy"), /127\.0\.0\.1|localhost|47830|http:/, "no local Helper or plain HTTP address is allowed");
  const banned = /\b(XMLHttpRequest|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|caches|serviceWorker|importScripts|cookie|console)\b|\bimport\s*\(/;
  assert.doesNotMatch(script, banned, "the full built script keeps no storage, no logger and no dynamic import");
  assert.doesNotMatch(script, /URLSearchParams|themeSwitcher|THEME_STORAGE_KEY|data-theme/i, "no suite theme persistence code is bundled");
  assert.equal(script.match(/URL\.createObjectURL\(new Blob\(/g)?.length, 2, "only the audio worklet and manual report download create blobs");
});

test("approved manual, demo, agent and Save report controls remain in the page", () => {
  for (const id of ["planBtn", "planIn", "demoBtn", "loadBtn", "manualBtn", "goBtn", "runBtn", "endBtn", "copyBtn", "saveBtn"]) {
    assert.ok(html.includes(`id="${id}"`), `the approved control ${id} is built`);
  }
  for (const words of ["Paste it myself", "Load demo show", "Let my agent load it", "Open without listening", "Open producer screen", "Save report", "Copy"]) {
    assert.ok(html.includes(words), `the approved control words "${words}" are built`);
  }
  assert.match(script, /function download\(file, text\)/, "manual Save report keeps its browser download path");
  assert.match(script, /typeof window\.showSaveFilePicker !== "function"/, "manual Save report keeps the no-picker download fallback");
});

test("the real page files say where each name comes from: every name one takes from another page file is imported", () => {
  const exported = new Map();
  for (const file of INLINED) for (const [, name] of readFileSync(resolve(import.meta.dirname, "..", file), "utf8").matchAll(/^export (?:async )?(?:function|const|let|class) (\w+)/gm)) exported.set(name, file);
  const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
  const missing = [];
  for (const file of [...INLINED, "src/app.js"]) {
    const text = readFileSync(resolve(import.meta.dirname, "..", file), "utf8");
    const imported = new Set([...text.matchAll(/^import \{([^}]*)\} from "[^"]+";/gm)].flatMap((m) => m[1].split(",").map((n) => n.trim())));
    const body = strip(text.replace(/^import .*$/gm, ""));
    for (const [name, from] of exported) if (from !== file && !imported.has(name) && new RegExp(`(?<![\\w.$])${name}\\b(?!\\s*:)`).test(body)) missing.push(`${file} uses ${name} from ${from}`);
  }
  assert.deepEqual(missing, []);
});
