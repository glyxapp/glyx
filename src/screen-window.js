// The page of a mini app's screen window (screen.rs, docs/extension-kinds.md §3.2). It holds the
// app's screen page in a sandboxed frame, as the dashboard holds a card's. The frame's calls that
// need no shell UI it makes itself (screen-calls.js: plugin_call as the widget it is the screen of,
// with main's frame id from "load"), so they are answered while the main window is busy or in the
// tray; the others and the frame's other messages go to the main window (screen.js), which answers
// them as the widget's, and what the main window sends (state and source events, theme, context)
// comes back to the frame. The frame's dialogs and its error line it draws itself, where the user
// is, as the main window does over a card. This page has events and plugin_call (the "screen"
// capability, which screen.rs and bridge.rs bind to its widget), and the frame has an opaque
// origin and no IPC.
// Never import screen.js here: it is the main window's (its top level listens and draws tabs).

import { direct, call, settle, heard, asks, dialog } from "./screen-calls.js";
import { clean, pinFields, pinText } from "./pin.js";
import { t } from "./i18n.js";

// Only emit-to, listen and unlisten (capabilities/screen.json): what this window says goes to the
// main window alone, never to every webview.
const { emitTo, listen } = window.__TAURI__.event;
const { invoke } = window.__TAURI__.core;
// The window's own label (screen.rs names it screen-<plugin>): it says which screen this is.
// Read without IPC, and without failing the page if one way is missing.
const label = (() => {
  try {
    return window.__TAURI__.window?.getCurrentWindow?.().label || window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label || "";
  } catch {
    return window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label || "";
  }
})();
let frame = null;
/** As whom the frame's direct calls go ({ instance, frame }), from the main window's last "load". */
let bound = null;
/** The ping of a closing, whose pong says the page handled being unseen: { seq, r }. */
let closingPing = null;
/** The frame's last context from the main window, told again with visible false on "closing". */
let context = null;
/** The app's name, which its questions start with (as main.js confirmFor's do). */
let appName = "";
if (!label) {
  document.getElementById("wait-text").textContent = t("This window does not know which app it is.");
  document.getElementById("wait").classList.add("lost");
}

