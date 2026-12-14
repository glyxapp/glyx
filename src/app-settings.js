// App settings (docs/settings.md §7.2): general, appearance, moments, tray icon and pills,
// diagnostics, backups, updates and about. Edits the app-level parts of glyx.yml (theme, window,
// label, moments); theme and
// transparency are previewed on the dashboard, everything is saved together with one Save.

import { ACCENTS, labelSources } from "./settings.js";
import { text } from "./text.js";
import { petPage, assistantPage, petOps, petKeys, petKeysPending } from "./pet-settings.js";
import { pluginsPage } from "./plugins-settings.js";
import { permissionSections } from "./access-settings.js";
import { dataBackups as dataBackupList, dataHealth } from "./data-backups.js";
import { dataSeals } from "./data-seals.js";
import { syncPage } from "./sync-settings.js";
import { SKINS, DEFAULT_SKIN, skinOf } from "./themes/index.js";
import { sortMoments, minuteOf, daysOf } from "./moments.js";
import { momentsPage } from "./moments-settings.js";
import { trayPage, pillsPage } from "./tray-settings.js";
import { transparencyGroup } from "./transparency-settings.js";
import { palette, accentOf, loadImage } from "./themes/wallpaper.js";
import { read, readHead, commit, takenIds, restoreWidget, blockedPage } from "./config.js";
import { ask, modal } from "./dialog.js";
import { loadCatalog, resetCatalog } from "./gallery.js";
import { h, trapFocus } from "./dom.js";
import { t } from "./i18n.js";
import { updateErrorText } from "./status-text.js";
// A table from Settings › Data (docs/data-tables.md §9): its module loads when one is opened.
const openTable = (env, x, e, title) => import("./table-editor.js").then((m) => m.openTable(env, { plugin: x.plugin, key: e.storageKey, title }));

const OVERLAY = { corner: "bottom-right", opacity: 0.92, hideFullscreen: true, hideFromCapture: false, detail: "full" };
// Pill detail levels of older files: `notes` maps onto label.overlay.detail (tray-settings.js).
const FROM_NOTES = { show: "full", hide: "compact", hover: "hover" };
let open = null;
// The Downloaded packs group's listener of glyx-packs (packs()).
let packsListener = null;

/**
 * @param {{ invoke: Function, listen: Function, notify(m: string): void,
 *   previewTheme(d: object | null): void, openWidget(id: string): void,
 *   currentPage(): { name: string, skin: string | null }, clearPageSkin(): Promise<void>,
 *   wallpaper(w?: { url: string, name: string | null } | null): { url: string, name: string | null } | null }} env
 */
export async function openAppSettings(env, at = null) {
  if (open) return at && open.show(at);
  const s = await read(env);
  if (!s) return;
  if (s.parseError) return env.notify(t("glyx.yml has an error, fix it in the file first:\n{error}", { error: s.parseError }));
  open = panel(s, env, at);
}

