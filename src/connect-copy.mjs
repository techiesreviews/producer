// The connect copy (TOOLS-464): what "Copy connect message" and "Connect with MCP" put on the clipboard, and when.
// The clipboard write starts inside the click (Safari asks for that), so the text goes in as a promise that settles
// once the token is in. Only the newest click copies: an older one still on its way, or one whose connection ended
// meanwhile (cancel), leaves the clipboard and the copy-by-hand box alone. A write that fails hands the text to
// `byHand` (the page shows it, selected, to copy by hand), but only while its click is still the newest.
// The inlined page script keeps this file's code as it is (the build drops only `export`).

/**
 * The page's one connect copy. `clipboard()` and `item()` give the browser's clipboard and its ClipboardItem when the
 * copy runs (either may be missing); `byHand(text)` shows a text whose write failed.
 *
 * copy(pending): `pending` is a promise of the text, or of null when the connection gave no token. Call it in the click,
 * after starting the connection: starting it can end an older connection, and that must not cancel this copy. Resolves
 * true when the text reached the clipboard, false when it did not, and null when a newer copy or cancel() took over.
 * cancel(): the connection ended; a copy still on its way copies nothing.
 */
export function createConnectCopy({ clipboard, item, byHand }) {
  let round = 0;
  const write = async (text) => {
    const board = clipboard();
    const Item = item();
    try {
      if (typeof Item === "function" && board?.write) {
        await board.write([new Item({ "text/plain": text.then((t) => { if (!t) throw new Error("no message"); return new Blob([t], { type: "text/plain" }); }) })]);
      } else {
        const t = await text;
        if (!t) return false;
        await board.writeText(t);
      }
      return true;
    } catch {
      return false;
    }
  };
  return {
    async copy(pending) {
      const mine = ++round;
      const text = pending.then((t) => (mine === round ? t : null));
      const copied = await write(text);
      if (!copied) {
        const t = await text;
        if (t && mine === round) byHand(t);
      }
      return mine === round ? copied : null;
    },
    cancel() { round += 1; },
  };
}
