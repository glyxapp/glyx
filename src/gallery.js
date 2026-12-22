// Gallery: browse the page templates and widget sources on glyx.org, and in the catalogs added
// on this computer (docs/catalogs.md), from inside the app.
// Picking one opens the same glyx:// link the website uses, so it goes through the same
// download, checks and confirmation dialog (import-ui.js showImport). The gallery's widgets are in
// Add widget (settings.js pickWidget), with the installed ones, which reads the catalog here.

import { h, icon } from "./dom.js";
import { ask } from "./dialog.js";
import { facetSpan, TAG_GLYPH } from "./facet.js";
import { t } from "./i18n.js";
import { text, allText } from "./text.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

// [id, label, the kind its packages bring, what an empty tab says] (docs/extension-kinds.md §7).
// Every tab but Templates lists the catalogs' `sources`, by kind: a package that brings a widget
// and a mini app (Vocabulary) is in both tabs, and installing it from either installs the package.
const TABS = [
  ["templates", t("Templates")],
  ["sources", t("Widgets"), "widget", t("No widgets in the catalogs yet.")],
  ["apps", t("Mini apps"), "app", t("No mini apps in the catalogs yet.")],
  ["pets", t("Pets"), "pet", t("No pets in the catalogs yet.")],
  ["plugins", t("Services & commands"), "plugin", t("No services or commands in the catalogs yet: they run without a card.")],
  ["themes", t("Skins"), "theme", t("No skins in the catalogs yet.")],
];
/** Each tab's icon in the sidebar, from the sprite of index.html. */
const TAB_ICON = { templates: "layout", sources: "grid", apps: "w-tv", pets: "w-paw", plugins: "sliders", themes: "sun" };
/** How many tag chips show before the rest go under "+n" (a menu with its own search). */
const TAG_CHIPS = 8;

/** Whether catalog entry `item` belongs in tab `tab` (one of TABS' ids). */
export function inTab(item, tab) {
  const kind = TABS.find(([id]) => id === tab)?.[2];
  if (!kind) return true;
  // Listed without `kinds`: from before them, a widget as every package then was.
  return kind === "widget" ? hasWidget(item.kinds) : Array.isArray(item.kinds) && item.kinds.includes(kind);
}

/** The entries of `catalog` that tab `tab` lists. */
export function tabItems(catalog, tab) {
  return tab === "templates" ? catalog?.templates || [] : (catalog?.sources || []).filter((i) => inTab(i, tab));
}

let catalog = null;
let loading = null;
/** Counts resetCatalog calls: a read started before the last one is of the old catalogs, and kept by no one. */
let generation = 0;
let installed = { plugins: {}, canInstall: false };
/** The open gallery, or null. */
let view = null;

// A catalog added or removed in Settings: read them all again.
listen("glyx:catalogs", () => {
  resetCatalog();
  view?.reload();
});

listen("glyx:config", async () => {
  if (!view) return;
  installed = await invoke("gallery_installed");
  view.draw();
});

/** The catalogs as one (import.rs gallery_catalog), read once per run (a failed read is tried again next time). */
export function loadCatalog() {
  if (catalog) return Promise.resolve(catalog);
  if (loading) return loading;
  const g = generation;
  const read = invoke("gallery_catalog").then((c) => {
    c = localize(c);
    if (g === generation) catalog = c;
    return c;
  }).finally(() => {
    if (loading === read) loading = null;
  });
  loading = read;
  return read;
}

/**
 * A catalog entry's name, summary, description and plugin's name may be { en, vi }, as a manifest's name
 * may be (docs/widget-architecture.md §13.25): each is put in the system's language, every language
 * kept in `find` for search, so "notes" finds Ghi chú. Changes `c` and gives it back.
 */
export function localize(c) {
  for (const list of Object.values(c || {})) {
    for (const i of Array.isArray(list) ? list : []) {
      const keys = ["name", "summary", "description", "pluginName"].filter((k) => i?.[k] && typeof i[k] === "object");
      if (!keys.length) continue;
      i.find = keys.map((k) => allText(i[k])).join(" ");
      for (const k of keys) i[k] = text(i[k]);
    }
  }
  return c;
}

