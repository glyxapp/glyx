// What a card's page measured of itself (glyx-sdk.js measure: the event "measure", answered with
// "measured"), for a layout that sizes widgets by their content: Smart layout, a page that fits
// the screen, Edit layout (docs/ui/free-grid-layout.md). Each question has a number of its own
// and is answered only by the card it was put to; an answer that does not come in time, or is not
// a profile, settles it as null, so a layout waiting on it never hangs. Pure of the DOM
// (test/shell/measure.test.mjs).

/** A count or a height: a number not below 0. */
const num = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0;
/** A list of the profile, which an older page may leave out (none). */
const listOf = (x) => (x == null ? [] : Array.isArray(x) ? x : null);

/**
 * A page's profile, one entry per width of `cells` ({ height, compact, shortPx, lists, parts }
 * in px, glyx-sdk.js measure), in rows of the grid: `rows(px)` for a frame px tall, `short(px)`
 * for the frame height its short layout starts at, `step` the px of a row with its gap. Null
 * when it is not one: another length, a height that is no number, a list or part without its own.
 */
export function profileRows(profile, cells, { rows, short, step }) {
  if (!Array.isArray(profile) || profile.length !== cells.length) return null;
  const out = [];
  for (const [i, p] of profile.entries()) {
    const lists = listOf(p?.lists);
    const parts = listOf(p?.parts);
    if (!p || !num(p.height) || !lists || !parts) return null;
    if (!lists.every((l) => num(l?.items) && num(l.height)) || !parts.every((pt) => Number.isFinite(pt?.keep) && num(pt.height))) return null;
    out.push({
      cells: cells[i],
      rows: rows(p.height),
      compact: num(p.compact) && p.compact ? rows(p.compact) : null,
      short: num(p.shortPx) && p.shortPx ? short(p.shortPx) : null,
      lists: lists.map((l) => ({ items: l.items, rowsEach: l.height / step })),
      parts: parts.map((pt) => ({ part: typeof pt.part === "string" ? pt.part : null, keep: pt.keep, rows: pt.height / step })),
    });
  }
  return out;
}

/** The questions put to cards' pages, waiting for their answer. Returns { ask(w, send, take, ms), heard(w, m) }. */
export function measureRequests() {
  /** seq -> { w, settle(profile) } */
  const waiting = new Map();
  let seq = 0;
  return {
    /**
     * Puts a question to card `w`: `send(seq)` posts it. Resolves with `take(profile)` of its
     * answer, or null when none comes in `ms`, or `take` finds none in it (or throws).
     */
    ask(w, send, take, ms = 2000) {
      const n = ++seq;
      return new Promise((resolve) => {
        const done = (value) => (clearTimeout(timer), waiting.delete(n), resolve(value));
        const timer = setTimeout(() => done(null), ms);
        waiting.set(n, {
          w,
          settle: (profile) => {
            let value = null;
            try {
              value = take(profile) ?? null;
            } finally {
              done(value);
            }
          },
        });
        send(n);
      });
    },
    /**
     * Answer `m` ({ seq, profile }) of card `w`'s page: only the card asked settles its question;
     * another card's page, which could guess the number, is not heard.
     */
    heard(w, m) {
      const q = waiting.get(m?.seq);
      if (!q || q.w !== w) return;
      try {
        q.settle(m.profile);
      } catch {}
    },
  };
}
