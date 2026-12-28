// Glyx shell: renders the layout, hosts plugin iframes and bridges their calls to Rust.
// Plugins never talk to Tauri directly; every message is mapped to an instance id here
// from `event.source`, and Rust checks permissions for that instance (DESIGN.md §2).

import { CELLS, COLS, GAP, ROW, SHOWN, MIN_COLS, cellPx, effectiveRows, fitRow, pxToRows, rowsFor, widgetCells, widthClass } from "./grid.js";
import { smartLayout, placeAll, rowsOf, measuredProfile, fillWidth } from "./smart-layout.js";
import { usePageGrid, shownPlaces, profileNow } from "./page-grid.js";
import { text } from "./text.js";
import { mountActions } from "./actions.js";
import { openPanel, themePanel as themePanelOnly, reloadPanelOf as reloadPanelOnly, contextPanel as contextPanelOnly } from "./panel.js";
import { themeScreens, reloadScreensOf, contextScreens, closeScreensOf } from "./screen.js";
import { extensionsHost } from "./extensions.js";
import { petEvent, themePet, reloadPet, petHost, petOn } from "./pet.js";
import { frameSession, hostSettle } from "./frame-session.js";
import { headlessWanted, sameFrame, reviveLater } from "./headless.js";
import { parking } from "./parked.js";
import { openItemMenu } from "./item-menu.js";
import { watchRightClicks, watchMoreButton, cardMenuAt } from "./context-menu.js";
import { initVideo, videoCall, dropVideo, videoSight } from "./video.js";
import { DEFAULT_SKIN, togglePreset, schemeOf, hostPreset, skinOf, todOf, flavorOf, syncWordOf, clockLineOf, addUserSkins, ensureSkinCss, paintAccent } from "./themes/index.js";
import { initEffects, skinDeco, setAmbient, weatherSource, skinWeather, burst, showWallpaper, currentWallpaper, placeGlass, pillLens, onSeenChange } from "./themes/effects.js";
import { h, icon, markOverflow } from "./dom.js";
import { edit, restoreWidget, oneAtATime, patchConfig, appSaves } from "./config.js";
import { ask, askPin, toast, lazy } from "./dialog.js";
import { renderBanner } from "./banner.js";
import { activeMoment, layered, momentStep, holdPreset } from "./moments.js";
import { frameOf, tell, tellFrame, common, windowSeen, setWindowSeen } from "./frame-registry.js";
import { watchdog } from "./watchdog.js";
import { callAnswerer } from "./frame-calls.js";
import { measureRequests, profileRows } from "./measure.js";
import { refreshFeedback } from "./refresh-ui.js";
import { watchDrops } from "./import-drop.js";
import { appVars, readVars } from "./theme-vars.js";
import { formSuggest } from "./site-suggest.js";
import { watchErrors } from "./error-report.js";
import { invoke, listen, notify, appWindow, LOCALE, TIME_ZONE } from "./host.js";
import { t } from "./i18n.js";
import { toggleFocus, refocus, toggleFocusOnTop, enterFocus, leaveFocus, inFocus, watchFocusDrag, fillScreen, fills } from "./focus.js";
import { placeButtons, toggleFullscreen, watchTitleBar } from "./title-bar.js";
import { renderTabs, setPageSkin, renamePage, tabOf } from "./tabs.js";
import { dragToResize, dragToMove, savePlaces } from "./card-drag.js";
import { cardBars, waitBars } from "./card-bars.js";
import { dash, board, isEditing, lookOf, limitsOf, widgetOf, shownInStack, screenRows, stackGroups } from "./dash-state.js";
import { timeOf, errorText, updateErrorText } from "./status-text.js";
import { paintLogo } from "./facet.js";

const reportError = watchErrors(invoke); // an error nobody caught: to glyx.log, and said once (error-report.js)

// Screens the first paint does not need load the first time they are used (DESIGN.md §14).
const settingsJs = lazy(() => import("./settings.js"));
const appSettingsJs = lazy(() => import("./app-settings.js"));
const layoutEditJs = lazy(() => import("./layout-edit.js"));
const galleryJs = lazy(() => import("./gallery.js"));
const labJs = lazy(() => import("./lab.js"));
const importUiJs = lazy(() => import("./import-ui.js"));
const welcomeJs = lazy(() => import("./welcome.js"));
const openWidgetSettings = (...a) => settingsJs().then((m) => m.openWidgetSettings(...a));
const openAddWidget = (...a) => settingsJs().then((m) => m.openAddWidget(...a));
const saveWidget = (...a) => settingsJs().then((m) => m.saveWidget(...a));
const openAppSettings = (...a) => appSettingsJs().then((m) => m.openAppSettings(...a));
const openGallery = (...a) => galleryJs().then((m) => m.openGallery(...a));
const importEnv = { invoke, pages: () => dash.layout.pages, pageIndex: () => dash.pageIndex, notify: (n) => settingsEnv.notify(n), editing: () => isEditing() };
const showImport = (s) => importUiJs().then((m) => (m.initImports(importEnv), m.showImport(s)));

const root = document.documentElement;
const $ = (sel) => document.querySelector(sel);

// The state the dashboard's modules share (dash-state.js); these of it are never replaced.
const { byId, afterLoad, placed, stacks, stackByEl, lastPlaces } = dash;
/** Cards of pages left a moment ago, kept running out of sight (parked.js): told they are not seen. */
const parked = parking($("#parked"), {
  hide: (w) => w.session.unseen(),
  drop: (w) => letGoCard(w), // its element goes with its frame, a moment later
  // Checked against the widgets of glyx.yml now and those hidden frames run.
  current: () => dash.layout && {
    cfgOf: (id) => dash.layout.pages.flatMap((p) => p.widgets).find((c) => c.id === id) ?? null,
    wanted: new Set(headlessWanted(dash.layout, dash.pageIndex, weatherSource(), ext.headlessExtra()).map((c) => c.id)),
  },
});
/** The moment run acted on last (undefined before the first load), and the title bar's light or dark held for it (moments.js). */
let momentKey, heldPreset = null;
let lastSync = null;

const SCALE = { small: 0.9, medium: 1, large: 1.15 };
/** The scheme last told to the host for the "time" preset. */
let appliedScheme = null;

// What reaches a widget's panel reaches the screens of mini apps (screen.js) and the pet too.
const themePanel = () => (themePanelOnly(), themeScreens(widgetVars), themePet());
const reloadPanelOf = (plugin) => (reloadPanelOnly(plugin), reloadScreensOf(plugin), reloadPet(plugin));
const contextPanel = () => (contextPanelOnly(), contextScreens());

/** Reads the layout again and draws it, one at a time: an older answer never draws over a newer one. */
const load = oneAtATime(loadNow);

async function loadNow() {
  dash.layout = await readLayout(() => invoke("layout_get"));
  // A mini app's name may be { en, vi } in its manifest: the shell's views take it in the UI's language.
  for (const w of [...(dash.layout.pages || []).flatMap((p) => p.widgets || []), ...(dash.layout.apps || [])]) if (w.app && w.app.name && typeof w.app.name === "object") w.app.name = text(w.app.name);
  addUserSkins(dash.layout.skins);
  closeScreensOf(dash.layout);
  // A reload puts the window's backdrop back from the file (window::apply_mode), which knows
  // neither a page's skin nor the time: it is told again.
  dash.appliedBackdrop = null;
  appliedScheme = null;
  // A hidden frame the watchdog stopped starts again with the new glyx.yml, not before.
  for (const hw of [...headless.values()]) if (watchdog.dead(hw.reg)) dropHeadless(hw);
  // The layout editor owns the dashboard until Done or Cancel, which load again.
  if (isEditing()) return;
  if (dash.pageIndex >= dash.layout.pages.length) dash.pageIndex = 0;
  syncMoment();
  applyTheme();
  // A reload while a page is being renamed would throw the half-typed name away.
  if (!dash.renaming) renderTabs();
  renderBanner(dash.layout, { invoke, notify, listen, settings: (page) => openAppSettings(appSettingsEnv, { page }) });
  renderDataBar();
  // Before the cards hear their context, which says whether one is drawn over them (petOn).
  pet.mount(dash.layout);
  renderPage();
  ext.syncApps();
  for (const fn of afterLoad.splice(0)) fn();
}

/** Acts on a moment that started (moments.js momentStep): "page" when it opened one, "theme", or null. */
function syncMoment() {
  const step = momentStep({ moments: dash.layout.moments, pages: dash.layout.pages, profiles: dash.layout.profiles, last: momentKey, shown: dash.pageIndex, busy: isEditing() || !!dash.focusId });
  if (!step) return null;
  const from = dash.pageIndex;
  [momentKey, heldPreset] = [step.key, heldPreset?.key === step.key ? heldPreset : null];
  if (step.page !== null) dash.pageIndex = step.page;
  if (step.say) toast(step.say, step.page !== null ? t("Go back") : null).then((back) => back && dash.layout.pages[from] && !isEditing() && showPage(from));
  return step.page !== null ? "page" : "theme";
}

/** Opens page `i`. */
function showPage(i) {
  dash.pageIndex = i;
  applyTheme();
  renderTabs();
  renderPage();
}

function applyTheme() {
  const { theme, window: win } = dash.layout;
  // The skin sets the look, the preset picks its dark or light scheme where it has both
  // (docs/themes.md §4). data-theme is the scheme, so the rules of shell.css hold for every skin.
  // A page may have its own skin (pages[].theme.skin), but not while Settings previews the app's.
  // The part of the day (data-tod) changes the skins that have a dusk or a night, and is the
  // scheme of the "time" preset.
  const tod = todOf();
  const pageSkin = saved ? null : dash.layout.pages[dash.pageIndex]?.theme?.skin || null;
  // The moment running lays its theme between the app's and the page's (docs/moments.md §5).
  const moment = saved ? null : activeMoment(dash.layout.moments);
  const held = moment && heldPreset?.key === moment.key ? heldPreset.preset : null;
  const look = layered(theme, moment?.moment.theme, pageSkin, DEFAULT_SKIN, held);
  const skin = skinOf(look.skin);
  const dark = schemeOf(skin.id, look.preset, matchMedia("(prefers-color-scheme: dark)").matches, tod) === "dark";
  root.dataset.skin = skin.id;
  // A package's skin: its CSS, as the host checked it, then the theme again (cards take its tokens).
  if (skin.plugin && !document.querySelector(`style[data-skin-css="${CSS.escape(skin.id)}"]`)) ensureSkinCss(skin.id, invoke).then((ok) => ok && applyTheme());
  root.dataset.theme = dark ? "dark" : "light";
  paintLogo(skin.id, document, invoke); // the mark in the skin's material, title bar, tray, window (facet.js)
  root.dataset.tod = tod;
  skinFonts(skin);
  root.dataset.motion = theme.motion || "full"; root.dataset.speed = theme.speed || "normal";
  skinDeco(skin, root.dataset.motion);
  root.style.setProperty("--win-alpha", String(win.opacity)); root.dataset.frames = win.frames || "fade";
  // See-through: "blur" when Windows blurs the desktop behind the window (Mica, Acrylic),
  // "raw" when the wallpaper shows as it is. CSS raises contrast for both. Pinned to the desktop with the cards alone (window.desktop "cards"), no window background.
  const bareDesk = win.mode === "widget" && win.desktop !== "window"; document.body.classList.toggle("desk-bare", bareDesk);
  const backdrop = bareDesk ? "none" : win.backdrop || "auto";
  if (bareDesk || (win.opacity < 0.99 && backdrop === "none")) root.dataset.glass = "raw";
  else if (win.opacity < 0.99) root.dataset.glass = "blur";
  else delete root.dataset.glass;
  // A bare focus has none, whatever the skin and the time of day say (enterFocus).
  const bare = dash.focusId && document.body.classList.contains("focus-bare");
  const key = bare ? "backdrop:none:dark" : `backdrop:${win.backdrop || "auto"}:${hostPreset(skin.id, look.preset, tod)}:${win.desktop || "cards"}`;
  if (key !== dash.appliedBackdrop) {
    dash.appliedBackdrop = key;
    invoke("window_action", { action: key }).catch(() => {});
  }
  // The host has no clock of its own: with "time" it is told the scheme of now, for the pills
  // and for the backdrop it puts back after a change of window mode.
  const scheme = theme.preset === "time" ? hostPreset(theme.skin || DEFAULT_SKIN, "time", tod) : null;
  if (scheme && scheme !== appliedScheme) {
    appliedScheme = scheme;
    invoke("window_action", { action: `scheme:${scheme}` }).catch(() => {});
  } else if (!scheme) appliedScheme = null;
  // The app's accent goes with the app's skin, a moment's with its own (moments.js layered).
  paintAccent(root, look.accent, true);
  document.body.classList.toggle("mode-widget", win.mode === "widget"); document.body.classList.toggle("title-auto", !!win.autoHideTitle);
  document.body.classList.toggle("mode-tray", win.mode === "tray");
  placeButtons();
  for (const w of [...byId.values(), ...headless.values()]) if (w.ready) tellTheme(w);
  // The line of a card in alert is the skin's (themes/index.js flavor).
  for (const w of byId.values()) if (w.el.dataset.alert) alarmLine(w);
  skinWeather();
  renderSync();
  placeGlass();
  requestAnimationFrame(pillLens);
  themePanel();
}

