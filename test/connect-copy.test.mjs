import { test } from "node:test";
import assert from "node:assert/strict";
import { createConnectCopy } from "../src/connect-copy.mjs";

// A promise and its resolve, to settle a token or a clipboard write when the test says so.
const later = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

// A browser clipboard: with ClipboardItem (Chrome, Safari) the write takes items whose text is a promise; without it
// (Firefox before 127) only writeText. `fail` makes the next write refuse.
function fakeBrowser({ items = true } = {}) {
  const copied = [];
  const byHand = [];
  const state = { fail: false, writes: [] };
  class Item { constructor(parts) { this.parts = parts; } }
  const board = {
    async writeText(t) { if (state.fail) throw new Error("refused"); copied.push(t); },
    write: items ? (list) => {
      const w = later();
      state.writes.push(w);
      list[0].parts["text/plain"].then(async (blob) => (state.fail ? w.reject(new Error("refused")) : (copied.push(await blob.text()), w.resolve())), w.reject);
      return w.promise;
    } : undefined,
  };
  const copy = createConnectCopy({ clipboard: () => board, item: () => (items ? Item : null), byHand: (t) => byHand.push(t) });
  return { copy, copied, byHand, state, board };
}

test("the connect copy puts the text on the clipboard once it is in, with a ClipboardItem", async () => {
  const b = fakeBrowser();
  const text = later();
  const done = b.copy.copy(text.promise);
  assert.equal(b.state.writes.length, 1, "the write starts inside the click, before the text is in");
  text.resolve("connect line");
  assert.equal(await done, true);
  assert.deepEqual(b.copied, ["connect line"]);
  assert.deepEqual(b.byHand, []);
});

test("without ClipboardItem the connect copy waits for the text and uses writeText", async () => {
  const b = fakeBrowser({ items: false });
  assert.equal(await b.copy.copy(Promise.resolve("message")), true);
  assert.deepEqual(b.copied, ["message"]);
});

test("a write that fails hands the text over to copy by hand", async () => {
  for (const items of [true, false]) {
    const b = fakeBrowser({ items });
    b.state.fail = true;
    assert.equal(await b.copy.copy(Promise.resolve("message")), false);
    assert.deepEqual(b.copied, []);
    assert.deepEqual(b.byHand, ["message"], `items ${items}`);
  }
});

test("a browser with no clipboard at all shows the text to copy by hand", async () => {
  const byHand = [];
  const copy = createConnectCopy({ clipboard: () => undefined, item: () => null, byHand: (t) => byHand.push(t) });
  assert.equal(await copy.copy(Promise.resolve("message")), false);
  assert.deepEqual(byHand, ["message"]);
});

test("a connection that gave no token copies nothing and shows nothing", async () => {
  for (const items of [true, false]) {
    const b = fakeBrowser({ items });
    assert.equal(await b.copy.copy(Promise.resolve(null)), false);
    assert.deepEqual(b.copied, []);
    assert.deepEqual(b.byHand, []);
  }
});

test("only the newest click copies: an older one still on its way copies nothing", async () => {
  const b = fakeBrowser();
  const first = later();
  const older = b.copy.copy(first.promise);
  const newer = b.copy.copy(Promise.resolve("second"));
  assert.equal(await newer, true);
  first.resolve("first");
  assert.equal(await older, null, "the older click hands over to the newer one");
  assert.deepEqual(b.copied, ["second"]);
  assert.deepEqual(b.byHand, []);
});

test("an older click whose write fails late, after a newer one copied, shows nothing to copy by hand", async () => {
  const b = fakeBrowser();
  const held = later();
  const real = b.board.write;
  b.board.write = (list) => { // the older click's write hangs, then refuses; like a browser it still reads its item
    b.board.write = real;
    list[0].parts["text/plain"].catch(() => {}); // safe to drop: this held write refuses on its own below, as a browser would
    return held.promise;
  };
  const older = b.copy.copy(Promise.resolve("first"));
  const newer = b.copy.copy(Promise.resolve("second"));
  assert.equal(await newer, true);
  held.reject(new Error("held, then refused"));
  assert.equal(await older, null);
  assert.deepEqual(b.copied, ["second"]);
  assert.deepEqual(b.byHand, []);
});

test("cancel (the connection ended) during a copy: it copies nothing and shows nothing", async () => {
  for (const items of [true, false]) {
    const b = fakeBrowser({ items });
    const text = later();
    const done = b.copy.copy(text.promise);
    b.copy.cancel();
    text.resolve("message");
    assert.equal(await done, null);
    assert.deepEqual(b.copied, []);
    assert.deepEqual(b.byHand, []);
  }
});

test("cancel before a click does not touch that click's copy", async () => {
  const b = fakeBrowser();
  b.copy.cancel();
  assert.equal(await b.copy.copy(Promise.resolve("message")), true);
  assert.deepEqual(b.copied, ["message"]);
});
