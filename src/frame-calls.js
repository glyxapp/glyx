// The calls of plugin pages the shell answers (main.js used to, for each kind of frame): its own
// (toast, confirm), the player's (video.js), and every other one through the host (plugin_call),
// with what the shell does around it: ask the user before a link opens or another package's
// command runs when no click or key in a page someone sees led to it, save a widget's own option
// edit (config.patch), and tell the plugin's other pages a shared storage key changed.
//
// A page's questions are the host's dialog, which names the widget; a page may have one waiting at
// a time (BUSY), ask at most ASK_PER_MIN times a minute and toast as often (RATE_LIMITED,
// ask-limits.js), and a hidden frame, which nobody sees, may not ask at all (NO_GESTURE). A live
// preview (lab.js previewCard) does none of what acts outside its page (previewRefusal). Pure of
// the DOM: the dialogs come in `deps` (test/shell/frame-calls.test.mjs).

import { glanceArgs } from "./facet.js";
import { inOrder, inTurn } from "./frames.js";
import { tell } from "./frame-registry.js";
import { ASK_PER_MIN, askLimits } from "./ask-limits.js";
import { clean, pinAsk, withPins } from "./pin.js";
import { t } from "./i18n.js";

// Calls only from a click or key in a page someone sees: a file picker, a file opened, a sweep of
// the network, a pairing, a permission or receiving asked for (docs/lan-drop.md §6.7, DESIGN.md §4.3).
const ON_CLICK = new Set([
  "lan.pickAndSend", "lan.open", "lan.rescan", "lan.pair", "lan.unpair", "lan.share", "lan.askReceive", "lan.stopReceiving",
  "permissions.request", "git.addRepo", "git.openWith",
]);

export { ASK_PER_MIN };

/**
 * Calls a live preview refuses (lab.js previewCard: Add widget, the size tiles, the Widget lab):
 * its page runs as a lab instance, out of reach of the questions and limits answer() keeps for
 * the dashboard's pages, so a plugin only browsed in the picker could open links with no question.
 * A preview shows the widget; it opens no link, runs no other package's command and places no card.
 */
const PREVIEW_REFUSES = new Set(["openUrl", "commands.run", "card.add"]);

/** The error a live preview answers call `method` with, or null for a call it makes as usual. */
export function previewRefusal(method) {
  return PREVIEW_REFUSES.has(method) ? { code: "UNSUPPORTED", message: "A preview does not open links, run commands or add cards" } : null;
}

/**
 * `deps`: { invoke, ask(message, actions), askPin(app, need), toast(text, action), videoCall(w, method, args, from),
 * saveOptions(w, patch) (resolves true when saved), afterCall(w, m, result, hidden) (extensions.js),
 * now() }. Returns { answer(f, m, reply), confirmFor(w, text, ok), confirmOnce(w, text, ok),
 * patchOption(w, key, value) }.
 */
