// Data link: one number, a chart and a list from a JSON or CSV address the user gives. The URL is
// the user's (manifest net: $config.url), so only its host is reached, plus Google's CDN that a
// published Sheet's CSV link redirects to. What to show is picked by a path (JSON) or a cell or
// column name (CSV); nothing is run from the data.
const STR = {
  noUrl: { en: "Add a JSON or CSV link in the widget's settings", vi: "Thêm liên kết JSON hoặc CSV trong cài đặt của widget" },
  noValue: { en: "Nothing at “{path}”", vi: "Không có gì ở “{path}”" },
  notData: { en: "The link sent neither JSON nor CSV", vi: "Liên kết không trả về JSON hay CSV" },
  http: { en: "The link answered HTTP {status}", vi: "Liên kết trả về HTTP {status}" },
  asOf: { en: "{host} · {when}", vi: "{host} · {when}" },
  rows: { en: "{n} rows", vi: "{n} dòng" },
  pickHint: { en: "Pick the main number or a list in the settings", vi: "Chọn số chính hoặc danh sách trong cài đặt" },
};
const T = host.strings(STR);
const el = host.el;

// ---- Reading paths and tables ----

/** "data.items[0].price", "$.rates.USD", "rates['US Dollar']" → ["data", "items", 0, "price"]. */
function pathOf(text) {
  const s = String(text ?? "").trim().replace(/^\$\.?/, "");
  const out = [];
  const re = /\[\s*(?:(\d+)|'([^']*)'|"([^"]*)")\s*\]|([^.[\]]+)/g;
  let m;
  while ((m = re.exec(s))) out.push(m[1] != null ? +m[1] : m[2] ?? m[3] ?? m[4].trim());
  return out;
}
/** The value at a path of JSON, or undefined; an empty path is the whole. A negative index counts from the end. */
function at(obj, path) {
  let cur = obj;
  for (const k of pathOf(path)) {
    if (cur == null) return undefined;
    if (Array.isArray(cur) && typeof k === "number") cur = cur[k];
    else if (Array.isArray(cur) && /^-\d+$/.test(String(k))) cur = cur[cur.length + Number(k)];
    else cur = cur[k];
  }
  return cur;
}

