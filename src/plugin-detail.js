// A plugin's detail page (docs/plugin-detail.md): everything about it in one place, before adding
// it or after: what it is (its summary, then the whole description), pictures of it (the plugin
// running at each of its displays when it is installed, its own screenshots, the catalog's), its
// ready-made setups, the page templates that use it, its mini app, commands and services, and
// what it may do. Opened from a card's name in Add widget and the Gallery, a widget's About and
// a mini app's ⋯ in Mini apps.
//
// Installed: its manifest as the shell gets it (plugin_manifests, Manifest::for_shell) and what it
// may do in the install dialog's words (gallery_installed). Not installed: the catalogs' entry.

import { h, icon as svgIcon } from "./dom.js";
import { modal } from "./dialog.js";
import { t, hostText } from "./i18n.js";
import { text } from "./text.js";
import { downloadSize, hasWidget, loadCatalog, previewSrc, sourceLink } from "./gallery.js";
import { previewCard } from "./lab.js";
import { layoutsOf, sizeLimits } from "./grid.js";

/** Where a package's files are served (protocol.rs), as settings_get's `pluginBase` says. */
const BASE = /Windows/.test(globalThis.navigator?.userAgent || "") ? "http://plugin.localhost" : "plugin://localhost";
/** A picture's tile, in px: a 16:10 card. */
const TILE = [264, 165];
const KINDS = { widget: () => t("Widget"), app: () => t("Mini app"), pet: () => t("Pet"), plugin: () => t("Service or command"), theme: () => t("Skin") };

/**
 * Opens the detail page of plugin `pid`. `opts`: `env` (settingsEnv: invoke, lab, cellPx,
 * openPermissions), `onAdd(setup)` to add it from here (Add widget: `{}` as it comes, `{ preset }`,
 * or a glyx.org widget `{ item }`), `onInstall()`, `openApp()` (Mini apps). Without the plugin
 * installed or in a catalog, nothing opens. Without `onAdd`, a glyx.org widget of an installed
 * plugin is added through the import summary, as the Gallery adds it.
 */
export async function openPluginDetail(pid, opts = {}) {
  const invoke = opts.env?.invoke ?? globalThis.window?.__TAURI__?.core.invoke;
  const [manifests, installed, catalog] = await Promise.all([
    invoke("plugin_manifests").catch(() => ({})),
    invoke("gallery_installed").catch(() => null),
    loadCatalog().catch(() => null),
  ]);
  const page = detailOf(pid, manifests?.[pid] || null, catalog, installed);
  if (!page) return opts.env?.notify?.(t("Nothing is known about {plugin}.", { plugin: pid }));
  const previews = [];
  modal(page.name, (body, close) => {
    body.parentElement.classList.add("pd-modal");
    body.classList.add("pd");
    body.append(...render(page, { ...opts, invoke, close, previews }));
  }, () => previews.splice(0).forEach((pv) => pv.destroy()));
}

/**
 * What the page shows of `pid`, from its manifest `m` (installed) and the catalogs: plain words
 * in the system's language, ready to draw. Null when neither knows it.
 */
export function detailOf(pid, m, catalog, installed) {
  const src = (catalog?.sources || []).find((x) => x.id === pid) || null;
  if (!m && !src) return null;
  const have = installed?.plugins?.[pid] || null;
  const name = text(m?.name) || src?.name || pid;
  const kinds = m?.kinds || src?.kinds || ["widget"];
  const c = m?.contributes || {};
  const shots = [
    ...(m?.screenshots || []).map((s) => ({ src: `${BASE}/${pid}/${String(s.src).replace(/^\/+/, "")}`, caption: text(s.caption) })),
    // Not installed: the catalog's pictures, which come as its preview does (gallery.js previewSrc).
    ...(m ? [] : [...(src?.screenshots || []), ...(src?.preview ? [{ src: src.preview }] : [])]).map((s) => ({ src: s.src, caption: text(s.caption), item: src })),
  ];
  const fromGlyx = (catalog?.widgets || []).filter((x) => x.plugin === pid);
  return {
    pid, name, kinds, installed: !!m, builtin: !!have?.builtin, used: have?.used || 0,
    summary: text(m?.summary) || src?.summary || "",
    description: text(m?.description) || src?.description || "",
    version: m?.version || src?.version || "",
    size: m ? "" : downloadSize(src),
    canInstall: !m && !!src && !!installed?.canInstall,
    link: src ? sourceLink(src) : null,
    live: !!m && hasWidget(kinds),
    manifest: m,
    shots: [...shots, ...fromGlyx.filter((x) => x.preview).map((x) => ({ src: x.preview, caption: `◆ ${x.name}`, item: x }))],
    variants: Object.entries(m?.variants || {}).map(([id, v]) => ({ id, label: text(v.label) || id, description: text(v.description) })),
    presets: (m?.presets || []).map((p) => ({ name: text(p.name), description: text(p.description), preset: p })),
    fromGlyx: fromGlyx.map((x) => ({ name: x.name, description: x.description || "", item: x })),
    // A template names the plugins it puts on a page in `plugins` (the catalog's, docs/plugin-detail.md §3).
    templates: (catalog?.templates || []).filter((x) => (x.plugins || []).includes(pid)),
    app: (c.apps || [])[0] ? { name: text(c.apps[0].name) || name, surfaces: c.apps[0].screen?.surfaces || [] } : null,
    commands: (c.commands || []).map((x) => ({ label: text(x.label) || x.id, prefix: x.prefix || [] })),
    services: (c.services || []).map((x) => text(x.name) || name),
    permissions: m ? (have?.permissions || []).map(hostText) : src?.permissions || [],
  };
}

