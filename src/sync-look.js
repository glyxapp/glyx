// What Settings › Sync › Earlier versions › Look shows of an old value (sync_version: the start
// of it as text, at most 20,000 characters, and how many items a list or map held): a single value as
// text, a list or a map as rows, each by its most telling text, with the raw text one click away.
// Built from text nodes only: the value is a widget's data, never markup.

import { h } from "./dom.js";
import { t } from "./i18n.js";

/** How many rows are shown, and how long one may be. */
const ROWS = 50;
const WIDTH = 120;
/** The fields that say most of an item, best first. */
const TELLING = ["title", "text", "name", "label", "summary", "subject", "note", "body", "content", "description", "message", "caption", "value", "url", "symbol", "city"];
/** Fields that never tell a person anything. */
const QUIET = new Set(["id", "key", "uuid", "guid", "at", "t", "ts", "created", "updated", "modified", "order", "rank", "color", "colour", "icon"]);

const entries = (n) => (n === 1 ? t("{n} entry", { n }) : t("{n} entries", { n }));

/** On one line, at most `n` characters. */
export function clip(s, n = WIDTH) {
  const one = String(s).replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
}

/**
 * JSON cut off where the host stopped, read as far as it goes: lists and maps still open are
 * closed there, a string cut short is kept as far as it goes, a number or a key cut short is left
 * out. Returns undefined for text that is not JSON at all.
 */
export function readCut(text) {
  let i = 0;
  const END = Symbol("end");
  const n = text.length;
  const ws = () => {
    while (i < n && /\s/.test(text[i])) i++;
  };
  const str = () => {
    i++;
    let s = "";
    while (i < n) {
      const c = text[i++];
      if (c === '"') return { s, whole: true };
      if (c !== "\\") {
        s += c;
        continue;
      }
      if (i >= n) break;
      const e = text[i++];
      if (e === "u") {
        if (i + 4 > n) break;
        s += String.fromCharCode(parseInt(text.slice(i, i + 4), 16));
        i += 4;
      } else s += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[e] ?? e;
    }
    return { s, whole: false };
  };
  const val = () => {
    ws();
    if (i >= n) return END;
    const c = text[i];
    if (c === "{" || c === "[") {
      const list = c === "[";
      const out = list ? [] : {};
      i++;
      for (;;) {
        ws();
        if (i >= n) return out;
        if (text[i] === (list ? "]" : "}")) return (i++, out);
        if (text[i] === ",") {
          i++;
          continue;
        }
        let k = null;
        if (!list) {
          if (text[i] !== '"') throw new Error("not JSON");
          const key = str();
          ws();
          if (!key.whole || i >= n) return out;
          if (text[i++] !== ":") throw new Error("not JSON");
          k = key.s;
        }
        const v = val();
        if (v === END) return out;
        if (list) out.push(v);
        else out[k] = v;
      }
    }
    if (c === '"') return str().s;
    const num = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i))?.[0];
    if (num) {
      i += num.length;
      return i >= n ? END : Number(num);
    }
    for (const [word, v] of [["true", true], ["false", false], ["null", null]]) {
      if (text.startsWith(word, i)) return (i += word.length, v);
      if (word.startsWith(text.slice(i))) return (i = n, END);
    }
    throw new Error("not JSON");
  };
  try {
    const v = val();
    return v === END ? undefined : v;
  } catch {
    return undefined;
  }
}

/** A value short, as a person reads it. */
function plain(v) {
  if (v === null || v === undefined) return t("empty");
  if (typeof v === "boolean") return v ? t("yes") : t("no");
  if (typeof v === "number") return v.toLocaleString();
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.length === 1 ? t("{n} item", { n: 1 }) : t("{n} items", { n: v.length });
  const n = Object.keys(v).length;
  return n === 1 ? t("{n} field", { n }) : t("{n} fields", { n });
}

