// A card dragged on the dashboard: by its bottom edge to resize it, down and across
// (dragToResize), by its title bar to move it (dragToMove, docs/settings.md §3.6). The page
// shows where everything goes while the drag lasts (`dash.draftPlaces`), and what was shown is what is saved to glyx.yml, with Undo.
// Out of main.js: the places and stacks are dash-state.js's, and laying the page out, a card's
// look and Smart layout are asked of the dashboard (`board`).

import { COLS, GAP, NEAT_COLS, ROW, SHOWN, cellPx, effectiveRows, rowsPx, snapCols, snapRows, tierLabel } from "./grid.js";
import { placeAll, rowsOf, settleAround, snapLeft } from "./smart-layout.js";
import { h } from "./dom.js";
import { holdFree } from "./hold-free.js";
import { edit } from "./config.js";
import { ask, toast, lazy } from "./dialog.js";
import { invoke, notify } from "./host.js";
import { t } from "./i18n.js";
import { dash, board, isEditing, lookOf, limitsOf, screenRows } from "./dash-state.js";

const settingsJs = lazy(() => import("./settings.js"));
const saveWidget = (...a) => settingsJs().then((m) => m.saveWidget(...a));
const $ = (sel) => document.querySelector(sel);
/** Whether page `pi` is laid out to fit the screen now: not while a narrow window shows it on fewer cells (page-grid.js). */
const fitsScreen = (pi) => dash.layout.pages[pi]?.mode === "fit" && SHOWN === COLS;
/** What a write to glyx.yml needs of its caller (config.js): the host, and where an error is said. */
const ENV = { invoke, notify };

/**
 * Writes places to glyx.yml: x, y, cols and rows of every widget whose place changed (a stack's
 * cards share theirs), plus `extra` fields per id (e.g. { fixed: true }). Resolves to whether
 * it saved.
 */
export function savePlaces(pi, places, extra = {}, mode = undefined) {
  // From the file as it is, again when another save came between (config.js edit): a card let go
  // just after another, or after a title-bar action, is saved too.
  return edit(ENV, (s) => placeOps(s, pi, places, extra, mode, dash.stacks.map((st) => st.els.map((el) => el.dataset.id))));
}

/**
 * The patches of savePlaces for glyx.yml as `s` (its head) has it; null when page `pi` is gone.
 * `stacked`: the ids of each stack's cards on the page shown, the one placed first.
 */
export function placeOps(s, pi, places, extra = {}, mode = undefined, stacked = []) {
  const page = s.config.pages?.[pi];
  if (!page) return null;
  // `mode` ("dynamic" or "fit"): the page's mode changes with the places, in the same write.
  const modeOps = mode === undefined || (page.mode || "dynamic") === mode ? []
    : [mode === "dynamic" ? { op: "remove", path: `/pages/${pi}/mode` } : { op: "set", path: `/pages/${pi}/mode`, value: mode }];
  if (mode !== undefined) page.mode = mode === "dynamic" ? undefined : mode;
  const ids = s.widgetIds?.[pi] || [];
  const at = new Map(places.map((r) => [r.id, r]));
  // A page that fits the screen shows what was saved when it fits, else what Smart layout makes of
  // it, sizes too. What is saved is what shows: the Fixed widgets' sizes with their places, so the
  // page fits as it is next time and stays as it was left (Vocabulary saved 6x8 but shown 6x4
  // made the page not fit, and Smart layout moved a widget just put somewhere back). An Auto
  // widget keeps fitting its content: only where it goes is written, and the widgets named in
  // `extra` (one just resized) get theirs.
  const sized = page.mode === "fit" ? new Set(Object.keys(extra)) : null;
  // Cards of a stack take their first card's place.
  for (const [head, ...rest] of stacked) {
    const first = at.get(head);
    if (first) for (const id of rest) at.set(id, { ...first, id });
  }
  const ops = [];
  page.widgets.forEach((wc, wi) => {
    const r = at.get(ids[wi]);
    const base = `/pages/${pi}/widgets/${wi}`;
    if (r) {
      const own = !sized || sized.has(ids[wi]) || wc.fixed === true;
      for (const [k, v] of [["x", r.x], ["y", r.y], ...(own ? [["cols", r.w], ["rows", r.h]] : [])]) if (wc[k] !== v) ops.push({ op: "set", path: `${base}/${k}`, value: v });
      if (own && wc.height !== undefined) ops.push({ op: "remove", path: `${base}/height` });
      if (own && wc.width !== undefined) ops.push({ op: "remove", path: `${base}/width` });
    }
    for (const [k, v] of Object.entries(extra[ids[wi]] || {})) {
      if (v === undefined || v === false) {
        if (wc[k] !== undefined) ops.push({ op: "remove", path: `${base}/${k}` });
      } else if (wc[k] !== v) ops.push({ op: "set", path: `${base}/${k}`, value: v });
    }
    // A widget given an id-less place keeps finding its secrets and pills by id; one placed
    // again goes by the id of the one it shows (docs/profiles.md §6.3).
    if ((r || extra[ids[wi]]) && wc.id === undefined && !wc.use) ops.push({ op: "set", path: `${base}/id`, value: ids[wi] });
  });
  return [...ops, ...modeOps];
}

