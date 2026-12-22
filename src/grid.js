// The dashboard grid (docs/grid.md, docs/ui/free-grid-layout.md): 24 cells that share the
// window width (36 or 48 on a page that asks for more), rows of 29 px or more (fitRow), 14 px gaps. A widget is a number of cells wide
// and rows tall, at a place on its page's grid. Shared by the dashboard (main.js), the layout
// editor and Smart layout.

import { t } from "./i18n.js";

/** Cells across a page unless it says otherwise; the most a widget is wide, on any page. */
export const CELLS = 24;
/** The grids a page may have (`grid` in glyx.yml, config.rs PAGE_GRIDS). */
export const GRIDS = [CELLS, 36, 48];
/** Cells across the page on show (the dashboard's, or the editor's while it is open): what its places count in. */
export let COLS = CELLS;
/** Cells across as it is drawn: COLS, or 24 while the window is too narrow for more (page-grid.js). */
export let SHOWN = CELLS;
/** Sets COLS, and SHOWN when other. */
export function setGrid(cols, shown = cols) {
  COLS = cols;
  SHOWN = shown;
}
/** Height of a row in a 1282 px window, the window the sizes are drawn for; never less. */
const BASE_ROW = 29;
/** Height of a row now: set by fitRow for the dashboard's size. */
export let ROW = BASE_ROW;
export const GAP = 14;
/** Widths a card's right edge snaps to (¼ ⅓ ½ ⅔ ¾ … of the page), within a cell. */
export const NEAT_COLS = [6, 8, 12, 16, 18, 24];
/** Narrowest widget, in cells of the 24-column grid (250 px in a 1282 px window), unless its plugin declares a narrower shape. */
export const MIN_COLS = 5;
/** Heights of the size tiers (docs/widget-sizes.md §3): each tier is two of the one below. */
export const TIER_ROWS = [2, 4, 8, 16];
export const TIERS = ["mini", "tiny", "small", "medium", "large", "huge", "gigantic"];
export const MIN_ROWS = 2;
export const MAX_ROWS = 60;
/** Width of a cell on a dashboard `width` px wide (its padding included), `cells` across. */
export const cellPx = (width, cells = SHOWN) => (width - 2 * GAP - (cells - 1) * GAP) / cells;
/** Width of one cell plus a gap in a 1282 px window, for sizes written in px before the grid. */
const STEP_1282 = cellPx(1282, CELLS) + GAP;
/** Rows of one screen: the 24 x 16 band the size tiers are drawn on (docs/widget-sizes.md §3); as many more as the page has cells. */
const SCREEN_ROWS = 16;
/**
 * How much taller than the cells' proportion a row may grow so 16 rows reach the window's foot.
 * At 1.15 the default 1282 × 822 window (a dashboard of about 777 px, 16% over) kept 29 px rows
 * and an empty band of a row and a half under the grid.
 */
const STRETCH = 1.2;

/**
 * Sets ROW for a dashboard `width` x `height` px (its padding included) and says whether it
 * changed. A row keeps to the cells as in a 1282 px window (43 px a row for 53 px a cell), so a
 * 3x2 or a 6x4 keeps its shape in a wider window instead of flattening, but 16 rows stay within
 * the screen, fill it when it is up to STRETCH taller, and a row is never under 29 px. `single`: the page is one track (tray, narrow
 * window), where rows stay at 29 px.
 */
export function fitRow(width, height, single = false) {
  // A hidden dashboard (while the layout is edited) keeps the rows it had.
  if (!single && !(width > 0 && height > 0)) return false;
  const row = single ? BASE_ROW : rowPx(width, height);
  if (row === ROW) return false;
  ROW = row;
  return true;
}

/** The height fitRow gives a row of a dashboard `width` x `height` px, `cells` across. */
export function rowPx(width, height, cells = SHOWN) {
  const step = cellPx(width, cells) + GAP;
  const screen = (height - 2 * GAP + GAP) / ((SCREEN_ROWS * cells) / CELLS);
  const locked = (step * (BASE_ROW + GAP)) / STEP_1282 - GAP;
  const fill = screen - GAP;
  // A window a little taller than that proportion: the rows take the rest of its height, so 16
  // rows end at its foot rather than over an empty band (1280 x 791: 31.75 px for 29, 7% taller).
  // Much taller, the shapes would stretch: the rows keep to the cells and the band stays.
  return Math.max(BASE_ROW, Math.floor((fill <= locked * STRETCH ? fill : locked) * 4) / 4);
}

