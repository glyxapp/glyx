// The assistant (docs/assistant.md): a package of class "assistant", apart from the companion. Its
// page runs in a drawer on the right, opened by the title bar's ✦, Ctrl+J or the palette, and
// calls as the instance "@assistant" (state.rs build_assistant), with the permissions of its
// manifest and no other. Its frame loads at the first open and stays until Glyx quits (closing
// the drawer hides it), so a chat is still there when it opens again; never opened, it costs none.
//
// The SDK is the companion's: the page reads what the user allowed with host.companion.shared()
// and saves its own options with host.companion.save(), answered here for "@assistant".

import { h } from "./dom.js";
import { frameSession } from "./frame-session.js";
import { windowSeen } from "./frame-registry.js";
import { inTurn } from "./frames.js";
import { t } from "./i18n.js";

let cur = null;
let card = null;
let env = null;

const $ = (id) => document.getElementById(id);

/**
 * The assistant of the layout (layout_get's `assistant`, bridge.rs slot_card), or null: shows the
 * title bar's ✦ while there is one, and loads its page again when its page, version or options
 * changed. `e`: { vars(), invoke, answer(f, msg, reply), shared(), savePatch(patch), openSettings() }.
 */
export function mountAssistant(next, e) {
  env = e;
  card = next || null;
  const btn = $("btnAssistant");
  if (btn) btn.hidden = !card;
  if (!card) return stop();
  if (!cur) return;
  if (cur.card.src !== card.src || cur.card.pluginVersion !== card.pluginVersion || cur.card.error !== card.error) {
    const open = cur.isOpen();
    stop();
    if (open) toggleAssistant(true);
    return;
  }
  const changed = cur.card.configRev !== card.configRev;
  cur.card = card;
  if (changed && cur.ready) cur.post({ event: "refresh", data: "config" });
}

/** Opens the drawer (`open` true), closes it (false), or turns it over (undefined). */
export function toggleAssistant(open) {
  if (!card) return;
  const now = !!cur?.isOpen();
  const want = open ?? !now;
  if (want === now) return cur?.focus();
  if (!want) return cur.hide();
  cur ??= start(card);
  cur.show();
}

/** The app's theme changed. */
export function themeAssistant() {
  cur?.session?.tellTheme();
}

/** Loads the assistant's page again (a new version of its package, the data folder moved). */
export function reloadAssistant(plugin = null) {
  if (cur?.session && (plugin == null || cur.card.plugin === plugin)) cur.session.reload();
}

/** Whether the drawer is open (the palette and Esc ask). */
export const assistantOpen = () => !!cur?.isOpen();

function stop() {
  cur?.stop();
  cur = null;
}

