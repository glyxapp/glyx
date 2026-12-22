// A table as CSV and back (docs/data-tables.md §9): pure, so test/shell/table-csv.test.mjs runs it.
// Out: UTF-8 with a BOM (Excel reads Vietnamese right), RFC 4180 quoting, the id then the fields
// in the order the plugin declares them, lists joined by ";". In: a comma or a semicolon between
// cells (Excel writes the second where the decimal mark is a comma), columns matched by a field's
// name or its label, numbers written the Vietnamese way (1.234,5) or the English (1,234.5), dates
// as YYYY-MM-DD or DD/MM/YYYY, an enum by its value or its label.

import { text } from "./text.js";
import { t } from "./i18n.js";

const LIST_SEP = ";";

/**
 * A text a spreadsheet would run as a formula when it opens the file (it starts with = + - @,
 * a tab or a line break does not hide that): rows come from other computers, a bundle or a
 * plugin, and `=HYPERLINK(…)` or a DDE call in one would be live in Excel. Written with a `'`
 * before it, which a spreadsheet shows as text; `plainText` takes it off again, and a text that
 * began with such a `'` itself gets one more, so a table written and read again is the same.
 */
const FORMULA = /^'*[=+\-@\t\r]/;

/** One cell: quoted when it holds the separator, a quote or a line break. A number is written as it is. */
function cell(v) {
  let s = v == null ? "" : Array.isArray(v) ? v.join(LIST_SEP) : String(v);
  if (typeof v !== "number" && FORMULA.test(s)) s = `'${s}`;
  return /[",;\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A text cell of a file `toCsv` wrote, without the `'` that kept it from being a formula. */
const plainText = (s) => (/^'+[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

/** The rows ({ id, ...fields }) as a CSV file's text. */
export function toCsv(fields, rows) {
  const names = Object.keys(fields);
  const lines = [["id", ...names].map(cell).join(",")];
  for (const r of rows) lines.push([r.id, ...names.map((n) => r[n])].map(cell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** The separator the header uses outside quotes: ";" when it has more of them than of ",". */
function separatorOf(input) {
  const first = String(input).replace(/^﻿/, "").split(/\r?\n/, 1)[0] || "";
  const outside = first.replace(/"[^"]*"/g, "");
  return (outside.match(/;/g) || []).length > (outside.match(/,/g) || []).length ? ";" : ",";
}

/** The records of a CSV text: cells as text, the separator found from the first line. */
export function parseCsv(input) {
  const src = String(input).replace(/^﻿/, "");
  const sep = separatorOf(src);
  const out = [];
  let row = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && cur === "") quoted = true;
    else if (c === sep) {
      row.push(cur);
      cur = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cur);
      out.push(row);
      row = [];
      cur = "";
    } else cur += c;
  }
  if (cur !== "" || row.length) {
    row.push(cur);
    out.push(row);
  }
  // Lines with nothing in them are no rows.
  return out.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * A number as people write it: 1.234,5 · 1,234.5 · 95.000 · 0,5 · 1 234. Null when it is none.
 * `plain`: the file is one toCsv wrote (or one kept in its form), where a number is written as
 * JavaScript writes it: a lone "." is the decimal point (1.125 is not 1125) and 1e-7 is a number.
 * `decimal`: the decimal mark the file is known to use ("," in a file with ";" between cells,
 * which Excel writes where the comma is the decimal mark): that mark alone in a number is its
 * decimal mark however many digits follow (1,125 is not 1125 there).
 */
export function parseNumber(s, plain = false, decimal = null) {
  let w = String(s).trim().replace(/[\s ]/g, "");
  if (!w) return null;
  if (plain && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(w)) {
    const n = Number(w);
    return Number.isFinite(n) ? n : null;
  }
  const neg = /^[-−]/.test(w);
  w = w.replace(/^[-−+]/, "");
  if (!/^[\d.,]+$/.test(w) || !/\d/.test(w)) return null;
  const dot = w.lastIndexOf(".");
  const comma = w.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    // Both: the last one is the decimal mark.
    w = dot > comma ? w.replace(/,/g, "") : w.replace(/\./g, "").replace(",", ".");
  } else if (dot >= 0 || comma >= 0) {
    const mark = dot >= 0 ? "." : ",";
    const groups = w.split(mark);
    // Groups of three after the first, not starting at 0: thousands (95.000, 1,234,567).
    const thousands = groups.length > 2 || (mark !== decimal && groups.length === 2 && groups[1].length === 3 && groups[0] !== "0" && groups[0] !== "");
    w = thousands ? groups.join("") : groups.join(".");
  }
  if ((w.match(/\./g) || []).length > 1) return null;
  const n = Number(w);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** A date as YYYY-MM-DD or DD/MM/YYYY (also D/M/YY); null when it is none. */
export function parseDate(s) {
  const w = String(s).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w);
  let y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})$/.exec(w))) [, d, mo, y] = m;
  else return null;
  if (String(y).length === 2) y = `20${y}`;
  const day = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(+dt) && dt.toISOString().slice(0, 10) === day ? day : null;
}

const TRUE = new Set(["true", "1", "yes", "y", "có", "co", "x", "✓"]);
const FALSE = new Set(["false", "0", "no", "n", "không", "khong"]);

