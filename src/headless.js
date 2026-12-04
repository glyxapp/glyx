// Headless frames (docs/widget-data.md §5.1.4, §8.5): a widget in the tray or a pill that is on
// another page than the one shown has no card, so nothing would keep its label right. The shell
// runs it in a hidden frame instead, with `mode: "headless"`: its page never draws, but loads its
// sources, hears the host's pushes and ticks, runs onData and onTick, and sends its glance.

/** At most this many run at once (state.rs HEADLESS_MAX, which Diagnostics warns about). */
export const HEADLESS_MAX = 8;

/**
 * The widgets to run off their page: those the label routes name (`layout.routed`, in their
 * order), not on page `pageIndex`, and running (not turned off, blocked or unknown); the first
 * HEADLESS_MAX of them. Each is the card of layout_get, or an app's own instance (layout.apps). `extra`: more ids to run so, after the
 * routes' (the weather widget a skin shows the weather of, docs/themes.md §6). `first`: ids to run
 * before the routes' (a widget a palette command runs in, extensions.js headlessExtra): they live
 * a minute, and a command that finds every frame taken would not run at all.
 */
export function headlessWanted(layout, pageIndex, extra = [], first = []) {
  const shown = new Set((layout?.pages?.[pageIndex]?.widgets || []).map((w) => w.id));
  const cards = new Map();
  for (const page of layout?.pages || []) for (const w of page.widgets || []) if (!cards.has(w.id)) cards.set(w.id, w);
  // A mini app's own instance (layout.apps, with its widget page) runs for its package's commands with no card.
  for (const a of layout?.apps || []) if (a.app && a.src && !cards.has(a.id)) cards.set(a.id, a);
  const out = [];
  for (const id of new Set([...first, ...(layout?.routed || []), ...extra])) {
    const w = cards.get(id);
    if (!w || shown.has(id) || w.hidden || w.error || !w.src) continue;
    out.push(w);
    if (out.length === HEADLESS_MAX) break;
  }
  return out;
}

/** Whether a frame running `was` can go on as `cfg`: the same plugin page, variant and plugin version. */
export const sameFrame = (was, cfg) => was.src === cfg.src && (was.variant ?? null) === (cfg.variant ?? null) && (was.pluginVersion ?? null) === (cfg.pluginVersion ?? null);

/** The wait before a stopped hidden frame is loaded again: a minute, then twice as long each time, at most 15 minutes. */
export const reviveAfter = (prev) => (prev ? Math.min(prev * 2, 15 * 60000) : 60000);

/**
 * A hidden frame `hw` the watchdog stopped has nowhere to show Reload, and runs for the tray and
 * pills: it is loaded again (`reload`) after reviveAfter, if it is still there and still stopped
 * then (`still()`). Backs off each time it is stopped again.
 */
export function reviveLater(hw, still, reload, later = setTimeout) {
  hw.reviveMs = reviveAfter(hw.reviveMs);
  later(() => still() && reload(), hw.reviveMs);
}
