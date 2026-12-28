// Declared actions (docs/widget-architecture.md §5): a plugin lists them in manifest.actions, in
// order of priority, and the shell draws them in the widget's title row: buttons, toggles,
// choices (a segmented control), pagers and tabs. Those that do not fit after the title go into
// the ⋯ menu, all of them when the title bar is hidden (two rows tall, mini wide, Title bar:
// Hide), and those marked `menu: true` always. A choice or toggle bound to an option (`config`) or to the variant is saved to
// glyx.yml, so the title row and Settings always agree; the others are sent to the plugin
// (host.actions.on). The plugin changes how one shows with host.actions.update. Labels and
// option names may be { en, vi }, shown in the system's language.

import { text } from "./text.js";
import { h } from "./dom.js";
import { menuItem, popMenu } from "./context-menu.js";
import { t } from "./i18n.js";

/** Developer mode (developer.rs): the ⋯ menu has Open in Widget lab (main.js `glyx:lab`). */
let developerMode = false;
globalThis.__TAURI__?.core.invoke("developer_mode", {}).then((on) => (developerMode = !!on), () => {});
globalThis.__TAURI__?.event.listen("glyx:developer", (e) => (developerMode = !!e.payload));

/**
 * Draws the actions of widget `w` (w.cfg.actions, w.cfg.actionValues) in its title row.
 * `env`: { send(id, value), saveConfig(key, value), saveVariant(value), patchOption(key, value),
 * refresh(), settings(), openPanel(route), fullscreen?(), focus?() → rows [label, run], copy?(text) }.
 * A button with `panel: "<route>"` opens the widget's panel there; one with `fullscreen: true` gives
 * the widget the whole screen, or takes it back. Returns { update(id, patch), choose(id, value),
 * sync(cfg), touch(), openMenu(all, at) }.
 */
/** A value of an action as the shell keeps it: null, a boolean, a finite number, or text of 200 characters at most. */
const plain = (v) => (v == null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) ? v ?? null : String(v).slice(0, 200));