function render(p, opts) {
  const { close } = opts;
  const facts = [
    ...p.kinds.map((k) => KINDS[k]?.() || k),
    p.version && t("Version {version}", { version: p.version }),
    p.installed ? (p.builtin ? t("Comes with Glyx") : t("Installed")) : t("Not installed"),
    p.used ? (p.used === 1 ? t("1 card on your pages") : t("{n} cards on your pages", { n: p.used })) : "",
    p.size,
  ].filter(Boolean);
  const act = (label, run, primary = false, ic = null) => h("button", { type: "button", class: `btn${primary ? " primary" : ""}`, onclick: run }, ic ? svgIcon(ic) : "", label);
  const actions = [
    opts.onAdd && p.installed && hasWidget(p.kinds) && act(t("Add"), () => (close(), opts.onAdd({})), true, "plus"),
    p.canInstall && act(t("Install"), () => (close(), opts.onInstall ? opts.onInstall() : opts.invoke("gallery_open", { link: p.link })), true),
    opts.openApp && p.app && act(t("Open {name}", { name: p.app.name }), () => (close(), opts.openApp()), !opts.onAdd, "out"),
    p.installed && opts.env?.openPermissions && act(t("Permissions…"), () => (close(), opts.env.openPermissions(p.pid))),
  ].filter(Boolean);
  return [
    h("div", { class: "pd-head" },
      p.summary ? h("p", { class: "pd-sum" }, p.summary) : "",
      h("ul", { class: "pd-facts" }, ...facts.map((f) => h("li", {}, f))),
      actions.length ? h("div", { class: "pd-actions" }, ...actions) : ""),
    pictures(p, opts),
    p.description && p.description !== p.summary ? sec(t("About it"), h("p", { class: "pd-desc" }, p.description)) : "",
    p.variants.length > 1 ? sec(t("Ways to show it"), list(p.variants.map((v) => [v.label, v.description]))) : "",
    p.presets.length || p.fromGlyx.length ? sec(t("Ready-made setups"), list([
      ...p.presets.map((x) => [x.name, x.description, opts.onAdd && act(t("Add"), () => (close(), opts.onAdd({ preset: x.preset })))]),
      ...p.fromGlyx.map((x) => [`◆ ${x.name}`, x.description || t("From glyx.org"), addGlyx(p, x.item, opts, act)]),
    ])) : "",
    p.templates.length ? sec(t("Page templates with it"), list(p.templates.map((x) => [x.name, t("{n} widgets", { n: x.count ?? (x.widgets || []).length }),
      act(t("Add template"), () => (close(), opts.invoke("gallery_open", { link: x.link })))]))) : "",
    p.app ? sec(t("Mini app"), list([[p.app.name, p.app.surfaces.map((s) => (s === "window" ? t("In a window of its own") : t("In Glyx, over the dashboard"))).join(" · ")]])) : "",
    p.commands.length || p.services.length ? sec(t("Commands and services"), list([
      ...p.commands.map((c) => [c.label, c.prefix.length ? t("In the command palette, or type {prefix}", { prefix: c.prefix.map((x) => `${x}:`).join(" / ") }) : t("In the command palette")]),
      ...p.services.map((s) => [s, t("Runs in the background, with no card.")]),
    ])) : "",
    sec(t("What it may do"), p.permissions.length
      ? h("ul", { class: "d-perms" }, ...p.permissions.map((x) => h("li", {}, x)))
      : h("p", { class: "d-note" }, t("Needs no network, files or system access."))),
    h("p", { class: "pd-id" }, p.pid),
  ];
}

/**
 * The button of a glyx.org widget `item` of plugin `p`: Add widget adds it as its chip does (or
 * installs the plugin first); elsewhere it goes through the import summary, once the plugin is here.
 */
