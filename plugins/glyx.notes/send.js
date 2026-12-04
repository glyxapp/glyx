// A line of a note sent to another package: an open task to To-do ("Add a task"), a line with a
// date to Lịch âm ("Add a date"), through host.commands.run, which the host lets Notes do only for
// the two commands its manifest names (permissions.commands) and asks the user about when no key
// or click led to it. Nothing of the note changes, and nothing else of it leaves: only the task's
// words, or the date and its name. The screen runs it (commands.js "toTodo", "toCal", the status
// bar's action on the caret's line); the parsing is pure and tested on its own.
const NotesSend = (() => {
  const KINDS = {
    todo: { plugin: "glyx.todo", id: "add", name: "To-do", one: "sent", many: "sentTasks" },
    // Its name in the user's language ("Lunar calendar", "Lịch âm"), for when the host names no card.
    cal: { plugin: "glyx.calendar", id: "add", get name() { return T("calApp"); }, one: "sent", many: "sentDates" },
  };
  const MAX_ITEMS = 20;
  const TASK_MAX = 300;
  const LABEL_MAX = 60;
  // The host takes one commands.run of a page every 300 ms (perm.rs check_command).
  const GAP_MS = 320;
  const cut = (s, n) => [...s].slice(0, n).join("");

  /** `l` without its Markdown marks: links as their words, ** _ ~~ ` gone, spaces as one. */
  const unmark = (l) => NotesMd.plainLine(l).replace(/<(https?:\/\/[^>\s]+)>/g, "$1").replace(/\s+/g, " ").trim();

  /** The words of an open task line ("- [ ] Gọi lại cho Nam"), at most 300 characters; null for any other line (a ticked one too). */
  function taskOf(line) {
    const m = /^\s*[-*+]\s+\[ \](?=\s|$)(.*)$/.exec(String(line ?? ""));
    if (!m) return null;
    const s = unmark(m[1]);
    return s ? cut(s, TASK_MAX) : null;
  }

  // The order of day and month where the user is (vi, en-GB: 24/12; en-US: 12/24), from Intl.
  const orders = new Map();
  function dayFirst(locale) {
    if (!orders.has(locale)) {
      let first = true;
      try {
        const parts = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" }).formatToParts(Date.UTC(2026, 11, 24));
        first = parts.findIndex((p) => p.type === "day") < parts.findIndex((p) => p.type === "month");
      } catch {
        first = true;
      }
      orders.set(locale, first);
    }
    return orders.get(locale);
  }
  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const real = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  // Little words left beside a date that name nothing ("on", "ngày", "vào"), taken off the name's ends.
  const GLUE = /^(?:(?:on|at|by|due|ngày|vào ngày|vào|lúc|hạn)\s+)+|(?:\s+(?:on|at|by|due|ngày|vào ngày|vào|lúc|hạn))+$/giu;

  /**
   * The date a line names and its name, as Lịch âm's "Add a date" takes them: { date, label }.
   * "2026-12-24" as it is; "24/12/2026" and "24/12" (no year: its next coming, once) in the order
   * of day and month of `locale`; "L 01-15" (lunar, "âm" too) as it is. A date that never comes
   * (31/02) gives null, as a line with none does. The name is the line without the date and its
   * marks, at most 60 characters, else `title` (the note's). `today` is YYYY-MM-DD where the user is.
   */
  function dateOf(line, today, locale, title = "") {
    const s = String(line ?? "");
    const [ty, tm, td] = String(today).split("-").map(Number);
    let date = null;
    let m;
    let at;
    if ((m = /(^|\s)(?:L|âm)\s*(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?!\d)/iu.exec(s))) {
      const [mo, d] = [+m[3], +m[4]];
      if (mo < 1 || mo > 12 || d < 1 || d > 30) return null;
      date = `L ${m[2] ? `${m[2]}-` : ""}${pad(mo)}-${pad(d)}`;
      at = [m.index + m[1].length, m.index + m[0].length];
    } else if ((m = /(?<![\d/.-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d/-])/.exec(s))) {
      const [y, mo, d] = [+m[1], +m[2], +m[3]];
      if (!real(y, mo, d)) return null;
      date = iso(y, mo, d);
      at = [m.index, m.index + m[0].length];
    } else if ((m = /(?<![\d/.-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/-])/.exec(s))) {
      const [d, mo] = dayFirst(locale) ? [+m[1], +m[2]] : [+m[2], +m[1]];
      if (m[3]) {
        if (!real(+m[3], mo, d)) return null;
        date = iso(+m[3], mo, d);
      } else {
        // Its next coming, today included; 29/02 waits for a leap year.
        const from = mo * 100 + d < tm * 100 + td ? ty + 1 : ty;
        for (let y = from; y < from + 9 && !date; y++) if (real(y, mo, d)) date = iso(y, mo, d);
        if (!date) return null;
      }
      at = [m.index, m.index + m[0].length];
    } else return null;
    const rest = `${s.slice(0, at[0])} ${s.slice(at[1])}`.replace(/^\s*(?:[-*+]\s+\[[ xX]\]|[-*+]|\d{1,9}[.)])\s+/, "");
    let label = unmark(rest).replace(/^[\s,;:·|–—-]+|[\s,;:·|–—(-]+$/gu, "").replace(GLUE, "").replace(/^[\s,;:·|–—-]+|[\s,;:·|–—(-]+$/gu, "");
    if (!label) label = String(title || "").replace(/\s+/g, " ").trim();
    return { date, label: cut(label, LABEL_MAX) };
  }

  /** The lines of `text` the selection [a, b) touches (the caret's when nothing spans lines), outside code fences. */
  function linesIn(text, a, b) {
    const v = String(text ?? "");
    // lastIndexOf takes -1 as 0: at caret 0 of a note that starts with an empty line it finds that "\n".
    const from = a > 0 ? v.lastIndexOf("\n", a - 1) + 1 : 0;
    // A selection ending at the start of a line (a triple click, Shift+↓) leaves that line out.
    const to = b > a && v[b - 1] === "\n" ? b - 1 : b;
    let end = v.indexOf("\n", Math.max(to, from));
    if (end < 0) end = v.length;
    const out = v.slice(from, end).split("\n");
    if (!v.includes("```")) return out;
    const first = v.slice(0, from).split("\n").length - 1;
    const ctx = NotesMd.fences(v.split("\n"));
    return out.filter((_, i) => ctx[first + i] === 0);
  }

  /**
   * What goes to package `kind` ("todo" | "cal") of the selection [a, b) of `text`: the command
   * texts, at most 20, as { list, total }: total is how many the selection has, so what is left
   * out can be said. `o`: { today, locale, title } for the dates.
   */
  function items(kind, text, a, b, o = {}) {
    const list = [];
    let total = 0;
    for (const l of linesIn(text, a, b)) {
      if (kind === "todo") {
        const t = taskOf(l);
        if (!t) continue;
        if (list.length < MAX_ITEMS) list.push({ text: t, what: t });
      } else {
        const d = dateOf(l, o.today, o.locale, o.title);
        if (!d) continue;
        if (list.length < MAX_ITEMS) list.push({ text: `${d.date} ${d.label}`, what: `${d.label}, ${dateText(d.date, o)}` });
      }
      total++;
    }
    return { list, total };
  }

  /** A date as the toast says it: "Thu, Dec 24", the year when it is not this one, "15/1 lunar". */
  function dateText(date, o = {}) {
    const lunar = /^L (?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(date);
    if (lunar) return T("lunar", { date: `${+lunar[3]}/${+lunar[2]}${lunar[1] ? `/${lunar[1]}` : ""}` });
    const [y, m, d] = date.split("-").map(Number);
    const opts = { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" };
    if (String(y) !== String(o.today || "").slice(0, 4)) opts.year = "numeric";
    return new Intl.DateTimeFormat(o.locale, opts).format(Date.UTC(y, m - 1, d));
  }

  let dayFmt = null;
  const today = () => (dayFmt ||= new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone })).format(Date.now());
  const can = () => typeof host.commands?.run === "function";

  // What the caret's line can be sent to, kept while the text and the selection stay as they were.
  let memo = { v: null, a: -1, b: -1, title: "", out: null };
  /** { task, dated }: whether the selection [a, b) of `text` has an open task, a dated line. */
  function at(text, a, b, title = "") {
    if (memo.v === text && memo.a === a && memo.b === b && memo.title === title) return memo.out;
    const o = { today: today(), locale: host.locale, title };
    const ls = linesIn(text, a, b);
    const out = { task: ls.some((l) => taskOf(l)), dated: ls.some((l) => dateOf(l, o.today, o.locale, title)) };
    memo = { v: text, a, b, title, out };
    return out;
  }

  let busy = false;
  let last = 0; // when the last commands.run went
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const active = () => globalThis.navigator?.userActivation?.isActive !== false;

  /** What a refused send says, whether Retry is worth offering, and the other package's own
   *  reason: kept out of the words (they say what to do), shown as the message's tooltip. */
  function refusal(e, name) {
    const why = String(e?.message || "").slice(0, 200);
    switch (e?.code) {
      case "NO_CARD": return [T("eNoCard", { name }), false];
      case "NOT_INSTALLED": return [T("eNotInstalled", { name }), false];
      case "BLOCKED": return [T("eSetup", { name }), false];
      case "NOT_RUN": return [T("eNotRun", { name }), true];
      default: return [T("eFailed", { name }), true, why || e?.code || ""];
    }
  }

  /** One item: commands.run, spaced as the host takes them, tried once more when it said too soon. */
  async function runOne(k, text) {
    for (let tries = 0; ; tries++) {
      const wait = last + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      try {
        return await host.commands.run(k.plugin, k.id, text);
      } catch (e) {
        if (e?.code !== "RATE_LIMITED" || tries) throw e;
      }
    }
  }

  /**
   * Sends `list` (items()) to package `kind`, one at a time. `say(text)` says how it went (the
   * screen's: a toast on the dashboard, the message line in a window of its own); `ask(text,
   * action)` offers Retry or Send the rest in the frame's own message line on every surface (a
   * click on a toast activates the main window, never this frame, so what it sent would lack a
   * gesture), resolving true when the action was used. Stops at the first refusal; at the first
   * item the package took without answering in time (it may have it or not: nothing more goes, and
   * nothing is offered again, lest it be added twice); and, when the run began with a key or click
   * still fresh, once that is too long ago (the host would then ask about each). A run that began
   * without one goes on, the host asking about each item. `o`: { out } the items past the 20 left
   * out of `list`, { before } how many the runs this one continues sent.
   */
  async function sendList(kind, list, say, ask, o = {}) {
    const k = KINDS[kind];
    if (!list.length || busy || !can()) return false;
    const out = o.out || 0;
    const before = o.before || 0;
    busy = true;
    const live = active();
    let done = 0;
    let title = k.name;
    let stop = null;
    try {
      for (const it of list) {
        if (done && live && !active()) {
          stop = "late";
          break;
        }
        try {
          const r = await runOne(k, it.text);
          title = String(r?.title || r?.name || k.name);
          done++;
          if (r?.sent === true) {
            stop = "soft";
            break;
          }
        } catch (e) {
          stop = e;
          break;
        }
      }
    } finally {
      busy = false;
    }
    const rest = list.slice(done);
    const again = () => sendList(kind, rest, say, ask, { out, before: before + done });
    // The items past the 20, said wherever the run ends short of them.
    const left = out > 0 ? ` (${T("notSentMax", { n: num(out), max: num(MAX_ITEMS) })})` : "";
    if (stop === "soft") {
      const sure = done - 1;
      const msg = sure ? `${T("sentPart", { n: num(sure), m: num(list.length), name: title })}. ${T("sentSoftNext", { name: title })}` : T("sentSoft", { name: title });
      const unsent = rest.length + out;
      void say(unsent ? `${msg} (${T("notSent", { n: num(unsent) })})` : msg);
      return done;
    }
    if (stop === "late") {
      if (await ask(T("sentPart", { n: num(done), m: num(list.length), name: title }) + left, T("sendRest"))) return again();
      return done;
    }
    if (stop) {
      if (stop.code === "CANCELLED") {
        if (done) void say(T(k.many, { n: num(done), name: title }) + left);
        return done;
      }
      const [text, retry, detail] = refusal(stop, k.name);
      const msg = (done ? `${T(k.many, { n: num(done), name: title })}. ${text}` : text) + left;
      if (!retry) void say(msg);
      else if (await ask(msg, T("retry"), detail)) return again();
      return done;
    }
    const n = before + done;
    if (out > 0) void say(T(kind === "todo" ? "sentTasksOf" : "sentDatesOf", { n: num(n), m: num(n + out), max: num(MAX_ITEMS), name: title }));
    else if (n === 1) void say(T(k.one, { name: title, what: list[0].what }));
    else void say(T(k.many, { n: num(n), name: title }));
    return done;
  }

  /**
   * The screen's command: what the selection [a, b) of `text` has for `kind`, sent. `say` and
   * `ask` as sendList takes them (`ask` falls back to `say`).
   */
  function send(kind, { text, a, b, title, say, ask = say }) {
    const { list, total } = items(kind, text, a, b, { today: today(), locale: host.locale, title });
    return sendList(kind, list, say, ask, { out: total - list.length });
  }

  return Object.freeze({ KINDS, MAX_ITEMS, taskOf, dateOf, dayFirst, linesIn, items, dateText, at, send, can, get busy() { return busy; } });
})();
