// The taskbar button's jump list (app_launch.rs app_jump_list): the mini apps, each with its icon
// from the launcher (app-icons.js) drawn as PNG images for a .ico, and the Tasks, each a view of
// the shell (app_launch.rs open_view): the palette, the palette with a package's prefix typed in
// (Notes' "note: ", "today: "), Add a widget and Settings. A task only opens something: what runs
// is still picked in the palette.

import { appArt } from "./app-icons.js";
import { prefixesOf } from "./commands.js";
import { text } from "./text.js";
import { t } from "./i18n.js";

/** The sizes Windows asks a jump list's icons in, 100% to 300% (16 px a step of 25%). */
const SIZES = [16, 20, 24, 32, 40, 48];
/** The most prefix tasks: the list holds about ten rows before it cuts. */
const MAX_PREFIX = 4;

/**
 * The Tasks for `plugins` (plugin_manifests', id -> manifest): `[{ title, what, text? }]`. A prefix
 * command of a package that ships with Glyx comes first, then by id, as the palette runs them.
 */
export function jumpTasks(plugins) {
  const out = [{ title: t("Search and commands"), what: "palette" }];
  const own = (pid) => (pid.startsWith("glyx.") ? 0 : 1);
  const ids = Object.keys(plugins || {}).sort((a, b) => own(a) - own(b) || (a < b ? -1 : a > b ? 1 : 0));
  const taken = new Set();
  for (const pid of ids) {
    for (const cmd of plugins[pid]?.contributes?.commands || []) {
      const word = cmd?.input ? prefixesOf(cmd)[0] : null;
      if (!word || taken.has(word) || taken.size >= MAX_PREFIX) continue;
      taken.add(word);
      out.push({ title: text(cmd.label) || cmd.id || word, what: "palette", text: `${word}: ` });
    }
  }
  out.push({ title: t("Add a widget"), what: "add-widget" }, { title: t("Settings"), what: "settings" });
  return out;
}

const NS = "http://www.w3.org/2000/svg";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The launcher's tile `el` (appArt) as a picture of its own, 64 by 64: a drawn one as it is, any
 * other as its gradient with its sprite icon, emoji or letter in white (actions.css .lnv-art.gen).
 */
export function tileSvg(el, doc = document) {
  const drawn = el.querySelector?.(":scope > svg");
  if (drawn && !el.classList.contains("gen")) {
    const copy = drawn.cloneNode(true);
    copy.setAttribute("xmlns", NS);
    copy.setAttribute("width", "64");
    copy.setAttribute("height", "64");
    return new XMLSerializer().serializeToString(copy);
  }
  const h1 = el.style?.getPropertyValue("--h1") || "#7c8cff";
  const h2 = el.style?.getPropertyValue("--h2") || "#7c3aed";
  const use = el.querySelector?.("use")?.getAttribute("href");
  const symbol = use ? doc.getElementById(use.slice(1)) : null;
  const emoji = el.querySelector?.(".lnv-emoji")?.textContent;
  const letter = el.querySelector?.(".lnv-letter")?.textContent;
  const glyph = symbol
    ? `<svg x="11" y="11" width="42" height="42" viewBox="${symbol.getAttribute("viewBox") || "0 0 24 24"}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${symbol.innerHTML}</svg>`
    : `<text x="32" y="33" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI Emoji, Segoe UI, sans-serif" font-weight="650" font-size="${emoji ? 36 : 34}" fill="#fff">${esc(emoji || letter || "?")}</text>`;
  return `<svg xmlns="${NS}" width="64" height="64" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${esc(h1)}"/><stop offset="1" stop-color="${esc(h2)}"/></linearGradient></defs>`
    + `<rect width="64" height="64" rx="15" fill="url(#g)"/>${glyph}</svg>`;
}

/** The picture `svg` as PNG images, one per size in SIZES, base64; null when it cannot be drawn. */
async function pngs(svg) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  return SIZES.map((s) => {
    const c = document.createElement("canvas");
    c.width = c.height = s;
    c.getContext("2d").drawImage(img, 0, 0, s, s);
    return c.toDataURL("image/png").split(",")[1];
  });
}

let turn = 0;

/**
 * Sets the jump list to the apps `apps` (apps.js jumpApps) of `layout`, with their icons, and the
 * Tasks. A newer call while this one draws wins: only the last list is sent.
 */
export async function syncJumpList(invoke, layout, apps) {
  const mine = ++turn;
  let plugins = {};
  try {
    plugins = (await invoke("plugin_manifests")) || {};
  } catch {}
  const appOf = (pid) => [...(layout?.pages || []).flatMap((p) => p.widgets || []), ...(layout?.apps || [])].find((w) => w.plugin === pid && w.app)?.app;
  const withIcons = [];
  for (const a of apps) {
    let icon = null;
    try {
      icon = await pngs(tileSvg(appArt(a.plugin, appOf(a.plugin)?.id, plugins[a.plugin] || {}, a.name)));
    } catch {}
    withIcons.push(icon ? { ...a, icon } : a);
  }
  if (mine !== turn) return;
  await invoke("app_jump_list", { apps: withIcons, tasks: jumpTasks(plugins) });
}