/**
 * Drag the bottom edge to fix the height in grid rows, and sideways to fix the width in cells (as
 * the right edge in Edit layout); double-click to go back to fitting the content. Letting go at
 * the rows that just hold the content (the edge turns green) does the same. Heights within a row
 * of a size tier (2, 4, 8, 16) land on it, widths within a cell of ¼ ⅓ ½ ⅔ ¾ of the page (or the
 * widths the widget has a layout for); Alt drags freely, and so does the pointer once held still (hold-free.js).
 */
export function dragToResize(w, grip) {
  grip.addEventListener("pointerdown", (e) => {
    // The main button only: a right click on the edge is no pull.
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startX = e.clientX;
    const { height: startH, width: startW } = w.el.getBoundingClientRect();
    // The rows it has on show: on a page that fits the screen Smart layout may give it other
    // rows than its own, and let go where it started, nothing is to change.
    const startRows = dash.lastPlaces.get(w.id)?.h || Number(w.el.dataset.rows) || w.fit;
    const lim = limitsOf(w);
    // A plugin that cannot fit itself into less never goes below its content.
    const low = lim.adaptive ? lim.min[1] : Math.max(lim.min[1], w.fit);
    const auto = effectiveRows(null, w.fit, lim, Number(w.el.dataset.cells) || null);
    const pi = dash.pageIndex;
    // A page that fits the screen places its cards from Smart layout, not from their rows: there
    // the card and the widgets around it are shown where Smart layout puts them for each height.
    // Auto there is not the content's height but what Smart layout gives, so a drag never means
    // Auto (double-click does): released at its content's height, it stayed as it was.
    const onFit = fitsScreen(pi);
    const before = [...dash.lastPlaces.values()].map((r) => ({ ...r }));
    const startCols = dash.lastPlaces.get(w.id)?.w ?? (Number(w.el.dataset.cells) || 6);
    const left = dash.lastPlaces.get(w.id)?.x ?? 0;
    const dashEl = $("#dash");
    // One track (the tray, a narrow window), or fewer cells than the page has, has no widths to give.
    const across = dashEl.classList.contains("can-move");
    const step = cellPx(dashEl.clientWidth) + GAP;
    const colsPx = (c) => c * step - GAP;
    const [minCols, maxCols] = [Math.max(3, lim.min[0]), Math.min(lim.max[0], COLS - left)];
    let cols = startCols;
    let rows = startRows;
    let fit = false;
    let shown = null;
    let busy = false;
    w.el.classList.add("resizing");
    // The card's edge follows the pointer, px by px. Its rows, and the widgets around it, change
    // only on the heights it has a layout for, and the page inside keeps the layout of those rows,
    // so nothing lays itself out again at every px; let go, the edge settles on them. Before, the
    // card jumped from one such height to the next, only once the pointer was past halfway.
    const chrome = startH - w.iframe.getBoundingClientRect().height;
    const [minPx, maxPx] = [rowsPx(low), rowsPx(lim.max[1])];
    w.el.style.alignSelf = "start";
    w.el.style.justifySelf = "start";
    const hold = () => {
      w.snapPx = rowsPx(rows);
      w.iframe.style.flex = "none";
      w.iframe.style.height = `${Math.max(0, w.snapPx - chrome)}px`;
    };
    hold();
    // Where the edge lands when let go: a dashed outline of those rows with their size, so the
    // snap is seen coming, not a surprise.
    const snap = h("div", { class: "w-slot snap", "aria-hidden": "true" }, h("span", { class: "w-slot-size" }));
    $("#dash").append(snap);
    const showSnap = () => {
      const c = cols;
      snap.style.gridColumn = `${Number(/^\d+/.exec(w.el.style.gridColumn)?.[0]) || left + 1} / span ${cols}`;
      snap.style.gridRow = `${/^\d+/.exec(w.el.style.gridRow)?.[0] ?? 1} / span ${rows}`;
      snap.classList.toggle("fit", fit);
      const off = lim.shapes.length > 0 && !lim.shapes.some(([a, b]) => a === c && b === rows);
      snap.firstChild.textContent = `${c}×${rows} · ${fit ? t("fits its content") : off ? t("no layout for this size") : tierLabel(c, rows)}`;
    };
    showSnap();
    async function preview() {
      if (busy) return;
      busy = true;
      try {
        while ((shown?.rows !== rows || shown?.cols !== cols) && !drag.signal.aborted) {
          const want = { rows, cols };
          const places = await board.smartPage({ size: { id: w.id, ...want } });
          if (drag.signal.aborted || pi !== dash.pageIndex || !places) break;
          shown = { ...want, places };
          slideCards(() => {
            dash.draftPlaces = { page: pi, places: new Map(places.map((r) => [r.id, r])) };
            board.relayout();
          });
          showSnap();
        }
      } finally {
        busy = false;
      }
    }
    // The edge stays put for the first few px: a click on it, or the first click of the
    // double-click that goes back to Auto, that shakes by a px made the card Fixed at the nearest
    // height and saved it.
    let pulled = false;
    let last = null;
    const held = holdFree(() => move(last));
    const move = (ev) => {
      last = ev;
      const free = ev.altKey || held.free;
      let off = false;
      if (!pulled && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
      pulled = true;
      const px = Math.max(minPx, Math.min(maxPx, startH + ev.clientY - startY));
      w.el.style.height = `${px}px`;
      let nextCols = cols;
      if (across) {
        // The right edge follows the pointer too; the width lands on whole cells.
        const wpx = Math.max(colsPx(minCols), Math.min(colsPx(maxCols), startW + ev.clientX - startX));
        w.el.style.width = `${wpx}px`;
        const c = Math.round((wpx + GAP) / step);
        // Where it started stays put: a card 7 cells wide is not snapped to 6 by a click.
        const near = c === startCols ? c : snapCols(c, lim, NEAT_COLS.find((n) => Math.abs(n - c) <= 1) ?? c);
        nextCols = Math.max(minCols, Math.min(maxCols, free ? c : near));
        off = nextCols !== c;
        w.el.classList.toggle("resizing-across", Math.abs(ev.clientX - startX) > 6);
      }
      const raw = Math.round((px + GAP) / (ROW + GAP));
      const next = Math.max(low, Math.min(lim.max[1], free ? raw : snapRows(raw, lim, nextCols)));
      // Rows cut off by the limits are no size to hold for.
      off ||= next !== Math.max(low, Math.min(lim.max[1], raw));
      held.track(ev, off, snap);
      if (next === rows && nextCols === cols && w.draft) return;
      rows = next;
      cols = nextCols;
      hold();
      // Auto is the content's height at the width it had: a new width is a size of the user's.
      fit = !onFit && cols === startCols && rows === auto;
      w.draft = { ...w.draft, fixed: true, rows, cols: cols !== startCols ? cols : w.cfg.cols };
      w.el.classList.toggle("at-fit", fit);
      board.applyLook(w);
      showSnap();
      // The card takes its new rows on the next frame (relayoutSoon).
      requestAnimationFrame(() => !drag.signal.aborted && showSnap());
      if (onFit) preview();
    };
    const drag = new AbortController();
    const on = (type, fn) => grip.addEventListener(type, fn, { signal: drag.signal });
    on("pointermove", move);
    // Let go, the edge slides to `px` (the rows it lands on), then the card is the grid's again.
    const end = (px = rowsPx(rows), wpx = colsPx(cols)) => {
      if (drag.signal.aborted) return false;
      drag.abort();
      held.stop();
      snap.remove();
      w.el.classList.remove("resizing", "resizing-across", "at-fit");
      w.el.style.transition = "height .15s ease-out, width .15s ease-out";
      w.el.style.height = `${px}px`;
      if (w.el.style.width) w.el.style.width = `${wpx}px`;
      setTimeout(() => {
        for (const k of ["height", "width", "transition", "alignSelf", "justifySelf"]) w.el.style[k] = "";
        w.iframe.style.flex = w.iframe.style.height = "";
        w.snapPx = null;
        if (w.ready) board.tellContext(w);
      }, 170);
      return true;
    };
    // A drag cut short (Alt+Tab, a touch or pen cancel) goes back to the saved height. Without
    // this the card kept .resizing, which stops it from ever following its content again.
    const cancel = () => {
      if (!end(startH, startW)) return;
      w.draft = null;
      board.applyLook(w);
      if (shown) slideCards(() => ((dash.draftPlaces = null), board.relayout()));
    };
    on("pointercancel", cancel);
    on("lostpointercapture", cancel);
    on("pointerup", async () => {
      const was = lookOf({ ...w, draft: null });
      // Never pulled (a click, the first of a double-click): nothing is to change, also for a card
      // that is Auto, which a pull let go at the rows it had makes Fixed.
      const same = !pulled || (rows === startRows && cols === startCols && was.pinned);
      if (!end(same ? startH : rowsPx(rows), same ? startW : colsPx(cols))) return;
      if (fit) {
        w.draft = null;
        board.applyLook(w);
        if (!was.fixed) return;
        const ok = await saveWidget(w.id, (base, widget) => autoHeight(base, widget), ENV, false, pi);
        if (ok) board.preview(w.id, { fixed: false });
        return;
      }
      if (same) {
        if (shown) slideCards(() => ((dash.draftPlaces = null), board.relayout()));
        return;
      }
      // Past the screen of a page that fits it: scroll, or keep one screen as the preview showed.
      const over = overflowing(pi, w.id, { w: cols, h: rows }, new Map(before.map((r) => [r.id, r])));
      const scroll = over ? await askScroll() : false;
      // The size is the user's now (Fixed); the widgets around it move as little as they can.
      // What was shown is what is saved.
      const places = scroll === null ? null : scroll ? over : shown?.rows === rows && shown?.cols === cols ? shown.places : await board.smartPage({ size: { id: w.id, cols, rows } });
      if (scroll) delete dash.layout.pages[pi].mode;
      if (!places || pi !== dash.pageIndex) {
        w.draft = null;
        board.applyLook(w);
        if (shown) slideCards(() => ((dash.draftPlaces = null), board.relayout()));
        return;
      }
      dash.draftPlaces = { page: pi, places: new Map(places.map((r) => [r.id, r])) };
      board.relayout();
      const said = w.cfg.title ? t("Resized {name}", { name: w.cfg.title }) : t("Resized the widget");
      const ok = await keepPlaces(pi, places, before, said, { [w.id]: { fixed: true } }, { [w.id]: { fixed: was.fixed || undefined } }, scroll);
      if (!ok) {
        w.draft = null;
        board.applyLook(w);
      }
    });
  });
  grip.addEventListener("dblclick", async () => {
    if (!lookOf(w).fixed) return;
    const ok = await saveWidget(w.id, (base, widget) => autoHeight(base, widget), ENV, false, dash.pageIndex);
    if (ok) board.preview(w.id, { fixed: false });
  });
}

/** Whether widgets can be dragged on the dashboard: not pinned to the desktop, not one track. */
const canMove = () => $("#dash").classList.contains("can-move") && !dash.focusId && !document.body.classList.contains("mode-widget") && !isEditing();

/**
 * Drag a widget by its title bar to move it (docs/settings.md §3.6). A dashed outline follows
 * the pointer, and the page shows at once where everything goes if it is dropped there: the
 * widget itself (faded) and the others sliding to their new places. Its left edge snaps to ¼ ⅓ ½
 * ⅔ ¾ of the page and to the other widgets' edges (Alt: freely); Esc gives up and puts them back.
 */
export function dragToMove(w) {
  const head = w.el.querySelector(".w-head");
  head.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, a, input, select") || !canMove()) return;
    const p = dash.placed.find((q) => q.el === w.el || dash.stackByEl.get(q.el)?.els.includes(w.el));
    const from = p && dash.lastPlaces.get(p.cfg.id);
    if (!from) return;
    const id = p.cfg.id;
    const pi = dash.pageIndex;
    // Where everything is before the drag: the preview rewrites lastPlaces as it goes.
    const base = new Map([...dash.lastPlaces].map(([k, r]) => [k, { ...r }]));
    const others = [...base].filter(([k]) => k !== id).map(([, r]) => r);
    const dashEl = $("#dash");
    const card = w.el.getBoundingClientRect();
    const grab = { x: e.clientX - card.left, y: e.clientY - card.top };
    let slot = null;
    let to = null;
    // The places shown for `to`; a fit page works them out with Smart layout, one at a time.
    let shown = null;
    let busy = false;
    const at = (ev) => {
      const box = dashEl.getBoundingClientRect();
      const step = cellPx(dashEl.clientWidth) + GAP;
      const { x } = snapLeft((ev.clientX - grab.x - box.left - GAP + dashEl.scrollLeft) / step, from.w, others, ev.altKey);
      return { x, y: Math.max(0, Math.round((ev.clientY - grab.y - box.top - GAP + dashEl.scrollTop) / (ROW + GAP))) };
    };
    async function preview() {
      if (busy) return;
      busy = true;
      try {
        while (to && shown?.to !== to && !drag.signal.aborted) {
          const want = to;
          const places = await placesAfterMove(id, want, base);
          if (drag.signal.aborted || pi !== dash.pageIndex) return;
          if (!places) break;
          shown = { to: want, places };
          slideCards(() => {
            dash.draftPlaces = { page: pi, places: new Map(places.map((r) => [r.id, r])) };
            board.relayout();
          });
        }
      } finally {
        busy = false;
      }
    }
    const drag = new AbortController();
    const on = (type, fn, target = head) => target.addEventListener(type, fn, { signal: drag.signal });
    head.setPointerCapture(e.pointerId);
    on("pointermove", (ev) => {
      // A click on the title bar is not a move: it starts a few px away.
      if (!slot) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
        dashEl.append((slot = h("div", { class: "w-slot", "aria-hidden": "true" })));
        w.el.classList.add("moving");
        document.body.classList.add("moving-widget");
      }
      const next = at(ev);
      if (!to || next.x !== to.x || next.y !== to.y) {
        to = next;
        preview();
      }
      slot.style.gridColumn = `${to.x + 1} / span ${from.w}`;
      slot.style.gridRow = `${to.y + 1} / span ${from.h}`;
      const box = dashEl.getBoundingClientRect();
      if (ev.clientY > box.bottom - 40) dashEl.scrollTop += 14;
      else if (ev.clientY < box.top + 30) dashEl.scrollTop -= 14;
    });
    const end = () => {
      if (drag.signal.aborted) return false;
      drag.abort();
      slot?.remove();
      w.el.classList.remove("moving");
      document.body.classList.remove("moving-widget");
      return true;
    };
    // Given up: everything slides back where it was.
    const cancel = () => {
      if (!end() || !shown) return;
      slideCards(() => {
        dash.draftPlaces = null;
        board.relayout();
      });
    };
    on("pointercancel", cancel);
    on("lostpointercapture", cancel);
    on("keydown", (ev) => ev.key === "Escape" && cancel(), document);
    on("pointerup", async () => {
      if (!end()) return;
      const moved = to && (to.x !== from.x || to.y !== from.y);
      const back = () => shown && slideCards(() => ((dash.draftPlaces = null), board.relayout()));
      // Past the screen of a page that fits it: scroll, or keep one screen as the preview showed.
      const over = moved ? overflowing(pi, id, to, base) : null;
      const scroll = over ? await askScroll() : false;
      if (scroll === null) return back();
      // What was shown is what is saved; a drop before the last preview came works it out now.
      const places = scroll ? over : moved ? (shown?.to === to ? shown.places : await placesAfterMove(id, to, base)) : null;
      if (!places || pi !== dash.pageIndex) return back();
      dash.draftPlaces = { page: pi, places: new Map(places.map((r) => [r.id, r])) };
      if (scroll) delete dash.layout.pages[pi].mode;
      slideCards(board.relayout);
      moveWidget(pi, id, places, [...base.values()], scroll);
    });
  });
}

