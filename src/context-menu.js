// Right-click menus of the main window (docs/widget-architecture.md §13.2b). Glyx draws its own:
// a widget's (its actions, Refresh, Focus, Widget settings: actions.js openMenu, the same as its ⋯
// and a long press), the page's on the dashboard's free space and the title bar (Add widget, Edit
// layout, Refresh all, Settings), a tab's (tab-menu.js), an item's (item-menu.js), a launcher
// tile's; and the title bar's ⋯ (Edit layout, the window's mode, light or dark, Settings:
// watchMoreButton). Where text is typed or selected the webview's own stays, cut down to Cut,
// Copy and Paste (webview_menu.rs); anywhere else a right-click shows nothing: never the
// browser's Back, Reload, Save as, Print. One of these menus is open at a time, whichever module drew it (holdMenu), and
// all of them but the pet's are put up by `popMenu`: one copy of where a menu goes, its
// keys, its focus and where the focus goes back.

import { h, icon, menuKeys } from "./dom.js";
import { t } from "./i18n.js";

/** Where text is typed: the webview's own editing menu. */
export const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable=false])";

/**
 * What a right-click on element `el` of the main window is for: "native" (where text is typed, or
 * `selected` text: the webview's Cut, Copy, Paste), "card" (a widget on the dashboard: its menu),
 * "page" (the dashboard's free space, the title bar: the page's menu) or "none" (a button, a
 * dialog, a menu: nothing). A right-click inside a widget's frame is the widget's page's
 * (glyx-sdk.js asks for its menu with "cardMenu").
 */
export function menuTarget(el, selected = false) {
  if (!el?.closest) return "none";
  if (selected || el.closest(EDITABLE)) return "native";
  if (el.closest(".act-menu")) return "none";
  if (el.closest("#dash .widget[data-id]")) return "card";
  if (el.closest("button, a, [role=button], [role=tab], [role=menuitem]")) return "none";
  if (el.closest("#dash, .titlebar")) return "page";
  return "none";
}

/**
 * Listens for the right-clicks of the main window: on a widget its menu, on the dashboard's free
 * space and the title bar the page's, where text is typed or selected the webview's own, elsewhere
 * nothing. Those with a menu of their own (a tab, a launcher tile) took it already. `env`:
 * { actionsOf(id) (a widget's actions.js, its menu), widgetSettings(id) (a widget that does not
 * run: its only row), pageOff() (no page menu now: the layout editor), addWidget(), editLayout(),
 * refreshAll(), settings(), mode() and cycleMode(): the window's mode, changed here too, as its
 * title bar is out of sight when the window is pinned to the desktop or full screen }.
 */
export function watchRightClicks(env) {
  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    const el = e.target instanceof Element ? e.target : null;
    const where = menuTarget(el, String(getSelection() ?? "").trim() !== "");
    if (where === "native") return;
    e.preventDefault();
    const [x, y] = [e.clientX, e.clientY];
    if (where === "card") {
      const id = el.closest(".widget[data-id]").dataset.id;
      const actions = env.actionsOf(id);
      if (actions) actions.openMenu(true, { x, y });
      else showMenu([[t("Widget settings"), () => env.widgetSettings(id), "", "sliders"]], x, y, el);
    } else if (where === "page" && !env.pageOff()) {
      const mode = env.mode?.();
      showMenu([
        [t("Add widget…"), env.addWidget, "", "plus"], [t("Edit layout"), env.editLayout, "", "layout"], [t("Refresh all"), env.refreshAll, "", "refresh"],
        ...(mode && mode !== "tray" ? [[modeName(mode), env.cycleMode, "", mode === "normal" ? "ontop" : "pin"]] : []),
        null, [t("Settings"), env.settings, "", "gear"],
      ], x, y, el);
    }
  });
}

/** What changing the window's mode `mode` does, said as the step it goes to: on top, pinned to the desktop, back to normal. */
const modeName = (mode) => ({ top: t("Pin to desktop"), widget: t("Unpin from the desktop") }[mode] || t("Keep on top of other apps"));

/**
 * The rows of the title bar's ⋯, in this order: Edit layout, the window's mode, the title bar
 * auto-hidden or always shown, light or dark; then, under a line, Settings, last as in the page's
 * menu. The three in the middle each say what they do now, never a check mark (the mode it goes
 * to: on top, pinned to the desktop, back to normal; the look it switches to). A skin with one look says so, its row off. While the layout is edited only
 * light or dark is there; in the tray popup, not the mode.
 * `env`: { editing(), mode() ("normal", "top", "widget", "tray"), skin() ({ name, schemes }),
 * dark(), settings(), editLayout(), cycleMode(), switchTheme(), autoHide() and toggleAutoHide():
 * the title bar hidden in every mode as in full screen (not in the tray popup) }.
 */
