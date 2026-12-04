// A widget's panel (docs/widget-architecture.md §6): the widget's own page opened larger over the
// dashboard, at a route ("search", "detail", "all", or one of the plugin's), for what needs more
// room than its card: finding and adding, one item in full, everything at once. The page may
// scroll there (host.mode "panel"). Its calls go through the widget, so it shares the widget's
// options, storage and cache; host.closePanel(result) hands a result back to the card.
//
// The frame around it is the host's, with the plugin's name always in the title bar, so a panel
// cannot pass itself off as a Glyx or Windows dialog. One panel is open at a time, in one frame.

import { h } from "./dom.js";
import { windowSeen } from "./frame-registry.js";
import { frameSession } from "./frame-session.js";
import { t } from "./i18n.js";

let open = null;

/**
 * Opens widget `w`'s panel at `route` with `params`, or moves the open one there. `env`: { vars(w),
 * variant(w), runner(w), invoke, answer(f, msg, reply) (f: its frame-registry.js entry),
 * result(w, data), errorText(w, message, code), openData(w), live(w) (the widget now, its card
 * started over), itemMenu(w, m, el, post) (an item menu over its frame) }.
 */
export function openPanel(w, route, params, env) {
  if (open && open.w === w) return open.go(route, params);
  open?.close();
  const frame = h("iframe", { sandbox: "allow-scripts allow-forms", src: w.cfg.src, title: `${w.cfg.title}: ${route}`, referrerpolicy: "no-referrer" });
  const where = h("span", { class: "wp-route" });
  // Its error line, as a card has: a write the host refused from the panel (a full store, a
  // value too large, read-only data) is rolled back there, and this says why.
  const err = h("div", { class: "w-err wp-err", role: "alert", hidden: true });
  const panel = h("section", { class: "wpanel", role: "dialog", "aria-label": t("{title} panel", { title: w.cfg.title }) },
    h("header", { class: "wp-head" },
      h("span", { class: "dot" }),
      h("b", {}, w.cfg.title),
      where,
      h("span", { class: "wp-plugin", title: t("The widget's plugin") }, w.cfg.plugin),
      h("button", { class: "ibtn", title: t("Close (Esc)"), onclick: () => close() }, "✕")),
    err,
    frame);
  const scrim = h("div", { class: "wp-scrim", onclick: () => close() });
  // The plugin version a page of it was loaded again for, as it ran older code than the data
  // (STALE_CODE): once per version, so a page that still cannot write is not loaded in a loop.
  const state = { route, params, staleFor: undefined };

  // Its frame (frame-session.js), with a frame id of its own: the panel calls as its widget, and
  // must tell its writes from the card's. In the registry, the plugin's pushes, its calls, item
  // menus and the watchdog reach it as a card's do; it calls as its widget (the card started
  // over, if so). Its config is asked ahead, as a card's (`boot`).
  const session = frameSession({
    kind: "panel",
    instance: () => w.id,
    apiVersion: () => w.cfg.apiVersion,
    boot: env.invoke ? { instance: w.id, invoke: env.invoke } : null,
    send: (wire) => frame.contentWindow?.postMessage(wire, "*"),
    load: (src) => (frame.src = src),
    // A new version of the plugin: the same page, at an address the webview has not kept.
    src: (n) => `${w.cfg.src}${w.cfg.src.includes("?") ? "&" : "?"}v=${n}`,
    theme: () => env.vars(w),
    context: () => {
      const box = frame.getBoundingClientRect();
      return {
        variant: env.variant(w), px: [Math.round(box.width), Math.round(box.height)], mode: "panel", route: { name: state.route, params: state.params },
        runner: env.runner?.(w) ?? false, visible: windowSeen(),
      };
    },
    onReload: () => showError({ status: "loading" }),
    entry: {
      get w() {
        return env.live?.(w) ?? w;
      },
      win: () => frame.contentWindow,
      seen: () => windowSeen(),
      el: () => frame,
      answer: (m, reply) => env.answer(session.entry, m, reply),
      menu: (m, el) => env.itemMenu?.(w, m, el, post),
      fail: (message) => {
        showError({ status: "error", message: `${w.cfg.title} ${message}.` });
        err.append(" ", h("button", { class: "w-fix", onclick: () => reload() }, t("Reload")));
      },
      // Ready after all, after "did not start": the line goes (a status of its own may follow).
      recover: () => showError({ status: "ok" }),
    },
  });
  const { post } = session;
  const reload = () => session.reload();
  const label = () => (where.textContent = state.route ? `· ${state.route[0].toUpperCase()}${state.route.slice(1)}` : "");

  function onMessage(e) {
    if (e.source !== frame.contentWindow) return;
    const m = e.data;
    // Of a page on its way out (the panel closed, or loads again), only its calls are answered.
    if (!m || m.glyx !== 1 || !session.takes(m)) return;
    switch (m.type) {
      case "ready":
        session.hello(m);
        return;
      case "status":
        panel.dataset.status = String(m.status);
        panel.toggleAttribute("data-stale", m.status === "ok" && m.stale === true);
        showError(m);
        return;
      case "openPanel":
        go(String(m.route || state.route), m.params ?? null);
        return;
      case "closePanel":
        env.result(w, m.result ?? null);
        close();
        return;
      case "stale":
        // Its page runs older code than the data (§4.4.1): loaded again, once per version.
        if (state.staleFor === (w.cfg.pluginVersion ?? null)) return;
        state.staleFor = w.cfg.pluginVersion ?? null;
        reload();
        return;
    }
    session.common(m);
  }

  /**
   * Another route of the same panel: the page hears of it as a new context and refreshes with
   * "route", which loads only what depends on the route (an older plugin hears "manual").
   */
  function go(next, nextParams) {
    state.route = next;
    state.params = nextParams;
    label();
    if (!session.ready) return;
    session.tellContext();
    post({ event: "refresh", data: "route" });
  }

  /**
   * The error line for status `m`: worded by the shell like the card's (env.errorText), and for a
   * full store the way to make room, which closes the panel for Settings › Data & backups.
   */
  function showError(m) {
    const error = m.status === "error";
    const code = typeof m.code === "string" ? m.code : null;
    err.hidden = !error;
    err.textContent = error ? (env.errorText?.(w, m.message && String(m.message), code) ?? String(m.message || t("Error"))) : "";
    if (error && env.openData && (code === "QUOTA_EXCEEDED" || code === "TOO_LARGE")) {
      err.append(" ", h("button", { class: "w-fix", onclick: () => (close(), env.openData(w)) }, t("Open Settings › Data & backups")));
    }
  }

  const onKey = (e) => {
    if (e.key === "Escape" && !document.querySelector(".modal")) close();
  };
  const onResize = () => session.tellContext();

  function close() {
    removeEventListener("keydown", onKey);
    removeEventListener("resize", onResize);
    // Out of sight at once, and no panel to whoever asks whether one is open (its class). Its
    // frame stays a moment more: the page hears nobody sees it and its last calls are answered
    // (frame-session.js close), then it goes, and what the page was loading goes to the card,
    // or another widget of the same key.
    panel.hidden = true;
    panel.className = "";
    scrim.remove();
    session.close(() => {
      removeEventListener("message", onMessage);
      panel.remove();
    });
    if (open?.w === w) open = null;
  }
  addEventListener("message", onMessage);
  addEventListener("keydown", onKey);
  addEventListener("resize", onResize);
  label();
  document.getElementById("win").append(scrim, panel);
  // `reload`: a new version of the plugin was installed, so the page loads again at the same route
  // and runs no old code on data the new one migrated (docs/widget-data.md §5.4).
  open = { w, go, close, reload, session };
}

/** The app's theme changed: the open panel follows it, as the cards do. */
export function themePanel() {
  open?.session.tellTheme();
}

/**
 * Loads the open panel's page again when it is of `plugin` (a new version of it was installed),
 * or whatever it is of, for null (the data folder changed under every page).
 */
export function reloadPanelOf(plugin) {
  if (open && (plugin == null || open.w.cfg.plugin === plugin)) open.reload();
}

/** Tells the open panel's page its context again (whether it is its widget's runner changed). */
export function contextPanel() {
  open?.session.tellContext();
}

