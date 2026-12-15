// A patch as git prints it (`git diff`, unified), read into files, hunks and lines, and what the
// screen needs from them: the rows of a side-by-side view, the part of a changed line that
// differs, and one hunk as a patch of its own (to stage, unstage or discard it alone). Pure: no
// host, no DOM. Global `GitDiff`; test/sdk/glyx.git.test.mjs.
const GitDiff = (() => {
  "use strict";

  const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

  /**
   * The files of `text`. Each: `head` (the lines before its first hunk, as git wrote them),
   * `from` and `to` (paths, null for /dev/null), `binary`, `added`, `deleted`, and `hunks`. A hunk:
   * `head` (its `@@` line), `oldStart`, `newStart`, `section` (the function git names after `@@`),
   * and `lines`: `{ t, text, o, n }` with `t` one of " " (context), "+", "-" and "\" (no newline
   * at the end of the file), and the line's number on the old side (`o`) and the new (`n`).
   */
  function parse(text) {
    const files = [];
    let file = null;
    let hunk = null;
    let o = 0;
    let n = 0;
    const lines = String(text || "").split("\n");
    // The text ends with a newline: the last piece is not a line.
    if (lines.at(-1) === "") lines.pop();
    for (let raw of lines) {
      if (raw.endsWith("\r") && (!hunk || raw.startsWith("diff --git "))) raw = raw.slice(0, -1);
      if (raw.startsWith("diff --git ") || (!file && (raw.startsWith("--- ") || raw.startsWith("Binary files ")))) {
        file = { head: [], from: null, to: null, binary: false, added: 0, deleted: 0, hunks: [] };
        files.push(file);
        hunk = null;
      }
      if (!file) continue;
      const m = HUNK.exec(raw);
      if (m) {
        o = +m[1];
        n = +m[3];
        hunk = { head: raw, oldStart: o, oldLines: m[2] == null ? 1 : +m[2], newStart: n, newLines: m[4] == null ? 1 : +m[4], section: m[5] || "", lines: [] };
        file.hunks.push(hunk);
        continue;
      }
      if (!hunk) {
        file.head.push(raw);
        if (raw.startsWith("--- ")) file.from = pathOf(raw.slice(4), "a/");
        else if (raw.startsWith("+++ ")) file.to = pathOf(raw.slice(4), "b/");
        else if (raw.startsWith("rename from ")) file.from = raw.slice(12);
        else if (raw.startsWith("rename to ")) file.to = raw.slice(10);
        else if (raw.startsWith("Binary files ") || raw === "GIT binary patch") file.binary = true;
        continue;
      }
      const t = raw[0];
      if (t === "+") (hunk.lines.push({ t, text: raw.slice(1), o: null, n: n++ }), file.added++);
      else if (t === "-") (hunk.lines.push({ t, text: raw.slice(1), o: o++, n: null }), file.deleted++);
      else if (t === "\\") hunk.lines.push({ t, text: raw.slice(2), o: null, n: null });
      else hunk.lines.push({ t: " ", text: raw.slice(1), o: o++, n: n++ });
    }
    return files;
  }

  /** `a/src/x.js` without its `a/`; null for /dev/null; a quoted path without its quotes. */
  function pathOf(p, prefix) {
    let s = p.split("\t")[0];
    if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
    if (s === "/dev/null") return null;
    return s.startsWith(prefix) ? s.slice(prefix.length) : s;
  }

  /** One hunk as a patch git applies: the file's own head, then the hunk as it was read. */
  function hunkPatch(file, hunk) {
    const body = hunk.lines.map((l) => (l.t === "\\" ? `\\ ${l.text}` : l.t + l.text));
    return [...file.head, hunk.head, ...body].join("\n") + "\n";
  }

  /**
   * A hunk for two columns: `{ left, right }` rows, each side a line of the hunk or null. A run
   * of deleted lines stands beside the added lines that follow it, one to one, the longer run
   * going on alone; `changed` marks a row whose two sides are one line edited.
   */
  function rows(hunk) {
    const out = [];
    const ls = hunk.lines;
    let i = 0;
    while (i < ls.length) {
      const l = ls[i];
      if (l.t === " ") {
        out.push({ left: l, right: l });
        i++;
        continue;
      }
      if (l.t === "\\") {
        i++;
        continue;
      }
      const del = [];
      const add = [];
      while (i < ls.length && (ls[i].t === "-" || ls[i].t === "\\")) (ls[i].t === "-" && del.push(ls[i]), i++);
      while (i < ls.length && (ls[i].t === "+" || ls[i].t === "\\")) (ls[i].t === "+" && add.push(ls[i]), i++);
      for (let k = 0; k < Math.max(del.length, add.length); k++) {
        out.push({ left: del[k] || null, right: add[k] || null, changed: !!(del[k] && add[k]) });
      }
    }
    return out;
  }

  /**
   * Which lines of a hunk are one line edited: a Map from a deleted line to the added line beside
   * it, and back. Only for runs of the same length, where line k of one is line k of the other.
   */
  function pairs(hunk) {
    const map = new Map();
    for (const r of rows(hunk)) {
      if (r.changed) (map.set(r.left, r.right), map.set(r.right, r.left));
    }
    return map;
  }

  /**
   * Two versions of a line as `[same start, what differs, same end]` each: what they share at
   * both ends is left plain, the middle is marked. null when they share too little for a mark to
   * say anything (the line was written anew).
   */
  function inline(a, b) {
    const max = Math.min(a.length, b.length);
    let s = 0;
    while (s < max && a[s] === b[s]) s++;
    let e = 0;
    while (e < max - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
    if ((s + e) * 3 < Math.max(a.length, b.length)) return null;
    return [[a.slice(0, s), a.slice(s, a.length - e), a.slice(a.length - e)], [b.slice(0, s), b.slice(s, b.length - e), b.slice(b.length - e)]];
  }

  /** The file a path names, and the folder it is in: `["main.js", "src/shell"]`. */
  function split(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? [path, ""] : [path.slice(i + 1), path.slice(0, i)];
  }

  return { parse, hunkPatch, rows, pairs, inline, split };
})();
