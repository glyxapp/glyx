// How many cells across the page on show is drawn on (docs/grid.md §7): its own 24, 36 or 48
// (`grid` in glyx.yml), or 24 while the window is too narrow for more, then with a line saying so.
// The dashboard asks here as it lays the page out (main.js relayout); Edit layout, which always
// shows the page's own cells, lists the choices (gridChoices).

import { CELLS, COLS, GAP, GRIDS, ROW, SHOWN, cellPx, rowPx, setGrid } from "./grid.js";
import { placeAll } from "./smart-layout.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";

/** A widget of 6 cells narrower than this (px) cannot show much. */
const MIN_COLUMN_PX = 220;
/** Px a widget of 6 cells has on a dashboard `width` px wide, `cells` across. */
const sixPx = (width, cells) => 6 * cellPx(width, cells) + 5 * GAP;
const holds = (width, cells) => sixPx(width, cells) >= MIN_COLUMN_PX;

/** The cells across page `page` of glyx.yml asks for. */
export const gridOf = (page) => (GRIDS.includes(page?.grid) ? page.grid : CELLS);

/**
 * Sets the grid (grid.js COLS, SHOWN) for `page` on a dashboard `width` px wide. Returns whether
 * the page is one track instead: in the tray (`tray`), or too narrow for 24 cells too.
 */
export function usePageGrid(page, width, tray = false) {
  const cols = gridOf(page);
  setGrid(cols, holds(width, cols) ? cols : CELLS);
  return tray || !holds(width, CELLS);
}

/**
 * `places` ([{ id, x, y, w, h }], of a page of more cells) on `cols` cells: each at its own size, in
 * reading order (by row, then from the left), where it fits highest. In the order of `places`.
 */
export function reflow(places, cols = CELLS) {
  const order = [...places].sort((a, b) => a.y - b.y || a.x - b.x);
  const at = new Map(placeAll(order.map((r) => ({ ...r, x: null, y: null })), cols).map((r) => [r.id, r]));
  return places.map((r) => at.get(r.id));
}

/** Whether one of `items` ([{ x, w }]) has no room where it is on `grid` cells: the page is then laid out anew (reflow). */
export const overflows = (items, grid) => items.some((it) => (it.x ?? 0) + it.w > grid);

/**
 * Of `mates` (pages among which the user goes by their tabs), those on another grid than `grid`,
 * whose cards are so of another size, and the columns they have: { pages, grids }.
 */
export function otherGrids(mates, grid) {
  const others = mates.filter((p) => gridOf(p) !== grid);
  return { pages: others, grids: [...new Set(others.map(gridOf))].sort((a, b) => a - b) };
}

/**
 * The places to draw for `at` (Map id → place, on the page's own cells, which is what is saved):
 * the same, or on 24 cells while the window is too narrow. Shows or takes away the line that says
 * so, over dashboard `dashEl`. `single`: one track, which has no cells to speak of.
 */
export function shownPlaces(at, dashEl, single) {
  const fewer = !single && SHOWN < COLS;
  let note = document.getElementById("gridNote");
  if (!fewer) note?.remove();
  else {
    if (!note) dashEl.before((note = h("div", { class: "update-bar", id: "gridNote", role: "status" })));
    note.textContent = t("This page has a grid of {n} columns. The window is too narrow for it, so it is shown on 24 for now; its own layout is kept.", { n: COLS });
  }
  return fewer ? new Map(reflow([...at.values()]).map((r) => [r.id, r])) : at;
}

/**
 * What a widget's page needs, measured on cells and rows of another size (`from`: { cell, row } in
 * px, as they were then), on the ones there are now: Edit layout changes a page's grid while its
 * widgets are hidden and cannot be measured again. `profile` as smart-layout.js measuredProfile.
 */
export function profileNow(profile, from, cell) {
  if (!from || (from.cell === cell && from.row === ROW)) return profile;
  const wide = (cell + GAP) / (from.cell + GAP), tall = (from.row + GAP) / (ROW + GAP);
  return (w) => {
    const p = profile(w * wide);
    return { full: Math.ceil(p.full * tall), parts: p.parts.map((x) => ({ ...x, rows: x.rows * tall })),
      list: p.list && { ...p.list, per: p.list.per * tall }, short: p.short == null ? p.short : Math.ceil(p.short * tall) };
  };
}

/**
 * The grids to pick from on a dashboard `width` x `height` px: [{ grid, name, say, ok }], `say` how
 * large a 6×4 card is there, `ok` false where the window is too narrow for it.
 */
export function gridChoices(width, height) {
  const names = { 24: t("Standard, 24 columns"), 36: t("Dense, 36 columns"), 48: t("Very dense, 48 columns") };
  return GRIDS.map((grid) => {
    const w = Math.round(sixPx(width, grid)), tall = Math.round(4 * rowPx(width, height, grid) + 3 * GAP);
    const ok = grid === CELLS || holds(width, grid);
    // The sizes are drawn for a 1282 px window, where 6 cells are 303 px.
    const say = !ok ? t("The window is too narrow for it") : Math.abs(w - 303) < 45 ? t("A 6×4 card: {w} × {h} px, the design size", { w, h: tall })
      : w < 250 ? t("A 6×4 card: {w} × {h} px, rather tight", { w, h: tall }) : t("A 6×4 card: {w} × {h} px", { w, h: tall });
    return { grid, name: names[grid], say, ok };
  });
}