function addGlyx(p, item, opts, act) {
  if (opts.onAdd) return act(p.installed ? t("Add") : t("Install…"), () => (opts.close(), opts.onAdd({ item })));
  return p.installed && item.link ? act(t("Add"), () => (opts.close(), opts.invoke("gallery_open", { link: item.link }))) : "";
}

/** Its pictures in a row: each display running (installed), then its screenshots and the catalog's; one clicked fills the page. */
function pictures(p, opts) {
  const row = h("div", { class: "pd-shots" });
  const zoom = (src, alt) => {
    const big = h("div", { class: "pd-zoom", role: "dialog", "aria-label": alt || t("Picture"), title: t("Click or Esc to close"), tabindex: "-1" }, h("img", { src, alt }));
    big.onclick = () => big.remove();
    big.onkeydown = (e) => e.key === "Escape" && (e.stopPropagation(), big.remove());
    row.closest(".modal")?.append(big);
    big.focus();
  };
  // The displays running come first: their places are made now, filled once the lab instance is up.
  // A frame that loads moves the row to itself (WebView2): the row stays at its first picture until the user scrolls it.
  const running = p.live && opts.env?.lab;
  let moved = false;
  for (const ev of ["wheel", "pointerdown", "keydown"]) row.addEventListener(ev, () => (moved = true), { passive: true });
  const home = () => moved || (row.scrollLeft = 0);
  const slots = !running ? [] : (p.variants.length ? p.variants : [{ id: null, label: "" }]).map((v) => {
    const slot = h("div", { class: "pd-pic" });
    row.append(h("figure", { class: "pd-shot" }, slot, v.label ? h("figcaption", {}, v.label) : ""));
    return [v, slot];
  });
  if (running) live(p, { ...opts, home }, slots);
  for (const s of p.shots) {
    const img = h("img", { alt: s.caption || t("Preview of {name}", { name: p.name }), loading: "lazy" });
    const tile = h("figure", { class: "pd-shot" }, h("button", { type: "button", class: "pd-pic", title: t("Click to enlarge"), onclick: () => img.src && zoom(img.src, img.alt) }, img),
      s.caption ? h("figcaption", {}, s.caption) : "");
    img.onerror = () => tile.remove();
    (s.item ? previewSrc({ ...s.item, preview: s.src }) : Promise.resolve(s.src)).then((u) => (img.src = u), () => tile.remove());
    row.append(tile);
  }
  return p.shots.length || running ? sec(t("Pictures"), row) : "";
}

/** The installed widget running in `slots`, one per display (variant), at its standard size; `opts.home` puts the row back at its start. */
async function live(p, opts, slots) {
  let lab = null;
  try {
    lab = await opts.invoke("lab_open", { plugin: p.pid, config: null });
  } catch {}
  if (!lab) return slots.forEach(([, slot]) => slot.closest("figure").remove());
  for (const [v, slot] of slots) {
    const [cols, rows] = shapeOf(p.manifest, v.id);
    const pv = previewCard(lab, { variant: v.id, cols, rows, cell: opts.env.cellPx?.() || 40, reload: Date.now() }, opts.env.lab);
    opts.previews.push(pv);
    const k = Math.min(1, TILE[0] / pv.px[0], TILE[1] / pv.px[1]);
    pv.card.style.transform = `scale(${k})`;
    pv.card.style.transformOrigin = "0 0";
    slot.append(h("div", { class: "pd-live", style: `width:${Math.ceil(pv.px[0] * k)}px;height:${Math.ceil(pv.px[1] * k)}px` }, pv.card));
    pv.card.querySelector("iframe")?.addEventListener("load", () => setTimeout(opts.home, 100));
  }
  setTimeout(opts.home, 1500);
}

/** The size a display is shown at: its standard layout, else its default size, else 6×4 within its limits. */
export function shapeOf(m, variant) {
  const std = layoutsOf(m, variant)[0];
  if (std) return [std.cols, std.rows];
  const d = /^(\d+)x(\d+)$/.exec(m?.size?.default || "");
  if (d) return [Number(d[1]), Number(d[2])];
  const lim = sizeLimits(m, variant);
  return [Math.min(Math.max(6, lim.min[0]), lim.max[0]), Math.min(Math.max(4, lim.min[1]), lim.max[1])];
}

function sec(title, ...children) {
  return h("section", { class: "d-sec pd-sec" }, h("h3", {}, title), ...children);
}

/** Rows of [name, what it is, an action?]. */
function list(rows) {
  return h("ul", { class: "pd-list" }, ...rows.map(([name, what, action]) => h("li", {},
    h("div", {}, h("b", {}, name), what ? h("span", {}, what) : ""), action || "")));
}
