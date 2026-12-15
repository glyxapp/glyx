// A list in Settings a page at a time (data-backups.js, data-settings.js): how many a page, and which
// page, picked under it. The list keeps the height of a full page, so turning to a shorter last page
// does not make what is under it jump; the button turned with keeps the focus.

import { h } from "./dom.js";
import { t } from "./i18n.js";

const SIZES = [5, 10, 20, 50];
// How many a page: one choice for every list, kept on this computer.
const SIZE_KEY = "glyx.settings.pageSize";
let size = SIZES.includes(Number(localStorage.getItem(SIZE_KEY))) ? Number(localStorage.getItem(SIZE_KEY)) : SIZES[0];
// Each list's page, and the height of its full page at each size: kept while Settings draws again.
const lists = new Map();
const stateOf = (key) => lists.get(key) ?? lists.set(key, { page: 0, full: {} }).get(key);

/** Shows list `key` at the page that holds its `index`th item, the next time it is drawn. */
export function pageTo(key, index) {
  stateOf(key).page = Math.floor(Math.max(0, index) / size);
}

/** Shows list `key` at its first page the next time it is drawn. */
export function firstPage(key) {
  stateOf(key).page = 0;
}

/**
 * The list `key` of `items`, each an element or an array of them (a row and the rows under it).
 * `frame(nodes)`: what holds a page's nodes (a table around them, say); a plain box by default.
 * `name`: what the list is, for the pager's label.
 */
export function paged(key, items, { frame = (nodes) => h("div", { class: "as-plist" }, ...nodes), name = "" } = {}) {
  const s = stateOf(key);
  const box = h("div", { class: "as-paged" });
  const draw = (focus = null) => {
    const n = items.length, last = Math.max(0, Math.ceil(n / size) - 1);
    s.page = Math.min(s.page, last);
    const from = s.page * size, to = Math.min(n, from + size);
    const body = h("div", { class: "as-pbody" }, frame(items.slice(from, to).flat()));
    // A page shorter than a full one keeps a full one's height, once one has been seen.
    if (to - from < size && n > size && s.full[size]) body.style.minHeight = `${s.full[size]}px`;
    const turn = (page, which) => () => {
      s.page = page;
      draw(which);
    };
    const pick = h("select", { class: "f-input as-psize", "aria-label": t("Rows per page") },
      ...SIZES.map((v) => h("option", { value: String(v), selected: v === size }, String(v))));
    pick.onchange = () => {
      const first = s.page * size;
      size = Number(pick.value);
      localStorage.setItem(SIZE_KEY, String(size));
      // The first item shown stays on the page shown.
      s.page = Math.floor(first / size);
      draw("size");
    };
    const label = name ? `${name}: ` : "";
    const pager = n > SIZES[0] ? h("div", { class: "as-pager", role: "group", "aria-label": `${label}${t("Pages")}` },
      h("label", { class: "as-psize-label" }, h("span", {}, t("Rows per page")), pick),
      h("span", { class: "as-pcount" }, t("{from}–{to} of {n}", { from: from + 1, to, n })),
      h("button", { class: "btn small", "data-turn": "back", disabled: !s.page, title: t("Previous page"), "aria-label": t("Previous page"),
        onclick: turn(s.page - 1, "back") }, "‹"),
      h("button", { class: "btn small", "data-turn": "next", disabled: s.page === last, title: t("Next page"), "aria-label": t("Next page"),
        onclick: turn(s.page + 1, "next") }, "›")) : "";
    box.replaceChildren(body, pager);
    if (to - from === size) requestAnimationFrame(() => {
      if (body.isConnected && body.offsetHeight) s.full[size] = Math.max(s.full[size] || 0, body.offsetHeight);
    });
    if (focus === "size") pick.focus();
    else if (focus) (box.querySelector(`[data-turn="${focus}"]:not(:disabled)`) || box.querySelector("[data-turn]:not(:disabled)"))?.focus();
  };
  draw();
  return box;
}
