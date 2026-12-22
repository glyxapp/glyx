// How the Git app moves: what comes in, a selection gliding to the row picked, rows making room.
// Short (under a quarter of a second), nothing waits for it, and none of it with
// prefers-reduced-motion. Only transform and opacity, and only what is in sight, so a list of
// thousands costs what a short one does. Global `GitMove`.
const GitMove = (() => {
  "use strict";

  const EASE = "cubic-bezier(.2,.8,.2,1)";
  /** Rows a list may have to be looked at row by row: over that it is drawn as it is. */
  const MAX_ROWS = 600;

  const off = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const rect = (n) => n.getBoundingClientRect();
  /** `n` can be moved now: drawn, and in a page that can. */
  const can = (n) => !!n && typeof n.animate === "function" && !off() && rect(n).width > 0;

  /** `n` comes in from `x`, `y` pixels away; `from`: how seen it is at first. */
  function enter(n, how) {
    if (can(n)) come(n, how);
  }
  /** The same, for one known to be there: asking again after each would lay the page out each time. */
  function come(n, { x = 0, y = 0, from = 1, ms = 240, delay = 0 } = {}) {
    n.animate([{ transform: `translate(${x}px,${y}px)`, opacity: from }, { transform: "none", opacity: 1 }], { duration: ms, delay, easing: EASE, fill: "backwards" });
  }

  /** The first of `list` come in one after the other. */
  function cascade(list, { x = 0, y = 8, step = 22, max = 12 } = {}) {
    [...list].slice(0, max).forEach((n, i) => enter(n, { x, y, from: 0, delay: i * step }));
  }

  /** A number that changed: it swells for a moment. */
  function pop(n) {
    if (can(n)) n.animate([{ transform: "scale(1)" }, { transform: "scale(1.28)" }, { transform: "scale(1)" }], { duration: 280, easing: "ease-out" });
  }

  /** Where the mark of `box` is: that of a glide still under way, else of the one selected (`sel`). */
  function markOf(box, sel) {
    const n = box.querySelector(":scope > .g-glide") || box.querySelector(sel);
    const r = n && rect(n);
    return r && r.width ? r : null;
  }

  /**
   * The mark of what is selected in `box` goes from `from` (markOf, before) to the one selected
   * now: a copy of its fill, or of its line (`line`), under the text. The row's own fill comes
   * back at the end, or at once when the list is drawn again meanwhile.
   */
  function glide(box, sel, from, line = false) {
    const now = box.querySelector(sel);
    if (!from || !can(now)) return;
    const to = rect(now);
    const at = rect(box);
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    // From out of sight, or across the whole list: a streak, not a move.
    if (from.bottom < at.top || from.top > at.bottom || to.bottom < at.top || to.top > at.bottom) return;
    for (const n of box.querySelectorAll(":scope > .g-glide")) n.remove();
    for (const n of box.querySelectorAll(".g-gliding")) n.classList.remove("g-gliding");
    const g = document.createElement("i");
    g.className = `g-glide${line ? " line" : ""}`;
    g.setAttribute("aria-hidden", "true");
    const look = getComputedStyle(now);
    g.style.cssText = `left:${to.left - at.left - box.clientLeft + box.scrollLeft}px;top:${to.top - at.top - box.clientTop + box.scrollTop}px;width:${to.width}px;height:${to.height}px;${line ? "" : `background:${look.backgroundColor};border-radius:${look.borderRadius}`}`;
    box.append(g);
    now.classList.add("g-gliding");
    const done = () => (g.remove(), now.classList.remove("g-gliding"));
    g.animate([{ transform: `translate(${dx}px,${dy}px) scaleX(${from.width / to.width})` }, { transform: "none" }], { duration: 210, easing: EASE }).finished.then(done, done);
  }

  /**
   * Draws a list anew (`draw`) with its rows (`rows`, known by `key`) going from where they were
   * to where they are, and those that are new coming in; the selection glides.
   */
  function rows(box, sel, draw, { key = (n) => n.dataset.key, mark = `${sel}[aria-selected=true]` } = {}) {
    const all = [...box.querySelectorAll(sel)];
    if (!all.length || all.length > MAX_ROWS || !can(box)) return draw();
    const at = rect(box);
    const seen = (r) => r.bottom > at.top && r.top < at.bottom;
    const had = new Map();
    for (const n of all) if (!had.has(key(n))) had.set(key(n), rect(n).top);
    const from = markOf(box, mark);
    draw();
    const now = [...box.querySelectorAll(sel)];
    if (now.length > MAX_ROWS) return;
    // Another list altogether is no move of this one.
    if (!now.some((n) => had.has(key(n)))) return;
    const places = now.map((n) => [n, rect(n)]);
    let fresh = 0;
    for (const [n, r] of places) {
      const top = had.get(key(n));
      if (top == null) {
        if (seen(r)) come(n, { y: -8, from: 0, ms: 170, delay: Math.min(fresh++, 12) * 6 });
      } else if (Math.abs(top - r.top) < 1 || !(seen(r) || seen({ top, bottom: top + r.height }))) continue;
      // From far (a folder of hundreds folded) it would leave the list empty on its way: it
      // comes in where it is.
      else if (Math.abs(top - r.top) > at.height / 2) come(n, { y: Math.sign(top - r.top) * 24, from: 0, ms: 200 });
      else come(n, { y: top - r.top });
    }
    if (from && from.top >= at.top) glide(box, mark, from);
  }

  /**
   * The arrow of a folder just opened or folded turns; it was drawn anew, already
   * turned; `past`: how long ago it began to. */
  function turn(n, open, past = 0) {
    if (can(n) && past < 160) n.animate([{ transform: `rotate(${open ? 0 : 90}deg)` }, { transform: `rotate(${open ? 90 : 0}deg)` }], { duration: 160, delay: -past, easing: EASE });
  }

  /** `n` fades away, then goes. */
  function leave(n, { y = 0 } = {}) {
    if (!can(n)) return n?.remove();
    const go = () => n.remove();
    n.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${y}px)` }], { duration: 150, easing: "ease-in", fill: "forwards" }).finished.then(go, go);
  }

  return { off, enter, cascade, pop, markOf, glide, rows, turn, leave };
})();
