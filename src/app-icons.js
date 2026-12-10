// The icons of mini apps in the launcher (launcher.js): a rounded square in the app's colours with
// a white drawing on it, as on a phone's home screen. Glyx's own apps have one drawn for them; any
// other app gets a colour from its id and its manifest `icon` (a sprite name, an emoji, or the
// first letter of its name) in white.

import { h, icon } from "./dom.js";
import { facetSpan, hasLook, APP_GLYPH, ICON_GLYPH } from "./facet.js";

let n = 0;
const svg = (body) => {
  const id = `ai${++n}`;
  const el = document.createElement("span");
  el.className = "lnv-art";
  el.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${body(id)}</svg>`;
  return el;
};
// A squircle with a gradient from `a` (top left) to `b`, and a soft light on its top half.
const base = (id, a, b) => `<defs><linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
  + `<linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`
  + `<rect width="64" height="64" rx="15" fill="url(#${id}g)"/><rect width="64" height="64" rx="15" fill="url(#${id}h)"/>`;

/** Drawn icons by "plugin/app" (or plugin alone). */
const ART = {
  // Lịch âm: a calendar sheet with a crescent moon.
  "glyx.calendar": (id) => base(id, "#ff7a59", "#e23b5a")
    + `<rect x="13" y="16" width="38" height="35" rx="7" fill="#fff"/>`
    + `<path d="M13 23a7 7 0 0 1 7-7h24a7 7 0 0 1 7 7v3H13z" fill="#ffd2c4"/>`
    + `<rect x="21" y="11" width="4" height="10" rx="2" fill="#fff"/><rect x="39" y="11" width="4" height="10" rx="2" fill="#fff"/>`
    + `<path d="M34.5 30.5a8.5 8.5 0 1 0 5 12.6 7 7 0 1 1-5-12.6z" fill="#e8475a"/>`
    + `<path d="M40 30.5l.9 1.9 1.9.9-1.9.9-.9 1.9-.9-1.9-1.9-.9 1.9-.9z" fill="#f6a23a"/>`,
  // Notes: a sheet with a folded corner, lines and a pencil.
  "glyx.notes": (id) => base(id, "#ffd25e", "#f59e0b")
    + `<path d="M17 12h22l10 10v26a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5V17a5 5 0 0 1 5-5z" fill="#fff"/>`
    + `<path d="M39 12v7a3 3 0 0 0 3 3h7z" fill="#ffe2a3"/>`
    + `<rect x="19" y="27" width="20" height="3.2" rx="1.6" fill="#f6b73c"/><rect x="19" y="34" width="22" height="3.2" rx="1.6" fill="#f9cf7a"/><rect x="19" y="41" width="13" height="3.2" rx="1.6" fill="#f9cf7a"/>`
    + `<g transform="rotate(45 44 42)"><rect x="41" y="28" width="6" height="22" rx="1.5" fill="#5b4a9e"/><path d="M41 50h6l-3 5z" fill="#ffcf8a"/><rect x="41" y="28" width="6" height="4" rx="1.5" fill="#f26d8f"/></g>`,
  // Vocabulary: an open book with a speech bubble saying "Aa".
  "cleon.vocab": (id) => base(id, "#7c8cff", "#7c3aed")
    + `<path d="M32 22c-5-4-11-5-18-4v26c7-1 13 0 18 4z" fill="#fff"/><path d="M32 22c5-4 11-5 18-4v26c-7-1-13 0-18 4z" fill="#e6e3ff"/>`
    + `<path d="M32 22v26" stroke="#b9b2f5" stroke-width="1.5"/>`
    + `<path d="M18 25.5c3.5-.4 7 .2 10 1.6M18 31c3.5-.4 7 .2 10 1.6M18 36.5c3.5-.4 7 .2 10 1.6" stroke="#c7c1f7" stroke-width="2" stroke-linecap="round" fill="none"/>`
    + `<rect x="35" y="9" width="20" height="14" rx="5" fill="#ffd166"/><path d="M39 22l-1 5 5-4z" fill="#ffd166"/>`
    + `<text x="45" y="20" text-anchor="middle" font-family="Segoe UI,system-ui,sans-serif" font-size="10" font-weight="700" fill="#5b2bbf">Aa</text>`,
};

/** The icon of app `app` of package `pid` (manifest `m`), named `name`. */
export function appArt(pid, app, m, name) {
  // A skin other than Glyx draws the app in its own material (facet.js), when it has a glyph for it.
  const skin = document.documentElement.dataset?.skin || "glyx";
  const glyph = APP_GLYPH[pid] || ICON_GLYPH[String(m?.icon || "").trim()];
  if (skin !== "glyx" && hasLook(skin) && glyph) return facetSpan(glyph, Object.keys(APP_GLYPH).indexOf(pid) + 1, "lnv-art facet-art");
  const art = ART[`${pid}/${app}`] || ART[pid];
  if (art) return svg(art);
  // Any other app: a hue from its id, its own icon in white.
  let hash = 0;
  for (const c of `${pid}/${app}`) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
  const hue = hash % 360;
  const el = h("span", { class: "lnv-art gen", style: `--h1:hsl(${hue} 80% 62%);--h2:hsl(${(hue + 35) % 360} 72% 46%)` });
  const id = String(m.icon || "").trim();
  if (/^[a-z0-9-]+$/.test(id) && document.getElementById(`w-${id}`)) el.append(icon(`w-${id}`));
  else if (id && [...id].length <= 8 && !/[a-z]/i.test(id)) el.append(h("span", { class: "lnv-emoji" }, id));
  else el.append(h("span", { class: "lnv-letter" }, [...(name || "?")][0].toUpperCase()));
  return el;
}
