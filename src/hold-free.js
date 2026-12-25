// Held still for a moment while an edge is pulled, the pull is free of the sizes it lands on, as
// with Alt: any size within the plugin's limits (docs/widget-sizes.md §4.3). For both edges that
// are pulled: the dashboard's (card-drag.js) and Edit layout's (layout-edit.js).

import { h } from "./dom.js";
import { t } from "./i18n.js";

/** How long the pointer rests before the pull is free, and before the line starts around the outline. */
export const HOLD_MS = 2000;
const LEAD_MS = 250;
/** A hand holding still shakes by this many px. */
const STILL = 4;

/** The line that runs around the outline and closes as the time is up (shell.css .hold-ring). */
function ring() {
  const el = h("span", { class: "hold-ring", "aria-hidden": "true" });
  el.innerHTML = '<svg><rect pathLength="100"/></svg>';
  el.style.setProperty("--hold", `${HOLD_MS - LEAD_MS}ms`);
  return el;
}

/**
 * One pull. `onFree()`: the pointer was held still, lay the size out again where it is. Returns
 * { free, track, stop }: `track(e, off, box)` after every move, `off` when the edge is at another
 * size than the one it lands on (only then is there something to hold for), `box` the dashed
 * outline, which gets the hint and the line; `stop()` when the pull ends.
 */
export function holdFree(onFree) {
  let at = null;
  let box = null;
  let line = null;
  let timers = [];
  const hint = h("span", { class: "hold-hint" }, t("Hold still for 2 s: any size"));
  const rest = () => {
    timers.forEach(clearTimeout);
    timers = [];
    line?.remove();
    line = null;
    at = null;
  };
  const stop = () => (rest(), hint.remove());
  const hold = {
    free: false,
    track(e, off, outline) {
      if (hold.free) return;
      if (!off) return stop();
      box = outline;
      if (hint.parentNode !== box) box.append(hint);
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) <= STILL) return;
      rest();
      at = { x: e.clientX, y: e.clientY };
      timers = [
        setTimeout(() => box.append((line = ring())), LEAD_MS),
        setTimeout(() => {
          stop();
          hold.free = true;
          box.classList.add("free");
          onFree();
        }, HOLD_MS),
      ];
    },
    stop,
  };
  return hold;
}
