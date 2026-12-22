// The title bar out of the way: full screen (⤢, F11) and Hide the title bar in every window mode
// (the ⋯ menu, Shift+F11; window.autoHideTitle). shell.css hides it by the body's classes, and
// brings it down at the window's top edge.

import { invoke, listen } from "./host.js";
import { t } from "./i18n.js";
import { dash, board, isEditing } from "./dash-state.js";
import { leaveFocus } from "./focus.js";

/** What lies under the bar has its room now, or gave it back: an open app is told its new size. */
const roomChanged = () => dispatchEvent(new Event("resize"));

/** The whole window over the screen, or back; the button shows which way it goes. */
export async function toggleFullscreen() {
  if (dash.focusId) await leaveFocus();
  const on = (await invoke("window_action", { action: "fullscreen" })) === "on";
  document.body.classList.toggle("fullscreen", on);
  roomChanged();
  const b = document.getElementById("btnFull");
  b.title = on ? t("Exit full screen (F11)") : t("Full screen (F11)");
  b.querySelector("use").setAttribute("href", on ? "#shrink" : "#expand");
}

/**
 * The bar's button and keys. `save(on)` keeps Hide the title bar in glyx.yml. Returns the ⋯
 * menu's part (context-menu.js moreRows): { autoHide(), toggleAutoHide() }.
 */
export function watchTitleBar({ save }) {
  function toggleAutoHide() {
    const on = (dash.layout.window.autoHideTitle = !dash.layout.window.autoHideTitle);
    board.applyTheme();
    roomChanged();
    save(on);
  }
  // With Shift, Hide the title bar: where the ⋯ menu has it, and not in full screen, which hides the bar anyway.
  const key = (shift) => {
    if (!shift) return void toggleFullscreen();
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