export function moreRows(env) {
  const [editing, mode, skin, dark] = [env.editing(), env.mode(), env.skin(), env.dark()];
  const one = skin.schemes.length < 2;
  const only = skin.schemes[0] === "dark" ? t("{name} has only a dark look", { name: skin.name }) : t("{name} has only a light look", { name: skin.name });
  const row = (name, run, ico, key, extra = {}) => menuItem(name, run, { icon: ico, "data-more": key, ...extra });
  const pinned = mode === "top" || mode === "widget";
  const hides = !!env.autoHide?.();
  return [
    ...(editing ? [] : [row(t("Edit layout"), env.editLayout, "layout", "layout")]),
    ...(editing || mode === "tray" ? [] : [row(modeName(mode), env.cycleMode, pinned ? "pin" : "ontop", "mode")]),
    ...(editing || mode === "tray" || !env.toggleAutoHide ? [] : [row(hides ? t("Always show the title bar") : t("Auto-hide the title bar"), env.toggleAutoHide,
      hides ? "bar-show" : "bar-hide", "autohide",
      { title: hides ? t("It stays in sight (Shift+F11 does the same)") : t("It comes down when the mouse is at the window's top edge (Shift+F11 does the same)") })]),
    row(one ? only : dark ? t("Switch to light mode") : t("Switch to dark mode"), env.switchTheme, dark ? "sun" : "moon", "theme", { disabled: one }),
    ...(editing ? [] : [h("div", { class: "am-sep" }), row(t("Settings"), env.settings, "gear", "settings")]),
  ];
}

/**
 * Opens the menu of moreRows(env) under the title bar's ⋯ `btn` on its click. A press on `btn`
 * while the menu is open closes it, as a press anywhere away from it (holdMenu); the click after
 * that press does not open it again.
 */
export function watchMoreButton(btn, env) {
  let close = null;
  let shut = false;
  // Seen before the menu's own listener, which is added each time it opens.
  addEventListener("pointerdown", (e) => (shut = !!close && btn.contains(e.target)), true);
  btn.addEventListener("click", (e) => {
    // A click from the keyboard (detail 0) came with no press.
    if (shut && e.detail) return void (shut = false);
    btn.setAttribute("aria-expanded", "true");
    close = popMenu(moreRows(env), { anchor: btn, align: "right", returnTo: btn, onClose: () => (btn.removeAttribute("aria-expanded"), (close = null)) });
  });
}

/**
 * Where a widget's right-click menu shows for its page's "cardMenu" { x, y, copy } (glyx-sdk.js):
 * its x and y in `frame`, in the window; `copy` the text selected there, or null.
 */
export function cardMenuAt(frame, m) {
  const box = frame.getBoundingClientRect();
  return { x: box.left + (Number(m.x) || 0), y: box.top + (Number(m.y) || 0), copy: typeof m.copy === "string" && m.copy ? m.copy : null };
}

/**
 * Shows menu `list` at (x, y) for `owner` (focus goes back to it): rows [label, run, cls, icon] (cls
 * true: "main", the row Enter would pick; a string: its class, "danger"; icon, the id of a symbol of
 * the sprite), null between groups.
 * `rightAlign`: its right edge at x; `cls`: a class of the menu. Arrows move in it; Esc, a click
 * away or the window losing focus close it.
 */
export function showMenu(list, x, y, owner, { rightAlign = false, cls = "" } = {}) {
  closeMenu();
  // Separators only between groups that are there.
  const rows = [];
  for (const it of list) {
    if (!it) { if (rows.length && rows[rows.length - 1]) rows.push(null); continue; }
    rows.push(it);
  }
  if (!rows[rows.length - 1]) rows.pop();
  if (!rows.length) return;
  const rowClass = (c) => (c === true ? " main" : c ? ` ${c}` : "");
  const items = rows.map((it) => it
    ? h("button", { class: `am-item${rowClass(it[2])}`, role: "menuitem", onclick: (e) => { e.stopPropagation(); closeMenu(); it[1](); } }, ...(it[3] ? [icon(it[3])] : []), it[0])
    : h("div", { class: "am-sep" }));
  if (owner?.hasAttribute?.("aria-haspopup")) owner.setAttribute("aria-expanded", "true");
  // Esc closes the menu only, not what is behind it.
  popMenu(items, { at: { x, y }, align: rightAlign ? "right" : "left", cls, returnTo: owner, onClose: () => owner?.removeAttribute?.("aria-expanded") });
}

/**
 * A row of a menu for `popMenu`: choosing it closes the menu, then runs `run`. `extra`: its role,
 * class, state, and `icon`, the id of a symbol of the sprite in index.html drawn before its name.
 */
export function menuItem(name, run, { icon: ico = null, ...extra } = {}) {
  return h("button", { class: "am-item", role: "menuitem", ...extra, onclick: () => { closeMenu(); run(); } }, ...(ico ? [icon(ico)] : []), name);
}

