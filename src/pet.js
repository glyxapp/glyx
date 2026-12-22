// The pet (docs/extension-kinds.md §4): a character that lives beside the dashboard, such as
// a pet or an assistant, from a package's `contributes.pets`. Its page runs in a sandboxed
// frame over the whole dashboard, as a widget's runs in a card, and calls as the instance
// "@pet" (state.rs build_pet), so it has the permissions of its manifest and no other.
//
// It lives on the desktop, in a clear window of its own over the other windows (pet-desktop.js,
// pet-window.js, pet_window.rs), unless glyx.yml keeps it inside Glyx's window (`pet.frameOnly`):
// then on a stage over the dashboard (stageSurface). Either way this side answers its page.
//
// The frame lets the pointer through to the dashboard everywhere but on what the pet draws.
// A pet with the "cursor" permission is asked (event "probe") whether the point under the
// pointer is its own, so it may hit-test what it draws (glyx-sdk.js overPet) and hears where
// the pointer is. One without it says which areas take the pointer (host.pet.hit), and the
// host tests them here, so it never learns where the pointer is until it is on the pet. The
// page says when the pointer leaves it.

import { h } from "./dom.js";
import { shareStore } from "./share.js";
import { frameOf, windowSeen } from "./frame-registry.js";
import { frameSession } from "./frame-session.js";
import { inTurn } from "./frames.js";
import { holdMenu } from "./context-menu.js";
import { t } from "./i18n.js";
import { mountAssistant, themeAssistant, reloadAssistant } from "./assistant.js";
import { desktopSurface } from "./pet-desktop.js";
import { listen } from "./host.js";

/** The names a widget may send out with host.emit, and the host's own ("alert"). */
export const EVENTS = new Set(["timer.done", "todo.done", "habit.done", "celebrate", "alert"]);

let cur = null;

/**
 * Shows pet `card` (layout_get's `pet`, bridge.rs pet_card), or takes it away for
 * null or one that does not run. Loaded again only when its page or version
 * changed. `env`: { vars(), invoke, answer(f, msg, reply) (f: its frame-registry.js entry), shared(), savePatch(patch),
 * menu(card, x, y, send), saveConfig(key, value) }.
 */
export function mountPet(card, env) {
  const runs = card && !card.error && card.src;
  if (!runs) return unmount();
  if (cur && cur.card.src === card.src && cur.card.pluginVersion === card.pluginVersion && !cur.card.frameOnly === !card.frameOnly) {
    // Its options changed (Settings › Pet, host.pet.save): the page reads them
    // again, as a widget's does (main.js reuse).
    const changed = cur.card.configRev !== card.configRev;
    cur.card = card;
    cur.cw.cfg = cfgOf(card);
    if (changed && cur.ready) cur.post({ event: "refresh", data: "config" });
    return;
  }
  unmount();
  cur = start(card, env);
}

/** Takes the pet away. */
function unmount() {
  cur?.stop();
  cur = null;
}

/** Whether a pet is drawn over the dashboard: only then do the cards' pages say where the pointer is (context.pet). */
export const petOn = () => !!cur && !cur.desktop;

/** Sends event `name` (EVENTS) from widget plugin `from` to the pet. */
export function petEvent(name, from = null) {
  if (cur?.ready && EVENTS.has(name)) cur.post({ event: "hostEvent", data: { name, from } });
}

/** The app's theme changed: the pet and the assistant hear it. */
export function themePet() {
  cur?.session.tellTheme();
  themeAssistant();
}

/** Loads the pet's page again (a new version of its package, the data folder moved). */
export function reloadPet(plugin = null) {
  if (cur && (plugin == null || cur.card.plugin === plugin)) cur.reload();
  reloadAssistant(plugin);
}

const cfgOf = (card) => ({ id: card.id, plugin: card.plugin, title: card.title, style: {}, pluginVersion: card.pluginVersion, actions: card.actions || {} });

