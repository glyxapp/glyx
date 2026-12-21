// Which calls of a mini app's screen in a window of its own (screen-window.js) that window makes
// itself, and how. It calls plugin_call as the widget it is the screen of, from that widget's
// panel frame (screen.rs binds the window to them, bridge.rs checks every call), so an answer
// does not wait for the main window, which may be busy or throttled in the tray. Its dialogs
// (toast, confirm, openUrl's gesture check) it draws itself (dialog), where the user is. What
// needs the shell goes to the main window as before (screen.js -> main.js answer()): the player
// (video.*), a glyx.yml save (config.patch), opening a link, or the plugin's other frames to tell
// (storage of the plugin, not the widget's own). A list of the direct ones, not of the others, so
// a method answer() learns later goes to the main window.

import { inOrder, isWrite } from "./frames.js";
import { askLimits } from "./ask-limits.js";
import { pinAsk, withPins } from "./pin.js";
import { t } from "./i18n.js";

/** Messages of the frame that are not calls (screen.js onFrame handles them). */
const TYPES = new Set(["ready", "status", "openPanel", "closePanel", "openApp", "stale"]);
/** Calls answer() passes to plugin_call as they are. */
const DIRECT = new Set([
  "config", "config.secrets", "fetch", "storage.get",
  "state.load", "state.get", "state.set", "state.patch", "state.ops", "state.cas", "state.delete",
  "state.dates", "state.keys", "state.legacy", "state.merge",
  "source.peek", "source.claim", "source.put", "source.fail", "source.leave",
  "cache.get", "cache.set", "system", "media", "media.command", "keys",
  "aiUsage", "aiUsage.signIn", "aiUsage.renew", "aiUsage.setup",
  "alarm.set", "alarm.cancel", "label.set", "label.clear", "packs.list", "packs.read",
  "clipboard.write", "notify", "log",
  "otp.codes", "otp.add", "otp.rename", "otp.remove", "otp.reorder", "otp.scan",
  "lock.status", "lock.unlock", "lock.reveal", "lock.lock", "lock.guard", "lock.setup",
  "lan.status", "lan.peers", "lan.transfers", "lan.preview", "lan.cancel", "lan.wait", "lan.send", "lan.inbox", "lan.shareStatus", "lan.shareStop", "lan.stage", "lan.stageChunk", "lan.sendStaged",
  "netinfo.status", "netinfo.history", "netinfo.setup", "netinfo.ports", "netinfo.kill", "netinfo.devices", "netinfo.speedtest",
  // Not git.addRepo: Windows' folder picker opens only from a click, which the main window checks.
  "git.repos", "git.removeRepo", "git.status", "git.diff", "git.stage", "git.unstage", "git.discard", "git.apply", "git.commit", "git.branches", "git.checkout", "git.branch", "git.act", "git.sync", "git.log", "git.show", "git.compare",
  "git.tree", "git.file", "git.blame", "git.summary", "git.authors", "git.branchStats", "git.write", "git.ignore", "git.stash", "git.open",
]);

/** Whether the window makes frame message `m` itself; else it goes to the main window. */
export function direct(m) {
  if (!m || m.glyx !== 1 || TYPES.has(m.type) || typeof m.id !== "number" || typeof m.method !== "string") return false;
  // The widget's own storage is told to nobody else; the plugin's is, by the main window.
  if (m.method === "storage.set" || m.method === "storage.delete") return m.args?.scope === "widget";
  return DIRECT.has(m.method);
}

/** The frame's state calls and queued writes not answered yet (call), which drain waits for. */
const pending = new Set();

/**
 * Makes call `m` as `bound` ({ instance, frame }: main's, from its "load") with `invoke`, and gives
 * the reply for the frame, as main.js answer() does. Its writes (frames.js isWrite: states, the
 * widget's own storage, the cache) go through this window's inOrder queue, the only one for the
 * frame, since the main window makes none of these calls.
 */
export function call(m, bound, invoke) {
  const p = answer(m, bound, invoke);
  if (m.method.startsWith("state.") || isWrite(m.method)) {
    pending.add(p);
    p.finally(() => pending.delete(p));
  }
  // A reply can set off the frame's next call (a write the SDK held back): settle counts it.
  p.finally(heard);
  return p;
}

/**
 * Resolves once the frame's state calls and queued writes made so far, and those made while it
 * waits, are answered: the window is closing (screen.rs close_after_drain) or Glyx is going
 * (settle.rs), and a write still queued behind another would die with it. Only these: the queued
 * ones are invoked when those before them are answered, while any other call left for the host
 * when it was made and ends there without the window.
 */
export async function drain() {
  while (pending.size) await Promise.allSettled([...pending]);
}

