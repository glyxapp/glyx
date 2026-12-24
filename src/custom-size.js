// A size of the user's own, in numbers (docs/widget-sizes.md §4.3): two boxes, cells × rows, under
// the size tiles of a widget's settings (settings.js) and of Add widget (add-size.js). It takes
// what dragging an edge with Alt does: any size within the plugin's limits, one it has no layout
// for included.

import { h } from "./dom.js";
import { t } from "./i18n.js";

/**
 * The row "Custom size", or null when the plugin has one size only. `limits`: grid.js sizeLimits.
 * `onPick(cols, rows)`: a size typed, or stepped to, within them. Returns { el, set, commit }:
 * `set(cols, rows, own)` shows the size there is now (`own`: none of the tiles is it) and leaves
 * a box being typed in alone; `commit()` takes what is typed as it stands, brought within the limits.
 */
export function customSize({ limits, onPick }) {
  const { min, max } = limits;
  if (min[0] === max[0] && min[1] === max[1]) return null;
  let now = [min[0], min[1]];
  let typing = false;

  const box = (i, label) => {
    const range = { min: min[i], max: max[i], step: 1 };
    const el = h("input", { type: "number", class: "f-input f-size-n", ...range, "aria-label": label, title: `${label}, ${min[i]}–${max[i]}` });
    // A number on its way (the 1 of 12) is not a size yet: only one within the limits is taken
    // as it is typed. Leaving the box, or Enter, brings any other within them.
    el.oninput = () => {
      typing = true;
      const n = Number(el.value);
      if (el.value !== "" && Number.isInteger(n) && n >= min[i] && n <= max[i]) take(i, n);
    };
    el.onchange = commit;
    return el;
  };
  const boxes = [box(0, t("Width in cells")), box(1, t("Height in rows"))];
  const pair = h("div", { class: "f-size-in", role: "group", "aria-label": t("Custom size") }, boxes[0], h("span", { "aria-hidden": "true" }, "×"), boxes[1]);
  const el = h("div", { class: "f-line" }, h("span", { class: "f-label" }, t("Custom size")), pair,
    h("div", { class: "f-desc" },
      t("Any size from {min} to {max}, cells × rows. One it has no layout for shows the next smaller layout, with room to spare.",
        { min: min.join("×"), max: max.join("×") })));

  function write() {
    boxes.forEach((b, i) => (b.value = String(now[i])));
  }
  function take(i, n) {
    if (now[i] === n) return;
    now = i ? [now[0], n] : [n, now[1]];
    onPick(now[0], now[1]);
  }
  function commit() {
    if (!typing) return;
    typing = false;
    const typed = boxes.map((b, i) => {
      const n = Math.round(Number(b.value));
      return b.value === "" || !Number.isFinite(n) ? now[i] : Math.max(min[i], Math.min(max[i], n));
    });
    typed.forEach((n, i) => take(i, n));
    write();
  }
  function set(cols, rows, own = false) {
    now = [cols, rows];
    pair.classList.toggle("on", own);
    if (!typing) write();
  }
  write();
  return { el, set, commit };
}
