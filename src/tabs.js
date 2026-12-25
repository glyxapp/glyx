// The tabs of the pages in the title bar: one opens its page, double-click (or F2) renames it,
// right-click gives its menu (tab-menu.js: its skin, Rename, Delete, Move to profile), and + adds
// a page. The tabs are the pages of the profile shown, which is the page open's, and the button
// before them chooses another profile (profile-menu.js, docs/profiles.md §4.2). What they change
// is written to glyx.yml at once (config.js edit). Out of main.js: the pages and the one shown
// are dash-state.js's (`dash.layout`, `dash.pageIndex`), and showing a page or the theme is asked
// of the dashboard (`board`).

import { h, icon } from "./dom.js";
import { edit } from "./config.js";
import { lazy } from "./dialog.js";
import { invoke, notify } from "./host.js";
import { t } from "./i18n.js";
import { dash, board } from "./dash-state.js";
import { CELLS } from "./grid.js";
import { gridOf } from "./page-grid.js";
import { profilesOf, profileOf, pagesIn, profileName, rememberPage } from "./profiles.js";

const tabMenuJs = lazy(() => import("./tab-menu.js"));
const profileMenuJs = lazy(() => import("./profile-menu.js"));
const $ = (sel) => document.querySelector(sel);
/** What a write to glyx.yml needs of its caller (config.js): the host, and where an error is said. */
const ENV = { invoke, notify };

/** The tab of each page drawn, by its index in the layout. */
const tabFor = new Map();
/** The tab of page `pi`, while its profile is the one shown. */
export const tabOf = (pi) => tabFor.get(pi) || null;

