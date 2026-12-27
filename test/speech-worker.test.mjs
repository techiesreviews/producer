// Run the worker offline. Replace only the model and resolve its relative imports from the original file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const url = new URL("../src/speech/worker.mjs", import.meta.url);
const code = readFileSync(url, "utf8").replaceAll('from "./', `from "${new URL(".", url)}`).replace("let asr = null;", "let asr = self.asr;");

async function run(solo, source = "host") {
  const messages = [];
  const calls = [];
  globalThis.self = {
    postMessage: m => messages.push(m),
    asr: async audio => { calls.push(audio); return { text: "words" }; },
  };
  try {
    await import(`data:text/javascript,${encodeURIComponent(code)}#${solo}-${source}`);
    const send = async data => {
      self.onmessage({ data });
      await new Promise(resolve => setImmediate(resolve));
    };
    const audio = async (value, frames) => {
      for (let i = 0; i < frames; i++) {
        await send({ type: "audio", source, solo, samples: new Float32Array(480).fill(value), rate: 16000 });
      }
    };
    await audio(0.05, 110);
    await audio(0, 60);
    await audio(0.04, 55);
    await send({ type: "stop", source });
    await audio(0.03, 55);
    await send({ type: "stop" });
    return { messages, calls };
  } finally {
    delete globalThis.self;
  }
}

test("solo host drafts signal speech without reading audio, including across Stop", async () => {
  const normal = await run(undefined);
  const solo = await run(true);
  const guest = await run(true, "guest");
  const settled = m => m.final || m.type === "pause";
  assert.deepEqual(solo.messages.filter(settled), normal.messages.filter(settled));
  assert.deepEqual(solo.messages.filter(settled).map(m => m.piece ?? m.type), [1, "pause", 2, 3]);
  assert.equal(guest.calls.length, normal.calls.length);
  assert.equal(normal.calls.length, 8);
  assert.equal(solo.calls.length, 3);
  assert.equal(solo.messages.filter(m => m.type === "talking" && m.source === "host").length, 5);
  const finals = normal.calls.filter((_, i) => normal.messages.filter(m => m.type === "text")[i].final);
  finals.forEach((audio, i) => assert.ok(Buffer.from(audio.buffer).equals(Buffer.from(solo.calls[i].buffer))));
});
