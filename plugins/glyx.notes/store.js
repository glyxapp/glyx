// What the card (main.js) and the screen (screen.js) share: the words, the notes and the writers
// that save what is typed.
//
// The notes are two states (manifest.state). "note" holds each note's text under its own key,
// note:<id> = { text, at }, the shape 0.1 kept: 0.1's notes are already the texts of notes
// "default", "scratch" and the other names, so nothing is copied and nothing can be lost by the
// move. "notes" is the index, a map id → { title, head, at, made, pin, gone?, snip?, tasks?,
// tags?, sa?, ai? }: title "" means the first line (head) names it, at the last edit, pin the time it
// was pinned (0 when not), ai the time the user let the Assistant read it (share.js; none when
// not), and gone the time it was deleted, while its Undo lasts. snip, tasks
// and tags (0.3) sum the text up for the list, as it was at time sa: a reader trusts them only
// when sa is the entry's at (a 0.2 page that saves the note keeps them, but stale). A map patch sets each entry whole (§4.4),
// so every write of one goes through put(), built from what the page sees at that moment.
//
// One text per key keeps each write small (a note is at most 20000 characters, under the host's
// 1 MB a value; each key is a file of its own, so a save writes that note's file only) and the
// index a few hundred bytes a note; the plugin's 16 MB is the limit, said
// as "storage full" when it is reached. The summaries (snip at most 60 characters, 3 tags) are
// the index's only extra, and none is written once the index passes BIG: room the user's own
// text needs is never taken by them.
const MAX = 20000;
const BIG = 150000;
// A save a moment after the last key, and every 2 s at most while typing goes on, so a long
// stretch of writing is never all unsaved (0.1 waited for a pause that might not come).
const DEBOUNCE = 500;
const MAX_WAIT = 2000;
// A save that failed is tried again by itself while its text waits: 2 s after the first failure,
// 5 s after the second, 15 s after the third, then every 30 s. A refusal that an early try cannot
// lift (the store is full, the value too large, the data folder takes no writes, the page is
// older than the data) is tried every 30 s from the first: room may be made, or the folder come
// back, from another page meanwhile. Any key, blur or Retry tries at once, as before.
const RETRY = [2000, 5000, 15000, 30000];
const SLOW = new Set(["QUOTA_EXCEEDED", "TOO_LARGE", "READ_ONLY", "STALE_CODE"]);
// A note deleted on a screen that closed before its Undo ran out is purged by the next page
// that opens, a minute on.
const SWEEP_MS = 60000;

// The words (STR, T, num) are strings.js's, loaded before this file.

/** Words, lines and (with `chars`) characters of `text`, as the footers say them. */
function counts(text, chars = false) {
  const n = NotesMd.wordCount(text);
  const out = [n === 1 ? T("word") : T("words", { n: num(n) }), T("lines", { n: num(NotesMd.lines(text).length) })];
  if (chars) out.push(T("chars", { n: num([...text].length) }));
  return out.join(" · ");
}

/** A time as a list row or footer says it: the hour today, else the day (and the year if another). */
function when(at, now = Date.now()) {
  const zone = { timeZone: host.timeZone };
  const day = (t) => new Intl.DateTimeFormat("en-CA", zone).format(t);
  if (day(at) === day(now)) return new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", ...zone }).format(at);
  const year = day(at).slice(0, 4) === day(now).slice(0, 4);
  return new Intl.DateTimeFormat(host.locale, year ? { day: "numeric", month: "short", ...zone } : { day: "numeric", month: "numeric", year: "numeric", ...zone }).format(at);
}