const themeVars = () => ({ ...appVars(), ...skinFields(root.dataset.skin, root.dataset.theme) });

/**
 * The skin's id, scheme and font stylesheet, sent with the theme so plugin pages load the same
 * fonts, and its line under the date for the Clock (themes/index.js clockLineOf).
 */
function skinFields(id, scheme) {
  const skin = skinOf(id);
  return { skin: skin.id, scheme, fonts: skin.fonts && dash.layout?.sdk ? `${dash.layout.sdk}/fonts/${skin.id}.css` : "", line: text(clockLineOf(skin.id), LOCALE) };
}

initEffects({ layout: () => dash.layout, shown: (el) => shownInStack(el) });
// The window in the tray or minimized: every frame in it hears it is not seen, and pauses (§7.3).
onSeenChange(setWindowSeen);
// Every plugin page answered nothing: one of them holds the renderer they share. Said once.
watchdog.onStall = (n) => n === 1 && toast(t("A widget is busy and every widget is waiting for it. If it does not pass, reload widgets one at a time or restart Glyx."));
watchdog.start();
invoke("wallpaper_get").then(showWallpaper).catch(() => {});

/** Links the skin's fonts in the shell, in place of the last skin's. */
function skinFonts(skin) {
  const href = skinFields(skin.id).fonts;
  let link = document.getElementById("skin-fonts");
  if (!href) return link?.remove();
  if (!link) document.head.append((link = h("link", { id: "skin-fonts", rel: "stylesheet" })));
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

/** Theme for one widget: the app theme plus its own accent, density and font size. */
function widgetVars(w) {
  const { style } = lookOf(w);
  const vars = themeVars();
  if (style.accent) {
    // A skin whose big numbers are in the accent (--hero-color: var(--accent)) sends them
    // resolved to the app's: they take the widget's own instead.
    if (vars["--hero-color"] && vars["--hero-color"] === vars["--accent"]) vars["--hero-color"] = style.accent;
    vars["--accent"] = style.accent;
    vars["--accent-soft"] = `color-mix(in srgb, ${style.accent} 15%, transparent)`;
  }
  vars.density = style.density || "comfortable";
  vars.glass = root.dataset.glass || "";
  vars.scale = SCALE[style.fontSize] || 1;
  return vars;
}

/** Tells a frame its theme; one that has just this theme hears it only when it starts `again` (a save applies the theme, then draws the page). */
function tellTheme(w, again) {
  const data = widgetVars(w);
  const key = JSON.stringify(data);
  if (!again && w.themed === key) return;
  w.themed = key;
  post(w, { event: "theme", data });
}

/**
 * Rows the widget is fixed at, or null when it takes the fewest rows that hold its content.
 * `rows` is the grid height; a fixed `height` in px from before the grid is read as rows.
 */
function fixedRows(look) {
  if (!look.fixed) return null;
  return typeof look.rows === "number" ? look.rows : pxToRows(look.height);
}

/** The card's height when it holds all of its content: title bar, error (`top`: where its page starts) and the plugin's page. */
function naturalHeight(w, top = w.iframe.offsetTop) {
  const content = w.content || w.cfg.height || 160;
  return top + content + 2;
}

/**
 * What widget `id`'s content needs at each width in `cells` (glyx-sdk.js measure), in rows: all
 * of it, its lists (items and rows each) and the parts it can give up, least needed first, with
 * the rows each frees. For a layout that sizes widgets by their content
 * (docs/ui/free-grid-layout.md). Resolves to null when the page is not ready, does not answer or
 * answers no profile (measure.js).
 */
const measures = measureRequests();
function measureWidget(id, cells) {
  const w = byId.get(id);
  if (!w?.ready) return Promise.resolve(null);
  const cell = settingsEnv.cellPx();
  // The page is narrower than the card by the card's border and padding.
  const inset = w.el.offsetWidth - w.iframe.offsetWidth;
  const step = ROW + GAP;
  // Rows for a frame `px` tall with the title bar over it (a card 2 rows tall shows it on hover
  // only, so one measured there would come out a row short).
  const head = w.el.classList.contains("head-hover") && !w.el.classList.contains("no-head") ? w.el.querySelector(".w-head").offsetHeight - 8 : 0;
  const rowsAt = (px) => rowsFor(naturalHeight({ ...w, content: px }) + head);
  const rows = (px) => rowsFor(naturalHeight({ ...w, content: px }));
  return measures.ask(w, (seq) => post(w, { event: "measure", data: { seq, widths: cells.map((c) => Math.round(c * cell + (c - 1) * GAP - inset)) } }),
    (profile) => profileRows(profile, cells, { rows, short: rowsAt, step }));
}

/** Applies the card's own look: background, title bar, accent and a fixed height. */
function applyLook(w) {
  applyLooks([w]);
}

/**
 * applyLook for many cards (every card of the page, when its rows change): each card's look is
 * written, then where each card's page starts is read in one layout, then their rows are written.
 * Card by card, each read came after the card before's writes: a layout per card. A card's page
 * starts where its own title bar and error line end (.widget is the iframe's offset parent), so
 * what is written to the other cards meanwhile changes none of the reads.
 */
function applyLooks(ws) {
  const drawn = ws.map(paintLook);
  const tops = ws.map((w) => w.iframe.offsetTop);
  ws.forEach((w, i) => sizeLook(w, ...drawn[i], tops[i]));
}

function paintLook(w) {
  const look = lookOf(w);
  const { style } = look;
  w.el.dataset.bg = style.background || "card";
  w.el.classList.toggle("no-head", style.header === false);
  paintAccent(w.el, style.accent);
  const cells = widgetCells(look);
  if (cells) w.el.dataset.cols = String(cells);
  else delete w.el.dataset.cols;
  return [look, cells];
}

function sizeLook(w, look, cells, top) {
  // The widget is as tall as its fixed rows, or the rows that hold its content, within the
  // plugin's limits; the iframe fills it and never scrolls (docs/grid.md §4). A widget made
  // shorter than its content is told it is fixed, so the plugin fits itself in (fewer items).
  const fixed = fixedRows(look);
  w.fit = rowsFor(naturalHeight(w, top));
  // As wide as set, else as placed last (relayout keeps data-cells), for its tier shapes.
  const rows = effectiveRows(fixed, w.fit, limitsOf(w), cells || Number(w.el.dataset.cells) || null);
  w.squeezed = rows < w.fit;
  w.el.classList.toggle("fixed", fixed != null);
  w.el.dataset.rows = String(rows);
  w.iframe.style.height = "";
  if (w.el.isConnected && w.el.dataset.placed !== `${rows}/${cells ?? ""}/${look.x ?? ""}/${look.y ?? ""}`) relayoutSoon();
}

/**
 * The data folder the user chose is missing (docs/widget-data.md §5.4): Glyx reads the default
 * folder and saves nothing until the user picks Retry, the default folder from now on, or
 * read-only for this session, which hides the bar (Settings › Widget data still
 * offers the other two).
 */
let dataBarHidden = false;
function renderDataBar() {
  const bar = $("#dataBar");
  const d = dash.layout.dataFolder || {};
  if (!d.missing || dataBarHidden) return void (bar.hidden = true);
  bar.replaceChildren(
    h("span", { class: "spacer" }, t("The data folder {path} is not available. Glyx runs read-only: nothing widgets save is kept.", { path: d.missing })),
    h("button", { class: "btn small", onclick: () => dataFolder("retry") }, t("Retry")),
    h("button", { class: "btn small", title: d.defaultDir || "", onclick: () => dataFolder("default") }, t("Use the default folder")),
    h("button", { class: "btn small", onclick: () => { dataBarHidden = true; bar.hidden = true; } }, t("Run read-only")));
  bar.hidden = false;
}

/**
 * Retries the missing data folder (Glyx restarts once it is back), or makes the default folder
 * the data folder from now on, after asking. True when it did.
 */
async function dataFolder(action) {
  const d = dash.layout.dataFolder || {};
  if (action === "default" && !(await ask(t("Keep this computer's data in {dir} from now on? Glyx stops looking for {missing}; the files there stay as they are.",
    { dir: d.defaultDir, missing: d.missing }), [[t("Use the default folder"), "primary", true], [t("Cancel"), "", false]]))) return false;
  try {
    const r = await invoke("data_folder", { action });
    if (r?.restarting) notify(t("The data folder is back. Glyx restarts…"));
    // Every page refused a write starts again, on a folder that takes them: the cards, the
    // hidden frames, the open panel and the Widget lab's cards.
    else reloadEveryFrame();
    return true;
  } catch (e) {
    notify(e?.message || String(e));
    return false;
  }
}

/**
 * Loads every page of every widget again: cards, hidden frames, the open panel, the lab. A parked
 * card is let go of, as its page would write to the folder that refused it: back on its page, it loads anew.
 */
function reloadEveryFrame() {
  for (const [id] of parked.entries()) parked.drop(id);
  for (const id of byId.keys()) settingsEnv.reloadWidget(id);
  for (const hw of headless.values()) reloadHeadless(hw);
  reloadPanelOf(null);
  labJs.loaded()?.then((m) => m.reloadLab());
}

/**
 * Lays out the current page. Widgets that are still on it keep their element and iframe, so
 * a save (a resize, a new title, a moved widget) does not reload every plugin: they stay in
 * one container, placed by relayout(), and are never taken out of the document (that would
 * reload the iframe). A widget only starts over when its plugin, variant or fixed/auto height
 * changed; one whose options changed is asked to refresh with reason "config".
 */
function renderPage() {
  // A focused widget stays focused: a save (another variant, an option, a channel added from its
  // panel) gives it a new card at most, which takes the focus over; the window stays as it is.
  const focused = dash.focusId;
  const old = new Map([...parked.entries(), ...byId]);
  try {
    placePage(old);
    if (focused) refocus(focused);
  } finally {
    // Cards that left the page (and were not parked), or start over: what their pages were
    // loading goes to others. Their player goes with them (it holds the card, and asks YouTube
    // until it answers).
    for (const [id, w] of old) if (byId.get(id) !== w && !parked.has(id)) letGoCard(w);
    parked.prune();
    syncHeadless();
    // Whether the open panel is its widget's runner follows whether the widget has a card here.
    contextPanel();
  }
}

/**
 * Widgets in the tray or a pill that are on another page than the one shown, each run in a hidden
 * frame (headless.js, docs/widget-data.md §5.1.4): instance id -> { id, cfg, iframe, frame, ready,
 * headless: true }. Not drawn, so not in `byId`; their calls, ticks and events reach them as a
 * card's do.
 */
const headless = new Map();

/** Builds the hidden frames the page shown and the routes call for, lets go of the others; the routed pages glance again (a channel no one showed till now has none at the host). */
function syncHeadless() {
  if (!dash.layout) return;
  // Services always run here: they have no card (docs/extension-kinds.md §5).
  const services = (dash.layout.services || []).filter((x) => !x.error && x.src);
  const want = new Map([...headlessWanted(dash.layout, dash.pageIndex, weatherSource(), ext.headlessExtra()), ...services].map((cfg) => [cfg.id, cfg]));
  for (const [id, hw] of headless) {
    const cfg = want.get(id);
    // On the page shown now (its card took over), out of the routes, or starting over (another
    // variant or version of the plugin).
    if (!cfg || !sameFrame(hw.cfg, cfg)) {
      dropHeadless(hw);
      continue;
    }
    if (hw.ready && hw.cfg.configRev !== cfg.configRev) post(hw, { event: "refresh", data: "config" });
    hw.cfg = { style: {}, ...cfg };
  }
  for (const [id, cfg] of want) {
    if (headless.has(id)) continue;
    const iframe = h("iframe", { sandbox: "allow-scripts allow-forms", src: cfg.src, title: cfg.title, referrerpolicy: "no-referrer", tabindex: "-1", "aria-hidden": "true" });
    const hw = { id, cfg: { style: {}, ...cfg }, iframe, headless: true, draft: null };
    headless.set(id, hw);
    $("#headless").append(iframe);
    cardFrame(hw);
  }
  for (const w of [...byId.values(), ...headless.values()]) if (w.ready && dash.layout.routed?.includes(w.id)) post(w, { event: "glance" });
}

/** Loads a hidden frame's page again: a new frame, as a card's (settingsEnv.reloadWidget). */
function reloadHeadless(hw) {
  hw.session.reload();
}

/**
 * A page ran older code than the data its write would change (STALE_CODE, docs/widget-data.md
 * §4.4.1): it is loaded again with the code installed now, once per version of the plugin, so a
 * page that still cannot write (its error line says why) is not loaded over and over.
 */
function reloadStale(w) {
  const version = w.cfg.pluginVersion ?? null;
  if (w.staleFor === version) return;
  w.staleFor = version;
  if (w.headless) reloadHeadless(w);
  else settingsEnv.reloadWidget(w.id);
}

function dropHeadless(hw) {
  // An app's own instance: what it shared is not handed on once it no longer runs (share.js).
  if (hw.cfg.own) pet.drop(hw.id);
  headless.delete(hw.id);
  letGoCard(hw);
}

/**
 * The frame of card or hidden frame `w` (frame-session.js), made with it: its frame id (`w.frame`),
 * whether its page is ready (`w.ready`), the handshake, reload, and its entry in the registry
 * (`w.reg`), through which its calls, item menus and pongs are answered as every frame's and the
 * watchdog watches it. A card is seen while it is on the page shown, on top of its stack, in a
 * window someone sees; a parked card or a hidden frame never is.
 */
function cardFrame(w) {
  const session = frameSession({
    kind: w.headless ? "headless" : "card",
    instance: () => w.id,
    apiVersion: () => w.cfg.apiVersion,
    // Its first question, its config, is asked for it while its page still loads (frames.js bootFrame).
    boot: { instance: w.id, invoke },
    // The iframe origin is opaque, so "*" is the only valid target origin.
    send: (wire) => w.iframe.contentWindow?.postMessage(wire, "*"),
    load: (src) => (w.iframe.src = src),
    // Its own page, not what the watchdog left (about:blank).
    src: () => w.cfg.src,
    theme: () => widgetVars(w),
    context: () => (w.headless ? headlessContext(w) : cardContext(w)),
    onReady() {
      if (w.headless) return void (w.alert = null);
      // A page loaded again says again whether it needs attention.
      setPresence(w, { presence: "normal" });
      // Its player was the old page's.
      dropVideo(w);
      w.drawn = false;
    },
    // Its context, then its theme, each told again though the last page of this frame heard the same.
    greet: () => (session.tellContext(), tellTheme(w, true)),
    onReload: () => w.headless || ((w.el.dataset.status = "loading"), waitBars(w.el, true)), // its new page has drawn nothing yet
    entry: {
      w,
      win: () => w.iframe.contentWindow,
      parked: () => byId.get(w.id) !== w && parked.has(w.id),
      seen: () => !w.headless && byId.get(w.id) === w && windowSeen() && shownInStack(w.el),
      el: () => (w.headless ? null : w.iframe),
      answer: (m, reply) => calls.answer(w.reg, m, reply),
      menu: (m, el) => openItemMenu(w, m, el, itemEnv(w)),
      seenChanged: () => w.ready && !w.headless && !w.reg.parked() && tellContext(w),
      // A card says so, with Reload; a hidden frame has nowhere to say it: stopped, it starts again later (headless.js).
      fail: (message) => (w.headless
        ? watchdog.dead(w.reg) && reviveLater(w, () => headless.get(w.id) === w && watchdog.dead(w.reg), () => reloadHeadless(w))
        : failCard(w, message)),
      recover: () => w.headless || setStatus(w, "loading"), // ready after all, after "did not start"
      drop: () => parked.drop(w.id), // a parked card the watchdog stopped
    },
  });
  w.session = session;
  w.reg = session.entry;
  // As the rest of the shell reads them (refresh-ui.js, extensions.js, video.js): never set from outside.
  Object.defineProperties(w, { ready: { get: () => session.ready, enumerable: true }, frame: { get: () => session.frame, enumerable: true } });
  return session;
}

/**
 * A card or hidden frame that goes for good: its player let go, and its frame, which is out of the
 * registry and takes its element along once its page's last calls were answered (frame-session.js close).
 */
function letGoCard(w) {
  w.session?.close(() => (w.el || w.iframe).remove());
  dropVideo(w);
}

/** A card the watchdog gave up on: it says why on its error line, with a way to load it again. */
function failCard(w, message) {
  setStatus(w, "error", `${w.cfg.title || t("This widget")} ${message}.`);
  w.err.append(" ", h("button", { class: "w-fix", onclick: () => settingsEnv.reloadWidget(w.id) }, t("Reload")));
  applyLook(w);
}

/**
 * What a hidden frame is told over what every frame is (frame-session.js baseContext): the
 * widget's variant and size, and that nothing of it shows. Off its page the widget has no card:
 * its hidden frame does what is done once per tick (§4.5, `runner`, as the base says).
 */
function headlessContext(hw) {
  const c = hw.cfg;
  return { variant: c.variant ?? null, cols: c.cols ?? null, rows: c.rows ?? null, stacked: false, visible: false, mode: "headless" };
}

/**
 * A message of a hidden frame: it has no card, so its status, size and glance text go nowhere;
 * an alert of it makes its pills blink, as a card's does (setPresence).
 */
function headlessMessage(hw, m) {
  switch (m.type) {
    case "ready":
      hw.session.hello(m);
      return;
    case "presence": {
      const level = m.presence === "alert" ? (m.level === "warn" ? "warn" : "error") : null;
      if (level && (!hw.alert || (hw.alert === "warn" && level === "error"))) invoke("pill_alert", { instance: hw.id, level }).catch(() => {});
      hw.alert = level;
      return;
    }
    case "stale":
      reloadStale(hw);
      return;
    case "ambient":
      setAmbient(hw, m);
      return;
    case "share": // host.share off its page, or from an app's own instance: with the full texts the user marked when that app may share them
    case "glance": // and that instance's glance, when it shares no texts (Lịch âm's summary) (share.js fromFrame)
      pet.fromFrame(hw.id, hw.cfg, m);
      return;
  }
  common(hw.reg, m, watchdog);
}

function placePage(old) {
  byId.clear();
  const dashEl = $("#dash");
  const page = dash.layout.pages[dash.pageIndex];
  const byEl = new Map([...old.values()].map((w) => [w.el, w]));
  // A card that leaves the dashboard is parked when it can be (back on its page as it was left).
  const letGo = (child) => {
    sizeWatch.unobserve(child);
    const w = byEl.get(child);
    if (parked.can(w)) parked.park(w);
    else child.remove();
  };
  if (!page?.widgets.some((w) => !w.hidden)) {
    dashEl.classList.remove("masonry");
    for (const child of [...dashEl.children]) letGo(child);
    masonry = false;
    placed.length = 0;
    const add = () => openAddWidget(dash.pageIndex, settingsEnv);
    dashEl.replaceChildren(page
      ? h("div", { class: "empty empty-page" }, h("div", { class: "ep-card" }, h("span", { class: "ep-ico", "aria-hidden": "true" }, icon("grid")), h("h2", {}, t("This page is empty")),
        h("p", {}, t("Add a clock, the weather, your calendar, news and more.")), h("button", { class: "btn primary", onclick: add }, icon("plus"), t("Add widget"))))
      : h("div", { class: "empty" }, t("No pages yet. Click + next to the tabs to add one.")));
    return;
  }
  masonry = true;
  dashEl.classList.add("masonry");
  // Widgets next to each other in the page's list with the same `stack` take one place, the
  // first one's (docs/widget-architecture.md §13.22); the others are laid over it, hidden.
  placed.length = stacks.length = 0;
  stackByEl.clear();
  if (dash.fitPlaces?.page !== dash.pageIndex) dash.fitPlaces = null;
  // A widget turned off (`hidden`) has no place on the dashboard; Edit layout still lists it.
  for (const g of stackGroups(page.widgets.filter((w) => !w.hidden))) {
    const els = g.members.map((cfg) => reuse(old.get(cfg.id), cfg) || renderWidget(cfg));
    placed.push({ el: els[0], cfg: g.members[0], index: placed.length });
    if (!g.key) continue;
    const st = { key: g.key, els, at: Math.min(els.length - 1, Number(pref(g.key)) || 0) };
    stacks.push(st);
    for (const el of els) stackByEl.set(el, st);
  }
  const members = stacks.flatMap((st) => st.els);
  const keep = new Set([...placed.map((p) => p.el), ...members]);
  // Blocked widgets are never in `byId`, so they are let go of here, as they leave the page.
  for (const child of [...dashEl.children]) if (!keep.has(child)) letGo(child);
  for (const el of [...placed.map((p) => p.el), ...members]) {
    if (el.parentNode === dashEl) continue;
    const w = byEl.get(el);
    // Back from the parking: moved, not loaded again; relayout tells it its place, then it catches up.
    if (w && parked.take(w.id)) (dashEl.moveBefore(el, null), sizeWatch.observe(el), w.ready && queueMicrotask(() => refresh(w.id, "resume")));
    else dashEl.append(el);
  }
  for (const el of dashEl.querySelectorAll(".widget.stacked")) if (!stackByEl.has(el)) unstack(el);
  for (const st of stacks) showStack(st);
  relayout();
  if (page.mode === "fit") fitPageSoon();
}

/** Takes over a running widget for the new layout, or returns null when it must start over. */
function reuse(w, cfg) {
  if (!w || cfg.error || w.cfg.src !== cfg.src || (w.cfg.variant ?? null) !== (cfg.variant ?? null)) return null;
  // A new version of the plugin (installed over it): its pages start over, the open panel's too
  // (at its route), so no page runs old code on data the new one migrated (docs/widget-data.md
  // §5.4).
  if ((w.cfg.pluginVersion ?? null) !== (cfg.pluginVersion ?? null)) {
    reloadPanelOf(cfg.plugin);
    return null;
  }
  const optionsChanged = w.cfg.configRev !== cfg.configRev;
  w.cfg = { style: {}, ...cfg };
  w.draft = null;
  byId.set(w.id, w); // first: a card not back in the map is taken for one that left the page
  w.el.querySelector(".w-head .t").textContent = cfg.title;
  w.actions?.sync(w.cfg); // after the title, which its row is measured beside
  w.iframe.title = cfg.title;
  applyLook(w);
  if (w.ready) {
    // A parked one is told once it is back on the dashboard (relayout), at its real size.
    if (!parked.has(w.id)) tellContext(w);
    tellTheme(w);
    if (optionsChanged) refresh(w.id, "config");
  }
  return w.el;
}

let masonry = false;
/** Where the page ends, in rows: the last relayout's (its places are dash.lastPlaces). */
let ends = { page: -1, rows: null };
/** While draft places show (dash.draftPlaces), the places a page that fits the screen had, for when the drawer puts everything back. */
let fitBefore = null;

/**
 * Places the page on its grid of 24, 36 or 48 cells (docs/settings.md §3.2, docs/ui/free-grid-layout.md):
 * each widget where glyx.yml puts it, as wide as its `cols` and as tall as its rows (fixed, or
 * what its content needs), moved down rather than overlap and up rather than hang under a gap;
 * one without a row goes where it fits. A page that fits the screen uses Smart layout's places.
 * When a widget of 6 cells would be narrower than a usable card, a page of more cells is shown on
 * 24, and one of 24 stacks everything, in reading order (page-grid.js).
 */
const lookAt = (p) => {
  const w = widgetOf(p.el);
  return w ? lookOf(w) : p.cfg;
};

/** The page's widgets where glyx.yml puts them, at their own sizes: [{ id, x, y, w, h }]. */
function ownPlaces() {
  const ownRows = (el) => Number(el.dataset.rows) || rowsFor(blockedHeight(el));
  // A stack is as tall as its tallest card, so none is cut when it comes up.
  const cardRows = (el) => (stackByEl.has(el) ? Math.max(...stackByEl.get(el).els.map(ownRows)) : ownRows(el));
  return placed.map((p) => {
    const look = lookAt(p);
    // Never narrower or wider than the plugin lays itself out for, whatever glyx.yml says.
    const lim = widgetOf(p.el) ? limitsOf(widgetOf(p.el)) : { min: [3], max: [CELLS] };
    const w = Math.max(3, lim.min[0], Math.min(CELLS, lim.max[0], widgetCells(look) || look.defaultSize?.[0] || 6));
    return { id: p.cfg.id, x: look.x ?? null, y: look.y ?? null, w, h: cardRows(p.el) };
  });
}

function relayout() {
  // Focused, the small window is not the page: the cards keep their places until it is left. While the
  // layout is edited the dashboard is hidden, and the grid is the editor's.
  if (!masonry || dash.focusId || isEditing()) return;
  const dashEl = $("#dash");
  const page = dash.layout.pages[dash.pageIndex];
  if (!page) return;
  const single = usePageGrid(page, dashEl.clientWidth, document.body.classList.contains("mode-tray"));
  dashEl.style.setProperty("--grid-cells", String(single ? 1 : SHOWN));
  dashEl.classList.toggle("can-move", !single && SHOWN === COLS);
  // Rows keep to the cells (grid.js fitRow): with new rows, every widget works out its rows again,
  // and a page that fits the screen is laid out again.
  if (fitRow(dashEl.clientWidth, dashEl.clientHeight, single)) {
    dashEl.style.setProperty("--row", `${ROW}px`);
    applyLooks([...byId.values()]);
    if (page.mode === "fit") fitPageSoon();
  }
  const items = ownPlaces();
  let at;
  if (single) {
    // One track, in reading order: by row, then from the left.
    const order = placeAll(items).map((r, i) => ({ ...r, i })).sort((a, b) => a.y - b.y || a.x - b.x);
    let y = 0;
    at = new Map(order.map((r) => [r.id, { x: 0, y: (y += r.h) - r.h, w: 1, h: r.h }]));
  } else if (dash.draftPlaces?.page === dash.pageIndex && items.every((it) => dash.draftPlaces.places.has(it.id))) {
    at = dash.draftPlaces.places;
  } else if (dash.fitPlaces?.page === dash.pageIndex && items.every((it) => dash.fitPlaces.places.has(it.id))) {
    at = dash.fitPlaces.places;
  } else {
    at = new Map(placeAll(items).map((r) => [r.id, r]));
  }
  let bottom = 0;
  lastPlaces.clear();
  const drawn = shownPlaces(at, dashEl, single);
  for (const p of placed) {
    const r = drawn.get(p.cfg.id);
    if (!single) lastPlaces.set(p.cfg.id, at.get(p.cfg.id)); // on the page's own cells: what a save writes
    bottom = Math.max(bottom, r.y + r.h);
    for (const el of stackByEl.get(p.el)?.els || [p.el]) {
      el.style.gridColumn = `${r.x + 1} / span ${r.w}`;
      el.style.gridRow = `${r.y + 1} / span ${r.h}`;
      const across = single ? CELLS : r.w;
      // Two rows tall or mini wide, the title bar would take the room the content needs; it shows
      // on hover instead (docs/widget-sizes.md §4.5).
      el.classList.toggle("head-hover", r.h <= 2 || widthClass(across) === "mini");
      // The height of a widget fitting its content depends on its width when its plugin has tier
      // shapes (grid.js shapeRows): placed at a new width, it works its rows out again.
      if (el.dataset.cells !== String(across)) {
        el.dataset.cells = String(across);
        const w = widgetOf(el);
        if (w?.cfg.shapes?.length) queueMicrotask(() => applyLook(w));
      }
      const look = lookAt({ el, cfg: p.cfg });
      el.dataset.placed = `${el.dataset.rows || ""}/${el.dataset.cols ?? ""}/${look.x ?? ""}/${look.y ?? ""}`;
    }
  }
  for (const w of byId.values()) w.grown = false;
  ends = { page: dash.pageIndex, rows: bottom };
  for (const w of byId.values()) if (w.ready) tellContext(w);
}

/** Widths Smart layout tries a widget at: ¼, ⅓, ½, ⅔ and all of the page, within its limits. */
const LAYOUT_WIDTHS = [6, 8, 12, 16, 24];
/** What the SDK measured per widget, while its options, variant and the cell width stay the same. */
const measured = new Map();

/**
 * What Smart layout needs to know of each widget in `cfgs` (docs/ui/free-grid-layout.md): its
 * content at each width it may take (measured by the SDK, else its rows now), how much showing
 * all of it matters (manifest size.priority), and its limits. Map id → { p, minW, maxW, fillW,
 * prefW, profile }.
 */
async function contentOf(cfgs) {
  const cell = Math.round(settingsEnv.cellPx());
  const out = new Map();
  await Promise.all(cfgs.map(async (cfg) => {
    const w = byId.get(cfg.id);
    const min = Math.max(3, cfg.minSize?.[0] ?? MIN_COLS);
    const max = Math.max(min, cfg.maxSize?.[0] ?? CELLS);
    const widths = LAYOUT_WIDTHS.filter((c) => c >= min && c <= max);
    if (!widths.length) widths.push(min);
    const key = `${cfg.configRev}|${cfg.variant ?? ""}|${cell}|${ROW}|${widths}`;
    let m = measured.get(cfg.id);
    // A page that is not shown (while the layout is edited) cannot be measured; what was measured
    // before is used, or its rows now. (Dropping that measure, as before, left Smart layout in the
    // editor with one height for every width: it made widgets narrow and their content was cut.)
    if (m?.key !== key) {
      const profile = w?.el.offsetParent ? await measureWidget(cfg.id, widths) : null;
      if (profile) measured.set(cfg.id, (m = { key, profile, cell, row: ROW }));
      else if (!m || w?.el.offsetParent) m = { key, profile: null };
    }
    const now = w?.fit ?? (Number(document.querySelector(`.widget[data-id="${CSS.escape(cfg.id)}"]`)?.dataset.rows) || cfg.rows || 4);
    const profile = m.profile ? profileNow(measuredProfile(m.profile, now), m, cell) : measuredProfile(null, now);
    const prefW = cfg.defaultSize?.[0] ?? widgetCells(cfg) ?? 6;
    out.set(cfg.id, { p: cfg.priority ?? 2, minW: min, maxW: max, prefW, fillW: m.profile ? fillWidth(profile, widths) : Math.max(prefW, 12), shapes: cfg.shapes || [], profile });  }));
  return out;
}

/**
 * Smart layout for the page on show (src/smart-layout.js), from where its widgets are now.
 * `size`: { id, cols, rows } just given to one widget, which keeps it (change: the rest move as
 * little as they can). `from`: the places to start from (Map id → place), else where they are
 * now. Resolves to [{ id, x, y, w, h }] per place, or null when it does not fit.
 */
async function smartPage({ size = null, change = !!size, from = null } = {}) {
  const page = dash.layout.pages[dash.pageIndex];
  if (!page || !placed.length) return [];
  const info = await contentOf(placed.map((p) => p.cfg));
  const items = placed.map((p) => {
    const at = from?.get(p.cfg.id) || lastPlaces.get(p.cfg.id) || { x: 0, y: 0, w: 6, h: 4 };
    const mine = size?.id === p.cfg.id;
    const look = widgetOf(p.el) ? lookOf(widgetOf(p.el)) : p.cfg;
    return { id: p.cfg.id, x: at.x, y: at.y, w: mine ? size.cols : at.w, h: mine ? size.rows : at.h, fixed: mine || !!look.pinned, ...info.get(p.cfg.id) };
  });
  return smartLayout(items, { rows: page.mode === "fit" && SHOWN === COLS ? screenRows() : 0, change, changed: size?.id ?? null });
}

/** Lays a page that fits the screen out again (not saved), e.g. when the window changes size. */
async function fitPage() {
  const pi = dash.pageIndex;
  if (dash.draftPlaces?.page === pi || dash.focusId || isEditing()) return;
  if (dash.layout.pages[pi]?.mode !== "fit" || !$("#dash").classList.contains("can-move")) {
    dash.fitPlaces = null;
    return;
  }
  // Where the widgets were put, as long as that fits the screen: Smart layout lays the page out
  // only when it does not (a smaller window, a widget grown). Before, it laid it out each time,
  // so a widget moved where its column and row cuts cannot say (a 3×2 beside a 6×2 under a
  // 12-cell row) went back, and one that stayed went back on the next reload.
  const own = placeAll(ownPlaces());
  const out = rowsOf(own) <= screenRows() ? own : await smartPage();
  if (pi !== dash.pageIndex || !out) return;
  dash.fitPlaces = { page: pi, rows: screenRows(), places: new Map(out.map((r) => [r.id, r])) };
  relayout();
}
const fitPageSoon = (() => {
  let timer = 0;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fitPage, 250);
  };
})();

