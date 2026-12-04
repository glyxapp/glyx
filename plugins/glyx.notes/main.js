// Notes, a mini app (docs/extension-kinds.md §3): this card, and a screen to write in (screen.js)
// on the dashboard or in a window of its own, the same page in panel mode, whose files only that
// mode loads (loadScreen). The notes and their
// saving are store.js's; the card shows one note, the one its options name, else the pinned one,
// else 0.1's "default", else the last edited, and is written in as before: saved as you type. While the field has
// the focus (or holds what is not saved yet) a move to another note waits (hold); a newer text of
// its note from elsewhere goes in whenever the field holds nothing unsaved, and is merged with
// what it holds at its next save otherwise (fill, store.js's writer).
const pad = document.getElementById("pad");
// The field keeps document.activeElement while its window is merely inactive (the user writing
// in the Notes window): only a focused window is someone typing here.
const editing = () => document.hasFocus() && document.activeElement === pad;

// 0.1's rule for the key of a card's note: its name, "default" when it had none.
const legacyName = (n) => String(n || "default").trim() || "default";

let cfg = {};
let w = null;
let cardId = null; // the note shown, null when there is none yet
let cardGone = false; // that note (named in the options) is deleted for now
let cardWriter = null;
const unsaved = new Map(); // id → the writer of a note the card no longer shows, until its text is saved
let sweepTimer = 0;

const named = () => String(cfg.name || "").trim() || null;

// The screen's files: its styles (screen.css) and its scripts (fmt.js, editor.js, commands.js,
// panels.js, screen.js, send.js), named on this file's <script> in index.html in the order they
// run. A card and the app's hidden frame never read them (some 170 KB, two thirds of the page):
// they are added once the page is the screen, which the shell's first context says (host.mode is
// "card" until then), and the screen is drawn when all of them are in.
const SCREEN = (document.currentScript?.dataset?.screen || "").split(/\s+/).filter(Boolean);
const screenGot = new Set();
const screenLoads = new Map();
let screenDue = false; // a draw came while they were on their way

/** One of them, by <link> or <script>: after index.html's own, scripts in the order added. */
function loadFile(src) {
  if (!screenLoads.has(src)) {
    screenLoads.set(src, new Promise((resolve, reject) => {
      const css = src.endsWith(".css");
      const n = document.createElement(css ? "link" : "script");
      // async off: a script added by a script runs when it arrives otherwise, in any order.
      Object.assign(n, css ? { rel: "stylesheet", href: src } : { src, async: false });
      n.onload = () => {
        screenGot.add(src);
        resolve();
      };
      // Asked for again by the next draw.
      n.onerror = () => {
        screenLoads.delete(src);
        reject(new Error(`Cannot load ${src}`));
      };
      document.head.append(n);
    }));
  }
  return screenLoads.get(src);
}

/** Null once the screen's files are in; else they are added (once), and the promise of them. */
function loadScreen() {
  if (SCREEN.every((f) => screenGot.has(f))) return null;
  return Promise.all(SCREEN.map(loadFile)).then(() => {
    if (!screenDue) return;
    screenDue = false;
    w.invalidate("screen");
  }, (e) => host.setStatus("error", e.message));
}
// Asked for as soon as the shell says the page is the screen, while the SDK still reads the
// options and the states: the first draw seldom waits. The SDK has applied the context by the
// time this runs (its listener is first).
addEventListener("message", (e) => {
  const m = e.data;
  if (e.source === parent && m?.glyx === 1 && m.event === "context" && host.mode === "panel") void loadScreen();
});

/**
 * The writer's news: a new state redraws the footer at once (render may be held). Its text
 * (loaded, changed by another page, or merged with another page's by a save) goes into the field
 * at once too: a held draw would leave the field showing the old text, or nothing, and the next
 * key would save that over the note.
 */
function cardChanged(kind, wr) {
  if (wr !== cardWriter) {
    // A note the card moved on from with its text unsaved: let go once that text is saved.
    if (kind === "state" && !wr.dirty && !wr.saving && unsaved.get(wr.id) === wr) {
      unsaved.delete(wr.id);
      wr.close();
    }
    return;
  }
  if (kind === "state") return foot();
  fill();
  foot();
  drawGlance();
  w?.invalidate("note");
}

