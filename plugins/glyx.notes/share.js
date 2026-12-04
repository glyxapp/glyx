// What Notes lets the Assistant read (host.share, docs/extension-kinds.md §4.5): the full text of
// the notes the user marked "Assistant can read" (the entry's `ai`, store.js setAi), at most the
// first 10 in the list's order (pinned first, then the last edited), each cut at 8000 characters
// with a marker. Shared from the app's own hidden frame only (main.js glance, host.mode
// "headless"), which the shell runs while the user allows "Notes · App" in Settings › Companion;
// a card or a screen never shares (the shell would drop it: a Notes card has no `share`). The
// shell keeps what is shared in memory and hands it on only to an assistant allowed to read it.
const NotesShare = (() => {
  const MAX_NOTES = 10;
  const CUT = 8000;
  const WAIT = 1000;
  let timer = 0;
  let sent = null; // the signature last shared
  let due = null; // the signature a share is on its way for
  let seq = 0;

  /** The ids of the notes the Assistant may read, in the list's order: the first 10 only. */
  const marked = (index = Store.index()) => NotesMd.order(index).filter((id) => index[id]?.ai).slice(0, MAX_NOTES);
  /** How many notes are marked (not deleted), the 10 read and any past them. */
  const markedCount = (index = Store.index()) => NotesMd.order(index).filter((id) => index[id]?.ai).length;

  /** `text` cut at CUT characters, the marker counted in. */
  function cut(text) {
    if (text.length <= CUT) return text;
    const mark = `\n${T("aiCut")}`;
    return text.slice(0, CUT - mark.length) + mark;
  }

  // What changes a share: which notes, their order, their names and their last edits.
  const signature = (ids) => JSON.stringify(ids.map((id) => {
    const e = Store.entry(id);
    return [id, e?.at || 0, NotesMd.nameOf(e)];
  }));

  /** Shares now: each marked note's stored text (read, then let go), or nothing when none is. */
  async function push() {
    timer = 0;
    const n = ++seq;
    const ids = marked();
    const sig = signature(ids);
    const texts = [];
    for (const id of ids) {
      let text = "";
      try {
        const v = (await Store.body(id)).value;
        text = typeof v?.text === "string" ? v.text : "";
      } catch {
        text = "";
      } finally {
        Store.release(id);
      }
      if (text.trim()) texts.push({ title: NotesMd.nameOf(Store.entry(id)) || T("untitled"), text: cut(text) });
    }
    // A later share started meanwhile: it says what is true now.
    if (n !== seq) return;
    host.share(texts.length ? [texts.length === 1 ? T("aiLine1") : T("aiLine", { n: num(texts.length) })] : [], { texts });
    sent = sig;
    if (due === sig) due = null;
  }

  /**
   * From the glance (each change of the index, the frame's first among them): shares again a
   * second after the marked notes changed, once for a burst of saves.
   */
  function sync(state) {
    Store.bind(state);
    const sig = signature(marked());
    if (sig === sent && due == null) return;
    if (sig === due) return;
    due = sig;
    clearTimeout(timer);
    timer = setTimeout(() => void push(), WAIT);
  }

  return Object.freeze({ MAX_NOTES, CUT, marked, markedCount, cut, sync, push });
})();
