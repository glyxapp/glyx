// The main window's handles on its host, for the dashboard's modules (main.js, focus.js,
// card-drag.js, tabs.js): Tauri's `invoke` and `listen`, the window itself, the language and
// time zone plugin pages are told, and `notify`, the line that says what went wrong with
// something the user just did. Nothing here keeps state of the dashboard (dash-state.js does).

import { h, icon } from "./dom.js";
import { hostError, hostText, t } from "./i18n.js";

// Looked up at each call, not when this module loads: a test gives its own `window.__TAURI__`.
// What it refuses with comes in this computer's language (i18n.js hostError).
export const invoke = async (...a) => {
  try {
    return await window.__TAURI__.core.invoke(...a);
  } catch (e) {
    throw hostError(e);
  }
};
export const listen = (...a) => window.__TAURI__.event.listen(...a);
/** The main window (Tauri's handle on it): its size, place, and whether it stays on top. */
export const appWindow = () => window.__TAURI__.window.getCurrentWindow();
/** Tauri's sizes and positions ({ LogicalSize, PhysicalPosition }), for `appWindow()`'s setters. */
export const dpi = () => window.__TAURI__.dpi;

/** Language and time zone plugins format for (host.locale, host.timeZone): the system's, for now. */
export const LOCALE = globalThis.navigator?.language || "en";
export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * An error or notice for something the user just did. It floats above the dashboard and any
 * open dialog (the banner under the title bar would be hidden behind them) until it is
 * closed, or for 12 seconds; a newer message replaces it.
 */
let toastTimer = 0;
export function notify(message) {
  document.getElementById("toast")?.remove();
  clearTimeout(toastTimer);
  const toast = h("div", { class: "toast", id: "toast", role: "alert" },
    h("span", {}, hostText(message)),
    h("button", { class: "ibtn", title: t("Close"), onclick: () => toast.remove() }, icon("x")));
  document.getElementById("win").append(toast);
  toastTimer = setTimeout(() => toast.remove(), 12000);
}
