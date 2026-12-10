// The tabs of the pages in the title bar: one opens its page, double-click (or F2) renames it,
// right-click gives its menu (tab-menu.js: its skin, Rename, Delete), and + adds a page. What
// they change is written to glyx.yml at once (config.js edit). Out of main.js: the pages and the
// one shown are dash-state.js's (`dash.layout`, `dash.pageIndex`), and showing a page or the
// theme is asked of the dashboard (`board`).

import { h, icon } from "./dom.js";
import { edit } from "./config.js";
import { lazy } from "./dialog.js";
import { invoke, notify } from "./host.js";
import { t } from "./i18n.js";
import { dash, board } from "./dash-state.js";

const tabMenuJs = lazy(() => import("./tab-menu.js"));
const $ = (sel) => document.querySelector(sel);
/** What a write to glyx.yml needs of its caller (config.js): the host, and where an error is said. */
const ENV = { invoke, notify };

/** Draws the tabs of the pages, the one shown marked, and + after them. */
export function renderTabs() {
  const tabs = $("#tabs");
  tabs.replaceChildren(
    ...dash.layout.pages.map((p, i) => {
      const tab = h("button", {
        class: `tab${i === dash.pageIndex ? " on" : ""}`, title: t("Click to open, double-click to rename, right-click for its skin"), onclick: () => board.showPage(i) }, p.name);
      tab.ondblclick = () => renamePage(tab, i);
      tab.oncontextmenu = (e) => { e.preventDefault(); tabMenu(tab, i); };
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

/** Adds an empty page at the end of glyx.yml, opens it and lets the user name it. */
async function addPage() {
  let page, at;
  const ok = await edit(ENV, (s) => {
    const pages = s.config.pages || [];
    let n = (at = pages.length) + 1;
    while (pages.some((p) => p.name === t("Page {n}", { n }))) n++;
    page = { name: t("Page {n}", { n }), widgets: [] };
    return [s.config.pages ? { op: "insert", path: "/pages/-", value: page } : { op: "set", path: "/pages", value: [page] }];
  });
  if (!ok) return;
  const open = () => {
    // The reload may not bring the page (a config error keeps the previous layout).
    if (dash.layout.pages[at]?.name !== page.name) return;
    board.showPage(at);
    renamePage($("#tabs").children[at], at);
  };
  // The new layout may already be here when the save returns.
  if (dash.layout.pages.length > at) open();
  else dash.afterLoad.push(open);
}

/** The right-click menu of page `pi`'s tab (tab-menu.js). */
async function tabMenu(tab, pi) {
  const { openTabMenu, deletePage, setPageOwn } = await tabMenuJs();
  openTabMenu(tab, {
    page: dash.layout.pages[pi],
    appSkin: dash.layout.theme.skin,
    rename: () => renamePage($("#tabs").children[pi], pi),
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