/** A blocked widget's height: its title bar and message. */
function blockedHeight(el) {
  let end = 0;
  for (const c of el.children) {
    if (c.hidden || getComputedStyle(c).position === "absolute") continue;
    end = Math.max(end, c.offsetTop + c.offsetHeight + parseFloat(getComputedStyle(c).marginBottom));
  }
  return end + 2;
}

const relayoutSoon = (() => {
  let frame = 0;
  return () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(relayout);
  };
})();
const sizeWatch = new ResizeObserver(relayoutSoon);

function renderWidget(cfg) {
  // An alert: a screen reader says the error when it comes, as the panel's line (panel.js).
  const err = h("div", { class: "w-err", role: "alert", hidden: true });
  const settings = () => openWidgetSettings(cfg.id, settingsEnv);
  if (cfg.error) return renderBlocked(cfg, settings);
  const el = h(
    "section",
    { class: "widget", "data-status": "loading", "data-id": cfg.id, "data-plugin": cfg.plugin },
    h("div", { class: "w-head" },
      h("span", { class: "dot" }),
      h("span", { class: "t", title: cfg.plugin }, cfg.title),
      // A mini app's card opens its screen (docs/extension-kinds.md §3.3).
      cfg.app ? h("button", { class: "ibtn w-app", title: t("Open {name}", { name: cfg.app.name }), onclick: () => ext.openApp(cfg.id) }, icon("out")) : "",
      h("button", { class: "ibtn w-refresh", title: t("Refresh"), onclick: () => manualRefresh(cfg.id) }, icon("refresh")),
      h("button", { class: "ibtn w-ontop", onclick: toggleFocusOnTop }, icon("ontop")),
      h("button", { class: "ibtn w-focus", title: t("Focus: shrink the window to this widget"), onclick: () => toggleFocus(cfg.id) }, icon("shrink"), icon("expand")),
      h("button", { class: "ibtn w-settings", title: t("Widget settings"), onclick: settings }, icon("sliders")),
    ),
    err,
  );
  const iframe = h("iframe", {
    // Forms only the page hears (CSP form-action 'none'); no allow-same-origin: opaque, no IPC.
    sandbox: "allow-scripts allow-forms",
    src: cfg.src,
    title: cfg.title,
    referrerpolicy: "no-referrer",
    style: `height:${cfg.height}px`,
  });
  const grip = h("div", { class: "w-grip", title: t("Drag to resize. Double-click: fit to content") });
  el.append(iframe, cardBars(h, el), grip); // bars while it has drawn nothing yet, after a moment (card-bars.js)
  const w = { id: cfg.id, el, iframe, err, cfg: { style: {}, ...cfg }, draft: null };
  byId.set(cfg.id, w);
  cardFrame(w);
  applyLook(w);
  dragToResize(w, grip);
  dragToMove(w);
  w.actions = mountActions(w, actionEnv(w));
  sizeWatch.observe(el);
  return el;
}

