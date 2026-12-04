// The title bar's ⋯ (index.html #btnMore): Refresh all, the window's mode and light or dark. Each
// row runs its button of index.html (.tb-more, hidden), which keeps its state and handler
// (main.js, refresh-ui.js). Loaded at its first click.

import { h } from "./dom.js";
import { popMenu, menuItem } from "./context-menu.js";
import { t } from "./i18n.js";

const $ = (sel) => document.querySelector(sel);

/** When the menu last closed: a click on ⋯ while it is open closes it (its press, outside the menu, did). */
let closedAt = 0;

/**
 * Opens the menu under ⋯ for click `e`. `mode`: the window's (glyx.yml window.mode); `dark`: the
 * scheme shown. Edit layout leaves light or dark only; the tray popup has no mode to cycle.
 */
export function openMore(e, mode, dark) {
  const btn = e.currentTarget || $("#btnMore");
  if (e.detail && performance.now() - closedAt < 400) return;
  const withKey = (b, key) => (b.append(h("kbd", { class: "am-k" }, key)), b);
  const items = [];
  if (!document.body.classList.contains("editing")) {
    // Refresh all is of the page's widgets: not while a mini app or the launcher is in its place.
    if (!$("#win")?.matches(".screen-open, .apps-open")) items.push(withKey(menuItem(t("Refresh all"), () => $("#btnRefresh").click(), { icon: "refresh" }), "F5"));
    if (mode !== "tray") {
      const pin = { top: t("Pin to the desktop"), widget: t("Unpin from the desktop") }[mode] || t("Always on top");
      items.push(menuItem(pin, () => $("#btnPin").click(), { icon: mode === "normal" || !mode ? "ontop" : "pin" }));
    }
    items.push(h("div", { class: "am-sep", role: "separator" }));
  }
  const theme = $("#btnTheme");
  const label = theme.disabled ? theme.title : dark ? t("Switch to light mode") : t("Switch to dark mode");
  items.push(menuItem(label, () => theme.click(), { icon: dark ? "sun" : "moon", ...(theme.disabled ? { disabled: "" } : {}) }));
  btn.setAttribute("aria-expanded", "true");
  popMenu(items, { anchor: btn, align: "right", returnTo: btn, stopEsc: true, onClose: () => (btn.removeAttribute("aria-expanded"), (closedAt = performance.now())) });
}