/** CSV (RFC 4180: quotes, doubled quotes, line breaks in quotes; a ; or tab instead of , when the first line has more of it). */
function parseCsv(text) {
  const src = String(text).replace(/^﻿/, "");
  const head = src.slice(0, src.indexOf("\n") >>> 0 || src.length);
  const count = (c) => head.split(c).length - 1;
  const sep = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === sep) row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += c;
  }
  if (cell !== "" || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** "B2" → [row 1, col 1] (0-based), or null. */
function cellOf(ref) {
  const m = /^([A-Z]{1,3})(\d{1,7})$/i.exec(String(ref ?? "").trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return [+m[2] - 1, col - 1];
}

/** A column of a table by its header's name (case and spaces ignored), or by letter (C). -1 if none. */
function columnOf(table, name) {
  const want = String(name ?? "").trim().toLowerCase();
  if (!want || !table.length) return -1;
  const i = table[0].findIndex((h) => h.trim().toLowerCase() === want);
  if (i >= 0) return i;
  const c = /^[A-Z]{1,3}$/i.test(want) && cellOf(`${want}1`);
  return c && c[1] < table[0].length ? c[1] : -1;
}

/** "1.234.567,8", "1,234,567.8", "12%", "$9.99", "2 450 ₫" → a number, or null when it is not one. */
function numberOf(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean" || v == null) return null;
  let s = String(v).trim().replace(/[\s ]/g, "").replace(/^[^\d+\-.,]+|[^\d.,]+$/g, "");
  if (!/^[+-]?[\d.,]+$/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // The later of the two is the decimal mark.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    // One comma followed by exactly three digits is thousands ("1,234"); otherwise a decimal mark.
    s = (s.match(/,/g).length > 1 || /,\d{3}$/.test(s)) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if ((s.match(/\./g) || []).length > 1 || /^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(s)) {
    // "1.200.000", or one dot before exactly three digits ("730.000"): thousands, as Vietnamese
    // sheets write them. "0.125" and "3.5" stay decimals.
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---- What the widget shows ----

/**
 * From the parsed data and the options: `{ value, label, series, rows }`. `value` is the main
 * value as found (number or text), `series` the numbers of a CSV column (oldest first), `rows`
 * `[name, value]` pairs, newest first for a CSV.
 */
function pick(parsed, cfg) {
  const out = { value: undefined, series: [], rows: [], count: 0 };
  const newestFirst = cfg.newest === "first";
  if (parsed.kind === "csv") {
    const t = parsed.table;
    out.count = Math.max(0, t.length - 1);
    const ref = String(cfg.value ?? "").trim();
    const cell = cellOf(ref);
    if (cell) out.value = t[cell[0]]?.[cell[1]];
    else if (ref) {
      const c = columnOf(t, ref);
      if (c >= 0) {
        const body = t.slice(1).map((r) => r[c]).filter((v) => v != null && String(v).trim() !== "");
        out.value = newestFirst ? body[0] : body[body.length - 1];
        const nums = body.map(numberOf).filter((n) => n != null);
        out.series = newestFirst ? nums.reverse() : nums;
      }
    }
    if (String(cfg.items ?? "").trim()) {
      const ti = columnOf(t, cfg.itemTitle) >= 0 ? columnOf(t, cfg.itemTitle) : 0;
      const vi = columnOf(t, cfg.itemValue) >= 0 ? columnOf(t, cfg.itemValue) : 1;
      const body = t.slice(1).map((r) => [r[ti] ?? "", r[vi] ?? ""]);
      out.rows = newestFirst ? body : body.reverse();
    }
    return out;
  }
  const json = parsed.json;
  if (String(cfg.value ?? "").trim()) out.value = at(json, cfg.value);
  if (String(cfg.items ?? "").trim()) {
    const list = at(json, cfg.items);
    const field = (o, f, i) => (o != null && typeof o === "object" ? (String(f ?? "").trim() ? at(o, f) : Object.values(o)[i]) : i === 0 ? o : "");
    if (Array.isArray(list)) {
      out.rows = list.map((o) => [field(o, cfg.itemTitle, 0), field(o, cfg.itemValue, 1)]);
      // The list's values as the chart only with no main number, which they would seem to be the history of.
      if (out.value === undefined) out.series = list.map((o) => numberOf(field(o, cfg.itemValue, 1))).filter((n) => n != null);
    } else if (list && typeof list === "object") {
      out.rows = Object.entries(list).map(([k, v]) => [k, v != null && typeof v === "object" ? field(v, cfg.itemValue, 1) : v]);
    }
    out.count = out.rows.length;
  }
  return out;
}

/** The answer read as JSON or CSV: by the option, else by its type and first character. */
function parseBody(text, type, format) {
  const s = String(text ?? "");
  const looksJson = /^\s*[[{]/.test(s) || /json/i.test(type || "");
  if (format === "json" || (format !== "csv" && looksJson)) {
    try {
      return { kind: "json", json: JSON.parse(s) };
    } catch (e) {
      if (format === "json") throw new Error(T("notData"));
    }
  }
  if (/^\s*</.test(s) && format !== "csv") throw new Error(T("notData"));
  const table = parseCsv(s);
  if (!table.length) throw new Error(T("notData"));
  return { kind: "csv", table };
}

/** How a value is shown: a number in the user's locale with the decimals asked, or the text. */
function show(v, cfg) {
  const n = numberOf(v);
  if (n == null) return v == null ? "–" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const d = cfg.decimals;
  const fixed = d === "" || d == null || !Number.isFinite(Number(d)) ? null : Math.round(Number(d));
  return new Intl.NumberFormat(host.locale, fixed == null ? { maximumFractionDigits: 6 } : { minimumFractionDigits: fixed, maximumFractionDigits: fixed }).format(n);
}

async function load({ config, fetch }) {
  const url = String(config.url || "").trim();
  if (!url) return { at: Date.now(), parsed: null };
  const headers = config.token ? { authorization: `Bearer ${config.token}` } : {};
  const res = await fetch(url, { headers, cacheTtl: "30s" });
  if (res.status < 200 || res.status >= 300) throw new Error(T("http", { status: res.status }));
  const type = res.headers?.["content-type"] || "";
  const parsed = parseBody(res.text, type, config.format || "auto");
  // Kept small: a big table is cut to its last 500 rows (the newest at the bottom, as sheets add them).
  if (parsed.kind === "csv" && parsed.table.length > 501) parsed.table = [parsed.table[0], ...(config.newest === "first" ? parsed.table.slice(1, 501) : parsed.table.slice(-500))];
  return { at: Date.now(), parsed };
}

// ---- Drawing ----

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function drawChart(series) {
  const box = document.getElementById("chart");
  box.hidden = series.length < 2;
  if (series.length < 2) return box.replaceChildren();
  const pts = series.slice(-60);
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = hi - lo || 1;
  const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * 100).toFixed(2)},${(37 - ((v - lo) / span) * 34).toFixed(2)}`);
  const s = svg("svg", { viewBox: "0 0 100 40", preserveAspectRatio: "none" });
  s.append(svg("path", { class: "area", d: `M0,40L${xy.join("L")}L100,40Z` }), svg("path", { class: "line", d: `M${xy.join("L")}`, "vector-effect": "non-scaling-stroke" }));
  box.replaceChildren(s);
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

function draw(data, cfg) {
  const none = document.getElementById("none");
  const hero = document.getElementById("hero");
  if (!data.parsed) {
    hero.hidden = true;
    document.getElementById("chart").hidden = true;
    document.getElementById("rows").replaceChildren();
    none.hidden = false;
    none.textContent = T("noUrl");
    document.getElementById("foot").textContent = "";
    return;
  }
  const p = pick(data.parsed, cfg);
  const hasValue = String(cfg.value ?? "").trim() !== "";
  hero.hidden = !hasValue;
  if (hasValue) {
    document.getElementById("lbl").textContent = String(cfg.label || cfg.value).trim();
    document.getElementById("val").textContent = p.value === undefined ? "–" : show(p.value, cfg);
    document.getElementById("unit").textContent = String(cfg.unit || "").trim();
    document.getElementById("miss").textContent = p.value === undefined ? T("noValue", { path: String(cfg.value).trim() }) : "";
    // The change since the row before, for a column.
    const s = p.series;
    const chg = document.getElementById("chg");
    if (s.length >= 2 && numberOf(p.value) === s[s.length - 1]) {
      const d = s[s.length - 1] - s[s.length - 2];
      chg.hidden = !d;
      chg.className = `chg ${d > 0 ? "up" : "down"}`;
      chg.textContent = `${d > 0 ? "+" : "−"}${show(Math.abs(d), cfg)}`;
    } else chg.hidden = true;
  }
  drawChart(p.series);
  document.getElementById("rows").replaceChildren(
    ...p.rows.slice(0, 50).map(([name, value]) => {
      const li = el("li", "", el("span", "n", show(name, { decimals: null })), el("b", "", show(value, cfg)));
      li.title = `${show(name, { decimals: null })}: ${show(value, cfg)}`;
      return li;
    }),
  );
  none.hidden = hasValue || p.rows.length > 0;
  none.textContent = T("pickHint");
  const when = new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(data.at);
  const rows = data.parsed.kind === "csv" ? ` · ${T("rows", { n: p.count })}` : "";
  document.getElementById("foot").textContent = `${T("asOf", { host: hostOf(cfg.url), when })}${rows}`;
}

/** The tray's and pills' line: the main number, cut to 4 characters (12.3k). */
function glanceOf(data, cfg) {
  if (!data?.parsed || !String(cfg.value ?? "").trim()) return null;
  const v = pick(data.parsed, cfg).value;
  if (v === undefined) return null;
  const n = numberOf(v);
  let text = n == null ? String(v).slice(0, 4) : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: Math.abs(n) < 10 ? 1 : 0 }).format(n);
  if (text.length > 4) text = text.slice(0, 4);
  const label = String(cfg.label || cfg.value).trim();
  return { emoji: "📊", text, sub: `${label}\n${show(v, cfg)}${cfg.unit ? ` ${cfg.unit}` : ""}`, tooltip: `${label}: ${show(v, cfg)}${cfg.unit ? ` ${cfg.unit}` : ""}` };
}

host.widget({
  // The link, its format and token decide what is loaded; what is picked from it is only drawn.
  source: {
    key: (c) => [String(c.url || "").trim(), c.format || "auto", c.newest || "last"],
    load,
    keep: "7d",
  },
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});