/** Height in px of `rows` rows, gaps included. */
export const rowsPx = (rows) => rows * ROW + (rows - 1) * GAP;

/** Rows a px height rounds to (a height written in px before the grid, so in rows of 29 px). */
export const pxToRows = (px) => clampRows(Math.round((px + GAP) / (BASE_ROW + GAP)));

/** Fewest rows that hold `px` of content. */
export const rowsFor = (px) => clampRows(Math.ceil((px + GAP - 0.5) / (ROW + GAP)));

const clampRows = (r) => Math.max(MIN_ROWS, Math.min(MAX_ROWS, r));

/** Width class a widget lays out for (docs/widget-sizes.md §3.3): as 3, 6, 12 or 24 cells. */
export const widthClass = (cols) => (cols <= 5 ? "mini" : cols <= 9 ? "narrow" : cols <= 17 ? "half" : "full");
/** Height class: one line, a short block, half the screen, the whole screen. */
export const heightClass = (rows) => (rows <= 3 ? "line" : rows <= 7 ? "short" : rows <= 15 ? "tall" : "screen");

/** Size tier of `cols` x `rows`: the width and height classes added up, as in the tier table. */
export function tierOf(cols, rows) {
  const w = ["mini", "narrow", "half", "full"].indexOf(widthClass(cols));
  const h = ["line", "short", "tall", "screen"].indexOf(heightClass(rows));
  return TIERS[w + h];
}

/** The tier of `cols` x `rows` as the user reads it, in this computer's language (tierOf is the key). */
export function tierLabel(cols, rows) {
  const names = { mini: t("mini"), tiny: t("tiny"), small: t("small"), medium: t("medium"), large: t("large"), huge: t("huge"), gigantic: t("gigantic") };
  return names[tierOf(cols, rows)];
}

/**
 * The height a drag lands on: the nearest the widget has a layout for at `cols` cells (its
 * shapes that wide, else of that width class), else the nearest tier (2 4 8 16). Alt drags
 * freely. A height in between (a Timer dragged to 6 rows) showed the layout below it over an
 * empty band.
 */
export function snapRows(rows, limits = null, cols = null) {
  const shapes = limits?.shapes || [];
  const at = shapes.filter(([w]) => w === cols);
  const near = at.length ? at : shapes.filter(([w]) => cols && widthClass(w) === widthClass(cols));
  const heights = (near.length ? near.map(([, h]) => h) : TIER_ROWS).filter((h) => !limits || (h >= limits.min[1] && h <= limits.max[1]));
  return heights.length ? heights.reduce((a, b) => (Math.abs(b - rows) < Math.abs(a - rows) ? b : a)) : rows;
}

/** The width a drag lands on: the nearest the widget has a layout for, else `fallback`. */
export function snapCols(cols, limits, fallback = cols) {
  const widths = [...new Set((limits?.shapes || []).map(([w]) => w))];
  return widths.length ? widths.reduce((a, b) => (Math.abs(b - cols) < Math.abs(a - cols) ? b : a)) : fallback;
}

/** Cells a px width rounds to, measured in a 1282 px window. */
const pxToCells = (px) => Math.max(1, Math.min(CELLS, Math.round((px + GAP) / STEP_1282)));

/**
 * A plugin's size limits on the grid for a variant (plugins.rs size_limits): `min` and `max`
 * as [cells, rows] (by default the box around its shapes), its size-tier `shapes`, and
 * whether it fits itself into heights below its content (`adaptive`).
 */
