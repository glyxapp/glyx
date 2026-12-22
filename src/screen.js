// A mini app's screen (docs/extension-kinds.md §3): the working face of an app whose card is a
// widget on the dashboard. It runs as that widget's panel does (panel.js): the app's screen page
// in a sandboxed frame, with host.mode "panel" and a route, its calls answered as the widget's, so
// it shares the widget's options, storage and cache, and has no permission the widget has not.
// With no card of the app on the pages it runs as the app's own instance, `@app:<plugin>` (§3.6,
// apps.js): the widget with its manifest's defaults and widget storage of its own.
// It also has host.surface, where it is:
//
// - "page": in place of the dashboard, under the title bar. What the host says of it is on its tab,
//   after the pages' (#appTabs), so it cannot pass itself off as Glyx's own: its status, the app's
//   name (the plugin's on hover), Open in a window, ✕, and the same in its right-click menu. A
//   page's tab shows the dashboard and keeps the app as it is, its own tab brings it back, ✕ or
//   Esc closes it.
// - "window": a window of its own (screen.rs), which loads screen.html; that page holds the frame
//   and makes its calls that need no shell UI itself (screen-calls.js), as this widget and with the
//   frame id sent with "load"; the rest it passes here over events, and this answers them as for
//   "page". State, theme and context still reach it from here. At most MAX_WINDOWS at once (each
//   is a WebView); screen.rs keeps each app's size and place.
//
// One screen per app, whichever widget of it opened it: opening it again brings it forward.
// A screen nobody sees (a page one behind the dashboard or another app, a window minimized) is
// told so (context.visible false): the SDK stops refreshing and ticking it until it shows again.

import { h } from "./dom.js";
import { ask } from "./dialog.js";
import { showMenu } from "./context-menu.js";
import { appCfg, screenFate } from "./apps.js";
import { windowSeen } from "./frame-registry.js";
import { frameSession } from "./frame-session.js";
import { t } from "./i18n.js";

const { invoke } = window.__TAURI__.core;
const { emitTo, listen } = window.__TAURI__.event;

/** At most this many screens in windows of their own at once. */
export const MAX_WINDOWS = 3;

/** Open screens by plugin: one per app. */
const open = new Map();
/** The page screen shown now, if one is (its plugin), else the dashboard shows. */
let shown = null;
/** Called when what is open changes (the launcher draws "Running"). */
const watchers = new Set();
const changed = () => {
  drawTabs();
  for (const f of watchers) f();
};

// What the screen windows say (screen-window.js): "hello" once loaded, "msg" for a message of the
// app's frame, "resize", "visible", and "closed" (screen.rs, however the window closed). A window
// says hello only once its session asked for it, so one that finds none is left from a screen
// closed while it opened (screen.rs cancels those): it goes, not to wait on "Loading…" for good.
listen("glyx:screen", (e) => {
  const d = e.payload || {};
  const s = [...open.values()].find((x) => x.label === d.label && x.surface === "window");
  if (s) s.transport.event(d);
  else if (d.type === "hello" && typeof d.label === "string") invoke("screen_window_close", { label: d.label, plugin: "", forget: false }).catch(() => {});
});

// A page's tab takes the dashboard back: the page screens stay as they are, behind it.
document.getElementById("tabs")?.addEventListener("click", () => show(null), true);
// Esc closes the screen shown, unless it was for something over it (a dialog, the palette,
// Settings, a drawer). Those close on the key in their own listeners and take their element away
// before it bubbles here, so what is over the screen is noted as the key comes in (window,
// capture: before any of them), and a key one of them handled or aimed at an element gone since
// is theirs. The Gallery and the Widget lab are not in the list: they are drawn under a screen
// (gallery.css), which can be opened over them (its tab, the palette), so an Esc then is the
// screen's, and they stay as they were behind it.
const OVER = ".modal, .scrim, .wpanel, .pl, .lnv, .appset";
let overAtKey = false;
addEventListener("keydown", (e) => e.key === "Escape" && (overAtKey = !!document.querySelector(OVER)), true);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !shown || overAtKey || e.defaultPrevented || (e.target instanceof Node && !e.target.isConnected) || document.querySelector(OVER)) return;
  open.get(shown)?.close();
});

