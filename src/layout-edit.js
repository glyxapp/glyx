// Edit layout (docs/settings.md §7.5): arrange a page's widgets on its grid of 24, 36 or 48 cells, then
// save once. While editing, widgets are drawn as light cards without their iframes, so dragging
// is smooth and no plugin reloads until the new layout is saved.
//
// Everything is pointer-driven (no HTML5 drag and drop, which WebView2 hands to the native
// file-drop handler): drag a card to move it (its left edge snaps to other cards' edges and to
// ¼ ⅓ ½ of the page; Alt drags freely), its right or bottom edge to size it (the size is then
// the user's: Fixed). Cards never overlap: a card in the way moves down, and cards move up
// rather than hang under a gap. ✦ Smart layout sizes and places every card from its content
// (src/smart-layout.js); a page is Dynamic (as tall as it needs) or Fit screen (one screen).
//
// A stack (widgets next to each other in the page's list with one `stack` name,
// docs/widget-architecture.md §13.22) is one card listing its widgets: it moves and resizes as
// one. A card dropped on the middle of another joins it in a stack; a widget dragged out of the
// list (or ↥) leaves it.

import { pickWidget } from "./settings.js";
import { CELLS, COLS, NEAT_COLS, ROW, TIER_ROWS, setGrid, fitRow, rowsFor, rowsPx, sizeLimits, snapCols, snapRows, tierLabel, widgetCells, widgetRows } from "./grid.js";
import { smartLayout, tierLayout, placeAll, report, settleAround, snapLeft, fillGaps, fitOf as contentFit } from "./smart-layout.js";
import { gridChoices, gridOf, otherGrids, overflows, reflow } from "./page-grid.js";
import { pagesIn, profileOf } from "./profiles.js";
import { menuItem, popMenu } from "./context-menu.js";
import { read, commit, PLACE_KEYS } from "./config.js";
import { ask } from "./dialog.js";
import { h } from "./dom.js";
import { holdFree } from "./hold-free.js";
import { t } from "./i18n.js";

/**
 * @typedef {{ invoke: Function, notify(m: string): void, pageIndex(): number,
 *   fitOf(id: string): number | undefined, cfgOf(id: string): object | undefined,
 *   contentOf(cfgs: object[]): Promise<Map<string, object>>, screenRows(): number,
 *   done(saved: boolean, pageIndex: number): void, grid?: boolean,
 *   undoRemove?(text: string, widgets: object[]): void }} Env
 */

/** The dashboard's gap (.dash row-gap), read again on every place() so cards sit as they will. */
let GAP = 14;

let session = null;

export function isEditing() {
  return !!session;
}

/** @param {Env} env */
export async function startEdit(env) {
  if (session) return;
  const s = await read(env);
  if (!s) return;
  if (s.parseError) return env.notify(`${t("glyx.yml has an error, fix it in the file first:")}\n${s.parseError}`);
  session = editor(s, env);
}

/**
 * Instance ids as the host gives them (state.rs assign_ids): a widget's `id`, else
 * `<plugin short name>-<n>` in order of appearance, skipping ids that are taken. One placed
 * again (`use`, docs/profiles.md §6.3) has the id it shows, and takes it from no one.
 */
export function assignIds(pages) {
  const all = pages.flatMap((p) => p.widgets || []);
  const taken = new Set(all.filter((w) => !w.use).map((w) => w.id).filter(Boolean));
  const next = {};
  return all.map((w) => {
    if (w.use) return w.use;
    if (w.id) return w.id;
    const short = w.plugin.split(".").pop() || w.plugin;
    let id;
    do id = `${short}-${(next[short] = (next[short] || 0) + 1)}`;
    while (taken.has(id));
    taken.add(id);
    return id;
  });
}

const widgetsOf = (pages) => pages.flatMap((p) => p.widgets || []);

/**
 * The widgets an editing session took off the dashboard, of pages still there, each with what
 * widget_restore needs to put it back: its plugin, id, object in glyx.yml and place, in the
 * order of the pages and their lists, so putting them back one by one lands each where it was.
 * `original` is the file's pages, `startIds` their widgets' ids in order, and `pages` the
 * editor's, each marked with `__pi`, its index in `original`. One of a page removed with it has
 * nowhere to go back to: Settings › Widget data has it.
 */
export function removedWidgets(original, startIds, pages, plugins = {}) {
  const kept = new Set(widgetsOf(pages).map((w) => w.__id));
  const out = [];
  let k = 0;
  original.forEach((p, pi) => {
    const page = pages.findIndex((x) => x.__pi === pi);
    (p.widgets || []).forEach((w, wi) => {
      const id = startIds[k++];
      // One placed again is the other widget's: nothing of its own to put back.
      if (kept.has(id) || page < 0 || w.use) return;
      out.push({ name: w.title || plugins[w.plugin]?.name || w.plugin, args: { plugin: w.plugin, id, config: w, at: { page, index: wi } } });
    });
  });
  return out;
}

/**
 * Each widget placed again (`use`) of `pages` looks like the one it shows while the layout is
 * edited (its plugin, title, options, for its card and its size limits), marked `__look`;
 * `ownPlaces` takes that off again. The widgets they show, by id, as the file has them.
 */
export function dressUses(pages) {
  const all = widgetsOf(pages);
  const owners = new Map(all.filter((w) => !w.use).map((w) => [w.__id, structuredClone(w)]));
  for (const w of all.filter((x) => x.use)) {
    const o = owners.get(w.use);
    if (!o) continue;
    for (const k of ["plugin", "title", "variant", "style", "config"]) if (o[k] !== undefined) w[k] = structuredClone(o[k]);
    w.__look = true;
  }
  return owners;
}

/**
 * `pages` to write as `dressUses` found them (`owners`): a widget placed again keeps only its
 * place. One whose widget was removed takes its place instead, the first of them, with its
 * options and id, so what it stored stays (docs/profiles.md §6.3).
 */
export function ownPlaces(pages, owners) {
  const all = widgetsOf(pages);
  const have = new Set(all.filter((w) => !w.use).map((w) => w.id ?? w.__id));
  for (const w of all.filter((x) => x.use)) {
    const o = owners.get(w.use);
    if (o && !have.has(w.use)) {
      have.add(w.use);
      const place = Object.fromEntries(PLACE_KEYS.filter((k) => w[k] !== undefined).map((k) => [k, w[k]]));
      for (const k of Object.keys(w)) if (k !== "__id") delete w[k];
      Object.assign(w, structuredClone(o), { id: w.__id }, place);
      for (const k of ["stack", "height", "width", ...PLACE_KEYS]) if (place[k] === undefined) delete w[k];
      continue;
    }
    for (const k of Object.keys(w)) if (!["use", "__id", ...PLACE_KEYS].includes(k)) delete w[k];
  }
}

/** A page's cards: each widget, or a stack's widgets together. */
function cardsOf(page) {
  const list = page.widgets;
  const out = [];
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    if (list[i].stack) while (j < list.length && list[j].stack === list[i].stack) j++;
    out.push({ w: list[i], members: list.slice(i, j) });
    i = j;
  }
  return out;
}

/** The widgets that share a place with `w` (just `w` when it is not stacked). */
function stackOf(page, w) {
  return cardsOf(page).find((c) => c.members.includes(w))?.members || [w];
}