const Store = (() => {
  let notes = null;
  let prefs = null;
  const bodies = new Map(); // id → { p: the note's text handle, refs }
  const writers = new Set();
  const deleting = new Set(); // the ids of notes this page deleted, while their Undo is on (remove)

  /** The index and options handles, as host.widget gives them at each draw. */
  function bind(state) {
    notes = state?.notes || notes;
    prefs = state?.prefs || prefs;
  }
  const index = () => {
    const v = notes?.value;
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  };
  const entry = (id) => (id == null ? null : index()[id] || null);
  let sized = { v: null, n: 0 };
  /** Whether the index is large (its JSON past BIG characters): then it gets no summaries. */
  function big() {
    const v = index();
    if (sized.v !== v) sized = { v, n: JSON.stringify(v).length };
    return sized.n > BIG;
  }
  let summariesOff = false; // a summary write was refused: none more this session
  const visible = (id) => !!entry(id) && !entry(id).gone;

  /** Sets entry `id` whole: what it is now with `fields` (one undefined is left out). */
  function put(id, fields) {
    if (!notes) return Promise.reject(Object.assign(new Error("not open"), { code: "NOT_OPEN" }));
    return notes.patch({ [id]: whole(id, fields) });
  }

  /** Entry `id` as `put` stores it: what it is now with `fields` (one undefined is left out). */
  function whole(id, fields) {
    const now = Date.now();
    const e = { title: "", head: "", at: now, made: now, pin: 0, ...entry(id), ...fields };
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    return e;
  }

  /** A new, empty note at the top of the list; its id. */
  function create(id = NotesMd.newId()) {
    put(id, { title: "", head: "", at: Date.now(), made: Date.now(), pin: 0 }).catch(() => {});
    return id;
  }

  /** Note `id`'s text handle, opened once for every page part that asks; release() lets it go. */
  function body(id) {
    let b = bodies.get(id);
    if (!b) {
      b = { refs: 0, p: Promise.resolve(host.state("note", { key: `note:${id}`, default: { text: "", at: 0 } })) };
      bodies.set(id, b);
      b.p.catch(() => bodies.get(id) === b && bodies.delete(id));
    }
    b.refs++;
    return b.p;
  }
  function release(id) {
    const b = bodies.get(id);
    if (!b || --b.refs > 0) return;
    bodies.delete(id);
    b.p.then((h) => h.close(), () => {});
  }

  /**
   * What saves note `id` as it is typed: input(text) after each change, flush() to save now (it
   * resolves true once saved). The text typed is the writer's until it is saved: a value from
   * elsewhere, or one the SDK puts back after a refused write, never replaces it. `fresh` is a
   * note just made, whose field may be typed in before its (empty) text has loaded.
   *
   * The same note may be open in another page (a card, the screen, a line captured to the Inbox),
   * so a save never replaces what is stored unseen. It is a compare-and-set (the handle's
   * update): when the stored text is no longer the one this writer's text started from (`base`),
   * the two are merged (NotesMd.merge: nothing either page typed is dropped), the merged text is
   * stored and becomes the writer's, and what was typed while the save was out is carried onto
   * it. A text past MAX is never stored, and never cut: the writer keeps it, with a merge that
   * made it so in it, and says TOO_LONG until the user shortens it.
   *
   * A save that fails is tried again by itself (RETRY) while the writer is open, so a page that
   * keeps an unsaved writer need only wait for it.
   *
   * onChange(kind, writer): "load", "remote" (wr.text changed other than by input: another page
   * changed the note, or a save merged with it; the field takes wr.text) or "state" (saving).
   */
  function writer(id, { fresh = false, onChange = () => {} } = {}) {
    const wr = { id, fresh, text: "", dirty: false, loaded: fresh, saving: false, failed: null, savedAt: 0, closed: false };
    // The stored text wr.text started from: the one loaded, taken from elsewhere or saved last.
    let base = "";
    let first = 0;
    let timer = 0;
    let again = 0; // the timer of the next try after a failed save
    let fails = 0; // saves failed in a row
    let turn = 0; // the save started last: an older one that ends after it leaves the writer as it is
    let h = null;
    let off = null;
    let inflight = null;
    let sending = null;
    let asked = null; // { my, mine, text }: the save on its way, and the text its compare-and-set asked the store to take
    const tell = (kind) => !wr.closed && onChange(kind, wr);
    const textOf = (v) => (typeof v?.text === "string" ? v.text : "");
    /** The stored value `v` in place of the writer's text, which holds nothing unsaved. */
    const take = (v) => {
      base = textOf(v);
      if (base === wr.text) return;
      wr.text = base;
      wr.savedAt = v?.at || wr.savedAt;
      tell("remote");
    };
    const ready = body(id).then(
      (handle) => {
        h = handle;
        if (wr.closed) return handle;
        // Typed in before its text loaded (a note just made): that typing started from nothing.
        if (!wr.dirty) wr.text = textOf(handle.value);
        base = wr.dirty ? "" : wr.text;
        wr.savedAt = handle.value?.at || 0;
        wr.loaded = true;
        // Unsaved text waits for its save, which merges; a save on its way looks again when it ends.
        off = handle.onChange((value) => !wr.dirty && !inflight && take(value));
        tell("load");
        return handle;
      },
      (e) => {
        wr.failed = e?.code || "ERROR";
        tell("state");
        return null;
      },
    );
    wr.input = (text) => {
      wr.text = String(text ?? "");
      wr.dirty = true;
      const now = Date.now();
      first ||= now;
      clearTimeout(timer);
      timer = setTimeout(() => void wr.flush(), Math.min(DEBOUNCE, Math.max(0, first + MAX_WAIT - now)));
      tell("state");
    };
    /**
     * What a save of `mine` puts in place of the stored value `v`: `mine` itself when `v` is the
     * text it started from, or when nothing is stored (a new note, or one deleted meanwhile, which
     * the writer's text brings back whole); else the two merged.
     */
    const over = (mine, v) => {
      const theirs = textOf(v);
      // A page that is going while an earlier save is still out may find that save's text stored
      // already, its answer not here yet: `mine` then started from the text that save sent.
      const from = asked && theirs === asked.text ? asked.mine : base;
      return theirs === from || (!theirs && !v?.at) ? mine : NotesMd.merge(from, mine, theirs);
    };
    /**
     * The entry's write once `text` is stored: its first line and the time, the list's summary of
     * it, and no longer deleted (a card that goes on typing in a note deleted elsewhere keeps it).
     */
    const fieldsOf = (text, at) => {
      const sum = big() ? { snip: undefined, tasks: undefined, tags: undefined, sa: undefined } : { ...NotesMd.summary(text), sa: at };
      return { head: NotesMd.headOf(text), at, ...sum, gone: undefined };
    };
    const entryOf = (text, at) => put(id, fieldsOf(text, at));
    /**
     * Sends one save of `mine`: the text by compare-and-set, then its entry, made from the text
     * stored. Resolves { stored, long, code }: the text the store took (null: none), a text past
     * MAX that was not stored ({ text, theirs: the stored text it was made over }), and why it
     * failed. `going`: the page is closing and will hear no answer, so both writes leave now, the
     * text as a plain write of `mine` merged with what this page last heard is stored (a
     * compare-and-set reads first, and its write would never leave).
     */
    async function send(my, handle, mine, at, going) {
      let stored = null;
      let long = null;
      const fit = (v) => {
        const text = over(mine, v);
        long = text.length > MAX ? { text, theirs: textOf(v) } : null;
        return long ? null : text;
      };
      try {
        if (going) {
          const text = fit(handle.value);
          if (text != null && notes && host.states?.write) {
            // The text and its entry in one write: another computer never gets one without the
            // other (docs/sync.md §7.10).
            await host.states.write([{ state: handle, set: { text, at } }, { state: notes, patch: { [id]: whole(id, fieldsOf(text, at)) } }]);
            stored = text;
          } else if (text != null) {
            const [a, b] = await Promise.allSettled([handle.set({ text, at }), entryOf(text, at)]);
            if (a.status === "fulfilled") stored = text;
            const bad = [a, b].find((r) => r.status === "rejected");
            if (bad) throw bad.reason;
          }
        } else if (notes && host.states?.write && my === turn) {
          // The text, by compare-and-set over what the host has, and its entry, in one write
          // (docs/sync.md §7.10): no page and no other computer sees one without the other.
          // Another page wrote in between: read again and made over that, as update does.
          let text = null;
          for (let tries = 1; ; tries++) {
            const v = await handle.get();
            const rev = handle.rev;
            asked = null;
            text = fit(v);
            if (text == null) break;
            asked = { my, mine, text };
            try {
              await host.states.write([{ state: handle, cas: { text, at }, rev }, { state: notes, patch: { [id]: whole(id, fieldsOf(text, at)) } }]);
              break;
            } catch (e) {
              if (e?.code !== "CONFLICT" || tries >= 5) throw e;
            }
          }
          if (text != null) stored = text;
        } else {
          // update runs this again when another page wrote in between: the last run is the one
          // stored. A text too long leaves the value as it is (nothing is thrown here: the SDK
          // would say it on the card as a write the host refused).
          let text = null;
          await handle.update((v) => {
            asked = null;
            text = fit(v);
            if (text == null) return v;
            asked = { my, mine, text };
            return { text, at };
          });
          if (text != null) {
            stored = text;
            // Not when a later save has left meanwhile (the page was going): the entry is that one's.
            if (my === turn) await entryOf(text, at);
          }
        }
        return { stored, long, code: long ? "TOO_LONG" : null };
      } catch (e) {
        return { stored, long, code: e?.code || "ERROR" };
      }
    }
    /** A save ended: how the writer stands now. True when the text and its entry are saved. */
    function ended(my, handle, mine, at, { stored, long, code }) {
      if (asked?.my === my) asked = null;
      // A later save started before this one ended (the page was going): the writer is that one's.
      if (my !== turn) return !code;
      inflight = null;
      sending = null;
      wr.saving = false;
      const before = wr.text;
      if (stored != null) {
        // What was typed while the save was out is carried onto the text stored (which is the
        // text sent, unless the save merged). An entry refused leaves both to be saved again.
        wr.text = NotesMd.merge(mine, wr.text, stored);
        base = stored;
        wr.savedAt = at;
        wr.dirty = !!code || wr.text !== stored;
      } else if (long) {
        // Too long to store: the writer holds all of it, started from the stored text it was
        // made over, for the user to shorten.
        wr.text = NotesMd.merge(mine, wr.text, long.text);
        base = long.theirs;
      }
      wr.failed = code;
      fails = code ? fails + 1 : 0;
      if (wr.text !== before) tell("remote");
      // A change from elsewhere that came after this save's write, while its entry was on its
      // way (a line captured to the Inbox), was not taken then: taken now.
      if (!wr.dirty && !wr.closed && textOf(handle.value) !== base) take(handle.value);
      // Only the user can shorten a text too long: its next change tries again, no timer.
      if (code && code !== "TOO_LONG" && wr.dirty && !wr.closed) {
        again = setTimeout(() => void wr.flush(), SLOW.has(code) ? RETRY.at(-1) : RETRY[Math.min(fails, RETRY.length) - 1]);
      }
      tell("state");
      return !code;
    }
    const start = (handle, going) => {
      const my = ++turn;
      const mine = (sending = wr.text);
      const at = Date.now();
      first = 0;
      wr.saving = true;
      const job = (inflight = send(my, handle, mine, at, going).then((r) => ended(my, handle, mine, at, r)));
      tell("state");
      return job;
    };
    /** Saves now; `going` when the page is closing (send). One save at a time: the next waits. */
    wr.flush = (going = false) => {
      clearTimeout(timer);
      clearTimeout(again);
      timer = again = 0;
      if (!wr.dirty) return Promise.resolve(true);
      // Deleted on this page, its Undo still on: a text that could not be saved before the
      // delete stays unsaved, as its save would bring the note back. Undo saves it (remove).
      if (deleting.has(id)) return Promise.resolve(false);
      if (going) return h ? start(h, true) : Promise.resolve(false);
      if (inflight) return sending === wr.text ? inflight : inflight.then(() => wr.flush());
      // Too long as it is, over the same stored text: a save would store nothing.
      if (h && wr.failed === "TOO_LONG" && wr.text.length > MAX && textOf(h.value) === base) return Promise.resolve(false);
      return h ? start(h, false) : ready.then((handle) => (handle ? wr.flush() : false));
    };
    wr.close = () => {
      if (wr.closed) return;
      wr.closed = true;
      clearTimeout(timer);
      clearTimeout(again);
      writers.delete(wr);
      off?.();
      release(id);
    };
    writers.add(wr);
    return wr;
  }

  /** Saves every writer of this page now; true when all of it is saved. `going`: the page is closing. */
  const flushAll = (going = false) => Promise.all([...writers].map((w) => w.flush(going))).then((r) => r.every(Boolean));
  const flushId = (id) => Promise.all([...writers].filter((w) => w.id === id).map((w) => w.flush()));

  const leaving = new Set();
  /** `fn` runs whenever the page may go, before the texts are saved: what else a page holds uncommitted (the screen's title). */
  const onLeave = (fn) => void leaving.add(fn);
  /** The page may go, or (`going`) is closing: what it holds is committed and saved. */
  function leave(going = false) {
    for (const fn of leaving) fn();
    return flushAll(going);
  }

  /**
   * Deletes note `id` with an Undo: marked gone at once (every page stops showing it, onGone runs),
   * then `say` asks; Undo takes the mark off, else purge() deletes it. Resolves "undone", true
   * when deleted, false when it could not be. A text of it this page could not save before
   * (a writer still trying) is not saved while the Undo is on: its save would take the mark off.
   * It is saved once the note is back; deleted, the page closes that writer.
   */
  async function remove(id, say, onGone) {
    await flushId(id);
    const e = entry(id);
    if (!e || e.gone) return false;
    const stamp = Date.now();
    let deleted = false;
    deleting.add(id);
    try {
      const marked = put(id, { gone: stamp });
      onGone?.();
      try {
        await marked;
      } catch {
        say(T("notSaved"));
        return false;
      }
      if (await say(T("deleted", { name: NotesMd.nameOf(e) || T("untitled") }), T("undo"))) {
        if (entry(id)?.gone === stamp) await put(id, { gone: undefined }).catch(() => say(T("notSaved")));
        return "undone";
      }
      return (deleted = await purge(id, stamp));
    } finally {
      deleting.delete(id);
      if (!deleted) void flushId(id);
    }
  }

  /**
   * Deletes the note marked gone at `stamp`: its text first, then its entry. In that order the
   * SDK's carry-over of 0.1's keys (addMissing) never finds the text without the entry and
   * brings the note back. A page that typed in it meanwhile took the mark off: it stays.
   */
  async function purge(id, stamp) {
    if (entry(id)?.gone !== stamp) return false;
    try {
      await (await body(id)).delete();
    } catch {
      return false;
    } finally {
      release(id);
    }
    if (entry(id)?.gone !== stamp) return false;
    await notes.patch({ [id]: null }).catch(() => {});
    return true;
  }

  /** Purges notes deleted more than a minute ago whose Undo never ran out (their page closed). */
  function sweep(now = Date.now()) {
    for (const [id, e] of Object.entries(index())) if (e?.gone && now - e.gone > SWEEP_MS) void purge(id, e.gone);
  }

  /** Deletes a note made here and left empty, with no Undo: nothing was in it. */
  function discard(id) {
    const stamp = Date.now();
    put(id, { gone: stamp }).then(() => purge(id, stamp), () => {});
  }

  /**
   * Writes the list's summary of notes read elsewhere (the screen's backfill): [{ id, at, text }],
   * where at is the time of that text. One patch per 20 notes, each entry built from what the
   * page sees when it is sent, and none for a note deleted or edited since the text was read.
   * False once a write is refused (the store full) or the index is large: none is tried again.
   */
  async function patchSummaries(list) {
    for (let i = 0; i < list.length; i += 20) {
      if (summariesOff || big()) return false;
      const patch = {};
      for (const { id, at, text } of list.slice(i, i + 20)) {
        const e = entry(id);
        if (!e || e.gone || e.at !== at) continue;
        const next = { ...e, snip: undefined, tasks: undefined, tags: undefined, ...NotesMd.summary(text), sa: at };
        for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
        patch[id] = next;
      }
      if (!Object.keys(patch).length || !notes) continue;
      try {
        await notes.patch(patch);
      } catch {
        summariesOff = true;
        return false;
      }
    }
    return true;
  }

  /** Lets the Assistant read note `id` (`on`), or no longer: the entry's `ai`, the time it was let. */
  const setAi = (id, on) => (entry(id) ? put(id, { ai: on ? Date.now() : undefined }) : Promise.resolve());

  const options = () => (prefs?.value && typeof prefs.value === "object" ? prefs.value : {});
  // Only the fields given, merged on the host into the options as they are there (a patch): the
  // card names the note to open (last) while the screen keeps its own (side, wrap, zoom), and
  // neither writes over the other's from its own copy. A field is never given as null, which a
  // patch reads as "take it out". One not saved goes to the log; the SDK says a refusal on the card.
  const setPrefs = (fields) => prefs?.patch(fields).catch((e) => host.log?.("warn", "notes options not saved", e?.code || String(e)));

  return Object.freeze({ bind, index, entry, visible, put, create, body, release, writer, flushAll, flushId, onLeave, leave, remove, purge, sweep, discard, setAi, prefs: options, setPrefs, writers, patchSummaries, big });
})();

/** What a footer says of writer `wr`'s saving. */
function statusOf(wr) {
  if (!wr) return "";
  if (wr.failed === "TOO_LONG") return T("tooLong", { n: num(MAX) });
  if (wr.failed) return wr.failed === "QUOTA_EXCEEDED" || wr.failed === "TOO_LARGE" ? T("fullStore") : T("notSaved");
  if (wr.dirty || wr.saving) return T("saving");
  return wr.savedAt ? T("saved", { when: when(wr.savedAt) }) : "";
}

// Nothing typed waits for its moment when the page may go: the window loses the focus, is
// minimized (hidden) or closes, or the shell says the page is no longer seen (a screen's page
// behind another tab, the dashboard hidden). The SDK has no callback for that last one, so its
// context message is heard here too. A page that closes (pagehide) hears no answer any more: its
// texts leave in one message each (the writer's `going`).
addEventListener("blur", () => void Store.leave());
addEventListener("pagehide", () => void Store.leave(true));
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && void Store.leave());
addEventListener("message", (e) => {
  const m = e.data;
  if (e.source === parent && m?.glyx === 1 && m.event === "context" && m.data?.visible === false) void Store.leave();
});
