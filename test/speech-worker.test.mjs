// Run the worker offline. Replace only the model and resolve its relative imports from the original file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const url = new URL("../src/speech/worker.mjs", import.meta.url);
const code = readFileSync(url, "utf8").replaceAll('from "./', `from "${new URL(".", url)}`).replace("let asr = null;", "let asr = self.asr;");

let workerId = 0;
async function withWorker(asr, exercise) {
  const messages = [];
  globalThis.self = { postMessage: m => messages.push(m), asr };
  try {
    await import(`data:text/javascript,${encodeURIComponent(code)}#${++workerId}`);
    const send = async data => {
      self.onmessage({ data });
      await new Promise(resolve => setImmediate(resolve));
    };
    await exercise(send);
    return messages;
  } finally {
    delete globalThis.self;
  }
}

async function run(lockedSolo, source = "host") {
  const calls = [];
  const messages = await withWorker(async audio => {
    calls.push(audio);
    return { text: "words" };
  }, async send => {
    const audio = async (value, frames) => {
      for (let i = 0; i < frames; i++) {
        await send({ type: "audio", source, lockedSolo, samples: new Float32Array(480).fill(value), rate: 16000 });
      }
    };
    await audio(0.05, 110);
    await audio(0, 60);
    await audio(0.04, 55);
    await send({ type: "stop", source });
    await audio(0.03, 55);
    await send({ type: "stop" });
  });
  return { messages, calls };
}

test("locked solo shows send only finals and pauses, including across Stop", async () => {
  const normal = await run(undefined);
  const solo = await run(true);
  const guest = await run(true, "guest");
  const settled = m => m.final || m.type === "pause";
  assert.deepEqual(solo.messages, normal.messages.filter(settled));
  assert.deepEqual(solo.messages.map(m => m.piece ?? m.type), [1, "pause", 2, 3]);
  assert.equal(guest.calls.length, normal.calls.length);
  assert.equal(normal.calls.length, 8);
  assert.equal(solo.calls.length, 3);
  const finals = normal.calls.filter((_, i) => normal.messages.filter(m => m.type === "text")[i].final);
  finals.forEach((audio, i) => assert.ok(Buffer.from(audio.buffer).equals(Buffer.from(solo.calls[i].buffer))));
});

test("an empty draft before Start cannot block a guest pause queued before locking solo", async () => {
  let release;
  let calls = 0;
  const messages = await withWorker(async () => {
    if (++calls === 1) return new Promise(resolve => { release = resolve; });
    return { text: "guest words" };
  }, async send => {
    const audio = (source, frames, value, lockedSolo = false) => send({
      type: "audio", source, lockedSolo, samples: new Float32Array(480 * frames).fill(value), rate: 16000,
    });
    await audio("host", 40, 0.05);
    assert.equal(calls, 1, "the solo draft goes to the model while the show type can change");
    await audio("host", 40, 0.05); // a second draft waits while the first is being read
    await audio("guest", 50, 0.04);
    await audio("guest", 60, 0);
    await send({ type: "stop", source: "guest" });
    await audio("host", 40, 0.05, true); // supersedes the waiting draft
    release({ text: "" });
    await new Promise(resolve => setImmediate(resolve));
  });
  assert.equal(calls, 2, "only the first draft and the guest final");
  assert.deepEqual(messages.map(m => [m.source, m.type, m.final]), [
    ["guest", "text", true], ["guest", "pause", undefined],
  ]);
});