// The shell's own parts of this page, in the app's theme (its "theme" posts): the app's error line
// above the frame, its toasts and its questions over it.
const css = document.createElement("style");
css.textContent = `body{display:flex;flex-direction:column;font:13px var(--font,system-ui,sans-serif);color:var(--text,#e6e8ee)}
iframe{flex:1 1 0;min-height:0;height:auto}
.err{padding:6px 12px;background:var(--err-soft,#3a1d22);color:var(--err,#ff8a8a)}
.toasts{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;align-items:center}
.toast,dialog{background:var(--surface-2,#1a1e29);color:inherit;border:1px solid var(--border,#2a3040);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.35)}
.toast{display:flex;align-items:center;gap:12px;padding:8px 8px 8px 14px}
dialog{max-width:min(460px,calc(100% - 48px));padding:16px}
dialog::backdrop{background:rgba(0,0,0,.4)}
dialog p{margin:0 0 14px;white-space:pre-wrap;overflow-wrap:anywhere}
dialog div{display:flex;justify-content:flex-end;gap:8px}
button{font:inherit;color:inherit;background:var(--hover,#262b38);border:0;border-radius:6px;padding:4px 10px;cursor:pointer}
button.primary{background:var(--accent,#6aa1ff);color:var(--on-accent,#fff)}
.pin-field{display:flex;flex-direction:column;gap:4px;margin:0 0 10px;font-size:12px;opacity:.85}
.pin-input{height:32px;padding:0 10px;border-radius:7px;border:1px solid var(--border,#2a3040);background:var(--surface,#11141c);color:inherit;font:inherit;font-size:16px;letter-spacing:.2em}
.pin-problem{color:var(--err,#ff8a8a);font-size:12px;min-height:1em}`;
document.head.append(css);
const make = (tag, cls = "", text = "") => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text ? { textContent: text } : {});
const button = (text, cls, onclick) => Object.assign(make("button", cls, text), { type: "button", onclick });
const err = Object.assign(make("div", "err"), { hidden: true });
err.setAttribute("role", "alert");
document.body.prepend(err);
// The shelf its toasts stand on, a live region: in the page before the first of them, or a
// screen reader does not read that one out.
const shelf = make("div", "toasts");
shelf.setAttribute("aria-live", "polite");
document.body.append(shelf);
/** What screen-calls.js dialog draws: as dialog.js toast() and ask() do in the main window. */
const ui = {
  toast: (text, action) => new Promise((resolve) => {
    const el = make("div", "toast");
    let timer = 0;
    const finish = (v) => (clearTimeout(timer), el.remove(), resolve(v));
    el.append(make("span", "", text), ...(action ? [button(action, "primary", () => finish(true))] : []), Object.assign(button("✕", "", () => finish(false)), { title: t("Dismiss") }));
    shelf.append(el);
    // Long enough to read and reach for Undo; hovering keeps it.
    timer = setTimeout(() => finish(false), 6000);
    el.onpointerenter = () => clearTimeout(timer);
    el.onpointerleave = () => (timer = setTimeout(() => finish(false), 3000));
  }),
  confirm: (text, ok) => new Promise((resolve) => {
    const d = make("dialog");
    let yes = false;
    const go = Object.assign(button(ok, "primary", () => ((yes = true), d.close())), { autofocus: true });
    d.append(make("p", "", appName ? `${appName}: ${text}` : text), make("div"));
    d.lastChild.append(button(t("Cancel"), "", () => d.close()), go);
    // Esc or a button closes it, and it answers once.
    d.addEventListener("close", () => (d.remove(), resolve(yes)));
    document.body.append(d);
    d.showModal();
  }),
  // Glyx's PIN (pin.js), as dialog.js askPin asks it in the main window.
  pin: (need) => new Promise((resolve) => {
    const d = make("dialog", "pin");
    const f = pinFields(need, make);
    const problem = make("p", "pin-problem");
    let got = null;
    const form = make("form");
    form.onsubmit = (e) => {
      e.preventDefault();
      const r = f.read();
      if (r.problem) return void (problem.textContent = r.problem);
      got = r;
      d.close();
    };
    const row = make("div");
    row.append(button(t("Cancel"), "", () => d.close()), Object.assign(button(t("OK"), "primary", () => {}), { type: "submit" }));
    form.append(make("p", "", pinText(need, appName || t("This app"))), ...f.nodes, problem, row);
    d.append(form);
    d.addEventListener("close", () => (d.remove(), resolve(got)));
    document.body.append(d);
    d.showModal();
    f.first.focus();
  }),
};

const size = () => {
  const r = frame?.getBoundingClientRect();
  return r ? [Math.round(r.width), Math.round(r.height)] : [innerWidth, innerHeight];
};
const up = (d) => emitTo("main", "glyx:screen", { label, size: size(), ...d });
// What goes wrong here goes to glyx.log through the main window (screen.rs screen_log).
addEventListener("error", (e) => up({ type: "log", message: `error: ${e.message} (${e.filename}:${e.lineno})` }));
addEventListener("unhandledrejection", (e) => up({ type: "log", message: `rejected: ${e.reason?.message || e.reason}` }));

// A file dropped here is nobody's: the window has no drop handler of its own (screen.rs turns
// Tauri's off), so WebView2 would navigate it to the file, away from this page and its frame.
// Set before the wait below, so a drop on "Loading…" is caught too.
for (const type of ["dragover", "drop"]) {
  addEventListener(type, (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
  });
}

