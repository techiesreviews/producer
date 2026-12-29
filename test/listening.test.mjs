// The listening session (src/listening.mjs): the one owner of the host's microphone, the guest's shared tab, the speech
// engine and the flags between them. The browser's pieces are passed in, so these checks drive it with fakes: a
// microphone and a tab picker that answer when told, an audio tap that hands over sound when told, a speech worker
// that answers when told and a stand-in for the browser's speech service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createListening } from "../src/listening.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function fakeTrack(kind, surface) {
  const listeners = [];
  return {
    kind,
    stopped: false,
    stop() { this.stopped = true; },
    addEventListener(type, fn) { if (type === "ended") listeners.push(fn); },
    end() { for (const fn of listeners) fn(); },
    getSettings: () => (surface ? { displaySurface: surface } : {}),
  };
}

function fakeStream({ audio = true, surface = null } = {}) {
  const tracks = [...(surface ? [fakeTrack("video", surface)] : []), ...(audio ? [fakeTrack("audio")] : [])];
  return {
    tracks,
    getTracks: () => [...tracks],
    getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
    getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
  };
}

/** A promise the check settles by hand. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup({ tabSound = { on: true }, webSpeech = { on: true, company: "Google" }, stream = "restream" } = {}) {
  const asks = { mic: [], tab: [] };
  const media = {
    // Each ask waits until the check answers it: asks.mic[i].give(stream) or .refuse(name).
    getUserMedia(constraints) {
      const d = deferred();
      asks.mic.push({ constraints, give: (s = fakeStream()) => { d.resolve(s); return s; }, refuse: (name) => d.reject(Object.assign(new Error(name), { name })) });
      return d.promise;
    },
    getDisplayMedia(options) {
      const d = deferred();
      asks.tab.push({ options, give: (s = fakeStream({ surface: "browser" })) => { d.resolve(s); return s; }, refuse: (name) => d.reject(Object.assign(new Error(name), { name })) });
      return d.promise;
    },
  };
  const taps = [];
  const openTap = async (getStream, onChunk) => {
    const s = await getStream();
    const tap = { stream: s, onChunk, closed: false, close() { this.closed = true; for (const t of s.getTracks()) t.stop(); } };
    taps.push(tap);
    return tap;
  };
  const workers = [];
  const newWorker = () => {
    const listeners = { message: [], error: [] };
    const w = {
      posted: [],
      terminated: false,
      postMessage(message, transfer) { w.posted.push({ message, transfer }); },
      addEventListener(type, fn) { listeners[type].push(fn); },
      terminate() { w.terminated = true; },
      emit(data) { for (const fn of listeners.message) fn({ data }); },
      crash() { for (const fn of listeners.error) fn({}); },
      sent: (type) => w.posted.map((p) => p.message).filter((m) => m.type === type),
    };
    workers.push(w);
    return w;
  };
  const service = { made: 0, log: [], hooks: null };
  const createService = (hooks) => {
    service.made++;
    service.hooks = hooks;
    return { start: (track) => service.log.push(["start", track]), stop: () => service.log.push(["stop"]) };
  };
  const out = { changes: 0, levels: [], texts: [], pauses: [], fails: [] };
  const picked = { stream, locked: false };
  const session = createListening({
    media,
    openTap,
    newWorker,
    createService,
    features: { tabSound, webSpeech },
    stream: () => picked.stream,
    modeLocked: () => picked.locked,
    onChange: () => { out.changes++; },
    onLevel: (source, fill) => out.levels.push([source, fill]),
    onText: (piece) => out.texts.push(piece),
    onPause: (source, at) => out.pauses.push([source, at]),
    onFail: (engine, reason) => { out.fails.push([engine, reason]); out.atFail = session.view(); },
  });
  return { session, asks, taps, workers, service, out, picked };
}

const chunk = (value, n = 4) => new Float32Array(n).fill(value);

/** The model on this computer, loaded and ready. */
function modelReady(t) {
  t.session.loadModel();
  t.workers.at(-1).emit({ type: "ready" });
  return t.workers.at(-1);
}