function renderBlocked(cfg, settings) {
  // "invalid" (bad config) or "setup" (required options missing): the host does not run it.
  const title = h("span", { class: "t", title: cfg.plugin }, cfg.title);
  const err = h("div", { class: "w-err" }, cfg.error, h("button", { class: "w-fix", onclick: settings }, cfg.status === "setup" ? t("Set up") : t("Open settings")));
  const el = h("section", { class: "widget", "data-status": cfg.status || "error", "data-id": cfg.id, "data-plugin": cfg.plugin, "data-span": "1" },
    h("div", { class: "w-head" }, h("span", { class: "dot" }), title, h("button", { class: "ibtn w-settings", title: t("Widget settings"), onclick: settings }, icon("sliders"))),
    err,
  );
  if (cfg.missing) galleryJs().then((g) => g.offerMissing(cfg, title, err, settingsEnv.notify)).catch(() => {});
  sizeWatch.observe(el);
  return el;
}

/**
 * For an inline header: px the title takes at the left of the plugin's page and the header
 * buttons at the right, so the plugin's toolbar fits between them. Null otherwise.
 */
function headInset(w) {
  if (!w.el.classList.contains("head-inline") || w.el.classList.contains("no-head") || w.el.classList.contains("head-hover")) return null;
  const card = w.el.getBoundingClientRect();
  const title = w.el.querySelector(".w-head .t").getBoundingClientRect();
  const buttons = [...w.el.querySelectorAll(".w-head .ibtn")].filter((b) => !b.hidden).map((b) => b.getBoundingClientRect().left);
  const right = buttons.length ? card.right - Math.min(...buttons) : 8;
  return [Math.ceil(title.right - card.left + 10), Math.ceil(right + 2)];
}

