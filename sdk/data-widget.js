// Draws a data widget (manifest "kind": "data", docs/widget-architecture.md §13.20) from its
// declaration: `source` is the widget's source (host.widget, docs/widget-data.md §4.7), loaded
// through host.fetch and kept by the host as the response itself, then drawn: `glance` as the
// main number and `collection` as a list. Sizes come from the SDK's parts: one line tall or mini
// wide the glance is the widget (with the list as a row of cells beside it where there is room),
// wider it sits beside the list, and the list keeps the rows that fit.
//
// Paths: "$" is the response, "$.a.b[0]" or "$.a.b.0" a value in it; "{key}" in a path is that
// option of the widget ("$.rates.{to}"). A text with "{path}" fills in values: of the response in
// `glance`, of each item in `collection`, of the widget's options in `source`; a name that is not
// in the response or the item is taken from the options.

const spec = (() => {
  try {
    return JSON.parse(document.getElementById("spec").textContent);
  } catch {
    return null;
  }
})();
const $ = (id) => document.getElementById(id);

// What this page writes itself, in the user's language (host.t). A text of `glance` or
// `collection` may be { en, vi, ... } too: fill() picks it the same way.
const STR = {
  empty: { en: "Nothing to show yet.", vi: "Chưa có gì để hiện." },
  noSpec: { en: "This page is drawn by Glyx for widgets with \"kind\": \"data\".", vi: "Glyx vẽ trang này cho các widget có \"kind\": \"data\"." },
  http: { en: "{host} answered HTTP {status}", vi: "{host} trả về HTTP {status}" },
  notJson: { en: "{host} did not answer with JSON", vi: "{host} không trả về JSON" },
};
const T = host.strings(STR);

/** The value at `path` ("$.a.b[0]") inside `data`; undefined when it is not there. */
function pick(data, path) {
  const rest = String(path).trim().replace(/^\$/, "");
  let v = data;
  for (const key of rest.split(/[.[\]]+/).filter(Boolean)) {
    if (v == null) return undefined;
    v = v[key];
  }
  return v;
}

let options = {};

/** `path` with each "{key}" replaced by that option. */
const at = (path) => String(path ?? "").replace(/\{([^{}]+)\}/g, (_, k) => show(pick(options, `$.${k}`)));

/**
 * `text` with each "{path}" filled from `data` (a path without "$" is relative to it), else the
 * options. `say`: how a value is written, `show` for what is read on the card, `written` for an
 * address or a header.
 */