/** The most telling text of an item (an object): a title, a text, a name… or null. */
export function telling(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  for (const f of TELLING) {
    const v = item[f];
    if ((typeof v === "string" && v.trim()) || typeof v === "number") return String(v);
  }
  // Else its first text that reads as words, not as an id.
  for (const [k, v] of Object.entries(item)) {
    if (!QUIET.has(k) && typeof v === "string" && v.trim() && !/^[0-9a-f-]{12,}$/i.test(v) && !/^\d{4}-\d\d-\d\dT/.test(v)) return v;
  }
  return null;
}

/** An item with nothing telling, on one line: its first few fields. */
function summary(v) {
  if (Array.isArray(v)) return v.slice(0, 4).map((x) => (x && typeof x === "object" ? telling(x) ?? "…" : plain(x))).join(", ") + (v.length > 4 ? ", …" : "");
  const all = Object.entries(v).filter(([k]) => !QUIET.has(k));
  return all.slice(0, 4).map(([k, x]) => `${k} ${x && typeof x === "object" ? "…" : plain(x)}`).join(", ") + (all.length > 4 ? ", …" : "") || t("empty");
}

/** One row of a list (`key` null) or a map. */
function row(key, v) {
  if (v === null || typeof v !== "object") return clip(key == null ? plain(v) : `${key}: ${plain(v)}`);
  const said = telling(v);
  const done = v.done === true || v.checked === true ? "✓ " : "";
  if (said) return clip(`${done}${said}`);
  return clip(key == null ? summary(v) : `${key}: ${summary(v)}`);
}

/**
 * What to show of what sync_version answered (`{ text, count, gone }`):
 * { kind: "gone" } | { kind: "one", text } | { kind: "rows", rows, more, count }.
 */
export function readable(r) {
  if (r?.gone) return { kind: "gone" };
  const text = String(r?.text ?? "");
  if (r?.count == null) {
    // A single value: a text comes as itself, anything else as JSON.
    let v = text;
    try {
      const p = JSON.parse(text);
      if (p === null || typeof p !== "object") v = p;
    } catch {}
    return { kind: "one", text: typeof v === "string" ? (text.length >= 400 ? `${v}…` : v) : plain(v) };
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = readCut(text);
  }
  if (!value || typeof value !== "object") return { kind: "one", text };
  const pairs = Array.isArray(value) ? value.map((v) => [null, v]) : Object.entries(value);
  const rows = pairs.slice(0, ROWS).map(([k, v]) => row(k, v));
  return { kind: "rows", rows, more: Math.max(0, r.count - rows.length), count: r.count };
}

/** The node Look shows: the value readable, and Show raw for the text as the host gave it. */
export function lookNode(r) {
  const seen = readable(r);
  if (seen.kind === "gone") return h("div", { class: "sync-look" }, t("It was deleted then."));
  const raw = h("pre", { class: "sync-look-raw", hidden: true }, `${r.count != null ? `${entries(r.count)}. ` : ""}${r.text ?? ""}`);
  const toggle = h("button", { class: "btn small", type: "button", "aria-expanded": "false" }, t("Show raw"));
  toggle.addEventListener("click", () => {
    raw.hidden = !raw.hidden;
    toggle.textContent = raw.hidden ? t("Show raw") : t("Hide raw");
    toggle.setAttribute("aria-expanded", String(!raw.hidden));
  });
  const shown = seen.kind === "one" ? h("div", { class: "sync-look-one" }, seen.text || t("Empty."))
    : h("div", {}, h("div", { class: "sync-look-head" }, `${entries(seen.count)}:`),
      h("ul", { class: "sync-look-rows" }, ...seen.rows.map((line) => h("li", { title: line }, line)),
        seen.more ? h("li", { class: "sync-look-more" }, t("and {n} more", { n: seen.more })) : null));
  return h("div", { class: "sync-look" }, shown, h("div", { class: "sync-look-foot" }, toggle), raw);
}