/** Takes `ws` out of the page. A stack left with one widget is a plain card again. */
function takeOut(page, ws) {
  const mates = ws.length === 1 ? stackOf(page, ws[0]).filter((x) => x !== ws[0]) : [];
  page.widgets = page.widgets.filter((x) => !ws.includes(x));
  if (ws.length === 1 && mates.length) delete ws[0].stack;
  if (mates.length === 1) delete mates[0].stack;
}

function editor(s, env) {
  const original = structuredClone(s.config.pages || []);
  const pages = structuredClone(original);
  // What the file may leave out (a page without a widgets list) is filled in up front, so a
  // layout nobody touched compares equal on Done and is not written.
  if (!pages.length) pages.push({ name: t("Home"), widgets: [] });
  for (const p of pages) p.widgets ||= [];
  // Each page keeps where it was in the file as `__pi`, which the history's copies carry along
  // (so a removed widget's Undo still finds its page after the editor's Undo or an Esc); it is
  // stripped before saving, as `__id` is.
  pages.forEach((p, i) => (p.__pi = i));
  // Each widget keeps the id it has now wherever it moves; `__id` is stripped before saving.
  const flat = widgetsOf(pages);
  assignIds(pages).forEach((id, i) => (flat[i].__id = id));
  // A widget removed in this session reaches the trash only on Done, so its id stays taken
  // until then; otherwise a new widget would take over its data and secrets.
  const startIds = flat.map((w) => w.__id);
  const owners = dressUses(pages);
  let current = Math.min(env.pageIndex(), Math.max(0, pages.length - 1));
  // Every page gets its places worked out once, as the dashboard has them.
  for (const p of pages) arrangePage(p);
  const undo = [];
  const redo = [];

  // The editor draws in its own container; the real dashboard is hidden, not cleared, so its
  // plugins keep running and do not reload when editing ends.
  const realDash = document.getElementById("dash");
  const dash = h("main", { class: "dash", id: "edash" });
  realDash.hidden = true;
  realDash.after(dash);
  const tabs = document.getElementById("tabs");
  const btnUndo = h("button", { class: "ibtn", title: t("Undo (Ctrl+Z)"), onclick: () => step(undo, redo) }, "↶");
  const btnRedo = h("button", { class: "ibtn", title: t("Redo (Ctrl+Y)"), onclick: () => step(redo, undo) }, "↷");
  const modes = h("span", { class: "f-seg eb-mode", role: "radiogroup", "aria-label": t("Page") },
    ...[["dynamic", t("Dynamic"), t("The page is as tall as its widgets need; it scrolls")], ["fit", t("Fit screen"), t("The page is one screen: Smart layout sizes the widgets to fit it, no scrolling")]].map(([v, label, title]) => {
      const b = h("button", { type: "button", role: "radio", "data-mode": v, title }, label);
      b.onclick = () => setMode(v);
      return b;
    }));
  // The page's cells across (page-grid.js): the button says how many, its menu what each comes to.
  const btnGrid = h("button", { class: "btn small eb-grid", title: t("How many columns this page's grid has"), "aria-haspopup": "menu", onclick: () => pickGrid() });
  const btnSmart = h("button", { class: "btn small", title: t("Fill the screen with widgets at tier sizes: as many as fit are medium (the most important first), the rest small, then they grow into the space left. Fixed sizes are not kept"), onclick: () => smart() }, t("✦ Smart layout"));
  const btnFit = h("button", { class: "btn small", onclick: () => fitAll(),
    title: t("Fill one screen: every widget is laid out from its content, then grows into the empty space around it, so the page has no gaps and does not scroll (Fixed sizes are not kept; the widgets are left Auto)") }, t("⇕ Fit"));
  const bar = h("div", { class: "editbar" },
    h("span", { class: "eb-hint", title: t("Drag a card to move it, its right or bottom edge to size it (its size is then Fixed). Drop it on the middle of another card to stack them (they take turns in one place), or on a tab to move it to that page.") },
      t("Drag to move, edges to resize. Drop on a card to stack, on a tab to change page.")),
    modes, btnGrid, btnSmart, btnFit, btnUndo, btnRedo,
    h("button", { class: "btn", onclick: () => cancel() }, t("Cancel")),
    h("button", { class: "btn primary", onclick: () => save() }, t("Done")),
  );
  dash.before(bar);
  document.body.classList.add("editing");
  dash.classList.add("masonry", "edit-dash");
  document.addEventListener("keydown", onKey, true);
  // Not `place` itself: it would be handed the event as its `trial` places.
  const onResize = () => place();
  addEventListener("resize", onResize);

  /** Geometry from the last place(): a cell's width, a step across and down, the grid's origin. */
  let geo = { cell: 0, step: 0, left: 0, top: 0 };
  /** @type {Map<object, HTMLElement>} */
  let cards = new Map();
  let addEl = null;
  const untouched = JSON.stringify(result());
  render();
  // From a tab's Grid…: the grids at once, when all below is set up.
  if (env.grid) queueMicrotask(() => pickGrid());

  /** Records the state before a change so it can be undone. */
  function remember() {
    undo.push({ pages: structuredClone(pages), current });
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    syncHistory();
  }

  /**
   * Ends a drag, whose start remembered the layout: Esc (`ok` false) puts that back, and a drag
   * that changed nothing leaves no empty step in the history.
   */
  function settle(ok) {
    const snap = undo[undo.length - 1];
    if (!snap) return;
    if (ok && JSON.stringify(snap.pages) !== JSON.stringify(pages)) return;
    undo.pop();
    syncHistory();
    if (ok) return;
    pages.splice(0, pages.length, ...snap.pages);
    current = snap.current;
    render();
  }

  function change(fn, focusId) {
    remember();
    fn();
    arrangePage(pages[current]);
    render(focusId);
  }

  function step(from, to) {
    const snap = from.pop();
    if (!snap) return;
    to.push({ pages: structuredClone(pages), current });
    pages.splice(0, pages.length, ...snap.pages);
    current = snap.current;
    render();
  }

  function syncHistory() {
    btnUndo.disabled = !undo.length;
    btnRedo.disabled = !redo.length;
  }

  // ---- Sizes and places.

  function limitsOf(w) {
    const m = s.plugins[w.plugin];
    return sizeLimits(m, w.variant ?? Object.keys(m?.variants || {})[0]);
  }

  /** The width a widget was made for (its manifest's default size), in cells. */
  function defaultCells(w) {
    const d = s.plugins[w.plugin]?.size?.default;
    return Number(/^(\d+)x/.exec(d || "")?.[1]) || 6;
  }

  /** Rows the widget's content needs on the dashboard now. */
  function fitOf(w) {
    return env.fitOf?.(w.__id ?? w.id) || rowsFor((s.plugins[w.plugin]?.size?.defaultHeight || 160) + 40);
  }

  /** Cells a card is wide: its own `cols` (or old px width), else the width it was made for. */
  function cellsOf(w) {
    return Math.max(3, Math.min(CELLS, widgetCells(w) || defaultCells(w)));
  }

  /** Rows a widget takes: its own, else what its content needs. A stack: its tallest widget. */
  function rowsOf(w) {
    return widgetRows(w) || fitOf(w);
  }
  function cardRows(page, w) {
    return Math.max(...stackOf(page, w).map(rowsOf));
  }

  /** The page's cards as grid items: { id, card, x, y, w, h }. */
  function itemsOf(page) {
    return cardsOf(page).map((c) => ({ id: c.w.__id, card: c, x: c.w.x ?? null, y: c.w.y ?? null, w: cellsOf(c.w), h: cardRows(page, c.w) }));
  }

  /** Writes a place to a card's widgets (a stack's all take the first one's). */
  function putPlace(card, r) {
    for (const m of card.members) {
      m.x = r.x;
      m.y = r.y;
      if (widgetCells(m) !== r.w) {
        m.cols = r.w;
        delete m.width;
      }
    }
  }

  /** Places the page's cards as the dashboard does: no overlaps, nothing under a gap. */
  function arrangePage(page) {
    const items = itemsOf(page);
    const at = placeAll(items, gridOf(page));
    items.forEach((it, i) => putPlace(it.card, at[i]));
  }

  // ---- Drawing.

  function render(focusId) {
    if (!pages.length) pages.push({ name: t("Home"), widgets: [] });
    current = Math.min(current, pages.length - 1);
    syncHistory();
    renderTabs();
    const page = pages[current];
    for (const b of modes.children) b.setAttribute("aria-checked", String((page.mode || "dynamic") === b.dataset.mode));
    // Always its own cells here, also in a window the dashboard shows it on fewer in.
    setGrid(gridOf(page));
    btnGrid.textContent = t("Grid: {n}", { n: COLS });
    dash.style.setProperty("--tracks", `repeat(${COLS},minmax(0,1fr))`);
    cards = new Map();
    for (const c of cardsOf(page)) cards.set(c.w, card(c.w, c.members));
    addEl = h("button", { class: "col-add show e-add", onclick: () => addWidget() }, t("+ Add widget"));
    const lanes = h("div", { class: "e-cells", "aria-hidden": "true" }, ...Array.from({ length: COLS }, () => h("i")));
    dash.replaceChildren(lanes, ...cards.values(), addEl);
    place();
    if (focusId) dash.querySelector(`.ghost[data-id="${CSS.escape(focusId)}"]`)?.focus();
  }

  /** Draws the cards in px from their cells and rows. `trial`: places to show instead (a drag). */
  function place(trial) {
    const page = pages[current];
    if (!page) return;
    GAP = parseFloat(getComputedStyle(dash).rowGap) || GAP;
    // Rows as tall as on the dashboard, for this window (grid.js fitRow).
    fitRow(dash.clientWidth, dash.clientHeight);
    const inner = dash.clientWidth - 2 * GAP;
    const cell = (inner - (COLS - 1) * GAP) / COLS;
    geo = { cell, step: cell + GAP, left: GAP, top: GAP };
    let bottom = 0;
    for (const c of cardsOf(page)) {
      const r = trial?.get(c.w.__id) || { x: c.w.x ?? 0, y: c.w.y ?? 0, w: cellsOf(c.w), h: cardRows(page, c.w) };
      const el = cards.get(c.w);
      if (!el) continue;
      Object.assign(el.style, { left: `${geo.left + r.x * geo.step}px`, top: `${geo.top + r.y * (ROW + GAP)}px`, width: `${r.w * cell + (r.w - 1) * GAP}px`, height: `${rowsPx(r.h)}px` });
      bottom = Math.max(bottom, r.y + r.h);
    }
    Object.assign(addEl.style, { left: `${geo.left}px`, top: `${geo.top + bottom * (ROW + GAP)}px`, width: `${inner}px`, height: `${ROW}px` });
    const lanes = dash.querySelector(".e-cells");
    if (lanes) Object.assign(lanes.style, { left: `${geo.left}px`, top: `${geo.top}px`, width: `${inner}px`, height: `${Math.max(1, bottom + 1) * (ROW + GAP)}px` });
    // A line where a screen ends: the page's end when it fits the screen, else every 16 rows (on
    // more cells, every screen of this window: they have no band of 16 the sizes are drawn on).
    dash.querySelectorAll(".e-line").forEach((l) => l.remove());
    const fit = page.mode === "fit";
    const screen = fit || COLS > CELLS ? env.screenRows?.() || 16 : 16;
    const lines = fit ? [screen] : Array.from({ length: Math.floor(Math.max(0, bottom - 1) / screen) }, (_, k) => (k + 1) * screen);
    for (const r of lines) dash.append(h("div", { class: `e-line${fit ? " fit" : ""}`, style: `top:${geo.top + r * (ROW + GAP) - GAP / 2}px` }, h("span", {}, fit ? t("end of screen") : t("{n} rows", { n: r }))));
  }

  function renderTabs() {
    tabs.hidden = false;
    tabs.replaceChildren(...pages.map((p, pi) => {
      const tab = h("button", { class: `tab etab${pi === current ? " on" : ""}`, "data-page": pi, title: t("Click to open, double-click to rename, drag to reorder") }, p.name || t("Page {n}", { n: pi + 1 }));
      tab.onclick = () => {
        if (tab.dataset.dragged) return;
        current = pi;
        render();
      };
      tab.ondblclick = () => rename(tab, pi);
      pointerDrag(tab, {
        start: () => tab.classList.add("lifted"),
        move: (e) => markTab(e, pi),
        end: (e, ok) => {
          tab.classList.remove("lifted");
          const to = ok ? tabAt(e) : null;
          markTab(null);
          tab.dataset.dragged = "1";
          setTimeout(() => delete tab.dataset.dragged);
          if (to != null && to !== pi) change(() => {
            const [p] = pages.splice(pi, 1);
            pages.splice(to, 0, p);
            current = to;
          });
        },
      });
      const wrap = h("span", { class: "etab-wrap" }, tab);
      if (pages.length > 1) wrap.append(h("button", { class: "etab-x", title: t("Remove page \"{name}\"", { name: p.name }), onclick: () => removePage(pi) }, "×"));
      return wrap;
    }), h("button", { class: "tab etab-add", title: t("Add a page"), onclick: addPage }, t("+ Page")));
  }

  function tabAt(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest(".etab");
    return el ? Number(el.dataset.page) : null;
  }

  function markTab(e, except) {
    const to = e ? tabAt(e) : null;
    tabs.querySelectorAll(".etab").forEach((el) => el.classList.toggle("drop", to != null && Number(el.dataset.page) === to && to !== except));
  }

  function card(w, members = [w]) {
    const id = w.__id ?? w.id;
    const manifest = s.plugins[w.plugin];
    const stacked = members.length > 1;
    const page = pages[current];
    const nameOf = (x) => x.title || s.plugins[x.plugin]?.name || x.plugin;
    const name = stacked ? members.map(nameOf).join(" · ") : nameOf(w);
    const lim = limitsOf(w);
    const info = h("span", { class: "g-info" });
    const size = h("b", { class: "g-size" });
    // Fixed: the size is the user's and Smart layout keeps it; Auto: Smart layout sizes it.
    const pin = h("button", { class: `g-pin${w.fixed ? " on" : ""}`, title: t("Fixed: Smart layout keeps this size. Auto: Smart layout sizes it to its content. Click to switch.") }, w.fixed ? t("Fixed") : t("Auto"));
    pin.onclick = () => change(() => members.forEach((m) => (w.fixed ? delete m.fixed : (m.fixed = true))), id);
    // A plain card names its plugin only when its title is not the plugin's name already.
    const plugin = !manifest ? t("{plugin} (not installed)", { plugin: w.plugin }) : (w.title && w.title !== manifest.name) ? manifest.name : "";
    const body = stacked
      ? h("div", { class: "ghost-body g-stack" }, h("ul", { class: "g-members" }, ...members.map((m) => member(m))), h("div", { class: "g-foot" }, size, info))
      : h("div", { class: "ghost-body" }, size, info, plugin ? h("span", { class: "g-plugin" }, plugin) : null, w.hidden ? turnOn(w) : null);
    const showInfo = () => {
      const dims = [cellsOf(w), cardRows(page, w)];
      // The size it has on the grid and its tier (docs/widget-sizes.md), in cells.
      size.textContent = `${dims.join("×")} ${tierLabel(...dims)}`;
      info.textContent = [stacked ? t("{n} widgets take turns here", { n: members.length }) : widgetRows(w) ? t("{n} rows", { n: widgetRows(w) }) : t("fits content"),
        stacked ? "" : t("{min} to {max}", { min: lim.min.join("×"), max: lim.max.join("×") })].filter(Boolean).join(" · ");
    };
    showInfo();
    const off = members.every((m) => m.hidden);
    const el = h("section", { class: `widget ghost${stacked ? " g-stacked" : ""}${off ? " g-off" : ""}`, tabindex: "0", "data-id": id, "aria-label": stacked ? t("Stack of {name}", { name }) : name },
      h("div", { class: "w-head" },
        h("span", { class: "grip", "aria-hidden": "true" }, "⠿"),
        h("span", { class: "t", title: name }, stacked ? t("Stack · {n}", { n: members.length }) : name),
        pin,
        h("button", { class: "ibtn", title: stacked ? t("Remove these widgets") : t("Remove widget"), onclick: () => removeWidgets(members) }, "×"),
      ),
      body,
    );
    const hEdge = h("div", { class: "g-h", title: t("Drag to set the height (Fixed). Double-click: back to Auto") });
    const wEdge = h("div", { class: "g-w", title: t("Drag to set the width (Fixed). Double-click: back to Auto") });
    el.append(hEdge, wEdge);

    // Move. A small label follows the pointer instead of the card itself: moving a big card
    // every frame is costly when WebView2 draws without the GPU. The card stays, dimmed; the
    // others make room for it as they will.
    let target = null;
    let chip = null;
    let grab = { x: 0, y: 0 };
    pointerDrag(el, {
      ignore: (e) => e.target.closest("button, .g-h, .g-w, .g-member"),
      start: (e) => {
        el.classList.add("lifted");
        const b = el.getBoundingClientRect();
        grab = { x: e.clientX - b.left, y: e.clientY - b.top };
        chip = h("div", { class: "drag-chip" }, h("span", { class: "grip" }, "⠿"), stacked ? t("Stack · {n}", { n: members.length }) : name);
        document.body.append(chip);
      },
      move: (e) => {
        chip.style.transform = `translate3d(${e.clientX + 12}px, ${e.clientY + 10}px, 0)`;
        autoScroll(e);
        target = dropTarget(e, w, grab);
        markTab(target?.page != null ? e : null, current);
        showTarget(target);
      },
      end: (e, ok) => {
        el.classList.remove("lifted");
        chip?.remove();
        chip = null;
        clearTarget();
        markTab(null);
        const drop = target;
        target = null;
        if (!ok || !drop) return place();
        moveCards(members, drop);
      },
    });

    // While an edge follows the pointer: where it lands when let go, dashed, with the size, so
    // the snap is seen coming.
    let snapBox = null;
    const showSnap = (wPx, hPx, c, r) => {
      snapBox ??= el.appendChild(h("div", { class: "e-snap", "aria-hidden": "true" }, h("span", { class: "w-slot-size" })));
      Object.assign(snapBox.style, { width: `${wPx}px`, height: `${hPx}px` });
      const off = lim.shapes.length > 0 && !lim.shapes.some(([a, b]) => a === c && b === r);
      snapBox.firstChild.textContent = `${c}×${r} · ${off ? t("no layout for this size") : tierLabel(c, r)}`;
    };
    // Held still, the edge is free of the sizes it lands on, as with Alt (hold-free.js).
    let held = null;
    const dropSnap = () => (held?.stop(), (held = null), snapBox?.remove(), (snapBox = null));

    // Height, in rows: Fixed.
    let startH = 0;
    let last = null;
    // A few px before an edge counts as dragged (EDGE_SLOP): a click, or the first of a double-click
    // for Auto, that shakes by a px no longer makes the card Fixed at the nearest height.
    pointerDrag(hEdge, {
      threshold: EDGE_SLOP,
      start: () => {
        remember();
        startH = el.getBoundingClientRect().height;
        el.classList.add("resizing");
      },
      move: function pull(e, dx, dy) {
        last = [e, dx, dy];
        held ??= holdFree(() => pull(...last));
        // Heights land on the nearest the widget has a layout for at its width; Alt drags freely.
        const raw = Math.round((startH + dy + GAP) / (ROW + GAP));
        const within = (n) => Math.max(lim.min[1], Math.min(lim.max[1], n));
        const rows = within(e.altKey || held.free ? raw : snapRows(raw, lim, cellsOf(w)));
        for (const m of members) {
          delete m.height;
          m.rows = rows;
          m.fixed = true;
        }
        resized();
        showSnap(parseFloat(el.style.width), rowsPx(rows), cellsOf(w), rows);
        held.track(e, rows !== within(raw), snapBox);
        // The edge follows the pointer; the cards around move on the heights it lands on, and
        // let go, the edge takes that height (render).
        el.style.height = `${Math.max(rowsPx(lim.min[1]), Math.min(rowsPx(lim.max[1]), startH + dy))}px`;
      },
      end: (e, ok) => {
        dropSnap();
        el.classList.remove("resizing");
        settle(ok);
        render(id);
      },
    });
    hEdge.ondblclick = () => change(() => members.forEach((m) => (delete m.height, delete m.rows, delete m.fixed)), id);

    // Width, in cells: Fixed. Snaps to ¼ ⅓ ½ … of the page within a cell; Alt drags freely.
    pointerDrag(wEdge, {
      threshold: EDGE_SLOP,
      start: () => {
        remember();
        el.classList.add("resizing");
      },
      move: function pull(e) {
        last = [e];
        held ??= holdFree(() => pull(...last));
        const x = e.clientX - dash.getBoundingClientRect().left + dash.scrollLeft - geo.left;
        // The edge follows the pointer, as the bottom edge does.
        const follow = () => (el.style.width = `${Math.max(geo.cell, Math.min(dash.clientWidth - 2 * GAP, x - (w.x ?? 0) * geo.step))}px`);
        const raw = Math.round((x - (w.x ?? 0) * geo.step + GAP) / geo.step);
        // The widths the widget has a layout for, else ¼ ⅓ ½ … of the page within a cell.
        const near = snapCols(raw, lim, NEAT_COLS.find((n) => Math.abs(n - raw) <= 1) ?? raw);
        const within = (c) => Math.max(lim.min[0], Math.min(lim.max[0], COLS - (w.x ?? 0), c));
        const n = within(e.altKey || held.free ? raw : near);
        const landing = () => {
          showSnap(n * geo.cell + (n - 1) * GAP, parseFloat(el.style.height), n, cardRows(page, w));
          held.track(e, n !== within(raw), snapBox);
        };
        if (n === cellsOf(w) && w.fixed) return landing(), follow();
        for (const m of members) {
          m.cols = n;
          delete m.width;
          m.fixed = true;
        }
        resized();
        landing();
        follow();
      },
      end: (e, ok) => {
        dropSnap();
        el.classList.remove("resizing");
        settle(ok);
        render(id);
      },
    });
    wEdge.ondblclick = () => change(() => members.forEach((m) => (delete m.fixed, delete m.rows, delete m.height)), id);

    /** During a resize: the cards around make room as they will. */
    function resized() {
      const items = itemsOf(page);
      const me = items.find((it) => it.card.w === w);
      const at = settleAround(items, { ...me, x: w.x ?? 0, y: w.y ?? 0 });
      for (const it of items) putPlace(it.card, at.get(it.id));
      showInfo();
      pin.textContent = t("Fixed");
      pin.classList.add("on");
      place();
    }

    // Alt+arrows move the card by a cell or a row.
    el.onkeydown = (e) => {
      if (!e.altKey) return;
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const x = Math.max(0, Math.min(COLS - cellsOf(w), (w.x ?? 0) + d[0]));
      const y = Math.max(0, (w.y ?? 0) + d[1]);
      change(() => moveTo(members, x, y), id);
    };
    return el;
  }

  /** Says a widget is turned off (`hidden`, set in its settings), with a button to turn it on. */
  function turnOn(w) {
    return h("span", { class: "g-off-tag" }, t("Off"),
      h("button", { class: "btn small", title: t("Show and run this widget again"), onclick: () => change(() => delete w.hidden) }, t("Turn on")));
  }

  /**
   * One widget of a stack, in its card's list: drag it out (to another place, or onto another
   * card to stack it there), ↥ to give it a place of its own just below, × to remove it.
   */
  function member(m) {
    const mid = m.__id ?? m.id;
    const name = m.title || s.plugins[m.plugin]?.name || m.plugin;
    const row = h("li", { class: "g-member", title: t("Drag out of the stack") },
      h("span", { class: "grip", "aria-hidden": "true" }, "⠿"),
      h("span", { class: "gm-name" }, name),
      m.hidden ? turnOn(m) : "",
      h("button", { class: "ibtn", title: t("Take out of the stack: its own place, just below"), onclick: () => unstackOne(m) }, "↥"),
      h("button", { class: "ibtn", title: t("Remove widget"), onclick: () => removeWidgets([m]) }, "×"));
    let target = null;
    let chip = null;
    pointerDrag(row, {
      ignore: (e) => e.target.closest("button"),
      start: () => {
        row.classList.add("lifted");
        chip = h("div", { class: "drag-chip" }, h("span", { class: "grip" }, "⠿"), name);
        document.body.append(chip);
      },
      move: (e) => {
        chip.style.transform = `translate3d(${e.clientX + 12}px, ${e.clientY + 10}px, 0)`;
        autoScroll(e);
        // Its stack's card stays where it is; dropping back on it changes nothing.
        target = dropTarget(e, m, { x: 0, y: 0 }, stackOf(pages[current], m)[0]);
        markTab(target?.page != null ? e : null, current);
        showTarget(target);
      },
      end: (e, ok) => {
        row.classList.remove("lifted");
        chip?.remove();
        chip = null;
        clearTarget();
        markTab(null);
        const drop = target;
        target = null;
        if (!ok || !drop) return place();
        moveCards([m], drop);
      },
    });
    row.dataset.id = mid;
    return row;
  }

  /** Puts widgets `ws` (one card) at x, y; the other cards make room. */
  function moveTo(ws, x, y) {
    const page = pages[current];
    const items = itemsOf(page);
    const me = items.find((it) => it.card.members.includes(ws[0]));
    const at = settleAround(items, { ...me, x, y });
    for (const it of items) putPlace(it.card, at.get(it.id));
  }

  /**
   * Moves widgets `ws` (a card, a stack's widgets, or one widget dragged out of a stack) to drop
   * place `to`: a page tab, onto a card (they stack), or a place on the grid.
   */
  function moveCards(ws, to) {
    const page = pages[current];
    const id = ws[0].__id ?? ws[0].id;
    if (to.onto && stackOf(page, ws[0]).includes(to.onto)) return place();
    if (to.page === current) return place();
    change(() => {
      if (to.page != null) {
        takeOut(page, ws);
        // On the other page it goes where it fits.
        for (const x of ws) delete x.y;
        (pages[to.page].widgets ||= []).push(...ws);
        current = to.page;
      } else if (to.onto) {
        // Onto a card: they share its place, after its widgets, at its size.
        takeOut(page, ws);
        const there = stackOf(page, to.onto);
        const name = to.onto.stack || to.onto.__id || to.onto.id;
        for (const x of [...there, ...ws]) {
          x.stack = name;
          for (const k of ["x", "y", "cols", "width"]) if (to.onto[k] === undefined) delete x[k];
          else x[k] = to.onto[k];
        }
        page.widgets.splice(page.widgets.indexOf(there[there.length - 1]) + 1, 0, ...ws);
      } else {
        // A widget leaving its stack takes its place in the list right after it.
        const mates = stackOf(page, ws[0]);
        if (ws.length === 1 && mates.length > 1) {
          takeOut(page, ws);
          page.widgets.splice(page.widgets.indexOf(mates.filter((x) => x !== ws[0]).at(-1)) + 1, 0, ws[0]);
        }
        moveTo(ws, to.x, to.y);
      }
    }, id);
  }

  /** ↥: the widget leaves its stack for a place of its own right below it. */
  function unstackOne(m) {
    change(() => {
      const page = pages[current];
      const mates = stackOf(page, m).filter((x) => x !== m);
      takeOut(page, [m]);
      page.widgets.splice(page.widgets.indexOf(mates.at(-1)) + 1, 0, m);
      m.y = (mates[0].y ?? 0) + cardRows(page, mates[0]);
    }, m.__id ?? m.id);
  }

  /**
   * Where a dragged card would land: a page tab, onto a card (stack), or a place on the grid.
   * The left edge snaps to the edges of other cards and to ¼ ⅓ ½ ⅔ ¾ of the page, unless Alt is
   * held; `at` is the line it snapped to, for the guide.
   */
  function dropTarget(e, dragged, grab, home = null) {
    const page = pages[current];
    const tab = tabAt(e);
    if (tab != null) return { page: tab };
    const box = dash.getBoundingClientRect();
    if (e.clientY < box.top - 8) return null;
    const px = e.clientX - box.left + dash.scrollLeft;
    const py = e.clientY - box.top + dash.scrollTop;
    const mine = stackOf(page, dragged);
    const others = cardsOf(page).filter((c) => c.w !== mine[0]);
    // The middle of another card: stack with it.
    for (const c of others) {
      if (c.w === home) continue;
      const el = cards.get(c.w);
      const r = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
      if (px > r.left + r.width * 0.2 && px < r.left + r.width * 0.8 && py > r.top + r.height * 0.25 && py < r.top + r.height * 0.75) return { onto: c.w };
    }
    const w = cellsOf(dragged);
    const raw = (px - grab.x - geo.left) / geo.step;
    const { x, at } = snapLeft(raw, w, others.map((c) => ({ x: c.w.x ?? 0, w: cellsOf(c.w) })), e.altKey);
    const y = Math.max(0, Math.round((py - grab.y - geo.top) / (ROW + GAP)));
    return { x, y, w, h: cardRows(page, dragged), at, id: mine[0].__id };
  }

  /** Shows where a drop goes: the card to stack on, or a dashed place with the others moved. */
  function showTarget(drop) {
    dash.querySelectorAll(".stack-target").forEach((c) => c.classList.remove("stack-target"));
    let slot = dash.querySelector(".e-slot");
    let guide = dash.querySelector(".e-guide");
    if (!drop?.onto && drop?.page == null && drop) {
      if (!slot) dash.append((slot = h("div", { class: "e-slot" })));
      const items = itemsOf(pages[current]);
      const me = items.find((it) => it.id === drop.id);
      const at = settleAround(items, { ...me, x: drop.x, y: drop.y });
      const r = at.get(drop.id);
      Object.assign(slot.style, { left: `${geo.left + r.x * geo.step}px`, top: `${geo.top + r.y * (ROW + GAP)}px`, width: `${r.w * geo.cell + (r.w - 1) * GAP}px`, height: `${rowsPx(r.h)}px` });
      at.delete(drop.id);
      place(at);
      if (drop.at != null) {
        if (!guide) dash.append((guide = h("div", { class: "e-guide" })));
        guide.style.left = `${geo.left + drop.at * geo.step - GAP / 2 - 1}px`;
      } else guide?.remove();
      return;
    }
    slot?.remove();
    guide?.remove();
    place();
    if (drop?.onto) cards.get(drop.onto)?.classList.add("stack-target");
  }

  function clearTarget() {
    dash.querySelector(".e-slot")?.remove();
    dash.querySelector(".e-guide")?.remove();
    dash.querySelectorAll(".stack-target").forEach((c) => c.classList.remove("stack-target"));
  }

  function autoScroll(e) {
    const b = dash.getBoundingClientRect();
    if (e.clientY > b.bottom - 40) dash.scrollTop += 14;
    else if (e.clientY < b.top + 30 && e.clientY > b.top) dash.scrollTop -= 14;
  }

  // ---- Page: grid, mode and Smart layout.

  /** The pages the shown one shares its tabs with: those of its profile (another's may be another computer's). */
  function matesOf() {
    const all = { profiles: s.config.profiles, pages };
    return pagesIn(all, profileOf(all, current)).map((i) => pages[i]);
  }

  /** Whether pages here reach other computers; asked once, said in the Grid menu. */
  let synced = false;
  Promise.resolve(env.invoke("sync_status")).then((st) => (synced = !!st?.state && !["off", "removed"].includes(st.state)), () => {});

  /**
   * The menu of the grids the page may have, each with how large a card is on it in this window.
   * While other pages have another, it says so, and gives them this one (setAllCells).
   */
  function pickGrid() {
    const now = gridOf(pages[current]);
    const text = (name, say) => h("span", { class: "eg-text" }, h("b", {}, name), h("small", {}, say));
    const choices = gridChoices(dash.clientWidth, dash.clientHeight);
    const rows = choices.map(({ grid, name, say, ok }) => {
      const b = menuItem("", () => setCells(grid), { role: "menuitemradio", "aria-checked": String(grid === now) });
      b.disabled = !ok && grid !== now;
      b.append(text(name, say));
      return b;
    });
    const { pages: others, grids } = otherGrids(matesOf(), now);
    const every = [];
    if (others.length) {
      const again = others.filter((p) => overflows(itemsOf(p), now)).length;
      const all = menuItem("", () => setAllCells(now));
      // One this window is too narrow for is not for every page.
      all.disabled = !choices.find((c) => c.grid === now)?.ok;
      const name = matesOf().length < pages.length ? t("Use {n} columns on every page of this profile", { n: now }) : t("Use {n} columns on every page", { n: now });
      all.append(text(name, [
        others.length === 1 ? t("1 other page changes.") : t("{n} other pages change.", { n: others.length }),
        !again ? t("No card changes place.") : again === 1 ? t("1 page is laid out again to fit.") : t("{n} pages are laid out again to fit.", { n: again }),
        ...(synced && others.some((p) => p.sync !== false) ? [t("Your other computers get this too.")] : []),
      ].join(" ")));
      every.push(h("div", { class: "am-sep" }), all);
    }
    btnGrid.setAttribute("aria-expanded", "true");
    popMenu([h("div", { class: "am-head" }, t("Grid of this page")), ...rows, ...every,
      ...(others.length ? [h("p", { class: "eg-note" }, t("Other pages have {n} columns, so cards change size from tab to tab.", { n: grids.join(", ") }))] : []),
      h("p", { class: "eg-note" }, t("More columns make the cards smaller and leave room for more widgets. Places and text size stay as they are."))],
    { anchor: btnGrid, cls: "grid-menu", first: "[aria-checked=true]", returnTo: btnGrid, onClose: () => btnGrid.removeAttribute("aria-expanded") });
  }

  /**
   * Gives `page` `grid` cells across. Every card keeps its size in cells and rows, so on more
   * cells they are smaller, where they were, with room at the right and below. On fewer, when one
   * no longer has room where it is, the page is laid out anew in reading order, at the same sizes.
   * Returns whether it was. Within a change().
   */
  function regrid(page, grid) {
    const items = itemsOf(page);
    const over = overflows(items, grid);
    if (grid === CELLS) delete page.grid;
    else page.grid = grid;
    // An Auto card's rows are written as they are now: a narrower card needs more for the same
    // content, and would push the ones under it down. Not of one the dashboard has not measured
    // (a page not opened yet, or only now): its rows here are a guess.
    const known = (m) => env.fitOf?.(m.__id ?? m.id);
    for (const it of items) for (const m of it.card.members) if (!widgetRows(m) && known(m)) m.rows = it.h;
    if (over) reflow(items.map((it) => ({ id: it.id, x: it.x ?? 0, y: it.y ?? 0, w: it.w, h: it.h })), grid).forEach((r, i) => putPlace(items[i].card, r));
    return over;
  }

  /** The page shown on `grid` cells. */
  function setCells(grid) {
    const page = pages[current];
    if (gridOf(page) === grid) return;
    let over = false;
    change(() => (over = regrid(page, grid)));
    if (over) env.notify(t("The page was laid out again to fit {n} columns; the cards keep their sizes. Undo (Ctrl+Z) puts it back.", { n: grid }));
    else if (otherGrids(matesOf(), grid).pages.length) env.notify(t("Only this page changed. The Grid button can give the others {n} columns too.", { n: grid }));
    // A page that fits the screen is laid out to fit it: fewer cells across are fewer rows too.
    if (page.mode === "fit" && Math.max(0, ...itemsOf(page).map((it) => it.y + it.h)) > (env.screenRows?.() || 16)) smart();
  }

  /**
   * Every page of the profile shown on `grid` cells, in one step of Undo; like all here, nothing
   * is written before Done. A Fit screen page that no longer fits is laid out by the dashboard
   * when it shows it, with its widgets measured, as after any change of the window.
   */
  function setAllCells(grid) {
    const { pages: others } = otherGrids(matesOf(), grid);
    if (!others.length) return;
    change(() => others.forEach((p) => (regrid(p, grid), arrangePage(p))));
    env.notify(t("The pages have {n} columns now. Look at them by their tabs; Undo (Ctrl+Z) puts them all back.", { n: grid }));
  }

  function setMode(mode) {
    const page = pages[current];
    if ((page.mode || "dynamic") === mode) return;
    change(() => {
      if (mode === "dynamic") delete page.mode;
      else page.mode = mode;
    });
    // A page that fits the screen is laid out to fit it.
    if (mode === "fit") smart();
  }

  let smarting = false;
  /**
   * ✦ Smart layout: the page fills the screen with widgets at the sizes of the tiers
   * (docs/widget-sizes.md §3.1): Fixed or not, as many as fit are medium, the most important
   * first, the rest small (tierLayout). Then they grow into what
   * is left (fillGaps), as ⇕ Fit does. A Dynamic page that does not fit one screen at small takes
   * two or more; a Fit screen page goes down to tiny and mini. The cards are Auto after, so Smart
   * layout may size them again. Says what it did.
   */
  async function smart() {
    if (smarting) return;
    smarting = true;
    btnSmart.disabled = btnFit.disabled = true;
    try {
      const page = pages[current];
      const list = itemsOf(page);
      if (!list.length) return;
      const fit = page.mode === "fit";
      // Every card is sized, Fixed or not, and is Auto after.
      const items = await layoutItems(list, () => false);
      const laid = await tierLayout(items, { rows: env.screenRows?.() || 16, screens: fit ? 1 : 4, floor: fit ? 3 : 1 });
      if (!laid) return env.notify(fit ? t("These widgets do not fit one screen, even at their smallest: use Dynamic, or move some to another page.") : t("Smart layout found no layout for this page."));
      // Each card grows first to a larger shape it has, then past it within the width and height
      // class of one (a card with no shapes: freely).
      const limits = list.map((it) => limitsOf(it.card.w));
      const grown = fillGaps(laid.places, laid.rows, limits);
      const out = fillGaps(grown, laid.rows, limits.map((l) => ({ max: l.max, shapes: l.shapes, loose: true })));
      change(() => list.forEach((it, i) => {
        const r = out[i];
        putPlace(it.card, r);
        for (const m of it.card.members) {
          delete m.height;
          m.rows = r.h;
          delete m.fixed;
        }
      }));
      // A tier smaller than all a card has: it is named.
      env.notify(said(list, items, out));
    } finally {
      smarting = false;
      btnSmart.disabled = btnFit.disabled = false;
    }
  }

  /**
   * The page's cards as Smart layout sees them: where they are, what their content needs at each
   * width (measured on the dashboard before editing), limits and priority. `fixed(it)`: whether
   * a card keeps its size.
   */
  async function layoutItems(list, fixed) {
    // What the dashboard knows of each widget (manifest limits, priority, options), else the manifest.
    const cfgs = list.map((it) => env.cfgOf?.(it.id) || { id: it.id, ...manifestCfg(it.card.w) });
    const info = await env.contentOf(cfgs);
    return list.map((it) => {
      const lim = limitsOf(it.card.w);
      return { id: it.id, x: it.x ?? 0, y: it.y ?? 0, w: it.w, h: it.h, fixed: fixed(it), ...info.get(it.id), minH: lim.min[1], maxH: lim.max[1], shapes: lim.shapes };
    });
  }

  /** What a layout did, in a line: rows, the cards whose content is cut off, hidden items, empty space. */
  function said(list, items, out) {
    const r = report(items, out);
    const cut = items.filter((it, i) => contentFit(it, out[i].w, out[i].h).clip).map((it) => list.find((l) => l.id === it.id).card.w).map((w) => w.title || s.plugins[w.plugin]?.name || w.plugin);
    const cutText = cut.length > 1 ? t("{names} are smaller than their content", { names: cut.join(", ") })
      : cut.length ? t("{name} is smaller than its content", { name: cut[0] }) : t("Nothing is cut off");
    const v = { rows: r.rows, cut: cutText, hidden: r.hidden, empty: Math.round(r.empty * 100) };
    return r.hidden ? t("{rows} rows. {cut}; {hidden} items or parts hidden; {empty}% empty space.", v) : t("{rows} rows. {cut}; {empty}% empty space.", v);
  }

  /**
   * ⇕ Fit: the page fills one screen, no gaps and no scrolling. Smart layout lays every card out
   * on the screen's rows from its content (sizes fixed before are not kept), then each card grows
   * into the empty cells under and beside it, within its plugin's limits (fillGaps). The dashboard
   * shows a card at its saved rows, Auto or not; the cards are left Auto, so ✦ Smart layout may
   * size them again. One undo.
   */
  async function fitAll() {
    if (smarting) return;
    smarting = true;
    btnSmart.disabled = btnFit.disabled = true;
    try {
      const page = pages[current];
      const list = itemsOf(page);
      if (!list.length) return;
      const rows = env.screenRows?.() || 16;
      const items = await layoutItems(list, () => false);
      const laid = await smartLayout(items, { rows });
      if (!laid) return env.notify(t("These widgets do not fit one screen, even at their smallest: move some to another page."));
      const out = fillGaps(laid, rows, list.map((it) => limitsOf(it.card.w)));
      change(() => list.forEach((it, i) => {
        const r = out[i];
        putPlace(it.card, r);
        for (const m of it.card.members) {
          delete m.height;
          m.rows = r.h;
          delete m.fixed;
        }
      }));
      env.notify(t("The page fills one screen: {said} Undo (Ctrl+Z) puts it back.", { said: said(list, items, out) }));
    } finally {
      smarting = false;
      btnSmart.disabled = btnFit.disabled = false;
    }
  }

  /** A widget's limits and priority from its manifest, for one the dashboard does not show. */
  function manifestCfg(w) {
    const m = s.plugins[w.plugin];
    const lim = limitsOf(w);
    return { plugin: w.plugin, variant: w.variant, minSize: lim.min, maxSize: lim.max, priority: m?.size?.priority, defaultSize: [defaultCells(w), TIER_ROWS[1]], rows: rowsOf(w) };
  }

  // ---- Widgets and pages.

  async function removeWidgets(ws) {
    const names = ws.map((w) => `"${w.title || s.plugins[w.plugin]?.name || w.plugin}"`).join(", ");
    // Saving takes their tray value and pills out with them, and Undo puts them back (settings/mod.rs).
    const label = s.config.label || {};
    const named = [label.tray, ...(label.pills || []).flatMap((p) => (typeof p === "string" ? p : [p?.source, ...(p?.from ?? [])]))].filter(Boolean).map((x) => x.split("#")[0]);
    const alone = (w) => widgetsOf(pages).filter((x) => x.plugin === w.plugin).length === 1;
    // One placed again leaves only this page: the widget stays, pills and all (ownPlaces).
    const again = (w) => w.use || widgetsOf(pages).some((x) => x.use === w.__id);
    const shown = ws.some((w) => !again(w) && (named.includes(w.__id) || (alone(w) && named.includes(w.plugin))));
    const q = shown ? t("Remove {names} from the dashboard? They leave the tray and pills too. Nothing is saved until you click Done.", { names })
      : t("Remove {names} from the dashboard? Nothing is saved until you click Done.", { names });
    if (await ask(q, [[t("Remove"), "danger", true], [t("Keep"), "", false]])) {
      change(() => takeOut(pages[current], ws));
    }
  }

  async function removePage(pi) {
    const count = (pages[pi].widgets || []).length;
    const name = pages[pi].name;
    const q = count === 1 ? t("Remove page \"{name}\" and its widget?", { name }) : t("Remove page \"{name}\" and its {n} widgets?", { name, n: count });
    if (count && !(await ask(q, [[t("Remove"), "danger", true], [t("Keep"), "", false]]))) return;
    change(() => {
      pages.splice(pi, 1);
      if (current >= pi && current > 0) current--;
    });
  }

  function addPage() {
    let n = pages.length + 1;
    while (pages.some((p) => p.name === t("Page {n}", { n }))) n++;
    // On the grid of the page shown, so its cards are as large.
    const grid = gridOf(pages[current]);
    change(() => {
      pages.push({ name: t("Page {n}", { n }), ...(grid === CELLS ? {} : { grid }), widgets: [] });
      current = pages.length - 1;
    });
    rename(tabs.querySelectorAll(".etab")[current], current);
  }

  function rename(tab, pi) {
    const input = h("input", { class: "f-input etab-input", value: pages[pi].name || "", "aria-label": t("Page name") });
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (keep && name && name !== pages[pi].name) {
        remember();
        pages[pi].name = name;
      }
      renderTabs();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    };
    input.onblur = () => finish(true);
    tab.replaceWith(input);
    input.select();
  }

  function addWidget() {
    // Ids of removed widgets still in the trash are not given again (docs/widget-data.md §8.3).
    const taken = [...startIds, ...widgetsOf(pages).map((w) => w.__id), ...widgetsOf(pages).map((w) => w.id), ...(s.trashed || [])].filter(Boolean);
    pickWidget(s, taken, (w) => {
      w.__id = w.id;
      // It goes where it fits.
      change(() => pages[current].widgets.push(w), w.id);
    });
  }

  function onKey(e) {
    if (document.querySelector(".modal") || e.target.matches?.("input, textarea")) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === "z" && !e.shiftKey) (e.preventDefault(), step(undo, redo));
    else if (e.ctrlKey && (k === "y" || (k === "z" && e.shiftKey))) (e.preventDefault(), step(redo, undo));
    // F2 renames the page shown.
    else if (e.key === "F2" && tabs.querySelectorAll(".etab")[current]) (e.preventDefault(), rename(tabs.querySelectorAll(".etab")[current], current));
  }

  /** The pages to write: every widget with its place; widgets whose host-given id would change get it written down. */
  function result() {
    const out = structuredClone(pages);
    ownPlaces(out, owners);
    const all = widgetsOf(out);
    const was = all.map((w) => w.__id);
    for (const w of all) {
      delete w.__id;
      delete w.span;
      if (w.cols !== undefined) delete w.width;
      if (w.rows !== undefined) delete w.height;
      if (!w.fixed) delete w.fixed;
      for (const k of ["height", "width", "rows", "cols", "x", "y"]) if (w[k] === undefined) delete w[k];
    }
    for (const p of out) {
      delete p.__pi;
      delete p.columns;
      delete p.alignBottoms;
      // A stack name nobody next to it shares means nothing; it goes.
      for (const c of cardsOf(p)) if (c.members.length === 1) delete c.w.stack;
    }
    // Pinning one widget takes its id out of the numbering, which may move another, so this runs
    // until none changes (as settings/patch.rs keep_auto_ids does for other saves). An id another
    // widget has in the file, or one glyx.yml would refuse, is not written.
    for (let pinned = true; pinned; ) {
      pinned = false;
      const fresh = assignIds(out);
      const taken = new Set(all.map((w) => w.id).filter(Boolean));
      all.forEach((w, i) => {
        if (!w.id && !w.use && was[i] && fresh[i] !== was[i] && !taken.has(was[i]) && /^[A-Za-z0-9_-]{1,40}$/.test(was[i])) {
          w.id = was[i];
          pinned = true;
        }
      });
    }
    return out;
  }

  let saving = false;
  async function save() {
    if (saving) return;
    const out = result();
    if (JSON.stringify(out) === untouched) return finish(false);
    saving = true;
    // glyx.yml may have changed since editing started (the theme button, an import, an editor).
    // Changes outside `pages` are kept; changed pages are only overwritten if the user says so.
    const retry = async (fresh) => {
      if (JSON.stringify(fresh.config?.pages || []) === JSON.stringify(original)) return [{ op: "set", path: "/pages", value: out }];
      const overwrite = await ask(t("The pages in glyx.yml were changed somewhere else while you edited the layout. Save your layout over those changes?"),
        [[t("Save my layout"), "primary", true], [t("Keep editing"), "", false]]);
      return overwrite ? [{ op: "set", path: "/pages", value: out }] : false;
    };
    const gone = removed();
    const ok = await commit(env, s.rev, [{ op: "set", path: "/pages", value: out }], retry);
    saving = false;
    if (!ok) return;
    finish(true);
    // As the widget drawer does: what they stored waits in the trash, and Undo puts them back
    // where they were, with it (docs/widget-data.md §5.4).
    if (gone.length) {
      const names = gone.map((g) => `"${g.name}"`);
      const text = names.length === 1 ? t("Removed {name}.", { name: names[0] }) : names.length === 2 ? t("Removed {a} and {b}.", { a: names[0], b: names[1] })
        : t("Removed {name} and {n} more.", { name: names[0], n: names.length - 1 });
      env.undoRemove?.(text, gone.map((g) => g.args));
    }
  }

  function removed() {
    return removedWidgets(original, startIds, pages, s.plugins);
  }

  async function cancel() {
    if (undo.length && !(await ask(t("Leave without saving your layout changes?"), [[t("Discard"), "danger", true], [t("Keep editing"), "", false]]))) return;
    finish(false);
  }

  function finish(saved) {
    bar.remove();
    document.body.classList.remove("editing");
    dash.remove();
    realDash.hidden = false;
    document.removeEventListener("keydown", onKey, true);
    removeEventListener("resize", onResize);
    session = null;
    env.done(saved, current);
  }

  return { cancel };
}