function fill(text, data, encode = (s) => s, say = show) {
  if (text == null) return "";
  const s = String(host.t(text));
  if (/^\$(?:$|[.[])/.test(s)) return say(pick(data, at(s)));
  return s.replace(/\{([^{}]+)\}/g, (_, p) => {
    const path = p.startsWith("$") ? p : `$.${p}`;
    const v = pick(data, path);
    return encode(say(v === undefined && !p.startsWith("$") ? pick(options, path) : v));
  });
}

/**
 * A value as it goes into an address or a header: a number as it is, not as the card shows it.
 * Shown, an option of 1000 asked for `hitsPerPage=1,000`, and an item's id of 41234567 linked to
 * `?id=41,234,567`.
 */
const written = (v) => (typeof v === "number" ? String(v) : show(v));

function show(v) {
  if (v == null) return "";
  if (typeof v === "number") return num(v);
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const asNumber = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

function num(n, decimals, compact) {
  // By default: whole numbers from 100, two decimals from 1, three significant digits below.
  const a = Math.abs(n);
  const opts = compact ? { notation: "compact", maximumFractionDigits: 1 }
    : decimals != null || a >= 1 || a === 0 ? { maximumFractionDigits: decimals ?? (a >= 100 ? 0 : 2) }
    : { maximumSignificantDigits: 3 };
  if (decimals != null && !compact) opts.minimumFractionDigits = decimals;
  return new Intl.NumberFormat(host.locale, opts).format(n);
}

/** What the response shows: the glance's texts and the list's rows, made when it is drawn. */
function model(data) {
  const out = {};
  const g = spec.glance;
  if (g) {
    const raw = pick(data, at(g.value));
    const n = asNumber(raw);
    const t = g.trend != null ? asNumber(/^\$/.test(g.trend) ? pick(data, at(g.trend)) : g.trend) : null;
    out.glance = {
      value: n != null ? num(n, g.decimals, g.compact) : show(raw),
      prefix: fill(g.prefix, data),
      unit: fill(g.unit, data),
      label: fill(g.label, data),
      sub: fill(g.sub, data),
      trend: t,
      trendText: t != null ? `${t > 0 ? "▲" : t < 0 ? "▼" : ""} ${num(Math.abs(t), g.decimals ?? 2)}${g.trendUnit ?? ""}`.trim() : "",
      emoji: g.emoji ? String(g.emoji) : undefined,
      alert: n != null ? alertOf(g.alert, n, data) : null,
    };
  }
  const c = spec.collection;
  if (c) {
    let list = pick(data, at(c.items));
    // An object lists its entries, { key, value }: all of them, or those named in `keys` (a list,
    // "A, B", or an option such as "{symbols}"), in that order.
    if (list && typeof list === "object" && !Array.isArray(list)) {
      const obj = list;
      const named = c.keys == null ? null : Array.isArray(c.keys) ? c.keys : /^\{[^{}]+\}$/.test(c.keys) ? pick(options, `$.${c.keys.slice(1, -1)}`) : String(c.keys);
      const keys = named == null ? Object.keys(obj) : (Array.isArray(named) ? named : String(named).split(",")).map((k) => String(k).trim()).filter((k) => k in obj);
      list = keys.map((key) => ({ key, value: obj[key] }));
    }
    out.items = (Array.isArray(list) ? list : []).slice(0, Math.max(1, Math.min(200, Number(c.max) || 50))).map((it) => {
      const row = { title: fill(c.title, it), value: fill(c.value, it), sub: fill(c.sub, it) };
      const url = fill(c.url, it, (s) => s, written);
      if (/^https?:\/\//i.test(url)) row.url = url;
      return row;
    });
  }
  return out;
}

/**
 * The first of `rules` ({ above?, below?, level?, reason? }, one or a list) the value `n` meets:
 * { level, reason }, or null. A rule with both bounds needs both.
 */
function alertOf(rules, n, data) {
  for (const r of [rules ?? []].flat()) {
    if (!r || (r.above == null && r.below == null)) continue;
    if ((r.above == null || n > Number(r.above)) && (r.below == null || n < Number(r.below))) {
      return { level: r.level === "warn" ? "warn" : "error", reason: fill(r.reason, data) };
    }
  }
  return null;
}

// The model of the response drawn last, made again for new data or new options only (the glance
// and the page both use it).
let made = { data: undefined, options: undefined, m: null };
function modelOf(data, config) {
  if (made.data !== data || made.options !== config) {
    options = config;
    made = { data, options: config, m: model(data) };
  }
  return made.m;
}

/** The summary in the tray and pills, and at one line: the glance, else the list's first row. */
function glanceOf(m) {
  const g = m.glance;
  if (g) {
    // A short unit (%, °C, ₫) stays with the number; a word (VND) goes with the label.
    const short = g.unit && g.unit.length <= 2;
    return {
      level: g.alert?.level,
      text: `${g.prefix}${g.value}${short ? g.unit : ""}`.slice(0, 24),
      sub: [g.label || spec.name, !short && g.unit && !(g.label || "").includes(g.unit) ? g.unit : ""].filter(Boolean).join(" · ").slice(0, 40),
      emoji: g.emoji,
      trend: g.trend > 0 ? "up" : g.trend < 0 ? "down" : undefined,
    };
  }
  const first = m.items?.[0];
  return first ? { text: (first.value || first.title).slice(0, 24), sub: first.value ? first.title.slice(0, 40) : "" } : null;
}

/** `glance.alert` met: the card asks for attention and the pill blinks (host.setPresence). */
function presence(m) {
  host.setPresence(m.glance?.alert ? "alert" : "normal", m.glance?.alert || {});
}

function render(m) {
  const g = m.glance;
  $("hero").hidden = !g;
  document.body.classList.toggle("both", !!(g && m.items?.length));
  if (g) {
    $("label").textContent = g.label;
    $("icon").textContent = g.emoji || "";
    $("icon").hidden = !g.emoji;
    $("lbl").hidden = !g.label && !g.emoji;
    $("value").textContent = `${g.prefix}${g.value || "–"}`;
    $("value").title = `${g.prefix}${g.value}${g.unit ? ` ${g.unit}` : ""}`;
    $("value").nextElementSibling?.classList.contains("unit") && $("value").nextElementSibling.remove();
    // A unit the label already names ("1 USD in VND") can go where the number needs the room.
    if (g.unit) $("value").after(Object.assign(document.createElement("span"), { className: `unit${(g.label || "").includes(g.unit) ? " named" : ""}`, textContent: g.unit }));
    $("trend").textContent = g.trendText;
    $("trend").className = `trend${g.trend > 0 ? " up" : g.trend < 0 ? " down" : ""}`;
    $("sub").textContent = g.sub;
    $("sub").hidden = !g.sub;
    $("value").classList.toggle("warn", g.alert?.level === "warn");
    $("value").classList.toggle("error", g.alert?.level === "error");
  }
  presence(m);
  const items = m.items;
  $("items").hidden = !items?.length;
  if (items) {
    $("items").replaceChildren(...items.map((it) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      if (it.url) {
        const a = Object.assign(document.createElement("a"), { href: it.url, textContent: it.title, title: it.title });
        name.append(a);
        li.dataset.url = it.url;
      } else {
        name.textContent = it.title;
        name.title = it.title;
        // A short code (EUR, AAPL) without a line under it shows as a tag.
        name.classList.toggle("code", !it.sub && /^[A-Z0-9.^=-]{2,7}$/.test(it.title));
      }
      if (it.sub) name.append(Object.assign(document.createElement("small"), { textContent: it.sub }));
      li.dataset.item = it.title;
      li.dataset.copy = it.value ? `${it.title}: ${it.value}` : it.title;
      li.append(name, Object.assign(document.createElement("b"), { textContent: it.value }));
      return li;
    }));
  }
  // Codes and their values beside a glance (rates, quotes) show as cells rather than rows.
  document.body.classList.toggle("cells", !!(g && items?.length) && [...$("items").children].every((li) => li.firstChild.classList.contains("code")));
  cells();
  const empty = !g && !items?.length;
  $("empty").hidden = !empty;
  $("empty").textContent = empty ? T("empty") : "";
}

/**
 * The columns of the cells (body.cells). A fixed widget takes the grid whose cells come closest
 * to 1.6:1 in the room the list has, none narrower than --cell-min or its widest value or too low
 * for a code over its value; one that grows to its content, the fewest rows, evened out (eight codes
 * make two rows of four rather than five and three). The last cell spans what a short last row
 * leaves.
 */
function cells() {
  const list = $("items");
  if (!document.body.classList.contains("cells") || list.hidden) return;
  const items = [...list.children];
  const n = items.length;
  for (const li of items) li.style.removeProperty("grid-column");
  const cs = getComputedStyle(list);
  const gap = parseFloat(cs.columnGap) || 0;
  const width = list.clientWidth;
  // In the page's px: the text size zooms the page, and the frame's px are not zoomed.
  const z = parseFloat(document.documentElement.style.zoom) || 1;
  const box = list.getBoundingClientRect();
  const credit = $("credit").getBoundingClientRect();
  const under = credit.height > 0 && credit.left < box.right && credit.right > box.left;
  const height = (innerHeight - box.top - (under ? credit.height : 0)) / z - parseFloat(getComputedStyle(document.body).paddingBottom);
  // A cell's paddings and code, and its value's size: 14 to 28 px, by the cell's width.
  const ls = getComputedStyle(items[0]);
  const padX = parseFloat(ls.paddingLeft) + parseFloat(ls.paddingRight);
  const rest = parseFloat(ls.paddingTop) + parseFloat(ls.paddingBottom) + (parseFloat(ls.rowGap) || 0) + items[0].firstElementChild.offsetHeight;
  const size = (w) => Math.max(14, Math.min(28, (w - padX) / 4.5));
  // No cell narrower than its value at its least, or the values are cut off: the codes that do
  // not fit go to a next row, which data-fit drops. (scrollWidth rounds, hence the 1.)
  list.style.setProperty("--cell-font", "14px");
  const widest = Math.max(...items.map((li) => li.lastElementChild.scrollWidth)) + 1;
  const min = Math.max(parseFloat(cs.getPropertyValue("--cell-min")) || 60, widest + padX);
  let best = null;
  for (let lines = 1; lines <= n; lines++) {
    const cols = Math.ceil(n / lines);
    const w = (width - (cols - 1) * gap) / cols;
    const h = (height - (lines - 1) * gap) / lines;
    if (w < min) continue;
    if (!host.size.fixed) {
      best = { cols, w };
      break;
    }
    if (h < rest + 14 * 1.15) break;
    const score = Math.abs(Math.log(w / h / 1.6)) + (cols * lines - n) * 0.2;
    if (!best || score < best.score) best = { cols, w, h, score };
  }
  const cols = Math.min(n, best?.cols ?? Math.max(1, Math.floor((width + gap) / (min + gap))));
  const w = best?.w ?? (width - (cols - 1) * gap) / cols;
  // The value as large as the cell's width allows, and its height where that is known.
  const font = Math.min(size(w), best?.h ? Math.max(14, (best.h - rest) / 1.15) : 28);
  list.style.setProperty("--cells", String(cols));
  list.style.setProperty("--cell-font", `${Math.floor(font)}px`);
  const left = Math.ceil(n / cols) * cols - n;
  if (left && n > cols) items[n - 1].style.gridColumn = `span ${left + 1}`;
  host.fit();
}
host.onSize(() => cells());
addEventListener("resize", () => cells());
// A new text size zooms the page without a resize or a new size class.
host.onTheme(() => cells());

/** The URL of `source` with the options filled in, and its headers. */
function request(cfg) {
  options = cfg;
  const src = spec.source || {};
  // An option at the start of the URL is its base (`{base}/api`), taken as written; elsewhere
  // options are encoded.
  const url = String(src.url || "").replace(/^\{([^{}]+)\}/, (_, k) => String(pick(cfg, `$.${k}`) ?? "").replace(/\/+$/, ""));
  const full = fill(url, cfg, encodeURIComponent, written);
  const headers = {};
  for (const [k, v] of Object.entries(src.headers || {})) {
    const value = fill(v, cfg, (s) => s, written);
    if (value.trim()) headers[k] = value;
  }
  return { url: full, headers };
}

/** The response for the options `cfg`, as it came: the host keeps it. `fetch` is the load's. */
async function load({ config, fetch }) {
  const { url, headers } = request(config);
  const res = await fetch(url, { headers, cacheTtl: "30s" });
  if (res.status >= 400) throw new Error(T("http", { host: new URL(res.url).host, status: res.status }));
  try {
    return JSON.parse(res.text);
  } catch {
    throw new Error(T("notJson", { host: new URL(res.url).host }));
  }
}

if (!spec) {
  host.setStatus("error", T("noSpec"));
} else {
  // The credit the data source asks for (`credit`): a line at the bottom, and where that has no
  // room (one line tall) the tooltip of the widget.
  const credit = spec.credit;
  if (credit?.text) {
    const line = $("credit");
    if (/^https?:/i.test(credit.url || "")) line.append(Object.assign(document.createElement("a"), { href: credit.url, textContent: credit.text }));
    else line.textContent = credit.text;
    line.hidden = false;
    document.body.title = credit.text;
  }
  // Its period is the manifest's `source.every` (the host makes it the refresh). When a load
  // fails, older data stays and the host says from when.
  host.widget({
    source: {
      // What the request depends on: the URL and the headers, each header's value hashed, so a
      // token (its stand-in, in a header) is never part of a key as it is.
      key: (cfg) => {
        const { url, headers } = request(cfg);
        return { url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, host.hash(v, 16)])) };
      },
      // A secret's stand-in is the same for every token, so a request that carries one is this
      // widget's own: two widgets with other accounts' tokens never share what they loaded. A new
      // token loads again when the host says the secret changed (the SDK, §12.5).
      shared: (cfg) => !/__glyx_secret_\w+__/.test(JSON.stringify(request(cfg))),
      load,
      keep: "1d",
    },
    render({ data, config }) {
      if (data != null) render(modelOf(data, config));
    },
    glance: ({ data, config }) => (data == null ? null : glanceOf(modelOf(data, config))),
    // An alert follows new data also while the card is not drawn (a hidden member of a stack).
    onData: ({ data, config }) => data != null && presence(modelOf(data, config)),
  });
}