/** The window label of `plugin`'s screen (screen.rs takes only these). */
const labelOf = (plugin) => `screen-${String(plugin).replace(/[^A-Za-z0-9_-]/g, "_")}`;

/**
 * Opens the screen of the app widget `w` is the card of, on `surface` ("page" | "window"; null: as
 * it is open, else the app's first), or brings it forward. `w.cfg.app`: { name, src, surfaces,
 * route } (plugins.rs app_card). `env`: as panel.js's, { vars(w), variant(w), runner(w), invoke,
 * answer(f, msg, reply) (f: its frame-registry.js entry), result(w, data), errorText(w, message, code),
 * openData(w), itemMenu(w, m, el, post) }. Resolves with where it opened: "window" once the window is there (screen.rs
 * screen_window answered), "page", or null when it did not (the cap's dialog cancelled, the window
 * refused): the quick palette hides Glyx only for a window that is up (src/palette.js).
 */
export async function openScreen(w, surface, env) {
  const app = w.cfg.app;
  if (!app) return null;
  const plugin = w.cfg.plugin;
  const surfaces = Array.isArray(app.surfaces) && app.surfaces.length ? app.surfaces : ["page"];
  const had = open.get(plugin);
  const where = surfaces.includes(surface) ? surface : had?.surface || surfaces[0];
  if (had && had.surface === where) {
    if (where === "page") return (show(plugin), "page");
    return (await had.transport.focus()) ? "window" : null;
  }
  // A new window, whether the app was not open or its page screen moves to one (`had` then is the
  // page session, which the count leaves out): the cap holds either way.
  if (where === "window" && had?.surface !== "window") {
    const windows = [...open.values()].filter((x) => x.surface === "window");
    if (windows.length >= MAX_WINDOWS) {
      // The dialog is drawn under a page screen (shell.css), so the one shown (this app's, when
      // its ⧉ asked) steps behind the dashboard while it asks, and comes back if nothing opens.
      const was = shown;
      if (was) show(null);
      const choice = await ask(t("{n} mini apps are open in windows of their own, as many as Glyx keeps at once (each takes memory). Close one to open {name}?", { n: MAX_WINDOWS, name: app.name }),
        [...windows.map((x) => [t("Close {name}", { name: x.app.name }), "", x.plugin]),
          ...(surfaces.includes("page") ? [[t("Open it in Glyx instead"), "primary", "page"]] : []), [t("Cancel"), "", null]]);
      if (!choice) return (was && show(was), null);
      if (choice === "page") return openScreen(w, "page", env);
      open.get(choice)?.close();
      // Another app's page screen the user was on comes back; this app's leaves for its window below.
      if (was && was !== plugin) show(was);
    }
  }
  had?.close();
  const s = session(w, where, app, env);
  open.set(plugin, s);
  if (where === "page") show(plugin);
  changed();
  if (where === "page") return "page";
  return (await s.transport.opened) ? "window" : null;
}

/** Shows the page screen of `plugin`, or the dashboard for null; the others stay, unseen. */
function show(plugin) {
  shown = plugin && open.get(plugin)?.surface === "page" ? plugin : null;
  for (const s of open.values()) if (s.surface === "page") s.transport.setShown(s.plugin === shown);
  document.getElementById("win")?.classList.toggle("screen-open", !!shown);
  drawTabs();
}

/** Shows the dashboard: the page screen shown now steps behind it (the launcher's grid opens over it). */
export const showDashboard = () => show(null);