/** Tells a card or hidden frame its context when it differs from what its page was last told. */
function tellContext(w) {
  w.session.tellContext(true);
}

/** A card's own fields of its context, over what every frame is told (frame-session.js baseContext). */
function cardContext(w) {
  const look = lookOf(w);
  // The grid size the widget has, so a plugin can lay out for it (docs/grid.md §3).
  const area = /span (\d+)/.exec(w.el.style.gridColumn || "");
  const tall = /span (\d+)/.exec(w.el.style.gridRow || "");
  // The card's size in px: the plugin picks its layout by the room it really has, which cells
  // alone do not say (a wide window, a stacked page, a larger text size; widget-architecture.md §13.1a).
  const box = w.el.getBoundingClientRect();
  return {
    variant: look.variant ?? null,
    fixed: !!look.fixed || !!w.squeezed || !!w.grown || fills(w),
    cols: area ? Number(area[1]) : null,
    rows: tall ? Number(tall[1]) : null,
    // While its edge is dragged, the height its rows will have, not the edge's.
    px: [Math.round(box.width), Math.round(w.snapPx ?? box.height)],
    inset: headInset(w),
    stacked: stackByEl.has(w.el),
    visible: shownInStack(w.el) && windowSeen(),
    focused: dash.focusId === w.id,
    pet: petOn(),
  };
}

function post(w, msg) {
  // The iframe origin is opaque, so "*" is the only valid target origin.
  w.iframe.contentWindow?.postMessage({ glyx: 1, ...msg }, "*");
}
initVideo({ invoke, post });

/**
 * `fresh` (a refresh button) makes the widget's data calls skip the host's caches (glyx-sdk.js).
 * A widget run off its page (headless) refreshes too: before, its ticks were dropped and the
 * label it was in stood still.
 */
function refresh(id, reason, fresh = false) {
  const w = byId.get(id) || headless.get(id);
  if (w?.ready) post(w, { event: "refresh", data: reason, fresh });
}

// Refresh feedback: a refresh button spins until the page says how it went (refresh-ui.js).
const refreshes = refreshFeedback({ byId, headless, post, refresh, renderSync: () => renderSync() });
const manualRefresh = refreshes.manualRefresh;
const refreshAllNow = refreshes.refreshAll;

/** A state write refused as the plugin's store is full, or the value too large (§5.3.7, §6.2). */
const FULL = new Set(["QUOTA_EXCEEDED", "TOO_LARGE"]);
const fullText = (w, code, message) => {
  const why = String(message || code).replace(/[.\s]+$/, "");
  return code === "TOO_LARGE" ? t("Too large to save ({why}). What you change now is not kept.", { why })
    : t("The storage of {name} is full ({why}). What you change now is not kept.", { name: w.cfg.title, why });
};

/** Settings › Widget data, at the row of `plugin`, opened. */
function openDataSettings(plugin) {
  openAppSettings(appSettingsEnv, { page: "data", plugin });
}

/**
 * The card's dot and error line. `at` is when the data shown is from (host.widget sets it):
 * the error line and "Updated … ago" in the title bar go by it, and `stale` data has a pale dot.
 */
function setStatus(w, status, message, { at = null, stale = false, code = null } = {}) {
  // A card that turns to an error: the pet hears an "alert" (it never learns which or why).
  if (status === "error" && w.el.dataset.status !== "error") petEvent("alert", w.cfg.plugin);
  w.el.dataset.status = status;
  w.el.toggleAttribute("data-stale", status === "ok" && stale && !!at);
  waitBars(w.el, !w.drawn && status === "loading" && !at); // still empty: its first data loads, none kept from before (`at`)
  if (!w.drawn && status !== "loading") {
    w.drawn = true;
    if (!w.el.classList.contains("resizing")) applyLook(w);
  }
  const shown = !w.err.hidden;
  const full = status === "error" && FULL.has(code);
  w.err.hidden = status !== "error";
  const line = status !== "error" ? "" : full ? fullText(w, code, message) : errorText(message, at, LOCALE);
  // The line is an alert (role): the same words set again would be read out again.
  if (w.err.textContent !== line || w.err.childElementCount) w.err.textContent = line;
  // Two rows tall or mini wide, the line is hidden (shell.css) and the error is the card's tooltip.
  if (status === "error") w.el.title = w.err.textContent;
  else if (w.alertReason) w.el.title = w.alertReason;
  else if (stale && at) w.el.title = t("As of {time}", { time: timeOf(at, LOCALE) });
  else w.el.removeAttribute("title");
  // A full store: the way to make room, the plugin's row in Settings › Widget data.
  if (full) w.err.append(" ", h("button", { class: "w-fix", onclick: () => openDataSettings(w.cfg.plugin) }, t("Open Settings › Widget data")));
  // The message is part of the card's height, so the rows it needs change with it.
  if (shown || !w.err.hidden) applyLook(w);
  if (status === "ok") {
    // The newest data any widget shows, by when it was loaded rather than drawn.
    const seen = at ? new Date(at) : new Date();
    if (!lastSync || seen > lastSync) lastSync = seen;
    renderSync();
  }
}

/**
 * A widget asking for attention (host.setPresence, docs/widget-architecture.md §13.21): the
 * card's border in the level's colour (actions.css), the reason as its tooltip, and its pills
 * blink once when the alert starts or goes from warn to error.
 */
function setPresence(w, m) {
  const level = m.presence === "alert" ? (m.level === "warn" ? "warn" : "error") : null;
  const was = w.el.dataset.alert || null;
  if (level) w.el.dataset.alert = level;
  else delete w.el.dataset.alert;
  alarmLine(w);
  w.alertReason = level && m.reason ? String(m.reason).slice(0, 200) : "";
  if (w.el.dataset.status !== "error") {
    if (w.alertReason) w.el.title = w.alertReason;
    else if (was) w.el.removeAttribute("title");
  }
  const worse = level && (!was || (was === "warn" && level === "error"));
  if (worse) invoke("pill_alert", { instance: w.id, level }).catch(() => {});
  // In a stack, the card that starts an alert comes up, and every card's dots show who alerts.
  const st = stackByEl.get(w.el);
  if (st && worse) turnStack(st, st.els.indexOf(w.el));
  else if (st && level !== was) showStack(st);
}

/** The skin's line on card `w` while it is in alert at level error (skins.css .w-head::after). */
function alarmLine(w) {
  if (w.el.dataset.alert === "error") {
    const line = text(flavorOf(root.dataset.skin).alarm, LOCALE);
    w.el.dataset.alarm = line;
    // As a CSS string for the header's ::after (attr() would read the header's own attributes).
    w.el.style.setProperty("--alarm-line", JSON.stringify(line));
  } else {
    delete w.el.dataset.alarm;
    w.el.style.removeProperty("--alarm-line");
  }
}

/**
 * Shows the card at `st.at` and hides the others of the stack (still running, so they can
 * raise an alert), with a dot per card in each title bar: click one to show it.
 */
function showStack(st) {
  st.els.forEach((el, i) => {
    el.classList.add("stacked");
    el.classList.toggle("stack-off", i !== st.at);
    el.inert = i !== st.at;
    const head = el.querySelector(".w-head");
    let dots = head.querySelector(".w-stack");
    if (!dots) {
      dots = h("span", { class: "w-stack", role: "tablist", "aria-label": t("Cards in this place") });
      head.querySelector(".t").after(dots);
      // The wheel over the title bar turns the stack too.
      head.addEventListener("wheel", (e) => {
        const now = stackByEl.get(el);
        if (!now) return;
        e.preventDefault();
        wheelStack(now, e.deltaY);
      }, { passive: false });
    }
    dots.replaceChildren(...st.els.map((m, k) => h("button", {
      class: "sd", role: "tab", "aria-selected": String(k === st.at), "data-alert": m.dataset.alert || null,
      title: m.querySelector(".w-head .t")?.textContent || "", onclick: () => turnStack(st, k),
    })));
  });
  // Which of them shows is part of each card's context; a player under another card pauses.
  for (const w of byId.values()) {
    if (!st.els.includes(w.el)) continue;
    videoSight(w);
    if (w.ready) tellContext(w);
  }
}

function turnStack(st, to) {
  const n = st.els.length;
  st.at = ((to % n) + n) % n;
  setPref(st.key, st.at);
  showStack(st);
}

/** One card per wheel turn, however many notches a fast flick sends. */
function wheelStack(st, dy) {
  if (!dy || Date.now() - (st.wheeled || 0) < 400) return;
  st.wheeled = Date.now();
  turnStack(st, st.at + Math.sign(dy));
}

/** A card that left its stack shows as a card of its own again. */
function unstack(el) {
  el.classList.remove("stacked", "stack-off");
  el.inert = false;
  el.querySelector(".w-stack")?.remove();
  for (const w of byId.values()) if (w.el === el) videoSight(w);
}

