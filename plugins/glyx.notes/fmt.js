// The editor's formatting, as pure edits: each transform takes the note's text and its selection
// [s, e) and returns the one smallest replace that does it, { a, b, text, sel: [s, e] } (a and b
// in the old text, sel in the new), or null when it changes nothing or the result would pass
// `max` (20000 characters unless opt.max says). The screen applies it through the field's own
// insertText, so each is one step of the field's undo, and its input event saves it.
const NotesFmt = (() => {
  const LIMIT = 20000;
  const TASK = /^(\s*)[-*+]\s+\[([ xX])\](?:\s|$)/;
  const MARKER = /^(\s*)(?:[-*+]\s+\[[ xX]\](?:\s|$)|[-*+]\s+|\d{1,9}[.)]\s+)?(.*)$/;
  // A word for bold and italic: letters and digits (an underscore is a mark here, as in _italic_).
  const WORD = /[\p{L}\p{N}\p{M}]/u;

  function finish(value, next, sel, opt) {
    if (next.length > (opt?.max ?? LIMIT)) return null;
    return NotesMd.diff(value, next, sel);
  }

  /** The lines the selection touches: [ls, le) and their texts; a selection ending at a line's start leaves that line out. */
  function span(v, s, e) {
    const ls = s > 0 ? v.lastIndexOf("\n", s - 1) + 1 : 0;
    const last = e > s && v[e - 1] === "\n" ? e - 1 : e;
    let le = v.indexOf("\n", Math.max(last, ls));
    if (le < 0) le = v.length;
    return { ls, le, lines: v.slice(ls, le).split("\n") };
  }

  /**
   * The lines of the selection changed by fn(line, i) → new line, the selection kept over the
   * same words: a position moves with its line's change, never before the line's start.
   */
  function mapLines(v, s, e, fn, opt) {
    const { ls, le, lines } = span(v, s, e);
    const out = lines.map(fn);
    const block = out.join("\n");
    const next = v.slice(0, ls) + block + v.slice(le);
    const move = (pos) => {
      if (pos > le) return pos + block.length - (le - ls);
      let at = ls;
      let nat = ls;
      for (let i = 0; i < lines.length; i++) {
        const end = at + lines[i].length;
        if (pos <= end) return Math.min(nat + out[i].length, Math.max(nat, pos - at + nat + (out[i].length - lines[i].length)));
        at = end + 1;
        nat += out[i].length + 1;
      }
      return nat;
    };
    const sel = s === e ? [move(s), move(s)] : lines.length > 1 ? [ls, ls + block.length + (e > le ? e - le : 0)] : [move(s), move(e)];
    return finish(v, next, sel, opt);
  }

  /** **bold**, _italic_, ~~strike~~ or `code` on or off: the selection, else the word at the caret, else an empty pair. */
  function wrap(v, s, e, opt = {}) {
    const mark = opt.mark || "**";
    const m = mark.length;
    if (s === e) {
      if (v.slice(s - m, s) === mark && v.slice(s, s + m) === mark) return finish(v, v.slice(0, s - m) + v.slice(s + m), [s - m, s - m], opt);
      let ws = s;
      let we = s;
      while (ws > 0 && WORD.test(v[ws - 1])) ws--;
      while (we < v.length && WORD.test(v[we])) we++;
      if (ws === we) return finish(v, v.slice(0, s) + mark + mark + v.slice(s), [s + m, s + m], opt);
      if (v.slice(ws - m, ws) === mark && v.slice(we, we + m) === mark) return finish(v, v.slice(0, ws - m) + v.slice(ws, we) + v.slice(we + m), [s - m, s - m], opt);
      return finish(v, v.slice(0, ws) + mark + v.slice(ws, we) + mark + v.slice(we), [s + m, s + m], opt);
    }
    if (v.slice(s, e).includes("\n")) {
      // Line by line: a mark does not run over a line break.
      const { ls, lines } = span(v, s, e);
      let at = ls;
      const parts = lines.map((l) => {
        const from0 = Math.max(s, at) - at;
        const to = Math.min(e, at + l.length) - at;
        at += l.length + 1;
        // A line taken from its start keeps its heading or list mark outside the pair.
        const mark0 = Math.max(l.length - MARKER.exec(l)[2].length, /^\s{0,3}#{1,6}\s+/.exec(l)?.[0].length ?? 0);
        const from = from0 === 0 ? mark0 : from0;
        return { l, from, to: Math.max(from, to) };
      });
      const on = (p) => {
        const t = p.l.slice(p.from, p.to).trim();
        return t.length >= 2 * m && t.startsWith(mark) && t.endsWith(mark);
      };
      const live = parts.filter((p) => p.l.slice(p.from, p.to).trim());
      if (!live.length) return null;
      const off = live.every(on);
      const out = parts.map((p) => {
        const mid = p.l.slice(p.from, p.to);
        if (!mid.trim()) return p.l;
        const lead = mid.length - mid.trimStart().length;
        const t = mid.trim();
        const inner = off ? t.slice(m, t.length - m) : on(p) ? t : mark + t + mark;
        return p.l.slice(0, p.from) + mid.slice(0, lead) + inner + mid.slice(lead + t.length) + p.l.slice(p.to);
      });
      const { le } = span(v, s, e);
      const block = out.join("\n");
      return finish(v, v.slice(0, ls) + block + v.slice(le), [s, Math.max(s, e + block.length - (le - ls))], opt);
    }
    const t = v.slice(s, e);
    if (t.length >= 2 * m && t.startsWith(mark) && t.endsWith(mark)) return finish(v, v.slice(0, s) + t.slice(m, -m) + v.slice(e), [s, e - 2 * m], opt);
    if (v.slice(s - m, s) === mark && v.slice(e, e + m) === mark) return finish(v, v.slice(0, s - m) + t + v.slice(e + m), [s - m, e - m], opt);
    const lead = t.length - t.trimStart().length;
    const trail = t.length - t.trimEnd().length;
    if (lead === t.length) return finish(v, v.slice(0, e) + mark + mark + v.slice(e), [e + m, e + m], opt);
    const a = s + lead;
    const b = e - trail;
    return finish(v, v.slice(0, a) + mark + v.slice(a, b) + mark + v.slice(b), [a + m, b + m], opt);
  }

  const headingOf = (l) => /^\s{0,3}(#{1,6})\s+/.exec(l)?.[1].length ?? 0;
  const unhead = (l) => l.replace(/^\s{0,3}#{1,6}\s+/, "");

  /** The lines as headings of `level` (1 to 3; 0 a paragraph); lines already of that level become paragraphs. */
  function heading(v, s, e, opt = {}) {
    const level = Math.max(0, Math.min(6, opt.level | 0));
    const { lines } = span(v, s, e);
    const live = lines.filter((l) => l.trim());
    const clear = !level || (live.length > 0 && live.every((l) => headingOf(l) === level));
    return mapLines(v, s, e, (l) => {
      if (!l.trim() && lines.length > 1) return l;
      const body = unhead(l);
      return clear ? body : `${"#".repeat(level)} ${body.replace(/^\s+/, "")}`;
    }, opt);
  }

  function kindOf(l) {
    if (TASK.test(l)) return "task";
    if (/^\s*[-*+]\s/.test(l)) return "ul";
    if (/^\s*\d{1,9}[.)]\s/.test(l)) return "ol";
    return null;
  }

  /** The lines as a bulleted (ul), numbered (ol, numbered anew) or check (task) list; a list of that kind already goes back to text. */
  function list(v, s, e, opt = {}) {
    const kind = opt.kind || "ul";
    const { lines } = span(v, s, e);
    const live = lines.filter((l) => l.trim());
    const off = live.length > 0 && live.every((l) => kindOf(l) === kind);
    let n = 0;
    return mapLines(v, s, e, (l) => {
      if (!l.trim() && lines.length > 1) return l;
      const [, indent, rest] = MARKER.exec(l);
      if (off) return indent + rest;
      const mark = kind === "ol" ? `${++n}. ` : kind === "task" ? "- [ ] " : "- ";
      return indent + mark + rest;
    }, opt);
  }

  /** Ctrl+Enter: the selected tasks ticked (all of them when one is not, else all unticked); another line becomes a task. */
  function done(v, s, e, opt = {}) {
    const { lines } = span(v, s, e);
    const tasks = lines.filter((l) => TASK.test(l));
    const tick = tasks.some((l) => TASK.exec(l)[2] === " ");
    return mapLines(v, s, e, (l) => {
      const m = TASK.exec(l);
      if (m) return l.replace(/\[([ xX])\]/, tick ? "[x]" : "[ ]");
      if (!l.trim() && lines.length > 1) return l;
      const [, indent, rest] = MARKER.exec(l);
      return `${indent}- [ ] ${rest}`;
    }, opt);
  }

  /** Two spaces before each line (the caret's line when nothing is selected). */
  function indent(v, s, e, opt = {}) {
    const { lines } = span(v, s, e);
    return mapLines(v, s, e, (l) => (l.trim() || lines.length === 1 ? `  ${l}` : l), opt);
  }

  /** Up to two spaces (or a tab) off each line; null when no line has any. */
  function outdent(v, s, e, opt = {}) {
    return mapLines(v, s, e, (l) => l.replace(/^(?: {1,2}|\t)/, ""), opt);
  }

  /** [selection](|), or [|](url) when the selection is an address, or [|]() with none. */
  function link(v, s, e, opt = {}) {
    const t = v.slice(s, e);
    if (t.includes("\n")) return null;
    if (/^https?:\/\/\S+$/.test(t)) return finish(v, `${v.slice(0, s)}[](${t})${v.slice(e)}`, [s + 1, s + 1], opt);
    const c = t ? s + t.length + 3 : s + 1;
    return finish(v, `${v.slice(0, s)}[${t}]()${v.slice(e)}`, [c, c], opt);
  }

  /** A horizontal rule on its own line: in place of an empty line, else after the caret's line with a blank line before it. */
  function rule(v, s, e, opt = {}) {
    const { ls, le } = span(v, s, s);
    if (!v.slice(ls, le).trim()) {
      const tail = le === v.length ? "\n" : "";
      const next = `${v.slice(0, ls)}---${tail}${v.slice(le)}`;
      const c = ls + 4;
      return finish(v, next, [c, c], opt);
    }
    const ins = "\n\n---\n";
    return finish(v, v.slice(0, le) + ins + v.slice(le), [le + ins.length, le + ins.length], opt);
  }

  /** `opt.str` in place of the selection, the caret after it (F5's date and time). */
  function stamp(v, s, e, opt = {}) {
    const str = String(opt.str ?? "");
    return finish(v, v.slice(0, s) + str + v.slice(e), [s + str.length, s + str.length], opt);
  }

  /** The selected lines once more under them, the selection on the copy. */
  function duplicate(v, s, e, opt = {}) {
    const { ls, le } = span(v, s, e);
    const block = v.slice(ls, le);
    const d = block.length + 1;
    return finish(v, `${v.slice(0, le)}\n${block}${v.slice(le)}`, [s + d, e + d], opt);
  }

  /** The selected lines one line up (dir < 0) or down; null at the top or the bottom. */
  function move(v, s, e, opt = {}) {
    const { ls, le } = span(v, s, e);
    const block = v.slice(ls, le);
    if ((opt.dir ?? 1) < 0) {
      if (ls === 0) return null;
      const ps = ls > 1 ? v.lastIndexOf("\n", ls - 2) + 1 : 0;
      const prev = v.slice(ps, ls - 1);
      const d = prev.length + 1;
      return finish(v, `${v.slice(0, ps)}${block}\n${prev}${v.slice(le)}`, [s - d, e - d], opt);
    }
    if (le === v.length) return null;
    let ne = v.indexOf("\n", le + 1);
    if (ne < 0) ne = v.length;
    const nxt = v.slice(le + 1, ne);
    const d = nxt.length + 1;
    return finish(v, `${v.slice(0, ls)}${nxt}\n${block}${v.slice(ne)}`, [s + d, e + d], opt);
  }

  /** Every hit [[a, b]] replaced by `rep` as one edit; the caret (opt.caret) kept by the words around it. */
  function replaceAll(v, hits, rep, opt = {}) {
    if (!hits?.length) return null;
    const r = String(rep ?? "");
    let out = "";
    let at = 0;
    let caret = opt.caret ?? 0;
    let moved = caret;
    for (const [a, b] of hits) {
      out += v.slice(at, a) + r;
      at = b;
      if (caret >= b) moved += r.length - (b - a);
      else if (caret > a) moved = out.length;
    }
    const next = out + v.slice(at);
    return finish(v, next, [moved, moved], opt);
  }

  return Object.freeze({ wrap, heading, list, done, indent, outdent, link, rule, stamp, duplicate, move, replaceAll, span });
})();
