// Bars that stand in for a card's page while it has nothing to show yet (shell.css .w-skel): its
// page still loading, or waiting for its first data with none kept from before. They come only
// once that takes a moment, so a quick load does not flash them, and go as soon as the page
// shows something: its data, data kept from before (shown while new data loads), or an error.
// Meanwhile the frame is hidden: a page waiting for its data may show its empty boxes and "–".

/** How long a card is empty before its bars show, in ms. */
export const BARS_AFTER = 300;
/** Bars in a card: more than one 16 rows tall holds; those past its bottom are cut off. */
const BARS = 36;
/**
 * Plugins whose page draws its own frame while its first data loads, never bars: Status's rows
 * say "Checking…", Monitor's targets wait with "…". The others draw nothing or empty boxes then.
 */
export const OWN_FRAME = new Set(["glyx.status", "glyx.monitor"]);

/**
 * The place of card `el`'s bars, to put over its frame; they are made the first time they show.
 * The card starts empty (waitBars).
 */
export function cardBars(h, el) {
  waitBars(el, true);
  return h("div", { class: "w-skel", "aria-hidden": "true" });
}

const timers = new WeakMap();

/**
 * Card `el` is `empty` (nothing to show yet) or not: empty, its bars show once it has stayed so
 * for BARS_AFTER (data-skel); not empty, they go at once. Saying empty again does not start the
 * wait over. A card of an OWN_FRAME plugin (its data-plugin) never shows them.
 */
export function waitBars(el, empty, { after = BARS_AFTER, clock = globalThis } = {}) {
  if (!empty || OWN_FRAME.has(el.getAttribute("data-plugin"))) {
    clock.clearTimeout(timers.get(el));
    timers.delete(el);
    el.removeAttribute("data-skel");
    return;
  }
  if (el.hasAttribute("data-skel") || timers.has(el)) return;
  timers.set(el, clock.setTimeout(() => {
    timers.delete(el);
    const box = el.querySelector(":scope > .w-skel");
    if (box && !box.firstChild) box.append(...Array.from({ length: BARS }, () => el.ownerDocument.createElement("i")));
    el.setAttribute("data-skel", "");
  }, after));
}
