// How often a widget's page may ask the user something or show a toast: one question of a widget
// waiting at a time (BUSY), and at most ASK_PER_MIN questions and as many toasts a minute
// (RATE_LIMITED). A page that asks in a loop would otherwise stack dialogs over the app. The main
// window keeps these for its frames (frame-calls.js), a mini app's window of its own for its app
// (screen-calls.js), the same way. Pure of the DOM (test/shell/frame-calls.test.mjs, screen-calls).

/** At most this many questions, and this many toasts, per widget in a minute. */
export const ASK_PER_MIN = 5;

/** `now()`: the time in ms. Returns { limited(what, id), once(id, ask) }, counting per widget id. */
export function askLimits(now = () => Date.now()) {
  /** Widget ids with a question of theirs on screen. */
  const asking = new Set();
  /** `${what}:${id}` -> the times of the last minute. */
  const recent = new Map();
  return {
    /** Counts one `what` ("toast", "confirm") of widget `id`; RATE_LIMITED past ASK_PER_MIN in a minute. */
    limited(what, id) {
      const key = `${what}:${id}`;
      const t = now();
      const list = (recent.get(key) || []).filter((x) => t - x < 60000);
      const over = list.length >= ASK_PER_MIN;
      if (!over) list.push(t);
      recent.set(key, list);
      if (over) throw { code: "RATE_LIMITED", message: `At most ${ASK_PER_MIN} a minute` };
    },
    /** Runs `ask()`, a question of widget `id` on screen, unless another of its questions waits (BUSY). */
    async once(id, ask) {
      if (asking.has(id)) throw { code: "BUSY", message: "Glyx is already asking the user something for this widget" };
      asking.add(id);
      try {
        return await ask();
      } finally {
        asking.delete(id);
      }
    },
  };
}
