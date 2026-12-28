// The title bar: its logo, back to the first page, and the bar out of the way: full screen (⤢; F11 goes window, full, max) and Auto-hide the title bar in every window mode
// (the ⋯ menu, Shift+F11; window.autoHideTitle). shell.css hides it by the body's classes, and
// brings it down at the window's top edge.

import { invoke, listen, appWindow } from "./host.js";
import { t } from "./i18n.js";
import { dash, board, isEditing } from "./dash-state.js";
import { leaveFocus } from "./focus.js";
import { profileOf, pagesIn } from "./profiles.js";

/** What lies under the bar has its room now, or gave it back: an open app is told its new size. */
const roomChanged = () => dispatchEvent(new Event("resize"));

/**
 * The window's own buttons where they belong now: in the bar, or with Auto-hide the title bar out of it,
 * in the strip shell.css keeps for them at the top, so they stay in sight. In full screen they are
 * the bar's (only ⤡ is shown). Called at each change of the body's classes that says which
 * (main.js applyTheme, toggleFullscreen). The focus goes with them: a node moved loses it.
 */
export function placeButtons() {
  const buttons = document.querySelector(".winctl"), bar = document.querySelector(".titlebar"), is = document.body.classList;
  const out = is.contains("title-auto") && !is.contains("mode-tray") && !is.contains("fullscreen");
  if (out !== bar.contains(buttons)) return;
  buttons.classList.remove("bar-held");
  const had = buttons.contains(document.activeElement) ? document.activeElement : null;
  if (out) bar.after(buttons);
  else bar.append(buttons);
  had?.focus({ preventScroll: true });
}

/**
 * With Auto-hide the title bar the buttons lie beside the bar in the page, so the pointer going from the bar
 * to them left it, and it slid away with the button about to be pressed. Reached while the bar is
 * down, they hold it there (.bar-held, shell.css) until the pointer leaves them or presses one.
 */
function watchButtons() {
  const buttons = document.querySelector(".winctl"), bar = document.querySelector(".titlebar");
  buttons.addEventListener("pointerenter", () => {
    if (!bar.contains(buttons) && Number(getComputedStyle(bar).opacity) > 0) buttons.classList.add("bar-held");
  });
  for (const e of ["pointerleave", "click"]) buttons.addEventListener(e, () => buttons.classList.remove("bar-held"));
}

/** The whole window over the screen with its title bar ("full"), or back from "full" or "max"; the button shows which way it goes. */
export async function toggleFullscreen() {
  if (dash.focusId) {
    // A widget over the whole screen: this takes it back, and the window with it.
    const full = document.body.classList.contains("focus-full");
    await leaveFocus();
    if (full) return;
  }
  const on = (await invoke("window_action", { action: "fullscreen" })) === "on";
  document.body.classList.toggle("fullscreen", on);
  document.body.classList.remove("fullmax");
  // Over the screen the bar does not move the window: a few pixels off, Windows no longer takes it for
  // full screen and puts the taskbar over its bottom (a drawer's Save).
  for (const x of document.querySelectorAll("[data-tauri-drag-region]")) x.setAttribute("data-tauri-drag-region", on ? "false" : "true");
  placeButtons();
  roomChanged();
  const b = document.getElementById("btnFull");
  b.title = on ? t("Exit full screen (Esc)") : t("Full screen (F11)");
  b.querySelector("use").setAttribute("href", on ? "#win-back" : "#win-full");
}

/** F11: from the window to "full", to "max" (the title bar hidden too), and back to the window. */
function nextFullscreen() {
  const is = document.body.classList;
  if (is.contains("focus-full")) return void leaveFocus();
  if (!is.contains("fullscreen") || is.contains("fullmax")) return void toggleFullscreen();
  is.add("fullmax");
  roomChanged();
}

/**
 * The logo: the first page of the profile shown, at its top, in front of whatever covers it (a
 * mini app's screen and the Mini apps grid step behind, `dashboard()`; the Gallery and Widget lab
 * close). Not while the layout is edited: the editor has pages of its own. Held and moved, it
 * moves the window as the rest of the bar does (not in full screen); a drag region would take the click.
 */
function watchLogo(dashboard) {
  const logo = document.getElementById("btnHome");
  logo.onclick = () => {
    if (!dash.layout || isEditing()) return;
    for (const x of document.querySelectorAll(".gal-close, .lab-close")) x.click();
    dashboard();
    const first = pagesIn(dash.layout, profileOf(dash.layout, dash.pageIndex))[0] ?? 0;
    if (first !== dash.pageIndex) board.showPage(first);
    document.getElementById("dash").scrollTop = 0;
  };
  let from = null;
  logo.addEventListener("pointerdown", (e) => (from = e.button === 0 && !document.body.classList.contains("fullscreen") ? [e.clientX, e.clientY] : null));
  logo.addEventListener("pointermove", (e) => {
    if (!from || !(e.buttons & 1) || Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 4) return;
    from = null;
    appWindow().startDragging();
  });
}

/**
 * The bar's logo, button and keys. `dashboard()` shows the page in front of a mini app; `save(on)` keeps Auto-hide the title bar in glyx.yml. Returns the ⋯
 * menu's part (context-menu.js moreRows): { autoHide(), toggleAutoHide() }.
 */
export function watchTitleBar({ dashboard, save }) {
  watchLogo(dashboard);
  watchButtons();
  function toggleAutoHide() {
    const on = (dash.layout.window.autoHideTitle = !dash.layout.window.autoHideTitle);
    board.applyTheme();
    roomChanged();
    save(on);
  }
  // With Shift, Auto-hide the title bar: where the ⋯ menu has it, and not in full screen, where F11 hides the bar.
  const key = (shift) => {
    if (!shift) return nextFullscreen();
    if (dash.layout && !isEditing() && dash.layout.window.mode !== "tray" && !document.body.classList.contains("fullscreen")) toggleAutoHide();
  };
  document.getElementById("btnFull").onclick = toggleFullscreen;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "F11" || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) key(e.shiftKey);
  });
  // The host takes both keys first (webview_menu.rs): pressed in a card's or an app's page, they never come here.
  listen("glyx:bar-key", (e) => key(e.payload === true));
  return { autoHide: () => !!dash.layout.window.autoHideTitle, toggleAutoHide };
}