export function callAnswerer(deps) {
  const limits = askLimits(deps.now);

  /** A widget's question in the host's dialog, which names the widget; true for yes. */
  async function confirmFor(w, text, ok = "OK") {
    return (await deps.ask(`${w.cfg.title}: ${String(text).slice(0, 300)}`, [[String(ok ?? "").slice(0, 24) || "OK", "primary", true], [t("Cancel"), "", false]])) === true;
  }

  /** As confirmFor, one at a time per widget: BUSY while another of its questions waits. */
  const confirmOnce = (w, text, ok) => limits.once(w.id, () => confirmFor(w, text, ok));

  const limited = (what, w) => limits.limited(what, w.id);

  /**
   * The host's check of a change to widget `w`'s options (`check`, a config.patch call) and its
   * save, in one turn per widget with every other change of its options, in the order they were
   * asked: a page's host.config.patch and its host.actions.choose (patchOption) alike. Resolves
   * true when saved.
   */
  const optionsInTurn = (w, check) => inTurn(`options:${w.id}`, async () => {
    const patch = await check();
    // All of it kept on this computer only (the host saved it there, device_options.rs): nothing for glyx.yml.
    return patch && typeof patch === "object" && !Object.keys(patch).length ? true : deps.saveOptions(w, patch);
  });

  /** host.actions.choose of an option (actions.js `patchOption`): checked and saved as config.patch is. */
  const patchOption = (w, key, value) =>
    optionsInTurn(w, () => deps.invoke("plugin_call", { instanceId: w.id, method: "config.patch", args: { patch: { [key]: value } }, frame: w.frame }));

  /**
   * Answers call `m` of frame `f` (frame-registry.js) with `reply`. `f.seen()` says whether anyone
   * sees its page: a link from a page nobody sees (a hidden frame, a parked card, a screen behind
   * the dashboard or minimized) is asked about whatever its `gesture` says, and so is another
   * package's command, which the pet never runs without asking either.
   */
  async function answer(f, m, reply) {
    const w = f.w;
    // video.js and extensions.js speak of a card, a panel (a screen is one), a hidden frame or the pet.
    const from = f.kind === "screen" ? "panel" : f.kind;
    try {
      const a = m.args ?? {};
      if (m.method === "toast") {
        limited("toast", w);
        return reply({ id: m.id, ok: true, result: await deps.toast(String(a.text ?? "").slice(0, 200), a.action ? String(a.action).slice(0, 24) : null) });
      }
      if (m.method === "confirm") {
        if (f.kind === "headless") throw { code: "NO_GESTURE", message: "A page nobody sees cannot ask the user" };
        limited("confirm", w);
        return reply({ id: m.id, ok: true, result: await confirmOnce(w, a.text ?? "", a.ok) });
      }
      if (m.method.startsWith("video.")) return reply({ id: m.id, ok: true, result: await deps.videoCall(w, m.method, a, from) });
      const seen = f.seen();
      // A link opens from a click or key in a page someone sees, as the SDK says (this window's
      // activation tells nothing of a frame's); else the user is asked. A guard, not a wall: a page could lie.
      if (m.method === "openUrl" && (a.gesture === false || !seen)) {
        limited("confirm", w);
        if (!(await confirmOnce(w, t("Open {url} in your browser?", { url: String(a.url ?? "").slice(0, 300) }), t("Open")))) throw { code: "CANCELLED", message: "The user chose not to open it" };
      }
      // Never on their own (ON_CLICK).
      if (ON_CLICK.has(m.method) && (a.gesture === false || !seen || f.kind === "headless")) {
        throw { code: "NO_GESTURE", message: "Only from a click in a page the user sees" };
      }
      // Glyx's PIN is the shell's to ask (pin.js): none of the page's goes on, and one it needs is asked here.
      m = clean(m);
      const need = pinAsk(m);
      if (need) {
        if (f.kind === "headless") throw { code: "NO_GESTURE", message: "A page nobody sees cannot ask the user" };
        const got = await limits.once(w.id, () => deps.askPin(w.cfg.title, need));
        if (!got) throw { code: "CANCELLED", message: "The PIN was not given" };
        m = withPins(m, got);
      }
      const frame = f.frame();
      // A glance's emoji in the skin's material (facet.js), for the tray and the pills.
      if (m.method === "label.set" && m.args?.emoji) m = { ...m, args: await glanceArgs(m.args) };
      const send = () => deps.invoke("plugin_call", { instanceId: w.id, method: m.method, args: m.args ?? null, frame });
      let result;
      // The host checks the change (quick options, schema, list ops); it is saved like Settings
      // saves, on glyx.yml as it is now (a widget's own small edits, docs/widget-data.md §6.2).
      // One change of a widget at a time, its check and its save, in the order they were asked,
      // whichever of its pages asked: a save alone is only tried again on the file as another
      // left it (config.js edit), so two sent together both landed, but in the order their saves
      // happened to go, and the first one sent could have the last word on an option.
      if (m.method === "config.patch") {
        // Not saved because the user said Cancel, or an error the shell already showed: not
        // CONFLICT, which says only that the list moved (patchConfig), so the widget does not retry.
        if (!(await optionsInTurn(w, send))) throw { code: "NOT_SAVED", message: "The options were not saved" };
        result = null;
      } else result = await inOrder(frame, m.method, send);
      // Shell work the host's check opens (extensions.js): another package's command, confirmed and
      // run; a card placed. A page nobody sees has no real click or key, whatever its `gesture`
      // says, and the pet runs no command without asking.
      result = await deps.afterCall(w, m, result, !seen || (f.kind === "pet" && m.method === "commands.run"));
      reply({ id: m.id, ok: true, result });
      // A shared key changed: every other page of the plugin hears of it (host.storage.onChange),
      // so two To-do widgets on one list stay in step, a card sees what its own panel marked, and
      // a parked card is up to date when it comes back.
      if ((m.method === "storage.set" || m.method === "storage.delete") && a.scope !== "widget") {
        tell(w.cfg.plugin, { event: "storage", data: { key: String(a.key) } }, { except: f });
      }
    } catch (err) {
      const error = err && typeof err === "object" ? err : { code: "INTERNAL", message: String(err) };
      reply({ id: m.id, ok: false, error });
    }
  }

  return { answer, confirmFor, confirmOnce, patchOption };
}