/**
 * Follows the note the card should show, saving the last one's typing first. A text not saved
 * yet stays with its writer (unsaved), which saves it now and goes on trying when that fails
 * (store.js): cardChanged closes it once saved, and the note shown again takes it back, text and
 * all.
 */
function follow() {
  const idx = Store.index();
  const id = NotesMd.pick(idx, named());
  const gone = !!(id && idx[id]?.gone);
  if (id === cardId && gone === cardGone) return;
  const old = cardWriter;
  cardWriter = null;
  if (old && !old.dirty) old.close();
  else if (old) {
    unsaved.set(old.id, old);
    void old.flush();
  }
  cardId = id;
  cardGone = gone;
  const kept = id && !gone ? unsaved.get(id) : null;
  if (kept) unsaved.delete(id);
  cardWriter = id && !gone ? kept || Store.writer(id, { fresh: !idx[id], onChange: cardChanged }) : null;
  pad.value = cardWriter?.loaded ? cardWriter.text : "";
  // Its named note deleted (the field is read-only meanwhile): purged here when its minute is up,
  // should the screen that deleted it have closed, so the name is free for a new note at once
  // rather than at the next page's opening. The purge's index change draws the card again.
  clearTimeout(sweepTimer);
  if (gone) sweepTimer = setTimeout(() => Store.sweep(), Math.max(0, idx[id].gone + SWEEP_MS - Date.now()) + 1000);
}

/**
 * The field shows the writer's text. Every key goes through the writer, so the two differ only
 * when the writer's is the newer: loaded, changed by another page while nothing here was unsaved,
 * or merged with another page's by a save, which keeps what the field held (a focused field left
 * stale would save its old text over the newer one at the next key). The caret stays in the text
 * where it was, and the scroll. A deleted note's card takes no typing: its Undo may bring the
 * text back, and a new text typed there would be saved over it (and take its deletion off), so
 * the Undo would bring back only that. Nor does one whose text has not loaded: typed into, the
 * empty field would be saved over that text unread.
 */
function fill() {
  pad.readOnly = cardGone || (!!cardWriter && !cardWriter.loaded);
  if (!cardWriter || !cardWriter.loaded || pad.value === cardWriter.text) return;
  const { value: was, selectionStart: from, selectionEnd: to, scrollTop } = pad;
  const focused = document.activeElement === pad;
  pad.value = cardWriter.text;
  if (focused) pad.setSelectionRange(NotesMd.moved(from, was, pad.value), NotesMd.moved(to, was, pad.value));
  pad.scrollTop = scrollTop;
}

pad.addEventListener("input", () => {
  // Typed in a card with no note: it becomes one (the one its options name, if they do). None
  // while its note is deleted or not loaded: the field is read-only then.
  if (cardGone || (cardWriter && !cardWriter.loaded)) return;
  if (!cardWriter) {
    // Fresh (typed in before its empty text loads) only when no such note is stored: one that
    // is loads first, so what is typed never replaces its text unread.
    const fresh = !named() || !Store.entry(named());
    cardId = named() || Store.create();
    cardWriter = Store.writer(cardId, { fresh, onChange: cardChanged });
  }
  cardWriter.input(pad.value);
  foot();
  drawGlance();
  if (pad.value.length >= MAX) host.toast(T("full", { n: num(MAX) }));
});
pad.addEventListener("blur", () => void cardWriter?.flush());
// Tab indents (two spaces) rather than leaving the field; Shift+Tab still leaves it. Not in a
// read-only field (its note deleted, or not loaded yet): setRangeText ignores readonly, and two
// spaces typed before the text loads would be saved over it.
pad.addEventListener("keydown", (e) => {
  if (pad.readOnly || e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return;
  e.preventDefault();
  pad.setRangeText("  ", pad.selectionStart, pad.selectionEnd, "end");
  pad.dispatchEvent(new Event("input"));
});

/** Words and lines, and when it was saved (or that it could not be: a click tries again). */
function foot() {
  document.getElementById("count").textContent = counts(pad.value);
  const saved = document.getElementById("saved");
  saved.textContent = statusOf(cardWriter);
  saved.classList.toggle("err", !!cardWriter?.failed);
}
document.getElementById("saved").addEventListener("click", () => cardWriter?.failed && void cardWriter.flush());

/** One line tall or mini wide: the first line of the note and how many more; a click opens the app. */
function drawGlance() {
  const all = NotesMd.lines(cardWriter ? cardWriter.text : "");
  document.getElementById("glFirst").textContent = all[0] || T("empty");
  document.getElementById("glFirst").classList.toggle("none", !all.length);
  document.getElementById("glMore").textContent = all.length > 1 ? `+${num(all.length - 1)}` : "";
  document.getElementById("gl").title = all.slice(0, 12).join("\n");
}

/** Opens the Notes screen on this card's note: saved first, and named to the screen (prefs.last). */
function openScreen() {
  void cardWriter?.flush();
  if (cardId && !cardGone && Store.visible(cardId)) Store.setPrefs({ last: cardId });
  host.openApp();
}
const gl = document.getElementById("gl");
gl.addEventListener("click", openScreen);
gl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  openScreen();
});

