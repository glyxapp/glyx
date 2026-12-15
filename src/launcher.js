// The launcher (docs/extension-kinds.md §3.3): every mini app installed, as a grid that takes the
// place of the page, like a tab of its own, opened from the title bar's Mini apps button. A tile
// opens the app's screen as a card of it on the pages, or with none as the app's own instance
// (§3.6, apps.js appTarget), and then also offers to add its widget. An app whose own instance
// needs setup says so; one with only a screen (no widget) cannot run yet: it is listed, and says
// so. Clicking a page's tab, the button again, or Esc goes back to the page.

import { h, icon } from "./dom.js";
import { showMenu, closeMenu } from "./context-menu.js";
import { appArt } from "./app-icons.js";
import { text } from "./text.js";
import { runningScreens, showDashboard, watchScreens } from "./screen.js";
import { appTarget, ownOf } from "./apps.js";
import { t } from "./i18n.js";

let view = null;

/**
 * Shows the grid, or goes back to the page when it is showing. `env`: { invoke, layout(): the
 * dashboard's layout (layout_get), open(id, surface) (a card's id or an app's own instance's),
 * addWidget(query) }.
 */
export async function openLauncher(env) {
  if (view) return view.close();
  let plugins = {};
  try {
    plugins = (await env.invoke("plugin_manifests")) || {};
  } catch {}
  if (view) return;
  const layout = env.layout();
  /** Widgets that are cards of an app, by plugin: [{ id, title, page }]. */
  const cards = new Map();
  for (const page of layout?.pages || []) {
    for (const w of page.widgets || []) {
      if (!w.app) continue;
      if (!cards.has(w.plugin)) cards.set(w.plugin, []);
      cards.get(w.plugin).push({ id: w.id, title: w.title, page: page.name, pageIndex: layout.pages.indexOf(page), app: w.app });
    }
  }
  const apps = Object.entries(plugins)
    .filter(([, m]) => Array.isArray(m.kinds) && m.kinds.includes("app"))
    .flatMap(([pid, m]) => (m.contributes?.apps || []).map((a) => ({ pid, m, a })))
    .sort((x, y) => nameOf(x).localeCompare(nameOf(y)));

  const win = document.getElementById("win");
  const button = document.getElementById("btnApps");
  // An app shown in place of the dashboard steps behind; its tab brings it back.
  showDashboard();
  const grid = h("div", { class: "lnv-grid", role: "group", "aria-label": t("Installed mini apps") }, ...apps.map(tile));
  gridKeys(grid);
  const more = env.gallery ? h("button", { class: "btn small", onclick: () => (close(), env.gallery("apps")) }, icon("store"), t("Get more")) : "";
  const box = h("section", { class: "lnv", role: "region", "aria-label": t("Mini apps") },
    h("div", { class: "lnv-in" },
      h("header", { class: "lnv-head" },
        h("div", {}, h("h2", {}, t("Mini apps"), h("span", { class: "lnv-n" }, String(apps.length))),
          h("p", {}, t("Click an app to open it. Right-click for more."))),
        more),
      apps.length ? grid : h("p", { class: "lnv-empty" }, t("No mini app is installed yet. More are in the Gallery."))));

  function close() {
    closeMenu();
    unwatch();
    removeEventListener("keydown", onKey);
    for (const id of ["tabs", "appTabs"]) document.getElementById(id)?.removeEventListener("click", close, true);
    box.remove();
    win.classList.remove("apps-open");
    button?.setAttribute("aria-pressed", "false");
    view = null;
  }
  // Esc is the grid's unless something over it took the key: a page screen behind the grid stays
  // in the document, hidden, so only a screen shown counts; a dialog closing on Esc has taken its
  // element away by now, which leaves the key aimed at an element no longer there.
  const onKey = (e) => e.key === "Escape" && !e.defaultPrevented && !(e.target instanceof Node && !e.target.isConnected)
    && !document.querySelector(".modal, .scrim, .wscreen:not([hidden]), .wpanel, .pl, .appset, .gal, .lab") && close();
  addEventListener("keydown", onKey);
  // An app opened or closed while the grid shows (its window's ✕, its tab's, the palette): the
  // tiles say "Running" as it is now, the focus staying on the tile it was on.
  const unwatch = watchScreens(() => {
    const at = [...grid.children].indexOf(document.activeElement);
    grid.replaceChildren(...apps.map(tile));
    if (at >= 0) grid.children[at]?.focus({ preventScroll: true });
  });
  // A page's tab, or an open app's, takes the place of the grid.
  for (const id of ["tabs", "appTabs"]) document.getElementById(id)?.addEventListener("click", close, true);
  win.append(box);
  box.style.top = `${document.querySelector(".titlebar").getBoundingClientRect().bottom - win.getBoundingClientRect().top}px`;
  win.classList.add("apps-open");
  button?.setAttribute("aria-pressed", "true");
  view = { close };
  // From the keyboard, the arrows go on from the first tile.
  grid.querySelector(".lnv-tile")?.focus({ preventScroll: true });

  function tile({ pid, m, a }) {
    const mine = cards.get(pid) || [];
    const hasWidget = !!a.widget;
    const surfaces = a.screen?.surfaces || [];
    const name = nameOf({ m, a });
    // Its first card, else its own instance (one that needs setup opens nothing).
    const target = hasWidget ? appTarget(layout, pid) : null;
    const open = (surface) => {
      close();
      env.open(target.id, surface);
    };
    // Running already: the tile goes to it, where it is (one per app, screen.js).
    const running = runningScreens().find((r) => r.plugin === pid);
    const pages = [...new Set(mine.map((c) => c.page))];
    const [where, tone] = running ? [running.surface === "window" ? t("Running in a window") : t("Running in Glyx"), "run"]
      : mine.length ? [t("On {pages}", { pages: pages.join(", ") }), ""]
      : ownOf(layout, pid)?.app ? [t("Not on a page"), ""]
      : target?.error ? [t("Needs setup: {error}", target), "warn"]
      : hasWidget ? [t("Its widget is not on a page"), "warn"] : [t("Opens in a later version of Glyx"), "warn"];
    const usable = hasWidget && !!target?.id;
    const first = running?.surface || surfaces[0];

    // Everything a tile can do, likeliest first: shown by ⋯, a right-click, the Menu key or Shift+F10.
    function items() {
      const list = [];
      if (usable) {
        list.push([running ? t("Go to {name}", { name }) : t("Open"), () => open(first), true, first === "window" ? "m-window" : "out"]);
        for (const s of surfaces) if (s !== first) list.push([s === "window" ? t("Open in a window") : t("Open in Glyx"), () => open(s), "", s === "window" ? "m-window" : "grid"]);
      }
      const go = [];
      const seen = new Set();
      for (const c of mine) {
        if (c.pageIndex < 0 || seen.has(c.pageIndex) || !env.goPage) continue;
        seen.add(c.pageIndex);
        go.push([t("Go to its card on {page}", c), () => (close(), env.goPage(c.pageIndex)), "", "layout"]);
      }
      if (hasWidget) go.push([t("Add a card to this page…"), () => (close(), env.addWidget(text(m.name))), "", "plus"]);
      if (go.length) list.push(null, ...go);
      if (usable) list.push(null, [t("Create a desktop shortcut"), () => shortcut(pid, name), "", "m-shortcut"]);
      // Everything about it, its pictures and what it may do (plugin-detail.js).
      const openApp = usable ? () => env.open(target.id, first) : null;
      list.push(null, [t("Details"), () => (close(), import("./plugin-detail.js").then((d) => d.openPluginDetail(pid, { env, openApp }))), "", "store"]);
      return list;
    }

    const dots = h("button", { class: "ibtn lnv-more", title: t("More"), "aria-label": t("More for {name}", { name }), "aria-haspopup": "menu",
      onclick: (e) => { e.stopPropagation(); const r = dots.getBoundingClientRect(); showMenu(items(), r.right, r.bottom + 4, dots, { rightAlign: true, cls: "lnv-menu" }); } }, "⋯");
    // Only its icon and name show; what it is and where it is are in the tooltip.
    const tip = [name, text(m.summary) || text(m.description), where].filter(Boolean).join("\n");
    // A button to assistive tech (Enter and Space open it), off when it cannot open.
    const el = h("article", { class: `lnv-tile${usable ? "" : " off"}${running ? " running" : ""}${tone === "warn" ? " warn" : ""}`, tabindex: "0", role: "button",
      "aria-disabled": usable ? null : "true", "aria-label": `${name}, ${where}`, title: tip },
      h("span", { class: "lnv-icon", "aria-hidden": "true" }, appArt(pid, a.id, m, name), running ? h("i", { class: "lnv-run" }) : ""),
      h("b", {}, name),
      dots);
    el.oncontextmenu = (e) => { e.preventDefault(); showMenu(items(), e.clientX, e.clientY, el, { cls: "lnv-menu" }); };
    el.onclick = () => usable && open(first);
    el.onkeydown = (e) => {
      if (e.target !== el) return;
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        return showMenu(items(), r.left + 16, r.top + 40, el, { cls: "lnv-menu" });
      }
      if (usable && (e.key === "Enter" || e.key === " ")) (e.preventDefault(), open(first));
    };
    return el;
  }
}

