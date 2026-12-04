// Labels as a manifest or glyx.yml writes them, and a comparison of two values of glyx.yml. A
// module of its own (out of form.js) so the dashboard's first paint, which needs `text` for a
// skin's lines and a card's actions, does not load the settings form with it. No imports: the
// web configurator serves it beside form.js.

/** A label may be a string or { en: "...", vi: "..." }. */
export function text(v, lang = navigator.language) {
  if (v == null || typeof v === "string") return v ?? "";
  if (typeof v !== "object") return String(v);
  const short = String(lang).slice(0, 2);
  return v[lang] ?? v[short] ?? v.en ?? Object.values(v)[0] ?? "";
}

/** Every language of a label, for search: "Key count" finds a setup shown in Vietnamese. */
export function allText(v) {
  return v != null && typeof v === "object" ? Object.values(v).join(" ") : String(v ?? "");
}

/** Whether two values of glyx.yml are the same, key order included (as the file writes them). */
export function equal(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