/** Draws the profile button, the tabs of the profile shown's pages, the one open marked, and + after them. */
export function renderTabs() {
  const tabs = $("#tabs");
  const shown = profileOf(dash.layout, dash.pageIndex);
  rememberPage(dash.layout, dash.pageIndex);
  renderProfile(shown);
  tabFor.clear();
  tabs.replaceChildren(
    ...pagesIn(dash.layout, shown).map((i) => {
      const p = dash.layout.pages[i];
      const tab = h("button", {
        class: `tab${i === dash.pageIndex ? " on" : ""}`, title: t("Click to open, double-click to rename, right-click for its skin"), onclick: () => board.showPage(i) }, p.name);
      tab.ondblclick = () => renamePage(tab, i);
      tab.oncontextmenu = (e) => { e.preventDefault(); tabMenu(tab, i); };
      tabFor.set(i, tab);
      return tab;
    }),
    h("button", { class: "tab tab-add", title: t("Add a page"), onclick: addPage }, icon("plus")),
  );
  tabs.hidden = false;
  // In a narrow window the tabs scroll (with no scrollbar): the page shown stays in sight, and
  // the mouse wheel moves them sideways.
  tabs.querySelector(".tab.on")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  if (!tabs.onwheel) {
    tabs.onwheel = (e) => {
      if (tabs.scrollWidth <= tabs.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      tabs.scrollLeft += e.deltaY;
    };
  }
}

/**
 * The profile button before the tabs: the profile shown, with its computer's name when another
 * computer made it; a click opens its menu (docs/profiles.md §4.2).
 */
function renderProfile(shown) {
  const btn = $("#profileBtn");
  if (!btn || dash.renamingProfile) return;
  const p = profilesOf(dash.layout).find((x) => x.id === shown);
  btn.replaceChildren(h("span", { class: "prof-name" }, profileName(p, dash.layout.computer)), icon("down"));
  btn.title = t("Profile: the pages shown. Click for the others");
  btn.hidden = false;
  btn.onclick = () => profileMenuJs().then((m) => m.openProfileMenu(btn, { env: ENV, renderTabs }));
}

/** Adds an empty page at the end of glyx.yml, in the profile shown, opens it and lets the user name it. */
async function addPage() {
  const shown = profileOf(dash.layout, dash.pageIndex);
  const page = await addPageIn(ENV, shown);
  if (page) whenLoaded(page, (at) => renamePage(tabOf(at), at));
}

/**
 * Writes an empty page to the end of glyx.yml, in profile `profile` (""/one glyx.yml lacks: none
 * named), on the grid of the page shown, so its cards are as large. `extra(s)` gives patches written with it (a new profile's). Returns { at, name }, or null.
 */
export async function addPageIn(env, profile, extra = () => []) {
  let made = null;
  const grid = gridOf(dash.layout?.pages?.[dash.pageIndex]);
  const ok = await edit(env, (s) => {
    const pages = s.config.pages || [];
    const more = extra(s);
    if (!more) return false;
    const known = more.profile || ((s.config.profiles || []).some((p) => p.id === profile) ? profile : null);
    let n = pages.length + 1;
    while (pages.some((p) => p.name === t("Page {n}", { n }))) n++;
    const page = { name: t("Page {n}", { n }), ...(known ? { profile: known } : {}), ...(grid === CELLS ? {} : { grid }), widgets: [] };
    made = { at: pages.length, name: page.name };
    return [...(more.ops || []), s.config.pages ? { op: "insert", path: "/pages/-", value: page } : { op: "set", path: "/pages", value: [page] }];
  });
  return ok ? made : null;
}

/** Opens the page `made` (addPageIn) once the layout has it, then runs `then(at)`. */
export function whenLoaded(made, then = () => {}) {
  const open = () => {
    // The reload may not bring the page (a config error keeps the previous layout).
    if (dash.layout.pages[made.at]?.name !== made.name) return;
    board.showPage(made.at);
    then(made.at);
  };
  // The new layout may already be here when the save returns.
  if (dash.layout.pages.length > made.at) open();
  else dash.afterLoad.push(open);
}

/** The right-click menu of page `pi`'s tab (tab-menu.js). */
async function tabMenu(tab, pi) {
  const { openTabMenu, deletePage, setPageOwn, setPageProfile } = await tabMenuJs();
  const here = profileOf(dash.layout, pi);
  const others = (dash.layout.profiles || []).filter((p) => p.id !== here).map((p) => ({ id: p.id, name: profileName(p, dash.layout.computer) }));
  openTabMenu(tab, {
    page: dash.layout.pages[pi],
    appSkin: dash.layout.theme.skin,
    rename: () => renamePage(tabOf(pi), pi),
    grid: () => {
      if (pi !== dash.pageIndex) board.showPage(pi);
      board.editLayout(true);
    },
    profiles: others,
    moveTo: (id) => setPageProfile(dash.layout.pages, pi, ENV, id),
    skin: (id) => setPageSkin(pi, id),
    keepHere: (on) => setPageOwn(dash.layout.pages, pi, ENV, on),
    // The page shown stays shown; the one deleted gives way to the one before it.
    // gives back how to undo that if the write fails.
    remove: dash.layout.pages.length > 1 ? () => deletePage(dash.layout.pages, pi, ENV, () => {
      const was = dash.pageIndex;
      if (dash.pageIndex >= pi && dash.pageIndex > 0) dash.pageIndex--;
      return () => (dash.pageIndex = was);
    }) : null,
  });
}

/** Gives page `pi` skin `id` (null: the app's), shown at once and written to glyx.yml. */
export async function setPageSkin(pi, id) {
  const page = dash.layout.pages[pi];
  const was = page.theme;
  page.theme = id ? { ...page.theme, skin: id } : undefined;
  if (pi === dash.pageIndex) board.applyTheme();
  // The page is found by its place in glyx.yml, which is only right while it still has its name
  // there; null when it is not.
  const opsIn = (s) => {
    const there = s?.config.pages?.[pi];
    if (there?.name !== page.name) return null;
    const theme = there.theme;
    return id ? [{ op: "set", path: `/pages/${pi}/theme/skin`, value: id }]
      : theme?.skin ? [{ op: "remove", path: Object.keys(theme).length > 1 ? `/pages/${pi}/theme/skin` : `/pages/${pi}/theme` }] : [];
  };
  const gone = () => notify(t("Page \"{name}\" was changed in glyx.yml in the meantime; choose its skin again.", { name: page.name }));
  // glyx.yml changed between the read and the write (another save): the patch is made again
  // against the new file (config.js edit).
  const ok = await edit(ENV, (s) => opsIn(s) ?? (gone(), false));
  if (!ok) {
    page.theme = was;
    if (pi === dash.pageIndex) board.applyTheme();
  }
}

/** Swaps a tab for a text box; Enter or leaving it saves the new name, Esc keeps the old one. */
export function renamePage(tab, pi) {
  const old = dash.layout.pages[pi].name;
  const input = h("input", { class: "f-input etab-input", value: old, "aria-label": t("Page name") });
  let done = false;
  dash.renaming = true;
  const finish = async (keep) => {
    if (done) return;
    done = true;
    dash.renaming = false;
    const name = input.value.trim();
    if (!keep || !name || name === old) return renderTabs();
    const page = dash.layout.pages[pi];
    if (page) page.name = name;
    renderTabs();
    // The page is found by its place in glyx.yml, which is only right while it still has the old name there.
    const ok = await edit(ENV, (s) => {
      if (s.config.pages?.[pi]?.name !== old) return notify(t("Page \"{name}\" was changed in glyx.yml in the meantime; rename it again.", { name: old })), false;
      // Moments that open this page follow it to its new name (docs/moments.md §3).
      const follow = (s.config.moments || []).flatMap((m, i) => (m.page === old ? [{ op: "set", path: `/moments/${i}/page`, value: name }] : []));
      return [{ op: "set", path: `/pages/${pi}/name`, value: name }, ...follow];
    });
    if (!ok && page) {
      page.name = old;
      renderTabs();
    }
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
  tab.replaceWith(input);
  input.focus();
  input.select();
}
