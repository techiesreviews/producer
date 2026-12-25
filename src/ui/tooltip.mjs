// The one shared tooltip. Any element with data-tip shows its text in the element #tip on hover (after a short
// delay), keyboard focus or a tap, and goes away on leaving (a mouse may cross onto the tip to read it), scrolling
// (unless the keyboard is on the control: then it moves along),
// Escape or a press elsewhere. A control that is switched off (aria-disabled="true") shows its reason when pressed,
// so a touch screen can read it too.
// The inlined page script keeps this file's code as it is (the build drops only `export` and the import lines).
export function installTooltip(doc = document) {
  const tip = doc.getElementById("tip");
  let timer;
  let leaveTimer;
  let owner = null;
  const show = (el) => {
    const text = el.getAttribute("data-tip");
    if (!text) return;
    hide();
    owner = el;
    tip.textContent = text;
    tip.setAttribute("data-on", "");
    el.setAttribute("aria-describedby", tip.id);
    // Measure from the corner, so the size does not depend on where the last tooltip was.
    tip.style.left = "0px";
    tip.style.top = "0px";
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const view = doc.documentElement;
    const x = Math.max(12, Math.min(r.left + r.width / 2 - t.width / 2, view.clientWidth - t.width - 12));
    const below = r.bottom + 8;
    const y = below + t.height > view.clientHeight - 8 ? Math.max(8, r.top - t.height - 8) : below;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };
  // Takes the open tooltip away. A tooltip that is about to open for another control (its delay running) is left alone.
  function close() {
    tip.removeAttribute("data-on");
    owner?.removeAttribute("aria-describedby");
    owner = null;
  }
  function hide() {
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    close();
  }
  doc.addEventListener("pointerover", (e) => {
    clearTimeout(leaveTimer);
    clearTimeout(timer);
    if (e.target.closest("#tip")) return;
    const el = e.target.closest("[data-tip]");
    if (!el) {
      if (owner && e.pointerType !== "touch") leaveTimer = setTimeout(hide, 150);
      else hide();
    } else if (el !== owner) {
      if (e.pointerType !== "touch") timer = setTimeout(() => show(el), 250);
      else show(el);
    }
  });
  doc.addEventListener("pointerdown", (e) => { if (!e.target.closest("[data-tip], #tip")) hide(); });
  doc.addEventListener("focusin", (e) => {
    const el = e.target.closest("[data-tip]");
    if (el && el.matches(":focus-visible")) show(el);
  });
  // Only the control that owns the tooltip takes it away: a tap that moves focus to another control must keep its own,
  // and so must a click on the next control after hovering it (the click moves focus, which must not cancel its delay).
  doc.addEventListener("focusout", (e) => { if (e.target === owner) close(); });
  doc.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  // Tab can scroll the page to the control it reaches: its tooltip then moves along instead of closing. In a list that
  // scrolls by itself (the chat, on a new message) it closes once the control is out of the list's own box.
  doc.addEventListener("scroll", (e) => {
    const stays = owner?.getAttribute("data-tip") && owner === doc.activeElement && owner.matches(":focus-visible");
    if (!stays) return hide();
    const r = owner.getBoundingClientRect();
    const box = e.target !== doc && e.target.contains(owner) ? e.target.getBoundingClientRect() : { top: 0, bottom: Infinity };
    const inView = r.bottom > Math.max(0, box.top) && r.top < Math.min(doc.documentElement.clientHeight, box.bottom);
    if (inView) show(owner);
    else hide();
  }, true);
  doc.addEventListener("click", (e) => {
    const el = e.target.closest('[aria-disabled="true"]');
    if (!el) return;
    e.stopPropagation();
    e.preventDefault();
    show(el);
  }, true);
  return { show, hide };
}
