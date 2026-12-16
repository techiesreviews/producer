import { test } from "node:test";
import assert from "node:assert/strict";
import { TechiesSuiteElement } from "../src/suite/suite-nav.js";

/** One suite element with just enough DOM stand-ins for its connection state (no real page or helper). */
function suiteElement({ helper = true } = {}) {
  const attrs = new Map(helper ? [["enable-helper", ""]] : []);
  const el = new TechiesSuiteElement();
  el._mounted = true;
  el._rendered = true;
  el.shadowRoot = {};
  el._helperDot = { hidden: true };
  el._trigger = { title: "Techies apps", attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
  el._pop = { hidden: true };
  el._themeBtns = [];
  el.hasAttribute = (name) => attrs.has(name);
  el.getAttribute = (name) => (attrs.has(name) ? attrs.get(name) : null);
  Object.defineProperty(el, "isConnected", { get: () => true });
  return { el, attrs };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the page does not probe the optional helper on load; opening the suite menu is the explicit connect", () => {
  const { el } = suiteElement();
  let probes = 0;
  el._connectHelper = async () => { probes += 1; };
  el.connectedCallback();
  assert.equal(probes, 0, "connect does not probe the optional local helper, so a machine without it starts cleanly");
  assert.deepEqual([el._helperDot.hidden, el._trigger.title], [true, "Techies apps"], "the quiet absent state stays on the control");

  el.open();
  assert.equal(el._pop.hidden, false, "the menu opens");
  assert.equal(el._trigger.attrs["aria-expanded"], "true");
  assert.equal(probes, 1, "opening the menu asks for the helper");

  el._helperConnected = true;
  el.close();
  el.open();
  assert.equal(probes, 1, "an already connected helper is not probed again");
});

test("without enable-helper the menu opens without contacting a helper", () => {
  const { el } = suiteElement({ helper: false });
  let probes = 0;
  el._connectHelper = async () => { probes += 1; };
  el.connectedCallback();
  el.open();
  assert.equal(probes, 0);
  assert.equal(el._pop.hidden, false);
});

test("setting enable-helper after load connects explicitly", async () => {
  const { el, attrs } = suiteElement({ helper: false });
  let probes = 0;
  el._connectHelper = async () => { probes += 1; };
  attrs.set("enable-helper", "");
  el.attributeChangedCallback("enable-helper", null, "");
  assert.equal(probes, 1, "the page naming enable-helper later is an explicit request");
});

test("an explicit connect shows connected state, and a failed probe or lost helper returns to the absent state", async () => {
  const realFetch = globalThis.fetch;
  try {
    // Present: health answers ok, the library refresh and polling start, the dot and tooltip say connected.
    {
      const { el } = suiteElement();
      let refreshes = 0;
      let polls = 0;
      globalThis.fetch = async (url) => {
        assert.equal(String(url), "http://127.0.0.1:47830/api/health");
        return { ok: true, json: async () => ({ ok: true }) };
      };
      el._refreshHelperLibrary = async () => { refreshes += 1; };
      el._pollHelper = async () => { polls += 1; };
      el.open();
      await settle();
      assert.deepEqual([el._helperConnected, el._helperDot.hidden, el._trigger.title, refreshes, polls], [true, false, "Studio helper connected", 1, 1]);
    }
    // Absent: the refused probe is caught and leaves the menu usable with the quiet absent state.
    {
      const { el } = suiteElement();
      globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
      el._refreshHelperLibrary = async () => { assert.fail("no library refresh after a refused probe"); };
      el._pollHelper = async () => { assert.fail("no polling after a refused probe"); };
      el.open();
      await settle();
      assert.deepEqual([el._helperConnected, el._helperDot.hidden, el._trigger.title, el._pop.hidden], [false, true, "Techies apps", false]);
    }
    // Disconnect: once connected, a failed poll clears the connected state on the control.
    {
      const { el } = suiteElement();
      let pollCalls = 0;
      globalThis.fetch = async (url) => {
        if (String(url).endsWith("/api/health")) return { ok: true, json: async () => ({ ok: true }) };
        pollCalls += 1;
        throw new TypeError("Failed to fetch");
      };
      el._refreshHelperLibrary = async () => {};
      el.open();
      await settle();
      await settle();
      assert.equal(pollCalls, 1, "the poll ran once");
      assert.deepEqual([el._helperConnected, el._helperDot.hidden, el._trigger.title], [false, true, "Techies apps"]);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});