/** One cell as the field's type: { value } or { error }. An empty cell is no value. */
function convert(spec, raw, lang, plain = false, decimal = null) {
  let s = String(raw).trim();
  if (!s) return { value: undefined };
  if (plain && spec.type !== "number") s = plainText(s);
  const labelled = (v) => {
    const values = spec.values || [];
    const found = values.find((x) => String(x).toLowerCase() === v.toLowerCase())
      ?? values.find((x) => text((spec.labels || {})[x], lang).toLowerCase() === v.toLowerCase()
        || ["en", "vi"].some((l) => text((spec.labels || {})[x], l).toLowerCase() === v.toLowerCase()));
    return found === undefined ? null : found;
  };
  switch (spec.type) {
    case "number": {
      const n = parseNumber(s, plain, decimal);
      return n == null ? { error: t("\"{value}\" is not a number", { value: s }) } : { value: n };
    }
    case "boolean": {
      const k = s.toLowerCase();
      return TRUE.has(k) ? { value: true } : FALSE.has(k) ? { value: false } : { error: t("\"{value}\" is not yes or no", { value: s }) };
    }
    case "date": {
      const d = parseDate(s);
      return d ? { value: d } : { error: t("\"{value}\" is not a date (YYYY-MM-DD or DD/MM/YYYY)", { value: s }) };
    }
    case "enum": {
      const v = labelled(s);
      return v === null ? { error: t("\"{value}\" is not one of {values}", { value: s, values: (spec.values || []).join(", ") }) } : { value: v };
    }
    case "enum[]": {
      const parts = s.split(LIST_SEP).map((x) => x.trim()).filter(Boolean);
      const vals = parts.map(labelled);
      const bad = parts.find((_, i) => vals[i] === null);
      return bad ? { error: t("\"{value}\" is not one of {values}", { value: bad, values: (spec.values || []).join(", ") }) } : { value: vals };
    }
    case "string[]":
      return { value: s.split(LIST_SEP).map((x) => x.trim()).filter(Boolean) };
    default:
      return { value: s };
  }
}

/**
 * What a CSV's text would do to a table: `rows` to put (with its id: one from the file when it has
 * one, else `newId()`), how many are new and how many change rows there, the columns left out (not
 * a field), and the problems ({ line, message }: line 2 is the first row). With problems nothing
 * should be written. A row is the file's columns only, to be written over the row there (merged,
 * table_write `merge`): a field the file has no column for stays as it is, and an empty cell of a
 * row there (`have`) is null, which empties that field.
 */
export function rowsFromCsv(fields, input, { have = new Set(), newId, lang = "en" } = {}) {
  const records = parseCsv(input);
  const problems = [];
  if (!records.length) return { rows: [], added: 0, changed: 0, ignored: [], problems: [{ line: 1, message: t("The file has no rows.") }] };
  const head = records[0].map((h) => h.trim());
  const names = Object.keys(fields);
  const fold = (s) => String(s).trim().toLowerCase();
  const colOf = head.map((h) => {
    if (fold(h) === "id") return "id";
    return names.find((n) => fold(n) === fold(h)) ?? names.find((n) => ["en", "vi", lang].some((l) => fold(text(fields[n].label, l)) === fold(h))) ?? null;
  });
  // A file as toCsv writes it: cells between commas, the id first. Its numbers are read as it
  // writes them, so a table exported and imported again is the table it was.
  const plain = separatorOf(input) === "," && colOf[0] === "id";
  const decimal = separatorOf(input) === ";" ? "," : null;
  const ignored = head.filter((h, i) => colOf[i] === null && h);
  if (!colOf.some((c) => c && c !== "id")) problems.push({ line: 1, message: t("No column is a field of this table ({fields}).", { fields: names.join(", ") }) });
  const rows = [];
  let added = 0;
  let changed = 0;
  const seen = new Set();
  records.slice(1).forEach((rec, i) => {
    const line = i + 2;
    const row = {};
    const wrong = new Set();
    let id = null;
    colOf.forEach((f, c) => {
      if (!f) return;
      const raw = rec[c] ?? "";
      if (f === "id") {
        id = raw.trim() || null;
        return;
      }
      const { value, error } = convert(fields[f], raw, lang, plain, decimal);
      if (error) {
        problems.push({ line, message: `${text(fields[f].label, lang) || f}: ${error}` });
        wrong.add(f);
      }
      else if (value !== undefined) row[f] = value;
      else row[f] = null;
    });
    const there = !!id && have.has(id);
    for (const [f, spec] of Object.entries(fields)) {
      // A row there keeps a required field the file has no column for.
      if (there && !colOf.includes(f)) continue;
      const missing = row[f] == null && (there || spec.default === undefined);
      if (spec.required && missing && !wrong.has(f)) problems.push({ line, message: t("{field}: is required", { field: text(spec.label, lang) || f }) });
    }
    // A new row has nothing to empty: its empty cells are no value (its defaults come instead).
    if (!there) for (const f of Object.keys(row)) if (row[f] === null) delete row[f];
    if (id && !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) problems.push({ line, message: t("id \"{id}\": 1–64 of A–Z, a–z, 0–9, _ - . :", { id }) });
    if (id && seen.has(id)) problems.push({ line, message: t("id \"{id}\" is twice in the file", { id }) });
    if (id) seen.add(id);
    if (id && have.has(id)) changed++;
    else added++;
    rows.push({ id: id || (newId ? newId() : `r${line}`), ...row });
  });
  return { rows, added, changed, ignored, problems };
}