/** Arrow keys move between the tiles as they are laid out (a row is the tiles level with the first), Home and End to the ends. */
function gridKeys(grid) {
  grid.addEventListener("keydown", (e) => {
    const tiles = [...grid.querySelectorAll(".lnv-tile")];
    const at = tiles.indexOf(e.target);
    if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const cols = Math.max(1, tiles.filter((x) => x.offsetTop === tiles[0].offsetTop).length);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + cols, ArrowUp: at - cols, Home: 0, End: tiles.length - 1 }[e.key];
    if (to == null || to < 0 || to >= tiles.length) return;
    e.preventDefault();
    tiles[to].focus();
  });
}

/** A shortcut on the desktop that opens `plugin`'s app in its window (app_launch.rs). */
async function shortcut(plugin, name) {
  try {
    const path = await window.__TAURI__.core.invoke("app_shortcut", { plugin, name });
    toastSoon(t("A shortcut to {name} is on your desktop ({file}). It opens {name}, starting Glyx if it is not running.", { name, file: path.split(/[\\/]/).pop() }));
  } catch (err) {
    toastSoon(t("Cannot make the shortcut: {error}", { error: err?.message || err }));
  }
}
const toastSoon = (text) => import("./dialog.js").then((d) => d.toast(text));

/** Goes back to the page if the grid is showing (a page was chosen another way, a reload). */
export function closeLauncher() {
  view?.close();
}

const nameOf = ({ m, a }) => text(a?.name) || text(m.name) || "";
