// The notes of an update, as Settings › About & updates shows them. They are the release's text
// (CHANGELOG.md's section for the version): Markdown, which was shown as it is written, with its
// ###, ** and ` marks. Read here into headings, lists and paragraphs with bold and code; nothing
// of the text is ever HTML (each piece is a text node), and a link is its text alone: the notes
// come from the network.

import { h } from "./dom.js";

/** The pieces of one line: a string, or ["b" | "code", text]; a link is its text. */
export function inline(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\([^)\s]*\)/g)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(m[1] != null ? ["b", m[1]] : m[2] != null ? ["code", m[2]] : m[3]);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/**
 * The blocks of `text`: ["h" | "p", pieces] and ["ul", [pieces of each item]]. A line under an
 * item or a paragraph goes on with it; an empty line ends it.
 */
export function blocks(text) {
  const out = [];
  /** The pieces a line with no mark of its own goes on with. */
  let open = null;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    const head = line.match(/^#{1,6}\s+(.*)$/);
    const item = line.match(/^[-*+]\s+(.*)$/);
    if (!line) open = null;
    else if (head) (out.push(["h", inline(head[1])]), (open = null));
    else if (item) {
      if (out.at(-1)?.[0] !== "ul") out.push(["ul", []]);
      out.at(-1)[1].push((open = inline(item[1])));
    } else if (open) open.push(" ", ...inline(line));
    else out.push(["p", (open = inline(line))]);
  }
  return out;
}

const piece = (p) => (typeof p === "string" ? p : h(p[0], {}, p[1]));

/** The notes as elements, in a box that scrolls (shell.css .as-notes). */
export function notesView(text) {
  return h("div", { class: "as-notes" }, ...blocks(text).map(([kind, body]) => (kind === "ul"
    ? h("ul", {}, ...body.map((li) => h("li", {}, ...li.map(piece))))
    : h(kind === "h" ? "h4" : "p", {}, ...body.map(piece)))));
}
