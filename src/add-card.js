// A card of a widget's own package put on a page (host.addCard, docs/extension-kinds.md §3.7):
// Notes' "Put on dashboard". The host checked what the widget asks for (perm.rs card_args: its
// own package, options it declares and may set, a clean title); here the user says where and how
// big, and nothing lands in glyx.yml without them. The main window comes up first, so it asks
// where the user is looking even from a mini app's window. Pure of the DOM but for choosePage,
// with its dialogs handed in (`ui`), so the flow is tested with fakes (test/shell/add-card.test.mjs).

import { read, edit, takenIds } from "./config.js";
import { findCard, freeId } from "./apps.js";
import { modal } from "./dialog.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";

/** A page's name as the dialogs say it. */
const pageName = (pages, i) => String(pages[i]?.name || "").trim() || t("page {n}", { n: i + 1 });

/** How long a package waits to ask again once the user said no, in ms. */
const COOLDOWN_MS = 10000;

/**
 * `deps`: { invoke, env() (settingsEnv: invoke, notify, freeRows, cellPx, lab), pageIndex() (the
 * page shown), show(pi, id) (that page, with the card brought into view), ui: { ask(text,
 * actions), choosePage(pages, pi, what), chooseSize(widget, s, pi, env), toast(text, action) } };
 * a test may set `now()` and `cooldownMs`. Returns add(w, args, r, hidden): `args` as the widget
 * called, `r` what card_args returned ({ plugin, config, title }), `hidden` when the call came
 * from a frame nobody sees (a card run off its page, an app's own instance). Resolves { added:
 * true, id }, { added: false, existing } (one is there, and the user did not add another) or {
 * added: false } (they went back); throws NO_GESTURE when no click or key in the widget led to it
 * (a hidden frame has none, whatever it says), BUSY while another is being placed or for a few
 * seconds after the user went back, so a package cannot keep raising Glyx over their work.
 */
export function cardAdder(deps) {
  let busy = false;
  const now = deps.now || Date.now;
  const cooldownMs = deps.cooldownMs ?? COOLDOWN_MS;
  /** Packages whose last dialog the user went back from: plugin -> when. */
  const refused = new Map();

  async function add(w, args, r, hidden = false) {
    if (args?.gesture === false || hidden) throw { code: "NO_GESTURE", message: "A card is added only from a click or key in the widget" };
    if (busy) throw { code: "BUSY", message: "Glyx is already asking where to put a card" };
    if (now() - (refused.get(r.plugin) ?? -Infinity) < cooldownMs) throw { code: "BUSY", message: "The card was not added a moment ago: try again in a few seconds" };
    busy = true;
    try {
      const done = await place(r);
      if (done.added || done.existing) refused.delete(r.plugin);
      else refused.set(r.plugin, now());
      return done;
    } finally {
      busy = false;
    }
  }

  async function place(r) {
    await Promise.resolve(deps.invoke("window_action", { action: "show" })).catch(() => {});
    const env = deps.env();
    const s = await read(env);
    if (!s) return { added: false };
    const pages = Array.isArray(s.config?.pages) ? s.config.pages : [];
    const what = r.title || s.plugins?.[r.plugin]?.name || r.plugin;
    if (!pages.length) {
      env.notify(t("There is no page to put “{what}” on: add a page first.", { what }));
      return { added: false };
    }
    const there = findCard(pages, r.plugin, r.config);
    if (there) {
      const choice = await deps.ui.ask(t("“{what}” is on {page} already.", { what, page: pageName(pages, there.page) }),
        [[t("Show it"), "primary", "show"], [t("Add another"), "", "add"], [t("Cancel"), "", null]]);
      if (choice === "show") deps.show(there.page, there.id);
      if (choice !== "add") return { added: false, existing: there.id };
    }
    let pi = Math.max(0, Math.min(Number(deps.pageIndex()) || 0, pages.length - 1));
    if (pages.length > 1) {
      pi = await deps.ui.choosePage(pages, pi, what);
      if (pi == null || !pages[pi]) return { added: false };
    }
    const widget = { plugin: r.plugin, id: freeId(takenIds(s), r.plugin) };
    if (r.title) widget.title = r.title;
    if (r.config && Object.keys(r.config).length) widget.config = r.config;
    const sized = await deps.ui.chooseSize(widget, s, pi, env);
    if (!sized) return { added: false };
    let card = sized;
    // Written against `s`, which the dialogs were open on. glyx.yml changed meanwhile (config.js
    // edit reads it again): added to the same page if it is still there under its name, with an
    // id still free; else the user is told, and nothing is saved.
    const saved = await edit(env, (now) => {
      const page = now.config?.pages?.[pi];
      if (now !== s) {
        if (!page || pageName(now.config.pages, pi) !== pageName(pages, pi)) {
          env.notify(t("The pages changed in glyx.yml meanwhile, so “{what}” was not added. Try again.", { what }));
          return false;
        }
        card = { ...sized, id: freeId(takenIds(now), r.plugin) };
      }
      return page?.widgets ? [{ op: "insert", path: `/pages/${pi}/widgets/-`, value: card }] : [{ op: "set", path: `/pages/${pi}/widgets`, value: [card] }];
    }, { from: s });
    if (!saved) return { added: false };
    void Promise.resolve(deps.ui.toast(t("“{what}” is on {page} now", { what, page: pageName(pages, pi) }), t("Show"))).then((yes) => yes && deps.show(pi, card.id));
    return { added: true, id: card.id };
  }

  return { add };
}

/**
 * Asks which page a card goes on: one button per page, the one shown (`pi`) first in focus.
 * Resolves its index, or null when the user closes the dialog.
 */
export function choosePage(pages, pi, what) {
  return new Promise((resolve) => {
    let picked = null;
    modal(t("Put “{what}” on a page", { what }), (body, done) => {
      const list = h("div", { class: "ac-pages", role: "listbox", "aria-label": t("Pages") }, ...pages.map((_, i) => h("button", {
        class: `btn${i === pi ? " primary" : ""}`, role: "option", "aria-selected": String(i === pi),
        onclick: () => ((picked = i), done()),
      }, pageName(pages, i), i === pi ? h("small", {}, t("shown now")) : "")));
      body.append(h("p", { class: "m-text" }, t("Which page should it go on? You pick its size next.")), list);
    }, () => resolve(picked));
    // The page shown has the focus, so Enter takes it.
    document.querySelector(".ac-pages .btn.primary")?.focus();
  });
}