/** The card a stack showed last, per window (a convenience, so it may be lost). */
function pref(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setPref(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {}
}

function renderSync() {
  if (!lastSync) return;
  const mins = Math.floor((Date.now() - lastSync) / 60000);
  // A skin may say it its own way: "LINK OK · just now" (themes/index.js syncWordOf).
  const word = syncWordOf(root.dataset.skin);
  // Hours past the hour, days past two days: never "600 min ago".
  const when = mins < 1 ? t("just now") : mins < 60 ? t("{n} min ago", { n: mins })
    : mins < 48 * 60 ? t("{n} h ago", { n: Math.floor(mins / 60) }) : t("{n} days ago", { n: Math.floor(mins / 1440) });
  $("#sync").textContent = word ? `${text(word, LOCALE)} · ${when}` : t("Updated {when}", { when });
}

// The messages of cards and hidden frames; a panel, a screen and the pet hear their own.
window.addEventListener("message", async (e) => {
  const m = e.data;
  if (!m || m.glyx !== 1) return;
  const f = frameOf(e.source);
  if (f?.kind !== "card" && f?.kind !== "headless") return;
  const w = f.w;
  // A parked card's calls are answered; what it would show waits until it is back (parked.js).
  // So are those of a page on its way out (its card or hidden frame goes, or loads again).
  if (f.parked() || w.session.leaving) return void ((typeof m.id === "number" || m.type === "pong") && common(f, m, watchdog));
  if (w.headless) return headlessMessage(w, m);
  switch (m.type) {
    case "ready": return void w.session.hello(m); // the handshake (frame-session.js; cardFrame says what a card adds)
    case "action":
      w.actions?.update(String(m.id), m.patch);
      return;
    case "actionChoose":
      // The page's own picker of a choice (host.actions.choose): saved as the user's pick would be.
      w.actions?.choose(String(m.id), m.value);
      return;
    case "touch":
      w.actions?.touch();
      return;
    case "longpress":
      w.actions?.openMenu(true);
      return;
    case "cardMenu": return void w.actions?.openMenu(true, cardMenuAt(w.iframe, m)); // a right-click in the page off its items (glyx-sdk.js)
    case "openPanel": // over the dashboard: from a click or key in a card someone sees, as openUrl's (frame-calls.js)
      if (f.seen() && m.gesture !== false) openPanel(w, String(m.route || "all"), m.params ?? null, panelEnv);
      return;
    case "leaveFocus": return void (dash.focusId === w.id && leaveFocus()); // Esc in a focused card's page
    case "emit": // host.emit: something happened, for the pet (pet.js EVENTS)
      petEvent(String(m.name || ""), w.cfg.plugin);
      return;
    case "share": // host.share: what an assistant may read of it, when its manifest declares it
      if (w.cfg.share) pet.share(w.id, m.lines, true, null);
      return;
    case "openApp": // host.openApp(): the screen of the mini app this card is of
      if (w.cfg.app) ext.openApp(w.id, typeof m.surface === "string" ? m.surface : null);
      return;
    case "glance":
      // Without host.share, the widget's one-line summary is what it shares.
      if (w.cfg.share && m.text) pet.share(w.id, [m.text], false);
      // The widget's one-line summary names the card for screen readers (glyx-sdk.js glance).
      if (m.text) w.el.setAttribute("aria-label", `${w.cfg.title}: ${String(m.text).slice(0, 200)}`);
      else w.el.removeAttribute("aria-label");
      return;
    case "overflow": return void markOverflow(w.el, m); // what still spills out after fitting (glyx-sdk.js auditFit, docs/responsive.md)
    case "status":
      setStatus(w, String(m.status), m.message && String(m.message), { at: Number(m.at) || null, stale: m.stale === true, code: typeof m.code === "string" ? m.code : null });
      return;
    case "stale":
      reloadStale(w);
      return;
    case "presence":
      setPresence(w, m);
      return;
    case "ambient":
      setAmbient(w, m);
      return;
    case "celebrate":
      burst(w, m);
      return;
    case "wheel":
      // A turn of the wheel over a stacked widget's page shows the next or previous card.
      if (stackByEl.has(w.el)) wheelStack(stackByEl.get(w.el), Number(m.dy) || 0);
      return;
    case "refreshed":
      refreshes.refreshed(w, m);
      return;
    case "header":
      // Plugins that draw their own refresh control hide the header one. An inline header
      // lets the plugin's own toolbar share the title's row (it is told where the title ends).
      w.el.querySelector(".w-refresh").hidden = m.refresh === false;
      w.el.classList.toggle("head-inline", m.inline === true);
      w.el.classList.toggle("focus-bare", m.focus === "bare");
      if (dash.focusId === w.id && !fills(w) && document.body.classList.contains("focus-bare") !== (m.focus === "bare")) {
        // Focused already: the window follows (no backdrop nor shadow when bare, enterFocus).
        document.body.classList.toggle("focus-bare", m.focus === "bare");
        appWindow().setShadow(m.focus !== "bare").catch(() => {});
        applyTheme();
      }
      applyLook(w);
      tellContext(w);
      return;
    case "measured": return void measures.heard(w, m); // the answer to measureWidget, from the card asked only
    case "resize": {
      // The plugin's content height. A fixed height set by the user is capped at it.
      const content = Math.max(24, Math.min(4000, Number(m.height) | 0));
      // A squeezed widget fits itself into its rows, so what it reports then is not what it
      // needs; only a taller one counts, or it would grow back, overflow and shrink in a loop.
      // A list given extra rows to even out its column fills them, so what it reports then does
      // not count either.
      if ((w.squeezed && content < w.content) || w.grown) return;
      // What it shows changed: what the SDK measured of it is old, and a page that fits the
      // screen is laid out again around it.
      if (content !== w.content) {
        measured.delete(w.id);
        if (dash.layout.pages[dash.pageIndex]?.mode === "fit") fitPageSoon();
      }
      w.content = content;
      applyLook(w);
      return;
    }
  }
  w.session.common(m);
});

/**
 * A declared state changed (bridge.rs tell_state): every page of the plugin hears of it, the one
 * that wrote too, so all of them take the host's merged value the same way (docs/widget-data.md
 * §5.3.5): its cards, parked ones too (back on their page they show what is true now), hidden
 * frames, panel, screens and pet (frame-registry.js). A widget's own state goes to that
 * widget's pages only; what a Widget lab card wrote stays in the lab (lab.js).
 */
function tellState(d) {
  if (!d || String(d.instance || "").startsWith("lab~")) return;
  // Written while the widget previews draft options (the drawer): in an overlay only it reads.
  const own = d.scope === "widget" || d.draft === true;
  tell(d.plugin, { event: "state", data: d }, { instance: own ? d.instance : null });
}

/**
 * A widget's source changed (bridge.rs tell_sources): data another page loaded, a failure, or a
 * key a page may load now. Every page of the plugin hears it and takes what is of its keys, but a
 * parked card, which loads nothing until it is back; an entry a widget keeps for itself (`owner`)
 * goes to that widget's pages only, a Widget lab card's stays in the lab (lab.js).
 */
function tellSource(d) {
  if (!d || String(d.owner || d.instance || "").startsWith("lab~")) return;
  tell(d.plugin, { event: "source", data: d }, { instance: d.owner || null, parked: false });
}

/**
 * The host's clock: an array of widgets due for their refresh (scheduler.rs), or one page's
 * source key due (svc/source.rs), which goes to that page only, its card or its panel.
 */
function onTick(t) {
  if (Array.isArray(t)) return t.forEach((id) => refresh(id, "interval"));
  tellFrame(t.frame, { event: "refresh", data: t.reason, source: { source: t.source, keyHash: t.keyHash, parts: t.parts } });
}

/**
 * The host's clock while the window is hidden (svc/provided.rs): the pages of the widgets in the
 * tray or a pill hear the time, as their own timers then run late (docs/widget-data.md §5.1.4).
 * A new minute goes to all of them, a second to the pages named (a running timer).
 */
function onClock(c) {
  const msg = { event: "tick", data: { unit: c.unit, at: c.at } };
  const frames = c.frames ? new Set(c.frames) : null;
  const routed = new Set(dash.layout?.routed || []);
  for (const w of [...byId.values(), ...headless.values()]) if (w.ready && (frames ? frames.has(w.frame) : routed.has(w.id))) post(w, msg);
}

/** An alarm of a widget went off (host.alarm, bridge.rs fire_alarms): every page of that widget hears it. */
function onAlarm(a) {
  if (!a || String(a.instance || "").startsWith("lab~")) return;
  // Once per widget: a hidden frame of it, else its parked card (both may be there a moment).
  tell(a.plugin, { event: "alarm", data: { name: a.name, at: a.at } }, { instance: a.instance, parked: !headless.has(a.instance) });
}

/**
 * After the computer slept or the network came back, every page refreshes with "resume": the
 * host loads what is older than its period (docs/widget-data.md §5.2.2, §5.2.4). Each at its own
 * moment within RESUME_MS, so they do not all reach for the network (just coming up) at once;
 * another resume in the meantime starts the spread again.
 */
const RESUME_MS = 5000;
let resumeTimers = [];
function resume() {
  for (const t of resumeTimers) clearTimeout(t);
  const later = (fn) => resumeTimers.push(setTimeout(fn, Math.random() * RESUME_MS));
  resumeTimers = [];
  for (const id of [...byId.keys(), ...headless.keys()]) later(() => refresh(id, "resume"));
  later(() => tell(null, { event: "refresh", data: "resume" }, { kinds: ["panel", "screen", "pet"] }));
}
const netState = () => invoke("net_state", { online: navigator.onLine !== false }).catch(() => {});
addEventListener("offline", netState);
addEventListener("online", () => {
  netState();
  resume();
});
netState();

/** What the widget settings drawer may do to the dashboard while it previews changes. */
const settingsEnv = {
  invoke, suggest: (id) => formSuggest(invoke, id, LOCALE), // a place, feed, status page or server option's suggestions (site-suggest.js)
  openPermissions: (plugin) => openAppSettings(appSettingsEnv, { page: "access", plugin }), // Settings › Permissions (access-settings.js)
  /** This computer's wallpaper (wallpaper.rs): with an argument, shows that one (null: none). */
  wallpaper(w) {
    if (w !== undefined) showWallpaper(w);
    return currentWallpaper();
  },
  // For the size step of Add widget (add-size.js): room left on the page, a cell's width, and a
  // live preview of the plugin.
  freeRows,
  // While the layout is edited the dashboard is hidden (0 px wide) and the editor's page shows.
  cellPx: () => cellPx(($("#edash") || $("#dash")).clientWidth),
  lab: { vars: (theme, fontSize) => labVars(theme, fontSize), locale: LOCALE, timeZone: TIME_ZONE },
  /** Asks a widget to refresh now, e.g. so it sends its label to a pill it was just given. */
  refreshWidget: (id) => refresh(id, "manual"),
  reloadWidget(id) {
    const w = byId.get(id);
    if (!w) return;
    // Reloading the iframe makes the plugin read its (draft) config again, whatever it caches.
    // The new page is a new frame; writes the old one sent still go out in order under its id.
    w.session.reload();
  },
  setTitle(id, title) {
    const el = document.querySelector(`.widget[data-id="${CSS.escape(id)}"] .t`);
    if (el) el.textContent = title;
  },
  /** A card's status on the dashboard: "setup" when required options are missing, "invalid", "error", or null. */
  statusOf: (id) => document.querySelector(`.widget[data-id="${CSS.escape(id)}"]`)?.dataset.status || null,
  /**
   * Shows draft look settings ({ variant, fixed, height, span, style }) without saving;
   * null goes back to the saved ones. A new variant, or switching between a fixed and an
   * automatic height, reloads the widget so the plugin starts with it.
   */
  preview(id, draft) {
    const w = byId.get(id);
    if (!w) return;
    const before = lookOf(w);
    w.draft = draft;
    const after = lookOf(w);
    applyLook(w);
    if (before.width !== after.width || before.cols !== after.cols || before.rows !== after.rows || before.x !== after.x || before.y !== after.y) relayoutSoon();
    // A new variant needs a fresh start; fixed/auto height is told to the running plugin.
    if (before.variant !== after.variant) settingsEnv.reloadWidget(id);
    else if (w.ready) {
      tellContext(w);
      tellTheme(w, true);
    }
  },
  /**
   * The size a widget has on the grid now: cells across, the rows it spans (lined up with its
   * neighbours) and its own rows, fixed or for its content. Null when it is not on the page.
   */
  sizeOf(id) {
    const w = byId.get(id);
    if (!w?.el.isConnected) return null;
    const own = Number(w.el.dataset.rows) || null;
    return { cells: Number(w.el.dataset.cells) || null, rows: Number(/span (\d+)/.exec(w.el.style.gridRow)?.[1]) || own, own };
  },
  pageIndex: () => dash.pageIndex,
  afterReload(fn) {
    afterLoad.push(fn);
  },
  notify,
  /**
   * A toast with Undo after a widget was removed (docs/widget-data.md §8.5): Undo puts it back
   * with what it stored (widget_restore). `args`: { plugin, id, config, at: { page, index } }, or
   * a list of them (Edit layout), put back one by one in order.
   */
  async undoRemove(text, args) {
    if (!(await toast(text, t("Undo")))) return;
    for (const one of [].concat(args)) {
      try {
        await restoreWidget({ invoke, notify }, one);
      } catch (e) {
        notify(e?.code === "ID_TAKEN" || e?.code === "CONFLICT" ? t("{error}. Put it back from Settings › Widget data.", { error: e.message }) : e?.message || String(e));
        return;
      }
    }
  },
  /** Smart layout's places for the page on show, with `size` given to one widget (smartPage). */
  smartPage,
  /** Where each place on the page on show is now: Map id → { x, y, w, h }. */
  places: () => new Map(lastPlaces),
  /**
   * Shows the page with `places` ([{ id, x, y, w, h }], not saved). Null goes back to the places
   * from before; with `kept` (they were just saved) a page that fits the screen keeps them.
   */
  previewPlaces(places, kept = false) {
    if (places && !dash.draftPlaces) fitBefore = dash.fitPlaces;
    if (!places && dash.draftPlaces) dash.fitPlaces = kept && dash.fitPlaces?.page === dash.draftPlaces.page ? { ...dash.fitPlaces, places: dash.draftPlaces.places } : fitBefore;
    dash.draftPlaces = places ? { page: dash.pageIndex, places: new Map(places.map((r) => [r.id, r])) } : null;
    relayout();
  },
  savePlaces,
  /** What the SDK measured of a widget's content, as Smart layout sees it (contentOf). */
  contentOf,
  /** A widget as the dashboard has it (layout_get): limits, priority, options' revision. */
  cfgOf: (id) => dash.layout.pages.flatMap((p) => p.widgets).find((w) => w.id === id),
};

/**
 * The update notice under the title bar. `asked`: the user checked from the tray, so it also
 * says when there is nothing new. A version hidden with ✕ is not offered again this session.
 */
let updateHidden = null;
function updateBar(u, asked) {
  const bar = $("#updateBar");
  const busy = u.state === "downloading" || u.state === "installing";
  const actions = [];
  let text;
  if (u.state === "available") {
    if (updateHidden === u.version && !asked) return;
    text = t("Glyx {version} is available.", { version: u.version });
    actions.push(h("button", { class: "btn small primary", onclick: () => invoke("update_install").catch((err) => settingsEnv.notify(err?.message || String(err))) }, t("Update & restart")));
  } else if (busy) {
    if (bar.hidden) return;
    const pct = u.total ? Math.round((u.downloaded / u.total) * 100) : 0;
    text = u.state === "installing" ? t("Installing the update…") : t("Downloading Glyx {version}… {pct}%", { version: u.version, pct });
  } else if (asked) {
    text = u.state === "error" ? t("Could not check for updates: {error}", { error: updateErrorText(u.error) }) : t("Glyx {version} is up to date.", { version: u.current });
  } else {
    // Only its own: the bar may be telling of widget updates (pluginUpdatesBar).
    if (u.state === "idle" && bar.dataset.kind !== "plugins") bar.hidden = true;
    return;
  }
  if (!busy) {
    actions.push(h("button", { class: "ibtn", title: t("Hide"), onclick: () => { updateHidden = u.version; bar.hidden = true; } }, "✕"));
  }
  bar.classList.toggle("warn", u.state === "error");
  bar.replaceChildren(h("span", { class: "spacer" }, text), ...actions);
  bar.dataset.kind = "app";
  bar.hidden = false;
}

/** The updates hidden with ✕ (their ids and versions): the bar comes back only for another one. */
let pluginUpdatesHidden = "";

/**
 * Tells on the update bar that widgets or mini apps have a newer version (plugin_updates.rs),
 * unless the bar is telling of Glyx's own update; Show opens Settings › About & updates.
 */
function pluginUpdatesBar(p) {
  const bar = $("#updateBar");
  const list = p?.updates || [];
  const key = list.map((u) => `${u.id}@${u.version}`).sort().join(",");
  const mine = bar.dataset.kind === "plugins";
  if (!bar.hidden && !mine) return;
  if (!list.length || key === pluginUpdatesHidden) {
    if (mine) bar.hidden = true;
    return;
  }
  const text = list.length === 1 ? t("{name} has an update.", { name: list[0].name }) : t("{n} widgets and mini apps have an update.", { n: list.length });
  bar.classList.remove("warn");
  bar.replaceChildren(h("span", { class: "spacer" }, text),
    h("button", { class: "btn small primary", onclick: () => { bar.hidden = true; openAppSettings(appSettingsEnv, { page: "about" }); } }, t("Show")),
    h("button", { class: "ibtn", title: t("Hide"), onclick: () => { pluginUpdatesHidden = key; bar.hidden = true; } }, "✕"));
  bar.dataset.kind = "plugins";
  bar.hidden = false;
}

// Settings › Gallery (app-settings.js) and the widget picker (settings.js) ask for the gallery with this event.
addEventListener("glyx:gallery", (e) => openGallery(e.detail?.tab, e.detail));
// Settings › About & updates and a widget's menu open the Widget lab with this one (Developer mode).
addEventListener("glyx:lab", (e) => labJs().then((m) => m.openLab({ vars: labVars, locale: LOCALE, timeZone: TIME_ZONE }, e.detail?.plugin)));

/**
 * What a widget's declared actions do (actions.js): tell the plugin, or save the option or the
 * variant they are bound to, like Settings would.
 */
function actionEnv(w) {
  return {
    send: (id, value) => post(w, { event: "action", data: { id, value } }),
    saveConfig: (key, value) => saveWidget(w.id, (base, widget) => [{ op: "set", path: `${base}/config`, value: { ...(widget.config || {}), [key]: value } }], settingsEnv),
    saveVariant: (value) => saveWidget(w.id, (base) => [{ op: "set", path: `${base}/variant`, value }], settingsEnv),
    // The page's own pick of an option (host.actions.choose): checked as host.config.patch is
    // (only "quick" options, values the schema takes), then saved the same way. Resolves true when saved.
    patchOption: (key, value) => calls.patchOption(w, key, value),
    refresh: () => manualRefresh(w.id),
    settings: () => openWidgetSettings(w.id, settingsEnv),
    openPanel: (route) => openPanel(w, route, null, panelEnv),
    fullscreen: () => (dash.focusId ? leaveFocus() : fillScreen(w.id)),
    focus: () => (dash.focusId ? [[t("Back to the dashboard"), leaveFocus]] // its right-click menu's
      : [[t("Focus on this widget"), () => enterFocus(w.id)], [t("Full screen"), () => fillScreen(w.id)]]),
    copy: (text) => itemEnv(w).copy(text),
  };
}

// Right-clicks in the main window: a widget's menu, the page's, the webview's editing one (context-menu.js).
watchRightClicks({
  actionsOf: (id) => byId.get(id)?.actions,
  widgetSettings: (id) => openWidgetSettings(id, settingsEnv),
  pageOff: isEditing,
  addWidget: () => openAddWidget(dash.pageIndex, settingsEnv),
  editLayout: () => editLayout(),
  refreshAll: () => refreshAllNow(),
  settings: () => openAppSettings(appSettingsEnv), mode: () => dash.layout.window.mode, cycleMode,
});
/**
 * The calls of every plugin page (frame-calls.js): the shell's dialogs, the player, the host;
 * a widget's own option edit saved as Settings saves.
 */
const calls = callAnswerer({
  invoke, ask, askPin, toast, videoCall,
  saveOptions: (w, patch) => saveWidget(w.id, (base, widget) => [{ op: "set", path: `${base}/config`, value: patchConfig(widget.config || {}, patch) }], settingsEnv, true),
  afterCall: (...a) => ext.afterCall(...a),
});

/** What a widget's item menu (item-menu.js) does; its actions go to the page it was opened on (`send`). */
function itemEnv(w, send = (msg) => post(w, msg)) {
  return {
    send: (id, item) => send({ event: "itemAction", data: { id, item } }),
    confirm: (text) => calls.confirmFor(w, text),
    open: (url) => invoke("plugin_call", { instanceId: w.id, method: "openUrl", args: { url } }).catch((e) => settingsEnv.notify(e?.message || String(e))),
    copy: (text) => invoke("clipboard_write", { text }).then(() => toast(t("Copied"))).catch((e) => settingsEnv.notify(e?.message || String(e))),
  };
}

/** Rows left on the page's screen (16 rows) below its last widget, for Add widget's size step; null when not known, or on more cells, where there is room beside too. */
function freeRows(pi) {
  if (ends.page !== pi || ends.rows == null || COLS > CELLS) return null;
  return 16 - (ends.rows % 16);
}

/** What a widget's panel (panel.js) needs from the dashboard. */
// The panel keeps the widget it was opened for; a card started over (a new version of its
// plugin) is the widget now, found by its id.
const live = (w) => byId.get(w.id) || w;
const panelEnv = {
  invoke,
  vars: (w) => widgetVars(live(w)),
  // The panel does what is done once per tick only for a widget with no card or hidden frame (§4.5).
  runner: (w) => !byId.has(w.id) && !headless.has(w.id),
  variant: (w) => lookOf(live(w)).variant ?? null,
  locale: LOCALE,
  timeZone: TIME_ZONE,
  answer: (f, m, reply) => calls.answer(f, m, reply),
  live,
  // An item menu of the page (panel, screen on the dashboard), drawn over its frame `el`.
  itemMenu: (w, m, el, send) => openItemMenu(live(w), m, el, itemEnv(live(w), send)),
  result: (w, data) => live(w).iframe && post(live(w), { event: "panelResult", data }), // none: a screen with no card here (openApp)
  // The panel's error line, worded as the card's: a full store names the widget (§5.3.7).
  errorText: (w, message, code) => (FULL.has(code) ? fullText(live(w), code, message) : message || t("Error")),
  openData: (w) => openDataSettings(w.cfg.plugin),
};

/** Theme for a Widget lab frame: the app's, or the dark or light one, at a text size. */
function labVars(theme, fontSize) {
  if (theme === "app") return { ...themeVars(), density: "comfortable", glass: root.dataset.glass || "", scale: SCALE[fontSize] || 1 };
  // "<skin>:<scheme>", or a scheme of the default skin.
  const [skin, scheme] = theme.includes(":") ? theme.split(":") : [DEFAULT_SKIN, theme];
  const probe = h("div", { "data-skin": skin, "data-theme": scheme, hidden: true });
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const vars = readVars(cs);
  probe.remove();
  return { ...vars, ...skinFields(skin, scheme), density: "comfortable", glass: "", scale: SCALE[fontSize] || 1 };
}
/** Edit layout, from the title bar's ⋯, the page's right-click menu and a tab's Grid… (`grid`: its menu of grids open). */
async function editLayout(grid = false) {
  if (isEditing()) return;
  // The page it edits shows (a mini app or the launcher steps aside, as the palette's Edit layout
  // can come from there); smart layout needs what each widget's content needs, measured on it.
  ext.dashboard();
  await contentOf(placed.map((p) => p.cfg)).catch(() => {});
  if (isEditing()) return;
  // The rows each widget needs for its content now, so the editor's cards keep their sizes.
  const fits = new Map([...byId].map(([id, w]) => [id, w.fit]));
  // The dashboard is only hidden while editing, so its widgets keep running; after Done the
  // ones still on the page carry on without reloading.
  (await layoutEditJs()).startEdit({
    invoke, grid: grid === true,
    notify: settingsEnv.notify,
    pageIndex: () => dash.pageIndex,
    fitOf: (id) => fits.get(id),
    // Smart layout in the editor: what each widget's content needs, and a screen's rows.
    contentOf,
    screenRows,
    cfgOf: (id) => dash.layout.pages.flatMap((p) => p.widgets).find((w) => w.id === id),
    done(saved, pi) {
      dash.pageIndex = pi;
      load();
    },
    // Widgets removed there get the drawer's Undo, all of them at once.
    undoRemove: (text, list) => settingsEnv.undoRemove(text, list),
  });
}
const appSettingsEnv = {
  invoke,
  listen,
  notify: settingsEnv.notify,
  refreshWidget: settingsEnv.refreshWidget,
  reloadWidget: (id) => settingsEnv.reloadWidget(id),
  /** Settings › Folders: "retry" or "default" while the data folder chosen is missing. */
  dataFolder,
  /** This computer's wallpaper (wallpaper.rs): with an argument, shows that one (null: none). */
  wallpaper: (w) => settingsEnv.wallpaper(w),
  /** Shows theme and window opacity without saving; null goes back to the saved ones. */
  previewTheme(draft) {
    if (!saved) saved = { theme: dash.layout.theme, window: dash.layout.window };
    // The draft's theme is all of it: an accent or skin it leaves out is the default, not the saved one.
    dash.layout.theme = draft ? { ...draft.theme } : saved.theme;
    dash.layout.window = draft ? { ...saved.window, ...draft.window } : saved.window;
    if (!draft) saved = null;
    applyTheme();
  },
  openWidget: (id) => openWidgetSettings(id, settingsEnv),
  /**
   * The page shown now, for Settings › Colors: its name and its own skin id (null when it follows
   * the app's). Settings previews the app's skin, so a page with its own would mask it once saved;
   * the Skin setting says so and offers to clear it (clearPageSkin).
   */
  currentPage: () => ({ name: dash.layout.pages[dash.pageIndex]?.name || "", skin: dash.layout.pages[dash.pageIndex]?.theme?.skin || null }),
  /** Clears the shown page's own skin so it follows the app skin again (setPageSkin), written at once. */
  clearPageSkin: () => setPageSkin(dash.pageIndex, null),
};
watchFocusDrag();
// What the modules split from main.js ask of it (dash-state.js board).
Object.assign(board, { relayout, tellContext, applyLook, applyTheme, showPage, smartPage, toggleFullscreen, editLayout, preview: settingsEnv.preview });
let saved = null;
// Add widget is a button in the title bar: a row under the widgets took a row of the page.
$("#btnAdd").onclick = () => openAddWidget(dash.pageIndex, settingsEnv);
// Mini apps, the launcher and the command palette (extensions.js).
const ext = extensionsHost({
  invoke, byId, headless, post, windowSeen,
  layout: () => dash.layout,
  pageIndex: () => dash.pageIndex,
  goPage: showPage,
  // A command starts and drops hidden frames; an open screen's `runner` follows them (contextPanel).
  syncHeadless: () => (syncHeadless(), contextPanel()),
  panelEnv: () => panelEnv,
  settingsEnv: () => settingsEnv,
  addWidget: (q) => openAddWidget(dash.pageIndex, settingsEnv, q),
  settings: () => openAppSettings(appSettingsEnv),
  gallery: (tab) => openGallery(tab || "templates"),
  theme: () => switchTheme(),
  refresh: () => refreshAllNow(),
  notify: (m) => settingsEnv.notify(m),
  confirm: (w, q, ok) => calls.confirmOnce(w, q, ok),
});
$("#btnApps").onclick = () => ext.launcher();
$("#btnSearch").onclick = () => ext.palette();
listen("glyx:palette", (e) => ext.palette(e.payload));
listen("glyx:open-app", (e) => ext.openPlugin(e.payload));
// A task of the taskbar's jump list (app_launch.rs open_view): the palette (with text typed in),
// Settings, Add a widget; nothing while a dialog is open, as Ctrl+K.
function openView(v) {
  if (!v?.what || document.querySelector(".scrim, .appset, .modal")) return;
  if (v.what === "palette") ext.palette({ text: v.text });
  else if (v.what === "settings") openAppSettings(appSettingsEnv);
  else if (v.what === "add-widget") openAddWidget(dash.pageIndex, settingsEnv);
}
listen("glyx:view", (e) => openView(e.payload));

// The pet's host side (pet.js): its env, its menu, what widgets share.
const pet = petHost({
  invoke, edit, text, patchConfig,
  settingsEnv: () => settingsEnv,
  openSettings: (page) => openAppSettings(appSettingsEnv, { page }),
  vars: () => ({ ...themeVars(), density: "comfortable", glass: "", scale: 1 }),
  answer: (f, m, reply) => calls.answer(f, m, reply),
  layout: () => dash.layout,
});

$("#btnRefresh").onclick = () => refreshAllNow();
$("#btnMin").onclick = () => invoke("window_action", { action: "minimize" });
$("#btnClose").onclick = () => invoke("window_action", { action: "hide" });
/** `saveApp(path, value)` saves an app-level key of glyx.yml (e.g. `/window/mode`) without opening Settings; loadNow reads with what it has not saved yet. */
const { save: saveApp, read: readLayout } = appSaves(() => settingsEnv);
/**
 * The window's mode one step on: normal -> on top -> pinned to the desktop -> normal. Written to
 * glyx.yml too, or the next config reload (any saved setting) would unpin.
 */
async function cycleMode() {
  dash.layout.window.mode = await invoke("window_action", { action: "cycle-mode" });
  // The host put back the backdrop of the app's skin; the one of the page shown goes back on.
  dash.appliedBackdrop = null;
  applyTheme();
  saveApp("/window/mode", dash.layout.window.mode);
}
/** "Same as Windows" or "By time of day" that switching light or dark left (togglePreset). */
let toggledFrom = null;
/** Light or dark, from the title bar's ⋯ and the palette. */
function switchTheme() {
  // A skin with one scheme has nothing to switch to (its row in the ⋯ menu is off, and says so).
  if (skinOf(root.dataset.skin).schemes.length < 2) return;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  // A moment that sets light or dark: changed until it ends, nothing written (docs/moments.md §5).
  const held = holdPreset(dash.layout.moments, heldPreset, root.dataset.theme, root.dataset.skin, dark);
  if (held) return (heldPreset = held), applyTheme();
  [dash.layout.theme.preset, toggledFrom] = togglePreset(dash.layout.theme.preset, root.dataset.theme, toggledFrom, dash.layout.theme.skin || DEFAULT_SKIN, dark);
  applyTheme();
  saveApp("/theme/preset", dash.layout.theme.preset);
}
// The title bar's ⋯ (context-menu.js): Edit layout, the window's mode, light or dark, Settings.
watchMoreButton($("#btnMore"), {
  editing: isEditing, mode: () => dash.layout.window.mode, skin: () => skinOf(root.dataset.skin), dark: () => root.dataset.theme === "dark",
  settings: () => openAppSettings(appSettingsEnv), editLayout, cycleMode, switchTheme,
  ...watchTitleBar({ dashboard: () => ext.dashboard(), save: (on) => saveApp("/window/autoHideTitle", on) }),
});
// Esc leaves full screen, from either of its steps, when nothing was open to take the key, noted
// as it came in: a menu, dialog, drawer, screen or panel closes on it before it bubbles there.
let escOver = false;
addEventListener("keydown", (e) => e.key === "Escape"
  && (escOver = !!document.querySelector(".act-menu, .modal, .scrim, .appset, .gal, .lab, .pl, .lnv, .wpanel, .wscreen:not([hidden]), .adrawer:not([hidden])")), true);
document.addEventListener("keydown", (e) => {
  // Esc leaves Focus, unless something over it took the key (escOver: it is gone by now).
  if (e.key === "Escape" && inFocus() && !e.defaultPrevented && !escOver) leaveFocus();
  else if (e.key === "Escape" && document.body.matches(".fullscreen:not(.editing)") && !escOver && !e.defaultPrevented
    && !e.target.matches?.("input, textarea, select, [contenteditable]")) toggleFullscreen();
  // F2 renames the page shown, as in a file list; Edit layout has its own (layout-edit.js).
  if (e.key === "F2" && !dash.renaming && !document.body.classList.contains("editing") && !document.querySelector(".scrim, .appset, .gal, .lab")
    && !e.target.matches?.("input, textarea, select, [contenteditable]") && tabOf(dash.pageIndex) && !$("#tabs").hidden) {
    (e.preventDefault(), renamePage(tabOf(dash.pageIndex), dash.pageIndex));
  }
  if (e.ctrlKey && e.key.toLowerCase() === "k" && !document.querySelector(".scrim, .appset, .modal")) (e.preventDefault(), ext.palette());
  if (e.key === "F5" || (e.ctrlKey && e.key.toLowerCase() === "r")) {
    e.preventDefault();
    refreshAllNow();
  }
});
new ResizeObserver(() => {
  relayoutSoon();
  // The dashboard's size, not the window's: a notice above it shrinks it with no resize event. A page that fits the screen fits the new one (none before the first load).
  if (dash.layout?.pages[dash.pageIndex]?.mode === "fit" && dash.fitPlaces?.rows !== screenRows()) fitPageSoon();
}).observe($("#dash"));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (dash.layout?.theme.preset === "system") applyTheme();
});

