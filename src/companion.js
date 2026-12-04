// The companion (docs/extension-kinds.md §4): a character that lives beside the dashboard, such as
// a pet or an assistant, from a package's `contributes.companions`. Its page runs in a sandboxed
// frame over the whole dashboard, as a widget's runs in a card, and calls as the instance
// "@companion" (state.rs build_companion), so it has the permissions of its manifest and no other.
//
// The frame lets the pointer through to the dashboard everywhere but on what the companion draws.
// A companion with the "cursor" permission is asked (event "probe") whether the point under the
// pointer is its own, so it may hit-test what it draws (glyx-sdk.js overCompanion) and hears where
// the pointer is. One without it says which areas take the pointer (host.companion.hit), and the
// host tests them here, so it never learns where the pointer is until it is on the companion. The
// page says when the pointer leaves it.
//
// On the desktop (`where: desktop`) a companion is the native pet's (later); here it is not drawn.

import { h } from "./dom.js";
import { shareStore } from "./share.js";
import { frameOf, windowSeen } from "./frame-registry.js";
import { frameSession } from "./frame-session.js";
import { inTurn } from "./frames.js";
import { holdMenu } from "./context-menu.js";
import { t } from "./i18n.js";
import { mountAssistant, themeAssistant, reloadAssistant } from "./assistant.js";

/** The names a widget may send out with host.emit, and the host's own ("alert"). */
export const EVENTS = new Set(["timer.done", "todo.done", "habit.done", "celebrate", "alert"]);

let cur = null;

/**
 * Shows companion `card` (layout_get's `companion`, bridge.rs companion_card), or takes it away for
 * null, one that does not run, or one on the desktop. Loaded again only when its page or version
 * changed. `env`: { vars(), invoke, answer(f, msg, reply) (f: its frame-registry.js entry), shared(), savePatch(patch),
 * menu(card, x, y, send), saveConfig(key, value) }.
 */
export function mountCompanion(card, env) {
  const runs = card && !card.error && card.src && card.where !== "desktop";
  if (!runs) return unmount();
  if (cur && cur.card.src === card.src && cur.card.pluginVersion === card.pluginVersion) {
    // Its options changed (Settings › Companion, host.companion.save): the page reads them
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

/** Takes the companion away. */
function unmount() {
  cur?.stop();
  cur = null;
}

/** Whether a companion is drawn over the dashboard: only then do the cards' pages say where the pointer is (context.companion). */
export const companionOn = () => !!cur;

/** Sends event `name` (EVENTS) from widget plugin `from` to the companion. */
export function companionEvent(name, from = null) {
  if (cur?.ready && EVENTS.has(name)) cur.post({ event: "hostEvent", data: { name, from } });
}

/** The app's theme changed: the companion and the assistant hear it. */
export function themeCompanion() {
  cur?.session.tellTheme();
  themeAssistant();
}

/** Loads the companion's page again (a new version of its package, the data folder moved). */
export function reloadCompanion(plugin = null) {
  if (cur && (plugin == null || cur.card.plugin === plugin)) cur.reload();
  reloadAssistant(plugin);
}

const cfgOf = (card) => ({ id: card.id, plugin: card.plugin, title: card.title, style: {}, pluginVersion: card.pluginVersion, actions: card.actions || {} });

function start(card, env) {
  const win = document.getElementById("win");
  const frame = h("iframe", { sandbox: "allow-scripts allow-forms", src: card.src, title: card.title || t("Companion"), referrerpolicy: "no-referrer", allowtransparency: "true" });
  const stage = h("div", { class: "cstage", "aria-label": card.title || t("Companion") }, frame);
  const s = {
    card, env,
    // What it calls as: the widget of the registry's entry, with its frame id as it is now.
    cw: { id: card.id, cfg: cfgOf(card), get frame() { return session.frame; } },
    get ready() { return session.ready; },
  };
  let seq = 0;
  let through = true;
  /** The page's hit areas, in stage px (host.companion.hit), for a companion without "cursor". */
  let rects = [];
  const letThrough = (on) => {
    through = on;
    frame.style.pointerEvents = on ? "none" : "auto";
  };
  letThrough(true);
  const box = () => stage.getBoundingClientRect();
  // Its frame (frame-session.js). In the registry, the package's pushes, its calls and the
  // watchdog reach it as a widget's do. A companion that stops answering is taken off the
  // dashboard (it lies over every card: emptied, presses go through), until it is loaded again.
  const session = frameSession({
    kind: "companion",
    instance: () => card.id,
    apiVersion: () => card.apiVersion,
    boot: env.invoke ? { instance: card.id, invoke: env.invoke } : null,
    send: (wire) => frame.contentWindow?.postMessage(wire, "*"),
    load: (src) => (frame.src = src),
    src: (n) => `${card.src}${card.src.includes("?") ? "&" : "?"}v=${n}`,
    theme: () => env.vars(),
    context: () => {
      const r = box();
      return { mode: "companion", fixed: true, px: [Math.round(r.width), Math.round(r.height)], visible: windowSeen(), itemMenu: false };
    },
    onReload: () => letThrough(true),
    onUnload: () => letThrough(true),
    entry: {
      w: s.cw,
      win: () => frame.contentWindow,
      seen: () => windowSeen(),
      el: () => null,
      answer: (m, reply) => env.answer(session.entry, m, reply),
    },
  });
  const { post } = session;
  s.post = post;
  s.session = session;

  function onMessage(e) {
    const m = e.data;
    if (!m || m.glyx !== 1) return;
    if (m.type === "pointer" && e.source !== frame.contentWindow) return cardPointer(e.source, Number(m.x), Number(m.y));
    // Of a page on its way out (taken away, or loading again), only its calls are answered.
    if (e.source !== frame.contentWindow || !session.takes(m)) return;
    switch (m.type) {
      case "ready":
        session.hello(m);
        return;
      case "rects":
        rects = Array.isArray(m.rects) ? m.rects.slice(0, 32).map((r) => ({ x: +r.x, y: +r.y, w: +r.w, h: +r.h })) : [];
        return;
      case "hit":
        // Only the latest probe's answer counts; "leave" (no seq) always does.
        if (m.seq == null || m.seq === seq) letThrough(!m.hit);
        return;
      case "menu":
        env.menu?.(s.card, Number(m.x) + box().left, Number(m.y) + box().top, (id, value) => post({ event: "action", data: { id, value } }));
        return;
      case "stale":
        s.reload();
        return;
    }
    if (typeof m.id !== "number" || typeof m.method !== "string") return;
    // To the page that asked: one loaded since numbers its calls from 1 again (frame-session.js replier).
    const reply = session.replier();
    if (m.method === "shared") {
      // Only with the permission, and only what the user allowed (Settings › Companion).
      const denied = { code: "PERMISSION_DENIED", message: "This companion may not read widgets (no share permission)" };
      return reply(card.share ? { id: m.id, ok: true, result: env.shared() } : { id: m.id, ok: false, error: denied });
    }
    if (m.method === "config.patch") {
      const failed = (err) => reply({ id: m.id, ok: false, error: { code: err?.code || "NOT_SAVED", message: err?.message || String(err) } });
      // One change of its options at a time, in the order asked, as a widget's (frame-calls.js).
      return inTurn(`options:${card.id}`, () => env.savePatch(m.args?.patch || {})).then(() => reply({ id: m.id, ok: true, result: null }), failed);
    }
    session.common(m);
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
    if (x < 0 || y < 0 || x > r.width || y > r.height || !s.ready) return;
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
      post({ event: "probe", data: { x: px, y: py, seq: ++seq } });
    });
  }
  const onResize = () => session.tellContext();

  s.reload = () => session.reload();
  // Off the dashboard at once; its frame a moment later, once its page heard nobody sees it and
  // its last calls were answered (frame-session.js close).
  s.stop = () => {
    document.removeEventListener("pointermove", onMove, true);
    removeEventListener("resize", onResize);
    stage.hidden = true;
    session.close(() => {
      removeEventListener("message", onMessage);
      stage.remove();
    });
  };
  addEventListener("message", onMessage);
  document.addEventListener("pointermove", onMove, true);
  addEventListener("resize", onResize);
  // Over the dashboard and its cards, under the title bar, panels and dialogs.
  win.append(stage);
  stage.style.top = `${document.querySelector(".titlebar").getBoundingClientRect().bottom - win.getBoundingClientRect().top}px`;
  return s;
}

