// Browser checks for `kit specs a11y` (TOOLS-176): setup, the producer screen and the report, each in light and dark on
// desktop and phone, with the made-up demo show and the same stand-ins as the demo suite. On every screen:
// - Tab reaches every control that can be used, each shows where the focus is, and the focus is never lost;
// - every control has a name for a screen reader, and a switched-off one says why as soon as the focus is on it;
// - every text is readable on what is painted behind it (WCAG AA: 4.5:1, or 3:1 for large text; a switched-off control
//   is left out, as WCAG does);
// - with "reduce motion" on, nothing keeps moving.
// And the hint of a control reached with Tab moves along when the page scrolls, and closes when its control is gone.
import assert from "node:assert/strict";
import { join } from "node:path";
import { VIEWS, ownAddress, standIns } from "./demo.mjs";

// Everything Tab should stop at: visible, not disabled, not taken out of the order.
const FOCUSABLE = `(() => {
  const all = document.querySelectorAll('a[href], button, input, textarea, select, summary, [tabindex]');
  window.__stops = [...all].filter((el) => el.tabIndex >= 0 && !el.disabled && el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length);
  return window.__stops.length;
})()`;

// Where the focus is now: the control's place in that list, what it is, and whether a focus ring is drawn on it or on the box around it.
const FOCUS = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const ring = (n) => n && getComputedStyle(n).outlineStyle !== "none" && parseFloat(getComputedStyle(n).outlineWidth) > 0;
  const box = el.getBoundingClientRect();
  return {
    at: window.__stops.indexOf(el),
    what: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + " " + (el.textContent || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 40),
    mute: el.getAttribute("aria-disabled") === "true" && !(el.getAttribute("aria-describedby") ?? "").split(" ").some((id) => document.getElementById(id)?.textContent.trim()),
    ring: Boolean(ring(el) || ring(el.closest(".find"))),
    seen: box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth,
  };
})()`;

// Each text that is too faint on what is behind it: every background from the page up to the text is painted in turn.
export const FAINT = `(() => {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const paint = (colours) => { ctx.clearRect(0, 0, 1, 1); for (const c of colours) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); } return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const light = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const found = new Map();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    const words = walk.currentNode.textContent.replace(/\\s+/g, " ").trim();
    if (!words || el.closest('script, style, noscript, [aria-disabled="true"], :disabled') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const style = getComputedStyle(el);
    const behind = [];
    for (let n = el; n; n = n.parentElement) behind.unshift(getComputedStyle(n).backgroundColor);
    const under = ["white", ...behind];
    const [hi, lo] = [light(paint([...under, style.color])), light(paint(under))].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(style.fontSize);
    const least = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < least) found.set(words.slice(0, 50), ratio.toFixed(2) + ":1, needs " + least);
  }
  return [...found].map(([words, why]) => words + " (" + why + ")");
})()`;

// Names as the browser hands them to a screen reader.
export async function unnamed(page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const missing = [];
  for (const n of nodes) {
    const prop = (name) => n.properties?.find((p) => p.name === name)?.value?.value;
    if (n.ignored || !prop("focusable") || n.role?.value === "RootWebArea") continue;
    if (n.role?.value === "generic" && await scrollsByItself(cdp, n.backendDOMNodeId)) continue;
    if (!n.name?.value?.trim()) missing.push(`${n.role?.value} without a name: ${await tagOf(cdp, n.backendDOMNodeId)}`);
  }
  await cdp.detach();
  return missing;
}

// Chrome lets the keyboard reach a box that scrolls, also when nobody gave it a tabindex: that one needs no name.
async function scrollsByItself(cdp, backendNodeId) {
  return onNode(cdp, backendNodeId, "function () { return !this.hasAttribute('tabindex') && this.scrollHeight > this.clientHeight; }");
}
const tagOf = (cdp, backendNodeId) => onNode(cdp, backendNodeId, "function () { return this.outerHTML.slice(0, 200); }");
async function onNode(cdp, backendNodeId, functionDeclaration) {
  const { object } = await cdp.send("DOM.resolveNode", { backendNodeId });
  const { result } = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, returnByValue: true, functionDeclaration });
  return result.value;
}

const hintOn = (page) => page.evaluate(() => {
  const tip = document.getElementById("tip");
  const owner = document.querySelector('[aria-describedby="tip"]');
  if (!tip.hasAttribute("data-on") || !owner) return null;
  const [t, o] = [tip.getBoundingClientRect(), owner.getBoundingClientRect()];
  return { lowest: "lowest" in owner.dataset, gap: Math.round(Math.max(t.top - o.bottom, o.top - t.bottom)) };
});
const twoFrames = (page) => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
async function tabTo(page, selector) {
  await page.evaluate(() => { document.activeElement?.blur(); });
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate((s) => document.activeElement.matches(s), selector)) return;
  }
  assert.fail(`Tab does not reach ${selector}`);
}

async function checkPageHint(page, name) {
  // The lowest control with a hint, so on a phone Tab has to scroll to it.
  await page.evaluate(FOCUSABLE);
  await page.evaluate(() => { scrollTo(0, 0); window.__stops.findLast((el) => el.getAttribute("data-tip")).dataset.lowest = ""; });
  await tabTo(page, "[data-lowest]");
  await twoFrames(page);
  const before = await hintOn(page);
  assert.equal(before?.lowest, true, `${name}: the hint of the control Tab reached is open, also when Tab scrolled to it`);
  const moved = await page.evaluate(() => { const y = scrollY; scrollBy({ top: y > 40 ? -40 : 40, behavior: "instant" }); return scrollY !== y; });
  await twoFrames(page);
  const after = await hintOn(page);
  assert.equal(after?.lowest, true, `${name}: it stays open while the page scrolls`);
  assert.ok(after.gap >= 0 && after.gap <= 12, `${name}: and moves along (${after.gap}px away)`);
  await page.evaluate(() => { delete document.querySelector("[data-lowest]").dataset.lowest; });
  return moved;
}

async function checkListHint(page, name) {
  await page.evaluate(() => { document.getElementById("chatList").style.maxHeight = "8rem"; });
  await tabTo(page, "#chatList button[data-act]");
  await twoFrames(page);
  assert.ok(await hintOn(page), `${name}: a chat button shows its hint`);
  const gone = await page.evaluate(() => {
    const list = document.getElementById("chatList");
    const button = document.activeElement;
    const box = () => [button.getBoundingClientRect(), list.getBoundingClientRect()];
    for (const top of [list.scrollHeight, 0]) {
      list.scrollTo({ top, behavior: "instant" });
      const [b, l] = box();
      if (b.bottom <= l.top || b.top >= l.bottom) return true;
    }
    return false;
  });
  assert.ok(gone, `${name}: the chat scrolled the button out of its box`);
  await twoFrames(page);
  assert.equal(await hintOn(page), null, `${name}: the hint closes when the chat scrolls its button away`);
  await page.evaluate(() => { document.getElementById("chatList").style.maxHeight = ""; });
}

export async function run({ browser, base, out }) {
  const checks = [];
  const screenshots = [];

  await Promise.all(VIEWS.map(async ({ name, ...options }) => {
    const context = await browser.newContext(ownAddress({ ...options, reducedMotion: "reduce" }));
    const page = await context.newPage();
    try {
      await page.clock.install({ time: new Date("2026-11-10T09:00:00") });
      await page.addInitScript(standIns);
      await page.goto(`${base}/`);
      const press = (selector) => page.locator(selector).first()[options.hasTouch ? "tap" : "click"]();

      const look = async (screen) => {
        const where = `${name}, ${screen}`;
        const path = join(out, `a11y-${name}-${screen.replace(/\W+/g, "-")}.png`);
        await page.screenshot({ path, fullPage: true });
        screenshots.push(path);

        assert.deepEqual(await page.evaluate(FAINT), [], `${where}: every text is readable`);
        assert.deepEqual(await unnamed(page), [], `${where}: every control has a name`);
        const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.getComputedTiming().iterations === Infinity).map((a) => a.animationName || a.effect.target?.id || "script animation"));
        assert.deepEqual(moving, [], `${where}: nothing keeps moving with "reduce motion" on`);

        const stops = await page.evaluate(FOCUSABLE);
        await page.evaluate(() => { document.activeElement?.blur(); getSelection().removeAllRanges(); window.scrollTo(0, 0); });
        const visited = new Set();
        const wrong = [];
        let last = null;
        for (let i = 0; i < stops * 2 + 4 && visited.size < stops; i++) {
          await page.keyboard.press("Tab");
          const focus = await page.evaluate(FOCUS);
          if (!focus) {
            // Past the last control the focus is at the browser itself, and the next Tab starts at the top.
            if (last && last.at !== stops - 1) wrong.push(`focus lost after: ${last.what}`);
            last = null;
            continue;
          }
          last = focus;
          if (focus.at < 0) wrong.push(`unexpected stop: ${focus.what}`);
          else visited.add(focus.at);
          if (!focus.ring) wrong.push(`no focus ring: ${focus.what}`);
          if (focus.mute) wrong.push(`switched off without saying why: ${focus.what}`);
          if (!focus.seen) wrong.push(`focus outside the screen: ${focus.what}`);
        }
        const missed = await page.evaluate((seen) => window.__stops.filter((_, i) => !seen.includes(i)).map((el) => `${el.tagName.toLowerCase()}#${el.id} ${el.textContent.trim().slice(0, 40)}`), [...visited]);
        assert.deepEqual([...new Set(wrong)], [], `${where}: the focus is always visible, and a switched-off control says why`);
        assert.deepEqual(missed, [], `${where}: Tab reaches every control`);
        checks.push(`${where}: ${stops} controls by keyboard with a visible focus, all named, all text readable, nothing moving`);
      };

      await look("setup at the start");
      await press('#modeSeg [data-v="guest"]');
      await press("#demoBtn");
      await press("#guestSeg button");
      await press("#micBtn");
      await page.waitForFunction(() => document.querySelector("#micBtn").dataset.state === "ok");
      if ((await page.locator("#tabBtn").getAttribute("aria-disabled")) !== "true") {
        await press("#tabBtn");
        await page.waitForFunction(() => document.querySelector("#tabBtn").dataset.state === "ok");
      }
      await press("#speechBtn");
      await page.waitForFunction(() => document.querySelector("#speechBtn").dataset.state === "ok");
      await look("setup filled in");
      const moved = await checkPageHint(page, name);
      if (options.hasTouch) assert.ok(moved, `${name}: the page is long enough to scroll`);
      await press("#goBtn");
      await page.locator("#runBtn").waitFor();
      await look("the show before Start");
      await press("#runBtn");
      await page.clock.fastForward(50_000);
      await press("#askedBtn");
      await look("the running show");
      await checkListHint(page, name);
      await press("#endBtn");
      await page.locator("#reportTitle").waitFor();
      await look("the report");
    } finally { await context.close(); }
  }));
  checks.push("a hint opened with Tab moves along with the page, and closes when its list scrolls the control away");

  return { checks, screenshots };
}