/**
 * Whether a catalog's package or an installed one (its `kinds`, plugins.rs compute_kinds) has a
 * widget. One listed without `kinds` is from before them: a widget, as every package then was.
 */
export function hasWidget(kinds) {
  return !Array.isArray(kinds) || kinds.includes("widget");
}

/** Forgets the catalog read, so the next loadCatalog reads them again. */
export function resetCatalog() {
  // A read still on its way began before a catalog was added or removed: the next one starts afresh.
  generation++;
  catalog = null;
  loading = null;
}

/**
 * The link that installs widget source `item` of the catalog. One listed with its `sha256` names
 * it in the link, so Glyx refuses a package that is not the one listed (import.rs from_link).
 */
export function sourceLink(item) {
  if (!item?.link || !/^[0-9a-f]{64}$/i.test(item.sha256 || "") || /[?&]sha256=/.test(item.link)) return item?.link || null;
  return `${item.link}${item.link.includes("?") ? "&" : "?"}sha256=${item.sha256}`;
}

/** The catalogs' entry of package `pid` (the first, glyx.org's before others), or null. */
export async function findSource(pid) {
  const c = await loadCatalog().catch(() => null);
  return (c?.sources || []).find((s) => s.id === pid && s.link) || null;
}

/** "3.4 MB download" for catalog entry `item`, or "" when the catalog gives no size. */
export function downloadSize(item) {
  const n = Number(item?.size);
  if (!(n > 0)) return "";
  return n < 1048576 ? t("{size} KB download", { size: Math.ceil(n / 1024) }) : t("{size} MB download", { size: (n / 1048576).toFixed(1) });
}

/** The catalogs' mini apps not installed, for the welcome (welcome.js appsSection); none where packages cannot be installed. */
export async function welcomeApps() {
  const [c, have] = await Promise.all([loadCatalog(), invoke("gallery_installed")]);
  if (!have?.canInstall) return [];
  return tabItems(c, "apps").filter((i) => !have.plugins?.[i.id]).map((i) => ({ ...i, sizeText: downloadSize(i), link: sourceLink(i) })).filter((i) => i.link);
}

/**
 * A card whose package is not installed, and a catalog lists it (a mini app that left the
 * installer for the gallery, docs/gplx.md §1; a template or backup from another computer): its
 * name, and a button that installs it through the gallery's own confirmation (`title`, `err`:
 * the blocked card's title and error line, main.js renderBlocked).
 */
export async function offerMissing(cfg, title, err, notify) {
  const item = await findSource(cfg.plugin);
  if (!item) return;
  if (cfg.title === cfg.plugin && item.name) title.textContent = item.name;
  const size = downloadSize(item);
  const install = () => invoke("gallery_open", { link: sourceLink(item) }).catch((e) => notify?.(t("Cannot open: {error}", { error: e?.message || e })));
  err.replaceChildren(t("{name} is not installed. It is in the gallery.", { name: item.name || cfg.plugin }) + (size ? ` (${size})` : ""),
    h("button", { class: "w-fix", onclick: install }, t("Install")));
}

/**
 * Asks, then uninstalls widget source `pid` (named `name`; `have` its entry of gallery_installed).
 * Its widgets stay on their pages, marked not installed, and its data stays until Settings ›
 * Widget data clears it. Resolves true once it is gone, false when the user said no; throws
 * what the app refused with.
 */
async function uninstallPlugin(pid, name, have) {
  const used = have?.used || 0;
  const widgets = !used ? "" : used === 1 ? t("1 widget on your pages uses it: it stays, marked not installed, until you remove it or install it again.")
    : t("{n} widgets on your pages use it: they stay, marked not installed, until you remove them or install it again.", { n: used });
  const kept = t("What it stored stays on this computer; Settings › Data & backups › Widget data can clear it.");
  const sure = await ask([t("Uninstall {name}?", { name }), widgets, kept].filter(Boolean).join(" "), [[t("Uninstall"), "danger", true], [t("Cancel"), "", false]]);
  if (!sure) return false;
  await invoke("plugin_uninstall", { plugin: pid });
  return true;
}