// Listening before saying hello, so the answer to it is never missed.
await listen("glyx:screen-host", (e) => {
  const d = e.payload || {};
  if (d.label !== label) return;
  if (d.type === "load") {
    if (d.title) (document.title = `${d.title} · Glyx`), (appName = String(d.title));
    context = null;
    // A reload has a new frame id: the page that loads now calls with it.
    bound = typeof d.frame === "string" && typeof d.instance === "string" ? { frame: d.frame, instance: d.instance } : null;
    if (!frame) {
      frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts allow-forms");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.title = d.title || "";
      document.getElementById("wait")?.remove();
      document.body.append(frame);
    }
    frame.src = d.src;
    up({ type: "log", message: `loading ${d.src}` });
  } else if (d.type === "post" && frame?.contentWindow) {
    frame.contentWindow.postMessage(d.msg, "*");
    if (d.msg?.event === "context" && d.msg.data) context = d.msg.data;
    // The page's background follows the app's theme, so the window does not flash dark in light;
    // its error line and dialogs follow it too.
    if (d.msg?.event === "theme" && d.msg.data) {
      for (const [k, v] of Object.entries(d.msg.data)) if (k.startsWith("--") && typeof v === "string") document.documentElement.style.setProperty(k, v);
      const bg = d.msg.data["--surface"];
      if (typeof bg === "string") document.body.style.background = bg;
    }
  } else if (d.type === "status") {
    // The app's error (host.setStatus), worded by the main window as on its card.
    err.textContent = d.error ? String(d.error) : "";
    if (err.hidden !== !d.error) (err.hidden = !d.error), up({ type: "resize" });
  } else if (d.type === "closing") {
    // The window goes (screen.rs hid it, and destroys it once this says the frame's writes reached
    // the host, or after 3 s) or Glyx does (settle.rs): they live in this window's queue and would
    // die with it. The frame first hears it is no longer seen, as a page screen behind another
    // does: an app then saves what it held back (Notes its last keys), in calls settle waits for.
    if (context && frame?.contentWindow) frame.contentWindow.postMessage({ glyx: 1, event: "context", data: { ...context, visible: false } }, "*");
    // Then a ping: its pong comes once the page handled the context, so a slow page's save has
    // started before settle counts the quiet (a second at most for one that does not answer).
    const heardIt = new Promise((r) => {
      if (!frame?.contentWindow) return r();
      closingPing = { seq: `heard-${Date.now()}`, r };
      frame.contentWindow.postMessage({ glyx: 1, event: "ping", data: closingPing.seq }, "*");
      setTimeout(r, 1000);
    });
    // To the host itself (screen.rs listens as the app), not to a window.
    // With the token of this closing (screen.rs), which only this window was sent.
    heardIt.then(() => settle()).then(() => emitTo({ kind: "App" }, "glyx:screen", { label, size: size(), type: "drained", token: d.token ?? null }));
  }
});

addEventListener("message", (e) => {
  if (!frame || e.source !== frame.contentWindow || !e.data || e.data.glyx !== 1) return;
  heard();
  if (e.data.type === "pong" && closingPing && e.data.seq === closingPing.seq) return void closingPing.r();
  const b = bound, to = frame.contentWindow;
  // Not into a page loaded since (its calls count their ids from 1 again); the call itself stands.
  const reply = (r) => bound === b && to.postMessage(r, "*");
  // A PIN is the shell's to ask (pin.js): none of the page's goes on.
  const m = clean(e.data);
  if (asks(m)) return void dialog(m, ui).then((r) => r && (r.up ? up({ type: "msg", msg: r.up }) : r.call ? (b ? call(r.call, b, invoke).then(reply) : up({ type: "msg", msg: m })) : reply(r)));
  if (!bound || !direct(m)) return up({ type: "msg", msg: m });
  call(m, b, invoke).then(reply);
});
// Seen or not: the app pauses while nobody sees it (screen.js setVisible). Minimized, the window
// tells WebView2 it is not visible (screen.rs, window.rs set_webview_seen), so the page goes
// hidden on its own and need not ask.
let seen = document.visibilityState !== "hidden";
function seenNow() {
  const on = document.visibilityState !== "hidden";
  if (on !== seen) up({ type: "visible", visible: (seen = on) });
}
document.addEventListener("visibilitychange", seenNow);
let resizing = 0;
addEventListener("resize", () => {
  clearTimeout(resizing);
  resizing = setTimeout(() => (up({ type: "resize" }), seenNow()), 120);
});

// With whether it is seen: the screen's last window may have hid on its way out (its ✕, then the
// app opened again before it was gone), and the main window would still count it unseen.
up({ type: "hello", visible: seen });
