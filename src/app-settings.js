// App settings (docs/settings.md §7.2): general, appearance, moments, tray icon and pills,
// diagnostics, backups, updates and about. Edits the app-level parts of glyx.yml (theme, window,
// label, moments); theme and
// transparency are previewed on the dashboard, everything is saved together with one Save.

import { ACCENTS, labelSources } from "./settings.js";
import { petPage, assistantPage, petOps, petKeys, petKeysPending } from "./pet-settings.js";
import { pluginsPage } from "./plugins-settings.js";
import { permissionsPage, PERMISSION_TABS } from "./access-settings.js";
import { dataPage, backupPage } from "./data-settings.js";
import { syncPage } from "./sync-settings.js";
import { SKINS, DEFAULT_SKIN, skinOf } from "./themes/index.js";
import { sortMoments, minuteOf, daysOf } from "./moments.js";
import { momentsPage } from "./moments-settings.js";
import { labelPage } from "./tray-settings.js";
import { transparencyGroup } from "./transparency-settings.js";
import { palette, accentOf, loadImage } from "./themes/wallpaper.js";
import { read, commit } from "./config.js";
import { diagnosticsPage, issueCount } from "./diagnostics-settings.js";
import { ask, modal } from "./dialog.js";
import { menuItem, popMenu } from "./context-menu.js";
import { loadCatalog, resetCatalog } from "./gallery.js";
import { h, trapFocus } from "./dom.js";
import { text } from "./text.js";
import { t } from "./i18n.js";
import { updateErrorText } from "./status-text.js";
import { notesView } from "./update-notes.js";
import { developerGroup } from "./developer-settings.js";

/** A color as the picker writes one. Only such a one goes into a style's text: an accent comes
 *  from the file, which a template's look may have written, and `;` in it would start
 *  declarations of its own on the swatch (one over the whole window, taking every click). */
const isColor = (c) => /^#[0-9a-f]{3,8}$/i.test(c);

const OVERLAY = { corner: "bottom-right", opacity: 0.92, hideFullscreen: true, hideFromCapture: false, detail: "full" };
// Pill detail levels of older files: `notes` maps onto label.overlay.detail (tray-settings.js).
const FROM_NOTES = { show: "full", hide: "compact", hover: "hover" };
let open = null;
// The pages where nothing waits for Save: what is changed there is written at once (the footer).
const AT_ONCE = new Set(["gallery", "plugins", "access", "diagnostics", "sync", "backups", "data", "about"]);
// Pages that are a part of another now: the old id opens the page it is in, at its part or tab, so
// a link to it (a card, a notice, a widget's drawer) still lands where it meant.
const MOVED = {
  pills: { page: "tray", part: "pills" },
  ...Object.fromEntries(PERMISSION_TABS.filter(([k]) => k !== "overview").map(([k]) => [k, { page: "access", tab: k }])),
};

/**
 * @param {{ invoke: Function, listen: Function, notify(m: string): void,
 *   previewTheme(d: object | null): void, openWidget(id: string): void,
 *   currentPage(): { name: string, skin: string | null }, clearPageSkin(): Promise<void>,
 *   wallpaper(w?: { url: string, name: string | null } | null): { url: string, name: string | null } | null }} env
 */
export async function openAppSettings(env, at = null) {
  if (open) return at && open.show(at);
  const s = await read(env);
  // Asked for twice while the file was read (a double click): the one that came first is it.
  if (!s || open) return;
  if (s.parseError) return env.notify(t("glyx.yml has an error, fix it in the file first:\n{error}", { error: s.parseError }));
  open = panel(s, env, at);
}

/**
 * `at`: where to open, { page, plugin }: a page of the list, and on Widget data the row of a
 * plugin's data, opened and scrolled to (a card's "Open Settings › Widget data", its store full).
 */
