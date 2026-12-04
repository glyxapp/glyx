// Notes' two commands (manifest contributes.commands), run from the palette, "note: call Nam back"
// from any app among them: "capture" adds a line to the Inbox note, "today" opens the note of the
// day, or adds a line to it. The shell runs them in a Notes card, else in the app's own hidden
// frame, where no draw ever ran: the index is bound here first. Nothing here writes a note but
// the one asked for, and only by adding a line at its end.
//
// The Inbox is note "inbox", made at the first capture and titled then (Rename and Pin keep the
// id). A day's note is "day-YYYY-MM-DD", the day where the user is (host.timeZone), its entry
// marked `day` and titled with the long date. The line is added to the text as it is stored now
// (a compare-and-set, tried again when another page wrote in between); a writer of the note open
// on this page saves first, then takes the new text as one from elsewhere.
const NotesQuick = (() => {
  const INBOX = "inbox";
  const LINE_MAX = 1000;

  /** `text` as one list line: "[ ] x" a task, a line with its own list mark kept, else "- x". */
  function lineOf(text) {
    let s = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    if (/^\[[ xX]\](?:\s|$)/.test(s)) s = `- ${s}`;
    else if (!/^(?:[-*+]|\d{1,9}[.)])\s/.test(s)) s = `- ${s}`;
    return [...s].slice(0, LINE_MAX).join("");
  }

  /** `line` after the text `t`, on a line of its own (a run of blank lines at its end is one). */
  const join = (t, l) => (t ? t.replace(/\n*$/, "\n") + l : l);

  /** The local day of `now` as YYYY-MM-DD, where the user is. */
  const dayOf = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone }).format(now);
  const dayId = (now = Date.now()) => `day-${dayOf(now)}`;
  /** The long date a day's note is titled with, in the user's language. */
  function dayTitle(id) {
    const [y, m, d] = String(id).slice(4).split("-").map(Number);
    return new Intl.DateTimeFormat(host.locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(Date.UTC(y, m - 1, d));
  }
  const dayFields = (id) => ({ title: dayTitle(id), day: id.slice(4) });

  /** What a refused write says. */
  function failed(e) {
    if (e?.code === "FULL") return { ok: false, say: T("inboxFull", { name: e.name, n: num(MAX) }) };
    return { ok: false, say: e?.code === "QUOTA_EXCEEDED" || e?.code === "TOO_LARGE" ? T("fullStore") : T("notSaved") };
  }

  // The index, as main.js's widget has it: a card bound it at its draw, a hidden frame never draws.
  const bind = () => typeof w !== "undefined" && w && Store.bind(w.state);

  /**
   * Adds `line` at the end of note `id`; `fields` are the entry's when it is made (or brought
   * back from a delete whose Undo is still on). Resolves { ok: true } or { ok: false, say }.
   */
  async function append(id, fields, line) {
    // A writer of the note on this page (a card that shows it): what it holds goes first.
    for (const wr of [...Store.writers].filter((x) => x.id === id && !x.closed)) {
      if (!(await wr.flush())) return failed({ code: wr.failed });
    }
    const at = Date.now();
    let text = "";
    try {
      const h = await Store.body(id);
      await h.update((v) => {
        text = join(typeof v?.text === "string" ? v.text : "", line);
        if (text.length > MAX) throw Object.assign(new Error("full"), { code: "FULL", name: NotesMd.nameOf(Store.entry(id)) || fields.title });
        return { text, at };
      });
      const e = Store.entry(id);
      const sum = Store.big() ? { snip: undefined, tasks: undefined, tags: undefined, sa: undefined } : { ...NotesMd.summary(text), sa: at };
      await Store.put(id, { ...(e ? {} : { ...fields, made: at, pin: 0 }), head: NotesMd.headOf(text), at, ...sum, gone: undefined });
      return { ok: true };
    } catch (e) {
      return failed(e);
    } finally {
      Store.release(id);
    }
  }

  /** Note `id` made (empty) when there is none, or brought back from a delete. */
  function ensure(id) {
    const e = Store.entry(id);
    if (e && !e.gone) return Promise.resolve();
    const now = Date.now();
    return Store.put(id, e ? { gone: undefined } : { ...dayFields(id), head: "", at: now, made: now, pin: 0 });
  }

  /**
   * Lets day notes of earlier days go that were opened and never written in (nor pinned). The
   * index only picks them out: a head is "" for a line of marks alone ("- [x]"), and at is made
   * for a note made by a capture, so the stored text is read and only an empty one goes.
   */
  async function tidy(today = dayOf()) {
    for (const [id, e] of Object.entries(Store.index())) {
      if (!(e && typeof e.day === "string" && e.day < today && !e.gone && !e.pin && !e.head && e.at === e.made)) continue;
      let empty = false;
      try {
        const v = (await Store.body(id)).value;
        empty = !String(typeof v?.text === "string" ? v.text : "").trim();
      } catch {
        empty = false;
      } finally {
        Store.release(id);
      }
      // Nothing typed in it since (an open writer's unsaved text counts), nor changed elsewhere.
      const typing = [...Store.writers].some((w) => w.id === id && !w.closed && w.text.trim());
      if (empty && !typing && Store.entry(id)?.at === e.at && !Store.entry(id)?.gone) Store.discard(id);
    }
  }

  const name = (id, fallback) => NotesMd.nameOf(Store.entry(id)) || fallback;

  /** The command "capture": `text` as a line of the Inbox. */
  async function capture({ text } = {}) {
    bind();
    const line = lineOf(text);
    if (!line) return { ok: false, say: T("typeSomething") };
    const r = await append(INBOX, { title: T("inbox") }, line);
    return r.ok ? { say: T("captured", { name: name(INBOX, T("inbox")) }) } : r;
  }

  /** The command "today": with text, a line of the day's note; without, that note opened. */
  async function today({ text } = {}) {
    bind();
    const id = dayId();
    const line = lineOf(text);
    let r;
    if (line) {
      r = await append(id, dayFields(id), line);
      if (r.ok) r = { say: T("addedToday") };
    } else {
      try {
        // Made first, then named to the screen (prefs.last), which opens on it or moves to it.
        await ensure(id);
        await Store.setPrefs({ last: id });
        r = { open: true };
      } catch (e) {
        r = failed(e);
      }
    }
    void tidy(id.slice(4));
    return r;
  }

  /** The screen's Today button: the day's note made if need be, and chosen. */
  function openToday() {
    const id = dayId();
    ensure(id).catch(() => NotesScreen.say(T("notSaved")));
    void tidy(id.slice(4));
    NotesScreen.select(id, { focus: true });
    return id;
  }

  host.commands?.on("capture", capture);
  host.commands?.on("today", today);

  return Object.freeze({ INBOX, lineOf, join, dayOf, dayId, dayTitle, append, capture, today, tidy, openToday });
})();