function start(c) {
  const win = $("win");
  const btn = $("btnAssistant");
  const close = h("button", { class: "ibtn", title: t("Close (Esc)"), "aria-label": t("Close (Esc)"), onclick: () => s.hide() }, "✕");
  const head = h("header", { class: "wp-head" },
    h("span", { class: "dot" }), h("b", {}, c.title || t("Assistant")),
    h("span", { class: "wp-plugin", title: t("The assistant's package") }, c.plugin), close);
  const drawer = h("section", { class: "adrawer", role: "complementary", "aria-label": c.title || t("Assistant"), hidden: true }, head);
  const s = { card: c, isOpen: () => !drawer.hidden, get ready() { return !!session?.ready; } };
  let session = null;

  // One that does not run (a bad option, not installed): why, and the way to Settings.
  if (c.error || !c.src) {
    drawer.dataset.status = "error";
    drawer.append(h("div", { class: "a-why" },
      h("p", {}, c.error || t("The assistant does not run.")),
      h("button", { class: "btn small", onclick: () => (s.hide(), env?.openSettings?.()) }, t("Assistant settings…"))));
  } else {
    const frame = h("iframe", { sandbox: "allow-scripts allow-forms", src: c.src, title: c.title || t("Assistant"), referrerpolicy: "no-referrer" });
    drawer.append(frame);
    // What it calls as: the widget of the registry's entry, with its frame id as it is now.
    const cw = {
      id: c.id,
      get cfg() { return { id: c.id, plugin: s.card.plugin, title: s.card.title, style: {}, pluginVersion: s.card.pluginVersion, actions: {} }; },
      get frame() { return session.frame; },
    };
    session = frameSession({
      kind: "assistant",
      instance: () => c.id,
      apiVersion: () => s.card.apiVersion,
      boot: env?.invoke ? { instance: c.id, invoke: env.invoke } : null,
      send: (wire) => frame.contentWindow?.postMessage(wire, "*"),
      load: (src) => (frame.src = src),
      src: (n) => `${c.src}${c.src.includes("?") ? "&" : "?"}v=${n}`,
      theme: () => env.vars(),
      context: () => {
        const r = frame.getBoundingClientRect();
        // Seen while the drawer is open and the window is.
        return { mode: "assistant", fixed: true, px: [Math.round(r.width), Math.round(r.height)], visible: s.isOpen() && windowSeen(), itemMenu: false };
      },
      entry: { w: cw, win: () => frame.contentWindow, seen: () => s.isOpen() && windowSeen(), el: () => frame, answer: (m, reply) => env.answer(session.entry, m, reply) },
    });
    s.session = session;
    s.post = session.post;
    const onMessage = (e) => {
      const m = e.data;
      if (e.source !== frame.contentWindow || !m || m.glyx !== 1 || !session.takes(m)) return;
      if (m.type === "ready") return session.hello(m);
      if (m.type === "stale") return session.reload();
      // Esc or Ctrl+J in its page, which keeps the keys (host.closePanel, as a widget's panel).
      if (m.type === "closePanel") return s.hide();
      if (typeof m.id !== "number" || typeof m.method !== "string") return session.common(m);
      const reply = session.replier();
      if (m.method === "shared") {
        // Only with the permission, and only what the user allowed (Settings › Assistant).
        const denied = { code: "PERMISSION_DENIED", message: "This assistant may not read widgets (no share permission)" };
        return reply(s.card.share ? { id: m.id, ok: true, result: env.shared() } : { id: m.id, ok: false, error: denied });
      }
      if (m.method === "config.patch") {
        const failed = (err) => reply({ id: m.id, ok: false, error: { code: err?.code || "NOT_SAVED", message: err?.message || String(err) } });
        return inTurn(`options:${c.id}`, () => env.savePatch(m.args?.patch || {})).then(() => reply({ id: m.id, ok: true, result: null }), failed);
      }
      session.common(m);
    };
    addEventListener("message", onMessage);
    s.unlisten = () => removeEventListener("message", onMessage);
    s.focus = () => frame.focus();
  }
  s.focus ??= () => close.focus();

  s.show = () => {
    drawer.hidden = false;
    btn?.setAttribute("aria-pressed", "true");
    session?.tellContext();
    s.focus();
  };
  s.hide = () => {
    if (drawer.hidden) return;
    drawer.hidden = true;
    btn?.setAttribute("aria-pressed", "false");
    session?.tellContext();
    if (drawer.contains(document.activeElement) || document.activeElement?.tagName === "IFRAME") btn?.focus();
  };
  // Off the window at once; its frame a moment later, once its page heard nobody sees it and its
  // last calls were answered (frame-session.js close).
  s.stop = () => {
    drawer.hidden = true;
    btn?.setAttribute("aria-pressed", "false");
    if (!session) return drawer.remove();
    session.close(() => {
      s.unlisten?.();
      drawer.remove();
    });
  };
  win.append(drawer);
  drawer.style.top = `${document.querySelector(".titlebar").getBoundingClientRect().bottom - win.getBoundingClientRect().top}px`;
  return s;
}

// The title bar's ✦, Ctrl+J, and Esc in the drawer (unless something over it takes the key).
document.getElementById("btnAssistant")?.addEventListener("click", () => toggleAssistant());
addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "j" && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && card) {
    e.preventDefault();
    toggleAssistant();
  } else if (e.key === "Escape" && cur?.isOpen() && !e.defaultPrevented && !document.querySelector(".modal, .scrim, .pl, .appset, .act-menu")) {
    cur.hide();
  }
});