/** The host's glance (a pill, the tray): how many notes, and the one the card shows. */
function glanceOf(index) {
  const count = NotesMd.order(index).length;
  const id = NotesMd.pick(index, named());
  const e = id ? index?.[id] : null;
  return { emoji: "📝", text: count ? num(count) : "–", sub: (e && !e.gone && NotesMd.nameOf(e)) || T("empty") };
}

host.actions.on("copy", () => {
  host.clipboard.write(pad.value).then(() => host.toast(T("copied"))).catch(() => {});
});
host.actions.on("clear", () => {
  const before = pad.value;
  if (!before || !cardWriter) return;
  const wr = cardWriter;
  pad.value = "";
  wr.input("");
  void wr.flush();
  foot();
  drawGlance();
  host.toast(T("cleared"), { action: T("undo") }).then((undo) => {
    if (!undo || wr.closed) return;
    wr.input(before);
    void wr.flush();
    // The card shows another note by now: the text is back in its own, which its writer saves.
    if (wr !== cardWriter) return;
    pad.value = before;
    foot();
    drawGlance();
  });
});

host.setHeader({ refresh: false });

w = host.widget({
  state: {
    // The index. 0.1 kept one note per card name (note:<name>); each card carries its own over
    // the first time it opens (a list: every key is read, and the entries the map lacks are
    // added on every later open too), and also the two names any 0.1 install most likely has,
    // the default and the Scratchpad preset's, so a note whose card was removed still turns up.
    // No key is listed as obsolete: they are the notes' texts.
    notes: {
      default: {},
      legacy: (c) => [...new Set([`note:${legacyName(c?.name)}`, "note:default", "note:scratch"])],
      migrate: (old, from) => (from === 0 ? NotesMd.fromLegacy(old, Date.now()) : old),
      atOf: (e) => e?.made || e?.at || null,
    },
    // The screen's options: the note it opens on (the card names it) and the preview.
    prefs: { default: { last: null, preview: false } },
  },
  tick: "minute",
  // A change from another page waits while the card's field is typed in or holds unsaved text.
  hold: () => host.mode !== "panel" && (editing() || !!cardWriter?.dirty),
  glance: ({ state, config }) => {
    cfg = config || cfg;
    // The app's own hidden frame, which the shell runs while the Assistant may read Notes:
    // the notes marked for it (share.js). A card or a screen never shares.
    if (host.mode === "headless" && typeof NotesShare !== "undefined") NotesShare.sync(state);
    return glanceOf(state.notes?.value);
  },
  render({ state, config, changed, first }) {
    cfg = config;
    Store.bind(state);
    document.documentElement.toggleAttribute("data-mono", !!config.mono);
    // The app's screen (its page or window, or an old panel) is screen.js's; none of the card.
    // Drawn once its files are in (loadScreen draws again then): #screen says busy meanwhile.
    if (host.mode === "panel") return loadScreen() ? void (screenDue = true) : NotesScreen.render({ changed, first });
    if (first) {
      pad.placeholder = T("placeholder");
      Store.sweep();
    }
    follow();
    fill();
    foot();
    drawGlance();
  },
});