/**
 * The dashboard's side of the companion, for main.js: `env` for mountCompanion, `share(id, lines,
 * own, texts)` for what a widget or an app's own instance shares (host.share, own; else its
 * glance, which never replaces its own; `texts` only from an app that may share them, share.js).
 * `deps`: { invoke, edit (config.js), settingsEnv(), openSettings(page), vars(),
 * answer(cw, msg, reply, frame), layout(), text, patchConfig(config, patch) }.
 */
export function companionHost(deps) {
  /** What widgets and apps share for an assistant, in memory only (share.js). */
  const store = shareStore();
  const share = (id, lines, own, texts = null) => store.set(id, lines, own, texts);
  const env = {
    vars: deps.vars,
    invoke: deps.invoke,
    answer: deps.answer,
    // Only the widgets and apps the user allowed in Settings › Companion, as they are now.
    shared: () => store.list(deps.layout(), "companion"),
    savePatch: savePatchOf("companion", "@companion"),
    menu: (card, x, y, send) => menu(card, x, y, send),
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
   * Its own options (host.config.patch, host.companion.save) for the slot `key` of glyx.yml and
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

  /** Its right-click menu: its actions, then Hide and Settings. */
  function menu(card, x, y, send) {
    const item = (label, fn) => h("button", { type: "button", role: "menuitem", onclick: () => { close(); fn(); } }, label);
    const acts = Object.entries(card.actions || {}).filter(([, a]) => a && (a.kind === "button" || a.kind === "toggle"));
    const box = h("div", { class: "cmenu", role: "menu" },
      ...acts.map(([id, a]) => item(`${a.icon ? `${a.icon} ` : ""}${deps.text(a.label) || id}`, () => send(id))),
      acts.length ? h("hr") : "",
      item(t("Hide the companion"), () => deps.edit(deps.settingsEnv(), (s) => (s.config?.companion ? [{ op: "set", path: "/companion/hidden", value: true }] : []))),
      item(t("Companion settings…"), () => deps.openSettings("companion")));
    document.getElementById("win").append(box);
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
    box.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
    // As the window's other menus: the one open before closes, and this one's listeners go with it.
    const close = holdMenu(box, () => box.remove());
  }

  // The companion and the assistant of `layout` (layout_get), each in its place.
  const mount = (layout) => (mountCompanion(layout?.companion, env), mountAssistant(layout?.assistant, assistantEnv));
  // A hidden frame's share or glance (share.js fromFrame); drop: an app's own frame went.
  return { env, mount, share, fromFrame: store.fromFrame, drop: store.drop };
}