/**
 * An Uninstall button for widget source `pid` when `have` (its gallery_installed entry) says it
 * was installed from outside Glyx, else "". `done()` runs once it is gone; `note` shows an error.
 */
export function uninstallButton(pid, name, have, note, done = () => {}) {
  if (!have || have.builtin) return "";
  const b = h("button", { type: "button", class: "btn small danger", title: t("Uninstall {name}", { name }) }, t("Uninstall"));
  b.onclick = async () => {
    b.disabled = true;
    note.textContent = "";
    try {
      if (await uninstallPlugin(pid, name, have)) done();
    } catch (err) {
      note.textContent = t("Cannot uninstall: {error}", { error: err?.message || err });
    } finally {
      b.disabled = false;
    }
  };
  return b;
}

/** Orders versions such as 1.10.0 and 1.2.0-beta as import.rs cmp_version does: < 0, 0 or > 0. */
function compareVersions(a, b) {
  const split = (v) => {
    const [core, ...pre] = String(v ?? "").trim().replace(/^v/, "").split("+")[0].split("-");
    return [core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre.length ? pre.join("-") : null];
  };
  const [[x, xp], [y, yp]] = [split(a), split(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  }
  if (xp === yp) return 0;
  if (xp === null) return 1;
  if (yp === null) return -1;
  return xp < yp ? -1 : 1;
}

/**
 * Opens the gallery on `tab` (an id of TABS: "templates", "sources", "plugins"…), optionally filtered: `query` fills the
 * search box, `tag` picks a tag chip when the tab has that tag.
 */
export async function openGallery(tab = "templates", { query = "", tag = null } = {}) {
  if (!TABS.some(([id]) => id === tab)) tab = "templates";
  if (view) return view.show(tab, { query, tag });
  const root = document.getElementById("win");
  // `from`: the url of the catalog shown, null for all of them.
  const state = { tab, query: query.toLowerCase(), tag, from: null };
  // The kinds down a sidebar, as the sections of Settings (.as-nav, .as-link, so a skin dresses
  // both), with the search over them; the tags of the kind shown are chips over its cards.
  const search = h("input", { type: "search", placeholder: t("Search"), "aria-label": t("Search the gallery"), spellcheck: "false", value: query });
  const links = h("div", { class: "gal-links" });
  const froms = h("div", { class: "gal-links" });
  const kind = h("h3", { class: "gal-kind" });
  const chips = h("div", { class: "gal-chips", role: "group", "aria-label": t("Tags") });
  const grid = h("div", { class: "gal-grid", "aria-live": "polite" });
  const file = h("input", { type: "file", accept: ".yml,.yaml,.json,.zip", hidden: true });
  const importFile = () => file.click();
  const panel = h("section", { class: "gal", role: "dialog", "aria-label": t("Gallery") },
    h("nav", { class: "as-nav gal-nav", "aria-label": t("Gallery") },
      h("h2", { class: "gal-title" }, t("Gallery")),
      h("label", { class: "as-search" }, h("span", { class: "as-ico", "aria-hidden": "true" }, icon("search")), search),
      links, froms,
      h("button", { type: "button", class: "btn small gal-import", onclick: importFile }, t("Import a file…")), file),
    h("div", { class: "gal-pane" },
      h("header", { class: "gal-head" }, kind, chips,
        h("button", { class: "ibtn", title: t("Close (Esc)"), "aria-label": t("Close"), onclick: () => close() }, "✕")),
      grid,
      h("footer", { class: "gal-foot" },
        h("span", { class: "gal-note-foot" }, t("From glyx.org. Glyx shows what changes before anything is applied.")))));

  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      await invoke("import_file", { name: f.name, data: await base64(f) });
    } catch (err) {
      grid.prepend(h("div", { class: "d-alert" }, t("Cannot import {name}: {error}", { name: f.name, error: err?.message || err })));
    }
  };
  search.oninput = () => {
    state.query = search.value.trim().toLowerCase();
    draw();
  };
  const onKey = (e) => {
    // Esc closes the confirmation dialog first, when one is open over the gallery, then a
    // picture shown large, then the gallery.
    // A mini app shown over the gallery (screen.js) takes its own Esc.
    if (e.key !== "Escape" || document.querySelector(".modal, .wscreen:not([hidden])")) return;
    const big = panel.querySelector(".gal-zoom");
    const menu = panel.querySelector(".gal-tagmenu");
    if (big) big.remove();
    else if (menu) closeTagMenu(true);
    else close();
  };
  document.addEventListener("keydown", onKey);

  function close() {
    document.removeEventListener("keydown", onKey);
    panel.remove();
    view = null;
  }

  function items(tab = state.tab) {
    return tabItems(catalog, tab).filter((i) => !state.from || i.catalog?.url === state.from);
  }

  /** Whether `i` has what is typed in the search. */
  function matches(i) {
    if (!state.query) return true;
    const from = i.catalog?.official ? "" : i.catalog?.name;
    return [i.name, i.summary, i.description, i.pluginName, i.find, i.id, from, ...(i.widgets || []), ...(i.tags || [])].join(" ").toLowerCase().includes(state.query);
  }

  /** The catalogs that were read, when there is more than glyx.org's. */
  function catalogsRead() {
    const read = (catalog?.catalogs || []).filter((c) => !c.error);
    return read.length > 1 ? read : [];
  }

  /** A link of the sidebar: `on` when it is the one shown, `n` the count beside it ("" for none). */
  function navLink(label, on, n, go, ico, none = n === 0) {
    return h("button", { type: "button", class: `as-link${none ? " gal-none" : ""}`, "aria-current": on ? "page" : null, onclick: go },
      ico ? h("span", { class: "as-ico", "aria-hidden": "true" }, icon(ico)) : "", h("span", { class: "gal-link-name" }, label),
      n ? h("span", { class: "gal-count" }, String(n)) : "");
  }

  function draw() {
    panel.dataset.tab = state.tab;
    const [, label] = TABS.find(([id]) => id === state.tab);
    // The kinds in their own order, wherever the catalogs have something; one with nothing yet is quieter, still there to open.
    const count = (id) => (catalog ? tabItems(catalog, id).length : null);
    // While a search is typed, the count beside a kind is what of it matches, and a kind with none
    // is quieter; the order stays the catalogs', so the links do not move under the pointer.
    const found = (id) => (catalog ? items(id).filter(matches).length : null);
    const link = ([id, name]) => navLink(name, id === state.tab, state.query ? found(id) : count(id), () => show(id), TAB_ICON[id],
      count(id) === 0 || (!!state.query && found(id) === 0));
    links.replaceChildren(...TABS.map(link));
    if (!catalog) return kind.replaceChildren(label);
    const many = catalogsRead();
    if (!many.some((c) => c.url === state.from)) state.from = null;
    const pickFrom = (url) => () => {
      state.from = url;
      draw();
    };
    froms.replaceChildren(...(many.length ? [h("div", { class: "as-cap" }, t("From")),
      ...[null, ...many].map((c) => navLink(c ? c.name : t("All"), (c?.url ?? null) === state.from, "", pickFrom(c?.url ?? null)))] : []));
    drawTags();
    const shown = items().filter((i) => (!state.tag || i.tags?.includes(state.tag)) && matches(i));
    // The heading counts what is shown, a search or a tag narrowing it.
    kind.replaceChildren(label, items().length ? h("span", { class: "gal-count" }, String(shown.length)) : "");
    grid.replaceChildren(...(shown.length ? shown.map(card) : [emptyState()]));
  }

  /** What an empty grid says: nothing matches, or nothing of this kind yet and where more comes from. */
  function emptyState() {
    if (items().length) {
      // A search that finds nothing here says where it does find something, a click away.
      const elsewhere = state.query ? TABS.filter(([id]) => id !== state.tab && items(id).some(matches)) : [];
      return h("div", { class: "gal-empty" }, t("Nothing matches."),
        elsewhere.length ? h("div", { class: "gal-elsewhere" }, t("Found in"),
          ...elsewhere.map(([id, name]) => h("button", { type: "button", class: "btn small", onclick: () => show(id) },
            name, h("span", { class: "gal-count" }, String(items(id).filter(matches).length))))) : "");
    }
    return h("div", { class: "gal-empty" },
      h("span", { class: "gal-empty-ico", "aria-hidden": "true" }, icon(TAB_ICON[state.tab] || "store")),
      h("span", {}, TABS.find(([id]) => id === state.tab)?.[3] || t("Nothing here yet.")),
      h("button", { type: "button", class: "btn small", onclick: importFile }, t("Import a file…")));
  }

  /**
   * The tag chips of the kind shown: All and the first TAG_CHIPS tags (the one picked among them
   * when it is further down), the rest under "+n", a menu that finds a tag as you type.
   */
  function drawTags() {
    const tags = [...new Set(items().flatMap((i) => i.tags || []))].sort();
    if (!tags.includes(state.tag)) state.tag = null;
    let front = tags.slice(0, TAG_CHIPS);
    if (state.tag && !front.includes(state.tag)) front = [...front.slice(0, TAG_CHIPS - 1), state.tag];
    const rest = tags.filter((g) => !front.includes(g));
    const chip = (g) => h("button", { type: "button", class: "gal-chip", "aria-pressed": String(g === state.tag), onclick: () => pickTag(g) },
      Object.hasOwn(TAG_GLYPH, g) ? facetSpan(TAG_GLYPH[g], Object.keys(TAG_GLYPH).indexOf(g)) : "", g ?? t("All"));
    const more = rest.length ? h("button", {
      type: "button", class: "gal-chip gal-more", "aria-haspopup": "listbox", "aria-expanded": "false", title: t("All tags"),
      onclick: () => (panel.querySelector(".gal-tagmenu") ? closeTagMenu(true) : openTagMenu(tags)),
    }, t("+{n}", { n: rest.length }), h("span", { class: "gal-chev", "aria-hidden": "true" }, "▾")) : "";
    // One tag or none filters nothing: no row.
    chips.replaceChildren(...(tags.length > 1 ? [null, ...front].map(chip) : []), more);
  }

  function pickTag(g) {
    state.tag = g;
    draw();
  }

  /** The menu of every tag of the kind shown, under "+n", with a field that narrows it. */
  function openTagMenu(tags) {
    const more = chips.querySelector(".gal-more");
    const find = h("input", { type: "search", class: "f-input", placeholder: t("Find a tag"), "aria-label": t("Find a tag"), spellcheck: "false" });
    const list = h("div", { class: "gal-tagmenu-list", role: "listbox", "aria-label": t("Tags") });
    const fill = () => {
      const q = find.value.trim().toLowerCase();
      const hits = tags.filter((g) => g.toLowerCase().includes(q));
      list.replaceChildren(...(hits.length ? hits.map((g) => h("button", {
        type: "button", role: "option", class: "gal-tagopt", "aria-selected": String(g === state.tag), onclick: () => pickTag(g),
      }, g, h("span", { class: "gal-count" }, String(items().filter((i) => i.tags?.includes(g)).length))))
        : [h("div", { class: "gal-tagmenu-none" }, t("No tag has “{q}”.", { q: find.value.trim() }))]));
    };
    find.oninput = fill;
    // Enter takes the first match; the arrows walk the list and back up to the field.
    find.onkeydown = (e) => {
      if (e.key === "Enter") list.querySelector(".gal-tagopt")?.click();
      if (e.key === "ArrowDown") {
        e.preventDefault();
        list.querySelector(".gal-tagopt")?.focus();
      }
    };
    list.onkeydown = (e) => {
      const opts = [...list.querySelectorAll(".gal-tagopt")];
      const at = opts.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = at + (e.key === "ArrowDown" ? 1 : -1);
        (next < 0 ? find : opts[Math.min(next, opts.length - 1)]).focus();
      }
    };
    fill();
    const menu = h("div", { class: "gal-tagmenu" }, find, list);
    more.setAttribute("aria-expanded", "true");
    more.after(menu);
    // Under "+n", kept inside the pane (.gal-head is the menu's offset parent, as it is the button's).
    menu.style.left = `${Math.max(8, Math.min(more.offsetLeft, more.offsetParent.clientWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${more.offsetTop + more.offsetHeight + 6}px`;
    find.focus();
  }

  /** Closes the tag menu; `back` puts the focus on "+n" again. */
  function closeTagMenu(back) {
    panel.querySelector(".gal-tagmenu")?.remove();
    const more = chips.querySelector(".gal-more");
    more?.setAttribute("aria-expanded", "false");
    if (back) more?.focus();
  }

  function show(id, filter) {
    state.tab = id;
    state.tag = filter?.tag ?? null;
    if (filter) {
      search.value = filter.query || "";
      state.query = search.value.trim().toLowerCase();
    }
    grid.scrollTop = 0;
    draw();
  }

  function card(item) {
    const action = actionFor(item);
    // One quiet button a card; the card under the pointer lights its own (gallery.css .gal-go).
    const btn = h("button", { class: `btn small${action.link ? " gal-go" : ""}${action.done ? " gal-done" : ""}`, disabled: !action.link, "aria-label": action.aria || null },
      action.done ? icon("check") : "", action.label);
    const note = h("span", { class: "gal-note" }, action.note || "");
    btn.onclick = async () => {
      btn.disabled = true;
      note.textContent = action.note || "";
      try {
        await invoke("gallery_open", { link: action.link });
      } catch (err) {
        note.textContent = t("Cannot open: {error}", { error: err?.message || err });
      } finally {
        setTimeout(() => (btn.disabled = false), 1500);
      }
    };
    // A source installed from outside Glyx can go again; the app then reloads its config, which
    // redraws the gallery (the glyx:config listener above).
    const remove = state.tab !== "templates" ? uninstallButton(item.id, item.name, installed.plugins[item.id], note) : "";
    return h("article", { class: "gal-card" },
      preview(item),
      h("div", { class: "gal-body" },
        // A package's name opens its detail page (plugin-detail.js); a template is all on its card.
        h("h3", {}, state.tab === "templates" ? item.name : h("button", { type: "button", class: "pd-open", title: t("Details"), onclick: () => details(item.id) }, item.name),
          item.version ? h("small", {}, item.version) : item.pluginName ? h("small", {}, item.pluginName) : ""),
        h("p", { title: item.summary ? item.description : null }, item.summary || item.description),
        // An added catalog's entry says whose it is (docs/catalogs.md §7).
        item.catalog && !item.catalog.official ? h("div", { class: "gal-from" }, item.catalog.signed ? t("from {name}", item.catalog) : t("from {name} · not signed", item.catalog)) : "",
        meta(item),
        h("div", { class: "gal-actions" }, btn, remove, note)));
  }

  function actionFor(item) {
    if (state.tab === "templates") return { label: t("Add template"), link: item.link };
    const have = installed.plugins[item.id];
    if (!installed.canInstall) return { label: t("Install"), link: null, note: t("Needs Glyx Advanced") };
    if (!have) return { label: t("Install"), link: sourceLink(item), aria: t("Install {name}", item) };
    // Only a newer one is offered: one older than yours would be a step back, not an update.
    if (!have.builtin && compareVersions(item.version, have.version) > 0) return { label: t("Update from {version}", have), link: sourceLink(item) };
    return { label: t("Installed"), link: null, done: true };
  }

  function meta(item) {
    // A template's widgets by count, their names on hover: a list of chips made the cards uneven.
    if (state.tab === "templates") {
      return h("div", { class: "gal-meta", title: (item.widgets || []).join(", ") }, t("{n} widgets", { n: item.count }));
    }
    return h("ul", { class: "gal-perms" }, ...(item.permissions?.length ? item.permissions : [t("Needs no network, files or system access")])
      .map((p) => h("li", {}, p)));
  }

  panel.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".gal-tagmenu, .gal-more")) closeTagMenu(false);
  });
  panel.addEventListener("click", (e) => {
    const img = e.target.closest(".gal-shot img");
    if (img) zoom(img.src, img.alt);
  });

  function zoom(src, alt) {
    const big = h("div", { class: "gal-zoom", role: "dialog", "aria-label": alt || t("Picture"), title: t("Click or Esc to close"), onclick: () => big.remove() }, h("img", { src, alt }));
    panel.append(big);
  }

  view = { show, draw, reload: () => load() };
  root.append(panel);
  // Under the title bar, which sits lower (and floats) in widget mode.
  panel.style.top = `${document.querySelector(".titlebar").getBoundingClientRect().bottom - root.getBoundingClientRect().top}px`;
  draw();
  search.focus();
  await load();

  async function load() {
    grid.replaceChildren(h("div", { class: "gal-empty" }, t("Loading the gallery…")));
    try {
      [, installed] = await Promise.all([loadCatalog(), invoke("gallery_installed")]);
      panel.querySelector(".gal-note-foot").textContent = footNote();
      draw();
    } catch (err) {
      grid.replaceChildren(h("div", { class: "gal-empty" }, t("Cannot load the gallery: {error}", { error: err?.message || err }),
        h("button", { class: "btn small", onclick: () => { close(); openGallery(state.tab); } }, t("Try again"))));
    }
  }

  /** Where the gallery is from, and what did not read or check out. */
  function footNote() {
    const all = catalog?.catalogs || [];
    const others = all.filter((c) => !c.official);
    const plain = t("From glyx.org.");
    let text = others.length === 1 ? t("From glyx.org and 1 other catalog.") : others.length ? t("From glyx.org and {n} other catalogs.", { n: others.length }) : plain;
    // A catalog whose signature did not check out vouches for no package (catalog.rs).
    if (catalog?.signed && !catalog.signed.ok) text += ` ${t("Its catalog could not be verified ({why}), so what it lists installs as unverified.", catalog.signed)}`;
    const off = all.find((c) => c.official && c.error);
    if (off) text = others.length ? t("Cannot reach glyx.org ({error}); showing {names}.", { error: off.error, names: others.map((c) => c.name).join(", ") }) : text;
    const failed = others.filter((c) => c.error);
    if (failed.length) text += ` ${t("Cannot read {list}.", { list: failed.map((c) => `${c.name} (${c.error})`).join(", ") })}`;
    return text === plain ? t("From glyx.org. Glyx shows what changes before anything is applied.") : text;
  }
}

/** A package's detail page, loaded when first asked: it imports this module. */
function details(pid) {
  return import("./plugin-detail.js").then((d) => d.openPluginDetail(pid));
}

function preview(item) {
  const box = h("div", { class: "gal-shot" });
  const letter = () => h("span", {}, (item.pluginName || item.name || "?").slice(0, 1));
  if (!item.preview) {
    box.append(letter());
    return box;
  }
  const img = h("img", { alt: t("Preview of {name}", item), loading: "lazy", title: t("Click to enlarge") });
  img.onerror = () => img.replaceWith(letter());
  previewSrc(item).then((src) => (img.src = src), () => img.replaceWith(letter()));
  box.append(img);
  return box;
}

/**
 * The address to show catalog entry `item`'s `preview` from. The window shows pictures from
 * glyx.org only (CSP): an added catalog's come through the app, as a data: URI (catalog.rs gallery_preview).
 */
export function previewSrc(item) {
  if (!item.catalog || item.catalog.official) return Promise.resolve(item.preview);
  return invoke("gallery_preview", { url: item.preview });
}

function base64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

