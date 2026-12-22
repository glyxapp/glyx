// The parts of Settings' pages that Sync, Backup and Widget data share: a panel that says how the
// page's matter stands, a row with a drawing, a group with its buttons beside its name, a page
// under a page with its way back, and the line at a page's end that leads to another.

import { h } from "./dom.js";

// 24×24 line drawings, in currentColor.
const DRAW = {
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1-.5 8.5z"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="1.8"/><rect x="4" y="13" width="16" height="7" rx="1.8"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  pc: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8"/><path d="M12 16v3.5M8.5 19.5h7"/>',
  key: '<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
  disk: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  back: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
};

export function lineIcon(name) {
  const span = h("span", { class: "sp-ico", "aria-hidden": "true" });
  // Static markup from DRAW only, never user text.
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${DRAW[name] ?? ""}</svg>`;
  return span;
}

/** `row` (Settings' item) with drawing `name` before its text. */
export function withIcon(row, name) {
  row.classList.add("sp-iconed");
  row.prepend(lineIcon(name));
  return row;
}

/** `controls` on the line of group `g`'s name, at its end. */
export function headed(g, ...controls) {
  const head = g.querySelector("h4");
  const line = h("div", { class: "as-ghead" });
  head.before(line);
  line.append(head, h("div", { class: "as-btns" }, ...controls));
  return g;
}

/** How the page's matter stands: `level` ok, warn, bad or off (its dot), a title, a line under it, its controls. */
export function statePanel(level, title, desc, ...controls) {
  return h("div", { class: "sp-panel", role: "status" }, h("span", { class: `sp-dot ${level}`, "aria-hidden": "true" }),
    h("div", { class: "as-text" }, h("div", { class: "sp-panel-title" }, title), desc ? h("div", { class: "as-desc" }, desc) : ""),
    h("div", { class: "as-btns" }, ...controls));
}

/** A row that opens a page under this one: the whole of it is the button. */
export function linkRow(label, desc, open, view) {
  return h("button", { type: "button", class: "as-row sp-link", "data-view": view, onclick: open },
    h("span", { class: "as-text" }, h("span", { class: "as-label" }, label), h("span", { class: "as-desc" }, desc)), lineIcon("next"));
}

/** The head of a page under a page: the way back (`back`, said as `label`), its name, and a line. */
export function subHead(title, lead, label, back) {
  return h("div", { class: "sp-sub" },
    h("h3", { class: "as-title" }, h("button", { type: "button", class: "ibtn sp-back", title: label, "aria-label": label, onclick: back }, lineIcon("back")), title),
    lead ? h("p", { class: "as-lead" }, lead) : "");
}

/** The line at a page's end: what one may have come for, and the page that has it. */
export function footLink(ask, label, open) {
  return h("p", { class: "sp-foot" }, `${ask} `, h("button", { type: "button", class: "link", onclick: open }, label));
}

/** "On" or "Off", as a word in a rounded plate. */
export const stateTag = (on, label) => h("span", { class: `sp-tag${on ? " on" : ""}` }, label);
