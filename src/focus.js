// Full screen for one widget (fillScreen): the same, but the window takes the screen and the card
// takes the window.
//
// Focus (docs/widget-architecture.md §13): the window shrinks around one widget, which keeps its
// size; the other cards and the title bar hide until it is left (its button again, Esc). Nothing
// of it is saved. Out of main.js: the dashboard's state it shares is dash-state.js (`dash.focusId`
// says which widget, to everything that lays the page out), and what it asks of the dashboard is
// `board`.

import { GAP } from "./grid.js";
import { invoke, appWindow, dpi } from "./host.js";
import { dash, board } from "./dash-state.js";
import { t } from "./i18n.js";

const $ = (sel) => document.querySelector(sel);

/** The window's bounds and the card's size a focus goes back to (toggleFocus). */
let focusWas = null;
/** The window's least size (tauri.conf.json minWidth, minHeight), lowered while focused. */
const MIN_WINDOW = [360, 300];

/**
 * While enterFocus waits on the window (its size and place, then each change of them): the focus
 * it is entering. Leaving meanwhile (Esc, the button again, a slow machine taking a while) cancels
 * it, and it stops at its next step rather than finish a focus nobody wants any more: else the
 * leave, finding no focus yet, did nothing, and the window stayed focused with the other cards
 * hidden (not drawn: an iframe out of the layout has no animation frames).
 */
let entering = null;
/** Whether a widget is focused or is being focused: Esc leaves either. */
export const inFocus = () => !!(dash.focusId || entering);

/** Focuses widget `id`, or goes back to the whole window when a widget is focused or being focused. */
export function toggleFocus(id) {
  return inFocus() ? leaveFocus() : enterFocus(id);
}

/** Whether widget `w` has the whole screen (fillScreen). */
export const fills = (w) => !!focusWas?.full && dash.focusId === w.id;

/**
 * Widget `id` over the whole screen: the window goes full screen, unless it is, and the card fills
 * it, the same page in more room. Its title comes down at the screen's top edge (shell.css). The
 * tray popup cannot go full screen: the card fills it. Left as a focus is (leaveFocus).
 */
export async function fillScreen(id) {
  if (!dash.byId.get(id) || inFocus()) return;
  const me = (entering = { id });
  const is = document.body.classList;
  const back = !is.contains("fullscreen") && !is.contains("mode-tray");
  try {
    if (back) await board.toggleFullscreen();
    const w = dash.byId.get(id);
    // Left meanwhile, or the card went: the window goes back.
    if (entering !== me || !w) return void (back && (await board.toggleFullscreen()));
    focusWas = { full: true, back };
    dash.focusId = id;
    is.add("focus-mode", "focus-full");
    $("#dash").classList.add("focusing");
    fill(w);
  } finally {
    if (entering === me) entering = null;
  }
}

/** Card `w` as the one that fills the screen. */
function fill(w) {
  w.el.classList.add("focused");
  w.el.querySelector(".w-focus").title = t("Back to the dashboard (Esc)");
  board.tellContext(w);
}

/** Back from fillScreen `was`: the page as it was, in its window unless it had the screen before. */
async function leaveFull(was, w) {
  document.body.classList.remove("focus-mode", "focus-full");
  $("#dash").classList.remove("focusing");
  for (const el of document.querySelectorAll(".widget.focused")) {
    el.classList.remove("focused");
    el.querySelector(".w-focus").title = t("Focus: shrink the window to this widget");
  }
  if (was.back && document.body.classList.contains("fullscreen")) await board.toggleFullscreen();
  if (w) board.tellContext(w);
  board.relayout();
}

/**
 * After the page was laid out again while widget `id` was focused: its card (the same one, or a
 * new one when its page starts over) stays focused at the size it had; gone from the page, the
 * window goes back.
 */
export function refocus(id) {
  const w = dash.byId.get(id);
  if (!w || !focusWas) return void leaveFocus();
  if (focusWas.full) return fill(w);
  if (!w.el.classList.contains("focused")) {
    w.el.style.width = `${focusWas.card[0]}px`;
    w.el.style.height = `${focusWas.card[1]}px`;
    w.el.classList.add("focused");
    w.el.querySelector(".w-focus").title = t("Back to the dashboard (Esc)");
  }
  board.tellContext(w);
  showFocusOnTop();
  // A reload of glyx.yml put the window's own mode back (window::apply_mode), not on top.
  if (focusOnTop()) appWindow().setAlwaysOnTop(true).catch(() => {});
}

/** Whether a focused widget keeps the window above other apps (the default), on this computer. */
const FOCUS_ON_TOP = "glyx.focus.onTop";
function focusOnTop() {
  try {
    return localStorage.getItem(FOCUS_ON_TOP) !== "off";
  } catch {
    return true;
  }
}

/** The pin in a focused card's title: on top of other apps, or not. */
export async function toggleFocusOnTop() {
  const on = !focusOnTop();
  try {
    localStorage.setItem(FOCUS_ON_TOP, on ? "on" : "off");
  } catch {}
  showFocusOnTop();
  if (dash.focusId) await appWindow().setAlwaysOnTop(on || dash.layout.window.mode === "top").catch(() => {});
}

function showFocusOnTop() {
  const on = focusOnTop();
  for (const b of document.querySelectorAll(".w-ontop")) {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? t("Kept on top of other apps while focused. Click to let other apps cover it") : t("Click to keep it on top of other apps while focused");
  }
}