function panel(s, env, at = null) {
  const cfg = s.config || {};
  const orig = { theme: cfg.theme ?? {}, window: cfg.window ?? {}, label: cfg.label ?? {} };
  // The form needs every value filled in; comparing against the same filled-in copy of the
  // file keeps defaults out of glyx.yml unless the user changed something in that part.
  const normalize = (o) => {
    const d = structuredClone(o);
    d.theme.preset ??= "dark";
    d.window.mode ??= "normal";
    d.window.opacity ??= 1;
    d.window.backdrop ??= "auto";
    d.label.pills ??= [];
    const { notes, ...overlay } = d.label.overlay ?? {};
    d.label.overlay = { ...OVERLAY, ...overlay };
    if (!overlay.detail && FROM_NOTES[notes]) d.label.overlay.detail = FROM_NOTES[notes];
    d.label.pills = d.label.pills.map((p) => {
      if (typeof p === "string" || !p.notes) return p;
      const { notes: n, ...rest } = p;
      return rest.detail || !FROM_NOTES[n] ? rest : { ...rest, detail: FROM_NOTES[n] };
    });
    return d;
  };
  const base = normalize(orig);
  const draft = normalize(orig);
  // The moments of the day (docs/moments.md), in the order of the day as Settings lists them.
  base.moments = sortMoments(structuredClone(cfg.moments ?? []));
  draft.moments = structuredClone(base.moments);
  const sources = labelSources(s);
  let autostart = null;
  // The wallpaper's colours, worked out once per picture (themes/wallpaper.js).
  let wallColors = { url: null, list: [] };
  let labelPreviewed = false;
  const autostartBox = h("input", { type: "checkbox", class: "f-switch", disabled: true });
  // Kept across build() like autostartBox, and updated live from `glyx:update`.
  const updateBox = h("div", { class: "as-row as-update" }, h("div", { class: "as-text" }, h("div", { class: "as-desc" }, t("Loading…"))));
  const autoUpdateBox = h("input", { type: "checkbox", class: "f-switch", disabled: true });
  const unlisten = env.listen("glyx:update", (e) => renderUpdate(e.payload));
  // The widgets and mini apps with a newer version in a catalog (plugin_updates.rs), kept like
  // updateBox and told by `glyx:plugin-updates`; read again when the config reloads (one installed).
  const pluginUpdateBox = h("div", { class: "as-row as-update as-plugin-updates", hidden: true });
  const unlistenPlugins = env.listen("glyx:plugin-updates", (e) => renderPluginUpdates(e.payload));
  const unlistenConfig = env.listen("glyx:config", () => env.invoke("plugin_updates").then(renderPluginUpdates).catch(() => {}));
  // What is opened on Widget data and Backup (data-settings.js): plugins, "@trash" and others, kept across build().
  const shownData = new Set();
  // The plugin whose row the list scrolls to once storage_info has answered (show).
  const focusData = { plugin: null };
  // Settings › Sync, its table of what is on which computer (sync-data.js): what is ticked and not
  // applied yet, kept while Settings is open.
  const syncTicks = {};
  const nameOf = (id) => text(s.plugins?.[id]?.name) || id;
  const dataCtx = { s, env, group, item, build: () => build(), close: () => close(), cancel: () => cancel(),
    unsaved: () => ops().length > 0, go: (id) => go(id), shown: shownData, focus: focusData };
  // Settings › Pet and › Assistant (pet-settings.js): each its draft and the keys typed in, until Save.
  const petCtx = { s, env, build: () => build(), group, item, draft: null, secrets: {}, openGallery: (tab) => (cancel(), dispatchEvent(new CustomEvent("glyx:gallery", { detail: { tab } }))) };
  const assistantCtx = { s, env, build: () => build(), group, item, draft: null, secrets: {} };
  const slots = [petCtx, assistantCtx];
  // Settings › Tray & pills (tray-settings.js).
  const labelCtx = { draft, orig, sources, build: () => build(), previewLabel: () => previewLabel(), keyOf, pickSource, sourceOptions,
    invoke: (cmd, args) => env.invoke(cmd, args), group, item, seg, select, slider, toggle };
  const pluginsCtx = { s, env, build: () => build(), group, item, browse: (tab, label) => browse(tab, label), draft: null, secrets: {},
    permissions: (tab) => go(tab) };
  // Settings › Permissions (access-settings.js): the plugin its overview shows, and its tab open.
  const accessPick = { id: null };
  const accessTab = { id: "overview" };
  // Settings › Diagnostics (diagnostics-settings.js); `reopen` reads glyx.yml again after a repair.
  const diagCtx = { s, env, group, item, go: (id) => go(id), cancel: () => cancel(), build: () => build(), nav: () => nav, dirty: () => !btnSave.disabled,
    reopen: () => (cancel(), openAppSettings(env, { page: "diagnostics" })) };
  // Settings › Gallery › Catalogs: the ones added here (catalog_list), once read, and how each read.
  let catalogs = null;
  let catalogState = {};

  const root = document.getElementById("win");
  // [id, label, page, nav group, a line under its name]: what is yours to set; what you add to
  // Glyx and what it may do; your data, on your computers and kept; keeping Glyx well.
  const PERSONAL = 0, EXTEND = 1, DATA = 2, MAINTENANCE = 3;
  const sections = [
    ["general", t("General"), general, PERSONAL],
    ["appearance", t("Appearance"), appearance, PERSONAL],
    ["moments", t("Moments"), () => momentsPage({ draft, cfg, build, group, select }), PERSONAL],
    ["tray", t("Tray & pills"), () => labelPage(labelCtx), PERSONAL],
    ["pet", t("Pet"), () => petPage(petCtx), PERSONAL],
    ["assistant", t("Assistant"), () => assistantPage(assistantCtx), PERSONAL],
    ["gallery", t("Gallery"), gallery, EXTEND],
    ["plugins", t("Services & commands"), () => pluginsPage(pluginsCtx), EXTEND],
    ["access", t("Permissions"), () => permissionsPage({ s, env, group, item, pick: accessPick, tab: accessTab, go: (id) => go(id) }), EXTEND],
    ["sync", t("Sync"), () => syncPage({ env, group, item, nameOf, go: (id) => go(id), ticks: syncTicks }), DATA,
      t("Keeps your data the same on your computers: what you change or delete on one changes on the others.")],
    ["backups", t("Backup"), () => backupPage(dataCtx), DATA,
      t("Keeps older copies, to restore after a wrong delete or a broken disk. It works on one computer, with sync off.")],
    ["data", t("Widget data"), () => dataPage(dataCtx), DATA, t("What widgets keep on this computer, and where it is.")],
    ["diagnostics", t("Diagnostics"), () => diagnosticsPage(diagCtx), MAINTENANCE],
    ["about", t("About & updates"), about, MAINTENANCE],
  ];
  let page = sections[0][0];
  let query = "";
  /** The watches of a search's pages that fill in later (`later`), ended at the next build. */
  const watches = [];
  const content = h("div", { class: "as-content" });
  const search = h("input", { type: "search", placeholder: t("Search settings"), "aria-label": t("Search settings"), spellcheck: "false" });
  // A moment after the last key: a search draws every page, and those that read their data
  // (Sync asks its server, Widget data measures the folders) did so at each letter typed.
  let typing = 0;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      query = search.value.trim().toLowerCase();
      for (const b of links()) b.toggleAttribute("aria-current", !query && b.dataset.for === page);
      build();
      dirty();
      content.scrollTop = 0;
    }, 180);
  };
  const navItems = [];
  let part = PERSONAL;
  for (const [id, label, , group] of sections) {
    if (group !== part) navItems.push(h("div", { class: "as-sep", role: "separator" }));
    part = group;
    navItems.push(h("button", { class: "as-link", "data-for": id, onclick: () => go(id) }, pageIcon(id), h("span", {}, label),
      id === "diagnostics" && issueCount(s) ? h("span", { class: `as-badge${s.issues?.error ? " bad" : ""}` }, String(issueCount(s))) : ""));
  }
  // In a narrow window the list folds into one button over the page (shell.css);
  // its menu has the same pages and opens down from it.
  const picker = h("button", { type: "button", class: "as-pick", "aria-haspopup": "menu" });
  picker.onclick = () => {
    picker.setAttribute("aria-expanded", "true");
    const items = [];
    let part = PERSONAL;
    for (const [id, label, , group] of sections) {
      if (group !== part) items.push(h("div", { class: "am-sep" }));
      part = group;
      const issues = id === "diagnostics" ? issueCount(s) : 0;
      items.push(menuItem(issues ? `${label} (${issues})` : label, () => go(id), { role: "menuitemradio", "aria-checked": String(id === page) }));
    }
    popMenu(items, { anchor: picker, flip: false, cls: "as-pick-menu", first: "[aria-checked=true]", returnTo: picker,
      onClose: () => picker.removeAttribute("aria-expanded") });
  };
  navItems.unshift(picker);
  const nav = h("nav", { class: "as-nav", "aria-label": t("Settings sections") }, ...navItems);
  const links = () => nav.querySelectorAll(".as-link");
  const btnSave = h("button", { class: "btn primary", disabled: true, onclick: () => save() }, t("Save"));
  // Close while there is nothing to put back; Cancel once something waits for Save (dirty).
  const btnCancel = h("button", { class: "btn", onclick: () => cancel() }, t("Close"));
  const status = h("span", { class: "d-note" });
  // A dialog centred over the dimmed dashboard; it fills a small window (tray popup) instead.
  const el = h("div", { class: "appset" }, h("div", { class: "as-dialog", role: "dialog", "aria-modal": "true", "aria-label": t("Settings") },
    h("header", { class: "d-head" }, h("div", {}, h("h2", {}, t("Settings"))),
      h("label", { class: "as-search" }, pageIcon("search"), search),
      h("div", { class: "as-close" }, h("button", { class: "ibtn", title: t("Close (Esc)"), "aria-label": t("Close"), onclick: () => cancel() }, "✕"))),
    h("div", { class: "as-main" }, nav, content),
    h("footer", { class: "d-foot" }, status, h("span", { class: "spacer" }),
      btnCancel, btnSave),
  ));
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector(".modal")) cancel(); });
  trapFocus(el);
  // Every control edits `draft` in its own handler; the footer catches up after any of them.
  for (const ev of ["input", "change", "click"]) el.addEventListener(ev, () => queueMicrotask(dirty));
  go(page);
  dirty();
  root.append(el);
  // The first page's link, or the picker where the list is folded (a narrow window).
  (nav.querySelector(".as-link")?.offsetParent ? nav.querySelector(".as-link") : picker).focus();
  if (at) show(at);
  env.invoke("app_autostart", { enable: null }).then((on) => {
    autostart = on;
    autostartBox.checked = on;
    autostartBox.disabled = false;
  }).catch(() => {});
  env.invoke("update_status").then(renderUpdate).catch(() => {});
  env.invoke("plugin_updates").then(renderPluginUpdates).catch(() => {});

  /** Goes to `at.page`; on Widget data, opens the row of `at.plugin` once the list is read. */
  function show(at) {
    if (at.page === "access") return go(((accessPick.id = at.plugin ?? accessPick.id), (accessTab.id = "overview"), "access"));
    if (at.plugin) {
      shownData.add(at.plugin);
      focusData.plugin = at.plugin;
    }
    if (sections.some(([id]) => id === at.page) || MOVED[at.page]) go(at.page);
    else if (at.plugin) go("data");
  }

  function go(id) {
    const moved = MOVED[id];
    if (moved?.tab) accessTab.id = moved.tab;
    if (moved) id = moved.page;
    page = id;
    query = search.value = "";
    for (const b of links()) b.toggleAttribute("aria-current", b.dataset.for === id);
    const [, label] = sections.find(([x]) => x === id);
    picker.replaceChildren(pageIcon(id), h("span", { class: "as-pick-name" }, label), h("span", { class: "as-chev", "aria-hidden": "true" }));
    picker.setAttribute("aria-label", t("Settings page: {name}", { name: label }));
    build();
    dirty();
    content.scrollTop = 0;
    if (moved?.part) content.querySelector(`#as-part-${moved.part}`)?.scrollIntoView({ block: "start" });
  }

  function build() {
    const top = content.scrollTop;
    for (const w of watches.splice(0)) w.disconnect();
    if (query) {
      const none = h("p", { class: "as-none", hidden: true }, t("No settings match “{query}”.", { query: search.value.trim() }));
      const say = () => (none.hidden = [...content.children].some((s) => s !== none && !s.hidden));
      const hits = sections.map(([id, label, fn]) => {
        const section = h("section", { class: "as-page", id: `as-${id}` }, h("h3", { class: "as-title" }, label), ...fn());
        return section.querySelector(".as-group") || label.toLowerCase().includes(query) ? found(section, label, say) : later(section, label, say);
      }).filter(Boolean);
      content.replaceChildren(...hits, none);
      say();
    } else {
      const [, label, fn, , lead] = sections.find(([id]) => id === page);
      // Sync is new (docs/sync.md §16): said by its name, the rest of it on hover.
      const badge = page !== "sync" ? "" : h("span", { class: "as-badge as-preview",
        title: t("Sync is new in this version. Your data stays on each computer and is backed up before sync changes it, but keep your own backups too, and tell us what goes wrong.") }, t("Preview"));
      content.replaceChildren(h("section", { class: "as-page", id: `as-${page}` }, h("h3", { class: "as-title" }, label, badge),
        lead ? h("p", { class: "as-lead" }, lead) : "", ...fn()));
    }
    content.scrollTop = top;
  }

  /**
   * A page with nothing to look through yet (Sync, Permissions: they fill in once their data is
   * read): kept out of sight, looked through as it fills, and shown when something in it matches.
   * Looked through at once, it had no group and was dropped, so nothing on it was ever found.
   */
  function later(section, label, say) {
    section.hidden = true;
    const look = () => {
      if (!section.querySelector(".as-group")) return;
      if (!found(section, label, say)) section.hidden = true;
      say();
    };
    const watch = new MutationObserver(look);
    watch.observe(section, { childList: true, subtree: true });
    watches.push(watch);
    return section;
  }

  /**
   * A group whose rows come later (Widget data: its list and Clean up show "Loading…" until
   * the folders are measured): kept out of sight and looked through as they come. Looked through
   * at once, it had no row that matched and was dropped, so nothing in it was ever found. A row
   * is kept or removed as in `found`; a list of rows of its own (a pager) is shown whole once
   * something in it matches, and stays: paging it on is no reason to take it away.
   */
  function fills(g, section, say) {
    const card = g.querySelector(".as-card");
    const has = (n) => [...n.querySelectorAll(".as-label, .as-desc")].some((x) => x.textContent.toLowerCase().includes(query));
    g.hidden = true;
    g.dataset.fills = "1";
    // The lists this search put out of sight, and the ones it found something in.
    const out = new WeakSet(), kept = new WeakSet();
    const look = () => {
      let shown = 0;
      for (const r of [...card.children]) {
        const row = r.matches(".as-row");
        if (kept.has(r) || has(r)) {
          shown++;
          if (!row) kept.add(r);
          if (out.delete(r)) r.hidden = false;
        } else if (row) r.remove();
        else (r.hidden = true), out.add(r);
      }
      if (shown) g.classList.remove("as-shut");
      g.hidden = !shown;
      section.hidden = ![...section.querySelectorAll(".as-group")].some((x) => !x.hidden);
      say();
    };
    const watch = new MutationObserver(look);
    watch.observe(card, { childList: true, subtree: true });
    watches.push(watch);
  }

  /** Search: keeps the rows whose name or description matches, or all rows of a matching group or page. */
  function found(section, pageLabel, say) {
    // A page found by its own name is shown whole, as it is: Sync and Permissions fill in once
    // their data is read, have no group yet to keep, and were never among the results.
    if (pageLabel.toLowerCase().includes(query)) return section;
    const has = (...nodes) => nodes.some((n) => n?.textContent.toLowerCase().includes(query));
    let any = false;
    for (const g of section.querySelectorAll(".as-group")) {
      // One waited for already (`fills`), on a page looked through again as it fills (`later`).
      if (g.dataset.fills) {
        any ||= !g.hidden;
        continue;
      }
      const whole = pageLabel.toLowerCase().includes(query) || has(g.querySelector("h4"), g.querySelector(".as-hint"));
      const filling = !whole && !!g.querySelector(".as-card > .as-empty");
      let shown = 0;
      // Removed rather than hidden, so the dividers between the remaining rows stay right.
      for (const r of g.querySelectorAll(".as-card > .as-row")) {
        if (whole || has(...r.querySelectorAll(".as-label, .as-desc"))) shown++;
        else r.remove();
      }
      // A folded group (Backup › Sealed data) opens to show what matched.
      if (shown) (any = true), g.classList.remove("as-shut");
      else if (filling) fills(g, section, say);
      else g.remove();
    }
    for (const hint of section.querySelectorAll(":scope > :is(.as-lead, .as-hint, .tp-pv, .as-page-tabs, .sp-stands, .sp-foot)")) hint.remove();
    // A part's name stays only over a group of it that is left.
    for (const part of section.querySelectorAll(":scope > .as-part")) {
      let n = part.nextElementSibling;
      while (n && !n.matches(".as-part, .as-group:not([hidden])")) n = n.nextElementSibling;
      if (!n?.matches(".as-group")) part.remove();
    }
    // With a group still to fill and nothing found yet, the page stays, out of sight (`fills`).
    if (!any && !section.querySelector(".as-group")) return null;
    section.hidden = !any;
    return section;
  }

  function dirty() {
    const n = ops().length + (slots.some(petKeysPending) ? 1 : 0);
    btnSave.disabled = !n;
    btnCancel.textContent = n ? t("Cancel") : t("Close");
    // What waits for Save is on the Preferences pages; the others change things at once, and
    // the footer says so there rather than speak of a Save they have nothing for.
    status.textContent = n ? t("Unsaved changes")
      : query || !AT_ONCE.has(page) ? t("Colors, transparency, tray and pills preview right away. Nothing is written to glyx.yml until you Save.")
        : page === "plugins" && Object.values(s.plugins || {}).some((m) => m.contributes?.services?.length) ? t("A service on this page is saved with its own Apply button.")
          : t("What you change on this page is saved at once, without Save.");
    status.classList.toggle("as-dirty", !!n);
  }

  function preview() {
    env.previewTheme({ theme: draft.theme, window: { opacity: draft.window.opacity, backdrop: draft.window.backdrop, frames: draft.window.frames || "fade", desktop: draft.window.desktop } });
  }

  function general() {
    autostartBox.onchange = async () => {
      autostartBox.disabled = true;
      try {
        autostart = await env.invoke("app_autostart", { enable: autostartBox.checked });
      } catch (e) {
        env.notify(e?.message || String(e));
      }
      autostartBox.checked = !!autostart;
      autostartBox.disabled = false;
    };
    return [
      group(t("Window"), null,
        item(t("Mode"), ...seg([
          ["normal", t("Window"), t("A regular window with a title bar.")],
          ["top", t("Always on top"), t("A regular window that stays above other apps, even when you click elsewhere.")],
          ["widget", t("Desktop widget"), t("Frameless and kept below other windows, like part of the desktop.")],
          ["tray", t("Tray popup"), t("Opens from the tray icon and hides when you click elsewhere.")],
        ], draft.window.mode, (v) => { draft.window.mode = v; }))),
      group(t("Startup"), null,
        item(t("Start with Windows"), t("It belongs to this computer, so it is not stored in glyx.yml."), autostartBox, { now: true }),
        item(t("Reopen mini app windows"), t("When Glyx starts, mini apps that were open in their own windows open again where they were."), reopenBox(), { now: true })),
    ];
  }

  /** The switch of screen.rs screen_reopen, on this computer like Start with Windows. */
  function reopenBox() {
    const box = h("input", { type: "checkbox", class: "f-switch", disabled: true });
    env.invoke("screen_reopen", {}).then((on) => ((box.checked = on), (box.disabled = false)), () => {});
    // The switch moves at once; if the change fails it goes back to what is still in force.
    box.onchange = () => env.invoke("screen_reopen", { enable: box.checked }).catch((e) => ((box.checked = !box.checked), env.notify(e?.message || String(e))));
    return box;
  }

  function appearance() {
    const accent = draft.theme.accent?.toLowerCase();
    const custom = !!accent && !ACCENTS.includes(accent);
    const picker = h("input", { type: "color", "aria-label": t("Custom accent color") });
    picker.value = custom && /^#[0-9a-f]{6}$/.test(accent) ? accent : "#7aa2f7";
    picker.oninput = () => { draft.theme.accent = picker.value; preview(); };
    picker.onchange = () => build();
    const swatch = (value, title) => h("button", {
      type: "button", class: `as-swatch${value ? "" : " auto"}`, role: "radio", title, "aria-label": title,
      "aria-checked": String((accent ?? null) === value), style: value && isColor(value) ? `--c:${value}` : null,
      onclick: () => { if (value) draft.theme.accent = value; else delete draft.theme.accent; build(); preview(); },
    });
    const accents = h("div", { class: "as-swatches", role: "radiogroup" }, swatch(null, t("Skin default")), ...ACCENTS.map((c) => swatch(c, c)),
      h("label", { class: "as-swatch pick", title: t("Custom color"), "aria-checked": String(custom), style: custom && isColor(accent) ? `--c:${accent}` : null }, picker));
    // The picture behind the dashboard (docs/themes.md §6): this computer's, so it applies at once
    // and is not in glyx.yml; its colours are offered as accents, which are saved as any other.
    const wall = env.wallpaper();
    const busy = (b, run) => async () => {
      b.disabled = true;
      try {
        env.wallpaper(await run());
      } catch (e) {
        env.notify(e?.message || String(e));
      }
      b.disabled = false;
      build();
    };
    const choose = h("button", { type: "button", class: "btn" }, wall ? t("Change…") : t("Choose…"));
    choose.onclick = busy(choose, async () => (await env.invoke("wallpaper_pick")) ?? env.wallpaper());
    const remove = h("button", { type: "button", class: "btn", hidden: !wall }, t("Remove"));
    remove.onclick = busy(remove, async () => { await env.invoke("wallpaper_clear"); return null; });
    const wallBox = h("div", { class: "as-wall" },
      wall ? h("span", { class: "as-wall-pv", style: `background-image:url("${wall.url}")`, title: wall.name || "" }) : "", choose, remove);
    const fromWall = h("div", { class: "as-swatches", role: "radiogroup", "aria-label": t("Accent colors from the wallpaper") });
    if (wall && wallColors.url === wall.url) fromWall.append(...wallColors.list.map((c) => swatch(c, c)));
    else if (wall) loadImage(wall.url).then((img) => { wallColors = { url: wall.url, list: [...new Set(palette(img).map(accentOf))] }; build(); }).catch(() => {});
    // The skin (docs/themes.md §4); the default one is left out of glyx.yml. Another skin
    // brings its own accent, so the app's goes back to the theme default; it can be picked again.
    const skin = skinOf(draft.theme.skin || DEFAULT_SKIN);
    const pickSkin = (k) => {
      if (k.id === skin.id) return;
      if (k.id === DEFAULT_SKIN) delete draft.theme.skin;
      else draft.theme.skin = k.id;
      delete draft.theme.accent;
      // A skin made to be seen through (Liquid Glass) makes a solid window see-through, with
      // Windows' blur behind; leaving it puts the window back as it was, unless changed since.
      const w = draft.window, was = skin.window;
      if (was && w.opacity === was.opacity && w.backdrop === was.backdrop) {
        const back = base.window.opacity === was.opacity && base.window.backdrop === was.backdrop ? { opacity: 1, backdrop: "auto" } : base.window;
        w.opacity = back.opacity;
        w.backdrop = back.backdrop;
      }
      if (k.window && w.opacity >= 0.99) {
        w.opacity = k.window.opacity;
        w.backdrop = k.window.backdrop;
      }
      build();
      preview();
      // The skin menu is a popup on document.body, outside the panel, so its click never reaches
      // the delegated dirty() on `el`; Save is caught up by hand (otherwise it stays disabled).
      dirty();
    };
    const skins = skinPicker(skin, pickSkin);
    const [schemeNote, schemes] = seg([
      ["dark", t("Dark")],
      ["light", t("Light")],
      ["system", t("Same as Windows"), t("Dark or light as Windows is set for apps.")],
      ["time", t("By time of day"), t("Light from dawn to the end of the afternoon, dark from dusk.")],
    ], draft.theme.preset, (v) => { draft.theme.preset = v; preview(); });
    const single = skin.schemes.length < 2;
    // A skin with one scheme shows that one, whatever the preset says.
    const values = ["dark", "light", "system", "time"];
    for (const [i, b] of [...schemes.children].entries()) {
      b.disabled = single;
      if (single) b.setAttribute("aria-checked", String(values[i] === skin.schemes[0]));
    }
    const see = transparencyGroup({ win: draft.window, wall, preview, group, item, seg, slider });
    // This page's own skin (right-click its tab) masks the app skin once Settings is saved, though
    // the preview above shows the app's. Say so where it is picked, and offer to clear it.
    const pg = env.currentPage?.() || { name: "", skin: null };
    const pageSkinNote = h("div", { class: "as-row" },
      h("div", { class: "as-text" },
        h("div", { class: "as-label" }, t("This page has its own skin")),
        h("div", { class: "as-desc" }, t("“{page}” shows the {skin} skin, set for this page, so the app skin above won’t appear here. Pages without their own skin follow it.", { page: pg.name, skin: skinOf(pg.skin || DEFAULT_SKIN).name }))),
      h("div", { class: "as-ctl" }, h("button", { class: "btn small", onclick: async () => { await env.clearPageSkin(); build(); } }, t("Use the app skin here"))));
    return [
      group(t("Colors"), null,
        item(t("Skin"), skin.description, skins),
        ...(pg.skin ? [pageSkinNote] : []),
        item(t("Light or dark"), !single ? schemeNote : skin.schemes[0] === "dark" ? t("{skin} has only a dark look.", { skin: skin.name }) : t("{skin} has only a light look.", { skin: skin.name }), schemes),
        item(t("Motion"), ...seg([
          ["full", t("Full"), t("Stars drift, bubbles rise, lanterns swing behind the dashboard. They stop while Glyx is hidden.")],
          ["reduced", t("Still"), t("The skin's scene behind the dashboard stays, without moving.")],
          ["off", t("Off"), t("No scene behind the dashboard; only the skin's colors and card frames.")],
        ], draft.theme.motion || "full", (v) => { if (v === "full") delete draft.theme.motion; else draft.theme.motion = v; preview(); })),
        item(t("Accent color"), t("Buttons, highlights and charts. Each widget can still set its own."), accents),
        item(t("Wallpaper"), h("div", {}, h("div", { class: "as-desc" }, t("A picture behind the dashboard while the window is solid. It belongs to this computer, so it is not stored in glyx.yml.")), see.wallNote), wallBox, { now: true }),
        ...(wall && wallColors.url === wall.url && wallColors.list.length ? [item(t("Accent from wallpaper"), t("Colors of the picture, made bright enough for buttons and charts."), fromWall)] : [])),
      see.group,
    ];
  }

  /** Shows the draft tray and pills for real, without saving; `close` puts the saved ones back. */
  function previewLabel() {
    labelPreviewed = true;
    const label = { tray: draft.label.tray ?? null, pills: draft.label.pills, overlay: draft.label.overlay };
    return env.invoke("settings_preview_label", { label })
      // Widgets that just got a pill or the tray send their label on refresh.
      .then((added) => added.forEach((id) => env.refreshWidget?.(id)))
      .catch((e) => env.notify(e?.message || String(e)));
  }

  /** A button that closes Settings and opens the gallery on `tab` (gallery.js TABS). */
  function browse(tab, label = t("Browse")) {
    // Settings closes first: using a template or adding a widget reloads glyx.yml under this draft.
    return h("button", { class: "btn small", onclick: () => {
      cancel();
      dispatchEvent(new CustomEvent("glyx:gallery", { detail: { tab } }));
    } }, label);
  }

  function gallery() {
    return [
      group(t("From glyx.org"), t("Glyx shows what changes before anything is applied. The gallery also imports a template or widget saved as a file. Its ready-made widgets are in Add widget, with yours."),
        item(t("Templates"), t("Ready-made pages. Adding one puts its pages beside yours; its skin only if you ask."), browse("templates")),
        item(t("Widgets"), t("New kinds of widgets to install."), browse("sources")),
        item(t("Mini apps"), t("Apps with a screen of their own, most with a card too."), browse("apps")),
        item(t("Pets"), t("A pet or an assistant beside your dashboard."), browse("pets")),
        item(t("Services & commands"), t("Services that run in the background and commands for the palette, with no card."), browse("plugins")),
        item(t("Skins"), t("The look of the whole window."), browse("themes"))),
      group(t("Catalogs"), t("Other catalogs show their templates and widgets in the gallery beside glyx.org's. Someone else runs each one: Glyx still asks before anything is installed, but add only catalogs of people you trust. Saved on this computer at once."),
        ...catalogRows()),
    ];
  }

  /** Settings › Gallery › Catalogs (docs/catalogs.md §7): glyx.org, then each one added here. */
  function catalogRows() {
    if (!catalogs) {
      loadCatalogs();
      return [h("div", { class: "as-row as-empty" }, t("Loading…"))];
    }
    const stateOf = (c) => {
      const read = catalogState[c.url];
      if (read?.error) return t("Cannot read it: {error}", { error: read.error });
      if (c.signed && read?.verified && !read.verified.ok) return t("Signed, but {why}: what it lists installs as unverified.", { why: read.verified.why });
      return c.signed ? t("Signed: what it lists installs as verified.") : t("Not signed: what it lists installs as unverified.");
    };
    const rows = [item("glyx.org", t("Official · signed by Glyx. Always in the gallery."), h("span", {}, ""))];
    for (const c of catalogs) {
      const remove = h("button", { class: "btn small danger", title: t("Remove {name}", { name: c.name }) }, t("Remove"));
      remove.onclick = async () => {
        if (!(await ask(t("Remove the {name} catalog from the gallery? What you installed from it stays.", c), [[t("Remove"), "danger", true], [t("Cancel"), "", false]]))) return;
        try {
          await env.invoke("catalog_remove", { url: c.url });
        } catch (err) {
          env.notify(err?.message || String(err));
        }
        await loadCatalogs();
      };
      rows.push(item(c.name, h("div", { class: "as-desc" }, h("div", { class: "as-url" }, c.url), stateOf(c)), remove));
    }
    const add = h("button", { class: "btn small", disabled: catalogs.length >= 8, title: catalogs.length >= 8 ? t("At most 8 other catalogs") : "" }, t("Add catalog…"));
    add.onclick = () => addCatalog();
    rows.push(item(t("Add a catalog"), t("The address of its catalog.json, from whoever publishes it."), add));
    return rows;
  }

  async function loadCatalogs() {
    try {
      catalogs = await env.invoke("catalog_list");
    } catch {
      catalogs = [];
    }
    if (page === "gallery" || query) build();
    // How each read, best effort: the gallery's merged catalog says.
    try {
      resetCatalog();
      const all = await loadCatalog();
      catalogState = Object.fromEntries((all.catalogs || []).map((c) => [c.url, c]));
    } catch (err) {
      catalogState = Object.fromEntries(catalogs.map((c) => [c.url, { error: err?.message || String(err) }]));
    }
    if (el.isConnected && (page === "gallery" || query)) build();
  }

  function addCatalog() {
    const url = h("input", { class: "f-input", type: "url", placeholder: "https://example.com/glyx/catalog.json", "aria-label": t("Catalog address"), spellcheck: "false" });
    const key = h("textarea", { class: "f-input", rows: 3, placeholder: t("Its public key: RW…, or the base64 that tauri signer generate prints"), "aria-label": t("Public key"), spellcheck: "false" });
    const signedBox = h("input", { type: "checkbox", class: "f-switch", "aria-label": t("Signed catalog") });
    const keyRow = h("div", { class: "as-merge", hidden: true }, key,
      h("p", { class: "d-note" }, t("Its publisher signs catalog.json (catalog.json.sig beside it) with this key. Glyx then checks every read, and what it lists installs as verified.")));
    signedBox.onchange = () => (keyRow.hidden = !signedBox.checked);
    const note = h("p", { class: "d-note warn", role: "alert", hidden: true });
    modal(t("Add a catalog"), (body, close) => {
      const go = h("button", { class: "btn primary" }, t("Add"));
      go.onclick = async () => {
        if (!url.value.trim()) return url.focus();
        if (signedBox.checked && !key.value.trim()) {
          note.textContent = t("Paste the public key its publisher gives, or turn off Signed catalog.");
          note.hidden = false;
          return key.focus();
        }
        go.disabled = true;
        note.hidden = true;
        go.textContent = t("Checking…");
        try {
          await env.invoke("catalog_add", { url: url.value.trim(), pubkey: signedBox.checked ? key.value.trim() : null });
          close();
          await loadCatalogs();
        } catch (err) {
          note.textContent = err?.message || String(err);
          note.hidden = false;
          go.disabled = false;
          go.textContent = t("Add");
        }
      };
      url.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
      body.append(h("p", { class: "m-text" }, t("Glyx reads the catalog once now to check it, and again whenever the gallery opens.")),
        h("div", { class: "as-merge" }, url, h("label", { class: "as-check" }, signedBox, h("span", {}, t("Signed catalog"))), keyRow, note),
        h("div", { class: "d-actions" }, h("button", { class: "btn", onclick: close }, t("Cancel")), go));
    });
    url.focus();
  }

  function about() {
    autoUpdateBox.onchange = async () => {
      autoUpdateBox.disabled = true;
      try {
        autoUpdateBox.checked = await env.invoke("update_auto_check", { enable: autoUpdateBox.checked });
      } catch (e) {
        autoUpdateBox.checked = !autoUpdateBox.checked; // not changed: back to what is still in force
        env.notify(e?.message || String(e));
      }
      autoUpdateBox.disabled = false;
    };
    const plugins = Object.values(s.plugins).map((m) => `${m.name} ${m.version}`).sort((a, b) => a.localeCompare(b));
    // The names fold away under their count: fifty of them in a row were a wall of text.
    const installed = plugins.length
      ? h("details", { class: "as-more" }, h("summary", {}, t("{n} widgets and plugins", { n: plugins.length })), h("div", { class: "as-desc" }, plugins.join(", ")))
      : t("Nothing installed.");
    return [
      group(t("Updates"), null, updateBox, pluginUpdateBox,
        item(t("Check automatically"), t("Glyx, and the widgets and mini apps you installed: when Glyx starts and every few hours. Nothing is installed until you click Update."), autoUpdateBox, { now: true })),
      group(t("About"), null,
        item(t("Config file"), h("div", { class: "as-desc" }, h("code", { class: "as-path" }, s.path)), h("span", { class: "as-value" }, s.format.toUpperCase())),
        item(t("Installed"), installed),
        // glyx.org/feedback/ in the browser (feedback.rs): an anonymous form, email or GitHub.
        item(t("Feedback"), t("A bug, an idea or a question. No account needed, and you can stay anonymous."),
          h("button", { class: "btn small", onclick: () => env.invoke("feedback_open").catch((e) => env.notify(e?.message || String(e))) }, t("Send feedback")))),
      developerGroup({ env, group, item, cancel: () => cancel() }),
    ];
  }

  function renderUpdate(u) {
    autoUpdateBox.checked = u.autoCheck;
    autoUpdateBox.disabled = false;
    const busy = ["checking", "downloading", "installing"].includes(u.state);
    const btn = (label, cls, fn) => h("button", { class: `btn small ${cls}`, disabled: busy, onclick: fn }, label);
    const pct = u.total ? `${Math.round((u.downloaded / u.total) * 100)}%` : `${Math.ceil(u.downloaded / 1024)} KB`;
    const line = {
      checking: t("Checking for updates…"),
      available: t("Glyx {version} is available", u),
      downloading: t("Downloading Glyx {version}… {pct}", { version: u.version, pct }),
      installing: t("Installing. Glyx will close and start again."),
      // A version is still known when the install failed, not when the check did.
      error: u.version ? t("Could not update: {error}", u) : t("Could not check for updates: {error}", { error: updateErrorText(u.error) }),
    }[u.state] ?? (u.lastCheck ? t("Glyx {current} is up to date", u) : `Glyx ${u.current}`);
    const sub = [u.state === "available" ? t("You have {current}.", u) : "",
      u.lastCheck ? t("Last checked {date}.", { date: new Date(u.lastCheck * 1000).toLocaleString() }) : t("Not checked yet.")].filter(Boolean).join(" ");
    updateBox.className = `as-row as-update${u.state === "error" ? " bad" : ""}`;
    updateBox.replaceChildren(
      h("div", { class: "as-text" }, h("div", { class: "as-label" }, line), h("div", { class: "as-desc" }, sub)),
      h("div", { class: "as-ctl as-btns" },
        u.state === "available" ? btn(t("Update & restart"), "primary", () => install(u.version)) : "",
        // Glyx and the widgets and mini apps installed, both.
        btn(t("Check now"), "", () => {
          env.invoke("update_check").catch((e) => env.notify(e?.message || String(e)));
          env.invoke("plugin_updates_check").catch(() => {});
        })),
      u.state === "available" && u.notes ? notesView(u.notes) : "",
      u.state === "downloading" && u.total ? h("progress", { max: u.total, value: u.downloaded }) : "",
    );
  }

  /** The widgets and mini apps row of About & updates, and the count on its link in the list. */
  function renderPluginUpdates(p) {
    const list = p?.updates || [];
    const link = nav.querySelector('.as-link[data-for="about"]');
    link?.querySelector(".as-badge")?.remove();
    if (list.length) link?.append(h("span", { class: "as-badge", title: t("Updates for widgets and mini apps") }, String(list.length)));
    pluginUpdateBox.hidden = !p?.canInstall;
    if (pluginUpdateBox.hidden) return;
    const line = p.checking && !list.length ? t("Checking widgets and mini apps…")
      : list.length === 1 ? t("1 widget or mini app has an update")
      : list.length ? t("{n} widgets and mini apps have an update", { n: list.length })
      : p.lastCheck ? t("Widgets and mini apps are up to date") : t("Widgets and mini apps");
    const sub = p.lastCheck ? t("From the gallery's catalogs, last checked {date}.", { date: new Date(p.lastCheck * 1000).toLocaleString() }) : t("Not checked yet.");
    // Each installs through the install dialog, as the gallery's Update button does: what it may do is shown first.
    const rows = list.map((u) => {
      const b = h("button", { class: "btn small" }, t("Update"));
      b.onclick = async () => {
        b.disabled = true;
        try {
          await env.invoke("gallery_open", { link: u.link });
        } catch (e) {
          env.notify(t("Cannot open: {error}", { error: e?.message || e }));
        } finally {
          setTimeout(() => (b.disabled = false), 1500);
        }
      };
      const from = u.catalog && u.catalog !== "glyx.org" ? ` · ${t("from {name}", { name: u.catalog })}` : "";
      return h("li", {}, h("span", { class: "as-pu-name" }, u.name), h("span", { class: "as-desc" }, `${u.have} → ${u.version}${from}`), b);
    });
    pluginUpdateBox.replaceChildren(
      h("div", { class: "as-text" }, h("div", { class: "as-label" }, line), h("div", { class: "as-desc" }, sub)),
      rows.length ? h("ul", { class: "as-pu-list" }, ...rows) : "");
  }

  async function install(version) {
    if (!(await ask(t("Install Glyx {version}? Glyx closes, installs the update and starts again.", { version }), [[t("Update & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
    env.invoke("update_install").catch((e) => env.notify(e?.message || String(e)));
  }

  /** Label sources the dashboard offers: every widget whose plugin may show labels, per channel. */
  function keyOf(source) {
    if (!source) return undefined;
    const [name, ch = ""] = source.split("#");
    // Written by id, by plugin (the first of it), or by plugin when it is the only one (the key now).
    const hit = sources.find((x) => x.key === source) || sources.find((x) => x.id === name && x.channel === ch)
      || sources.find((x) => x.plugin === name && x.first && x.channel === ch);
    return hit?.key ?? source;
  }

  /** Keeps the source as written (e.g. a plugin id) when the user did not change it. */
  function pickSource(key, was) {
    return keyOf(was) === key ? was : key;
  }

  function sourceOptions(current) {
    const opts = sources.map((x) => [x.key, x.label]);
    const k = keyOf(current);
    if (k && !opts.some(([v]) => v === k)) opts.unshift([k, t("{source} (not on the dashboard)", { source: current })]);
    return opts;
  }

  function ops() {
    const out = [];
    const put = (path, value, was) => {
      if (JSON.stringify(value) === JSON.stringify(was)) return;
      out.push(value === undefined ? { op: "remove", path } : { op: "set", path, value });
    };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (!same(draft.theme, base.theme)) put("/theme", draft.theme, orig.theme);
    if (!same(draft.window, base.window)) put("/window", draft.window, orig.window);
    if (!same(draft.moments, base.moments)) put("/moments", draft.moments.length ? draft.moments : undefined, cfg.moments);
    const label = structuredClone(draft.label);
    if (same(label.overlay, base.label.overlay) && !orig.label.overlay) delete label.overlay;
    if (!label.pills.length && !orig.label.pills) delete label.pills;
    if (label.tray === undefined) delete label.tray;
    if (!same(draft.label, base.label)) put("/label", Object.keys(label).length ? label : undefined, Object.keys(orig.label).length ? orig.label : undefined);
    // Label sources name widgets by id; widgets without an id in the file get theirs written down.
    const named = [label.tray, ...(label.pills || []).map((p) => (typeof p === "string" ? p : p.source))].filter(Boolean);
    for (const src of named) {
      const x = sources.find((y) => y.key === src.split("#")[0] || y.key === src);
      if (x && !x.explicit && !src.startsWith(x.plugin)) out.push({ op: "set", path: `${x.path}/id`, value: x.id });
    }
    return [...out, ...slots.flatMap(petOps)];
  }

  async function save() {
    const list = ops();
    // A key typed alone (the pet's or the assistant's) writes nothing to glyx.yml.
    const keys = () => Promise.all(slots.map(petKeys));
    if (!list.length && slots.some(petKeysPending)) return keys().then(close, (e) => env.notify(e?.message || String(e)));
    if (!list.length) return close();
    // What glyx.yml would refuse, said here, on the page where it can be fixed.
    const bad = draft.moments.find((m) => !m.name?.trim() || minuteOf(m.at) === null);
    const twice = draft.moments.find((m, i) => draft.moments.some((o, j) => j < i && o.at === m.at && [...daysOf(o)].some((d) => daysOf(m).has(d))));
    if (bad || twice) {
      go("moments");
      return env.notify(bad ? t("Every moment needs a name and a time.") : t("Two moments start at {at} on the same day. Change the time of one of them.", twice));
    }
    btnSave.disabled = true;
    // glyx.yml may have changed while Settings was open (the theme button, a widget's drawer,
    // an editor). Those changes are kept; only theme, window and label are written here, and
    // only overwritten after asking. Ids written for label sources need the pages unchanged.
    const retry = async (fresh) => {
      const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      if (list.some((o) => o.path.startsWith("/pages/")) && !same(fresh.config?.pages, s.config?.pages)) {
        env.notify(t("The widgets in glyx.yml changed while Settings was open. Open Settings again to save."));
        return false;
      }
      if (["theme", "window", "label", "moments", "pet", "assistant"].every((k) => same(fresh.config?.[k], s.config?.[k]))) return list;
      const overwrite = await ask(t("Theme, window, label, moment, pet or assistant settings were also changed in glyx.yml while Settings was open. Save yours over them?"),
        [[t("Save mine"), "primary", true], [t("Keep editing"), "", false]]);
      return overwrite ? list : false;
    };
    if (await commit(env, s.rev, list, retry)) {
      await keys().catch((e) => env.notify(e?.message || String(e)));
      close();
      env.previewTheme(null);
    }
    btnSave.disabled = false;
  }

  function cancel() {
    env.previewTheme(null);
    close();
  }

  function close() {
    open = null;
    // After a save the reload already shows the new file; this only matters for Cancel.
    if (labelPreviewed) env.invoke("settings_preview_label", { label: null }).catch(() => {});
    el.remove();
    for (const u of [unlisten, unlistenPlugins, unlistenConfig]) u.then((off) => off());
  }

  return { cancel, show };
}

// 24×24 line icons for the section list, drawn in currentColor.
const ICONS = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  general: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  appearance: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" stroke="none"/>',
  moments: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.6 1.6M9.5 2.5h5"/>',
  tray: '<rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M14.5 17h.01M17.5 17h.01M9 3.5v6.5M6 7l3 3 3-3"/>',
  pills: '<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M8 12h.01M11.5 12H17"/>',
  plugins: '<path d="M9 3v4M15 3v4"/><rect x="6" y="7" width="12" height="6" rx="2"/><path d="M12 13v3a3 3 0 0 1-3 3H8"/>',
  assistant: '<path d="M12 3.5c.5 4.1 2.6 7.4 8.5 8.5-5.9 1.1-8 4.4-8.5 8.5-.5-4.1-2.6-7.4-8.5-8.5 5.9-1.1 8-4.4 8.5-8.5Z"/>',
  pet: '<circle cx="8" cy="9" r="1.6"/><circle cx="16" cy="9" r="1.6"/><circle cx="5" cy="14" r="1.6"/><circle cx="19" cy="14" r="1.6"/><path d="M12 13c-2.5 0-4.5 2.6-4.5 4.5 0 1.4 1.2 2 2.4 1.7 1.4-.3 2.8-.3 4.2 0 1.2.3 2.4-.3 2.4-1.7 0-1.9-2-4.5-4.5-4.5z"/>',
  gallery: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><path d="M17 13.5v7M13.5 17h7"/>',
  diagnostics: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  backups: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4M12 8v4l3 2"/>',
  data: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>',
  keys: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>',
  media: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
  clipboard: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9z"/>',
  commands: '<path d="m5 8 4 4-4 4M11 16h8"/>',
  access: '<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
  lan: '<rect x="3" y="4" width="8" height="6" rx="1.5"/><rect x="13" y="14" width="8" height="6" rx="1.5"/><path d="M7 10v3a2 2 0 0 0 2 2h4M17 14v-3a2 2 0 0 0-2-2h-4"/>',
  sync: '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5"/>',
  about: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>',
};

/** The icon of a page of App settings, drawn from ICONS (not the sprite of dom.js `icon`). */
function pageIcon(name) {
  const span = h("span", { class: "as-ico", "aria-hidden": "true" });
  // Static markup from ICONS only, never user text.
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ""}</svg>`;
  return span;
}

/** A titled card of rows; `title` and `note` may be null. */
/** A skin's icon: its glyph in its accent on its background (themes/index.js `icon`, `swatches`). */
function skinIcon(k) {
  return h("span", { class: "as-skin-ico", "aria-hidden": "true", style: `--fg:${k.swatches[0]};--bg:${k.swatches[2]}` }, k.icon);
}

/**
 * The skin picker: a button with the skin chosen, opening a grid of every skin with its icon.
 * Arrow keys move, Enter or Space picks, Escape closes. `pick(skin)` takes the choice.
 */
let closeSkinMenu = null;
function skinPicker(skin, pick) {
  // Settings drew its page again: the menu of the button that was is closed.
  closeSkinMenu?.(false);
  const button = h("button", { type: "button", class: "as-skin-pick", "aria-haspopup": "listbox", "aria-expanded": "false" },
    skinIcon(skin), h("span", { class: "as-skin-name" }, skin.name), h("span", { class: "as-skin-caret", "aria-hidden": "true" }, "▾"));
  let menu = null;
  let watch = 0;
  const close = (focus = true) => {
    if (!menu) return;
    menu.remove();
    menu = null;
    closeSkinMenu = null;
    clearInterval(watch);
    button.setAttribute("aria-expanded", "false");
    removeEventListener("pointerdown", away, true);
    if (focus && button.isConnected) button.focus();
  };
  const away = (e) => {
    if (!menu?.contains(e.target) && !button.contains(e.target)) close(false);
  };
  const open = () => {
    const opts = SKINS.map((k) => h("button", {
      type: "button", class: "as-skin-opt", role: "option", "aria-selected": String(k.id === skin.id), title: k.description,
      onclick: () => { close(); if (k.id !== skin.id) pick(k); },
    }, skinIcon(k), h("span", { class: "as-skin-opt-text" }, h("b", {}, k.name), h("small", {}, k.schemes.length > 1 ? t("Dark and light") : k.schemes[0] === "dark" ? t("Dark") : t("Light")))));
    menu = h("div", { class: "as-skin-menu", role: "listbox", "aria-label": t("Skin") }, ...opts);
    menu.onkeydown = (e) => {
      const i = opts.indexOf(document.activeElement), cols = 3;
      const go = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      if (go) {
        e.preventDefault();
        opts[Math.max(0, Math.min(opts.length - 1, i + go))]?.focus();
      } else if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.body.append(menu);
    // Under the button, inside the window; above it when there is no room below.
    const r = button.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
    const top = r.bottom + 6 + mh > innerHeight - 8 ? Math.max(8, r.top - 6 - mh) : r.bottom + 6;
    Object.assign(menu.style, { left: `${Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw))}px`, top: `${top}px` });
    button.setAttribute("aria-expanded", "true");
    closeSkinMenu = close;
    // Settings closed under it.
    watch = setInterval(() => button.isConnected || close(false), 400);
    (opts.find((o) => o.getAttribute("aria-selected") === "true") || opts[0]).focus();
    setTimeout(() => addEventListener("pointerdown", away, true));
  };
  button.onclick = () => (menu ? close() : open());
  button.onkeydown = (e) => {
    if (e.key === "ArrowDown" && !menu) {
      e.preventDefault();
      open();
    }
  };
  return button;
}

function group(title, note, ...rows) {
  return h("div", { class: "as-group" }, title ? h("h4", {}, title) : "", note ? h("p", { class: "as-hint" }, note) : "",
    h("div", { class: "as-card" }, ...rows));
}

/**
 * One setting: name and description on the left, its control on the right. `note` may be a node
 * that changes. `now`: it applies as it is changed, not with Save, and says so by its name.
 */
function item(label, note, control = "", { now = false } = {}) {
  const named = control.matches?.("input, select, [role=radiogroup]") ? control : control.querySelector?.("input, select");
  if (named && !named.hasAttribute("aria-label")) named.setAttribute("aria-label", label);
  const tag = now ? h("span", { class: "as-now", title: t("Changed at once, without Save") }, t("Applies now")) : "";
  return h("div", { class: "as-row" },
    h("div", { class: "as-text" }, h("div", { class: "as-label" }, label, tag), typeof note === "string" ? h("div", { class: "as-desc" }, note) : note ?? ""),
    h("div", { class: "as-ctl" }, control));
}

/**
 * Segmented choice. Returns [note, control]: when options are [value, label, description], the
 * note describes the chosen one, so `item(name, ...seg(...))` shows it under the name.
 */
function seg(options, value, change) {
  const box = h("div", { class: "f-seg", role: "radiogroup" });
  // Every description is laid out in one cell and only the chosen one shown, so the row is as
  // tall as the longest and does not jump when a choice with a shorter one is picked.
  const note = options.some((o) => o[2]) ? h("div", { class: "as-desc as-desc-stack" }, ...options.map((o) => h("span", { "data-v": o[0] }, o[2] ?? ""))) : null;
  const describe = (v) => { if (note) for (const s of note.children) s.classList.toggle("on", s.dataset.v === String(v)); };
  for (const [v, label] of options) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value) }, label);
    b.onclick = () => {
      for (const x of box.children) x.setAttribute("aria-checked", String(x === b));
      describe(v);
      change(v);
    };
    box.append(b);
  }
  describe(value);
  return [note, box];
}

function select(options, value, change) {
  const el = h("select", { class: "f-input" }, ...options.map(([v, label]) => h("option", { value: v }, label)));
  el.value = value ?? "";
  el.onchange = () => change(el.value);
  return el;
}

function slider(min, max, value, unit, change) {
  const out = h("output", {}, `${value}${unit}`);
  const el = h("input", { type: "range", class: "f-range", min, max, value });
  el.oninput = () => { out.textContent = `${el.value}${unit}`; change(Number(el.value)); };
  return h("div", { class: "f-unit" }, el, out);
}

function toggle(value, change) {
  const el = h("input", { type: "checkbox", class: "f-switch" });
  el.checked = !!value;
  el.onchange = () => change(el.checked);
  return el;
}

