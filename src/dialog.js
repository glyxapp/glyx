// Dialogs and short messages over the window: a modal with any content, a question with a few
// answers, and toasts at the bottom of the dashboard (with Undo and the like).

import { h, trapFocus } from "./dom.js";
import { pinFields, pinText } from "./pin.js";
import { t } from "./i18n.js";

/**
 * While one of these dialogs is open (a question, an import, a permission), a package's skin is
 * off: its CSS (themes/index.js, style[data-package-skin]) could hide a warning or relabel a
 * button. The built-in skins stay. `trusted` counts the dialogs open; html[data-trusted-dialog]
 * tells a skin's CSS loaded meanwhile to start off too.
 */
let trusted = 0;
function trust(on) {
  trusted += on ? 1 : -1;
  const off = trusted > 0;
  document.documentElement.toggleAttribute("data-trusted-dialog", off);
  for (const style of document.querySelectorAll("style[data-package-skin]")) style.disabled = off;
}

/**
 * `fn()` run with a package's skin on, though a trusted dialog has it off: the tokens sent to
 * plugin pages (main.js themeVars) are the skin's, not the built-in ones the dialog shows over.
 * Turned off again before anything is painted.
 */
export function withSkins(fn) {
  if (trusted <= 0) return fn();
  const styles = [...document.querySelectorAll("style[data-package-skin]")];
  for (const style of styles) style.disabled = false;
  try {
    return fn();
  } finally {
    for (const style of styles) style.disabled = true;
  }
}

/**
 * A small dialog over the window; `fill(body)` adds its content. Returns a function that closes
 * it. Tab stays in it while it is open, and the focus goes back where it was once it closes.
 * `stay()`, when given, is asked first when ✕, Esc or a click outside would close it: true keeps
 * it open (a code shown once that must be typed back, sync-codes.js).
 */
export function modal(title, fill, onClose, stay = null) {
  const root = document.getElementById("win");
  const box = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": title });
  const scrim = h("div", { class: "scrim top" });
  const back = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const inside = box.contains(document.activeElement);
    scrim.remove();
    box.remove();
    trust(false);
    if (inside && back?.isConnected) back.focus();
    onClose?.();
  };
  const dismiss = () => (stay?.() ? undefined : close());
  trapFocus(box);
  scrim.onclick = dismiss;
  const body = h("div", { class: "m-body" });
  box.append(h("header", { class: "d-head" }, h("div", {}, h("h2", {}, title)),
    h("button", { class: "ibtn", title: t("Close (Esc)"), onclick: dismiss }, "✕")), body);
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") dismiss(); });
  trust(true);
  try {
    fill(body, close);
  } catch (e) {
    trust(false);
    throw e;
  }
  root.append(scrim, box);
  box.querySelector("button")?.focus();
  return close;
}

/**
 * Asks for Glyx's PIN of app `app` (pin.js `pinAsk` says what `need` is), in the shell's own
 * dialog: resolves to { pinCode?, newPinCode? }, or null when dismissed. The page never sees it.
 */
export function askPin(app, need) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      close?.();
      resolve(v);
    };
    const make = (tag, cls, text) => h(tag, cls ? { class: cls } : {}, ...(text ? [text] : []));
    const close = modal(t("Glyx PIN"), (body) => {
      const f = pinFields(need, make);
      const problem = h("p", { class: "m-text pin-problem", role: "alert" });
      const ok = () => {
        const got = f.read();
        if (got.problem) return void (problem.textContent = got.problem);
        finish(got);
      };
      const form = h("form", { class: "pin-form", onsubmit: (e) => (e.preventDefault(), ok()) },
        h("p", { class: "m-text" }, pinText(need, app)), ...f.nodes, problem,
        h("div", { class: "d-actions" }, h("button", { class: "btn", type: "button", onclick: () => finish(null) }, t("Cancel")), h("button", { class: "btn primary", type: "submit" }, t("OK"))));
      body.append(form);
      setTimeout(() => f.first.focus());
    }, () => finish(null));
  });
}

let asked = 0;
/** Asks a question in a modal; resolves to the value of the chosen action (null when dismissed). */
export function ask(message, actions) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      close?.();
      resolve(v);
    };
    // Closing with Esc or a click outside counts as "no".
    const id = `ask-${++asked}`;
    const close = modal("Glyx", (body) => {
      body.closest?.(".modal")?.setAttribute("aria-describedby", id);
      body.append(h("p", { class: "m-text", id }, message),
        h("div", { class: "d-actions" }, ...actions.map(([label, kind, value]) => h("button", { class: `btn ${kind}`, onclick: () => finish(value) }, label))));
    }, () => finish(null));
  });
}

/** What covers the dashboard: Settings, the Gallery, Widget lab, the palette and a dialog. */
const OVERLAYS = ".appset, .gal, .lab, .pl, .modal";

/**
 * Shows `text` for a few seconds; with `action` (e.g. "Undo") resolves true when it is clicked.
 * `gone`, a promise: the toast leaves when it settles (its Undo is of something changed again since).
 */
export function toast(text, action = null, gone = null) {
  return new Promise((resolve) => {
    // The shelf is in index.html from the start: a live region made in the same turn as its first
    // message is not read out by a screen reader. Made here only for a page that has none.
    const shelf = document.querySelector(".toasts") || document.getElementById("win").appendChild(h("div", { class: "toasts", "aria-live": "polite" }));
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.remove();
      resolve(v);
    };
    // A note of the dashboard (no dialog open as it came) waits under a dialog opened after it
    // (shell.css .toast.on-dash): its Undo is of something the dialog hides, and it lay over the
    // dialog's own buttons.
    const onDash = !document.querySelector(OVERLAYS);
    const el = h("div", { class: `toast${onDash ? " on-dash" : ""}` }, h("span", {}, String(text).slice(0, 200)),
      action ? h("button", { class: "toast-act", onclick: () => finish(true) }, String(action).slice(0, 24)) : "",
      h("button", { class: "ibtn", title: t("Dismiss"), "aria-label": t("Dismiss"), onclick: () => finish(false) }, "✕"));
    shelf.append(el);
    // Long enough to read and reach for Undo; hovering keeps it. While a dialog hides it, it does
    // not run out, and has a few seconds again once it shows.
    let hid = false;
    const expire = () => {
      if (el.checkVisibility?.() === false) return (hid = true), (timer = setTimeout(expire, 500));
      if (hid) return (hid = false), (timer = setTimeout(expire, 4000));
      finish(false);
    };
    let timer = setTimeout(expire, 6000);
    gone?.then(() => finish(false), () => finish(false));
    el.addEventListener("pointerenter", () => clearTimeout(timer));
    el.addEventListener("pointerleave", () => (timer = setTimeout(expire, 3000)));
  });
}

/**
 * A screen loaded the first time it is used (DESIGN.md §14, main.js): `get()` imports it once.
 * An import that fails (an update half written, a file missing) is said in a toast and tried
 * again next time; the caller's promise then never settles, so nothing goes on half loaded.
 */
export function lazy(load) {
  let p = null;
  const get = () => (p ??= load().catch((e) => {
    p = null;
    console.error(e);
    toast(t("Glyx could not open this: {error}", { error: e?.message || e }));
    return new Promise(() => {});
  }));
  get.loaded = () => p;
  return get;
}
