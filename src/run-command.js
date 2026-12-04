// Running a package's command (docs/extension-kinds.md §5) in a widget of it: its card when it is
// on the page shown and ready, else a hidden frame started for it (headless.js), a mini app's own
// instance included. The widget answers each run once, `{ type: "commandDone", seq, ok, say, open }`
// (glyx-sdk.js), and only from the frame the command went to. Pure of the DOM, so it is tested
// with a fake window (test/shell/run-command.test.mjs).

import { appCfg, commandTarget } from "./apps.js";
import { t } from "./i18n.js";

/** How long a frame may take to start, then to answer, and is kept after a command, in ms. */
const START_MS = 10000;
const ANSWER_MS = 8000;
const KEEP_MS = 60000;
/** How long another package's command (host.commands.run) may take to answer, in ms. */
const RUN_MS = 15000;

/**
 * `deps`: { byId, headless (the main.js maps), layout(), post(w, msg), syncHeadless(), win (what
 * hears the frames' messages: window), uuid(), confirm(w, text, ok) (frame-calls.js), invoke, windowSeen() }; a test
 * may shorten `startMs`, `answerMs`, `runMs` and `keepMs`. Returns { runCommand, runFor, headlessExtra }.
 */
export function commandRunner(deps) {
  /** Widgets run in a hidden frame for a command a moment ago (headlessExtra), by id. */
  const forCommand = new Map();
  /** Runs waiting for their answer: seq -> { win (the frame's window), resolve, timer }. */
  const pending = new Map();
  const uuid = deps.uuid || (() => crypto.randomUUID());
  const { startMs = START_MS, answerMs = ANSWER_MS, runMs = RUN_MS, keepMs = KEEP_MS } = deps;
  /** Callers (instance ids) with a question of theirs on screen: one at a time each. */
  const asking = new Set();

  deps.win.addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.glyx !== 1 || m.type !== "commandDone") return;
    const p = pending.get(m.seq);
    // Another frame cannot answer for the one the command went to.
    if (!p || e.source !== p.win) return;
    pending.delete(m.seq);
    clearTimeout(p.timer);
    p.resolve({ ok: m.ok === true, say: typeof m.say === "string" ? m.say.slice(0, 160) : "", open: m.open === true });
  });

  /**
   * Runs command `cmd` of widget `id`'s package with `text`. Resolves to `{ ok, say, open }` as the
   * widget answered; `{ ok: false, say, started: false }` when no frame came up, `{ ok: false, say,
   * late: true }` when it did not answer in time (it may still have done it; `wait` ms, default 8 s).
   * A hidden frame started for it is kept a minute from the last command, then let go.
   */
  async function runCommand(id, cmd, text, wait = answerMs) {
    const name = appCfg(deps.layout(), id)?.title || t("Its widget");
    const ready = () => [deps.byId.get(id), deps.headless.get(id)].find((w) => w?.ready);
    // The minute counts from the last command, not the first: a frame started for an earlier
    // one is not let go while a new one is being handled.
    const keep = () => {
      clearTimeout(forCommand.get(id));
      forCommand.set(id, setTimeout(() => {
        forCommand.delete(id);
        deps.syncHeadless();
      }, keepMs));
    };
    let w = ready();
    if (w) {
      if (forCommand.has(id)) keep();
    } else {
      clearTimeout(forCommand.get(id));
      forCommand.set(id, 0);
      deps.syncHeadless();
      for (let i = 0; i < startMs / 100 && !ready(); i++) await new Promise((r) => setTimeout(r, 100));
      w = ready();
      if (!w) {
        // No frame came up (all the hidden ones taken, or the page failed).
        clearTimeout(forCommand.get(id));
        forCommand.delete(id);
        deps.syncHeadless();
        return { ok: false, say: t("{name} did not start, so the command did not run. Try again in a moment.", { name }), started: false };
      }
      keep();
    }
    const seq = uuid();
    const win = w.iframe?.contentWindow;
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(seq);
        resolve({ ok: false, say: t("{name} did not answer in time; it may still have done it.", { name }), late: true });
      }, wait);
      pending.set(seq, { win, resolve, timer });
    });
    deps.post(w, { event: "command", data: { id: cmd, text, seq } });
    return answer;
  }

  /**
   * host.commands.run of widget `w` (`args` as it called) once the host checked it (perm.rs
   * check_command: `r` is { plugin, id, text, name, label }): asked of the user when no click or
   * key in the page led to it, or when it came from a frame nobody sees (`hidden`: a service, an
   * app's own instance or a card run off its page, which cannot have a real click whatever it
   * says), with Glyx brought up first when nobody sees it so the question is seen; then run where
   * the palette would run it (apps.js commandTarget). A caller has one question on screen at a time:
   * another call meanwhile is refused (BUSY), so a page cannot stack dialogs or keep bringing Glyx up.
   * Resolves { name, title } (the widget that ran it), with `sent: true` when it did not answer in
   * time; throws CANCELLED, NO_CARD, BLOCKED, NOT_RUN or FAILED (the target's say). The caller
   * learns nothing else of the target: `open` and what it said on success stay here.
   */
  async function runFor(w, args, r, hidden = false) {
    const { name, label } = r;
    if (args?.gesture === false || hidden) {
      if (asking.has(w.id)) throw { code: "BUSY", message: "Glyx is already asking the user about a command of this widget" };
      asking.add(w.id);
      try {
        if (hidden && !deps.windowSeen?.()) await Promise.resolve(deps.invoke?.("window_action", { action: "show" })).catch(() => {});
        if (!(await deps.confirm(w, t("Run {name} › {label} with \"{text}\"?", { name, label, text: r.text }), t("Run")))) throw { code: "CANCELLED", message: "The user chose not to run it" };
      } finally {
        asking.delete(w.id);
      }
    }
    const target = commandTarget(deps.layout(), r.plugin);
    if (!target) throw { code: "NO_CARD", message: `${name} has no widget on your pages to run it: add one first` };
    if (target.error) throw { code: "BLOCKED", message: `${name} cannot run it: ${target.error}` };
    const title = appCfg(deps.layout(), target.id)?.title || name;
    const done = await runCommand(target.id, r.id, r.text, runMs);
    if (done.late) return { name, title, sent: true };
    if (done.started === false) throw { code: "NOT_RUN", message: done.say };
    if (!done.ok) throw { code: "FAILED", message: (done.say || `${name} did not do it`).slice(0, 200) };
    return { name, title };
  }

  return { runCommand, runFor, headlessExtra: () => [...forCommand.keys()] };
}
