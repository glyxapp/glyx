// Notes' pure parts, shared by the card (main.js), the screen (screen.js) and the tests: no host
// calls and no state, so each rule can be tried on its own. The light Markdown here is what a
// note written in a plain text field tends to hold (headings, lists, tasks, bold and italic, code,
// links); the preview is built from DOM nodes, never from HTML text, so a note cannot inject any.
const NotesMd = (() => {
  const HEAD = 120;
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  /** `s` for search: without accents (Vietnamese ones too; đ has no decomposition), lower case. */
  const fold = (s) => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();

  const wordCount = (text) => (String(text ?? "").match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length;
  /** Lines with something on them, as 0.1 counted them. */
  const lines = (text) => String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

  /** A line without its Markdown marks: what a list row or the card says of it. */
  function plainLine(l) {
    return l
      .replace(/^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/, "$1")
      .replace(/^\s*>\s?/, "")
      .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+/, "")
      .replace(/^\[[ xX]\]\s*/, "")
      .replace(/\[([^\]\n]+)\]\((?:[^)\s]+)\)/g, "$1")
      .replace(/\*\*|__|~~|`/g, "")
      .replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$)/g, "$1")
      .trim();
  }

  /** The first line with words, unmarked, at most 120 characters: the name of an untitled note. */
  function headOf(text) {
    for (const l of String(text ?? "").split("\n")) {
      if (/^\s*```/.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) continue;
      const s = plainLine(l);
      if (s) return [...s].slice(0, HEAD).join("");
    }
    return "";
  }

  /** What a note is called: its title, else its first line; "" for an empty one (the caller says Untitled). */
  const nameOf = (e) => (isObject(e) ? String(e.title || "").trim() || String(e.head || "") : "");

  /** The ids of the notes to show, not deleted: pinned first, then the last edited. */
  function order(index) {
    return Object.entries(isObject(index) ? index : {})
      .filter(([, e]) => isObject(e) && !e.gone)
      .sort(([ia, a], [ib, b]) => !!b.pin - !!a.pin || (b.at || 0) - (a.at || 0) || (b.made || 0) - (a.made || 0) || (ia < ib ? -1 : ia > ib ? 1 : 0))
      .map(([id]) => id);
  }

  /**
   * The note a card shows: the one its options name (even before it is made, or while it is
   * deleted: the card follows that name), else the last pinned, else 0.1's note "default" (what
   * a card with no name showed then: only a carried-over install has one, new notes get made-up
   * ids), else the last edited, else none.
   *
   * On an install carried over from 0.1 (an entry is marked `v01`), "default" is the card's even
   * when it is not in the index: 0.1's plain card may never have been written in, or was
   * cleared, and its empty note is no entry (fromLegacy). Falling to the last edited there would
   * show, and let the card write over, another card's note, such as the Scratchpad's. As with a
   * name, the card follows it while it is deleted, read-only, and makes it again when typed in.
   */
  function pick(index, name) {
    if (name) return name;
    const all = Object.entries(isObject(index) ? index : {}).filter(([, e]) => isObject(e));
    const live = all.filter(([, e]) => !e.gone);
    const best = (list, by) => list.reduce((a, b) => ((b[1][by] || 0) > (a[1][by] || 0) ? b : a))[0];
    const pinned = live.filter(([, e]) => e.pin);
    if (pinned.length) return best(pinned, "pin");
    if (isObject(index?.default) && !index.default.gone) return "default";
    if (all.some(([, e]) => e.v01)) return "default";
    return live.length ? best(live, "at") : null;
  }

  /** Whether every word of `q` is in the note's title, first line or `text`, accents aside. */
  function matches(e, text, q) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = fold([e?.title, e?.head, text].filter(Boolean).join("\n"));
    return words.every((w) => hay.includes(w));
  }

  /** A new note's id: time-ordered and unlikely to meet another made at the same moment. */
  const newId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}`;

  /**
   * 0.1's notes as index entries: each `note:<name>` stored becomes note `<name>`, its text left
   * where it is (the key is the new note's text too). 0.1 wrote a key only once something was
   * typed, so a card nobody wrote in has none and brings no "Untitled"; an empty one was written
   * and then cleared, and is still that card's note: left out, its plain card would fall to the
   * last edited note, another card's. Each is marked `v01`, which tells pick that 0.1's plain
   * cards are on this install and keep note "default", even one never written. The mark stays
   * with the entry (put sets it whole from what it was) and means nothing else.
   */
  function fromLegacy(old, now) {
    const out = {};
    for (const [k, v] of Object.entries(isObject(old) ? old : {})) {
      const id = k.startsWith("note:") ? k.slice(5) : "";
      if (!id || typeof v?.text !== "string") continue;
      const at = Number.isFinite(v.at) && v.at > 0 ? v.at : now;
      out[id] = { title: "", head: headOf(v.text), at, made: at, pin: 0, v01: 1 };
    }
    return out;
  }

  const indentOf = (s) => Math.min(4, Math.floor(s.replace(/\t/g, "  ").length / 2));

  /**
   * The note as blocks, one per line (a code fence holds its lines), each with the line it came
   * from: h (1-3), task, ul, ol, quote, code, hr, p and blank.
   */
  function parse(text) {
    const src = String(text ?? "").split("\n");
    const out = [];
    let code = null;
    for (let i = 0; i < src.length; i++) {
      const l = src[i];
      let m;
      if (code) {
        if (/^\s*```/.test(l)) {
          out.push(code);
          code = null;
        } else code.text.push(l);
        continue;
      }
      if ((m = /^\s*```(.*)$/.exec(l))) code = { type: "code", line: i, lang: m[1].trim(), text: [] };
      else if (!l.trim()) out.push({ type: "blank", line: i });
      else if ((m = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(l))) out.push({ type: "h", level: Math.min(3, m[1].length), text: m[2], line: i });
      else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) out.push({ type: "hr", line: i });
      else if ((m = /^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*))?$/.exec(l))) out.push({ type: "task", done: m[2] !== " ", text: m[3] || "", indent: indentOf(m[1]), line: i });
      else if ((m = /^(\s*)[-*+]\s+(.*)$/.exec(l))) out.push({ type: "ul", text: m[2], indent: indentOf(m[1]), line: i });
      else if ((m = /^(\s*)(\d{1,9})[.)]\s+(.*)$/.exec(l))) out.push({ type: "ol", n: Number(m[2]), text: m[3], indent: indentOf(m[1]), line: i });
      else if ((m = /^\s*>\s?(.*)$/.exec(l))) out.push({ type: "quote", text: m[1], line: i });
      else out.push({ type: "p", text: l.trim(), line: i });
    }
    // A fence left open runs to the end, as editors show it.
    if (code) out.push(code);
    return out;
  }

  // Code first (nothing inside it is a mark), then bold, a link, a bare address, italic. An
  // underscore inside a word (snake_case) is no italic.
  const INLINE = /`([^`\n]+)`|\*\*(?=\S)(.*?\S)\*\*|__(?=\S)(.*?\S)__|~~(?=\S)(.*?\S)~~|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+)|\*(?=[^\s*])([^*\n]*?[^\s*])\*|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu;

  const trimUrl = (u) => u.replace(/[.,;:!?'"]+$/, "");

  /** A line's text as tokens: text, code, b, s and i (with their own tokens), a (http and https only). */
  function inline(s) {
    const out = [];
    const text = (t) => t && (out.at(-1)?.t === "text" ? (out.at(-1).s += t) : out.push({ t: "text", s: t }));
    let at = 0;
    const str = String(s ?? "");
    for (const m of str.matchAll(INLINE)) {
      text(str.slice(at, m.index));
      at = m.index + m[0].length;
      if (m[1] != null) out.push({ t: "code", s: m[1] });
      else if (m[2] != null || m[3] != null) out.push({ t: "b", kids: inline(m[2] ?? m[3]) });
      else if (m[4] != null) out.push({ t: "s", kids: inline(m[4]) });
      else if (m[5] != null) out.push({ t: "a", href: m[6], kids: inline(m[5]) });
      else if (m[7] != null) {
        // A sentence's full stop or closing mark after an address is not part of it.
        const url = trimUrl(m[7]);
        out.push({ t: "a", href: url, kids: [{ t: "text", s: url }] });
        text(m[7].slice(url.length));
      } else out.push({ t: "i", kids: inline(m[8] ?? m[9]) });
    }
    text(str.slice(at));
    return out;
  }

  function inlineNodes(doc, s) {
    const node = (k) => {
      if (k.t === "text") return doc.createTextNode(k.s);
      const n = doc.createElement({ code: "code", b: "strong", i: "em", s: "del", a: "a" }[k.t]);
      if (k.t === "code") n.textContent = k.s;
      else for (const c of k.kids) n.append(node(c));
      if (k.t === "a") {
        n.setAttribute("href", k.href);
        n.setAttribute("rel", "noopener noreferrer");
        n.title = k.href;
      }
      return n;
    };
    return inline(s).map(node);
  }

  /**
   * The note drawn (the screen's preview), as nodes to put in a container: consecutive text
   * lines are one paragraph (their line breaks kept, as a note means them), list lines one list,
   * and each task's box says its line (data-line), so ticking it changes that line only.
   */
  function render(doc, text) {
    const el = (tag, cls) => {
      const n = doc.createElement(tag);
      if (cls) n.className = cls;
      return n;
    };
    const fill = (n, s) => {
      for (const k of inlineNodes(doc, s)) n.append(k);
      return n;
    };
    const out = [];
    let para = null;
    let quote = null;
    let list = null;
    // Each block says the line it starts on (data-src), so a double click can go there.
    const src = (n, b) => {
      n.dataset.src = String(b.line);
      return n;
    };
    for (const b of parse(text)) {
      if (b.type !== "p") para = null;
      if (b.type !== "quote") quote = null;
      if (!["ul", "ol", "task"].includes(b.type)) list = null;
      if (b.type === "h") out.push(src(fill(el(`h${b.level}`), b.text), b));
      else if (b.type === "hr") out.push(src(el("hr"), b));
      else if (b.type === "code") {
        const pre = src(el("pre"), b);
        const code = el("code");
        code.textContent = b.text.join("\n");
        pre.append(code);
        out.push(pre);
      } else if (b.type === "p" || b.type === "quote") {
        let box = b.type === "p" ? para : quote;
        if (box) box.append(el("br"));
        else {
          box = src(el(b.type === "p" ? "p" : "blockquote"), b);
          out.push(box);
          if (b.type === "p") para = box;
          else quote = box;
        }
        fill(box, b.text);
      } else if (b.type !== "blank") {
        const kind = b.type === "ol" ? "ol" : "ul";
        if (list?.kind !== kind) {
          list = { kind, node: el(kind) };
          if (kind === "ol" && b.n !== 1) list.node.setAttribute("start", String(b.n));
          out.push(list.node);
        }
        const li = src(el("li", b.type === "task" ? `task${b.done ? " done" : ""}` : ""), b);
        if (b.indent) li.dataset.indent = String(b.indent);
        if (b.type === "task") {
          const box = el("input");
          box.type = "checkbox";
          box.checked = b.done;
          box.dataset.line = String(b.line);
          box.setAttribute("aria-label", b.text || "task");
          li.append(box, " ");
        }
        list.node.append(fill(li, b.text));
      }
    }
    return out;
  }

  /** The text with the task on line `line` ticked or unticked; any other line is left as it is. */
  function toggleTask(text, line) {
    const all = String(text ?? "").split("\n");
    const m = /^(\s*[-*+]\s+\[)([ xX])(\].*)$/.exec(all[line] ?? "");
    if (!m) return text;
    all[line] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}`;
    return all.join("\n");
  }

  /**
   * What Enter puts on the next line after list line `line`: the same mark (a task unticked, a
   * number one up), "end" for an item with nothing in it (Enter takes its mark away, as editors
   * do), null for a line that is no list item.
   */
  function continueList(line) {
    let m;
    if ((m = /^(\s*)([-*+])\s+\[[ xX]\](?:\s+(.*))?$/.exec(line))) return m[3]?.trim() ? `${m[1]}${m[2]} [ ] ` : "end";
    if ((m = /^(\s*)([-*+])\s+(.*)$/.exec(line))) return m[3].trim() ? `${m[1]}${m[2]} ` : "end";
    if ((m = /^(\s*)(\d{1,9})([.)])\s+(.*)$/.exec(line))) return m[4].trim() ? `${m[1]}${Number(m[2]) + 1}${m[3]} ` : "end";
    return null;
  }

  /** Whether `line` is a list item (Tab indents it, Shift+Tab outdents it). */
  const isItem = (line) => /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(line);

  // ---- 0.3: the editor's colours, find, the info panel and the list's summary ----

  // The marks the editor colours, as INLINE finds them, and #tags. Each match starts and ends at
  // an ASCII mark (or, for a tag or an address, runs over whole letters with their accents), so
  // the spans of a line never cut a letter from its accent.
  const TAG_SRC = String.raw`(?<![\p{L}\p{N}\p{M}_#&\/])#(?=[\p{L}\p{M}\p{N}_-]*\p{L})([\p{L}\p{M}\p{N}_-]+)`;
  const HL = new RegExp(`${INLINE.source}|${TAG_SRC}`, "gu");
  const TAG = new RegExp(TAG_SRC, "gu");
  const FENCE = /^\s*```/;
  const HEAD_RE = /^(\s{0,3})(#{1,6})(\s+)(.*)$/;
  const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const TASK_RE = /^(\s*)([-*+])(\s+)(\[[ xX]\])(?=\s|$)(\s*)(.*)$/;
  const UL_RE = /^(\s*)([-*+])(\s+)(.*)$/;
  const OL_RE = /^(\s*)(\d{1,9}[.)])(\s+)(.*)$/;

  /** Per line: 0 text, 1 a fence's own line (``` that opens or closes it), 2 inside a fence. */
  function fences(all) {
    let open = false;
    return all.map((l) => {
      if (FENCE.test(l)) {
        open = !open;
        return 1;
      }
      return open ? 2 : 0;
    });
  }

  function hlInline(str, cls, href, out) {
    const push = (c, t, h = href) => {
      if (!t) return;
      const last = out.at(-1);
      if (last && last[0] === c && last[2] === h) last[1] += t;
      else out.push(h ? [c, t, h] : [c, t]);
    };
    const add = (c) => (cls ? `${cls} ${c}` : c);
    let at = 0;
    for (const m of str.matchAll(HL)) {
      push(cls, str.slice(at, m.index));
      at = m.index + m[0].length;
      if (m[1] != null) {
        push(add("mk"), "`");
        push(add("code"), m[1]);
        push(add("mk"), "`");
      } else if (m[2] != null || m[3] != null || m[4] != null) {
        const mark = m[0].slice(0, 2);
        push(add("mk"), mark);
        hlInline(m[2] ?? m[3] ?? m[4], add(m[4] != null ? "s" : "b"), href, out);
        push(add("mk"), mark);
      } else if (m[5] != null) {
        push(add("mk"), "[", m[6]);
        hlInline(m[5], add("lk"), m[6], out);
        push(add("mk"), "](", m[6]);
        push(add("url"), m[6], m[6]);
        push(add("mk"), ")", m[6]);
      } else if (m[7] != null) {
        const url = trimUrl(m[7]);
        push(add("lk"), url, url);
        push(cls, m[7].slice(url.length));
      } else if (m[8] != null || m[9] != null) {
        const mark = m[0][0];
        push(add("mk"), mark);
        hlInline(m[8] ?? m[9], add("i"), href, out);
        push(add("mk"), mark);
      } else push(add("tag"), m[0]);
    }
    push(cls, str.slice(at));
    return out;
  }

  /**
   * One line as the editor colours it: { cls: the line's classes, toks: [[cls, text, href?]] }.
   * Lossless: the texts of toks joined are the line. `ctx` is fences()'s value for the line.
   */
  function tokens(line, ctx = 0) {
    const l = String(line ?? "");
    const toks = [];
    const push = (c, t) => t && toks.push([c, t]);
    if (ctx === 2) return { cls: "fence", toks: l ? [["", l]] : [] };
    if (ctx === 1) return { cls: "fmk", toks: l ? [["mk", l]] : [] };
    let m;
    if ((m = HEAD_RE.exec(l))) {
      push("", m[1]);
      push("mk", m[2] + m[3]);
      hlInline(m[4], "", undefined, toks);
      return { cls: `h${Math.min(3, m[2].length)}`, toks };
    }
    if (HR_RE.test(l)) return { cls: "hr", toks: [["mk", l]] };
    if ((m = TASK_RE.exec(l))) {
      push("", m[1]);
      push("tmk", m[2] + m[3]);
      push("cb", m[4]);
      push("", m[5]);
      hlInline(m[6], "tx", undefined, toks);
      return { cls: m[4][1] === " " ? "task" : "task done", toks };
    }
    if ((m = UL_RE.exec(l))) {
      push("", m[1]);
      push("bul", m[2]);
      push("", m[3]);
      hlInline(m[4], "", undefined, toks);
      return { cls: "ul", toks };
    }
    if ((m = OL_RE.exec(l))) {
      push("", m[1]);
      push("num", m[2]);
      push("", m[3]);
      hlInline(m[4], "", undefined, toks);
      return { cls: "ol", toks };
    }
    if ((m = /^(\s*>)(\s?)(.*)$/.exec(l))) {
      push("mk", m[1] + m[2]);
      hlInline(m[3], "", undefined, toks);
      return { cls: "quote", toks };
    }
    return { cls: "", toks: hlInline(l, "", undefined, toks) };
  }

  /** Offset `i` of `s` moved on past accents, joiners and a pair's low half: never inside a letter. */
  function snap(s, i) {
    while (i > 0 && i < s.length) {
      const c = s.charCodeAt(i);
      if (c >= 0xdc00 && c <= 0xdfff) i++;
      else if (c === 0x200d || c === 0xfe0f || /\p{M}/u.test(s[i])) i++;
      else if (s.charCodeAt(i - 1) === 0x200d) i += s.codePointAt(i) > 0xffff ? 2 : 1;
      else break;
    }
    return Math.min(i, s.length);
  }

  /**
   * A line's tokens cut where find's hits and the text being composed begin and end: [[cls,
   * text, href, wrap]], wrap "hit", "cur" (the current hit) or "comp", else null. `from` is the
   * line's offset in the note and `ranges` [[a, b, kind]] are offsets in the note.
   */
  function overlay(toks, from, ranges) {
    const line = toks.map((t) => t[1]).join("");
    const len = line.length;
    const rank = { hit: 1, cur: 2, comp: 3 };
    const rs = [];
    for (const [a, b, k] of ranges || []) {
      const x = snap(line, Math.max(0, Math.min(len, a - from)));
      const y = snap(line, Math.max(0, Math.min(len, b - from)));
      if (y > x) rs.push([x, y, k]);
    }
    const cuts = [...new Set(rs.flatMap(([x, y]) => [x, y]))].sort((p, q) => p - q);
    const out = [];
    let at = 0;
    for (const [cls, text, href] of toks) {
      const end = at + text.length;
      let p = at;
      for (const q of [...cuts.filter((c) => c > at && c < end), end]) {
        let wrap = null;
        for (const [x, y, k] of rs) if (x <= p && y >= q && (!wrap || rank[k] > rank[wrap])) wrap = k;
        out.push([cls, text.slice(p - at, q - at), href, wrap]);
        p = q;
      }
      at = end;
    }
    return out;
  }

  /** Whether `q` has accents of its own (then find matches them exactly). */
  const hasMarks = (q) => /\p{M}/u.test(String(q).normalize("NFD")) || /[đĐ]/.test(q);

  /**
   * `s` folded for find, with where each folded unit came from: { f, map, end }, map[i] the
   * offset in `s` of the letter (with its accents) folded unit i came from, end[i] its end.
   * `accents` (default true) drops accents (đ is d); `matchCase` keeps the case.
   */
  function foldMap(s, { accents = true, matchCase = false } = {}) {
    const f = [];
    const map = [];
    const end = [];
    for (const m of String(s ?? "").matchAll(/\P{M}\p{M}*|\p{M}+/gsu)) {
      let t = accents ? m[0].normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D") : m[0].normalize("NFC");
      if (!matchCase) t = t.toLowerCase();
      if (accents) t = t.replace(/\p{M}/gu, "");
      for (let k = 0; k < t.length; k++) {
        f.push(t[k]);
        map.push(m.index);
        end.push(m.index + m[0].length);
      }
    }
    return { f: f.join(""), map, end };
  }

  const WORDCH = /[\p{L}\p{N}\p{M}_]/u;
  const FIND_CAP = 1000;
  const cpBefore = (s, i) => (i > 0 ? String.fromCodePoint(s.codePointAt(i - (i > 1 && s.charCodeAt(i - 1) >= 0xdc00 && s.charCodeAt(i - 1) <= 0xdfff ? 2 : 1))) : "");

  /**
   * Where `q` is in `text`: [[a, b]] offsets, at most 1000. Accents fold unless `q` has some;
   * case folds unless matchCase; `word` keeps only hits with no letter or digit on either side.
   */
  function findAll(text, q, { matchCase = false, word = false } = {}) {
    const query = String(q ?? "");
    const src = String(text ?? "");
    if (!query || !src) return [];
    const opt = { accents: !hasMarks(query), matchCase };
    const fq = foldMap(query, opt).f;
    if (!fq) return [];
    const { f, map, end } = foldMap(src, opt);
    const hits = [];
    let i = 0;
    while (hits.length < FIND_CAP && (i = f.indexOf(fq, i)) !== -1) {
      const a = map[i];
      const b = end[i + fq.length - 1];
      const after = b < src.length ? String.fromCodePoint(src.codePointAt(b)) : "";
      if ((!word || (!WORDCH.test(cpBefore(src, a)) && !WORDCH.test(after))) && (!hits.length || a >= hits.at(-1)[1])) {
        hits.push([a, b]);
        i += fq.length;
      } else i++;
    }
    return hits;
  }

  /**
   * The passage of `text` around the first word of the search `q` (a list row's second line
   * while searching): { s, marks: [[a, b]] } with every word's hits in s marked.
   */
  function excerpt(text, q, n = 90) {
    const src = String(text ?? "").replace(/\s/g, " ");
    const words = String(q ?? "").split(/\s+/).filter((w) => w && !w.startsWith("#"));
    let first = -1;
    for (const w of words) {
      const h = findAll(src, w)[0];
      if (h && (first < 0 || h[0] < first)) first = h[0];
    }
    if (first < 0) return { s: "", marks: [] };
    let start = Math.max(0, first - 24);
    if (start > 0) {
      const sp = src.lastIndexOf(" ", first);
      start = sp >= start ? sp + 1 : snap(src, start);
    }
    const stop = snap(src, Math.min(src.length, start + n));
    const lead = start > 0 ? "…" : "";
    const part = src.slice(start, stop);
    const marks = words.flatMap((w) => findAll(part, w).map(([a, b]) => [a + lead.length, b + lead.length])).sort((x, y) => x[0] - y[0]);
    return { s: lead + part, marks: marks.filter((m, i) => !i || m[0] >= marks[i - 1][1]) };
  }

  /** The lines outside code fences: [[line, index]]. */
  function textLines(text) {
    const all = String(text ?? "").split("\n");
    const ctx = fences(all);
    return all.map((l, i) => [l, i]).filter(([, i]) => ctx[i] === 0);
  }

  /** The headings (H4 to H6 count as H3): [{ level, line, text }]. */
  function outline(text) {
    const out = [];
    for (const [l, i] of textLines(text)) {
      const m = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(l);
      if (m) out.push({ level: Math.min(3, m[1].length), line: i, text: plainLine(m[2]) });
    }
    return out;
  }

  /** The tasks ticked, and all of them. */
  function taskStats(text) {
    let done = 0;
    let total = 0;
    for (const [l] of textLines(text)) {
      const m = TASK_RE.exec(l);
      if (!m) continue;
      total++;
      if (m[4][1] !== " ") done++;
    }
    return { done, total };
  }

  /** A line with its code spans blanked out (they hold no tags nor links). */
  const bare = (l) => l.replace(/`[^`\n]+`/g, (c) => " ".repeat(c.length));

  /** The #tags (with a letter; not in code, an address's #part or C#), each once, its first spelling kept. */
  function tagsOf(text) {
    const seen = new Set();
    const out = [];
    for (const [l] of textLines(text)) {
      const s = bare(l).replace(/https?:\/\/[^\s<>()]+/g, (u) => " ".repeat(u.length));
      for (const m of s.matchAll(TAG)) {
        const k = fold(m[1]);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(m[1]);
      }
    }
    return out;
  }

  /** The http and https links: [{ url, text }], each address once. */
  function linksOf(text) {
    const seen = new Set();
    const out = [];
    for (const [l] of textLines(text)) {
      for (const m of bare(l).matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+)/g)) {
        const url = m[2] ?? trimUrl(m[3]);
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ url, text: m[1] ? plainLine(m[1]) : url });
      }
    }
    return out;
  }

  /**
   * What the list shows of a note, kept in its entry: snip (the first line with words after
   * the one that names it, unmarked, at most 60 characters), tasks [done, total], tags (at
   * most 3, each at most 32 characters); each undefined when there is none. Small on purpose:
   * it is kept in the index, beside every other note's.
   */
  function summary(text) {
    let head = false;
    let snip;
    for (const [l] of textLines(text)) {
      if (HR_RE.test(l)) continue;
      const s = plainLine(l);
      if (!s) continue;
      if (head) {
        snip = [...s].slice(0, 60).join("");
        break;
      }
      head = true;
    }
    const t = taskStats(text);
    const tags = tagsOf(text).slice(0, 3).map((x) => [...x].slice(0, 32).join(""));
    return { snip, tasks: t.total ? [t.done, t.total] : undefined, tags: tags.length ? tags : undefined };
  }

  /** Words, characters, lines with words (as the footers count them), minutes to read at 200 a minute. */
  function stats(text) {
    const s = String(text ?? "");
    const words = wordCount(s);
    return { words, chars: [...s].length, lines: lines(s).length, minutes: words ? Math.ceil(words / 200) : 0 };
  }

  /**
   * The smallest edit that turns `old` into `next`: { a, b, text, sel } (a and b offsets in
   * old), null when they are the same. Never cuts a surrogate pair.
   */
  function diff(old, next, sel) {
    if (old === next) return null;
    const max = Math.min(old.length, next.length);
    let p = 0;
    while (p < max && old.charCodeAt(p) === next.charCodeAt(p)) p++;
    if (p > 0 && old.charCodeAt(p - 1) >= 0xd800 && old.charCodeAt(p - 1) <= 0xdbff) p--;
    let q = 0;
    while (q < max - p && old.charCodeAt(old.length - 1 - q) === next.charCodeAt(next.length - 1 - q)) q++;
    if (q > 0 && old.charCodeAt(old.length - q) >= 0xdc00 && old.charCodeAt(old.length - q) <= 0xdfff) q--;
    return { a: p, b: old.length - q, text: next.slice(p, next.length - q), sel };
  }

  const itemIndent = (l) => /^\s*/.exec(l)[0].replace(/\t/g, "  ").length;
  const isListLine = (l) => /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(l);
  const isDone = (l) => /^\s*[-*+]\s+\[[xX]\]/.test(l);

  /** List lines (each item with the lines under it) with the done items last, at every depth, in order. */
  function sortItems(ls) {
    if (!ls.length) return ls;
    const base = Math.min(...ls.map(itemIndent));
    const groups = [];
    for (const l of ls) {
      if (!groups.length || itemIndent(l) <= base) groups.push([l]);
      else groups.at(-1).push(l);
    }
    const sorted = groups.map(([head, ...kids]) => [head, ...sortItems(kids)]);
    return [...sorted.filter((g) => !isDone(g[0])), ...sorted.filter((g) => isDone(g[0]))].flat();
  }

  /**
   * The done tasks moved to the end of their list, each with the lines under it, as one edit:
   * the list that holds line `line`, or every list when it is in none. Null when nothing moves.
   */
  function moveDone(text, line) {
    const src = String(text ?? "");
    const all = src.split("\n");
    const ctx = fences(all);
    const blocks = [];
    for (let i = 0; i < all.length; i++) {
      if (ctx[i] !== 0 || !isListLine(all[i])) continue;
      let j = i;
      while (j + 1 < all.length && ctx[j + 1] === 0 && isListLine(all[j + 1])) j++;
      blocks.push([i, j]);
      i = j;
    }
    const mine = blocks.filter(([i, j]) => line != null && line >= i && line <= j);
    const next = all.slice();
    for (const [i, j] of mine.length ? mine : blocks) next.splice(i, j - i + 1, ...sortItems(all.slice(i, j + 1)));
    return diff(src, next.join("\n"));
  }

  /** The edit that ticks or unticks the task on line `line` (one character); null for another line. */
  function toggleTaskAt(text, line) {
    const all = String(text ?? "").split("\n");
    const m = /^(\s*[-*+]\s+\[)([ xX])\]/.exec(all[line] ?? "");
    if (!m) return null;
    let start = 0;
    for (let i = 0; i < line; i++) start += all[i].length + 1;
    const a = start + m[1].length;
    return { a, b: a + 1, text: m[2] === " " ? "x" : " " };
  }

  // ---- Two texts of one note made one (store.js's writer) ----
  // A note open in two pages is edited in both. The one that saves second holds `mine`, started
  // from `base`, and finds `theirs` stored: the three are merged by lines, so neither page's
  // typing is dropped.

  // The longest common run of lines is found in a table of this many cells at most; two long
  // texts with less in common than that are not matched line by line, and are both kept whole.
  const LCS_CELLS = 2e6;

  /** `text` as lines, and whether a newline ends it (`fin`); "" has none. */
  function splitLines(text) {
    const all = text === "" ? [] : text.split("\n");
    const fin = all.length > 0 && all.at(-1) === "";
    if (fin) all.pop();
    return { all, fin };
  }

  /** For each of the lines `a` the line of `b` it is (a longest common subsequence), -1 for none. */
  function align(a, b) {
    const to = new Array(a.length).fill(-1);
    const max = Math.min(a.length, b.length);
    let p = 0;
    for (; p < max && a[p] === b[p]; p++) to[p] = p;
    let q = 0;
    for (; q < max - p && a[a.length - 1 - q] === b[b.length - 1 - q]; q++) to[a.length - 1 - q] = b.length - 1 - q;
    const n = a.length - p - q;
    const m = b.length - p - q;
    if (!n || !m || n * m > LCS_CELLS) return to;
    const w = m + 1;
    const len = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[p + i] === b[p + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[p + i] === b[p + j]) to[p + i++] = p + j++;
      else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
      else j++;
    }
    return to;
  }

  /** What turns the base into side `s` (its lines `all`, `to` from the base's): [{ a, b, lines }], base lines a to b become `lines`. */
  function editsOf(count, s) {
    const out = [];
    let i = 0;
    let j = 0;
    while (i < count || j < s.all.length) {
      if (i < count && s.to[i] === j) {
        i++;
        j++;
        continue;
      }
      const a = i;
      while (i < count && s.to[i] < 0) i++;
      const end = i < count ? s.to[i] : s.all.length;
      out.push({ a, b: i, lines: s.all.slice(j, end) });
      j = end;
    }
    return out;
  }

  /**
   * `mine` and `theirs`, two texts that both started as `base`, as one text. By lines (a CR
   * before the newline aside): a change one side made alone is taken from that side, the same
   * change made by both is taken once. Where both changed the same lines differently, or added
   * lines at the same place, both are kept, mine first then theirs (what they begin or end with
   * alike once), with no marks: nothing either side typed is dropped, and a line one side deleted
   * while the other edited it stays as edited.
   */
  function merge(base, mine, theirs) {
    [base, mine, theirs] = [base, mine, theirs].map((t) => String(t ?? ""));
    if (mine === theirs || theirs === base) return mine;
    if (mine === base) return theirs;
    const keyOf = (l) => (l.endsWith("\r") ? l.slice(0, -1) : l);
    const ids = new Map();
    const read = (text) => {
      const s = splitLines(text);
      s.ids = s.all.map((l) => {
        const k = keyOf(l);
        if (!ids.has(k)) ids.set(k, ids.size);
        return ids.get(k);
      });
      return s;
    };
    const [B, M, T] = [read(base), read(mine), read(theirs)];
    const count = B.all.length;
    for (const s of [M, T]) {
      s.to = align(B.ids, s.ids);
      s.edits = editsOf(count, s);
    }
    const out = [];
    let at = 0;
    // Base lines up to `to` that neither side changed, as mine has them.
    const keep = (to) => {
      while (at < to) out.push(M.all[M.to[at++]]);
    };
    // Side `s`'s lines for base lines lo to hi, given its edits there.
    const part = (s, edits, lo, hi) => {
      const lines = [];
      let k = lo;
      for (const e of edits) {
        while (k < e.a) lines.push(s.all[s.to[k++]]);
        lines.push(...e.lines);
        k = e.b;
      }
      while (k < hi) lines.push(s.all[s.to[k++]]);
      return lines;
    };
    const same = (x, y) => keyOf(x) === keyOf(y);
    // Two edits meet when they change a base line in common, or add lines at the same place.
    const meet = (x, lo, hi) => (x.a < hi && lo < x.b) || (x.a === x.b && lo === hi && x.a === lo);
    let i = 0;
    let j = 0;
    while (i < M.edits.length || j < T.edits.length) {
      const x = M.edits[i];
      const y = T.edits[j];
      if (x && y && meet(x, y.a, y.b)) {
        // Every edit of either side that reaches into the same lines is settled with them.
        const lo = Math.min(x.a, y.a);
        let hi = Math.max(x.b, y.b);
        const from = [i++, j++];
        for (;;) {
          if (M.edits[i] && meet(M.edits[i], lo, hi)) hi = Math.max(hi, M.edits[i++].b);
          else if (T.edits[j] && meet(T.edits[j], lo, hi)) hi = Math.max(hi, T.edits[j++].b);
          else break;
        }
        keep(lo);
        const m = part(M, M.edits.slice(from[0], i), lo, hi);
        const t = part(T, T.edits.slice(from[1], j), lo, hi);
        let p = 0;
        while (p < m.length && p < t.length && same(m[p], t[p])) p++;
        let q = 0;
        while (q < m.length - p && q < t.length - p && same(m[m.length - 1 - q], t[t.length - 1 - q])) q++;
        out.push(...m.slice(0, m.length - q), ...t.slice(p, t.length - q), ...m.slice(m.length - q));
        at = hi;
      } else {
        // One side's alone: the one that comes first in the base (lines added before a changed line first).
        const first = !y || (x && (x.a < y.a || (x.a === y.a && x.b <= y.b)));
        const e = first ? M.edits[i++] : T.edits[j++];
        keep(e.a);
        out.push(...e.lines);
        at = e.b;
      }
    }
    keep(count);
    // The newline at the end is merged as a line is: the side that changed it has it its way.
    const fin = M.fin !== B.fin ? M.fin : T.fin;
    return out.join("\n") + (fin ? "\n" : "");
  }

  /** Where offset `pos` of `old` is in `next`: as it was before what changed, moved along with the text after it, at its end inside it. */
  function moved(pos, old, next) {
    const d = diff(old, next);
    if (!d || pos <= d.a) return pos;
    return pos >= d.b ? pos + d.text.length - (d.b - d.a) : d.a + d.text.length;
  }

  const dayFmt = new Map();
  /** The list's group of a note edited at `at`: today, yesterday, week, month or m:YYYY-MM, by calendar days in `tz`. */
  function groupOf(at, now, tz) {
    let f = dayFmt.get(tz);
    if (!f) dayFmt.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" })));
    const dn = (t) => {
      const k = f.format(t);
      return Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 864e5;
    };
    const d = dn(now) - dn(at);
    if (d <= 0) return "today";
    if (d === 1) return "yesterday";
    if (d <= 7) return "week";
    if (d <= 30) return "month";
    return `m:${f.format(at).slice(0, 7)}`;
  }

  return Object.freeze({
    fold, wordCount, lines, headOf, nameOf, order, pick, matches, newId, fromLegacy, parse, inline, render, toggleTask, continueList, isItem, plainLine,
    fences, tokens, overlay, snap, hasMarks, foldMap, findAll, excerpt, outline, taskStats, tagsOf, linksOf, summary, stats, diff, moveDone, toggleTaskAt, groupOf, merge, moved,
  });
})();
