// Suggestions for an option marked `"suggest": "place"` (docs/settings.md §4.2): places that
// match what the user types, from Open-Meteo's geocoding (the API the weather widgets already
// use), each filling the place's name and its `latitude` and `longitude` options, so the widget
// shows the place picked and not the first one of that name. The request is made as the widget
// being set up (plugin_call fetch), so it goes only where that widget may go: a plugin without
// geocoding-api.open-meteo.com in its `net` gets no suggestions, and the field stays plain text.

const API = "https://geocoding-api.open-meteo.com/v1/search";

/** The options a pick fills besides the place's own, when the widget has them. */
const COORDS = ["latitude", "longitude"];

/**
 * The form's `suggest` (form.js renderForm) for widget `instanceId`, in language `lang` (names
 * as Open-Meteo has them in it, such as "Hà Nội"). `invoke` is Tauri's.
 */
export function placeSuggest(invoke, instanceId, lang = navigator.language) {
  const language = String(lang || "en").slice(0, 2).toLowerCase();
  const cache = new Map();
  return {
    linked: (key, spec) => (spec.suggest === "place" ? COORDS : []),
    async find(key, spec, text) {
      if (spec.suggest !== "place") return [];
      const q = text.trim().toLowerCase();
      if (!cache.has(q)) {
        const url = `${API}?${new URLSearchParams({ name: text.trim(), count: "8", language, format: "json" })}`;
        cache.set(q, invoke("plugin_call", { instanceId, method: "fetch", args: { url, cacheTtl: "7d" }, frame: null })
          .then((r) => (r.status >= 400 ? [] : JSON.parse(r.text).results || []))
          .catch((e) => {
            cache.delete(q);
            throw e;
          }));
      }
      return places(await cache.get(q), key);
    },
  };
}

/** Open-Meteo's `results` as suggestions for option `key`. */
export function places(results, key) {
  const seen = new Set();
  const out = [];
  for (const p of results || []) {
    if (typeof p?.latitude !== "number" || typeof p?.longitude !== "number" || !p.name) continue;
    // Its province and country, so two places of one name can be told apart.
    const where = [p.admin1 !== p.name ? p.admin1 : null, p.country].filter(Boolean);
    const detail = where.join(", ");
    const id = `${p.name}|${detail}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      label: p.name,
      detail,
      set: { [key]: p.name, latitude: round(p.latitude), longitude: round(p.longitude) },
    });
  }
  return out;
}

/** Four decimals: about 10 m, as precise as a forecast needs. */
const round = (v) => Math.round(v * 1e4) / 1e4;
