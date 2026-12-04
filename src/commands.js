// Quick capture in the command palette (docs/extension-kinds.md §5): a package command with a
// `prefix` (manifest.contributes.commands, 1-3 words checked in plugins.rs) runs from one line,
// "note: call Nam back" or "note call Nam back", with the rest as its text and no asking step.
// Pure, so it is tested alone (test/shell/commands.test.mjs).

/** A word, then a colon or spaces, then the text; or the word alone (with or without its colon). */
const WITH_TEXT = /^\s*([a-z][a-z0-9]*)(?:\s*:\s*|\s+)([\s\S]*)$/i;
const ALONE = /^\s*([a-z][a-z0-9]*)\s*$/i;

export const prefixesOf = (cmd) => (Array.isArray(cmd?.prefix) ? cmd.prefix.filter((p) => typeof p === "string") : []);

/** A word, then a colon: the user clearly meant a prefix ("ghi: …", not "ghi chú hôm nay"). */
const COLON = /^\s*[a-z][a-z0-9]*\s*:/i;

/**
 * The commands `typed` runs by prefix, `[{ pid, cmd, text, colon }]` (`plugins`: plugin_manifests',
 * id -> manifest, whose order is not stable). The first word must be one of a command's prefixes,
 * in any case; the text is what follows, trimmed, accents and case kept; `colon`, whether a colon
 * followed the word. A command needs text unless its input is optional, so a prefix typed alone
 * gives a row only for such a one. Packages that ship with Glyx come first, then by id, so a
 * prefix two packages claim runs the same one on every launch.
 */
export function prefixMatches(typed, plugins) {
  const s = String(typed ?? "");
  const m = s.match(WITH_TEXT) || s.match(ALONE);
  if (!m) return [];
  const word = m[1].toLowerCase();
  const text = (m[2] || "").trim();
  const colon = COLON.test(s);
  const out = [];
  for (const pid of inOrder(plugins)) {
    const man = plugins[pid];
    for (const cmd of man?.contributes?.commands || []) {
      if (!cmd?.input || !prefixesOf(cmd).includes(word)) continue;
      if (!text && !cmd.input.optional) continue;
      out.push({ pid, cmd, text, colon });
    }
  }
  return out;
}

/** Package ids, those that ship with Glyx first, then by id: the same order on every launch. */
function inOrder(plugins) {
  const own = (pid) => (pid.startsWith("glyx.") ? 0 : 1);
  return Object.keys(plugins || {}).sort((a, b) => own(a) - own(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** Prefixes the placeholder names before any other, as the plainest examples. */
const EXAMPLES = ["note", "todo"];

/**
 * A prefix for the palette's placeholder ("Type a command, or note: …"): note or todo when a
 * package has it, else the first in the order of prefixMatches (not of the object, which put a
 * package's word few would guess, such as "chi", there); null when there is none.
 */
export function firstPrefix(plugins) {
  const all = inOrder(plugins).flatMap((pid) => (plugins[pid]?.contributes?.commands || []).filter((c) => c?.input).flatMap(prefixesOf));
  return EXAMPLES.find((p) => all.includes(p)) ?? all[0] ?? null;
}
