// Suggestions for options marked `"suggest": "status"` and `"suggest": "server"` (docs/settings.md
// §4.2), and the settings drawer's `suggest` that joins them with places and feeds.
//
// "status": a company's name or site typed where a status page goes (zoom.us, Zoom), the status
// pages the app found for it (status_find, src-tauri/src/status_find.rs). "server": the web
// servers on this computer and on its network, as soon as the empty field gets the focus
// (server_find, src-tauri/src/server_find.rs), and an address typed without its scheme
// (192.168.1.10:8006, example.com) written out whole. The app asks, not the widget, which may
// reach only the addresses in its options; the one picked becomes one of them.

import { placeSuggest } from "./place-suggest.js";
import { feedSuggest, joinSuggest, siteOf } from "./feed-suggest.js";

const WORDS = {
  looking: { en: "Looking for a status page for {what}…", vi: "Đang tìm trang trạng thái của {what}…" },
  none: { en: "No status page found for {what}", vi: "Không tìm thấy trang trạng thái nào của {what}" },
  failed: { en: "Could not look for {what}", vi: "Không tìm được cho {what}" },
  scanning: { en: "Looking for servers on this PC and your network…", vi: "Đang tìm máy chủ trên máy này và trong mạng…" },
  thisPc: { en: "This PC", vi: "Máy này" },
  network: { en: "Your network", vi: "Mạng của bạn" },
  router: { en: "Router", vi: "Router" },
};
const sayIn = (lang) => {
  const short = String(lang || "en").slice(0, 2).toLowerCase();
  return (key, what = "") => (WORDS[key][short] || WORDS[key].en).replace("{what}", what);
};

/** Lowercase, without accents. */
const fold = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();

/** What `text` asks a status page for: a site ("zoom.us"), or a name of 3 letters or more ("Zoom"), else null. */
export function statusQuery(text) {
  const t = String(text || "").trim();
  if (siteOf(t)) return siteOf(t);
  return /^[a-z0-9][a-z0-9 -]*$/i.test(t) && t.replace(/\s/g, "").length >= 3 ? t : null;
}

/** The form's `suggest` for status page options. `invoke` is Tauri's. */
export function statusSuggest(invoke, lang = navigator.language) {
  const say = sayIn(lang);
  const cache = new Map();
  return {
    linked: () => [],
    // The places are asked over the Internet: once the typing has paused a little longer.
    delay: (key, spec) => (spec.suggest === "status" ? 600 : undefined),
    busy: (key, spec, text) => (spec.suggest === "status" && statusQuery(text) ? say("looking", statusQuery(text)) : null),
    async find(key, spec, text) {
      if (spec.suggest !== "status") return [];
      const what = statusQuery(text);
      if (!what) return [];
      const q = text.trim().toLowerCase();
      if (!cache.has(q)) {
        cache.set(q, invoke("status_find", { text: text.trim() }).catch(() => {
          cache.delete(q);
          return null;
        }));
      }
      const found = await cache.get(q);
      if (found == null) return [{ label: say("failed", what), note: true }];
      if (!found.length) return [{ label: say("none", what), note: true }];
      // What was typed is the page already: nothing to offer instead.
      const typed = text.trim().replace(/\/+$/, "").toLowerCase();
      if (found.length === 1 && found[0].url.toLowerCase() === typed) return [];
      return found.map((f) => ({ label: f.title || what, detail: f.url, value: f.url }));
    },
  };
}

/**
 * An address typed without its scheme, written out: `http://` for this computer, a device by its
 * IP address or a name of the local network (nas.local), `https://` for a site. Null for what is
 * no address, or one with its scheme already.
 */
export function addressOf(text) {
  const t = String(text || "").trim();
  const m = /^([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?(\/\S*)?$/i.exec(t);
  if (!m || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return null;
  const host = m[1].toLowerCase();
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[");
  const local = ip || host === "localhost" || /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(host);
  if (!local && !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host)) return null;
  return `${local ? "http" : "https"}://${t}`;
}

/** The form's `suggest` for server options. `invoke` is Tauri's. */
export function serverSuggest(invoke, lang = navigator.language) {
  const say = sayIn(lang);
  // One look around a minute: the servers found are asked again after that.
  const FRESH_MS = 60_000;
  let scan = null;
  let at = 0;
  let done = false;
  const servers = () => {
    if (!scan || Date.now() - at > FRESH_MS) {
      at = Date.now();
      done = false;
      scan = invoke("server_find").then(
        (list) => ((done = true), Array.isArray(list) ? list : []),
        () => ((done = true), (scan = null), []),
      );
    }
    return scan;
  };
  /** A server found as a suggestion: its name filled with the pick. */
  const item = (s) => {
    const where = String(s.url || "").replace(/^\w+:\/\//, "");
    if (s.kind === "local") {
      const name = s.folder || String(s.process || "").replace(/\.exe$/i, "") || where;
      return { label: name, detail: [say("thisPc"), where, s.process].filter(Boolean).join(" · "), value: s.url, set: { name } };
    }
    const router = s.role === "router" ? (s.vendor ? `${say("router")} (${s.vendor})` : say("router")) : "";
    const name = s.name || router || s.vendor || s.ip || where;
    return { label: name, detail: [say("network"), where].join(" · "), value: s.url, set: { name } };
  };
  return {
    linked: () => [],
    // Asked as soon as the empty field gets the focus.
    min: (key, spec) => (spec.suggest === "server" ? 0 : undefined),
    delay: (key, spec) => (spec.suggest === "server" ? 150 : undefined),
    busy: (key, spec) => (spec.suggest === "server" && !done ? say("scanning") : null),
    async find(key, spec, text) {
      if (spec.suggest !== "server") return [];
      const words = fold(text).split(/\s+/).filter(Boolean);
      const found = (await servers()).map(item).filter((f) => words.every((w) => fold(`${f.label} ${f.detail} ${f.value}`).includes(w)));
      const typed = addressOf(text);
      const out = typed && !found.some((f) => f.value === typed) ? [{ label: text.trim(), detail: typed, value: typed }, ...found] : found;
      return out.slice(0, 12);
    },
  };
}

/** The settings drawer's `suggest` for widget `instanceId`: places, feeds, status pages and servers. */
export function formSuggest(invoke, instanceId, lang = navigator.language) {
  return joinSuggest(placeSuggest(invoke, instanceId, lang), feedSuggest(invoke, lang), statusSuggest(invoke, lang), serverSuggest(invoke, lang));
}