export function mountActions(w, env) {
  const head = w.el.querySelector(".w-head");
  const title = head.querySelector(".t");
  const bar = h("div", { class: "w-acts" });
  const more = h("button", { class: "ibtn w-more", title: t("More"), "aria-haspopup": "menu", hidden: true }, "⋯");
  // At the row's end, after the card's own buttons: those show only under the pointer, and the
  // actions and ⋯, always shown, stood apart on a card at rest, the buttons' empty places
  // between them and after them (a mini app's card: its action, a gap, ⋯, a wider gap).
  head.append(bar, more);

  /** [id, spec, state] in priority order; state: { value, badge, text, disabled, hidden }. */
  let entries = [];
  let overflow = [];
  /** id -> its control in the title row, for the actions drawn there (render). */
  let drawn = new Map();
  /** Whether the title bar was hidden at the last render: only a change of it lays the row out again. */
  let bare = null;
  /** The title the row was last laid out beside (sync): a longer one leaves less room. */
  let titled = null;

  /**
   * Takes the widget's actions and their saved values from `cfg` (the card's first draw, then every
   * reload of glyx.yml, main.js reuse). The row is laid out again (a width read per control) only
   * when that changed an action, a value or the title beside them: most reloads change none.
   */
  function sync(cfg) {
    const was = JSON.stringify([titled, entries]);
    titled = cfg.title ?? null;
    const before = new Map(entries.map(([id, , st]) => [id, st]));
    entries = Object.entries(cfg.actions || {}).map(([id, spec]) => {
      const st = { hidden: !!spec.hidden, badge: spec.badge === true ? null : spec.badge ?? null, ...before.get(id) };
      if (cfg.actionValues && id in cfg.actionValues) st.value = cfg.actionValues[id] ?? spec.default ?? firstOption(spec);
      else if (st.value === undefined) st.value = spec.default ?? (spec.kind === "toggle" ? false : firstOption(spec));
      return [id, spec, st];
    });
    w.el.classList.toggle("has-acts", entries.length > 0);
    if (bare === null || JSON.stringify([titled, entries]) !== was) render();
  }

  function press(id, spec) {
    if (spec.panel) env.openPanel(spec.panel);
    else if (spec.fullscreen === true) env.fullscreen?.();
    else env.send(id);
  }

  function commit(id, spec, st, value) {
    st.value = value;
    render();
    if (spec.config) env.saveConfig(spec.config, value);
    else if (spec.variant) env.saveVariant(value);
    else env.send(id, value);
  }

  /** The control for one action in the title row. */
  function control(id, spec, st) {
    const label = text(spec.label) || id;
    switch (spec.kind) {
      case "toggle":
        return h("button", { class: "act", "aria-pressed": String(!!st.value), title: label, disabled: st.disabled, onclick: () => commit(id, spec, st, !st.value) },
          spec.icon || label);
      case "choice":
      case "tabs":
        return h("div", { class: `act-seg${spec.kind === "tabs" ? " tabs" : ""}`, role: "radiogroup", "aria-label": label, title: label },
          ...options(spec).map(([v, name]) => h("button", { role: "radio", "aria-checked": String(v === st.value), disabled: st.disabled, onclick: () => v !== st.value && commit(id, spec, st, v) },
            spec.icons?.[v] || name)));
      case "pager":
        return h("div", { class: "act-pager", "aria-label": label },
          h("button", { class: "act", title: t("Previous"), disabled: st.disabled || st.first, onclick: () => env.send(id, "prev") }, "‹"),
          h("span", {}, st.text ?? ""),
          h("button", { class: "act", title: t("Next"), disabled: st.disabled || st.last, onclick: () => env.send(id, "next") }, "›"));
      default:
        return h("button", { class: "act", title: label, disabled: st.disabled, onclick: () => press(id, spec) },
          st.text ?? spec.icon ?? label, st.badge != null && st.badge !== "" ? h("span", { class: "act-badge" }, String(st.badge)) : "");
    }
  }

  /**
   * Draws what fits after the title, in order of priority: an action that does not fit goes
   * into the ⋯ menu and the next one is tried, so a wide first action does not push out a
   * narrow second one.
   */
  function render() {
    const shown = entries.filter(([, , st]) => !st.hidden);
    const hiddenBar = barHidden();
    bare = hiddenBar;
    bar.replaceChildren();
    overflow = [];
    drawn = new Map();
    // Measured with the ⋯ button in place, so the room is what is left once it shows.
    more.hidden = !shown.length;
    for (const e of shown) {
      // `menu: true`: always in the ⋯ menu, for a choice the page also shows in its own body.
      if (hiddenBar || e[1].menu) {
        overflow.push(e);
        continue;
      }
      const el = control(...e);
      bar.append(el);
      if (bar.scrollWidth > bar.clientWidth + 1 || bar.clientWidth < 8) {
        el.remove();
        overflow.push(e);
      } else drawn.set(e[0], el);
    }
    more.hidden = !overflow.length;
  }

  /** Two rows tall, mini wide or Title bar: Hide: every action is in the ⋯ menu. */
  const barHidden = () => w.el.classList.contains("head-hover") || w.el.classList.contains("no-head");

  /**
   * Action `e` changed how it shows, not whether (host.actions.update, which a page may send many
   * times a second): its control in the title row is drawn again in place, and the row is laid out
   * again only when it no longer fits, or got narrower while an action waits in the ⋯ menu for
   * room. In the ⋯ menu nothing shows it until the menu opens, which reads it then.
   */
  function redraw(e) {
    const el = drawn.get(e[0]);
    if (!el) return;
    const waiting = overflow.some(([, spec]) => !spec.menu);
    const before = waiting ? el.offsetWidth : 0;
    const next = control(...e);
    el.replaceWith(next);
    drawn.set(e[0], next);
    if (bar.scrollWidth > bar.clientWidth + 1 || (waiting && next.offsetWidth < before)) render();
  }

  /**
   * The ⋯ menu: the actions that did not fit (all of them: `all`), Refresh, Widget settings, and
   * in Developer mode Open in Widget lab. `at`
   * { x, y, copy }: the widget's right-click menu, at that point of the window, with Copy first
   * for `copy` (the text selected in its page) and Focus.
   */
  function openMenu(all = false, at = null) {
    closeMenu();
    const list = all ? entries.filter(([, , st]) => !st.hidden) : overflow;
    const item = menuItem;
    const items = [];
    if (at?.copy && env.copy) items.push(item(t("Copy"), () => env.copy(at.copy), { icon: "m-copy" }), h("div", { class: "am-sep" }));
    for (const [id, spec, st] of list) {
      const label = text(spec.label) || id;
      if (spec.kind === "choice" || spec.kind === "tabs") {
        items.push(h("div", { class: "am-head" }, label));
        for (const [v, name] of options(spec)) items.push(item(name, () => v !== st.value && commit(id, spec, st, v), { role: "menuitemradio", "aria-checked": String(v === st.value) }));
      } else if (spec.kind === "toggle") {
        items.push(item(label, () => commit(id, spec, st, !st.value), { role: "menuitemcheckbox", "aria-checked": String(!!st.value) }));
      } else if (spec.kind === "pager") {
        items.push(item(st.text ? t("‹ Previous ({text})", { text: st.text }) : t("‹ Previous"), () => env.send(id, "prev")), item(t("Next ›"), () => env.send(id, "next")));
      } else {
        items.push(item(`${label}${st.badge != null && st.badge !== "" ? ` · ${st.badge}` : ""}`, () => press(id, spec)));
      }
    }
    if (items.length && !items.at(-1).classList.contains("am-sep")) items.push(h("div", { class: "am-sep" }));
    if (!head.querySelector(".w-refresh")?.hidden) items.push(item(t("Refresh"), env.refresh, { icon: "refresh" }));
    if (at) for (const [label, run] of env.focus?.() ?? []) items.push(item(label, run));
    items.push(item(t("Widget settings"), env.settings, { icon: "sliders" }));
    if (developerMode) items.push(item(t("Open in Widget lab"), () => dispatchEvent(new CustomEvent("glyx:lab", { detail: { plugin: w.cfg.plugin } }))));
    // At the right-click's point, else under the ⋯ button (the card when it is hidden), its
    // right edge at theirs. Any other menu of the window closes first, with its listeners
    // (context-menu.js popMenu). Closed from the keyboard: the focus goes back to the ⋯ button
    // (the card's page when it is hidden or the menu was a right-click's).
    const close = popMenu(items, {
      ...(at ? { at } : { anchor: more.hidden ? w.el : more, align: "right" }),
      returnTo: () => (more.hidden || at ? w.iframe : more),
      onClose: () => openMenu.close === close && (openMenu.close = null),
    });
    openMenu.close = close;
  }
  function closeMenu() {
    openMenu.close?.();
    openMenu.close = null;
  }
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenu.close ? closeMenu() : openMenu();
  });

  // A tap on a widget whose title bar shows only on hover shows it for a few seconds.
  let shownFor = 0;
  function touch() {
    w.el.classList.add("head-show");
    clearTimeout(shownFor);
    shownFor = setTimeout(() => w.el.classList.remove("head-show"), 3000);
  }

  // The room after the title changes with the card's width and with a hidden title bar.
  new ResizeObserver(() => render()).observe(head);
  // Of its classes, only those that hide the title bar change what fits; the others (a status, the
  // title bar shown for a tap) come and go often.
  new MutationObserver(() => barHidden() !== bare && render()).observe(w.el, { attributes: true, attributeFilter: ["class"] });

  sync(w.cfg);
  return {
    sync,
    touch,
    openMenu,
    /**
     * Picks `value` of choice or toggle `id` for the page (host.actions.choose): only one of the
     * values the manifest declares. The variant is saved as a click would save it; an option only
     * as host.config.patch would (env.patchOption): the page, not the user, asked, so an option
     * that is not "quick" stays as it is.
     */
    choose(id, value) {
      const e = entries.find(([i]) => i === id);
      if (!e) return;
      const [, spec, st] = e;
      if (spec.kind === "toggle" ? typeof value !== "boolean" : spec.kind !== "choice" || !options(spec).some(([v]) => v === value)) return;
      if (st.value === value) return;
      if (spec.config) {
        env.patchOption(spec.config, value).then((saved) => saved && ((st.value = value), render())).catch(() => {});
      } else if (spec.variant) {
        commit(id, spec, st, value);
      }
    },
    update(id, patch) {
      const e = entries.find(([i]) => i === id);
      if (!e || !patch || typeof patch !== "object") return;
      const st = e[2];
      const was = !!st.hidden;
      // What the page sends is kept as a switch or a short plain value, whatever it sent: the
      // state is read as JSON at the next reload (sync), where a BigInt or an object that holds
      // itself threw in the middle of the page's drawing, and the cards after this one went.
      for (const k of ["hidden", "disabled", "first", "last"]) if (k in patch) st[k] = !!patch[k];
      for (const k of ["badge", "text", "value"]) if (k in patch) st[k] = plain(patch[k]);
      // Shown or hidden: what fits after the title changes.
      if (!!st.hidden !== was) render();
      else redraw(e);
    },
  };
}

function options(spec) {
  return Object.entries(spec.options || {}).map(([v, name]) => [v, text(name)]);
}

function firstOption(spec) {
  return options(spec)[0]?.[0] ?? null;
}