/**
 * Where a menu of `size` [w, h] goes in a window of `win` [w, h], kept 8px inside it. `at` { x, y }:
 * at that point, above it when there is no room below. `box` (its anchor's): under it (`gap` px),
 * above when there is no room below; with `flip` false it stays under and is given the room left
 * there (`maxHeight`: it scrolls). `align` "right": its right edge at x, or at the anchor's.
 */
export function menuPlace([mw, mh], [ww, wh], { at = null, box = null, align = "left", gap = 4, flip = true }) {
  const x = at ? (align === "right" ? at.x - mw : at.x) : align === "right" ? box.right - mw : box.left;
  const left = Math.max(8, Math.min(ww - mw - 8, x));
  if (at) return { left, top: at.y + mh + 8 > wh ? Math.max(8, at.y - mh) : at.y };
  if (!flip) return { left, top: box.bottom + gap, maxHeight: wh - box.bottom - gap - 8 };
  return { left, top: box.bottom + mh + 8 > wh ? Math.max(8, box.top - mh - gap) : box.bottom + gap };
}

/**
 * Puts up a menu of `items` (menuItem rows, .am-sep and .am-head elements) and returns its close.
 * The menu open before closes first. `opts`: `at` { x, y } (a point of the window) or `anchor` (an
 * element it opens under), `align`, `flip` (menuPlace); `cls`, a class of the menu; `first`, the
 * selector of the row focused when it opens (the first one); `returnTo`, the element (or a
 * function giving it when the menu closes) the focus goes back to when the menu had it: closed
 * from the keyboard, not by a click elsewhere; `onClose()`.
 */
export function popMenu(items, { at = null, anchor = null, align = "left", flip = true, cls = "", first = "button", returnTo = null, onClose = null } = {}) {
  closeMenu();
  const menu = h("div", { class: `act-menu${cls ? ` ${cls}` : ""}`, role: "menu" }, ...items);
  // With an icon on any row, the rows without one keep its column, so the names line up.
  menu.classList.toggle("has-icons", !!menu.querySelector(".am-item > .i"));
  document.body.append(menu);
  const { left, top, maxHeight } = menuPlace([menu.offsetWidth, menu.offsetHeight], [innerWidth, innerHeight], { at, box: anchor?.getBoundingClientRect(), align, flip });
  Object.assign(menu.style, { left: `${left}px`, top: `${top}px` }, maxHeight ? { maxHeight: `${maxHeight}px` } : null);
  menuKeys(menu);
  (menu.querySelector(first) || menu.querySelector("button"))?.focus();
  return holdMenu(menu, () => {
    const inside = menu.contains(document.activeElement);
    menu.remove();
    onClose?.();
    const back = inside ? (typeof returnTo === "function" ? returnTo() : returnTo) : null;
    if (back?.isConnected) back.focus();
  });
}

/** The close of the menu open now, whichever module drew it (holdMenu). */
let menuClose = null;
/** Closes the menu open now, if one is. */
export function closeMenu() {
  const f = menuClose;
  menuClose = null;
  f?.();
}

/**
 * Keeps `menu` open until a pointer goes down outside it, Esc, or the window loses focus, then
 * calls `done()`, which takes it away. One menu is open at a time in the window, whichever module
 * drew it (this one's, a widget's ⋯ in actions.js, an item's in item-menu.js, the pet's): the
 * one before is closed first, and its window listeners go with it, not at the next click.
 * The Esc that closes it goes no further: it closed the menu and, heard by what was under it,
 * that too (Focus was left, a widget's panel or the assistant's drawer closed with the menu).
 * Returns its close, which closeMenu calls too until another menu opens; called again, or once
 * the menu is closed, it does nothing.
 */
export function holdMenu(menu, done) {
  closeMenu();
  let open = true;
  let listening = false;
  const away = (e) => {
    if (e.type === "keydown" ? e.key !== "Escape" : menu.contains(e.target)) return;
    if (e.type === "keydown") (e.preventDefault(), e.stopPropagation());
    close();
  };
  function close() {
    if (!open) return;
    open = false;
    if (menuClose === close) menuClose = null;
    removeEventListener("keydown", away, true);
    if (listening) {
      removeEventListener("pointerdown", away, true);
      removeEventListener("blur", close);
    }
    done();
  }
  // Esc from the first moment: one pressed before the next turn came (the page busy laying out,
  // keys being handled ahead of timers) was lost, and the menu stayed open with the focus in it.
  // The key that opened a menu is never Esc, and is past the window by now.
  addEventListener("keydown", away, true);
  // A press elsewhere and the window losing focus from the next turn, so the click that opened
  // it is not one away from it; not at all for a menu closed before then.
  setTimeout(() => {
    if (!open) return;
    listening = true;
    addEventListener("pointerdown", away, true);
    addEventListener("blur", close);
  });
  menuClose = close;
  return close;
}