/** The tabs of the page screens, after the pages' tabs. */
function drawTabs() {
  const bar = document.getElementById("appTabs");
  if (!bar) return;
  const pages = [...open.values()].filter((s) => s.surface === "page");
  bar.hidden = !pages.length;
  bar.replaceChildren(...pages.map(appTab));
  // The tab shown, in a bar too narrow for them all (the pages' tabs do the same, tabs.js).
  bar.querySelector(".tab.on")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/**
 * The tab of page screen `s`: its status dot, the app's name, Open in a window (when the app has
 * one; shown on the tab shown and under the pointer) and ✕. The app's route title and its package
 * are in the tooltip; a right-click, the menu key or Shift+F10 opens the same as a menu.
 */
function appTab(s) {
  const { app, w } = s;
  const name = app.name;
  const toWindow = (app.surfaces || []).includes("window");
  const route = w.cfg.title && w.cfg.title !== name ? w.cfg.title : "";
  const menu = (x, y) => showMenu([
    toWindow ? [t("Open in a window"), () => openScreen(w, "window", s.env), "", "m-window"] : null,
    [t("Reload"), () => s.reload(), "", "refresh"],
    null,
    [t("Close {name}", { name }), () => s.close(), "danger", "x"],
  ], x, y, tab, { cls: "app-tab-menu" });
  const tab = h("button", {
    class: `tab app-tab${s.plugin === shown ? " on" : ""}`, "data-status": s.status || null, "data-stale": s.stale ? "" : null,
    title: [name, route, w.cfg.plugin].filter(Boolean).join(" · "), onclick: () => show(s.plugin),
    oncontextmenu: (e) => { e.preventDefault(); menu(e.clientX, e.clientY); },
    onkeydown: (e) => {
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
      e.preventDefault();
      const r = tab.getBoundingClientRect();
      menu(r.left, r.bottom + 4);
    },
  },
  h("span", { class: "dot", "aria-hidden": "true" }),
  h("span", {}, name),
  toWindow ? h("span", { class: "x win", role: "button", "aria-label": t("Open {name} in a window", { name }), title: t("Open in a window"),
    onclick: (e) => { e.stopPropagation(); openScreen(w, "window", s.env); } }, "⧉") : "",
  h("span", { class: "x", role: "button", "aria-label": t("Close {name}", { name }), title: t("Close (Esc)"), onclick: (e) => { e.stopPropagation(); s.close(); } }, "✕"));
  return tab;
}

function session(w, surface, app, env) {
  const state = { route: app.route || "all", params: null, staleFor: undefined, closed: false, visible: true, get ready() { return sess.ready; } };
  /** Seen: shown, and on the dashboard only while the main window is (a window of its own says for itself). */
  const seen = () => state.visible && (surface === "window" || windowSeen());
  // Its frame (frame-sess.js), with ids as a panel's ("panel:n": the page is told it is one).
  // In the registry, the plugin's pushes, its calls, item menus (on the dashboard) and the
  // watchdog reach it as a panel's do; it calls as its widget. On the dashboard its config is
  // asked ahead, as a card's; a window of its own asks the host itself (screen-window.js).
  const sess = frameSession({
    kind: "screen",
    idKind: "panel",
    instance: () => w.id,
    apiVersion: () => w.cfg.apiVersion,
    boot: surface === "page" && env.invoke ? { instance: w.id, invoke: env.invoke } : null,
    send: (wire) => s.transport.post(wire),
    load: (src) => s.transport.load(src),
    src: (n) => `${app.src}${app.src.includes("?") ? "&" : "?"}v=${n}`,
    theme: () => env.vars(w),
    context: () => {
      const [width, height] = s.transport.size();
      return {
        variant: env.variant(w), px: [Math.round(width), Math.round(height)], mode: "panel", surface, route: { name: state.route, params: state.params },
        runner: env.runner?.(w) ?? false, visible: seen(),
        // A window of its own draws no item menu: the page leaves the right-click to the webview.
        itemMenu: surface !== "window",
      };
    },
    entry: {
      // A window of its own is a webview of its own: the watchdog compares it with nobody else's pages.
      renderer: surface === "window" ? `screen:${labelOf(w.cfg.plugin)}` : "main",
      // Its widget now: a card started over (a new version of its plugin) is found by its id.
      get w() {
        return env.live?.(w) ?? w;
      },
      win: () => s.transport.win(),
      seen,
      el: () => s.transport.el(),
      answer: (m, reply) => env.answer(sess.entry, m, reply),
      menu: (m, el) => env.itemMenu?.(w, m, el, post),
      seenChanged: () => surface === "page" && sess.tellContext(),
      fail: (message) => s.transport.status({ status: "error", message: t("{name} {message}. Close it and open it again.", { name: app.name, message }) }, env),
      recover: () => s.transport.status({ status: "ok" }, env), // ready after all, after "did not start"
    },
  });
  const { post, context } = sess;
  const s = {
    w, env, plugin: w.cfg.plugin, app, surface, label: labelOf(w.cfg.plugin), state, close, reload, post, context, rev: w.cfg.configRev, entry: sess.entry,
    status: null, stale: false,
    get frame() { return sess.frame; },
  };
  /** Seen or not: the page hears it in its context, and pauses while unseen. */
  s.setVisible = (on) => {
    if (state.visible === on) return;
    state.visible = on;
    sess.tellContext();
    if (on && state.ready) post({ event: "refresh", data: "resume" });
  };
  function go(route, params) {
    state.route = route;
    state.params = params;
    if (!state.ready) return;
    sess.tellContext();
    post({ event: "refresh", data: "route" });
  }

  /**
   * A message of the app's frame, as panel.js handles its own. Of a page on its way out (the
   * screen closed, or loads again) only its calls are answered; of a closed screen's, none once
   * its frame is gone.
   */
  function onFrame(m) {
    if (!m || m.glyx !== 1 || !sess.takes(m)) return;
    switch (m.type) {
      case "ready":
        sess.hello(m);
        return;
      case "status":
        s.transport.status(m, env);
        return;
      case "openPanel":
        go(String(m.route || state.route), m.params ?? null);
        return;
      case "closePanel":
        env.result(w, m.result ?? null);
        close();
        return;
      case "openApp":
        return;
      case "stale":
        if (state.staleFor === (w.cfg.pluginVersion ?? null)) return;
        state.staleFor = w.cfg.pluginVersion ?? null;
        reload();
        return;
    }
    sess.common(m);
  }

  /** A new version of the plugin: its page loads again, at the same route. */
  function reload() {
    sess.reload();
  }

  /**
   * Closes it; `user` (default) when the user did, so screen.rs forgets it was open. Gone for the
   * user at once (dispose); its frame a moment later, once its page heard nobody sees it and its
   * last calls were answered (frame-session.js close), also when the app only moves to a window.
   */
  function close(user = true) {
    if (state.closed) return;
    state.closed = true;
    s.transport.dispose(user);
    sess.close(() => s.transport.gone?.());
    if (open.get(s.plugin) === s) open.delete(s.plugin);
    if (shown === s.plugin) show(null);
    changed();
  }

  s.transport = surface === "window" ? windowTransport(s, app, onFrame, () => close(false)) : pageTransport(s, app, onFrame, () => close(), env);
  return s;
}

/** The screen in place of the dashboard; hidden, not closed, while the dashboard or another app shows. */
function pageTransport(s, app, onFrame, close, env) {
  const frame = h("iframe", { sandbox: "allow-scripts allow-forms", src: app.src, title: `${app.name}`, referrerpolicy: "no-referrer" });
  const err = h("div", { class: "w-err wp-err", role: "alert", hidden: true });
  // No header of its own: its tab in the title bar names it and holds its buttons (appTab).
  const box = h("section", { class: "wscreen", role: "region", "aria-label": app.name, hidden: true }, err, frame);
  const win = document.getElementById("win");
  // Under the title bar, which sits lower (and floats) in widget mode: placed each time it shows
  // and when the window changes size, as the title bar may have moved since.
  const place = () => (box.style.top = `${document.querySelector(".titlebar").getBoundingClientRect().bottom - win.getBoundingClientRect().top}px`);
  const onMessage = (e) => e.source === frame.contentWindow && onFrame(e.data);
  const onResize = () => {
    if (box.hidden) return;
    place();
    if (s.state.ready) s.post({ event: "context", data: s.context() });
  };
  addEventListener("message", onMessage);
  addEventListener("resize", onResize);
  win.append(box);
  return {
    win: () => frame.contentWindow,
    el: () => frame,
    post: (msg) => frame.contentWindow?.postMessage(msg, "*"),
    size: () => { const r = frame.getBoundingClientRect(); return r.width ? [r.width, r.height] : [innerWidth, innerHeight - 90]; },
    load: (src) => (frame.src = src),
    focus: () => frame.focus(),
    setShown: (on) => {
      box.hidden = !on;
      if (on) place();
      s.setVisible(on);
      if (on) frame.focus();
    },
    status: (m) => {
      box.dataset.status = String(m.status);
      box.toggleAttribute("data-stale", m.status === "ok" && m.stale === true);
      // Its dot is on its tab.
      const stale = m.status === "ok" && m.stale === true;
      if (s.status !== String(m.status) || s.stale !== stale) (s.status = String(m.status), s.stale = stale, drawTabs());
      const error = m.status === "error";
      const code = typeof m.code === "string" ? m.code : null;
      err.hidden = !error;
      err.textContent = error ? (env.errorText?.(s.w, m.message && String(m.message), code) ?? String(m.message || t("Error"))) : "";
    },
    event: () => {},
    // Hidden, not removed: a frame out of the document has no page to hear or answer.
    dispose: () => {
      removeEventListener("resize", onResize);
      box.hidden = true;
    },
    gone: () => {
      removeEventListener("message", onMessage);
      box.remove();
    },
  };
}

/** The screen in a window of its own (screen.rs, screen.html). */
function windowTransport(s, app, onFrame, closed) {
  let size = [960, 680];
  let src = app.src;
  // To that window only: another screen's window never hears what is meant for this one.
  const send = (d) => emitTo(s.label, "glyx:screen-host", { label: s.label, ...d });
  const opening = { label: s.label, title: app.name, plugin: s.plugin, widget: s.w.id };
  const log = (message) => invoke("screen_log", { label: s.label, message }).catch(() => {});
  // Whether the window is up: screen_window answers once it is built (or brought forward).
  const opened = invoke("screen_window", opening).then(() => true, (err) => {
    log(`could not open: ${err?.message || err}`);
    console.error(err);
    closed();
    return false;
  });
  return {
    opened,
    win: () => null,
    el: () => null,
    post: (msg) => send({ type: "post", msg }),
    size: () => size,
    load: (next) => send({ type: "load", src: (src = next), frame: s.frame, instance: s.w.id }),
    focus: () => invoke("screen_window", opening).then(() => true, () => false),
    setShown: () => {},
    // The app's error, worded as on its card; the window draws the line (screen-window.js).
    status: (m, env) => {
      const code = typeof m.code === "string" ? m.code : null;
      send({ type: "status", error: m.status === "error" ? (env.errorText?.(s.w, m.message && String(m.message), code) ?? String(m.message || t("Error"))) : "" });
    },
    event: (d) => {
      if (Array.isArray(d.size)) size = d.size;
      if (d.type === "log") return log(String(d.message || ""));
      if (d.type === "hello") (log("window says hello; loading the app"), s.setVisible(d.visible !== false));
      if (d.type === "hello") send({ type: "load", src, title: app.name, plugin: s.plugin, frame: s.frame, instance: s.w.id });
      else if (d.type === "msg") onFrame(d.msg);
      else if (d.type === "resize" && s.state.ready) s.post({ event: "context", data: s.context() });
      else if (d.type === "visible") s.setVisible(d.visible !== false);
      else if (d.type === "closed") closed();
    },
    dispose: (user) => invoke("screen_window_close", { label: s.label, plugin: s.plugin, forget: user !== false }).catch(() => {}),
  };
}

/** The apps open now: [{ plugin, surface, shown }]. */
export function runningScreens() {
  return [...open.values()].map((s) => ({ plugin: s.plugin, surface: s.surface, shown: s.plugin === shown }));
}
/** Calls `f` whenever the apps open change (the launcher's "Running"); returns a function that stops it. */
export function watchScreens(f) {
  watchers.add(f);
  return () => watchers.delete(f);
}

/** The app's theme changed: open screens follow it. */
export function themeScreens(vars) {
  for (const s of open.values()) if (s.state.ready) s.post({ event: "theme", data: vars(s.w) });
}

/** Loads again the screens of `plugin` (a new version), or every one, for null. */
export function reloadScreensOf(plugin) {
  for (const s of open.values()) if (plugin == null || s.plugin === plugin) s.reload();
}

/** Tells the open screens their context again. */
export function contextScreens() {
  for (const s of open.values()) if (s.state.ready) s.post({ event: "context", data: s.context() });
}

/**
 * Closes the screens whose widget left glyx.yml, or whose app's own instance stopped (uninstalled,
 * needs setup), and tells the others whose options changed (a date the screen added, `apps:` or
 * the card's) to read them again: `layout` from layout_get.
 */
export function closeScreensOf(layout) {
  for (const s of [...open.values()]) {
    const fate = screenFate(layout, s.w.id, s.rev);
    if (fate === "close") s.close(false);
    if (fate !== "config") continue;
    s.rev = appCfg(layout, s.w.id).configRev;
    if (s.state.ready) s.post({ event: "refresh", data: "config" });
  }
}
