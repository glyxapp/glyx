// The Notes screen (host.mode "panel": the app's page on the dashboard, its own window, or an old
// panel overlay): a toolbar over everything, the notes on the left (a bar that can be closed), the
// chosen note in the middle and its info on the right. The notes and their saving are store.js's;
// the editor is editor.js's, the toolbar and keys commands.js's, the find bar, the info panel and
// the status bar panels.js's. This file holds the note chosen, the list and the moves between.
// Below 640 px (a window from 420 wide) it is one pane at a time, the list or the note
// (#sc[data-pane]); wider, the list beside the note, unless it is closed (#sc[data-side=off]).
//
// Nothing typed is lost to the screen: each note's writer saves a moment after the last key and
// every 2 s while typing goes on, and at once when the field is left, the note changed, renamed,
// pinned or deleted, the page hidden, and before the screen closes (Esc waits for the save).
// Every change the screen makes to the text (a toolbar button, a task ticked, Replace all) goes
// through the field's own insertText, so it is one step of Ctrl+Z and saved like a key; one that
// puts in many lines (insertText takes seconds over thousands) is set at once instead, and its
// Ctrl+Z and Ctrl+Y are the screen's own (bigUndo).
const NotesScreen = (() => {
  const $ = (id) => document.getElementById(id);
  const view = {
    ready: false,
    sel: null, // the chosen note's id
    q: "", // the search
    read: false, // the read view (prefs.preview)
    pane: "note", // which one shows below 640 px
    lastSeen: undefined, // prefs.last as last heard, to tell a card's ask from this page's own
    fresh: null, // a note made here and not written in yet (left empty, it goes again)
    mem: new Map(), // id → { start, end, top }: where the caret and the scroll were in each note
    texts: new Map(), // id → { at, tat, text, sum }: texts read for the search and the summaries
    unsaved: new Map(), // id → the writer of a note left with its text unsaved, kept (and trying) until it is saved
    closing: false,
    forceClose: false,
    drawn: null, // the text the read view shows
    selMem: [0, 0], // the selection last seen while the field had the focus
    composing: false,
    infoSheet: false, // the info panel open over the note (narrow: never remembered)
    opener: null, // what had the focus before a sheet opened
    flash: "", // a passing word in the status bar ("Updated from another window")
    searching: false,
  };
  const local = {}; // prefs set here, ahead of the store's echo
  let writer = null;
  let editor = null;
  const rows = new Map(); // id → the row's parts
  const heads = new Map(); // group key → its header row
  let wired = false;
  let searchRun = 0;
  let flashTimer = 0;
  let quietTimer = 0;
  let knownW = 0; // the screen's width as its ResizeObserver last saw it (0: not yet, measured)
  let footQueued = false;
  // Edits set without insertText (many lines, or the field without the focus): their Undo and Redo.
  const BIG_LINES = 20;
  const undoBig = [];
  const redoBig = [];

  const el = host.el;
  const pad = () => $("sc-pad");
  // Read at each key (the toolbar's states), so never a layout: the ResizeObserver's width.
  const width = () => knownW || $("sc").getBoundingClientRect?.().width || globalThis.innerWidth || 1024;
  const narrow = () => width() < 640;
  const clampZoom = (z) => Math.max(0, Math.min(NotesEditor.ZOOM.length - 1, Number.isInteger(z) ? z : 2));
  /** The screen's options with their defaults (0.2's prefs have only last and preview). */
  function P() {
    const p = { ...Store.prefs(), ...local };
    return { ...p, side: p.side !== false, wrap: p.wrap !== false, ln: !!p.ln, zoom: clampZoom(p.zoom), hl: p.hl !== false, fcase: !!p.fcase, fword: !!p.fword };
  }
  function setPrefs(fields) {
    Object.assign(local, fields);
    Store.setPrefs(fields);
  }
  const text = () => (writer ? writer.text : pad().value);

  const focusPad = (hit) => {
    if (view.read) {
      const b = $("sc-preview-btn");
      return (b && b.offsetParent !== null ? b : $("sc-preview")).focus?.();
    }
    if (narrow()) setPane("note");
    const p = pad();
    p.focus?.({ preventScroll: !!hit });
    if (hit) p.setSelectionRange?.(hit[0], hit[1]);
  };
  function setPane(p) {
    view.pane = p;
    $("sc").dataset.pane = p;
    NotesCommands.refresh();
  }

  /** The notes the list shows: not deleted, matching the search (a #word its tags), pinned first then last edited. */
  const ids = () => NotesMd.order(Store.index());
  function shown() {
    const words = view.q.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return ids();
    const tags = words.filter((w) => w.length > 1 && w.startsWith("#")).map((w) => NotesMd.fold(w.slice(1)));
    const rest = words.filter((w) => !(w.length > 1 && w.startsWith("#"))).join(" ");
    return ids().filter((id) => {
      const e = Store.entry(id);
      const t = textOf(id);
      if (tags.length) {
        const mine = (sumOf(id).tags || NotesMd.tagsOf(t)).map(NotesMd.fold);
        if (!tags.every((x) => mine.some((m) => m.startsWith(x)))) return false;
      }
      return NotesMd.matches(e, t, rest);
    });
  }
  function textOf(id) {
    const e = Store.entry(id);
    if (id === view.sel && writer) return writer.text;
    const c = view.texts.get(id);
    return c && c.at === e?.at ? c.text : "";
  }
  /** What a row says of a note: its entry's summary while it is current, else one made from a text read. */
  function sumOf(id) {
    const e = Store.entry(id);
    if (!e) return {};
    if (id === view.sel && writer?.loaded) return (view.liveSum ??= NotesMd.summary(writer.text));
    if (e.sa === e.at) return e;
    const c = view.texts.get(id);
    if (c && c.at === e.at) return (c.sum ??= NotesMd.summary(c.text));
    return {};
  }

  /**
   * Draws the screen. The first time it opens on the note the card asked for (prefs.last), else
   * the first of the list; later, a card asking again (another page wrote prefs.last) moves it.
   */
  function render() {
    if (!view.ready) return init();
    const last = Store.prefs().last ?? null;
    // Taken once the note is in the index too: a command may name a note it has just made
    // (Today), and the two changes can come one draw apart.
    if (last !== view.lastSeen && (!last || Store.visible(last))) {
      view.lastSeen = last;
      if (last && last !== view.sel) select(last, { focus: true });
    }
    // The chosen note was deleted on another page: the first of the list instead.
    if (view.sel && !Store.visible(view.sel)) select(shown()[0] ?? ids()[0] ?? null);
    else if (!view.sel && !writer && ids().length) select(ids()[0]);
    layout();
    drawList();
    drawNote();
    NotesPanels.info.draw();
  }

  function init() {
    view.ready = true;
    document.documentElement.dataset.surface = host.surface || "page";
    editor = NotesEditor.create({
      ed: $("sc-ed"), scroll: $("sc-scroll"), stack: $("sc-stack"), mir: $("sc-mir"), ta: pad(),
      onCaret: caretChanged, onZoom: zoom, onPointer,
    });
    NotesCommands.build({ bar: $("sc-tbar"), more: $("sc-menu"), heads: $("sc-hmenu"), ctx: api });
    NotesPanels.init(api);
    wire();
    for (const id of ["sc-find", "sc-frow", "sc-sheet", "sc-fail"]) $(id).hidden = true;
    Store.sweep();
    const p = P();
    view.read = !!p.preview;
    view.lastSeen = p.last ?? null;
    editor.setPrefs({ wrap: p.wrap, ln: p.ln, zoom: p.zoom, hl: p.hl });
    $("sc-q").placeholder = T("search");
    $("sc-q").setAttribute("aria-label", T("cSearch"));
    $("sc-rows").setAttribute("aria-label", T("notes"));
    $("sc-ltitle").textContent = T("notes");
    $("sc-title").placeholder = T("addTitle");
    $("sc-title").setAttribute("aria-label", T("title"));
    label($("sc-new"), `${T("newNote")} (Ctrl+N)`);
    $("sc-keys").textContent = T("keys");
    $("sc-preview").setAttribute("aria-label", T("preview"));
    pad().placeholder = T("start");
    // Named for what it holds, not "Notes" (the list's name).
    pad().setAttribute("aria-label", T("body"));
    $("sc-first-h").textContent = T("noNotes");
    $("sc-first-p").textContent = T("noNote");
    $("sc-first-new").textContent = T("newNote");
    $("sc-first-new").title = `${T("newNote")} (Ctrl+N)`;
    // Shown before the caret goes in: the screen is visibility:hidden while busy, and a hidden
    // field takes no focus.
    $("screen").setAttribute("aria-busy", "false");
    layout();
    const all = ids();
    select(p.last && all.includes(p.last) ? p.last : (all[0] ?? null), { focus: true });
    NotesPanels.info.draw();
    // The list's summaries of notes saved before 0.3, read when the page is idle once it is up.
    globalThis.requestIdleCallback?.(() => void backfill(), { timeout: 3000 });
  }

  /** A button's name (its tooltip too) and, when given, its visible text. */
  function label(b, name, text) {
    b.setAttribute("aria-label", name);
    b.title = name;
    if (text != null) b.querySelector?.("span")?.replaceChildren(text);
  }

  /** The columns: the list open or closed, the info panel docked, over the note, or closed. */
  function layout() {
    const w = width();
    const p = P();
    const s = $("sc");
    s.dataset.side = p.side ? "on" : "off";
    const on = infoShown();
    s.dataset.info = !on ? "off" : dockable() ? "dock" : "sheet";
    const hidden = w >= 640 && !p.side;
    const list = $("sc-list");
    list.inert = hidden;
    list.toggleAttribute("aria-hidden", hidden);
    label($("sc-hide"), w < 640 ? `${T("toNote")} (Esc)` : `${T("hideList")} (Ctrl+\\)`);
  }
  const dockable = () => {
    const w = width();
    return w >= 1100 || (w >= 820 && !P().side);
  };
  /** Docked, the panel shows unless it was closed there (prefs.info); over the note, only once opened.
   *  Never while there is no note: it would only say so (not a choice, so nothing is stored). */
  const infoShown = () => !!Store.entry(view.sel) && (dockable() ? P().info ?? true : view.infoSheet);

  /** The list shown (true) or closed; below 640 px the list's pane or the note's. */
  function setSide(on) {
    if (narrow()) {
      setPane(on ? "list" : "note");
      return on ? focusRow() || $("sc-q").focus?.() : focusPad();
    }
    const inList = $("sc-list").contains?.(document.activeElement) || !!document.activeElement?.dataset?.id || document.activeElement === $("sc-q");
    setPrefs({ side: on });
    layout();
    NotesPanels.info.draw();
    NotesCommands.refresh();
    if (!on && inList) focusPad();
  }
  const toggleSide = () => setSide(narrow() ? view.pane !== "list" : !P().side);

  function toggleInfo(force) {
    const on = force ?? !infoShown();
    if (dockable()) setPrefs({ info: on });
    else {
      if (on && !view.infoSheet) view.opener = document.activeElement;
      view.infoSheet = on;
    }
    layout();
    NotesCommands.refresh();
    if (!on) {
      if (!dockable()) (view.opener?.isConnected === false ? pad() : view.opener || pad()).focus?.();
      return;
    }
    NotesPanels.info.draw();
    if (!dockable()) $("sc-iclose").focus?.();
  }
  function outline() {
    toggleInfo(true);
    const first = $("sc-ioutline")?.querySelector?.(".io.cur") || $("sc-ioutline")?.querySelector?.(".io");
    (first || $("sc-iclose")).focus?.();
  }

  /**
   * Chooses note `id` (null: none), saving the one left; `focus` puts the caret in it, `fresh`
   * is a note just made (its field is typed in at once, before its empty text has loaded).
   */
  function select(id, { focus = false, fresh = false } = {}) {
    id = id ?? null;
    if (writer && writer.id === id) {
      if (focus) focusPad();
      return;
    }
    // A title typed and not yet committed is the note left's: committed now, while view.sel is
    // still that note, and the field then holds the new one's, so the next focusout never puts
    // it on another note (drawNote leaves a focused field alone).
    const title = $("sc-title");
    if (view.sel && document.activeElement === title) commitTitle();
    leave();
    view.sel = id;
    view.liveSum = null;
    title.value = Store.entry(id)?.title || "";
    writer = id ? view.unsaved.get(id) || Store.writer(id, { fresh, onChange: onWriter }) : null;
    view.unsaved.delete(id);
    if (id && Store.prefs().last !== id) {
      view.lastSeen = id;
      Store.setPrefs({ last: id });
    }
    const p = pad();
    p.value = writer?.loaded ? writer.text : "";
    p.readOnly = !!writer && !writer.loaded;
    editor?.render(p.value);
    if (writer?.loaded) restore();
    view.drawn = null;
    // The info panel's place depends on there being a note (infoShown).
    if (view.ready) layout();
    drawList();
    drawNote();
    NotesPanels.find.compute();
    NotesPanels.info.draw();
    if (focus) focusPad();
  }

  const scroller = () => (editor && !editor.plain ? $("sc-scroll") : pad());

  /** Lets the chosen note go: where the caret was is kept, what was typed saved. */
  function leave() {
    const old = writer;
    if (!old) return;
    writer = null;
    const p = pad();
    view.mem.set(old.id, { start: p.selectionStart, end: p.selectionEnd, top: scroller().scrollTop });
    // A note made here and left empty goes again, so no "Untitled" stays behind.
    if (view.fresh === old.id) {
      view.fresh = null;
      if (!old.text.trim() && !Store.entry(old.id)?.title?.trim()) {
        old.close();
        return Store.discard(old.id);
      }
    }
    if (!old.dirty) return old.close();
    // What is not saved yet stays with its writer, kept by its note's id: it saves now and goes
    // on trying when that fails (store.js). onWriter closes it once saved; chosen again before
    // that, the note takes it back, text and all.
    view.unsaved.set(old.id, old);
    void old.flush();
  }

  function restore() {
    const p = pad();
    const m = view.mem.get(writer.id);
    const len = p.value.length;
    p.setSelectionRange?.(Math.min(m?.start ?? len, len), Math.min(m?.end ?? len, len));
    scroller().scrollTop = m?.top ?? 0;
  }

  /** The writer's news: its text loaded or changed elsewhere, or its saving moved on. */
  function onWriter(kind, wr) {
    if (wr !== writer) {
      // A note left with its text unsaved: its row's dot says how the saving goes, and the
      // writer is let go once the text is saved.
      if (kind !== "state" || view.unsaved.get(wr.id) !== wr) return;
      const saved = !wr.dirty && !wr.saving;
      if (saved) {
        view.unsaved.delete(wr.id);
        wr.close();
      }
      const r = rows.get(wr.id);
      if (r) r.dot.dataset.state = saved ? "" : wr.failed ? "err" : "dirty";
      return;
    }
    const p = pad();
    if (kind === "load" || kind === "remote") {
      p.readOnly = false;
      view.liveSum = null;
      if (p.value !== wr.text) {
        // Every key goes through the writer, so its text differs from the field's only when it is
        // the newer: loaded, changed by another page while this one rested, or merged with
        // another page's by a save (what was typed here is in it). Shown, the caret kept where
        // it was in the text.
        const [was, s, e, top] = [p.value, p.selectionStart, p.selectionEnd, scroller().scrollTop];
        p.value = wr.text;
        if (kind === "load") restore();
        else {
          p.setSelectionRange?.(NotesMd.moved(s, was, p.value), NotesMd.moved(e, was, p.value));
          scroller().scrollTop = top;
          flash(T("updated"));
        }
      } else if (kind === "load" && !wr.fresh) restore();
      editor.render(p.value);
      drawNote();
      NotesPanels.find.later();
      NotesPanels.info.draw();
    }
    if (kind === "state" && !wr.failed) view.forceClose = false;
    if (kind === "state" && !wr.dirty && !wr.saving) NotesPanels.info.draw();
    if (kind === "state" && !wr.loaded && wr.failed) drawNote();
    drawFoot();
  }

  function flash(t) {
    view.flash = t;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      view.flash = "";
      drawFoot();
    }, 3000);
  }

  function onPadInput() {
    const p = pad();
    // Typed with no note chosen (there are none yet): it becomes one.
    if (!writer) {
      const id = Store.create();
      view.sel = id;
      writer = Store.writer(id, { fresh: true, onChange: onWriter });
      view.lastSeen = id;
      Store.setPrefs({ last: id });
    }
    if (view.fresh === writer.id && p.value.trim()) view.fresh = null;
    drawNone();
    // Drawn now, before the frame is painted: the coloured text never lags the caret.
    editor.render(p.value);
    view.liveSum = null;
    NotesPanels.find.later();
    clearTimeout(quietTimer);
    quietTimer = setTimeout(quiet, 250);
    // The writer's news (onWriter) draws the status bar and the toolbar.
    writer.input(p.value);
    if (p.value.length >= MAX) say(T("full", { n: num(MAX) }));
    drawHead();
  }

  /** A moment after typing stops: the counts, the info panel and the chosen row's second line. */
  function quiet() {
    NotesPanels.status.counts();
    NotesPanels.info.draw();
    if (view.sel && rows.has(view.sel)) row(view.sel);
  }

  /** A new empty note at the top, the caret in it; an empty one just made is that one. */
  function newNote() {
    if (view.q) {
      view.q = "";
      $("sc-q").value = "";
    }
    if (view.read) setView(false);
    if (writer && view.fresh === writer.id && !writer.text.trim()) return focusPad();
    const id = Store.create();
    select(id, { fresh: true });
    view.fresh = id;
    setPane("note");
    focusPad();
    return id;
  }

  function commitTitle() {
    const t = $("sc-title");
    const e = Store.entry(view.sel);
    if (!e) return;
    const title = [...t.value.trim()].slice(0, 120).join("");
    if (title === (e.title || "")) return;
    void writer?.flush();
    Store.put(view.sel, { title }).catch(() => say(T("notSaved")));
    if (title) view.fresh = null;
  }

  function rename() {
    if (!view.sel) return;
    setPane("note");
    $("sc-title").focus?.();
    $("sc-title").select?.();
  }

  function togglePin() {
    const e = Store.entry(view.sel);
    if (!e) return;
    void writer?.flush();
    Store.put(view.sel, { pin: e.pin ? 0 : Date.now() }).catch(() => say(T("notSaved")));
  }

  /**
   * Lets the Assistant read the chosen note in full, or no longer (the entry's `ai`, share.js);
   * said, since what it means depends on Settings › Assistant. Resolves when saved.
   */
  async function toggleAi() {
    const id = view.sel;
    const e = Store.entry(id);
    if (!e || e.gone) return;
    const on = !e.ai;
    try {
      await Store.setAi(id, on);
    } catch {
      return say(T("notSaved"));
    }
    if (!on) return say(T("aiOffSaid"));
    say(NotesShare.marked().includes(id) ? T("aiOn") : T("aiOver", { n: num(NotesShare.MAX_NOTES) }));
  }

  /** Deletes the chosen note with an Undo; the next one in the list is chosen meanwhile. */
  async function del() {
    const id = view.sel;
    if (!id || !Store.entry(id)) return false;
    const list = shown();
    const i = list.indexOf(id);
    const next = list[i + 1] ?? list[i - 1] ?? null;
    const r = await Store.remove(id, say, () => {
      view.fresh = null;
      select(next, { focus: true });
    });
    if (r === "undone") select(id, { focus: true });
    // Deleted for good: a text of it that could not be saved goes with it.
    if (r === true && view.unsaved.has(id)) {
      view.unsaved.get(id).close();
      view.unsaved.delete(id);
    }
    return r;
  }

  /** The read view (true) or the editor, kept for next time. */
  function setView(read = !view.read) {
    view.read = read;
    setPrefs({ preview: read });
    drawNote();
    if (read) focusPad();
    else {
      pad().focus?.();
      if (narrow()) setPane("note");
    }
  }

  /** The edit `e` ({ a, b, text, sel }) through the field's own insertText; false when refused. */
  function edit(e, { keep = false } = {}) {
    const p = pad();
    if (!e || !writer?.loaded || p.readOnly) return false;
    if (p.value.length - (e.b - e.a) + e.text.length > MAX) {
      say(T("full", { n: num(MAX) }));
      return false;
    }
    // The note's pane first (narrow, the list may show): a hidden field takes no focus.
    if (narrow() && view.pane === "list") setPane("note");
    const back = document.activeElement;
    if (back !== p) p.focus?.({ preventScroll: true });
    insert(e.text, e.a, e.b);
    if (e.sel) p.setSelectionRange?.(e.sel[0], e.sel[1]);
    if (back && back !== p && (keep || view.read)) back.focus?.({ preventScroll: true });
    caretChanged();
    return true;
  }
  /** A formatting transform of fmt.js on the selection now. */
  function fmt(name, opt = {}) {
    const p = pad();
    return edit(NotesFmt[name](p.value, p.selectionStart, p.selectionEnd, { ...opt, max: Infinity }));
  }

  /** Ticks or unticks the task on `line`, from the read view's box or the editor's. */
  function toggleTask(line) {
    if (!writer?.loaded) return;
    const p = pad();
    const sel = [p.selectionStart, p.selectionEnd];
    if (!edit(NotesMd.toggleTaskAt(writer.text, line))) return;
    if (view.read) {
      drawNote();
      // The read view is drawn anew, the box that had the focus with it: the focus goes to its new one.
      $("sc-preview").querySelector?.(`input[data-line="${line}"]`)?.focus?.();
    } else p.setSelectionRange?.(sel[0], sel[1]);
  }

  /** A click on a box or (with Ctrl) a link of the editor's coloured layer. */
  function onPointer(hit) {
    if (hit.kind === "cb") return toggleTask(hit.line);
    if (hit.kind === "link") void host.openUrl(hit.url).catch(() => {});
  }

  /** The previous (-1) or next note of the list, round at the ends. */
  function step(dir) {
    const list = shown();
    if (!list.length) return;
    const inPad = document.activeElement === pad();
    // Asked before select() draws the list again, which may take the focused row out of the page.
    const inList = !inPad && !!document.activeElement?.dataset?.id;
    const i = list.indexOf(view.sel);
    select(i < 0 ? list[0] : list[(i + dir + list.length) % list.length], { focus: inPad });
    if (inList) focusRow();
  }
  const focusRow = () => {
    const li = rows.get(view.sel)?.li;
    li?.focus?.();
    return !!li;
  };

  function focusSearch() {
    if (narrow()) setPane("list");
    else if (!P().side) setSide(true);
    $("sc-q").focus?.();
    $("sc-q").select?.();
  }

  function onSearch() {
    view.q = $("sc-q").value;
    drawList();
    if (view.q.trim()) void loadTexts();
  }
  function searchTag(tag) {
    $("sc-q").value = `#${tag}`;
    onSearch();
    focusSearch();
  }

  /** Reads the texts of notes changed since they were read, so the search finds words inside them. */
  async function loadTexts() {
    const run = ++searchRun;
    view.searching = true;
    $("sc-searching").hidden = false;
    for (const id of ids()) {
      const e = Store.entry(id);
      if (!e || id === view.sel || view.texts.get(id)?.at === e.at) continue;
      if (!(await readText(id))) continue;
      if (run !== searchRun) return;
    }
    if (run !== searchRun) return;
    view.searching = false;
    $("sc-searching").hidden = true;
    drawList();
  }
  async function readText(id) {
    const e = Store.entry(id);
    try {
      const h = await Store.body(id);
      view.texts.set(id, { at: e.at, tat: h.value?.at ?? 0, text: String(h.value?.text ?? "") });
      return true;
    } catch {
      // Not readable now: found by its title and first line only.
      return false;
    } finally {
      Store.release(id);
    }
  }

  /** The summaries of notes whose entry has none for their last edit (saved before 0.3, or by 0.2), one note at a time. */
  async function backfill() {
    const idle = () => new Promise((r) => (globalThis.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 1000 }) : r()));
    const out = [];
    for (const id of ids()) {
      // A large index (many notes) is left as it is: the summaries are not worth its room.
      if (Store.big()) return;
      const e = Store.entry(id);
      if (!e || e.sa === e.at) continue;
      if (id === view.sel) {
        if (writer?.loaded && !writer.dirty) out.push({ id, at: writer.savedAt, text: writer.text });
      } else {
        if (view.texts.get(id)?.at !== e.at || view.texts.get(id)?.tat == null) await readText(id);
        const c = view.texts.get(id);
        if (c && c.at === e.at) out.push({ id, at: c.tat, text: c.text });
      }
      if (out.length >= 20 && !(await Store.patchSummaries(out.splice(0)))) return;
      await idle();
    }
    if (out.length) await Store.patchSummaries(out);
  }

  /**
   * Saves everything, then closes the screen on the dashboard. A save that fails keeps it open
   * and says so; Esc again closes anyway. The save is waited for, not only sent: past 20 writes
   * on their way the SDK queues the next, and closing would go before it.
   */
  async function close() {
    if (view.closing) return false;
    view.closing = true;
    if (document.activeElement === $("sc-title")) commitTitle();
    let timer = 0;
    const saved = Store.flushAll();
    const ok = view.forceClose || (await Promise.race([saved, new Promise((r) => (timer = setTimeout(() => r(false), 2000)))]));
    clearTimeout(timer);
    view.closing = false;
    if (!ok) {
      view.forceClose = true;
      say(T("notSavedClose"));
      return false;
    }
    host.closePanel();
    return true;
  }

  /**
   * `text` in place of [a, b), as the field's own typing (one Ctrl+Z step), the caret then at
   * `caret`. Many lines (insertText costs milliseconds a line, seconds over a long note), or a
   * field that has not the focus (insertText types where the focus is), are set at once and
   * remembered for the screen's own Undo.
   */
  function insert(text, a, b, caret) {
    const p = pad();
    const before = p.value;
    const sel = [p.selectionStart, p.selectionEnd];
    p.setSelectionRange(a, b);
    let done = false;
    if (document.activeElement === p && newlines(text) <= BIG_LINES) {
      try {
        done = !!document.execCommand?.("insertText", false, text);
      } catch {
        done = false;
      }
    }
    if (!done) p.setRangeText(text, a, b, "end");
    if (caret != null) p.setSelectionRange(caret, caret);
    if (done) return; // insertText fires input itself.
    undoBig.push({ before, after: p.value, sel, selAfter: [p.selectionStart, p.selectionEnd] });
    if (undoBig.length > 20) undoBig.shift();
    redoBig.length = 0;
    onPadInput();
  }
  function newlines(t) {
    let n = 0;
    for (let i = t.indexOf("\n"); i >= 0 && n <= BIG_LINES; i = t.indexOf("\n", i + 1)) n++;
    return n;
  }
  /** Undoes (or with `redo` redoes) the last edit insert() set itself, when the note is as that
   *  edit left it; false when it is not (the field's own Undo then). */
  function bigUndo(redo = false) {
    const p = pad();
    const from = redo ? redoBig : undoBig;
    const r = from.at(-1);
    if (!r || p.readOnly || p.value !== (redo ? r.before : r.after)) return false;
    from.pop();
    (redo ? undoBig : redoBig).push(r);
    const d = NotesMd.diff(p.value, redo ? r.after : r.before);
    if (d) p.setRangeText(d.text, d.a, d.b, "end");
    const [x, y] = redo ? r.selAfter : r.sel;
    p.setSelectionRange(x, y);
    onPadInput();
    caretChanged();
    return true;
  }
  function lineAt(p) {
    const v = p.value;
    const start = p.selectionStart > 0 ? v.lastIndexOf("\n", p.selectionStart - 1) + 1 : 0;
    const nl = v.indexOf("\n", p.selectionStart);
    return { start, end: nl < 0 ? v.length : nl, text: v.slice(start, nl < 0 ? v.length : nl) };
  }
  // The field's own keys: Enter goes on with a list, Tab indents a list line (every line of a
  // selection over several), Shift+Tab outdents it.
  function padKey(e) {
    const p = pad();
    if (p.readOnly || e.ctrlKey || e.metaKey || e.altKey) return;
    const line = lineAt(p);
    if (e.key === "Enter" && !e.shiftKey && p.selectionStart === p.selectionEnd) {
      const next = NotesMd.continueList(line.text);
      // The caret before the item's words (at its start, or in its "- " or "1. "): the field's own
      // Enter, which pushes the item down as it is.
      const mark = /^\s*(?:[-*+](?:\s+\[[ xX]\])?|\d{1,9}[.)])\s+/.exec(line.text)?.[0].length ?? 0;
      if (next == null || p.selectionStart - line.start < mark) return;
      e.preventDefault();
      if (next === "end") return insert("", line.start, line.end, line.start);
      const at = p.selectionStart;
      return insert(`\n${next}`, at, at, at + 1 + next.length);
    }
    if (e.key !== "Tab") return;
    const s = p.selectionStart;
    if (p.value.slice(s, p.selectionEnd).includes("\n")) {
      e.preventDefault();
      return void fmt(e.shiftKey ? "outdent" : "indent");
    }
    if (NotesMd.isItem(line.text)) {
      e.preventDefault();
      if (!e.shiftKey) return insert("  ", line.start, line.start, s + 2);
      const cut = /^ {1,2}|^\t/.exec(line.text)?.[0].length || 0;
      if (cut) insert("", line.start, line.start + cut, Math.max(line.start, s - cut));
      return;
    }
    // Shift+Tab leaves the field; Tab indents, as on the card.
    if (e.shiftKey) return;
    e.preventDefault();
    insert("  ", s, p.selectionEnd);
  }

  const inFind = (t) => t?.id === "sc-fq" || t?.id === "sc-fr" || !!t?.closest?.(".sc-find");
  const sheetOpen = () => !$("sc-sheet").hidden;

  /** Esc: a menu, the find bar, the info sheet, the search or the title, the list (narrow), then closes. */
  function escape(target) {
    if (NotesCommands.closeMenus()) return;
    if (sheetOpen()) return closeSheet();
    if (NotesPanels.find.isOpen && (target === pad() || inFind(target) || $("sc-tbar").contains?.(target))) return NotesPanels.find.close();
    if (infoShown() && !dockable()) return toggleInfo(false);
    const q = $("sc-q");
    const t = $("sc-title");
    if (target === q) {
      if (q.value) {
        q.value = "";
        onSearch();
      } else focusPad();
      return;
    }
    if (target === t) {
      t.value = Store.entry(view.sel)?.title || "";
      return focusPad();
    }
    if ($("sc-tbar").contains?.(target)) return focusPad();
    if (narrow() && view.pane === "note") {
      setPane("list");
      return focusRow();
    }
    // A window closes on its own ✕ (which also saves: the page hides first).
    if (host.surface !== "window") void close();
  }

  /** Tab kept inside an open sheet (the shortcuts, or the info panel over the note). */
  function trap(e, box) {
    if (e.key !== "Tab" || !box?.querySelectorAll) return false;
    const list = [...box.querySelectorAll("button,input,[tabindex]")].filter((n) => !n.disabled && n.offsetParent !== null && n.tabIndex !== -1);
    if (!list.length) return false;
    const i = list.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : i === list.length - 1) {
      e.preventDefault();
      list[e.shiftKey ? list.length - 1 : 0].focus();
    }
    return true;
  }

  /**
   * The keys, for the whole screen: the commands' first (commands.js), then the list's and the
   * fields' own. A key that composes text (a Vietnamese input method) is none of them.
   */
  function onKey(e) {
    if (host.mode !== "panel" || !view.ready || e.isComposing || e.keyCode === 229) return;
    const k = e.key?.length === 1 ? e.key.toLowerCase() : e.key;
    const target = e.target;
    const go = (fn) => {
      e.preventDefault();
      fn();
    };
    if (k === "Escape") return go(() => escape(target));
    if (sheetOpen()) return void trap(e, $("sc-sheet"));
    if (infoShown() && !dockable() && trap(e, $("sc-info"))) return;
    if (NotesPanels.find.key(e)) return;
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    // Undo and Redo in the read view: the field's, under it.
    if (view.read && mod && (k === "z" || k === "y") && !inFind(target) && target !== $("sc-q") && target !== $("sc-title")) return go(() => (k === "y" || e.shiftKey ? redo() : undo()));
    // Ctrl+Z and Ctrl+Y in the note after an edit the screen set itself: its own Undo, else the field's.
    if (mod && (k === "z" || k === "y") && target === pad() && bigUndo(k === "y" || e.shiftKey)) return void e.preventDefault();
    const inList = target === $("sc-q") || !!target?.dataset?.id;
    const inEditor = target === pad() || !!$("sc-tbar").contains?.(target);
    const cmd = NotesCommands.match(e, inEditor);
    // Ctrl+F in the list searches the notes, as it did before the note had a find of its own.
    if (cmd?.id === "find" && inList) return go(focusSearch);
    if (cmd) return go(() => NotesCommands.run(cmd));
    if (target === pad()) return padKey(e);
    if (target === $("sc-title") && k === "Enter") return go(() => (commitTitle(), focusPad()));
    if (target === $("sc-q") && (k === "Enter" || k === "ArrowDown")) {
      const first = shown()[0];
      if (!first) {
        if (k === "Enter" && view.q.trim()) go(() => createFromSearch());
        return;
      }
      return go(() => (k === "Enter" ? select(first, { focus: true }) : (select(first), focusRow())));
    }
    // In the list: ↑/↓ move through it, Home/End to its ends, Enter goes to the note, Delete deletes it.
    if (target?.dataset?.id && !mod && !e.altKey) {
      if (k === "ArrowUp" || k === "ArrowDown") return go(() => step(k === "ArrowUp" ? -1 : 1));
      if (k === "Home" || k === "End") {
        const list = shown();
        return go(() => (select(k === "Home" ? list[0] : list.at(-1)), focusRow()));
      }
      if (k === "Enter") return go(() => select(target.dataset.id, { focus: true }));
      if (k === "Delete") return go(() => void del());
    }
  }

  function createFromSearch() {
    const q = view.q.trim();
    newNote();
    if (q) insert(q, 0, pad().value.length);
  }

  // ---- The list ----
  const monthFmt = () => new Intl.DateTimeFormat(host.locale, { month: "long", year: "numeric", timeZone: "UTC" });
  function header(key) {
    let li = heads.get(key);
    if (!li) {
      li = el("li", "sc-grp");
      li.setAttribute("role", "presentation");
      li.dataset.grp = key;
      const name = { pin: "grPinned", today: "grToday", yesterday: "grYesterday", week: "grWeek", month: "grMonth" }[key];
      li.textContent = name ? T(name) : monthFmt().format(Date.UTC(+key.slice(2, 6), +key.slice(7, 9) - 1, 15));
      heads.set(key, li);
    }
    return li;
  }

  function drawList() {
    const list = shown();
    const keep = new Set(list);
    for (const id of [...rows.keys()]) if (!keep.has(id)) rows.delete(id);
    const grouped = !view.q.trim();
    const now = Date.now();
    const lis = [];
    let g = null;
    for (const id of list) {
      if (grouped) {
        const e = Store.entry(id);
        const key = e.pin ? "pin" : NotesMd.groupOf(e.at || e.made || now, now, host.timeZone);
        if (key !== g) lis.push(header((g = key)));
      }
      lis.push(row(id));
    }
    // Put in again only when the order changed: taking a row out of the page drops its focus,
    // and this runs on each save's echo and every minute. A row that had the focus gets it back.
    const box = $("sc-rows");
    const kids = box.children;
    if (kids.length !== lis.length || lis.some((li, i) => kids[i] !== li)) {
      const had = box.contains?.(document.activeElement) ? document.activeElement?.dataset?.id : null;
      box.replaceChildren(...lis);
      if (had) rows.get(had)?.li.focus?.();
    }
    const all = ids().length;
    $("sc-lcount").textContent = view.q.trim() ? T("nOf", { a: num(list.length), b: num(all) }) : all ? num(all) : "";
    const none = $("sc-none");
    const acts = $("sc-none-acts");
    const q = view.q.trim();
    // A search that finds nothing says so in the list; no notes at all is said where the first
    // will be typed (drawNone), and the list stays empty.
    const empty = !list.length && (!!q || !!all);
    none.textContent = !empty ? "" : q ? T("noMatch", { q }) : T("noNotes");
    none.hidden = !empty;
    $("sc-empty").hidden = !empty;
    const act = (text, data, cls = "btn") => {
      const b = el("button", cls, text);
      b.type = "button";
      b.dataset[data] = "1";
      return b;
    };
    if (!empty) acts.replaceChildren();
    else if (q) acts.replaceChildren(act(T("clearSearch"), "clear", "btn"), act(T("createQ", { q }), "create", "btn primary"));
    else acts.replaceChildren(act(T("newNote"), "newnote", "btn primary"), el("span", "sc-or", T("orType")));
    drawNone();
    if (q) found(list.length);
  }

  /** No notes at all (and nothing typed yet): the empty state over the field, the toolbar's
   *  formatting and the info panel out of the way (screen.css .sc[data-none]). */
  function drawNone() {
    const none = !writer && !ids().length;
    const s = $("sc");
    if (s.hasAttribute("data-none") === none) return;
    s.toggleAttribute("data-none", none);
    $("sc-first").hidden = !none;
    pad().placeholder = none ? "" : T("start");
    layout();
    NotesCommands.refresh();
  }

  // How many notes a search found, said to a screen reader once the typing (and the reading of
  // the notes' texts) settles: the list itself changes silently.
  let foundTimer = 0;
  function found(n) {
    clearTimeout(foundTimer);
    if (!host.ui?.announce) return;
    foundTimer = setTimeout(() => {
      if (view.q.trim() && !view.searching) host.ui.announce(n === 1 ? T("found1") : T("found", { n: num(n) }));
    }, 700);
  }

  /** One of index.html's line icons (#i-<name>), hidden from a screen reader unless named. */
  const svgIcon = (name, cls) => {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS ? document.createElementNS(NS, "svg") : document.createElement("svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    if (cls) svg.classList.add(cls);
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS ? document.createElementNS(NS, "use") : document.createElement("use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  };
  const pinIcon = () => svgIcon("pin", "rpin");

  /** A list row, made once per note and changed only where it differs. */
  function row(id) {
    const e = Store.entry(id);
    let r = rows.get(id);
    if (!r) {
      const li = el("li", "sc-row");
      li.dataset.id = id;
      li.setAttribute("role", "option");
      li.tabIndex = -1;
      r = { li, pin: pinIcon(), name: el("span", "sc-rname"), ai: svgIcon("spark", "sc-rai"), time: el("span", "sc-rtime"), snip: el("span", "sc-rsnip"), tags: el("span", "sc-rtags"), task: el("span", "sc-rtask"), tasks: el("span", ""), dot: el("i", "sc-rdot") };
      // The Assistant's mark: a picture with a name, read with the row.
      r.ai.removeAttribute("aria-hidden");
      r.ai.setAttribute("role", "img");
      r.ai.setAttribute("aria-label", T("aiMark"));
      if (document.createElementNS) {
        const tip = document.createElementNS("http://www.w3.org/2000/svg", "title");
        tip.textContent = T("aiMark");
        r.ai.append(tip);
      }
      r.task.append(svgIcon("check"), r.tasks);
      const top = el("div", "r1");
      top.append(r.pin, r.name, r.ai, r.time);
      const bottom = el("div", "r2");
      bottom.append(r.snip, r.tags, r.task, r.dot);
      li.append(top, bottom);
      rows.set(id, r);
    }
    const live = id === view.sel && writer && !String(e.title || "").trim() ? NotesMd.headOf(writer.text) : "";
    const name = live || NotesMd.nameOf(e) || T("untitled");
    if (r.name.textContent !== name) r.name.textContent = name;
    const time = e.at ? when(e.at) : "";
    if (r.time.textContent !== time) r.time.textContent = time;
    r.pin.toggleAttribute?.("hidden", !e.pin);
    r.ai.toggleAttribute?.("hidden", !e.ai);
    r.ai.hidden = !e.ai;
    const sum = sumOf(id);
    if (view.q.trim()) {
      const ex = NotesMd.excerpt(textOf(id), view.q);
      const kids = [];
      let at = 0;
      for (const [a, b] of ex.marks) {
        kids.push(ex.s.slice(at, a), el("mark", "", ex.s.slice(a, b)));
        at = b;
      }
      kids.push(ex.s.slice(at));
      r.snip.replaceChildren(...(ex.s ? kids.filter((k) => k !== "") : [sum.snip || ""]));
    } else if (r.snip.textContent !== (sum.snip || "")) r.snip.textContent = sum.snip || "";
    const tags = (sum.tags || []).slice(0, 2).map((t) => `#${t}`).join(" ");
    if (r.tags.textContent !== tags) r.tags.textContent = tags;
    const [d, t] = sum.tasks || [0, 0];
    r.tasks.textContent = t ? `${d}/${t}` : "";
    r.task.classList.toggle("all", !!t && d === t);
    r.task.hidden = !t;
    const wr = id === view.sel ? writer : view.unsaved.get(id);
    r.dot.dataset.state = wr?.failed ? "err" : wr?.dirty || wr?.saving ? "dirty" : "";
    const sel = id === view.sel;
    r.li.classList.toggle("sel", sel);
    r.li.classList.toggle("pinned", !!e.pin);
    r.li.classList.toggle("untitled", !live && !NotesMd.nameOf(e));
    r.li.classList.toggle("two", !!(r.snip.textContent || tags || t));
    r.li.setAttribute("aria-selected", String(sel));
    r.li.tabIndex = sel ? 0 : -1;
    return r.li;
  }

  /** The chosen row's name while the note has no title: its first line, as it is typed. (The
   *  title field's hint is "Add a title": the heading is right under it already.) */
  function drawHead() {
    const e = Store.entry(view.sel);
    const r = rows.get(view.sel);
    if (r && e && writer?.loaded && !String(e.title || "").trim()) r.name.textContent = NotesMd.headOf(writer.text) || T("untitled");
  }

  function drawNote() {
    const e = Store.entry(view.sel);
    const s = $("sc");
    const t = $("sc-title");
    t.disabled = !e;
    if (document.activeElement !== t) t.value = e?.title || "";
    drawHead();
    s.dataset.view = view.read ? "read" : "edit";
    $("sc-preview").hidden = !view.read;
    pad().tabIndex = view.read ? -1 : 0;
    if (view.read) drawPreview();
    s.dataset.pane = view.pane;
    const loading = !!writer && !writer.loaded && !writer.failed;
    $("sc-ed").toggleAttribute("data-loading", loading);
    pad().placeholder = loading || $("sc").hasAttribute("data-none") ? "" : T("start");
    const fail = $("sc-fail");
    const failed = !!writer && !writer.loaded && !!writer.failed;
    fail.hidden = !failed;
    NotesPanels.status.counts();
    if (failed) {
      const b = el("button", "btn link", T("retry"));
      b.type = "button";
      b.dataset.reload = "1";
      // What to do in the words; the code, for a report, in the tooltip.
      const msg = el("span", "", T("loadFailed"));
      msg.title = T("errCode", { code: writer.failed });
      fail.replaceChildren(msg, " ", b);
    }
    drawFoot();
  }

  function drawPreview() {
    const text = writer ? writer.text : "";
    if (view.drawn === text) return;
    view.drawn = text;
    $("sc-preview").replaceChildren(...NotesMd.render(document, text));
  }

  /** The status bar, the toolbar's states, the chosen row's dot and the "Edited" hint: once a
   *  frame however many times it is asked (each key asks more than once). */
  function drawFoot() {
    if (typeof requestAnimationFrame !== "function") return drawFootNow();
    if (footQueued) return;
    footQueued = true;
    requestAnimationFrame(() => {
      footQueued = false;
      drawFootNow();
    });
  }
  function drawFootNow() {
    NotesPanels.status.draw();
    NotesCommands.refresh();
    const r = rows.get(view.sel);
    if (r) r.dot.dataset.state = writer?.failed ? "err" : writer?.dirty || writer?.saving ? "dirty" : "";
    const e = Store.entry(view.sel);
    const at = writer?.savedAt || e?.at;
    // "Edited 2 min ago" beside the title (wide: under it, with " · Saved", "Saving…" or "Not saved").
    // Beside it the line steps aside while typing; under it, it says "just now" and "Saving…".
    const busy = !!(writer?.dirty || writer?.saving);
    const meta = $("sc-edited");
    $("sc-ewhen").textContent = e && at ? T("edited", { when: busy ? T("justNow") : NotesPanels.info.ago(at) }) : "";
    $("sc-estate").textContent = !e || !writer?.loaded ? "" : writer.failed ? T("notSaved") : busy ? T("saving") : T("savedShort");
    meta.dataset.state = writer?.failed ? "err" : busy ? "busy" : "";
    if (view.read && writer && view.drawn !== writer.text) drawPreview();
  }

  /** The caret or the selection moved (once a frame): what shows where it is. */
  function caretChanged() {
    const p = pad();
    if (document.activeElement === p) view.selMem = [p.selectionStart, p.selectionEnd];
    NotesPanels.status.caret();
    NotesPanels.info.caret();
    NotesCommands.refresh();
  }

  /** The commands' view of the screen now: what is pressed, what can run. */
  function state() {
    const p = pad();
    const e = Store.entry(view.sel);
    const v = p.value;
    const at = p.selectionStart ?? 0;
    const ls = at > 0 ? v.lastIndexOf("\n", at - 1) + 1 : 0;
    const le = v.indexOf("\n", ls);
    const line = editor ? editor.tokensAt(NotesPanels.lineOf(v, ls), v.slice(ls, le < 0 ? v.length : le)) : { cls: "", toks: [] };
    const tok = new Set();
    let pos = 0;
    const col = at - ls;
    for (const [c, s] of line.toks) {
      if ((col > pos && col <= pos + s.length) || (col === 0 && pos === 0)) for (const x of c.split(" ")) tok.add(x);
      pos += s.length;
      if (pos >= col && col > 0) break;
    }
    const p2 = P();
    return {
      note: !!e,
      // Narrow with the list showing, the note is hidden: nothing edits it unseen.
      editable: !!e && !!writer?.loaded && !view.read && !p.readOnly && !(narrow() && view.pane === "list"),
      loading: !!writer && !writer.loaded,
      read: view.read,
      sel: p.selectionStart !== p.selectionEnd,
      tok,
      level: Number(/\bh(\d)\b/.exec(line.cls)?.[1] || 0),
      kind: /\btask\b/.test(line.cls) ? "task" : /\bul\b/.test(line.cls) ? "ul" : /\bol\b/.test(line.cls) ? "ol" : null,
      pin: !!e?.pin,
      ai: !!e?.ai,
      wrap: p2.wrap,
      ln: p2.ln,
      hl: p2.hl,
      zoom: p2.zoom,
      side: narrow() ? view.pane === "list" : p2.side,
      info: infoShown(),
      find: NotesPanels.find.isOpen,
      dirty: !!(writer?.dirty || writer?.saving),
      failed: !!writer?.failed,
      tasks: /\[[ xX]\]/.test(v),
      // Put on dashboard: a note that is there (not deleted, its text loaded), where the host can add a card.
      dash: !!e && !e.gone && !!writer?.loaded && typeof host.addCard === "function",
      ...sendable(),
    };
  }

  /** What the caret's line (or the selection) can go to (send.js): an open task to To-do, a date
   *  to Lịch âm; nothing while the note loads, in the read view, or when the host cannot send. */
  function sendable() {
    const p = pad();
    if (!writer?.loaded || view.read || !NotesSend.can()) return { task: false, dated: false };
    return NotesSend.at(p.value, p.selectionStart ?? 0, p.selectionEnd ?? 0, NotesMd.nameOf(Store.entry(view.sel)));
  }
  /** Sends that to "todo" or "cal"; the toast (or the window's line) says how it went, and Retry
   *  or Send the rest is offered in the frame's own line, where a click is this frame's gesture. */
  function send(kind) {
    const p = pad();
    return NotesSend.send(kind, { text: p.value, a: p.selectionStart, b: p.selectionEnd, title: NotesMd.nameOf(Store.entry(view.sel)), say, ask: sayHere });
  }

  /**
   * Puts the chosen note on the dashboard as a card of its own (host.addCard, its options naming
   * the note), saved first, so the card shows what is typed here: the host raises the main window
   * and asks which page and how big, or whether to show the card already there. Resolves what the
   * host answered, or null when nothing was asked (not saved, or refused, which is said).
   */
  async function toDashboard() {
    const id = view.sel;
    if (!Store.entry(id) || typeof host.addCard !== "function") return null;
    if (document.activeElement === $("sc-title")) commitTitle();
    if (!(await Store.flushAll())) {
      say(T("notSaved"));
      return null;
    }
    const e = Store.entry(id);
    if (!e || e.gone) return null;
    const title = [...(NotesMd.nameOf(e) || T("untitled"))].slice(0, 80).join("").trim();
    try {
      return await host.addCard({ config: { name: id }, title });
    } catch (err) {
      say(T("notOnDash"), undefined, err?.message || String(err));
      return null;
    }
  }

  // The message line (#sc-msg) in a window of its own: host.toast draws in the main window, which
  // is often behind this one or in the tray, so "Deleted", Undo and a failed save would go unseen.
  // On the dashboard the toast is where the user looks. One message at a time, for about 8 s.
  const MSG_MS = 8000;
  let msgTimer = 0;
  let msgDone = null; // resolves the message shown: true when its Undo was used

  /**
   * Says `text`, with an `action` button when given; resolves true when the action was used.
   * `detail` is the raw reason of a failure (another package's or the host's words): the message
   * line's tooltip in a window; a toast has none, so it goes to the console there.
   */
  function say(text, action, detail) {
    if (host.surface !== "window") {
      if (detail) console.warn(`Notes: ${text}`, detail);
      // A toast the host did not show (over its few a minute: null) is said on the line here when
      // it asked something: read as "Undo not used", the sixth note deleted within a minute was
      // gone for good at once, with no Undo anywhere.
      return host.toast(text, action ? { action } : undefined).then((used) => (used === null && action ? sayHere(text, action, detail) : used));
    }
    return sayHere(text, action, detail);
  }
  /** The same in the message line on any surface: for an action whose click must be this frame's
   *  gesture (a toast's click activates the main window, not this frame). */
  function sayHere(text, action, detail) {
    unsay(false);
    const msg = el("span", "", text);
    if (detail) msg.title = detail;
    const kids = [msg];
    if (action) {
      const b = el("button", "btn link", action);
      b.type = "button";
      b.dataset.undo = "1";
      kids.push(" ", b);
    }
    $("sc-msg").replaceChildren(...kids);
    return new Promise((resolve) => {
      msgDone = resolve;
      msgTimer = setTimeout(() => unsay(false), MSG_MS);
    });
  }

  /** Clears the message line, answering what it asked with `used`. */
  function unsay(used) {
    clearTimeout(msgTimer);
    const done = msgDone;
    msgDone = null;
    $("sc-msg").replaceChildren();
    done?.(used);
  }

  // ---- What the toolbar's commands do ----
  function undo(redo = false) {
    const p = pad();
    const back = document.activeElement;
    p.focus?.({ preventScroll: true });
    if (bigUndo(redo)) {
      if (view.read && back && back !== p) back.focus?.({ preventScroll: true });
      return;
    }
    try {
      document.execCommand?.(redo ? "redo" : "undo");
    } catch {
      // Nothing to undo.
    }
    if (view.read && back && back !== p) back.focus?.({ preventScroll: true });
  }
  const redo = () => undo(true);
  const selected = () => pad().value.slice(pad().selectionStart, pad().selectionEnd);
  function copy() {
    const s = selected();
    if (s) void host.clipboard.write(s).catch(() => {});
  }
  /** Cuts the selection as it is now: once copied, that text goes (none other, if it moved meanwhile). */
  function cut() {
    const p = pad();
    const [a, b] = [p.selectionStart, p.selectionEnd];
    const s = p.value.slice(a, b);
    if (!s) return;
    void host.clipboard.write(s).then(() => {
      if (p.value.slice(a, b) === s) edit({ a, b, text: "", sel: [a, a] });
    }).catch(() => {});
  }
  /** Pastes over the selection of the moment it was asked, or the one now if the note changed meanwhile. */
  function paste() {
    const p = pad();
    const [v, a, b] = [p.value, p.selectionStart, p.selectionEnd];
    globalThis.navigator?.clipboard?.readText?.().then((t) => {
      const [x, y] = p.value === v ? [a, b] : [p.selectionStart, p.selectionEnd];
      edit({ a: x, b: y, text: t, sel: [x + t.length, x + t.length] });
    }, () => say(T("cPasteHint")));
  }
  function stamp() {
    const str = new Intl.DateTimeFormat(host.locale, { dateStyle: "medium", timeStyle: "short", timeZone: host.timeZone }).format(Date.now());
    fmt("stamp", { str });
  }
  function zoom(d) {
    const z = d === 0 ? 2 : clampZoom(P().zoom + d);
    setPrefs({ zoom: z });
    editor.setPrefs({ zoom: z });
    drawFoot();
  }
  function toggle(key) {
    const on = !P()[key];
    setPrefs({ [key]: on });
    editor.setPrefs({ [key]: on });
    drawFoot();
  }
  function moveDone() {
    const p = pad();
    edit(NotesMd.moveDone(p.value, p.value.slice(0, p.selectionStart).split("\n").length - 1));
  }
  function copyAll() {
    if (!writer) return;
    void host.clipboard.write(writer.text).then(() => say(T("copied")), () => {});
  }
  function saveNow() {
    if (document.activeElement === $("sc-title")) commitTitle();
    Store.flushAll().then((ok) => ok || say(T("notSaved")));
  }
  function gotoLine(i) {
    const p = pad();
    const lines = p.value.split("\n");
    let at = 0;
    for (let k = 0; k < i && k < lines.length; k++) at += lines[k].length + 1;
    if (view.read) setView(false);
    if (narrow()) setPane("note");
    p.focus?.({ preventScroll: true });
    p.setSelectionRange?.(at, at);
    editor.reveal(i, 1 / 3);
    caretChanged();
  }
  function openSheet() {
    view.opener = document.activeElement;
    const close = NotesCommands.sheet($("sc-sheet"));
    $("sc-sheet").hidden = false;
    close.focus?.();
  }
  function closeSheet() {
    $("sc-sheet").hidden = true;
    (view.opener || pad()).focus?.();
  }
  /** Before an editing command from a button or the menu: the caret back in the note where it was. */
  function prepare() {
    const p = pad();
    if (narrow() && view.pane === "list") setPane("note");
    if (view.read || document.activeElement === p) return;
    p.focus?.({ preventScroll: true });
    p.setSelectionRange?.(view.selMem[0], view.selMem[1]);
  }

  // What commands.js and panels.js reach of the screen.
  const api = {
    state, prepare, fmt, edit, stamp, newNote, saveNow, cut, copy, paste, undo, redo, zoom, toggle, moveDone, copyAll, rename, togglePin, toggleAi,
    noteId: () => view.sel,
    find: (rep) => NotesPanels.find.open(rep),
    findStep: (dir) => NotesPanels.find.next(dir),
    headingMenu: () => NotesCommands.headingMenu(),
    toggleSide, toggleInfo, outline, toggleRead: () => setView(), sheet: openSheet, del: () => void del(), searchNotes: focusSearch, step,
    toolbar: () => NotesCommands.focusBar(),
    today: () => NotesQuick.openToday(),
    sendable, sendTask: () => send("todo"), sendDate: () => send("cal"), toDashboard,
    pad, root: () => $("sc"), editor: () => editor, writer: () => writer, entry: () => Store.entry(view.sel), text,
    prefs: P, setPrefs, focusPad, infoShown, docked: dockable, reading: () => view.read, loading: () => !!writer && !writer.loaded && !writer.failed,
    flash: () => view.flash, composing: () => view.composing || !!editor?.composing,
    inLink: () => {
      if (view.read) return false;
      const st = state();
      return st.tok.has("lk") || st.tok.has("url");
    },
  };

  function onClick(e) {
    if (e.target?.id === "sc-main" && $("sc").dataset.info === "sheet") return toggleInfo(false);
    const t = e.target?.closest?.("button,[data-id]");
    if (!t || t.disabled) return;
    if (t.dataset.id) {
      select(t.dataset.id, { focus: true });
      return setPane("note");
    }
    if (t.dataset.cmd) return NotesCommands.click(t);
    if (/^sc-f(prev|next|case|word|rep|close|one|all)$/.test(t.id)) return NotesPanels.find.click(t);
    const d = t.dataset;
    if (t.id === "sc-new" || t.id === "sc-first-new" || d.newnote) return void newNote();
    if (t.id === "sc-hide") return setSide(false);
    if (t.id === "sc-keys") return openSheet();
    if (t.id === "sc-iclose") return toggleInfo(false);
    if (t.id === "sc-zoom") return zoom(0);
    if (d.sheet) return closeSheet();
    if (d.undo) {
      unsay(true);
      return focusPad();
    }
    if (d.retry) return void writer?.flush();
    if (d.send) return void NotesCommands.run(d.send);
    if (d.reload && view.sel) {
      const id = view.sel;
      writer?.close();
      writer = null;
      view.sel = null;
      return select(id, { focus: true });
    }
    if (d.oline != null) return gotoLine(Number(d.oline));
    if (d.tag) return searchTag(d.tag);
    if (d.href) return void host.openUrl(d.href).catch(() => {});
    if (d.movedone) return moveDone();
    if (d.ai) return void toggleAi();
    if (d.clear) {
      $("sc-q").value = "";
      onSearch();
      return $("sc-q").focus?.();
    }
    if (d.create) return createFromSearch();
  }

  function onInput(e) {
    if (e.target === pad()) onPadInput();
    else if (e.target?.id === "sc-q") onSearch();
    else if (e.target?.id === "sc-fq") NotesPanels.find.later();
  }

  function onChange(e) {
    const t = e.target;
    if (t?.dataset?.line != null) toggleTask(Number(t.dataset.line));
    else if (t?.id === "sc-title") commitTitle();
  }

  function onFocusOut(e) {
    if (e.target === pad()) void writer?.flush();
    else if (e.target?.id === "sc-title") commitTitle();
  }

  /** A button keeps the caret where it is: the field keeps its focus and its selection. Not while
   *  composing: the field's blur commits the composition first, then the command puts the caret back. */
  function onMouseDown(e) {
    if (e.target?.closest?.(".tb, .mi, .sc-act") && !view.composing) e.preventDefault();
  }

  function onDblClick(e) {
    const b = e.target?.closest?.("#sc-preview [data-src]");
    if (!b || e.target?.closest?.("input,a")) return;
    gotoLine(Number(b.dataset.src));
  }

  /** The listeners, once: delegated on the screen, the keys on the document. */
  function wire() {
    if (wired) return;
    wired = true;
    const root = $("screen");
    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener("mousedown", onMouseDown);
    root.addEventListener("dblclick", onDblClick);
    root.addEventListener("compositionstart", () => (view.composing = true));
    root.addEventListener("compositionend", () => (view.composing = false));
    document.addEventListener("keydown", onKey);
    // A title being typed is committed when the field is left; a page that is hidden or closes
    // with the caret still in it (the window's own ✕, the dashboard hidden by its hotkey) may get
    // no such event, so it is committed then too, with the texts (store.js). Esc still takes it back.
    Store.onLeave(() => document.activeElement === $("sc-title") && view.sel && commitTitle());
    if (typeof ResizeObserver === "function") {
      let was = null;
      new ResizeObserver(() => {
        knownW = $("sc").getBoundingClientRect().width;
        const w = width();
        const key = `${w < 640}${w >= 820}${w >= 1100}`;
        if (key === was) return;
        was = key;
        layout();
        NotesPanels.info.draw();
        NotesCommands.refresh();
      }).observe($("sc"));
    }
  }

  return Object.freeze({
    render, select, newNote, backfill, del, rename, commitTitle, togglePin, toggleAi, togglePreview: setView, setView, setSide, toggleInfo, toggleTask, step, close, onKey, say, shown, edit, fmt, view,
    get writer() {
      return writer;
    },
  });
})();
