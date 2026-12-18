// Suggestions for an option marked `"suggest": "feed"` (docs/settings.md §4.2): when the user
// types a site's address (theverge.com) where a feed's address goes, the feeds that site has, so
// a reader who does not know a feed's address still finds it. The app reads the page
// (feed_find, src-tauri/src/feed_find.rs), not the widget, which may reach only the addresses in
// its options; the feed picked becomes one of them.

import { placeSuggest } from "./place-suggest.js";

const WORDS = {
  looking: { en: "Looking for feeds on {site}…", vi: "Đang tìm feed trên {site}…" },
  none: { en: "No feed found on {site}", vi: "Không tìm thấy feed nào trên {site}" },
  failed: { en: "Could not open {site}", vi: "Không mở được {site}" },
};

/** The site `text` names when it reads as a web address ("theverge.com", "https://…"), else null. */
export function siteOf(text) {
  const t = String(text || "").trim();
  if (!t || /\s/.test(t)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !/^https?:\/\//i.test(t)) return null;
  const m = /^(?:https?:\/\/)?([^/?#:@]+)(?=[/?#:]|$)/i.exec(t);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/^www\./, "");
  // A dot inside, and a top-level name of two letters or more: "news" or "theverge.c" is still being typed.
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) ? host : null;
}

/** Whether two addresses are the same feed, a scheme or a final slash apart. */
const same = (a, b) => String(a).replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase() === String(b).replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();

/** The form's `suggest` (form.js renderForm) for feed options. `invoke` is Tauri's. */
export function feedSuggest(invoke, lang = navigator.language) {
  const short = String(lang || "en").slice(0, 2).toLowerCase();
  const say = (key, site) => (WORDS[key][short] || WORDS[key].en).replace("{site}", site);
  const cache = new Map();
  return {
    linked: () => [],
    // A page takes a moment to read: it is asked once the typing has paused a little longer.
    delay: (key, spec) => (spec.suggest === "feed" ? 600 : undefined),
    busy: (key, spec, text) => (spec.suggest === "feed" && siteOf(text) ? say("looking", siteOf(text)) : null),
    async find(key, spec, text) {
      if (spec.suggest !== "feed") return [];
      const site = siteOf(text);
      if (!site) return [];
      const address = text.trim();
      const q = address.toLowerCase();
      if (!cache.has(q)) {
        cache.set(q, invoke("feed_find", { address }).catch(() => {
          cache.delete(q);
          return null;
        }));
      }
      const found = await cache.get(q);
      if (found == null) return [{ label: say("failed", site), note: true }];
      if (!found.length) return [{ label: say("none", site), note: true }];
      // What was typed is the feed already: nothing to offer instead.
      if (found.length === 1 && same(found[0].url, address)) return [];
      return found.map((f) => ({ label: f.title || site, detail: f.url, value: f.url }));
    },
  };
}

/** Several `suggest`s as one: each answers for the options it knows and gives nothing for others. */
export function joinSuggest(...parts) {
  const first = (name, args) => {
    for (const p of parts) {
      const v = p[name]?.(...args);
      if (v != null) return v;
    }
    return null;
  };
  return {
    linked: (key, spec) => parts.flatMap((p) => p.linked?.(key, spec) || []),
    delay: (key, spec) => first("delay", [key, spec]) ?? undefined,
    busy: (key, spec, text) => first("busy", [key, spec, text]),
    async find(key, spec, text) {
      const all = await Promise.all(parts.map((p) => Promise.resolve(p.find(key, spec, text)).catch(() => [])));
      return all.flat();
    },
  };
}

/** The settings drawer's `suggest` for widget `instanceId`: places (place-suggest.js) and feeds. */
export function formSuggest(invoke, instanceId, lang = navigator.language) {
  return joinSuggest(placeSuggest(invoke, instanceId, lang), feedSuggest(invoke, lang));
}