/**
 * Focuses widget `id`: its card keeps the px it has, the rest of the page hides, and the window
 * shrinks to the card and moves so that the card stays where it was on screen.
 */
export async function enterFocus(id) {
  const w = dash.byId.get(id);
  if (!w || inFocus()) return;
  const me = (entering = { id });
  try {
    await enterSteps(w, id, () => entering !== me);
  } finally {
    if (entering === me) entering = null;
  }
}

/** enterFocus's steps; `left()` says the focus was left meanwhile (`entering`), and it stops. */
async function enterSteps(w, id, left) {
  // A full-screen window cannot shrink: it comes back to its window first.
  if (document.body.classList.contains("fullscreen")) await board.toggleFullscreen();
  if (left()) return;
  const win = appWindow();
  const { LogicalSize, PhysicalPosition } = dpi();
  const card = w.el.getBoundingClientRect();
  const was = { size: await win.innerSize(), pos: await win.outerPosition(), max: await win.isMaximized(), card: [card.width, card.height] };
  const scale = await win.scaleFactor();
  // Left before anything changed: nothing to put back.
  if (left()) return;
  focusWas = was;
  dash.focusId = id;
  // The card keeps its px size (and its cells and rows, which relayout no longer touches), so
  // the plugin keeps its layout.
  w.el.style.width = `${card.width}px`;
  w.el.style.height = `${card.height}px`;
  w.el.classList.add("focused");
  $("#dash").classList.add("focusing");
  document.body.classList.add("focus-mode");
  // A widget that asked for a bare focus (host.setHeader({ focus: "bare" })) stands alone: no
  // card, no window behind it, its title only on hover.
  document.body.classList.toggle("focus-bare", w.el.classList.contains("focus-bare"));
  board.tellContext(w);
  w.el.querySelector(".w-focus").title = t("Back to the dashboard (Esc)");
  showFocusOnTop();
  // Focused, the window stays above other apps unless the user turned that off (the pin in the
  // card's title). A bare focus has no Windows backdrop, nor the 1 px border, shadow and round
  // corners Windows draws round a window without a title bar: the widget alone on the desktop.
  // From here on, a leave puts back what was done so far (leaveFocus): each step after it is
  // not taken, so none of them comes after what the leave put back.
  if (focusOnTop()) await win.setAlwaysOnTop(true).catch(() => {});
  if (left()) return;
  if (w.el.classList.contains("focus-bare")) {
    dash.appliedBackdrop = "backdrop:none:dark";
    invoke("window_action", { action: dash.appliedBackdrop }).catch(() => {});
    await win.setShadow(false).catch(() => {});
    if (left()) return;
  }
  const dashEl = $("#dash");
  const width = Math.ceil(card.width + 2 * GAP + innerWidth - dashEl.clientWidth);
  const height = Math.ceil(card.height + 2 * GAP + innerHeight - dashEl.clientHeight);
  // The window moves by as much as the card did, so the card stays where it was on screen.
  const now = w.el.getBoundingClientRect();
  const to = new PhysicalPosition(Math.round(was.pos.x + (card.left - now.left) * scale), Math.round(was.pos.y + (card.top - now.top) * scale));
  if (was.max) await win.unmaximize();
  if (left()) return;
  await win.setMinSize(new LogicalSize(Math.min(MIN_WINDOW[0], width), Math.min(MIN_WINDOW[1], height)));
  if (left()) return;
  await win.setSize(new LogicalSize(width, height));
  if (left()) return;
  await win.setPosition(to);
}

/**
 * Focused, the title bar is hidden: the band around the card and the card's title move the
 * window. Called directly: a drag region on the title missed the press (the card's own
 * pointerdown, an inline header that lets presses through to the page). Once, when the shell starts.
 */
export function watchFocusDrag() {
  $("#dash").addEventListener("pointerdown", (e) => {
    if (!dash.focusId || focusWas?.full || e.button !== 0) return;
    const head = e.target.closest(".w-head");
    if (e.target === e.currentTarget || (head && !e.target.closest("button, a, input, select"))) appWindow().startDragging();
  });
}

/** Back to the whole dashboard: the window's own mode, size and place come back, and the page is laid out again. */
export async function leaveFocus() {
  // A focus on its way stops at its next step (`entering`).
  entering = null;
  if (!dash.focusId) return;
  const was = focusWas;
  const left = dash.byId.get(dash.focusId);
  const win = appWindow();
  dash.focusId = focusWas = null;
  if (was?.full) return leaveFull(was, left);
  document.body.classList.remove("focus-bare");
  if (left) board.tellContext(left);
  // The window's own mode (normal, on top, pinned to the desktop), backdrop and frame come back.
  await invoke("window_action", { action: "reapply-mode" }).catch(() => {});
  await win.setShadow(true).catch(() => {});
  dash.appliedBackdrop = null;
  board.applyTheme();
  // The focused card wherever it is: on another page since, it is parked out of the dashboard
  // (parked.js), and came back there still at its focused size.
  for (const el of document.querySelectorAll(".widget.focused")) {
    el.classList.remove("focused");
    el.style.width = el.style.height = "";
    el.querySelector(".w-focus").title = t("Focus: shrink the window to this widget");
  }
  $("#dash").classList.remove("focusing");
  document.body.classList.remove("focus-mode");
  await win.setMinSize(new (dpi().LogicalSize)(...MIN_WINDOW));
  if (was) {
    await win.setSize(was.size);
    await win.setPosition(was.pos);
    if (was.max) await win.maximize();
  }
  board.relayout();
}