listen("glyx:tick", (e) => onTick(e.payload));
listen("glyx:state", (e) => tellState(e.payload));
listen("glyx:source", (e) => tellSource(e.payload));
listen("glyx:clock", (e) => onClock(e.payload));
listen("glyx:alarm", (e) => onAlarm(e.payload));
// A pack of a plugin started or finished downloading, or was removed (docs/packs.md): its pages
// read their packs again, and an open Settings shows the new state.
listen("glyx:packs", (e) => {
  const plugin = e.payload?.plugin;
  if (!plugin) return;
  tell(plugin, { event: "packs" });
  window.dispatchEvent(new CustomEvent("glyx-packs", { detail: { plugin } }));
});
// Settings shows a draft of the tray and pills: a widget it gives one runs off its page too.
listen("glyx:routes", (e) => {
  if (!dash.layout || !Array.isArray(e.payload)) return;
  dash.layout.routed = e.payload;
  syncHeadless();
});
listen("glyx:resume", () => resume());
// Glyx is about to go (Quit, an update, a restart): the pages hand over what they hold, then the host is told.
listen("glyx:settle", (e) => hostSettle(e.payload));
listen("glyx:config", () => load().catch(reportError));
listen("glyx:update", (e) => updateBar(e.payload, false));
listen("glyx:update-checked", (e) => updateBar(e.payload, true));
listen("glyx:plugin-updates", (e) => pluginUpdatesBar(e.payload));
// An update installed: the bar no longer offers it.
listen("glyx:config", () => invoke("plugin_updates").then(pluginUpdatesBar).catch(() => {}));
listen("glyx:import", (e) => showImport(e.payload));
setInterval(renderSync, 30000);
// The part of the day: the skin changes at dawn, day, dusk and night (and the "time" preset with it).
// A new day too, for the skin's line on the Clock (Tết's count of days).
let themedDay = new Date().toDateString();
setInterval(() => {
  const day = new Date().toDateString();
  if (!dash.layout || isEditing()) return;
  // A moment that starts opens its page and brings its theme (docs/moments.md §5).
  const moved = syncMoment();
  if (moved || todOf() !== root.dataset.tod || day !== themedDay) {
    themedDay = day;
    applyTheme();
  }
  if (moved === "page") renderTabs(), renderPage();
}, 60000);
const welcomeEnv = { invoke, openGallery, apps: () => galleryJs().then((g) => g.welcomeApps()), install: (link) => invoke("gallery_open", { link }).catch(() => {}) };
// A link that launched Glyx may have come first (it goes first); else a first run's welcome.
load()
  .then(() => (watchDrops(importEnv), ext.restoreScreens(), ext.openPlugin(), invoke("view_pending").then(openView, () => {}), invoke("import_pending")))
  .then((s) => (s ? showImport(s) : welcomeJs().then((m) => m.maybeWelcome(welcomeEnv))))
  .catch(reportError);