/**
 * `at`: where to open, { page, plugin }: a page of the list, and on Data & backups the row of a
 * plugin's data, opened and scrolled to (a card's "Open Settings › Data & backups", its store full).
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
    d.window.opacity ??= 0.95;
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
  // The plugins (and "@trash") opened in Widget data, kept across build().
  const shownData = new Set();
  // The plugin whose row the list scrolls to once storage_info has answered (show).
  let focusData = null;
  // Settings › Pet and › Assistant (pet-settings.js): each its draft and the keys typed in, until Save.
  const petCtx = { s, env, build: () => build(), group, item, draft: null, secrets: {}, openGallery: (tab) => (cancel(), dispatchEvent(new CustomEvent("glyx:gallery", { detail: { tab } }))) };
  const assistantCtx = { s, env, build: () => build(), group, item, draft: null, secrets: {} };
  const slots = [petCtx, assistantCtx];
  // Settings › Tray icon and Pills (tray-settings.js).
  const labelCtx = { draft, orig, sources, build: () => build(), previewLabel: () => previewLabel(), keyOf, pickSource, sourceOptions,
    invoke: (cmd, args) => env.invoke(cmd, args), group, item, seg, select, slider, toggle };
  const pluginsCtx = { s, env, build: () => build(), group, item, browse: (tab, label) => browse(tab, label), draft: null, secrets: {} };
  // Settings › Permissions › By plugin (access-settings.js): the plugin it shows.
  const accessPick = { id: null };
  // Settings › Gallery › Catalogs: the ones added here (catalog_list), once read, and how each read.
  let catalogs = null;
  let catalogState = {};

  const root = document.getElementById("win");
  // [id, label, page, nav group]
  const sections = [
    ["general", t("General"), general, t("Preferences")],
    ["appearance", t("Appearance"), appearance, t("Preferences")],
    ["moments", t("Moments"), () => momentsPage({ draft, cfg, build, group, select }), t("Preferences")],
    ["tray", t("Tray icon"), () => trayPage(labelCtx), t("Preferences")],
    ["pills", t("Pills"), () => pillsPage(labelCtx), t("Preferences")],
    ["pet", t("Pet"), () => petPage(petCtx), t("Preferences")],
    ["assistant", t("Assistant"), () => assistantPage(assistantCtx), t("Preferences")],
    ["plugins", t("Plugins"), () => pluginsPage(pluginsCtx), t("Preferences")],
    ...permissionSections({ s, env, group, item, pick: accessPick, go: (id) => go(id) }),
    ["gallery", t("Gallery"), gallery, t("Get more")],
    ["diagnostics", t("Diagnostics"), diagnostics, t("Maintenance")],
    ["data", t("Data & backups"), data, t("Maintenance")],
    ["sync", t("Sync"), () => syncPage({ env, group, item }), t("Maintenance")],
    ["about", t("About & updates"), about, t("Maintenance")],
  ];
  let page = sections[0][0];
  let query = "";
  const content = h("div", { class: "as-content" });
  const search = h("input", { type: "search", placeholder: t("Search"), "aria-label": t("Search settings"), spellcheck: "false" });
  search.oninput = () => {
    query = search.value.trim().toLowerCase();
    for (const b of links()) b.toggleAttribute("aria-current", !query && b.dataset.for === page);
    build();
    content.scrollTop = 0;
  };
  const navItems = [h("label", { class: "as-search" }, pageIcon("search"), search)];
  for (const [id, label, , group] of sections) {
    if (!navItems.some((n) => n.dataset?.cap === group)) navItems.push(h("div", { class: "as-cap", "data-cap": group }, group));
    navItems.push(h("button", { class: "as-link", "data-for": id, onclick: () => go(id) }, pageIcon(id), h("span", {}, label),
      id === "diagnostics" && issueCount() ? h("span", { class: `as-badge${s.issues?.error ? " bad" : ""}` }, String(issueCount())) : "",
      id === "sync" ? h("span", { class: "as-badge as-preview" }, t("Preview")) : ""));
  }
  const nav = h("nav", { class: "as-nav", "aria-label": t("Settings sections") }, ...navItems);
  const links = () => nav.querySelectorAll(".as-link");
  const btnSave = h("button", { class: "btn primary", disabled: true, onclick: () => save() }, t("Save"));
  const status = h("span", { class: "d-note" });
  // A dialog centred over the dimmed dashboard; it fills a small window (tray popup) instead.
  const el = h("div", { class: "appset" }, h("div", { class: "as-dialog", role: "dialog", "aria-modal": "true", "aria-label": t("Settings") },
    h("header", { class: "d-head" }, h("div", {}, h("h2", {}, t("Settings"))),
      h("button", { class: "ibtn", title: t("Close (Esc)"), "aria-label": t("Close"), onclick: () => cancel() }, "✕")),
    h("div", { class: "as-main" }, nav, content),
    h("footer", { class: "d-foot" }, status, h("span", { class: "spacer" }),
      h("button", { class: "btn", onclick: () => cancel() }, t("Cancel")), btnSave),
  ));
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector(".modal")) cancel(); });
  trapFocus(el);
  // Every control edits `draft` in its own handler; the footer catches up after any of them.
  for (const ev of ["input", "change", "click"]) el.addEventListener(ev, () => queueMicrotask(dirty));
  go(page);
  dirty();
  root.append(el);
  nav.querySelector(".as-link")?.focus();
  if (at) show(at);
  env.invoke("app_autostart", { enable: null }).then((on) => {
    autostart = on;
    autostartBox.checked = on;
    autostartBox.disabled = false;
  }).catch(() => {});
  env.invoke("update_status").then(renderUpdate).catch(() => {});
  env.invoke("plugin_updates").then(renderPluginUpdates).catch(() => {});

  /** Goes to `at.page`; on Data & backups, opens the row of `at.plugin` once the list is read. */
  function show(at) {
    if (at.page === "access") return go(((accessPick.id = at.plugin ?? accessPick.id), "access"));
    if (at.plugin) {
      shownData.add(at.plugin);
      focusData = at.plugin;
    }
    if (sections.some(([id]) => id === at.page)) go(at.page);
    else if (at.plugin) go("data");
  }

  function go(id) {
    page = id;
    query = search.value = "";
    for (const b of links()) b.toggleAttribute("aria-current", b.dataset.for === id);
    build();
    content.scrollTop = 0;
  }

  function build() {
    const top = content.scrollTop;
    if (query) {
      const hits = sections.map(([id, label, fn]) => found(h("section", { class: "as-page", id: `as-${id}` }, h("h3", { class: "as-title" }, label), ...fn()), label)).filter(Boolean);
      content.replaceChildren(...(hits.length ? hits : [h("p", { class: "as-none" }, t("No settings match “{query}”.", { query: search.value.trim() }))]));
    } else {
      const [, label, fn] = sections.find(([id]) => id === page);
      content.replaceChildren(h("section", { class: "as-page", id: `as-${page}` }, h("h3", { class: "as-title" }, label), ...fn()));
    }
    content.scrollTop = top;
  }

  /** Search: keeps the rows whose name or description matches, or all rows of a matching group or page. */
  function found(section, pageLabel) {
    const has = (...nodes) => nodes.some((n) => n?.textContent.toLowerCase().includes(query));
    let any = false;
    for (const g of section.querySelectorAll(".as-group")) {
      const whole = pageLabel.toLowerCase().includes(query) || has(g.querySelector("h4"), g.querySelector(".as-hint"));
      let shown = 0;
      // Removed rather than hidden, so the dividers between the remaining rows stay right.
      for (const r of g.querySelectorAll(".as-card > .as-row")) {
        if (whole || has(...r.querySelectorAll(".as-label, .as-desc"))) shown++;
        else r.remove();
      }
      if (shown) any = true;
      else g.remove();
    }
    for (const hint of section.querySelectorAll(":scope > :is(.as-hint, .tp-pv)")) hint.remove();
    return any ? section : null;
  }

  function dirty() {
    const n = ops().length + (slots.some(petKeysPending) ? 1 : 0);
    btnSave.disabled = !n;
    status.textContent = n ? t("Unsaved changes") : t("Theme, transparency, tray and pills preview right away. Nothing is written to glyx.yml until you Save.");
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
        item(t("Reopen mini app windows"), t("When Glyx starts, mini apps that were open in their own windows open again where they were."), reopenBox())),
    ];
  }

  /** The switch of screen.rs screen_reopen, on this computer like Start with Windows. */
  function reopenBox() {
    const box = h("input", { type: "checkbox", class: "f-switch", disabled: true });
    env.invoke("screen_reopen", {}).then((on) => ((box.checked = on), (box.disabled = false)), () => {});
    box.onchange = () => env.invoke("screen_reopen", { enable: box.checked }).catch((e) => env.notify(e?.message || String(e)));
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
      "aria-checked": String((accent ?? null) === value), style: value ? `--c:${value}` : null,
      onclick: () => { if (value) draft.theme.accent = value; else delete draft.theme.accent; build(); preview(); },
    });
    const accents = h("div", { class: "as-swatches", role: "radiogroup" }, swatch(null, t("Theme default")), ...ACCENTS.map((c) => swatch(c, c)),
      h("label", { class: "as-swatch pick", title: t("Custom color"), "aria-checked": String(custom), style: custom ? `--c:${accent}` : null }, picker));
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
        item(t("Theme"), !single ? schemeNote : skin.schemes[0] === "dark" ? t("{skin} has only a dark look.", { skin: skin.name }) : t("{skin} has only a light look.", { skin: skin.name }), schemes),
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
        item(t("Templates"), t("Ready-made pages. Adding one puts its pages beside yours; its theme only if you ask."), browse("templates")),
        item(t("Widgets"), t("New kinds of widgets to install."), browse("sources")),
        item(t("Mini apps"), t("Apps with a screen of their own, most with a card too."), browse("apps")),
        item(t("Pets"), t("A pet or an assistant beside your dashboard."), browse("pets")),
        item(t("Plugins"), t("Services that run in the background and commands for the palette, with no card."), browse("plugins")),
        item(t("Themes"), t("Skins for the whole window."), browse("themes"))),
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

  function issueCount() {
    const i = s.issues || {};
    return (i.error ? 1 : 0) + (i.warnings || []).length + Object.keys(i.blocked || {}).length + (s.adopt || []).length;
  }

  function diagnostics() {
    const i = s.issues || {};
    const issue = (kind, title, text, action) => h("div", { class: `as-row as-issue ${kind}` },
      h("div", { class: "as-text" }, title ? h("div", { class: "as-label" }, title) : "", h("div", { class: "as-desc" }, text)),
      action ? h("div", { class: "as-ctl" }, action) : "");
    const rows = [];
    if (i.error) rows.push(issue("bad", t("Config error"), i.error));
    for (const [id, b] of Object.entries(i.blocked || {})) {
      rows.push(issue(b.status === "setup" ? "warn" : "bad", b.title, b.message,
        h("button", { class: "btn small", onclick: () => (blockedPage(id) ? go(blockedPage(id)) : (cancel(), env.openWidget(id))) }, t("Open settings"))));
    }
    for (const w of i.warnings || []) rows.push(issue("warn", null, w));
    // A widget source that had another id takes over its data only once you allow it (docs/widget-data.md §4.7).
    for (const a of s.adopt || []) {
      rows.push(issue("warn", t("{name} wants the data of {from}", a), t("{name} says it used to be {from}, which is not installed. Allow it to copy what {from} kept on this computer?", a),
        h("button", { class: "btn small", onclick: () => adopt(a) }, t("Allow"))));
    }
    const lab = h("button", { class: "btn small", onclick: () => {
      cancel();
      dispatchEvent(new CustomEvent("glyx:lab"));
    } }, t("Open"));
    return [
      group(null, null, ...(rows.length ? rows : [issue("ok", t("No problems found"), t("glyx.yml loads cleanly and every widget can run."))])),
      group(t("For widget makers"), null,
        item(t("Widget lab"), t("A widget at every size it declares, side by side, in a 1282 or 1920 px window, any text size and theme, with live, slow or failing data. Reloads when you come back from your editor."), lab)),
    ];
  }

  /** Lets a widget source copy the data of the id it had before; it starts over with it. */
  async function adopt(a) {
    try {
      const r = await env.invoke("data_adopt", { plugin: a.plugin, from: a.from });
      r.reload.forEach((id) => env.reloadWidget?.(id));
      // What differs from what it already keeps stays in the old file, never lost (§4.7).
      const left = r.left || [], v = { name: a.name, from: a.from, n: r.copied };
      const took = !r.copied ? t("{name} had nothing new to take from {from}.", v) : r.copied === 1 ? t("{name} took 1 part of {from}'s data.", v) : t("{name} took {n} parts of {from}'s data.", v);
      env.notify(left.length ? t("{took} It keeps its own {left}; {from}'s file stays with what differs (data/{from}.json).", { ...v, took, left: left.join(", ") }) : took);
      s.adopt = (s.adopt || []).filter((x) => x !== a);
      const badge = nav.querySelector('[data-for="diagnostics"] .as-badge');
      if (badge && issueCount()) badge.textContent = String(issueCount());
      else badge?.remove();
      build();
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  }

  function data() {
    const loading = () => h("div", { class: "as-row as-empty" }, t("Loading…"));
    const folders = group(t("Folders"), t("Glyx keeps its settings and this computer's data apart, so each can live where you want."), loading());
    const kept = t("What widgets keep on this computer. Your own data stays until you delete it; caches download again when needed."), widgetData = group(t("Widget data"), kept, loading());
    // Says whether the user's data goes into the config backups, once that is known.
    const dataHint = widgetData.querySelector(".as-hint");
    const hintFor = (on) => (dataHint.textContent = on ? t("What widgets keep on this computer. Your own data stays until you delete it, and is backed up with glyx.yml; caches download again when needed.") : kept);
    const cleanup = group(t("Clean up"), t("Frees space Glyx can do without. Nothing here touches glyx.yml."), loading());
    const backups = group(t("Config backups"), t("One is made every time Glyx writes glyx.yml. Restoring replaces glyx.yml, and backs up the current file first."), loading());
    const list = backups.querySelector(".as-card");
    // Read with the list, as storage_info measures every folder first.
    const backupBox = h("input", { type: "checkbox", class: "f-switch", disabled: true });
    const backupRow = item(t("Back up your data with the config"), t("Your tasks, known words and saved stories go into the backups beside glyx.yml, so Restore can bring them back too. The config folder may be synced to other computers; turning this off asks whether to delete the ones already there."), backupBox);
    // This computer's data backups (Clean up), once storage_info has counted them.
    let dataBackups = null;
    env.invoke("data_backup", { on: null }).then((on) => {
      backupBox.checked = on;
      backupBox.disabled = false;
      hintFor(on);
    }).catch(() => {});
    backupBox.onchange = async () => {
      backupBox.disabled = true;
      const want = backupBox.checked;
      backupBox.checked = await env.invoke("data_backup", { on: want }).catch((e) => (env.notify(e?.message || String(e)), !want));
      backupBox.disabled = false;
      hintFor(backupBox.checked);
      // Turning it off stops new ones; the ones made stay in the config folder until deleted.
      const n = dataBackups?.count || 0, v = { n, size: bytes(dataBackups?.size || 0) };
      if (!want && !backupBox.checked && n) {
        clean([dataBackups], `${n === 1 ? t("Also delete the 1 data backup this computer already made ({size})?", v) : t("Also delete the {n} data backups this computer already made ({size})?", v)} ${n === 1
          ? t("It stays in the config folder beside glyx.yml, which may be synced to other computers, until you delete it (Clean up). Without it, Restore cannot bring back this computer's data.") : t("They stay in the config folder beside glyx.yml, which may be synced to other computers, until you delete them (Clean up). Without them, Restore cannot bring back this computer's data.")}`, t("Delete"), t("Keep"));
      }
    };
    // Your data as it was, restored on its own: glyx.yml stays as it is (data-backups.js).
    const dataList = dataBackupList(env, { group, item, loading, rebuild: () => build(), bytes, madeAt, describeChanges, heldRows, waits });
    env.invoke("settings_backups").then((items) => {
      list.replaceChildren(backupRow, ...(items.length ? items.map((b) => item(b.name,
        `${new Date(b.modified * 1000).toLocaleString()} · ${bytes(b.size)}`,
        h("button", { class: "btn small", onclick: () => restore(b.name) }, t("Restore")))) : [h("div", { class: "as-row as-empty" }, t("No backups yet."))]));
    }).catch((e) => list.replaceChildren(backupRow, h("div", { class: "as-row as-empty" }, e?.message || String(e))));
    env.invoke("storage_info").then((info) => {
      folders.querySelector(".as-card").replaceChildren(
        ...readOnlyRows(info),
        folderRow("config", t("Config folder"), info.config, info.defaultDir,
          t("glyx.yml and its backups. In a synced folder (OneDrive, Dropbox) several computers share one setup.")),
        folderRow("data", t("Data folder"), info.data, info.defaultDir,
          t("What widgets store, pill positions and this computer's preferences. Best kept on this computer.")),
        ...oldDataRows(info));
      dataBackups = info.items.find((x) => x.kind === "data-backups") || null;
      widgetData.querySelector(".as-card").replaceChildren(moveRow(), ...dataRows(info));
      cleanup.querySelector(".as-card").replaceChildren(...cleanRows(info.items));
      const row = focusData && widgetData.querySelector(`[data-plugin="${CSS.escape(focusData)}"]`);
      focusData = null;
      if (row) {
        row.scrollIntoView({ block: "start" });
        row.classList.add("as-flash");
        row.querySelector("button")?.focus();
      }
    }).catch((e) => {
      for (const g of [folders, widgetData, cleanup]) g.querySelector(".as-card").replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
    });
    return [
      group(t("Config file"), null,
        item(s.path.split(/[\\/]/).pop(), s.path, h("div", { class: "as-btns" },
          h("button", { class: "btn small", onclick: () => env.invoke("config_open") }, t("Open file")),
          h("button", { class: "btn small", onclick: () => env.invoke("config_folder_open") }, t("Open folder"))))),
      dataHealth(env, { group, item, loading, madeAt }),
      folders,
      widgetData,
      packs(),
      cleanup,
      backups,
      dataList,
      dataSeals(env, { group, item }),
    ];
  }

  /**
   * Downloaded packs (docs/packs.md): data a widget downloads once its options need it, such as
   * the words of a language. A pack a widget uses stays; the others can be removed, or downloaded
   * ahead. Follows the downloads as they go (glyx-packs, from the host's glyx:packs).
   */
  function packs() {
    const g = group(t("Downloaded packs"), t("Data a widget downloads only once you use it, such as the words of a language you learn. A pack a widget uses stays; the others can go, and download again when chosen."), h("div", { class: "as-row as-empty" }, t("Loading…")));
    const card = g.querySelector(".as-card");
    const fill = () => env.invoke("packs_list").then((all) => {
      const rows = [];
      for (const [plugin, l] of Object.entries(all || {})) {
        const here = new Map((l.installed || []).map((i) => [i.id, i]));
        const call = (cmd, id) => env.invoke(cmd, { plugin, id }).then(fill, (e) => env.notify(e?.message || String(e)));
        for (const o of l.offered || []) {
          const i = here.get(o.id);
          here.delete(o.id);
          const note = {
            installed: o.used ? t("{size} on this computer · a widget uses it", { size: bytes(i?.bytes || 0) }) : t("{size} on this computer", { size: bytes(i?.bytes || 0) }),
            update: t("A new version downloads when a widget needs it; the one here is used until then"),
            downloading: t("Downloading {size}…", { size: bytes(o.size) }),
            failed: t("Could not download: {error}", { error: o.error || t("unknown error") }),
            missing: o.used ? t("{size} to download", { size: bytes(o.size) }) : t("{size} to download · no widget needs it", { size: bytes(o.size) }),
          }[o.state] || o.state;
          const btn = o.state === "missing" || o.state === "failed" || o.state === "update"
            ? h("button", { class: "btn small", onclick: () => call("packs_get", o.id) }, o.state === "failed" ? t("Try again") : t("Download"))
            : o.state === "installed" && !o.used
              ? h("button", { class: "btn small", onclick: () => call("packs_remove", o.id) }, t("Remove"))
              // One a widget uses cannot be removed: downloaded again, in case it is damaged.
              : o.state === "installed"
                ? h("button", { class: "btn small", onclick: () => call("packs_get", o.id) }, t("Download again"))
                : "";
          rows.push(item(text(o.name) || o.id, note, btn));
        }
        // Here but no longer offered by this version of Glyx.
        for (const i of here.values()) rows.push(item(text(i.name) || i.id, t("{size} · not used by this version of Glyx", { size: bytes(i.bytes) }), h("button", { class: "btn small", onclick: () => call("packs_remove", i.id) }, t("Remove"))));
      }
      card.replaceChildren(...(rows.length ? rows : [h("div", { class: "as-row as-empty" }, t("No widget has packs to download."))]));
    }, (e) => card.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e))));
    fill();
    // One listener at a time: Settings builds this group again on every keystroke of its search,
    // and the group before is gone then.
    if (packsListener) removeEventListener("glyx-packs", packsListener);
    packsListener = () => (g.isConnected ? fill() : (removeEventListener("glyx-packs", packsListener), (packsListener = null)));
    addEventListener("glyx-packs", packsListener);
    return g;
  }

  function folderRow(kind, label, f, defaultDir, about) {
    const desc = h("div", { class: "as-desc" },
      h("code", { class: "as-path" }, f.dir), h("br"), `${f.files === 1 ? t("{size} in 1 file", { size: bytes(f.size) }) : t("{size} in {n} files", { size: bytes(f.size), n: f.files })}${f.isDefault ? ` · ${t("default location")}` : ""}. ${about}`);
    return item(label, desc, h("div", { class: "as-btns" },
      h("button", { class: "btn small", onclick: () => env.invoke("config_folder_open", { kind }) }, t("Open")),
      h("button", { class: "btn small", onclick: () => pickAndMove(kind) }, t("Change…")),
      f.isDefault ? "" : h("button", { class: "btn small", title: defaultDir, onclick: () => move(kind, null, defaultDir) }, t("Use default"))));
  }

  /**
   * The data folder while it takes no writes (docs/widget-data.md §5.4): why, and while the folder
   * chosen is missing, Retry (Glyx restarts once it is back) or the default folder from now on.
   */
  function readOnlyRows(info) {
    const d = info.dataFolder || {};
    if (!d.readOnly) return [];
    const act = async (action) => {
      if ((await env.dataFolder?.(action)) && action === "default") build();
    };
    const buttons = d.missing ? h("div", { class: "as-btns" },
      h("button", { class: "btn small", onclick: () => act("retry") }, t("Retry")),
      h("button", { class: "btn small", title: d.defaultDir || info.defaultDir, onclick: () => act("default") }, t("Use default folder"))) : null;
    return [h("div", { class: "as-row as-issue warn" },
      h("div", { class: "as-text" }, h("div", { class: "as-label" }, d.missing ? t("Data folder not available: read-only") : t("Read-only")), h("div", { class: "as-desc" }, d.readOnly)),
      buttons ? h("div", { class: "as-ctl" }, buttons) : "")];
  }

  /**
   * The copy of what an older Glyx kept (`data.bak-<stamp>`, docs/widget-data.md §9.5), made once
   * before this one changed any: Glyx never deletes it. When a later Glyx's data is found, which
   * this one may not read right, the copy can be put back.
   */
  function oldDataRows(info) {
    const rows = [];
    const later = info.newerFormat || [];
    const copies = info.oldData || [];
    if (later.length) {
      const name = (id) => info.items.find((x) => x.plugin === id)?.name || id;
      const names = later.map(name).join(", ");
      rows.push(h("div", { class: "as-row as-issue warn" }, h("div", { class: "as-text" },
        h("div", { class: "as-label" }, t("Data from a later version of Glyx")),
        h("div", { class: "as-desc" }, t("The data of {names} was saved by a later version of Glyx, which this one may not read right.", { names }) + (copies.length ? ` ${t("You can put back the copy from before the upgrade below.")}` : "")))));
    }
    for (const c of copies) {
      const restore = async () => {
        if (!(await ask(t("Put back the widget data from {name}? It replaces what widgets saved since then, and Glyx restarts.", c),
          [[t("Put back & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
        await env.invoke("data_restore_old", { name: c.name }).catch((e) => env.notify(e?.message || String(e)));
      };
      const desc = h("div", { class: "as-desc" }, h("code", { class: "as-path" }, c.name), h("br"),
        `${c.files === 1 ? t("{size} in 1 file", { size: bytes(c.size) }) : t("{size} in {n} files", { size: bytes(c.size), n: c.files })}. ${t("Widget data as an older Glyx left it, copied once before this version changed any. Glyx never deletes it.")}`);
      rows.push(item(t("Data from before the upgrade"), desc, h("div", { class: "as-btns" },
        later.length ? h("button", { class: "btn small", onclick: restore }, t("Put back…")) : "",
        h("button", { class: "btn small", onclick: () => clean([{ id: `old-data:${c.name}` }], t("Delete {name}? Without it, the widget data from before the upgrade cannot come back.", c)) }, t("Delete")))));
    }
    return rows;
  }

  async function pickAndMove(kind) {
    const dir = await env.invoke("storage_pick_folder").catch(() => null);
    if (dir) move(kind, dir, dir);
  }

  /** Moves a folder and restarts Glyx; offers to use what is already there when the folder has Glyx files. */
  async function move(kind, dir, shown) {
    const v = { dir: shown }, unsaved = ops().length ? ` ${t("Unsaved changes in Settings are lost.")}` : "";
    const q = kind === "config" ? t("Move the config folder to {dir}? Glyx copies its files there, removes them from the old folder and restarts.", v)
      : t("Move the data folder to {dir}? Glyx copies its files there, removes them from the old folder and restarts.", v);
    if (!(await ask(`${q}${unsaved}`, [[t("Move & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
    // From the copy on, the data folder takes no writes: what widgets save until the restart is not kept.
    if (kind === "data") env.notify(t("Moving the data folder… Glyx restarts when it is done; what widgets save until then is not kept."));
    try {
      await env.invoke("storage_move", { kind, dir, adopt: false });
    } catch (e) {
      if (e?.code !== "OCCUPIED") return env.notify(e?.message || String(e));
      const there = kind === "config" ? t("{dir} already has a glyx.yml, maybe from another computer. Use it as it is? Your current config files stay where they are.", v)
        : t("{dir} already has Glyx data, maybe from another computer. Use it as it is? Your current data files stay where they are.", v);
      if (!(await ask(there, [[t("Use it & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
      await env.invoke("storage_move", { kind, dir, adopt: true }).catch((err) => env.notify(err?.message || String(err)));
    }
  }

  /** Export… and Import… (docs/widget-data.md §8.8): your data and glyx.yml, to a file another computer imports. */
  function moveRow() {
    return item(t("Move your data"), t("Export saves what you made in widgets, with glyx.yml, to a file. Import merges such a file into what is here; it never deletes anything."),
      h("div", { class: "as-btns" },
        h("button", { class: "btn small", onclick: () => exportData() }, t("Export…")),
        h("button", { class: "btn small", onclick: () => importData() }, t("Import…"))));
  }

  /**
   * Writes a .glyx.json file where the user picks: everything of theirs (asking whether places
   * and marks go too), or `only` the rows given ([{ plugin, key }]).
   */
  async function exportData(only = null, what = t("your data")) {
    let state = false;
    if (!only) {
      const marks = h("input", { type: "checkbox" });
      const go = await new Promise((resolve) => {
        modal(t("Export your data"), (body, close) => {
          const pick = (v) => () => {
            resolve(v);
            close();
          };
          body.append(h("p", { class: "m-text" }, t("Saves what you made in widgets, such as tasks, known words and saved stories, with glyx.yml, to a file another computer can import. Caches and saved sign-ins never go in it.")),
            h("label", { class: "f-checks as-mark" }, marks, h("span", {}, t("Include places and marks, such as what was seen or read"))),
            h("div", { class: "d-actions" }, h("button", { class: "btn", onclick: pick(false) }, t("Cancel")), h("button", { class: "btn primary", onclick: pick(true) }, t("Export…"))));
        }, () => resolve(false));
      });
      if (!go) return;
      state = marks.checked;
    }
    try {
      const path = await env.invoke("data_export", { state, only });
      if (path) env.notify(t("Exported {what} to {path}", { what, path }));
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  }

  /** Picks a file to import; its summary opens over the dashboard, so Settings closes. */
  async function importData() {
    try {
      if (await env.invoke("data_import_pick")) cancel();
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  }

  /**
   * Merges one row of a state with a pattern into another of the same state, or renames it
   * (docs/widget-data.md §8.7): a To-do list no widget shows any more into one that does.
   */
  async function mergeInto(x, e, mine) {
    const others = mine.filter((o) => o.name === e.name && o.storageKey !== e.storageKey);
    const [pre, suf = ""] = e.pattern.split("*");
    const pick = h("select", { class: "f-input" }, ...others.map((o) => h("option", { value: o.storageKey }, nameOf(o))), h("option", { value: "" }, t("A new name…")));
    const name = h("input", { class: "f-input", placeholder: t("New name"), "aria-label": t("New name"), hidden: others.length > 0 });
    // Said in the dialog, where the name can be fixed (storage_merge_key refuses both too).
    const note = h("p", { class: "d-note warn", role: "alert", hidden: true });
    pick.onchange = () => {
      name.hidden = pick.value !== "";
      note.hidden = true;
    };
    name.oninput = () => (note.hidden = true);
    const into = await new Promise((resolve) => {
      modal(t("Merge {name}", { name: nameOf(e) }), (body, close) => {
        const go = () => {
          const key = pick.value || (name.value.trim() ? `${pre}${name.value.trim()}${suf}` : "");
          if (!key) return name.focus();
          const wrong = key === e.storageKey ? t("That is the name of {name} itself. Pick another row, or a new name.", { name: nameOf(e) })
            : new TextEncoder().encode(key).length > 128 ? t("That name is too long. Pick a shorter one.") : "";
          if (wrong) {
            note.textContent = wrong;
            note.hidden = false;
            return name.focus();
          }
          resolve(key);
          close();
        };
        body.append(h("p", { class: "m-text" }, t("Moves {what} into another {kind} row, or under a new name. A widget shows it when its settings name that row.", { what: counted(e) || nameOf(e), kind: text(e.label || e.name) })),
          h("div", { class: "as-merge" }, pick, name, note),
          h("div", { class: "d-actions" }, h("button", { class: "btn", onclick: () => { resolve(null); close(); } }, t("Cancel")), h("button", { class: "btn primary", onclick: go }, t("Merge"))));
      }, () => resolve(null));
    });
    if (!into) return;
    try {
      const reload = await env.invoke("storage_merge_key", { plugin: x.plugin, from: e.storageKey, into });
      reload.forEach((id) => env.reloadWidget?.(id));
    } catch (err) {
      env.notify(err?.message || String(err));
    }
    build();
  }

  /**
   * Widget data (docs/widget-data.md §8.7): a row per plugin, opened to show its parts (your
   * data, each widget's own, the marks its widgets share, its cache, other keys), then the
   * trash and every widget's cache.
   */
  function dataRows(info) {
    const rows = [];
    if (info.failed) rows.push(h("div", { class: "as-row as-issue bad" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Cannot save widget data")), h("div", { class: "as-desc" }, info.failed))));
    const plugins = info.items.filter((x) => x.kind === "widget");
    for (const x of plugins) rows.push(...pluginRows(x));
    if (!plugins.length) rows.push(h("div", { class: "as-row as-empty" }, t("No widget has stored anything yet.")));
    const trash = info.items.find((x) => x.kind === "trash");
    if (trash) rows.push(...trashRows(trash));
    const caches = info.items.find((x) => x.kind === "caches");
    if (caches) {
      rows.push(item(t("Cache of every widget"), t("{size} · What widgets keep to show at once while they load. It downloads again when needed.", { size: bytes(caches.size) }),
        cleanBtn(t("Clear all"), "caches", t("Clear the cache of every widget? Your data stays; widgets show their content again once it has loaded."), !caches.size)));
    }
    return rows;
  }

  /** A button that runs storage_clean on `id` after asking `question`. */
  function cleanBtn(label, id, question, disabled = false) {
    return h("button", { class: "btn small", disabled: !!disabled, onclick: () => clean([{ id }], question, label.replace("…", "").replace(" all", "")) }, label);
  }

  /** "63 words known" from a declaration's count, or "63 items". */
  function counted(e) {
    if (e.n == null) return "";
    return e.count ? text(e.count).replace("{n}", e.n.toLocaleString()) : e.n === 1 ? t("1 item") : t("{n} items", { n: e.n.toLocaleString() });
  }

  /** The part of a key its pattern leaves open: "en" of "known:en" for "known:*". */
  function param(e) {
    const [pre, suf = ""] = (e.pattern || "").split("*");
    if (!e.pattern?.includes("*") || !e.key.startsWith(pre) || !e.key.endsWith(suf)) return "";
    return e.key.slice(pre.length, e.key.length - suf.length);
  }

  const nameOf = (e) => [e.label ? text(e.label) : e.name || e.key, param(e)].filter(Boolean).join(" · ");

  function pluginRows(x) {
    const mine = x.entries.filter((e) => e.kind === "user" && e.scope === "plugin");
    const marks = x.entries.filter((e) => e.kind === "state" && e.scope === "plugin");
    const other = x.entries.filter((e) => e.kind === "other" && e.scope === "plugin");
    const cacheSize = x.entries.filter((e) => e.kind === "cache").reduce((n, e) => n + e.size, 0);
    const own = new Map([...x.widgets, ...(x.app ? [x.app] : [])].map((w) => [w.id, { ...w, entries: [] }])); // x.app: its own instance (data.rs)
    for (const e of x.entries.filter((e) => e.widget)) {
      if (!own.has(e.widget)) own.set(e.widget, { id: e.widget, title: "", page: "", gone: true, entries: [] });
      own.get(e.widget).entries.push(e);
    }
    const widgets = [...own.values()].filter((w) => w.entries.length);
    const sub = [];
    const caption = (c) => sub.push(h("div", { class: "as-row as-sub as-subcap" }, c));
    if (mine.length) caption(t("Your data"));
    for (const e of mine) {
      const note = [counted(e), bytes(e.size), e.used === "no" ? t("no widget shows it now") : ""].filter(Boolean).join(" · ");
      const what = counted(e) || t("{name} of {plugin}", { name: nameOf(e), plugin: x.name });
      sub.push(subItem(nameOf(e), note, h("div", { class: "as-btns" },
        e.table ? h("button", { class: "btn small", title: t("Its rows, to change or save as CSV (docs/data-tables.md §9)"), onclick: () => openTable(env, x, e, nameOf(e)) }, t("Open…")) : "",
        h("button", { class: "btn small", title: t("Save this row to a file another computer can import"), onclick: () => exportData([{ plugin: x.plugin, key: e.storageKey }], what) }, t("Export…")),
        // Not a row a widget may still show without having said so yet (§8.7).
        e.pattern?.includes("*") && e.used !== "unknown" ? h("button", { class: "btn small", onclick: () => mergeInto(x, e, mine) }, t("Merge…")) : "",
        cleanBtn(t("Delete…"), `entry:${x.plugin}:${e.storageKey}`, t("Delete {what}? This cannot be undone, except by restoring a backup.", { what }))), e.used === "no"));
    }
    if (widgets.length) caption(t("Per widget"));
    for (const w of widgets) {
      const size = w.entries.reduce((n, e) => n + e.size, 0);
      const parts = [...new Set(w.entries.map((e) => (e.kind === "cache" ? t("cache") : e.label ? text(e.label) : e.name || e.key)))];
      const where = w.gone ? t("{id}, not on the dashboard", w) : [w.id, w.page].filter(Boolean).join(", ");
      const label = `${w.title || x.name} (${where})`, v = { id: w.id, name: w.title || x.name };
      sub.push(subItem(label, `${parts.join(", ")} · ${bytes(size)}`, w.gone
        ? h("button", { class: "btn small", onclick: () => clean([{ id: `reset:${x.plugin}:${w.id}` }, ...w.entries.filter((e) => e.storageKey).map((e) => ({ id: `entry:${x.plugin}:${e.storageKey}` }))],
          t("Delete what widget \"{id}\" stored? No widget on the dashboard has that id.", v)) }, t("Delete"))
        : cleanBtn(t("Reset"), `reset:${x.plugin}:${w.id}`, w.entries.some((e) => e.kind === "other") ? t("Reset \"{name}\"? Its place, marks and cache are cleared; data you made in it, and what it stored without saying what it is, stays.", v) : t("Reset \"{name}\"? Its place, marks and cache are cleared; data you made in it stays.", v),
          !w.entries.some((e) => e.kind === "state" || e.kind === "cache"))));
    }
    if (marks.length) {
      sub.push(subItem(t("Marks and places"), `${[...new Set(marks.map(nameOf))].join(", ")} · ${bytes(marks.reduce((n, e) => n + e.size, 0))}`,
        cleanBtn(t("Reset"), `state:${x.plugin}`, t("Reset what {name} widgets share, such as what was seen or read? Your own data stays.", x))));
    }
    if (cacheSize) {
      sub.push(subItem(t("Cache"), t("{size} · Downloads again when needed.", { size: bytes(cacheSize) }),
        cleanBtn(text({ en: "Clear", vi: "Xoá" }), `cache:${x.plugin}`, t("Clear the cache of {name}? Your data stays.", x))));
    }
    if (other.length) {
      const keys = other.map((e) => e.key);
      sub.push(subItem(t("Other data"), `${keys.length > 3 ? t("{keys} and {n} more", { keys: keys.slice(0, 3).join(", "), n: keys.length - 3 }) : keys.join(", ")} · ${bytes(other.reduce((n, e) => n + e.size, 0))}`,
        h("button", { class: "btn small", onclick: () => clean(other.map((e) => ({ id: `entry:${x.plugin}:${e.storageKey}` })),
          t("Delete the other data of {name}? It may be something the widget needs; it starts fresh then.", x)) }, t("Delete"))));
    }
    // What an import brought at another data version waits for a widget to bring it up to its
    // own (§9.4). One that never can (its widget gone, its migration failing) can be dropped
    // here without the data it would have merged into.
    const held = x.held || [];
    if (held.length) {
      const names = [...new Set(held.map(nameOf))].join(", "), v = { names, name: x.name, size: bytes(held.reduce((n, e) => n + e.size, 0)) };
      sub.push(subItem(t("Imported, waiting"), t("{names} · {size} · Merges the next time a widget shows it.", v),
        h("button", { class: "btn small", onclick: () => clean(held.map((e) => ({ id: `held:${x.plugin}:${e.storageKey}` })),
          t("Drop what was imported for {names} and still waits for a widget? What {name} has now stays.", v), t("Drop")) }, t("Drop…"))));
    }
    const lost = mine.map(counted).filter(Boolean);
    const everything = cleanBtn(x.used || x.app ? t("Delete all…") : t("Delete"), `all:${x.plugin}`,
      lost.length ? t("Delete everything {name} stored, {lost} included? This cannot be undone, except by restoring a backup.", { name: x.name, lost: lost.join(", ") }) : t("Delete everything {name} stored? This cannot be undone, except by restoring a backup.", x));
    // Not installed: what the user made in it can go to a file first (docs/widget-data.md §8.7).
    const yours = x.entries.filter((e) => e.kind === "user" && e.storageKey);
    sub.push(subItem(text({ en: "Everything", vi: "Tất cả" }), x.installed ? t("Clears all {name} stored, your data included.", x) : t("The widget is no longer installed."),
      !x.installed && yours.length ? h("div", { class: "as-btns" },
        h("button", { class: "btn small", title: t("Save your data of it to a file another computer can import, then delete everything it stored"), onclick: () => exportThenDelete(x, yours, lost) }, t("Export, then delete…")),
        everything) : everything));
    for (const r of sub) r.hidden = !shownData.has(x.plugin);
    const summary = [x.used ? (x.widgets.length === 1 ? t("1 widget") : t("{n} widgets", { n: x.widgets.length })) : x.installed ? (x.app ? t("No card; opens from Mini apps") : t("Not on your dashboard")) : t("Not installed"),
      ...mine.map((e) => [nameOf(e), e.n].filter((v) => v != null && v !== "").join(" ")), cacheSize ? t("cache {size}", { size: bytes(cacheSize) }) : ""].filter(Boolean);
    const toggle = h("button", { class: "btn small", "aria-expanded": String(shownData.has(x.plugin)) }, shownData.has(x.plugin) ? t("Hide") : t("Show"));
    toggle.onclick = () => {
      const open = !shownData.has(x.plugin);
      if (open) shownData.add(x.plugin);
      else shownData.delete(x.plugin);
      for (const r of sub) r.hidden = !open;
      toggle.textContent = open ? t("Hide") : t("Show");
      toggle.setAttribute("aria-expanded", String(open));
    };
    const head = item(`${x.name}${x.installed ? "" : ` (${x.plugin})`}`, `${bytes(x.size)} · ${summary.join(" · ")}`, toggle);
    head.dataset.plugin = x.plugin;
    return [head, ...sub];
  }

  /**
   * A plugin no longer installed (§5.4, §8.7): its user data goes to a .glyx.json file first, and
   * only once that file is written is everything it stored deleted. Cancelled or failed, nothing is.
   */
  async function exportThenDelete(x, own, lost) {
    const what = lost.length ? lost.join(", ") : t("your data of {name}", x), v = { what, name: x.name };
    if (!(await ask(t("Save {what} to a file, then delete everything {name} stored on this computer? The file can be imported again once the widget is installed.", v), [[t("Export…"), "primary", true], [t("Cancel"), "", false]]))) return;
    let path = null;
    try {
      path = await env.invoke("data_export", { state: false, only: own.map((e) => ({ plugin: x.plugin, key: e.storageKey })) });
    } catch (e) {
      return env.notify(e?.message || String(e));
    }
    // No file picked: nothing is deleted.
    if (!path) return;
    try {
      const reload = await env.invoke("storage_clean", { id: `all:${x.plugin}` });
      reload.forEach((id) => env.reloadWidget?.(id));
      env.notify(t("Exported {what} to {path}, and deleted what {name} stored.", { ...v, path }));
    } catch (e) {
      env.notify(t("Exported {what} to {path}, but it could not be deleted: {error}", { ...v, path, error: e?.message || String(e) }));
    }
    build();
  }

  /** A part of a plugin's data, under its row. `warn`: it may be data no widget uses now. */
  function subItem(label, note, control, warn = false) {
    const row = item(label, note, control);
    row.classList.add("as-sub");
    if (warn) row.querySelector(".as-desc")?.classList.add("as-warn");
    return row;
  }

  function trashRows(tr) {
    const n = tr.widgets.length, v = { n, size: bytes(tr.size) };
    const sub = tr.widgets.map((w) => subItem(`${w.title} (${[w.id, w.page].filter(Boolean).join(", ")})`,
      t("Removed {date} · {size}", { date: new Date(w.at).toLocaleString(), size: bytes(w.size) }),
      h("button", { class: "btn small", onclick: () => putBack(w) }, t("Restore"))));
    for (const r of sub) r.hidden = !shownData.has("@trash");
    const toggle = h("button", { class: "btn small", disabled: !n, "aria-expanded": String(shownData.has("@trash")) }, shownData.has("@trash") ? t("Hide") : t("Show"));
    toggle.onclick = () => {
      const open = !shownData.has("@trash");
      if (open) shownData.add("@trash");
      else shownData.delete("@trash");
      for (const r of sub) r.hidden = !open;
      toggle.textContent = open ? t("Hide") : t("Show");
      toggle.setAttribute("aria-expanded", String(open));
    };
    const desc = !n ? t("Widgets you remove wait here for 7 days with what they stored.") : n === 1 ? t("1 widget removed in the last 7 days, with what it stored · {size}", v) : t("{n} widgets removed in the last 7 days, with what they stored · {size}", v);
    return [item(t("Trash"), desc, h("div", { class: "as-btns" }, toggle, cleanBtn(t("Empty"), "trash", n === 1 ? t("Delete the 1 removed widget and what it stored for good?") : t("Delete the {n} removed widgets and what they stored for good?", v), !n))), ...sub];
  }

  /** Puts a widget back from the trash, under a new id when its own was given to another. */
  async function putBack(w) {
    try {
      if (!(await restoreWidget(env, { plugin: w.plugin, id: w.id }))) return;
    } catch (e) {
      // CONFLICT is glyx.yml changing on disk, not the id: only ID_TAKEN asks for another id.
      if (e?.code !== "ID_TAKEN") return env.notify(e?.message || String(e));
      const fresh = await readHead(env);
      if (!fresh) return;
      const taken = new Set(takenIds(fresh));
      const short = w.plugin.split(".").pop();
      let n = 1;
      while (taken.has(`${short}-${n}`)) n++;
      const asId = `${short}-${n}`;
      if (!(await ask(t("Another widget is \"{id}\" now. Put this one back as \"{asId}\"?", { id: w.id, asId }), [[t("Restore"), "primary", true], [t("Cancel"), "", false]]))) return;
      try {
        if (!(await restoreWidget(env, { plugin: w.plugin, id: w.id, asId }))) return;
      } catch (err) {
        return env.notify(err?.message || String(err));
      }
    }
    // glyx.yml changed: later saves from here start from it.
    const fresh = await readHead(env);
    if (fresh) s.rev = fresh.rev;
    build();
  }

  function cleanRows(items) {
    const rows = [];
    for (const x of items) {
      const run = (label, question, disabled) => h("button", { class: "btn small", disabled: !!disabled, onclick: () => clean([x], question) }, label);
      const one = x.count === 1, v = { n: x.count, size: bytes(x.size) }, files = one ? t("1 file · {size}.", v) : t("{n} files · {size}.", v);
      if (x.kind === "backups") {
        rows.push(item(t("Old config backups"), x.count ? `${files} ${t("The newest backup is kept.")}` : t("Only the newest backup is left."),
          run(t("Delete"), one ? t("Delete 1 old config backup? The newest one is kept.") : t("Delete {n} old config backups? The newest one is kept.", v), !x.count)));
      } else if (x.kind === "data-backups") {
        rows.push(item(t("Data backups from this computer"), x.count ? `${files} ${t("In the config folder beside glyx.yml, so Restore can bring your data back too.")}` : t("None. Other computers sharing the config folder keep theirs."),
          run(t("Delete"), `${one ? t("Delete the 1 data backup this computer made?") : t("Delete the {n} data backups this computer made?", v)} ${t("Restoring an older config then brings back none of this computer's data. Other computers' stay.")}`, !x.count)));
      } else if (x.kind === "other-data-backups" && x.count) {
        // Another computer's sharing the config folder, or an earlier install's whose data folder
        // is gone: nothing tells which, so they stay until deleted here (docs/widget-data.md §8.8).
        rows.push(item(t("Data backups from other installs or computers"), `${files} ${t("Made by an earlier install of Glyx, or another computer sharing the config folder. Restore offers them when this computer has none from then.")}`,
          run(t("Delete"), `${one ? t("Delete the 1 data backup other installs or computers made?") : t("Delete the {n} data backups other installs or computers made?", v)} ${t("If another computer still shares the config folder, restoring an older config there then brings back glyx.yml only. This computer's stay.")}`)));
      } else if (x.kind === "claude-status") {
        rows.push(item(t("Old Claude Code status files"), x.count ? t("{n} from sessions idle for a day · {size}", v) : t("None. Each Claude Code session leaves a small file here."),
          run(t("Delete"), t("Delete status files of Claude Code sessions idle for a day? Current quota numbers are kept."), !x.count)));
      } else if (x.kind === "web-cache") {
        rows.push(item(t("Web cache"), t("{size} · Pages, images and scripts widgets downloaded. They download again when needed.", v),
          run(text({ en: "Clear", vi: "Xoá" }), t("Clear the web cache? Widgets load a little slower the first time afterwards."), !x.size)));
      }
    }
    return rows;
  }

  async function clean(targets, question, label = t("Delete"), no = t("Cancel")) {
    if (!(await ask(question, [[label, "primary", true], [no, "", false]]))) return;
    try {
      for (const x of targets) {
        const reload = await env.invoke("storage_clean", { id: x.id });
        reload.forEach((id) => env.reloadWidget?.(id));
      }
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    build();
  }

  function about() {
    autoUpdateBox.onchange = async () => {
      autoUpdateBox.disabled = true;
      try {
        autoUpdateBox.checked = await env.invoke("update_auto_check", { enable: autoUpdateBox.checked });
      } catch (e) {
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
        item(t("Check automatically"), t("Glyx, and the widgets and mini apps you installed: when Glyx starts and every few hours. Nothing is installed until you click Update."), autoUpdateBox)),
      group(t("About"), null,
        item(t("Config file"), h("div", { class: "as-desc" }, h("code", { class: "as-path" }, s.path)), h("span", { class: "as-value" }, s.format.toUpperCase())),
        item(t("Installed"), installed),
        // glyx.org/feedback/ in the browser (feedback.rs): an anonymous form, email or GitHub.
        item(t("Feedback"), t("A bug, an idea or a question. No account needed, and you can stay anonymous."),
          h("button", { class: "btn small", onclick: () => env.invoke("feedback_open").catch((e) => env.notify(e?.message || String(e))) }, t("Send feedback")))),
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
      u.state === "available" && u.notes ? h("pre", { class: "as-notes" }, u.notes) : "",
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

  /**
   * Restores a config backup. When the data of then went with it and would bring something
   * back, asks whether to merge that too (docs/widget-data.md §8.8): nothing made since is lost.
   */
  async function restore(name) {
    // A damaged data backup is a preview with `dataError`, which leaves the config to restore
    // alone. A preview that fails is about the config backup itself (gone since the list was
    // made, or not a valid config): said, with the list as it is now.
    let plan;
    try {
      plan = await env.invoke("settings_restore_preview", { name });
    } catch (e) {
      env.notify(e?.message || String(e));
      return build();
    }
    const n = plan.untrash || 0;
    const back = !n ? "" : ` ${n === 1 ? t("1 widget you removed since comes back from the trash with what it stored.") : t("{n} widgets you removed since come back from the trash with what they stored.", { n })}`;
    const adds = plan.data ? describeChanges(plan.changes || [], plan.widgets) : "";
    // Rows of then at another data version than this computer's now wait for their widget
    // (`held`), as an import's do; ones a newer widget made are left out (`newer`).
    const held = plan.data ? heldRows(plan.held) : 0;
    const newer = plan.data ? heldRows(plan.newer) : 0;
    const later = held ? ` ${waits(held)}.` : "";
    const tooNew = !newer ? "" : ` ${newer === 1 ? t("1 part needs a newer version of the widget and is left out.") : t("{n} parts need a newer version of the widget and are left out.", { n: newer })}`;
    const lost = plan.dataError ? ` ${t("Your data from then cannot be restored: its backup is missing or damaged.")}` : "";
    // What the merge would refuse (over a widget's quota, say) is said before, not found missing after.
    const refused = plan.data && plan.warnings?.length ? ` ${t("Some of it cannot come back: {warnings}", { warnings: plan.warnings.join(" ") })}` : "";
    // This computer kept none from then (its data folder was lost or reset, say): the one offered
    // is another install's or computer's (`own` false), and named so.
    const whose = plan.data && plan.own === false
      ? ` ${t("This computer kept no data backup from then; the one offered was made {when} by another install of Glyx: an earlier one on this computer, or another computer sharing the config folder.", { when: madeAt(plan.stamp) })}`
      : "";
    let mode = "config";
    if (adds || held) {
      const brings = adds ? (whose ? t("With that data, it brings back {adds}.", { adds }) : t("With your data, it brings back {adds}.", { adds })) : whose ? t("That data was backed up with it.") : t("Your data from then was backed up with it.");
      mode = await ask(`${whose ? t("Restore the data backed up with it too?") : t("Restore your data from then too?")} ${t("Restoring {name} replaces glyx.yml, and backs up the current file first.", { name })}${back}${whose} ${brings}${later} ${t("Nothing you made since is lost.")}${tooNew}${refused}`,
        [[t("Config and data"), "primary", "data"], [t("Config only"), "", "config"], [t("Cancel"), "", null]]);
      if (!mode) return;
    } else if (!(await ask(`${t("Replace glyx.yml with {name}? The current file is backed up first.", { name })}${back}${lost}`, [[t("Restore"), "primary", true], [t("Cancel"), "", false]]))) return;
    try {
      const r = await env.invoke("settings_restore", { name, mode });
      const failed = r?.data?.warnings || [];
      const waiting = heldRows(r?.data?.held);
      if (r?.dataError) env.notify(t("glyx.yml was restored, but not your data from then: {error}", { error: r.dataError }));
      else if (failed.length) env.notify(t("glyx.yml was restored, but not all your data from then: {warnings}", { warnings: failed.join(" ") }));
      else if (waiting) env.notify(t("glyx.yml was restored with your data from then. {waits}.", { waits: waits(waiting) }));
      close();
    } catch (e) {
      env.notify(e?.message || String(e));
    }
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

/**
 * What a merge brings, in words (backup.rs Report): "12 words known and 3 tasks", and "what 2
 * widgets kept" for `widgets` widgets given their own data. Empty when it brings nothing.
 */
export function describeChanges(changes, widgets = 0) {
  const parts = changes.filter((c) => c.scope === "plugin").map((c) => {
    const n = ((c.added || 0) + (c.updated || 0)).toLocaleString();
    return c.count ? text(c.count).replace("{n}", n) : `${n} ${text(c.label || c.name).toLowerCase()}`;
  });
  if (widgets) parts.push(widgets === 1 ? t("what 1 widget kept") : t("what {n} widgets kept", { n: widgets }));
  return parts.length < 2 ? parts.join("") : t("{list} and {last}", { list: parts.slice(0, -1).join(", "), last: parts.at(-1) });
}

/** Rows of a Report's `held` or `newer` list ([{ name, rows }]). */
function heldRows(list) {
  return (list || []).reduce((n, x) => n + (x.rows || 1), 0);
}

/** "2 parts merge the next time their widgets open", for `n` held rows. */
function waits(n) {
  return n === 1 ? t("1 part merges the next time its widget opens") : t("{n} parts merge the next time their widgets open", { n });
}

/** "on 01/11/2026, 09:12:00" for a data backup `<stamp>.<computer>` (its stamp in UTC); "earlier" without one. */
function madeAt(name) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name || "");
  return m ? t("on {date}", { date: new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toLocaleString() }) : t("earlier");
}

function bytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.ceil(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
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

