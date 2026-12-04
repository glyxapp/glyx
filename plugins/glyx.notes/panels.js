// The screen's three panels around the editor: the find and replace bar over it, the info
// panel on its right (filled from the note itself: nothing is typed there and nothing is written
// into the note) and the status bar under it. The screen (screen.js) owns the note, the writer
// and the edits; it hands this file what it needs at init. Nothing here runs before then.
const NotesPanels = (() => {
  const $ = (id) => document.getElementById(id);
  const el = host.el;
  const btn = (cls, text, data) => {
    const b = el("button", cls, text);
    b.type = "button";
    for (const [k, v] of Object.entries(data || {})) b.dataset[k] = v;
    return b;
  };
  /** A button of the panel with its `data-key`, by which the focus finds it again after a redraw. */
  const keyed = (b, key) => ((b.dataset.key = key), b);
  /** Runs draw() over `root`, the focus given back to the element that had it (by id or data-key):
   *  the SDK's host.ui.keepFocus, or the same by data-key where the SDK has none. */
  function keepFocus(root, draw) {
    if (host.ui?.keepFocus) return host.ui.keepFocus(root, draw);
    const a = document.activeElement;
    const key = root.contains?.(a) ? a?.dataset?.key ?? null : null;
    draw();
    if (key != null && !root.contains?.(document.activeElement)) [...root.querySelectorAll("[data-key]")].find((n) => n.dataset.key === key)?.focus?.();
  }
  /** One of index.html's line icons (#i-<name>), hidden from a screen reader. */
  const icon = (name) => {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS ? document.createElementNS(NS, "svg") : document.createElement("svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS ? document.createElementNS(NS, "use") : document.createElement("use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  };
  const QUIET_FIND = 80;
  const QUIET_INFO = 250;
  let S = null; // the screen's side

  // ---- Find and replace ----
  const F = { open: false, rep: false, hits: [], cur: -1, timer: 0 };

  function init(screen) {
    S = screen;
    const set = (id, attr, key) => $(id).setAttribute(attr, T(key));
    $("sc-fq").placeholder = T("findIn");
    set("sc-fq", "aria-label", "findIn");
    $("sc-fr").placeholder = T("replaceWith");
    set("sc-fr", "aria-label", "replaceWith");
    for (const [id, key, keys] of [["sc-fprev", "cFindPrev", "Shift+F3"], ["sc-fnext", "cFindNext", "F3"], ["sc-fcase", "matchCase", ""], ["sc-fword", "wholeWord", ""], ["sc-frep", "showReplace", "Ctrl+H"], ["sc-fclose", "closeFind", "Esc"]]) {
      const t = keys ? `${T(key)} (${keys})` : T(key);
      $(id).title = t;
      $(id).setAttribute("aria-label", t);
    }
    $("sc-fone").replaceChildren(T("replaceOne"));
    $("sc-fall").replaceChildren(T("replaceAll"));
    $("sc-fall").title = T("replaceAllLong");
    $("sc-find").setAttribute("aria-label", T("cFind"));
    $("sc-info").setAttribute("aria-label", T("noteInfo"));
    $("sc-ititle").textContent = T("info");
    $("sc-iclose").title = `${T("closeInfo")} (Alt+I)`;
    $("sc-iclose").setAttribute("aria-label", $("sc-iclose").title);
    drawToggles();
  }

  function drawToggles() {
    const p = S.prefs();
    $("sc-fcase").setAttribute("aria-pressed", String(!!p.fcase));
    $("sc-fword").setAttribute("aria-pressed", String(!!p.fword));
    $("sc-frep").setAttribute("aria-pressed", String(F.rep));
  }

  function showReplace(on) {
    F.rep = on;
    $("sc-frow").hidden = !on;
    drawToggles();
  }

  /** Opens the bar (with the replace row when `rep`), the selection's words as what to find. */
  function open(rep = false) {
    const p = S.pad();
    const sel = p.value.slice(p.selectionStart, p.selectionEnd);
    if (sel && !sel.includes("\n") && sel.length <= 200) $("sc-fq").value = sel;
    F.open = true;
    $("sc-find").hidden = false;
    S.root().dataset.find = "on";
    showReplace(rep || F.rep);
    compute();
    const q = rep && $("sc-fq").value ? $("sc-fr") : $("sc-fq");
    q.focus?.();
    q.select?.();
  }

  /** Closes the bar; the caret back in the note with the current hit selected. */
  function close(refocus = true) {
    if (!F.open) return false;
    clearTimeout(F.timer);
    F.open = false;
    $("sc-find").hidden = true;
    delete S.root().dataset.find;
    const hit = F.hits[F.cur];
    F.hits = [];
    F.cur = -1;
    S.editor()?.setHits([]);
    if (refocus) S.focusPad(hit);
    return true;
  }

  /** What to find changed, or the note: found again a moment later (not while composing). */
  function later() {
    if (!F.open) return;
    clearTimeout(F.timer);
    F.timer = setTimeout(() => (S.composing() ? later() : compute()), QUIET_FIND);
  }

  /** Finds now; the current hit is the first at or after the caret (or `from`). */
  function compute(from) {
    clearTimeout(F.timer);
    if (!F.open) return;
    const p = S.prefs();
    const q = $("sc-fq").value;
    const text = S.text();
    F.hits = q ? NotesMd.findAll(text, q, { matchCase: !!p.fcase, word: !!p.fword }) : [];
    const at = from ?? S.pad().selectionStart;
    F.cur = F.hits.length ? Math.max(0, F.hits.findIndex(([a]) => a >= at)) : -1;
    if (F.cur < 0 && F.hits.length) F.cur = 0;
    drawCount();
    S.editor()?.setHits(F.hits, F.cur);
  }

  function drawCount() {
    const c = $("sc-fcount");
    const q = $("sc-fq").value;
    const n = F.hits.length;
    c.textContent = !q ? "" : !n ? T("noResults") : T("nOf", { a: num(F.cur + 1), b: n >= 1000 ? "1000+" : num(n) });
    c.classList.toggle("none", !!q && !n);
  }

  /** The next (1) or previous (-1) hit, selected in the note and scrolled to a third down. */
  function next(dir = 1) {
    if (!F.open) open(false);
    if (!F.hits.length) return;
    F.cur = (F.cur + dir + F.hits.length) % F.hits.length;
    show();
  }
  function show() {
    const [a, b] = F.hits[F.cur] || [];
    if (a == null) return;
    const p = S.pad();
    p.setSelectionRange?.(a, b);
    S.editor()?.setHits(F.hits, F.cur);
    S.editor()?.reveal(p.value.slice(0, a).split("\n").length - 1, 1 / 3);
    drawCount();
  }

  /** Replaces the current hit and goes to the next one. */
  function replace() {
    if (!F.open) return;
    if (F.cur < 0) return compute();
    const [a, b] = F.hits[F.cur];
    const rep = $("sc-fr").value;
    if (!S.edit({ a, b, text: rep, sel: [a + rep.length, a + rep.length] }, { keep: true })) return;
    compute(a + rep.length);
    if (F.hits.length) show();
  }

  /** Every hit replaced, as one change (one Undo). */
  function all() {
    if (!F.open) return;
    compute();
    if (!F.hits.length) return;
    const p = S.pad();
    const e = NotesFmt.replaceAll(S.text(), F.hits, $("sc-fr").value, { caret: p.selectionStart, max: Infinity });
    if (e && S.edit(e, { keep: true })) compute();
  }

  function toggle(key) {
    S.setPrefs({ [key]: !S.prefs()[key] });
    drawToggles();
    compute();
  }

  /** A click in the bar. */
  function click(t) {
    const f = t.id.replace(/^sc-f/, "");
    if (f === "prev") return next(-1);
    if (f === "next") return next(1);
    if (f === "case") return toggle("fcase");
    if (f === "word") return toggle("fword");
    if (f === "rep") return showReplace(!F.rep);
    if (f === "close") return close();
    if (f === "one") return replace();
    if (f === "all") return all();
  }

  /** Enter and F3 in the bar's fields; true when the key was the bar's. */
  function key(e) {
    if (e.target?.id === "sc-fq" && e.key === "Enter") {
      e.preventDefault();
      if (F.timer) compute();
      next(e.shiftKey ? -1 : 1);
      return true;
    }
    if (e.target?.id === "sc-fr" && e.key === "Enter") {
      e.preventDefault();
      if (e.ctrlKey || e.altKey) all();
      else replace();
      return true;
    }
    return false;
  }

  // ---- The info panel ----
  let infoTimer = 0;
  const fmtCache = new Map();
  const dtf = (opt) => {
    const k = JSON.stringify(opt);
    if (!fmtCache.has(k)) fmtCache.set(k, new Intl.DateTimeFormat(host.locale, { timeZone: host.timeZone, ...opt }));
    return fmtCache.get(k);
  };
  const exact = (t) => dtf({ weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(t);
  const dayOnly = (t) => dtf({ day: "numeric", month: "short", year: "numeric" }).format(t);
  const shortDay = (t) => dtf({ day: "numeric", month: "short" }).format(t);
  /** A date short enough for one line of the panel: the day and hour this year, else the day and year. */
  const compact = (t, now = Date.now()) => {
    const year = (x) => dtf({ year: "numeric" }).format(x);
    return year(t) === year(now) ? dtf({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(t) : dayOnly(t);
  };

  /** How long ago `at` was, as people say it ("2 days ago", "yesterday", "just now"). */
  function ago(at, now = Date.now()) {
    const s = Math.round((at - now) / 1000);
    if (Math.abs(s) < 45) return T("justNow");
    const rtf = new Intl.RelativeTimeFormat(host.locale, { numeric: "auto" });
    for (const [unit, n] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
      if (Math.abs(s) >= n || unit === "minute") return rtf.format(Math.round(s / n), unit);
    }
    return "";
  }

  const infoLater = () => {
    clearTimeout(infoTimer);
    infoTimer = setTimeout(drawInfo, QUIET_INFO);
  };

  function section(title, ...kids) {
    const s = el("section", "is");
    s.append(el("h3", "", title), ...kids.filter(Boolean));
    return s;
  }
  /** One line of the Dates: its label, the date, how long ago (the exact time in its tooltip). */
  function dateRow(label, main, sub, full) {
    const r = el("div", "ir id");
    const v = el("div", "iv", main);
    if (full) r.title = full;
    r.append(el("div", "il", label), v);
    if (sub) r.append(el("div", "isub", sub));
    return r;
  }

  /** Draws the panel from the note's entry, its text now and the selection. */
  function drawInfo() {
    clearTimeout(infoTimer);
    const box = $("sc-ibody");
    if (!S.infoShown()) return;
    const e = S.entry();
    const wr = S.writer();
    if (!e) return box.replaceChildren(el("p", "inone", T("noNote")));
    keepFocus(box, () => drawInfoNow(box, e, wr));
  }
  function drawInfoNow(box, e, wr) {
    const text = S.text();
    const now = Date.now();

    const dates = [];
    if (e.made) {
      dates.push(e.v01
        ? dateRow(T("iCreated"), T("iBefore", { date: dayOnly(e.made) }))
        : dateRow(T("iCreated"), compact(e.made, now), ago(e.made, now), exact(e.made)));
    }
    const at = wr?.savedAt || e.at;
    if (wr?.dirty) dates.push(dateRow(T("iModified"), T("iEditing")));
    else if (at) dates.push(dateRow(T("iModified"), compact(at, now), ago(at, now), exact(at)));
    if (e.pin) dates.push(dateRow(T("iPinned"), T("iSince", { date: shortDay(e.pin) }), null, exact(e.pin)));
    const saving = el("div", "ir id");
    const st = el("div", `iv isave${wr?.failed ? " err" : wr?.dirty || wr?.saving ? " busy" : ""}`);
    st.append(el("i", "idot"), el("span", "", statusOf(wr) || "–"));
    if (wr?.failed) st.append(" ", keyed(btn("btn link", T("retry"), { retry: "1" }), "retry"));
    saving.append(el("div", "il", T("iSaving")), st);
    dates.push(saving);

    const s = NotesMd.stats(text);
    const grid = el("div", "igrid");
    const stat = (label, value, extra) => {
      const c = el("div", "ic");
      c.append(el("div", "il", label), el("div", "inum", value));
      if (extra) c.append(extra);
      grid.append(c);
    };
    stat(T("iWords"), num(s.words));
    const meter = el("div", "imeter");
    const fill = el("i");
    const ratio = Math.min(1, text.length / MAX);
    fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    meter.classList.toggle("warn", ratio > 0.9);
    meter.append(fill);
    const chars = el("div", "ic ichars");
    chars.append(el("div", "il", T("iChars")), el("div", "inum", `${num(text.length)} / ${num(MAX)}`), meter);
    grid.append(chars);
    stat(T("iLines"), num(lineCount(text)));
    stat(T("iRead"), !s.words ? "–" : s.minutes <= 1 && s.words < 200 ? T("iLessMin") : T("iMin", { n: num(s.minutes) }));
    const sel = el("div", "isel");
    sel.id = "sc-isel";

    const datesSec = section(T("iDates"), ...dates);
    // Docked, the dates first; over the note (a small window), what is in the note comes first.
    const docked = S.docked();
    const secs = docked ? [datesSec, section(T("iStats"), grid, sel)] : [section(T("iStats"), grid, sel)];

    const t = NotesMd.taskStats(text);
    if (t.total) {
      const bar = el("div", "ibar");
      const i = el("i");
      i.style.width = `${((t.done / t.total) * 100).toFixed(1)}%`;
      bar.append(i);
      secs.push(section(T("iChecklist"), el("div", "iv", T("iDone", { a: num(t.done), b: num(t.total) })), bar, keyed(btn("btn sm imove", T("iMoveDone"), { movedone: "1" }), "movedone")));
    }
    if (!docked) secs.push(datesSec);

    // Whether the Assistant may read it (share.js): a switch, and what it means. A note marked
    // past the first 10 is said not to be read.
    // The kit's switch (.g-switch), named by its label (a click on the words works it too) and
    // described by what it means.
    const ai = btn("g-switch", null, { ai: "1" });
    ai.id = "sc-iai";
    ai.setAttribute("role", "switch");
    ai.setAttribute("aria-checked", String(!!e.ai));
    ai.setAttribute("aria-describedby", "sc-iai-note");
    const name = el("label", "", T("cAi"));
    name.htmlFor = "sc-iai";
    name.setAttribute("for", "sc-iai");
    const row = el("div", "isw");
    row.append(ai, name);
    const over = !!e.ai && !NotesShare.marked().includes(S.noteId());
    const note = el("p", "inone isw-note", T(over ? "aiOver" : "aiNote", { n: num(NotesShare.MAX_NOTES) }));
    note.id = "sc-iai-note";
    secs.push(section(T("iAi"), row, note));

    const heads = NotesMd.outline(text);
    const ol = el("div", "iout");
    ol.id = "sc-ioutline";
    ol.setAttribute("role", "list");
    if (!heads.length) ol.append(el("p", "inone", T("iNoHeads")));
    for (const h of heads) {
      const b = keyed(btn(`io io${h.level}`, h.text || "#", { oline: String(h.line) }), `o:${h.line}`);
      b.setAttribute("role", "listitem");
      b.title = h.text;
      ol.append(b);
    }
    secs.push(section(T("iOutline"), ol));

    const tags = NotesMd.tagsOf(text);
    const tg = el("div", "itags");
    if (!tags.length) tg.append(el("p", "inone", T("iNoTags")));
    // The kit's chips: a click searches the notes for the tag.
    for (const tag of tags) tg.append(keyed(btn("itag g-chip", `#${tag}`, { tag }), `t:${tag}`));
    secs.push(section(T("iTags"), tg));

    const links = NotesMd.linksOf(text);
    const lk = el("div", "ilinks");
    if (!links.length) lk.append(el("p", "inone", T("iNoLinks")));
    for (const l of links.slice(0, 10)) {
      let shown = l.url;
      try {
        const u = new URL(l.url);
        shown = `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
      } catch {
        // Shown as written.
      }
      const b = keyed(btn("ilink", null, { href: l.url }), `h:${l.url}`);
      b.title = l.url;
      const arrow = el("span", "iarrow", "↗");
      arrow.setAttribute("aria-hidden", "true");
      b.append(el("span", "", l.text !== l.url ? l.text : shown), el("span", "ihost", l.text !== l.url ? shown : ""), arrow);
      lk.append(b);
    }
    if (links.length > 10) lk.append(el("p", "inone", T("iMore", { n: num(links.length - 10) })));
    secs.push(section(T("iLinks"), lk));

    box.replaceChildren(...secs);
    caretInfo();
  }

  /** The selection's words and the heading that holds the caret. */
  function caretInfo() {
    if (!S.infoShown()) return;
    const p = S.pad();
    const sel = $("sc-isel");
    const s = p.value.slice(p.selectionStart, p.selectionEnd);
    if (sel) {
      const w = NotesMd.wordCount(s);
      sel.textContent = s ? T("iSel", { w: w === 1 ? T("word") : T("words", { n: num(w) }), c: T("chars", { n: num([...s].length) }) }) : "";
    }
    const line = lineOf(p.value, p.selectionStart);
    const items = $("sc-ioutline")?.querySelectorAll?.(".io") || [];
    let cur = null;
    for (const it of items) if (Number(it.dataset.oline) <= line) cur = it;
    for (const it of items) it.classList.toggle("cur", it === cur);
  }

  // ---- The status bar ----
  /** The line (from 0) that offset `at` of `v` is on. */
  function lineOf(v, at) {
    let n = 0;
    for (let i = v.indexOf("\n"); i >= 0 && i < at; i = v.indexOf("\n", i + 1)) n++;
    return n;
  }
  /** Lines as the editor shows them (an empty note has one, the caret's). */
  const lineCount = (text) => lineOf(text, text.length) + 1;

  /** The words, lines and characters, the length near the limit, the tasks: over the whole text,
   *  so drawn when a note opens and a moment after typing stops, not at each key. */
  function drawCounts() {
    const text = S.text();
    const s = NotesMd.stats(text);
    const count = $("sc-count");
    const n = lineCount(text);
    const parts = [s.words === 1 ? T("word") : T("words", { n: num(s.words) }), n === 1 ? T("line") : T("lines", { n: num(n) }), T("chars", { n: num(s.chars) })];
    count.replaceChildren(el("span", "", parts[0]), el("span", "c-l", ` · ${parts[1]}`), el("span", "c-c", ` · ${parts[2]}`));
    const limit = $("sc-limit");
    limit.textContent = text.length > 15000 ? `${num(text.length)} / ${num(MAX)}` : "";
    limit.classList.toggle("warn", text.length > 19000);
    limit.hidden = !limit.textContent;
    const t = NotesMd.taskStats(text);
    // The checklist's count beside the kit's line icon (no ☑ glyph, which a screen reader spells out).
    $("sc-tasks").replaceChildren(...(t.total ? [icon("check"), `${t.done}/${t.total}`] : []));
    $("sc-tasks").title = t.total ? `${T("iChecklist")}: ${T("iDone", { a: num(t.done), b: num(t.total) })}` : "";
    $("sc-tasks").hidden = !t.total;
  }

  /** The rest of the bar: the zoom, the read view, the saving, the caret. */
  function drawStatus() {
    const wr = S.writer();
    const z = NotesEditor.ZOOM[S.prefs().zoom ?? 2] ?? 1;
    $("sc-zoom").textContent = z === 1 ? "" : `${Math.round(z * 100)}%`;
    $("sc-zoom").hidden = z === 1;
    $("sc-zoom").title = T("zoomReset");
    $("sc-mode").textContent = T("reading");
    $("sc-mode").hidden = !S.reading();
    const saved = $("sc-saved");
    // The dot only beside words: it means "saved" (green), "saving" or "not saved", which the
    // words say, and the tooltip in full where the bar cuts them.
    const words = S.loading() ? T("loading") : S.flash() || statusOf(wr);
    const dot = el("i", "sdot");
    dot.setAttribute("aria-hidden", "true");
    const kids = words ? [dot, el("span", "", words)] : [];
    saved.title = words;
    if (wr?.failed) kids.push(" ", btn("btn link", T("retry"), { retry: "1" }));
    saved.replaceChildren(...kids);
    saved.classList.toggle("err", !!wr?.failed);
    saved.dataset.state = wr?.failed ? "err" : wr?.dirty || wr?.saving ? "busy" : "";
    $("sc-status").classList.toggle("err", !!wr?.failed);
    caretStatus();
  }

  /** Ln and Col of the caret, the selection's length, and a hint when it is in a link. */
  function caretStatus() {
    const p = S.pad();
    const v = p.value;
    const at = p.selectionStart ?? 0;
    const ls = at > 0 ? v.lastIndexOf("\n", at - 1) + 1 : 0;
    const line = lineOf(v, ls) + 1;
    let txt = T("pos", { l: num(line), c: num([...v.slice(ls, at)].length + 1) });
    const n = (p.selectionEnd ?? at) - at;
    if (n > 0) txt += ` · ${T("selN", { n: num([...v.slice(at, p.selectionEnd)].length) })}`;
    else if (S.inLink?.()) txt = T("inLink");
    $("sc-pos").textContent = txt;
    lineActs();
  }

  /** The caret's line's own actions: "→ To-do" on an open task, "→ Lịch âm" on a line with a date (send.js). */
  function lineActs() {
    const box = $("sc-send");
    if (!box) return;
    const sn = S.sendable?.() || {};
    const want = [sn.task && ["toTodo", "hintTask"], sn.dated && ["toCal", "hintDate"]].filter(Boolean);
    const key = want.map(([id]) => id).join(" ");
    if (box.dataset.k !== key) {
      box.dataset.k = key;
      box.replaceChildren(...want.map(([id, hint]) => {
        const cmd = NotesCommands.COMMANDS.find((c) => c.id === id);
        const b = btn("sc-act", T(hint), { send: id });
        b.tabIndex = -1;
        b.title = `${T(cmd.label)} (${NotesCommands.keyText(cmd.keys[0])})`;
        b.setAttribute("aria-label", b.title);
        return b;
      }));
    }
    box.hidden = !want.length;
  }

  return Object.freeze({
    init,
    find: { open, close, next, replace, all, compute, later, click, key, get isOpen() { return F.open; }, get hits() { return F.hits; }, get cur() { return F.cur; } },
    info: { draw: drawInfo, later: infoLater, caret: caretInfo, ago },
    status: { draw: drawStatus, counts: drawCounts, caret: caretStatus },
    lineOf,
  });
})();