/**
 * The page's places with widget `id` dropped at cell `to` ({ x, y }), from `base` (Map id →
 * place). It goes where the outline is: the widgets in the way move down and the others up
 * rather than hang under a gap, as in Edit layout. A page that fits the screen then has Smart
 * layout fill it from there, the widgets moving as little as they can. Null when it cannot.
 */
async function placesAfterMove(id, to, base) {
  const settled = placeAll([...settleAround([...base.values()], { ...base.get(id), ...to }).values()]);
  // A page that fits the screen keeps it there when the page still fits (fitPage).
  if (!fitsScreen(dash.pageIndex) || rowsOf(settled) <= screenRows()) return settled;
  // Before, a fit page took the drop as a place in reading order, after the widget there when
  // moved down: a 3×2 dropped on System went under it instead of pushing it down.
  return board.smartPage({ from: new Map(settled.map((r) => [r.id, r])), change: true });
}

/** Saves the places widget `id` was moved to, with Undo. */
function moveWidget(pi, id, places, before, scroll = false) {
  const name = dash.byId.get(id)?.cfg.title;
  return keepPlaces(pi, places, before, name ? t("Moved {name}", { name }) : t("Moved the widget"), {}, {}, scroll);
}

/**
 * Saves `places` for page `pi` (and `extra`, as savePlaces) after a drag on the dashboard, with
 * `text` and Undo back to `before` (and `undoExtra`). The preview's places stay on show until
 * the page is drawn again from the saved file. Resolves to whether it saved.
 */