/** How far, in px, a resize edge is pulled before it moves; a card's own grip has as much (card-drag.js). */
const EDGE_SLOP = 3;

/**
 * Pointer dragging with a small threshold so clicks still work. Escape cancels; `end`
 * gets ok=false then. `move` gets the offset from where the drag started.
 */
function pointerDrag(el, { start, move, end, ignore, threshold = 5 }) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || ignore?.(e)) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let active = false;
    // Listen on the window, not the element: a lifted card ignores the pointer
    // (pointer-events: none) so the cards under it can be found, which also ends capture.
    // Pointer events can come several times per frame; handle only the latest one per frame.
    let last = null;
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (last) move?.(last, last.clientX - x0, last.clientY - y0);
      last = null;
    };
    const onMove = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!active) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < threshold) return;
        active = true;
        document.body.classList.add("pointer-dragging");
        // The press, not this move, says where on the card it was grabbed.
        start?.(e);
      }
      ev.preventDefault();
      last = ev;
      frame ||= requestAnimationFrame(flush);
    };
    const stop = (ev, ok) => {
      cancelAnimationFrame(frame);
      if (ok && last) flush();
      removeEventListener("pointermove", onMove, true);
      removeEventListener("pointerup", onUp, true);
      removeEventListener("pointercancel", onCancel, true);
      removeEventListener("keydown", onEsc, true);
      document.body.classList.remove("pointer-dragging");
      if (active) end?.(ev, ok);
    };
    const onUp = (ev) => ev.pointerId === e.pointerId && stop(ev, true);
    const onCancel = (ev) => ev.pointerId === e.pointerId && stop(ev, false);
    const onEsc = (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop(ev, false);
    };
    addEventListener("pointermove", onMove, true);
    addEventListener("pointerup", onUp, true);
    addEventListener("pointercancel", onCancel, true);
    addEventListener("keydown", onEsc, true);
  });
}