function start(card, env) {
  const s = {
    card, env,
    // What it calls as: the widget of the registry's entry, with its frame id as it is now.
    cw: { id: card.id, cfg: cfgOf(card), get frame() { return session.frame; } },
    get ready() { return session.ready; },
  };
  // Where its page runs: in a window of its own on the desktop (pet-desktop.js), unless kept
  // inside Glyx's window (`frameOnly`) or there is no such window here (a test's shell).
  const at = !card.frameOnly && env.desktop ? desktopSurface(card, env.desktop, onFrame) : stageSurface(card, s, onFrame);
  // Its frame (frame-session.js). In the registry, the package's pushes, its calls and the
  // watchdog reach it as a widget's do. A pet that stops answering is taken off the
  // dashboard (it lies over every card: emptied, presses go through), until it is loaded again.
  const session = frameSession({
    kind: "pet",
    instance: () => card.id,
    apiVersion: () => card.apiVersion,
    boot: env.invoke ? { instance: card.id, invoke: env.invoke } : null,
    send: (wire) => at.post(wire),
    load: (src) => at.load(src),
    src: (n) => `${card.src}${card.src.includes("?") ? "&" : "?"}v=${n}`,
    theme: () => env.vars(),
    context: () => {
      const r = at.box();
      return { mode: "pet", fixed: true, px: [Math.round(r.width), Math.round(r.height)], visible: at.seen(), itemMenu: false };
    },
    onReload: () => at.reset(),
    onUnload: () => at.reset(),
    entry: {
      // On the desktop a webview of its own: the watchdog compares it with nobody else's pages.
      renderer: at.desktop ? "pet" : "main",
      w: s.cw,
      win: () => at.win(),
      seen: () => at.seen(),
      el: () => null,
      answer: (m, reply) => env.answer(session.entry, m, reply),
    },
  });
  const { post } = session;
  s.post = post;
  s.session = session;
  s.desktop = !!at.desktop;
  at.ready = () => session.ready;
  at.post0 = post;

  /** A message of its page (the surface checked it came from the page it holds). */
  function onFrame(m) {
    // Of a page on its way out (taken away, or loading again), only its calls are answered.
    if (!m || m.glyx !== 1 || !session.takes(m)) return;
    switch (m.type) {
      case "ready":
        session.hello(m);
        return;
      case "menu":
        env.menu?.(s.card, Number(m.x), Number(m.y), at, (id, value) => post({ event: "action", data: { id, value } }));
        return;
      case "stale":
        s.reload();
        return;
    }
    if (typeof m.id !== "number" || typeof m.method !== "string") return;
    // To the page that asked: one loaded since numbers its calls from 1 again (frame-session.js replier).
    const reply = session.replier();
    if (m.method === "shared") {
      // Only with the permission, and only what the user allowed (Settings › Pet).
      const denied = { code: "PERMISSION_DENIED", message: "This pet may not read widgets (no share permission)" };
      return reply(card.share ? { id: m.id, ok: true, result: env.shared() } : { id: m.id, ok: false, error: denied });
    }
    if (m.method === "config.patch") {
      const failed = (err) => reply({ id: m.id, ok: false, error: { code: err?.code || "NOT_SAVED", message: err?.message || String(err) } });
      // One change of its options at a time, in the order asked, as a widget's (frame-calls.js).
      return inTurn(`options:${card.id}`, () => env.savePatch(m.args?.patch || {})).then(() => reply({ id: m.id, ok: true, result: null }), failed);
    }
    session.common(m);
  }

  s.reload = () => session.reload();
  // Off the dashboard (or the desktop) at once; its frame a moment later, once its page heard
  // nobody sees it and its last calls were answered (frame-session.js close).
  s.stop = () => {
    at.hide();
    session.close(() => at.stop());
  };
  return s;
}

/**
 * The surface its page runs on over the dashboard: a frame on a stage over the cards, under the
 * title bar, panels and dialogs, that lets the pointer through to the dashboard everywhere but
 * on what the pet draws (the file's head says how).
 */