async function keepPlaces(pi, places, before, text, extra = {}, undoExtra = {}, scroll = false) {
  const shown = dash.draftPlaces;
  const done = () => {
    if (dash.draftPlaces !== shown) return;
    dash.draftPlaces = null;
    board.relayout();
  };
  // `scroll`: the page that fitted the screen scrolls from now on (askScroll).
  if (scroll && dash.layout.pages[pi]) {
    delete dash.layout.pages[pi].mode;
    if (dash.fitPlaces?.page === pi) dash.fitPlaces = null;
  }
  if (dash.layout.pages[pi]?.mode === "fit") dash.fitPlaces = { page: pi, rows: screenRows(), places: new Map(places.map((r) => [r.id, r])) };
  const same = !scroll && !Object.keys(extra).length && places.every((r) => { const b = before.find((q) => q.id === r.id); return b && b.x === r.x && b.y === r.y && b.w === r.w && b.h === r.h; });
  if (same) return done(), true;
  if (!(await savePlaces(pi, places, extra, scroll ? "dynamic" : undefined))) return done(), false;
  // A file that came back unchanged is not loaded again: the preview goes after a moment anyway.
  dash.afterLoad.push(done);
  setTimeout(done, 3000);
  offerUndo(scroll ? t("{what}; the page scrolls now", { what: text }) : text, pi, before, undoExtra, scroll);
  return true;
}