export function sizeLimits(manifest, variant) {
  const parse = (s) => {
    const m = /^(\d+)x(\d+)$/.exec(s || "");
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  const own = (variant && manifest?.variants?.[variant]?.size) || {};
  const size = manifest?.size || {};
  const shapes = (own.shapes || size.shapes || []).map(parse).filter(Boolean);
  const around = (pick) => (shapes.length ? [pick(...shapes.map((s) => s[0])), pick(...shapes.map((s) => s[1]))] : null);
  return {
    min: parse(own.min) || parse(size.min) || around(Math.min) || [MIN_COLS, MIN_ROWS],
    max: parse(own.max) || parse(size.max) || around(Math.max) || [CELLS, MAX_ROWS],
    shapes,
    adaptive: !!size.adaptive,
    cap: parse(size.default)?.[1] ?? null,
  };
}

/**
 * A plugin's three main layouts for a variant (manifest size.layouts, docs/widget-sizes.md §3.6):
 * [{ name: "standard" | "medium" | "minimal", cols, rows }], the variant's own when it names
 * them, else the plugin's. Empty when it names none.
 */
/** Sizes [cols, rows] smallest first: narrowest, then shortest (3×2, 6×2, 6×4, 6×8, 12×2, 12×4…). */
export const bySize = (a, b) => a[0] - b[0] || a[1] - b[1];

export function layoutsOf(manifest, variant) {
  const own = (variant && manifest?.variants?.[variant]?.size?.layouts) || manifest?.size?.layouts || {};
  return ["standard", "medium", "minimal"].flatMap((name) => {
    const m = /^(\d+)x(\d+)$/.exec(own[name] || "");
    return m ? [{ name, cols: Number(m[1]), rows: Number(m[2]) }] : [];
  });
}

/**
 * Rows a widget gets: its fixed rows or the rows its content needs, kept within its limits.
 * A plugin that cannot fit itself into less is never made shorter than its content. One that
 * can (a list) and has no rows set stops at its default height (`limits.cap`) and pages the
 * rest, so a long feed does not stretch the page. A plugin with tier shapes that fits its
 * content lands on their heights (shapeRows), `cols` wide when known.
 */
export function effectiveRows(fixed, fit, limits, cols = null) {
  let want = fixed ?? (limits.adaptive && limits.cap ? Math.min(fit, limits.cap) : fit);
  if (fixed == null && limits.shapes?.length) want = shapeRows(want, limits, cols);
  const rows = Math.max(limits.min[1], Math.min(limits.max[1], want));
  return limits.adaptive ? rows : Math.max(rows, fit);
}

/**
 * The tier height a widget that fits its content takes (widget-architecture.md §13.1b), among
 * the heights of the plugin's shapes as wide as `cols` (all of them when none or not known): the
 * lowest that holds its content. One that fits itself into less goes no taller than its default
 * size (`limits.cap`), whose layout it then fills; one that cannot takes its content's height
 * when no shape holds it.
 * (Taking the tallest shape under the content instead left a 3-row usage widget at 2 rows, as
 * a one-line glance; and a layout that grows with its frame never shrinks back from a tall shape.)
 */
export function shapeRows(want, limits, cols = null) {
  const same = cols ? limits.shapes.filter(([w]) => widthClass(w) === widthClass(cols)) : [];
  let heights = [...new Set((same.length ? same : limits.shapes).map(([, h]) => h))].sort((a, b) => a - b);
  // One line tall is a size the user picks, never one fitting lands on: there the widget is its
  // glance, which fills its frame, so its content would always "need" one line and it would
  // stay there (a usage widget measured before its data came in did).
  if (heights.some((h) => h > 3)) heights = heights.filter((h) => h > 3);
  const up = heights.find((h) => h >= want);
  if (!limits.adaptive) return up ?? want;
  const cap = limits.cap ?? Infinity;
  return up != null && up <= cap ? up : heights.filter((h) => h <= cap).pop() ?? heights[0];
}

/**
 * The shape of `limits` nearest to `cols` x `rows`, for a widget whose variant changed to one
 * with other shapes (widget-architecture.md §13.1c): the same width class if it has one, else
 * the nearest width, then the nearest height (the lower on a tie). Null without shapes.
 */
export function nearestShape(limits, cols, rows) {
  if (!limits.shapes?.length) return null;
  const same = limits.shapes.filter(([w]) => widthClass(w) === widthClass(cols));
  const pool = same.length ? same : limits.shapes;
  return [...pool].sort((a, b) => Math.abs(a[0] - cols) - Math.abs(b[0] - cols) || Math.abs(a[1] - rows) - Math.abs(b[1] - rows) || a[1] - b[1])[0];
}

/** A widget's own width within its column, in cells, or null for the whole column. */
export function widgetCells(w) {
  if (typeof w.cols === "number") return w.cols;
  if (typeof w.width === "number") return pxToCells(w.width);
  return null;
}

/** A widget's fixed height in rows, or null when it fits its content. */
export function widgetRows(w) {
  if (typeof w.rows === "number") return clampRows(w.rows);
  if (typeof w.height === "number") return pxToRows(w.height);
  return null;
}