/** The setup done the usual way: guest yes, microphone on, tab shared, model ready. */
async function readySetup(t) {
  t.session.answerGuest("yes");
  const micPress = t.session.pressMic();
  t.asks.mic.at(-1).give();
  await micPress;
  const share = t.session.pressTab();
  t.asks.tab.at(-1).give();
  await share;
  return modelReady(t);
}

test("the microphone: a press turns it on (its meter moves), a second press turns it off and lets the tracks go", async () => {
  const t = setup();
  assert.equal(t.session.view().mic, false);
  const press = t.session.pressMic();
  assert.equal(t.session.view().micBusy, true, "busy while the browser asks");
  assert.equal(t.asks.mic.length, 1);
  assert.deepEqual(t.asks.mic[0].constraints, { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  t.session.pressMic();
  assert.equal(t.asks.mic.length, 1, "a second press while the browser asks does nothing");
  const stream = t.asks.mic[0].give();
  await press;
  assert.deepEqual({ mic: t.session.view().mic, busy: t.session.view().micBusy }, { mic: true, busy: false });
  t.taps[0].onChunk(chunk(0.1), 48000);
  assert.equal(t.out.levels.length, 1);
  assert.equal(t.out.levels[0][0], "host");
  assert.ok(t.out.levels[0][1] > 0, "the host's meter moves with the sound");
  await t.session.pressMic();
  assert.equal(t.session.view().mic, false);
  assert.equal(t.taps[0].closed, true, "the tap is closed");
  assert.ok(stream.tracks.every((tr) => tr.stopped), "the browser's microphone light goes out");
});

test("a refused microphone says why on the view; the next press asks again and clears it", async () => {
  const t = setup();
  let press = t.session.pressMic();
  t.asks.mic[0].refuse("NotAllowedError");
  await press;
  assert.deepEqual({ mic: t.session.view().mic, error: t.session.view().micError, busy: t.session.view().micBusy }, { mic: false, error: "NotAllowedError", busy: false });
  press = t.session.pressMic();
  assert.equal(t.session.view().micBusy, true);
  t.asks.mic[1].give();
  await press;
  assert.deepEqual({ mic: t.session.view().mic, error: t.session.view().micError }, { mic: true, error: "" });
});

test("a microphone that ends on its own (unplugged) turns off at once", async () => {
  const t = setup();
  const press = t.session.pressMic();
  const stream = t.asks.mic[0].give();
  await press;
  stream.getAudioTracks()[0].end();
  assert.equal(t.session.view().mic, false);
  assert.equal(t.taps[0].closed, true);
});

test("listening: Open starts it with the model ready; each source's sound goes to the worker under its own label, only while listening", async () => {
  const t = setup();
  const worker = await readySetup(t);
  const [micTap, tabTap] = t.taps;
  micTap.onChunk(chunk(0.1), 48000);
  assert.equal(worker.sent("audio").length, 0, "nothing goes to the worker before listening");
  t.session.open();
  assert.equal(t.session.view().listening, true);
  const samples = chunk(0.2);
  micTap.onChunk(samples, 48000);
  tabTap.onChunk(chunk(0.3), 44100);
  const audio = worker.posted.filter((p) => p.message.type === "audio");
  assert.deepEqual(audio.map((p) => [p.message.source, p.message.rate]), [["host", 48000], ["guest", 44100]], "never mixed: each labelled with its source");
  assert.equal(audio[0].message.samples, samples, "the tap's own chunk, handed on");
  assert.deepEqual(audio[0].transfer, [samples.buffer], "moved to the worker, not copied");
  assert.deepEqual(t.out.levels.map(([source]) => source), ["host", "host", "guest"], "both meters move");
});

test("listening needs the microphone and a ready engine: without the model the sign stays off", async () => {
  const t = setup();
  t.session.answerGuest("solo");
  const press = t.session.pressMic();
  t.asks.mic[0].give();
  await press;
  t.session.open();
  assert.equal(t.session.view().listening, false, "no model yet");
  assert.equal(t.session.view().speech, false);
  modelReady(t);
  assert.equal(t.session.view().speech, true);
  t.session.open();
  assert.equal(t.session.view().listening, true);
});

test("Stop ends listening at once: the microphone and the guest tab go, the worker hears both stop, and the flags reset", async () => {
  const t = setup();
  const worker = await readySetup(t);
  t.session.open();
  await t.session.pressListen(); // listening: the press is Stop
  const v = t.session.view();
  assert.deepEqual({ mic: v.mic, tab: v.tab, listening: v.listening, tabPhase: v.tabPhase }, { mic: false, tab: false, listening: false, tabPhase: "idle" });
  assert.ok(t.taps.every((tap) => tap.closed), "both taps closed");
  assert.deepEqual(worker.sent("stop").map((m) => m.source), ["host", "guest"]);
  assert.equal(t.asks.tab.length, 1);
  // Listen asks for both again: the tab picker opens straight from the press, beside the microphone.
  const listen = t.session.pressListen();
  assert.equal(t.session.view().listen.phase, "busy");
  assert.equal(t.asks.tab.length, 2, "the tab is asked for again");
  assert.equal(t.asks.mic.length, 2);
  t.asks.mic[1].give();
  await listen;
  assert.deepEqual({ mic: t.session.view().mic, listening: t.session.view().listening, phase: t.session.view().listen.phase }, { mic: true, listening: true, phase: "idle" });
  t.asks.tab[1].give();
  await settle();
  assert.equal(t.session.view().tab, true, "the tab joins once picked");
});

test("the guest tab: shared from its button, stopped by a second press; a tab that ends while listening is asked for again on Listen", async () => {
  const t = setup();
  const worker = await readySetup(t);
  assert.deepEqual({ tab: t.session.view().tab, phase: t.session.view().tabPhase }, { tab: true, phase: "on" });
  const options = t.asks.tab[0].options;
  assert.equal(options.systemAudio, "exclude");
  assert.equal(options.selfBrowserSurface, "exclude");
  assert.deepEqual(options.audio, { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  t.session.pressTab();
  assert.equal(t.session.view().tab, false);
  assert.equal(t.taps[1].closed, true);
  assert.deepEqual(worker.sent("stop").map((m) => m.source), ["guest"]);
  // Shared again, then ended from the browser's own bar while listening.
  const share = t.session.pressTab();
  t.asks.tab[1].give();
  await share;
  t.session.open();
  t.taps[2].stream.getVideoTracks()[0].end();
  assert.equal(t.session.view().tab, false);
  await t.session.pressListen(); // Stop
  const listen = t.session.pressListen();
  assert.equal(t.asks.tab.length, 3, "Listen asks for the tab again");
  t.asks.mic.at(-1).give();
  await listen;
});

test("a tab that ends while not listening is not asked for again", async () => {
  const t = setup();
  await readySetup(t);
  t.taps[1].stream.getAudioTracks()[0].end();
  t.session.open();
  await t.session.pressListen(); // Stop
  const listen = t.session.pressListen();
  assert.equal(t.asks.tab.length, 1);
  t.asks.mic.at(-1).give();
  await listen;
});

test("the tab picker's failures show on the button; a window or a tab without sound is let go", async () => {
  const t = setup();
  t.session.answerGuest("yes");
  let share = t.session.pressTab();
  assert.equal(t.session.view().tabPhase, "busy");
  t.session.pressTab();
  assert.equal(t.asks.tab.length, 1, "a press while the picker is open does nothing");
  t.asks.tab[0].refuse("NotAllowedError");
  await share;
  assert.deepEqual({ phase: t.session.view().tabPhase, problem: t.session.view().tabFailure }, { phase: "error", problem: "NotAllowedError" });
  share = t.session.pressTab();
  const window = t.asks.tab[1].give(fakeStream({ surface: "window" }));
  await share;
  assert.deepEqual({ phase: t.session.view().tabPhase, problem: t.session.view().tabFailure }, { phase: "error", problem: "NotATab" });
  assert.ok(window.tracks.every((tr) => tr.stopped));
  share = t.session.pressTab();
  const silent = t.asks.tab[2].give(fakeStream({ audio: false, surface: "browser" }));
  await share;
  assert.equal(t.session.view().tabFailure, "NoTabSound");
  assert.ok(silent.tracks.every((tr) => tr.stopped));
  assert.equal(t.taps.length, 0, "no tap was opened for any of them");
});

test("a guest who says no, or a solo show, stops a shared tab, and a tab picked after the answer is let go", async () => {
  const t = setup();
  await readySetup(t);
  t.session.answerGuest("no");
  assert.equal(t.session.view().tab, false);
  assert.equal(t.taps[1].closed, true);
  assert.equal(t.session.tabView().off, true, "the tab button is switched off with the reason");
  // Yes again, the picker opens, and the host says Solo show while it is open.
  t.session.answerGuest("yes");
  const share = t.session.pressTab();
  t.session.answerGuest("solo");
  assert.equal(t.session.view().tabPhase, "idle");
  const late = t.asks.tab[1].give();
  await share;
  assert.equal(t.session.view().tab, false, "the late tab is not kept");
  assert.ok(t.taps.at(-1).closed && late.tracks.every((tr) => tr.stopped), "and its sharing light goes out");
});

test("OBS has no studio tab: picking it stops a shared tab", async () => {
  const t = setup();
  await readySetup(t);
  t.picked.stream = "obs";
  t.session.streamChanged();
  assert.equal(t.session.view().tab, false);
  assert.equal(t.taps[1].closed, true);
  assert.equal(t.session.tabView().off, true);
});

test("speech results flow: the worker's progress and ready show on the view, its text and pauses go to the page", async () => {
  const t = setup();
  t.session.loadModel();
  const worker = t.workers[0];
  assert.deepEqual(worker.sent("load"), [{ type: "load" }]);
  assert.deepEqual(t.session.view().model, { phase: "loading", percent: 0, reason: "" });
  t.session.loadModel();
  assert.equal(t.workers.length, 1, "one worker");
  worker.emit({ type: "progress", loaded: 41, total: 82 });
  assert.equal(t.session.view().model.percent, 50);
  worker.emit({ type: "ready" });
  assert.equal(t.session.view().model.phase, "ready");
  const piece = { type: "text", source: "guest", piece: 3, final: true, text: "Hello there", start: 1, end: 2 };
  worker.emit(piece);
  worker.emit({ type: "pause", source: "guest", at: 3.5 });
  assert.deepEqual(t.out.texts, [piece]);
  assert.deepEqual(t.out.pauses, [["guest", 3.5]]);
});

test("a model that fails: the page hears it first, the worker is ended, the view says why and the model can be loaded again", async () => {
  const t = setup();
  await readySetup(t);
  t.session.open();
  const worker = t.workers[0];
  worker.emit({ type: "error", reason: "out of memory" });
  assert.deepEqual(t.out.fails, [["local", "out of memory"]]);
  assert.equal(t.out.atFail.listening, true, "the page hears it before anything is let go");
  assert.equal(worker.terminated, true);
  assert.deepEqual(t.session.view().model, { phase: "error", percent: 0, reason: "out of memory" });
  assert.equal(t.session.view().speech, false);
  worker.emit({ type: "text", source: "host", piece: 1, final: true, text: "late", start: 0, end: 1 });
  assert.equal(t.out.texts.length, 0, "nothing from the ended worker");
  t.session.loadModel();
  assert.equal(t.workers.length, 2);
  t.workers[1].crash();
  assert.equal(t.session.view().model.reason, "the speech worker could not start");
});

test("the browser's speech service: picked, it lets the tab go and hears the host's microphone track; its text is the host's", async () => {
  const t = setup();
  await readySetup(t);
  t.session.pickEngine("browser");
  assert.equal(t.session.view().engine, "browser");
  assert.equal(t.session.view().tab, false, "the guest tab is let go");
  assert.equal(t.taps[1].closed, true);
  assert.equal(t.session.tabView().off, true);
  assert.equal(t.session.view().speech, true, "nothing to download");
  t.session.open();
  assert.equal(t.session.view().listening, true);
  const track = t.taps[0].stream.getAudioTracks()[0];
  assert.deepEqual(t.service.log, [["start", track]]);
  t.taps[0].onChunk(chunk(0.2), 48000);
  assert.equal(t.workers[0].sent("audio").length, 0, "the model gets no sound while the service is used");
  t.service.hooks.onText({ piece: 1, final: true, text: "Hi", start: 0, end: 1 });
  t.service.hooks.onPause(2);
  assert.deepEqual(t.out.texts, [{ piece: 1, final: true, text: "Hi", start: 0, end: 1, source: "host" }]);
  assert.deepEqual(t.out.pauses, [["host", 2]]);
});

test("a browser without the service stays on the model", () => {
  const t = setup({ webSpeech: { on: false, reason: "none" } });
  t.session.pickEngine("browser");
  assert.equal(t.session.view().engine, "local");
});

test("the service's failure: the page hears it first, then the model is picked again with the reason kept until the service is picked again", async () => {
  const t = setup();
  await readySetup(t);
  t.session.pickEngine("browser");
  t.session.open();
  t.service.hooks.onFail("the browser blocked its speech service");
  assert.deepEqual(t.out.fails, [["browser", "the browser blocked its speech service"]]);
  assert.equal(t.out.atFail.engine, "browser", "the page hears it while the service is still the engine");
  assert.equal(t.session.view().engine, "local", "then the model is picked again");
  assert.equal(t.session.view().serviceFailure, "the browser blocked its speech service");
  assert.ok(t.service.log.some(([what]) => what === "stop"), "the service is stopped");
  t.session.pickEngine("browser");
  assert.equal(t.session.view().serviceFailure, "");
});

test("a Listen whose microphone fails says so on Listen; a tab picked meanwhile is let go and asked for again next time", async () => {
  const t = setup();
  await readySetup(t);
  t.session.open();
  await t.session.pressListen(); // Stop
  const listen = t.session.pressListen();
  t.asks.mic.at(-1).refuse("NotFoundError");
  await listen;
  assert.deepEqual(t.session.view().listen, { phase: "error", error: "NotFoundError" });
  assert.equal(t.session.view().micError, "NotFoundError");
  t.asks.tab.at(-1).give();
  await settle();
  assert.equal(t.session.view().tab, false, "no microphone, so the tab is let go");
  assert.equal(t.taps.at(-1).closed, true);
  const again = t.session.pressListen();
  assert.equal(t.asks.tab.length, 3, "and asked for again");
  t.asks.mic.at(-1).give();
  await again;
  assert.deepEqual(t.session.view().listen, { phase: "idle", error: "" });
  t.session.open();
  assert.equal(t.session.view().listen.phase, "idle");
});

test("End & report: everything stops, and a microphone the browser grants after End is let go at once", async () => {
  const t = setup();
  const worker = await readySetup(t);
  t.session.open();
  await t.session.pressListen(); // Stop
  const listen = t.session.pressListen();
  t.session.end();
  const late = t.asks.mic.at(-1).give();
  await listen;
  assert.equal(t.session.view().mic, false);
  assert.equal(t.session.view().listening, false);
  assert.ok(late.tracks.every((tr) => tr.stopped), "the late microphone is let go");
  assert.equal(t.session.view().tab, false);
  assert.ok(worker.sent("stop").length >= 2);
});

test("Stop cancels a pending Listen before an engine switch; a late microphone cannot start speech", async () => {
  const t = setup();
  modelReady(t);
  t.session.openManual();
  const pending = t.session.pressListen();
  t.session.stop();
  t.session.pickEngine("browser");
  const late = t.asks.mic.at(-1).give();
  await pending;
  assert.equal(t.session.view().mic, false);
  assert.equal(t.session.view().listening, false);
  assert.ok(late.tracks.every(track => track.stopped));
  assert.equal(t.service.log.filter(([kind]) => kind === "start").length, 0);
});

test("a cancelled microphone grant cannot replace or stop a newer active microphone", async () => {
  const t = setup();
  modelReady(t);
  const old = t.session.pressListen();
  t.session.stop();
  t.session.pickEngine("browser");
  const current = t.session.pressMic();
  const kept = t.asks.mic.at(-1).give();
  await current;
  t.session.open();
  const late = t.asks.mic[0].give();
  await old;
  assert.ok(late.tracks.every(track => track.stopped));
  assert.ok(kept.tracks.every(track => !track.stopped));
  assert.equal(t.session.view().mic, true);
  assert.equal(t.session.view().listening, true);
  assert.equal(t.service.log.filter(([kind]) => kind === "start").length, 1);
});

test("a cancelled microphone rejection cannot overwrite a newer active microphone", async () => {
  const t = setup();
  modelReady(t);
  const old = t.session.pressListen();
  t.session.stop();
  const current = t.session.pressMic();
  const kept = t.asks.mic.at(-1).give();
  await current;
  t.session.open();
  t.asks.mic[0].refuse("NotAllowedError");
  await old;
  assert.equal(t.session.view().mic, true);
  assert.equal(t.session.view().listening, true);
  assert.equal(t.session.view().listen.phase, "idle");
  assert.equal(t.session.view().micError, "");
  assert.ok(kept.tracks.every(track => !track.stopped));
});

test("cancelling a pending Setup microphone releases its late grant", async () => {
  const t = setup();
  const pending = t.session.pressMic();
  t.session.stop();
  const late = t.asks.mic[0].give();
  await pending;
  assert.ok(late.tracks.every(track => track.stopped));
  assert.equal(t.session.view().mic, false);
  assert.equal(t.session.view().micBusy, false);
  assert.equal(t.session.view().listening, false);
});

for (const first of ["pressMic", "pressListen"]) for (const olderGrants of [true, false]) for (const newerGrants of [true, false]) for (const olderFirst of [true, false]) {
  test(`overlapping ${first} and the other control recover; old grant ${olderGrants}, new grant ${newerGrants}, older first ${olderFirst}`, async () => {
    const t = setup();
    modelReady(t);
    const second = first === "pressMic" ? "pressListen" : "pressMic";
    const older = t.session[first]();
    const newer = t.session[second]();
    assert.equal(t.asks.mic.length, 2);
    let stale;
    let kept;
    const finishOlder = async () => {
      if (olderGrants) stale = t.asks.mic[0].give();
      else t.asks.mic[0].refuse("NotAllowedError");
      await older;
    };
    const finishNewer = async () => {
      if (newerGrants) kept = t.asks.mic[1].give();
      else t.asks.mic[1].refuse("NotAllowedError");
      await newer;
    };
    if (olderFirst) { await finishOlder(); await finishNewer(); }
    else { await finishNewer(); await finishOlder(); }
    const view = t.session.view();
    assert.equal(view.micBusy, false);
    assert.equal(view.listen.phase, second === "pressListen" && !newerGrants ? "error" : "idle");
    assert.equal(view.mic, newerGrants);
    assert.equal(view.listening, second === "pressListen" && newerGrants);
    if (stale) assert.ok(stale.tracks.every(track => track.stopped));
    if (kept) assert.ok(kept.tracks.every(track => !track.stopped));
    assert.equal(t.session.openManual(), true, "settled permission requests must not block manual opening");
    const retryMic = t.session.pressMic();
    assert.equal(t.asks.mic.length, 3, "Microphone accepts another press");
    t.asks.mic.at(-1).give();
    await retryMic;
    await t.session.pressMic();
    const retryListen = t.session.pressListen();
    assert.equal(t.asks.mic.length, 4, "Listen accepts another press");
    t.asks.mic.at(-1).give();
    await retryListen;
    assert.equal(t.session.view().listening, true);
    t.session.end();
  });
}

test("ordinary Setup microphone off and on preserves prepared guest sound", async () => {
  const t = setup();
  const worker = await readySetup(t);
  const guest = t.taps[1];
  await t.session.pressMic();
  assert.equal(t.session.view().mic, false);
  assert.equal(t.session.view().tab, true);
  assert.equal(guest.closed, false);
  const on = t.session.pressMic();
  t.asks.mic.at(-1).give();
  await on;
  assert.equal(t.session.view().tab, true);
  assert.equal(t.asks.tab.length, 1, "prepared guest sound needs no new sharing choice");
  assert.ok(guest.stream.tracks.every(track => !track.stopped));
  t.session.open();
  guest.onChunk(chunk(0.2), 48000);
  assert.equal(worker.sent("audio").at(-1).source, "guest");
  t.session.end();
});

for (const guestFirst of [true, false]) {
  test(`Microphone off cancels pending Listen and guest grants; guest first ${guestFirst}`, async () => {
    const t = setup();
    await readySetup(t);
    t.session.open();
    t.session.stop();
    const prepare = t.session.pressMic();
    t.asks.mic.at(-1).give();
    await prepare;
    const retry = t.session.pressListen();
    assert.equal(t.asks.tab.length, 2);
    await t.session.pressMic();
    let lateMic;
    let lateTab;
    if (guestFirst) { lateTab = t.asks.tab.at(-1).give(); await settle(); lateMic = t.asks.mic.at(-1).give(); }
    else { lateMic = t.asks.mic.at(-1).give(); await retry; lateTab = t.asks.tab.at(-1).give(); }
    await retry;
    await settle();
    assert.ok([...lateMic.tracks, ...lateTab.tracks].every(track => track.stopped));
    const view = t.session.view();
    assert.equal(view.mic || view.tab || view.listening, false);
    assert.equal(view.listen.phase, "idle");
    t.session.end();
  });
}

test("switching Microphone off cancels a pending Listen retry", async () => {
  const t = setup();
  modelReady(t);
  const prepare = t.session.pressMic();
  const previous = t.asks.mic[0].give();
  await prepare;
  const retry = t.session.pressListen();
  await t.session.pressMic();
  assert.ok(previous.tracks.every(track => track.stopped));
  const late = t.asks.mic[1].give();
  await retry;
  assert.ok(late.tracks.every(track => track.stopped), "Microphone off must reject the pending permission answer");
  assert.equal(t.session.view().mic, false);
  assert.equal(t.session.view().listening, false);
  assert.equal(t.session.view().listen.phase, "idle");
  t.session.end();
});

for (const olderFirst of [true, false]) for (const finalAction of ["stop", "end"]) {
  test(`immediate Listen retry releases every microphone; older first ${olderFirst}, then ${finalAction}`, async () => {
    const t = setup();
    modelReady(t);
    const older = t.session.pressListen();
    const newer = t.session.pressMic();
    let stale;
    let previous;
    const finishOlder = async () => { stale = t.asks.mic[0].give(); await older; };
    const finishNewer = async () => { previous = t.asks.mic[1].give(); await newer; };
    if (olderFirst) { await finishOlder(); await finishNewer(); }
    else { await finishNewer(); await finishOlder(); }
    assert.ok(stale.tracks.every(track => track.stopped));
    assert.ok(previous.tracks.every(track => !track.stopped));
    const retry = t.session.pressListen();
    assert.equal(t.asks.mic.length, 3);
    const replacement = t.asks.mic[2].give();
    await retry;
    assert.ok(previous.tracks.every(track => track.stopped), "adopting the replacement releases the previous microphone");
    assert.ok(replacement.tracks.every(track => !track.stopped));
    assert.equal(t.session.view().mic, true);
    assert.equal(t.session.view().listening, true);
    t.session[finalAction]();
    assert.ok(t.taps.every(tap => tap.closed && tap.stream.tracks.every(track => track.stopped)));
    assert.equal(t.session.view().mic, false);
    assert.equal(t.session.view().listening, false);
  });
}

for (const method of ["pressMic", "pressListen"]) for (const olderGrants of [true, false]) {
  test(`cancelled ${method} cannot clear a newer pending press; old grant ${olderGrants}`, async () => {
    const t = setup();
    modelReady(t);
    const older = t.session[method]();
    t.session.stop();
    const newer = t.session[method]();
    let stale;
    if (olderGrants) stale = t.asks.mic[0].give();
    else t.asks.mic[0].refuse("NotAllowedError");
    await older;
    assert.equal(method === "pressMic" ? t.session.view().micBusy : t.session.view().listen.phase === "busy", true);
    assert.equal(t.session.openManual(), false, "the newer permission choice is still pending");
    if (stale) assert.ok(stale.tracks.every(track => track.stopped));
    const kept = t.asks.mic[1].give();
    await newer;
    assert.equal(t.session.view().micBusy, false);
    assert.equal(t.session.view().listen.phase, "idle");
    assert.ok(kept.tracks.every(track => !track.stopped));
    t.session.end();
  });
}

test("every change is told to the page", async () => {
  const t = setup();
  const before = t.out.changes;
  t.session.answerGuest("yes");
  assert.ok(t.out.changes > before);
  const after = t.out.changes;
  const press = t.session.pressMic();
  t.asks.mic[0].give();
  await press;
  assert.ok(t.out.changes >= after + 2, "busy, then on");
});

test("picking the browser's service while the tab picker is open lets the late tab go", async () => {
  const t = setup();
  t.session.answerGuest("yes");
  const share = t.session.pressTab();
  assert.equal(t.session.view().tabPhase, "busy");
  t.session.pickEngine("browser");
  assert.equal(t.session.view().tabPhase, "idle");
  const late = t.asks.tab[0].give();
  await share;
  assert.deepEqual({ tab: t.session.view().tab, phase: t.session.view().tabPhase }, { tab: false, phase: "idle" });
  assert.ok(t.taps[0].closed && late.tracks.every((tr) => tr.stopped), "its sharing light goes out");
});

test("picking the browser's service clears a tab error", async () => {
  const t = setup();
  t.session.answerGuest("yes");
  const share = t.session.pressTab();
  t.asks.tab[0].refuse("NotAllowedError");
  await share;
  assert.equal(t.session.view().tabPhase, "error");
  t.session.pickEngine("browser");
  assert.deepEqual({ phase: t.session.view().tabPhase, problem: t.session.view().tabFailure }, { phase: "idle", problem: "" });
});

test('manual opening releases prepared sound and refuses while a permission answer is pending', async () => {
  const t = setup();
  const pending = t.session.pressMic();
  assert.equal(t.session.openManual(), false);
  t.asks.mic.at(-1).give();
  await pending;
  t.session.answerGuest('yes');
  const sharing = t.session.pressTab();
  t.asks.tab.at(-1).give();
  await sharing;
  assert.equal(t.session.openManual(), true);
  assert.equal(t.session.view().mic, false);
  assert.equal(t.session.view().tab, false);
  assert.equal(t.session.view().listening, false);
  assert.equal(t.session.view().guest, 'yes');
  assert.ok(t.taps.every(tap => tap.closed));
});

test("the local worker skips drafts only after Start locks a solo show, including after Listen", async () => {
  const t = setup();
  const worker = await readySetup(t);
  t.session.open();
  const mic = () => t.taps[0].onChunk(chunk(0.1), 16000);
  for (const answer of ["solo", null, "no", "yes", "solo"]) {
    t.session.answerGuest(answer);
    mic();
  }
  assert.deepEqual(worker.sent("audio").map(m => m.lockedSolo), [false, false, false, false, false]);
  t.picked.locked = true;
  mic();
  assert.equal(worker.sent("audio").at(-1).lockedSolo, true);
  t.session.stop();
  const listen = t.session.pressListen();
  t.asks.mic.at(-1).give();
  await listen;
  t.taps.at(-1).onChunk(chunk(0.1), 16000);
  assert.equal(worker.sent("audio").length, 7);
  assert.equal(worker.sent("audio").at(-1).lockedSolo, true);
});

test("a guest show keeps drafts for both sources after Start", async () => {
  const t = setup();
  const worker = await readySetup(t);
  t.session.open();
  t.picked.locked = true;
  for (const tap of t.taps) tap.onChunk(chunk(0.1), 16000);
  assert.deepEqual(worker.sent("audio").map(m => [m.source, m.lockedSolo]), [["host", false], ["guest", false]]);
});