/**
 * Where everything goes with widget `id` at `place` ({ x, y } or { w, h }), from `base` (Map id →
 * place), when that runs past the screen of a page that fits it; null when it does not.
 */
function overflowing(pi, id, place, base) {
  if (!fitsScreen(pi)) return null;
  const settled = placeAll([...settleAround([...base.values()], { ...base.get(id), ...place }).values()]);
  return rowsOf(settled) > screenRows() ? settled : null;
}

/**
 * A move or resize would run past the screen of a page that fits it: asks whether the page
 * should scroll instead (true; it becomes Dynamic) or keep to one screen, Smart layout making
 * room (false). Null when the question is dismissed: nothing changes.
 */
const askScroll = () => ask(
  t("This runs past the screen, and this page fits one screen. Let the page scroll, so everything stays where you put it? Keep one screen to have the widgets around it make room."),
  [[t("Let it scroll"), "primary", true], [t("Keep one screen"), "", false]]);

/**
 * Runs `change` (which places the cards anew) and slides each card that moved from where it was,
 * so the page is seen to rearrange rather than jump.
 */
function slideCards(change) {
  const cards = [...$("#dash").querySelectorAll(".widget")];
  const was = new Map(cards.map((el) => [el, el.getBoundingClientRect()]));
  change();
  for (const el of cards) {
    const a = was.get(el);
    const b = el.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    el.style.transition = "none";
    el.style.transform = `translate(${dx}px, ${dy}px)`;
    el.getBoundingClientRect();
    el.style.transition = "transform .18s ease-out";
    el.style.transform = "";
    el.addEventListener("transitionend", () => (el.style.transition = ""), { once: true });
  }
}

