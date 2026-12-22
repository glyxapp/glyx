// The menu of a widget's item (docs/widget-architecture.md §13.2b): right-click, the Menu key or
// a long press on an element marked data-item shows the plugin's itemActions (manifest), and Open
// and Copy for an item with a link or a text, drawn by the host like the ⋯ menu; an action with
// `confirm` asks first. Its toasts (§13.2d) are in dialog.js.

import { text } from "./text.js";
import { h } from "./dom.js";
import { menuItem, popMenu } from "./context-menu.js";
import { t } from "./i18n.js";

/**
 * The menu for an item of widget `w`. `m`: the plugin's message { item, actions, url, copy, x, y }
 * (x, y inside its frame); `env`: { send(id, item), confirm(text), open(url), copy(text) }.
 */
export function openItemMenu(w, m, frame, env) {
  const declared = Object.entries(w.cfg.itemActions || {}).filter(([id]) => !Array.isArray(m.actions) || m.actions.includes(id));
  // Labels and questions may be { en, vi }, shown in the system's language.
  const items = declared.map(([id, a]) => menuItem(text(a.label) || id, async () => {
    if (a.confirm && !(await env.confirm(text(a.confirm)))) return;
    env.send(id, m.item);
  }));
  const extra = [];
  if (m.url) extra.push(menuItem(t("Open"), () => env.open(m.url), { icon: "out" }), menuItem(t("Copy link"), () => env.copy(m.url), { icon: "m-link" }));
  if (m.copy) extra.push(menuItem(t("Copy"), () => env.copy(String(m.copy)), { icon: "m-copy" }));
  if (items.length && extra.length) items.push(h("div", { class: "am-sep" }));
  items.push(...extra);
  if (!items.length) return;
  const box = frame.getBoundingClientRect();
  // The menu open before goes, its listeners with it; closed from the keyboard, the focus goes
  // back to the widget's page (context-menu.js popMenu).
  popMenu(items, { at: { x: box.left + (Number(m.x) || 0), y: box.top + (Number(m.y) || 0) }, returnTo: frame });
}

