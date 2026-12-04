// Cards of pages left a moment ago, kept running out of sight: back on that page, its widgets
// are as they were left (a video where it played, a list where it was scrolled, a form half
// filled), not loaded again. Element.moveBefore moves a card out of the dashboard and back
// without reloading its frame; a webview without it keeps nothing, as before.
//
// A parked card is told it is not visible (it draws nothing) and hears no pushes or ticks; its
// calls are still answered. Back on the dashboard it is told the page shows again (`resume`).

import { sameFrame } from "./headless.js";

/** How long a card stays parked, and how many at most (the oldest go first). */
export const PARK_MS = 15 * 60 * 1000;
export const PARK_MAX = 24;

/**
 * The parked cards that go: their widget is gone, turned off, blocked or starts over (another
 * page, variant or plugin version), a hidden frame runs it now (`wanted`), it was parked over
 * `keepMs` ago, or it is past the `max` newest. `parked`: [{ id, cfg, at }]; `cfgOf(id)`: the
 * widget's card in the layout now, or null.
 */
export function parkedToDrop(parked, { cfgOf, wanted = new Set(), now = Date.now(), keepMs = PARK_MS, max = PARK_MAX }) {
  const out = new Set();
  for (const p of parked) {
    const cfg = cfgOf(p.id);
    if (!cfg || cfg.hidden || cfg.error || !sameFrame(p.cfg, cfg) || wanted.has(p.id) || now - p.at > keepMs) out.add(p.id);
  }
  const left = parked.filter((p) => !out.has(p.id)).sort((a, b) => b.at - a.at);
  for (const p of left.slice(max)) out.add(p.id);
  return [...out];
}

/**
 * The parked cards, in `holder` (hidden, in the document). `env`: { hide(w) (tells the page it
 * is not seen), drop(w) (lets it go for good), current() ({ cfgOf, wanted } for parkedToDrop,
 * as the layout is now) }. With `current`, they are checked every minute too (PARK_MS).
 */
export function parking(holder, env) {
  /** id -> { w, at } */
  const cards = new Map();
  const can = typeof holder?.moveBefore === "function";
  if (env.current) setInterval(() => cards.size && api.prune(), 60000);
  const api = {
    /** Whether `w` can be kept (this webview moves frames without reloading them). */
    can: (w) => can && !!w?.iframe,
    has: (id) => cards.has(id),
    /** [id, w] of every parked card. */
    entries: () => [...cards].map(([id, p]) => [id, p.w]),
    park(w) {
      holder.moveBefore(w.el, null);
      cards.set(w.id, { w, at: Date.now() });
      env.hide(w);
    },
    /** Takes `id` out of the parking (its card goes back on the dashboard); the card, if it was here. */
    take(id) {
      const p = cards.get(id);
      cards.delete(id);
      return p?.w ?? null;
    },
    /** Lets go of parked card `id` now (the watchdog stopped it). */
    drop(id) {
      const p = cards.get(id);
      cards.delete(id);
      if (p) env.drop(p.w);
    },
    /** Lets go of the cards parkedToDrop names (by `opts`, else by env.current()). */
    prune(opts = env.current?.()) {
      if (!opts) return;
      const list = [...cards.values()].map((p) => ({ id: p.w.id, cfg: p.w.cfg, at: p.at }));
      for (const id of parkedToDrop(list, opts)) {
        const p = cards.get(id);
        cards.delete(id);
        env.drop(p.w);
      }
    },
  };
  return api;
}