/** Takes away the toast of the last change of places, when there is one still shown. */
let undoGone = null;

/** A toast with Undo, which puts every widget on page `pi` back at `before` (and `extra`, as savePlaces). */
async function offerUndo(text, pi, before, extra = {}, scrolled = false) {
  // The Undo of an earlier change of places goes as this one comes: `before` is the whole page as
  // it was then, and put back after a later change it took that one back too.
  undoGone?.();
  const gone = new Promise((r) => (undoGone = r));
  const name = dash.layout.pages[pi]?.name;
  if (!(await toast(text, t("Undo"), gone))) return;
  // The page by its place and its name: with a page before it deleted meanwhile, the places went
  // to the page that took its number.
  if (dash.layout.pages[pi]?.name !== name) return void notify(t("That page is not where it was; nothing was put back."));
  // The page had become Dynamic with the change (askScroll): it fits the screen again.
  if (scrolled && dash.layout.pages[pi]) dash.layout.pages[pi].mode = "fit";
  if (dash.layout.pages[pi]?.mode === "fit") {
    dash.fitPlaces = { page: pi, rows: screenRows(), places: new Map(before.map((r) => [r.id, r])) };
    if (pi === dash.pageIndex) board.relayout();
  }
  await savePlaces(pi, before, extra, scrolled ? "fit" : undefined);
}

/** Patch ops that take a widget back to fitting its content: Auto, with no rows of its own. */
function autoHeight(base, widget) {
  return ["rows", "height", "fixed"].filter((k) => widget[k] !== undefined).map((k) => ({ op: "remove", path: `${base}/${k}` }));
}
