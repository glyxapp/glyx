// The bar that says widget data is not on the disk yet. The host saves what widgets write and,
// when a save fails (the disk is full, a sync client or a scanner holds the file, the drive is
// gone), keeps it in memory and tries again every few seconds (svc/storage). Until then closing
// Glyx or a crash would lose it, so the window says so while it lasts, and stops when it is saved:
// the host tells `glyx:unsaved` { why } at the start, at the end (why: null) and now and then
// between (scheduler.rs).

import { h } from "./dom.js";
import { t } from "./i18n.js";

/** What the bar says for the host's `why` (the file and what the system said of it). */
export const unsavedText = (why) => `${t("Your widgets' latest changes are not saved to the disk yet. Glyx keeps trying; leave it open until this goes away.")}\n${why}`;

/**
 * Shows the bar while the host says data is unsaved. `listen`: the host's events (host.js);
 * `doc`: the window's document. Returns what `listen` resolves with (to stop listening).
 */
export function watchUnsaved(listen, doc = document) {
  let bar = null;
  const show = (why) => {
    if (!why) return void (bar && (bar.hidden = true));
    if (!bar) {
      bar = h("div", { class: "banner warn", id: "unsavedBar", role: "alert" });
      const after = doc.getElementById("dataBar") || doc.getElementById("banner");
      if (after) after.after(bar);
      else doc.body.append(bar);
    }
    bar.hidden = false;
    bar.textContent = unsavedText(why);
  };
  return listen("glyx:unsaved", (e) => show(typeof e?.payload?.why === "string" ? e.payload.why : null));
}
