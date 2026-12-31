// Pair a tablet (TOOLS-173): what the Worker, the room between the two screens and both pages agree on. A computer asks
// for a code; one tablet types it, once; from then on the room passes the computer's screen to the tablet and the
// tablet's taps back. Both sides share this file.

/** Six characters to type, without the ones people mix up (0 O, 1 I L, U V). */
const PAIR_LETTERS = "23456789ABCDEFGHJKMNPQRSTWXYZ";
export const PAIR_CODE_LENGTH = 6;
/** A code nobody typed is gone after ten minutes. */
export const PAIR_CODE_MS = 10 * 60 * 1000;

/** The subprotocols of a pairing socket: its name, the side, and the code or the ticket, so neither is in an address. */
export const PAIR_PROTOCOL = "producer-pair";
export const PAIR_SIDE = { host: "host", tablet: "tablet" };
export const pairProtocols = ({ side, code, ticket }) => [PAIR_PROTOCOL, `s.${side}`, ...(code ? [`c.${code}`] : []), ...(ticket ? [`k.${ticket}`] : [])];
export function readPairProtocols(header) {
  const parts = String(header ?? "").split(",").map((p) => p.trim());
  const of = (mark) => parts.find((p) => p.startsWith(mark))?.slice(mark.length) ?? "";
  const side = of("s.");
  const code = of("c.");
  const ticket = of("k.");
  if (!parts.includes(PAIR_PROTOCOL) || !Object.values(PAIR_SIDE).includes(side)) return null;
  if ((code && !isPairCode(code)) || (ticket && !/^[A-Za-z0-9_-]{43}$/.test(ticket))) return null;
  if ((side === PAIR_SIDE.tablet || ticket) && !code) return null;
  // A computer never picks its code: the answer to a guessed one would tell whether it is in use.
  if (side === PAIR_SIDE.host && code && !ticket) return null;
  return { side, code, ticket };
}

/** Why the room or the Worker closes a pairing socket for good: no such code (wrong, used or too old), too many tries. */
export const PAIR_CLOSE = { refused: 4010, tries: 4029 };
/** The largest message the room passes on: the computer's screen, and one tap. */
export const PAIR_LIMITS = { host: 64_000, tablet: 2_000 };

/** What was typed, as a code: capitals, without spaces or dashes. */
export const pairCodeOf = (typed) => String(typed ?? "").toUpperCase().replace(/[\s-]/g, "");
export const isPairCode = (code) => code.length === PAIR_CODE_LENGTH && [...code].every((c) => PAIR_LETTERS.includes(c));
/** Names and addresses that mean "this computer", so another device cannot open them. */
const PAIR_HERE = /^(127\..+|0\.0\.0\.0|\[::1?\])$|(^|\.)local(?:host)\.?$/;
/** The address to open on the tablet; "" when only this computer can reach it (a local preview, with or without https). */
export const pairAddress = ({ host, hostname }) => (PAIR_HERE.test(hostname) ? "" : host);
/** "K7M4QX" as it is shown: "K7M 4QX". */
export const showPairCode = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

export function newPairCode(random = (bytes) => crypto.getRandomValues(bytes)) {
  const top = 256 - (256 % PAIR_LETTERS.length); // bytes above this are drawn again, so every letter is as likely
  let code = "";
  while (code.length < PAIR_CODE_LENGTH) for (const byte of random(new Uint8Array(16))) if (byte < top && code.length < PAIR_CODE_LENGTH) code += PAIR_LETTERS[byte % PAIR_LETTERS.length];
  return code;
}
