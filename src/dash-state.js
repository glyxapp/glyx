// The dashboard's state, for the modules that draw it: main.js (the page, its cards, the bridge
// to their pages) and what was split from it, focus.js, card-drag.js and tabs.js. One object,
// `dash`, changed in place; `board`, what those modules ask main.js to do without importing it
// (loading main.js starts the shell); and what can be read off a card or the page alone.
// Before, all of this was module-level `let`s of main.js, which nothing else could reach.

import { CELLS, GAP, ROW, MIN_COLS, MIN_ROWS, MAX_ROWS } from "./grid.js";

/**
 * @typedef {{ id: string, el: HTMLElement, iframe: HTMLIFrameElement, err: HTMLElement, ready: boolean,
 *             cfg: object, draft: object | null }} Widget
 */

export const dash = {
  /** What the host says the dashboard is (layout_get): pages, theme, window; null before the first load. */
  layout: null,
  /** The page shown. */
  pageIndex: 0,
  /** @type {Map<string, Widget>} instance id -> widget, for the cards of the page shown */
  byId: new Map(),
  /** Run once after the next load, e.g. to open the settings of a widget just added. */
  afterLoad: [],
  /** Places on this page: { el (the first card of a stack), cfg, index }. */
  placed: [],
  /** Stacks on this page: { key, els (cards, the first one placed), at (the one shown) }. */
  stacks: [],
  /** A stack's card -> its stack. */
  stackByEl: new Map(),
  /** Where each place is, by widget id: the last relayout's. */
  lastPlaces: new Map(),
  /** A page that fits the screen is laid out by Smart layout, not saved: { page, places }. */
  fitPlaces: null,
  /**
   * Places shown before they are saved (a size picked in the widget drawer, a card being dragged):
   * { page, places }. While they show, a page that fits the screen is not laid out again.
   */
  draftPlaces: null,
  /**
   * Focus (focus.js): the window shrinks around one widget, which keeps its size; the others and
   * the title bar hide until it is left. Not saved. The id of that widget, or null.
   */
  focusId: null,
  /** The backdrop last asked of the host, so theme previews do not repeat it. */
  appliedBackdrop: null,
  /** A page's tab is a text box now (tabs.js renamePage): a reload must not draw the tabs over it. */
  renaming: false,
  /** The profile button is a text box just now (profile-menu.js): a reload leaves it as it is. */
  renamingProfile: false,
};

/**
 * What main.js does for the modules split from it; it sets these as it loads, before anything
 * can call them: relayout(), tellContext(w), applyLook(w), applyTheme(), showPage(i),
 * smartPage(opts) (Smart layout's places for the page shown), toggleFullscreen(),
 * editLayout(grid) (Edit layout on the page shown; `grid` true: at the menu of its grids),
 * preview(id, draft) (a widget's look before it is saved; null: the saved one).
 */
export const board = { relayout: null, tellContext: null, applyLook: null, applyTheme: null, showPage: null, smartPage: null, toggleFullscreen: null, editLayout: null, preview: null };

/** Whether the layout editor owns the dashboard (layout-edit.js marks the body while it does). */
export const isEditing = () => document.body.classList.contains("editing");

/** What the widget looks like now: its saved settings with the settings drawer's draft on top. */
export function lookOf(w) {
  return { ...w.cfg, ...w.draft, style: { ...w.cfg.style, ...w.draft?.style } };
}

/** Grid limits from the manifest (bridge.rs minSize, maxSize, shapes, adaptive). */
export function limitsOf(w) {
  return {
    min: w.cfg.minSize || [MIN_COLS, MIN_ROWS], max: w.cfg.maxSize || [CELLS, MAX_ROWS], shapes: w.cfg.shapes || [],
    adaptive: !!w.cfg.adaptive, cap: w.cfg.defaultSize?.[1] ?? null,
  };
}

/** The widget whose card `el` is, or null (a blocked widget's card, one that left the page). */
export function widgetOf(el) {
  const w = dash.byId.get(el.dataset.id);
  return w?.el === el ? w : null;
}

/** A card of a stack shows when it is the stack's card on top; the others draw nothing (host.widget). */
export function shownInStack(el) {
  const st = dash.stackByEl.get(el);
  return !st || st.els[st.at] === el;
}

/** The rows a page that fits the screen has: as many as the dashboard shows. */
export function screenRows() {
  // While the layout is edited the dashboard is hidden and the editor's page shows instead.
  const el = document.querySelector("#edash") || document.querySelector("#dash");
  return Math.max(4, Math.floor((el.clientHeight - 2 * GAP + GAP) / (ROW + GAP)));
}

/**
 * The places of the widgets of `widgets` (a page's, in order, those turned off left out), each
 * run of neighbours with the same `stack` as one: [{ members: [cfg…], key }], `key`
 * (null for a widget alone) naming the stack by its members (docs/widget-architecture.md §13.22).
 */
export function stackGroups(widgets) {
  const out = [];
  for (let i = 0; i < widgets.length; ) {
    let j = i + 1;
    if (widgets[i].stack) while (j < widgets.length && widgets[j].stack === widgets[i].stack) j++;
    const members = widgets.slice(i, j);
    out.push({ members, key: members.length > 1 ? `stack:${members.map((c) => c.id).join(",")}` : null });
    i = j;
  }
  return out;
}