function stageSurface(card, s, onFrame) {
  const win = document.getElementById("win");
  const frame = h("iframe", { sandbox: "allow-scripts allow-forms", src: card.src, title: card.title || t("Pet"), referrerpolicy: "no-referrer", allowtransparency: "true" });
  const stage = h("div", { class: "cstage", "aria-label": card.title || t("Pet") }, frame);
  let seq = 0;
  let through = true;
  /** The page's hit areas, in stage px (host.pet.hit), for a pet without "cursor". */
  let rects = [];
  const letThrough = (on) => {
    through = on;
    frame.style.pointerEvents = on ? "none" : "auto";
  };
  letThrough(true);
  const box = () => stage.getBoundingClientRect();
  const ready = () => at.ready?.();

  function onMessage(e) {
    const m = e.data;
    if (!m || m.glyx !== 1) return;
    if (m.type === "pointer" && e.source !== frame.contentWindow) return cardPointer(e.source, Number(m.x), Number(m.y));
    if (e.source !== frame.contentWindow) return;
    if (m.type === "rects") {
      rects = Array.isArray(m.rects) ? m.rects.slice(0, 32).filter((r) => r && typeof r === "object").map((r) => ({ x: +r.x, y: +r.y, w: +r.w, h: +r.h })) : [];
      return;
    }
    // Only the latest probe's answer counts; "leave" (no seq) always does.
    if (m.type === "hit") return void ((m.seq == null || m.seq === seq) && letThrough(!m.hit));
    onFrame(m);
  }

  // Over a card the host hears no move: its page says where the pointer is in it (glyx-sdk.js),
  // which counts only while that card is what is under it (no panel or dialog over it).
  function cardPointer(source, x, y) {
    if (!through || !Number.isFinite(x) || !Number.isFinite(y)) return;
    // The frame the registry knows this page by (a card's): not every iframe of the window, looked through at each move.
    const el = frameOf(source)?.el?.();
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + el.clientLeft + x;
    const cy = r.top + el.clientTop + y;
    if (document.elementFromPoint(cx, cy) === el) moveAt(cx, cy);
  }

  // The pointer over the stage: asked of the page while it goes through, at most once a frame.
  let pending = null;
  const onMove = (e) => moveAt(e.clientX, e.clientY);
  function moveAt(cx, cy) {
    const r = box();
    const x = cx - r.left;
    const y = cy - r.top;
    if (x < 0 || y < 0 || x > r.width || y > r.height || !ready()) return;
    if (!through) return;
    if (!card.cursor) {
      if (rects.some((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h)) letThrough(false);
      return;
    }
    if (pending) {
      pending = [x, y];
      return;
    }
    pending = [x, y];
    requestAnimationFrame(() => {
      const [px, py] = pending;
      pending = null;
      at.post0({ event: "probe", data: { x: px, y: py, seq: ++seq } });
    });
  }
  const onResize = () => s.session?.tellContext();

  addEventListener("message", onMessage);
  document.addEventListener("pointermove", onMove, true);
  addEventListener("resize", onResize);
  // Over the dashboard and its cards, under the title bar, panels and dialogs.
  win.append(stage);
  stage.style.top = `${document.querySelector(".titlebar").getBoundingClientRect().bottom - win.getBoundingClientRect().top}px`;
  const at = {
    win: () => frame.contentWindow,
    post: (wire) => frame.contentWindow?.postMessage(wire, "*"),
    load: (src) => (frame.src = src),
    box,
    seen: () => windowSeen(),
    reset: () => letThrough(true),
    // Drawn in the main window, where the stage is.
    menu: null,
    hide: () => {
      document.removeEventListener("pointermove", onMove, true);
      removeEventListener("resize", onResize);
      stage.hidden = true;
    },
    stop: () => {
      removeEventListener("message", onMessage);
      stage.remove();
    },
  };
  return at;
}

/**
 * The dashboard's side of the pet, for main.js: `env` for mountPet, `share(id, lines,
 * own, texts)` for what a widget or an app's own instance shares (host.share, own; else its
 * glance, which never replaces its own; `texts` only from an app that may share them, share.js).
 * `deps`: { invoke, edit (config.js), settingsEnv(), openSettings(page), vars(),
 * answer(cw, msg, reply, frame), layout(), text, patchConfig(config, patch) }.
 */
export function petHost(deps) {
  /** What widgets and apps share for an assistant, in memory only (share.js). */
  const store = shareStore();
  const share = (id, lines, own, texts = null) => store.set(id, lines, own, texts);
  const env = {
    vars: deps.vars,
    invoke: deps.invoke,
    answer: deps.answer,
    // Only the widgets and apps the user allowed in Settings › Pet, as they are now.
    shared: () => store.list(deps.layout(), "pet"),
    savePatch: savePatchOf("pet", "@pet"),
    menu: (card, x, y, at, send) => menu(card, x, y, at, send),
    // Its window on the desktop (pet-desktop.js): in Glyx only, not in a test's shell.
    desktop: deps.desktop !== undefined ? deps.desktop : globalThis.window?.__TAURI__?.event?.emitTo
      ? { invoke: deps.invoke, listen, emitTo: (...a) => window.__TAURI__.event.emitTo(...a), log: (m) => console.warn(`pet: ${m}`) } : null,
  };
  // The assistant's (assistant.js): what it may read is allowed in Settings › Assistant.
  const assistantEnv = {
    vars: deps.vars,
    invoke: deps.invoke,
    answer: deps.answer,
    shared: () => store.list(deps.layout(), "assistant"),
    savePatch: savePatchOf("assistant", "@assistant"),
    openSettings: () => deps.openSettings("assistant"),
  };

  /**
   * Its own options (host.config.patch, host.pet.save) for the slot `key` of glyx.yml and
   * instance `id`: checked by the host as a widget's are (its quick options only), then saved
   * under `<key>.config`.
   */
  function savePatchOf(key, id) {
    return async (patch) => {
      const ok = await deps.invoke("plugin_call", { instanceId: id, method: "config.patch", args: { patch }, frame: null });
      let found = false;
      // A list op (§6.2) applied to the list as glyx.yml has it, as for a widget.
      const saved = await deps.edit(deps.settingsEnv(), (s) => {
        const c = s.config?.[key];
        return (found = !!c) && [{ op: "set", path: `/${key}/config`, value: deps.patchConfig(c.config || {}, ok) }];
      }, { quick: true });
      if (!found) throw new Error(`No ${key} in glyx.yml`);
      if (!saved) throw new Error("The options were not saved");
    };
  }

  /** Saves the pet's option `key` as `value`, picked in its menu (a toggle bound to it), as a widget's action saves one. */
  const saveOption = (key, value) => deps.edit(deps.settingsEnv(), (s) => {
    const c = s.config?.pet;
    return c ? [{ op: "set", path: "/pet/config", value: { ...(c.config || {}), [key]: value } }] : [];
  }, { quick: true });

  /**
   * Its right-click menu at (x, y) on surface `at`: its actions, then Hide and Settings. Drawn
   * in the main window over the stage, or by the pet's window on the desktop (`at.menu`). Each
   * item is [label, run, checked]: a toggle bound to an option (`config`) is checked as the
   * option is (layout_get's actionValues) and saves it; other actions go to the page.
   */
  function menu(card, x, y, at, send) {
    const acts = Object.entries(card.actions || {}).filter(([, a]) => a && (a.kind === "button" || a.kind === "toggle"));
    const items = [
      ...acts.map(([id, a]) => {
        const label = `${a.icon ? `${a.icon} ` : ""}${deps.text(a.label) || id}`;
        if (a.kind !== "toggle" || typeof a.config !== "string") return [label, () => send(id)];
        const on = !!(card.actionValues?.[id] ?? a.default ?? false);
        return [label, () => saveOption(a.config, !on), on];
      }),
      ...(acts.length ? [null] : []),
      [t("Hide the pet"), () => deps.edit(deps.settingsEnv(), (s) => (s.config?.pet ? [{ op: "set", path: "/pet/hidden", value: true }] : []))],
      // From the desktop, Glyx's window comes forward first (it may be in the tray).
      [t("Pet settings…"), () => (at.desktop && deps.invoke("window_action", { action: "show" }).catch(() => {}), deps.openSettings("pet"))],
    ];
    if (at.menu) return at.menu(items, x, y);
    const r0 = at.box();
    const item = ([label, fn, on]) => {
      const check = on == null ? { role: "menuitem" } : { role: "menuitemcheckbox", "aria-checked": String(on) };
      return h("button", { type: "button", ...check, onclick: () => { close(); fn(); } }, label);
    };
    const box = h("div", { class: "cmenu", role: "menu" }, ...items.map((it) => (it ? item(it) : h("hr"))));
    document.getElementById("win").append(box);
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.max(4, Math.min(x + r0.left, innerWidth - r.width - 4))}px`;
    box.style.top = `${Math.max(4, Math.min(y + r0.top, innerHeight - r.height - 4))}px`;
    // As the window's other menus: the one open before closes, and this one's listeners go with it.
    const close = holdMenu(box, () => box.remove());
  }

  // The pet and the assistant of `layout` (layout_get), each in its place.
  const mount = (layout) => (mountPet(layout?.pet, env), mountAssistant(layout?.assistant, assistantEnv));
  // A hidden frame's share or glance (share.js fromFrame); drop: an app's own frame went.
  return { env, mount, share, fromFrame: store.fromFrame, drop: store.drop };
}