/** How long the frame and this window say nothing before a closing window counts it done (settle). */
export const QUIET = 150;
let lastHeard = 0;
/** The frame sent this window a message (screen-window.js calls it for each), or had a reply (call). */
export const heard = () => void (lastHeard = Date.now());

/**
 * Resolves once the frame has said and heard nothing for `quiet` ms and its state calls are answered. On
 * its way out the frame saves what it held back (a note's last keys, before its debounce), told
 * it is unseen (screen-window.js, screen.rs), in messages not here yet when the window closes; and
 * a write the SDK queued behind earlier ones leaves the frame only once their replies reach it.
 * drain alone would miss both. screen.rs's DRAIN bounds the whole wait.
 */
export async function settle(quiet = QUIET, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  heard();
  for (;;) {
    await drain();
    const left = quiet - (Date.now() - lastHeard);
    if (left <= 0 && !pending.size) return;
    await sleep(Math.max(left, 1));
  }
}

/** Whether frame message `m` asks the user something the window draws itself (dialog). */
export function asks(m) {
  if (!m || m.glyx !== 1 || TYPES.has(m.type) || typeof m.id !== "number") return false;
  return m.method === "toast" || m.method === "confirm" || !!pinAsk(m) || ((m.method === "openUrl" || m.method === "commands.run") && m.args?.gesture === false);
}

/** The window's app is one widget: its questions and toasts are counted under one key. */
const windowLimits = askLimits();

/**
 * The frame's dialogs, drawn in this window, where the user is: the main window, which draws them
 * for a card, is often behind it or in the tray, and host.confirm waits with no time limit. `ui`:
 * { toast(text, action), confirm(text, ok) }, each resolving with the choice. A link opened with no
 * gesture is asked about here, then goes to the main window (screen.rs leaves openUrl to it) as
 * one the user said yes to; so does another package's command (commands.run), named by its ids,
 * as this window knows no package's names. The main window's rules hold here too (ask-limits.js,
 * `limits`): one question at a time (BUSY), at most ASK_PER_MIN questions and as many toasts a
 * minute (RATE_LIMITED). Glyx's PIN (pin.js) is asked here too, with `ui.pin(need)`, and the call
 * goes on with it ({ call }). Returns the reply for the frame, a message for the main window
 * ({ up }), the call to make ({ call }), or null when `m` is not one of these.
 */
export async function dialog(m, ui, limits = windowLimits) {
  if (!asks(m)) return null;
  const a = m.args ?? {};
  try {
    if (m.method === "toast") {
      limits.limited("toast", "app");
      return { glyx: 1, id: m.id, ok: true, result: await ui.toast(String(a.text ?? "").slice(0, 200), a.action ? String(a.action).slice(0, 24) : null) };
    }
    limits.limited("confirm", "app");
    const need = pinAsk(m);
    if (need) {
      const got = await limits.once("app", () => ui.pin(need));
      return got ? { call: withPins(m, got) } : { glyx: 1, id: m.id, ok: false, error: { code: "CANCELLED", message: "The PIN was not given" } };
    }
    if (m.method === "confirm") return { glyx: 1, id: m.id, ok: true, result: (await limits.once("app", () => ui.confirm(String(a.text ?? "").slice(0, 300), String(a.ok ?? "").slice(0, 24) || t("OK")))) === true };
    const text = String(a.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const yes = await limits.once("app", () => (m.method === "openUrl"
      ? ui.confirm(t("Open {url} in your browser?", { url: String(a.url ?? "").slice(0, 300) }), t("Open"))
      : ui.confirm(t("Run {plugin} › {id} with \"{text}\"?", { plugin: String(a.plugin ?? "").slice(0, 64), id: String(a.id ?? "").slice(0, 32), text }), t("Run"))));
    if (yes !== true) return { glyx: 1, id: m.id, ok: false, error: { code: "CANCELLED", message: `The user chose not to ${m.method === "openUrl" ? "open" : "run"} it` } };
    return { up: { ...m, args: { ...a, gesture: true } } };
  } catch (err) {
    return { glyx: 1, id: m.id, ok: false, error: err && typeof err === "object" ? err : { code: "INTERNAL", message: String(err) } };
  }
}

async function answer(m, bound, invoke) {
  try {
    const result = await inOrder(bound.frame, m.method, () => invoke("plugin_call", { instanceId: bound.instance, method: m.method, args: m.args ?? null, frame: bound.frame }));
    return { glyx: 1, id: m.id, ok: true, result };
  } catch (err) {
    return { glyx: 1, id: m.id, ok: false, error: err && typeof err === "object" ? err : { code: "INTERNAL", message: String(err) } };
  }
}
