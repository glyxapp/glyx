// What widgets and mini apps share with an assistant (docs/extension-kinds.md §4.5), kept in the
// shell's memory only, never on disk, and handed to the assistant only for what the user allowed
// in Settings › Assistant. A widget shares at most 5 lines of 160 characters (host.share, else its
// glance); a mini app whose manifest says `share.text` also full texts the user marked in it
// (Notes), from its own instance only (layout.apps' `shareText`): at most 10, each at most 8000
// characters and 24000 in all, cut in order. Pure of the DOM: test/shell/share.test.mjs.

export const LINES = 5;
export const LINE_CHARS = 160;
export const TEXTS = 10;
export const TEXT_CHARS = 8000;
export const ALL_CHARS = 24000;
export const TITLE_CHARS = 120;

/** `texts` as kept: [{ title, text }], capped as above; null when it is no list. */
export function capTexts(texts) {
  if (!Array.isArray(texts)) return null;
  const out = [];
  let room = ALL_CHARS;
  for (const x of texts.slice(0, TEXTS)) {
    if (room <= 0) break;
    const text = String(x?.text ?? "").slice(0, Math.min(TEXT_CHARS, room));
    if (!text.trim()) continue;
    out.push({ title: String(x?.title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_CHARS), text });
    room -= text.length;
  }
  return out;
}

/**
 * The store: set(id, lines, own, texts) for what instance `id` shares (`own`: host.share; else its
 * glance, which never replaces an own share; `texts` only from an app that may share them, else
 * null), fromFrame(id, cfg, m) for a hidden frame's, list(layout) for the companion, drop(id) when
 * an app's own frame goes (what it shared may be out of date by the time it runs again). `now()`
 * stamps each entry.
 */
export function shareStore(now = () => Date.now()) {
  const shared = new Map();
  function set(id, lines, own, texts = null) {
    if (!Array.isArray(lines) || (!own && shared.get(id)?.own)) return;
    const e = { lines: lines.slice(0, LINES).map((l) => String(l ?? "").slice(0, LINE_CHARS)).filter(Boolean), at: now(), own: !!own };
    const t = own ? capTexts(texts) : null;
    if (t) e.texts = t;
    shared.set(id, e);
  }
  /**
   * What the companion or the assistant (`slot`) may read now: of the widgets on the pages and the
   * apps' own instances (`layout.apps`, page null) the user allowed (`layout[slot].shareWith`),
   * what each shared: [{ widget, name, page, lines, at, app?, texts? }]. Texts only of an app that
   * may share them.
   */
  function list(layout, slot = "companion") {
    const allowed = new Set(layout?.[slot]?.shareWith || []);
    const out = (layout?.pages || []).flatMap((p) => (p.widgets || []).filter((w) => allowed.has(w.id) && shared.has(w.id))
      .map((w) => ({ widget: w.id, name: w.title, page: p.name, lines: shared.get(w.id).lines, at: shared.get(w.id).at })));
    for (const a of layout?.apps || []) {
      const e = shared.get(a.id);
      if (!e || !allowed.has(a.id) || !a.share) continue;
      out.push({ widget: a.id, name: a.title, page: null, app: true, lines: e.lines, at: e.at, ...(a.shareText && e.texts ? { texts: e.texts } : {}) });
    }
    return out;
  }
  /**
   * A hidden frame's `share` or `glance` message (main.js headlessMessage), `cfg` its config:
   * host.share when it may share, with the texts when it may share them; its glance only from an
   * app's own instance that shares no texts (Lịch âm: its summary is its glance), since that
   * instance has no card to send it. A Notes glance names a note the user may not have marked.
   */
  function fromFrame(id, cfg, m) {
    if (!cfg?.share) return;
    if (m?.type === "share") set(id, m.lines, true, cfg.shareText ? m.texts : null);
    else if (m?.type === "glance" && cfg.own && !cfg.shareText && m.text) set(id, [m.text], false);
  }
  return { set, list, fromFrame, get: (id) => shared.get(id) ?? null, drop: (id) => shared.delete(id) };
}

/**
 * The apps' own instances the user lets the assistant or the companion read (`@app:<plugin>` in
 * their shareWith), when it may read any: each runs in a hidden frame while so, to share
 * (extensions.js headlessExtra).
 */
export function sharedApps(layout) {
  const ids = [layout?.assistant, layout?.companion].filter((c) => c?.share && !c.error).flatMap((c) => c.shareWith || []);
  return [...new Set(ids.filter((id) => typeof id === "string" && id.startsWith("@app:")))];
}
