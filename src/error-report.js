// What goes wrong in the main window's own code: an error nobody caught, a promise nobody
// waited for. Without this it showed nowhere (a release build has no console): now it goes to
// glyx.log through the host (screen.rs screen_log, as a screen window's does), and the user is
// told once, with a way to start the page over.

import { toast } from "./dialog.js";
import { t } from "./i18n.js";

/** Chromium's notice of a ResizeObserver that ran out of turns: harmless, and nobody's fault (glyx-sdk.js). */
const BENIGN = /ResizeObserver loop (completed with undelivered notifications|limit exceeded)/;
/** Lines a session may write to the log: an error in a timer would otherwise fill it. */
export const MAX_LINES = 20;

/**
 * `report(what, quiet)`: writes it with `log(text)`, at most MAX_LINES a session and never the
 * same line twice in a row, and calls `say()` the first time one that is not `quiet` comes.
 * `deps`: { log, say }.
 */
export function errorReporter({ log, say }) {
  let lines = 0;
  let last = null;
  let said = false;
  return (what, quiet = false) => {
    const text = String(what).slice(0, 500);
    if (BENIGN.test(text)) return;
    if (text !== last && lines < MAX_LINES) {
      lines++;
      last = text;
      log(text);
    }
    if (said || quiet) return;
    said = true;
    say();
  };
}

/** The line of an error as caught: its message, and where it was thrown when the browser says. */
export const errorLine = (e) => `error: ${e?.message || "Error"}${e?.filename ? ` (${String(e.filename).split("/").pop()}:${e.lineno})` : ""}`;
export const rejectionLine = (reason) => `rejected: ${reason?.message || reason}`;

/**
 * Listens for the window's uncaught errors and unhandled rejections. Returns `report(error)` for
 * a promise the shell does catch (the first load) and has nothing better to do with.
 */
export function watchErrors(invoke) {
  const report = errorReporter({
    log: (message) => invoke("screen_log", { label: "main", message }).catch(() => {}),
    // The toast is the shell's own; should it be what broke, the log still has the line.
    say: () => {
      try {
        toast(t("Something went wrong."), t("Reload")).then((yes) => yes && location.reload(), () => {});
      } catch {}
    },
  });
  addEventListener("error", (e) => report(errorLine(e)));
  // A promise nobody waited for: a bug of the shell's when it threw (an Error), which the user
  // is told of; a refusal of the host's that some call left unanswered (`{ code, message }`:
  // RATE_LIMITED, a frame gone) is only logged, since the page works on and there is nothing
  // to reload for.
  addEventListener("unhandledrejection", (e) => report(rejectionLine(e.reason), !(e.reason instanceof Error)));
  return (e) => report(rejectionLine(e));
}
