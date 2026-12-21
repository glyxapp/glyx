// A widget on more than one page (docs/profiles.md §6.3): a page shows a widget of another page
// again, written `use: <its id>` with a place of its own. The same id is the same card, options
// and data, so the Notes of the Work profile can be on the Home profile too. Add widget offers
// them (settings.js pickWidget); the drawer and Edit layout know a card placed again.

import { h, icon } from "./dom.js";
import { t } from "./i18n.js";
import { text } from "./text.js";
import { edit, ownerOf, usesOf } from "./config.js";
import { profilesOf, profileOf, profileName } from "./profiles.js";
import { dash } from "./dash-state.js";

/**
 * The widgets page `pi` of `s` could show again: those of their own on its other pages, not
 * turned off, not on `pi` already, in the pages' order: [{ id, name, plugin, page }]. `computer`
 * names this computer, for the profile before another computer's page.
 */
export function placeable(s, pi, computer = dash.layout?.computer || "") {
  const pages = s.config?.pages || [];
  const here = new Set((pages[pi]?.widgets || []).map((w, wi) => s.widgetIds?.[pi]?.[wi]));
  const profiles = s.config?.profiles?.length > 1 ? profilesOf(s.config) : null;
  const out = [];
  pages.forEach((p, qi) => (p.widgets || []).forEach((w, wi) => {
    const id = s.widgetIds?.[qi]?.[wi];
    if (qi === pi || w.use || w.hidden || !id || here.has(id) || !s.plugins?.[w.plugin]) return;
    const name = p.name || t("Page {n}", { n: qi + 1 });
    const profile = profiles?.find((x) => x.id === profileOf(s.config, qi));
    out.push({ id, name: w.title || text(s.plugins[w.plugin].name), plugin: w.plugin, page: profile ? `${profileName(profile, computer)} › ${name}` : name });
  }));
  return out;
}

/**
 * Shows widget `id` on page `pi` too, as big as it is on its own page. The widget gets its id
 * written first when it has none: one numbered by the host could change, and this one with it.
 */
export function placeAgain(env, id, pi) {
  return edit(env, (s) => {
    const at = ownerOf(s, id);
    const page = s.config?.pages?.[pi];
    if (!at || !page) return env.notify(t("glyx.yml changed in the meantime: add the widget again.")), false;
    const value = { use: id };
    for (const k of ["cols", "rows", "fixed"]) if (at.widget[k] !== undefined) value[k] = at.widget[k];
    return [
      ...(at.widget.id === undefined ? [{ op: "set", path: `${at.base}/id`, value: id }] : []),
      page.widgets ? { op: "insert", path: `/pages/${pi}/widgets/-`, value } : { op: "set", path: `/pages/${pi}/widgets`, value: [value] },
    ];
  });
}

/** Page `pi` of `s` as a message names it. */
export function pageName(s, pi) {
  return s.config?.pages?.[pi]?.name || t("page {n}", { n: pi + 1 });
}

/**
 * Widget `id` (`at`, one of its own) as its card on page `pi` has it, for the drawer: `again`, the
 * place there when it is placed again (with `moveTo(pi, page)`, the ops that move it to another
 * page), `spot`, where its size is written, and `elsewhere`, the names of its other pages.
 */
export function cardOn(s, id, at, pi) {
  const all = usesOf(s, id);
  const found = all.find((u) => u.pi === pi);
  const again = found && { ...found, moveTo: (to, page) => [...(found.widget.y === undefined ? [] : [{ op: "remove", path: `${found.base}/y` }]),
    { op: "move", from: found.base, path: page.widgets ? `/pages/${to}/widgets/-` : `/pages/${to}/widgets` }] };
  const spot = again || at;
  return { again: again || null, spot, elsewhere: [at, ...all].filter((x) => x.pi !== spot.pi).map((x) => pageName(s, x.pi)) };
}

/** Add widget's list of `items` (placeable) that match `query`, by page; `onPick(id)` adds one. */
export function againList(items, query, onPick) {
  const shown = items.filter((x) => !query || `${x.name} ${x.plugin} ${x.page}`.toLowerCase().includes(query));
  if (!shown.length) return [h("div", { class: "aw-empty" }, h("b", {}, t("No widget matches “{query}”", { query })))];
  const pages = [...new Set(shown.map((x) => x.page))];
  return [
    h("p", { class: "aw-again-note" }, t("The same widget, with its settings and data: a change on one page shows on the other.")),
    ...pages.flatMap((page) => [
      h("div", { class: "aw-sec" }, icon("grid"), page),
      h("div", { class: "aw-again" }, ...shown.filter((x) => x.page === page).map((x) => h("div", { class: "aw-again-row" },
        h("span", {}, h("b", {}, x.name), h("small", {}, x.plugin)),
        h("button", { type: "button", class: "btn small primary", onclick: () => onPick(x.id) }, icon("plus"), t("Show here too"))))),
    ]),
  ];
}
