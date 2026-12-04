const API = "https://query1.finance.yahoo.com/v8/finance/chart";
// Bar size per chart range: enough points for a smooth line, few enough to stay small.
const INTERVAL = { "1d": "5m", "5d": "30m", "1mo": "1d", "6mo": "1d", "1y": "1wk" };
// Vietnamese market (HOSE, HNX, UPCoM) from DNSE's public chart API, which needs no key.
const VN_API = "https://services.entrade.com.vn/chart-api/v2/ohlcs";
const DAY = 86400;
// Per range: bar size, how far back to fetch (wider than the range, to find the comparison
// price), and the range itself in days; null means "trading days", counted from the bars.
const VN_RANGE = {
  "1d": { res: "5", fetch: 14, days: null, sessions: 1 },
  "5d": { res: "30", fetch: 21, days: null, sessions: 5 },
  "1mo": { res: "1D", fetch: 45, days: 30 },
  "6mo": { res: "1D", fetch: 200, days: 182 },
  "1y": { res: "1W", fetch: 380, days: 365 },
};
const VN_INDEX = /^(VNINDEX|VN30|VN100|VNMID|VNSML|VNALL|VNXALL|VNX50|HNX|HNX30|UPCOM)$/;
const VN_TZ = 7 * 3600;
const NS = "http://www.w3.org/2000/svg";

const STR = {
  today: { en: "Today", vi: "Hôm nay" },
  "5d": { en: "5d", vi: "5 ngày" },
  "1mo": { en: "1mo", vi: "1 tháng" },
  "6mo": { en: "6mo", vi: "6 tháng" },
  "1y": { en: "1y", vi: "1 năm" },
  asOf: { en: "as of {time}", vi: "lúc {time}" },
  empty: { en: "Add symbols in Settings, e.g. AAPL, ^GSPC, BTC-USD, USDVND=X, or VNINDEX, FPT with source VN", vi: "Thêm mã trong Cài đặt, ví dụ AAPL, ^GSPC, BTC-USD, USDVND=X, hoặc VNINDEX, FPT với nguồn VN" },
  noData: { en: "No data for {symbol}", vi: "Không có dữ liệu cho {symbol}" },
  noPrice: { en: "No price for {symbol}", vi: "Không có giá cho {symbol}" },
  unknown: { en: "Unknown symbol {symbol}", vi: "Không có mã {symbol}" },
  stock: { en: "VN stock", vi: "Cổ phiếu VN" },
  index: { en: "VN index", vi: "Chỉ số VN" },
  derivative: { en: "VN futures", vi: "Phái sinh VN" },
  h: { en: "H", vi: "Cao" },
  l: { en: "L", vi: "Thấp" },
  findPh: { en: "Symbol or name: Apple, FPT, BTC, gold…", vi: "Mã hoặc tên: Apple, FPT, BTC, vàng…" },
  find: { en: "Find a symbol", vi: "Tìm mã" },
  view: { en: "View", vi: "Xem" },
  add: { en: "Add", vi: "Thêm" },
  listed: { en: "In your list", vi: "Đã có trong danh sách" },
  vnHit: { en: "Vietnamese stock or index, from DNSE", vi: "Cổ phiếu hoặc chỉ số Việt Nam, từ DNSE" },
  noHit: { en: "No symbol found", vi: "Không tìm thấy mã nào" },
  tryHint: { en: "Type a symbol or a company name, or try one of these:", vi: "Gõ mã hoặc tên công ty, hoặc thử một mã dưới đây:" },
  openVn: { en: "Open on FireAnt", vi: "Mở trên FireAnt" },
  openYahoo: { en: "Open on Yahoo Finance", vi: "Mở trên Yahoo Finance" },
  low: { en: "Low", vi: "Thấp nhất" },
  high: { en: "High", vi: "Cao nhất" },
  base: { en: "Compared with", vi: "So với" },
  points: { en: "Points", vi: "Số điểm dữ liệu" },
  addToList: { en: "Add to list", vi: "Thêm vào danh sách" },
  another: { en: "Find another", vi: "Tìm mã khác" },
};
const T = host.strings(STR);
const el = host.el;

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// `net` is the load's { fetch, fetchJson } (it carries the refresh button's "fresh").
async function yahoo(net, symbol, range) {
  const q = new URLSearchParams({ range, interval: INTERVAL[range] || "5m", includePrePost: "false" });
  const data = await net.fetchJson(`${API}/${encodeURIComponent(symbol)}?${q}`, { cacheTtl: "2m" });
  const r = data.chart?.result?.[0];
  if (!r) throw new Error(data.chart?.error?.description || T("noData", { symbol }));
  const closes = (r.indicators?.quote?.[0]?.close || []).filter((v) => v != null);
  const price = r.meta.regularMarketPrice ?? closes[closes.length - 1];
  // Without a price this symbol's row shows an error; the others still draw.
  if (price == null) throw new Error(T("noPrice", { symbol }));
  // For one day, compare with yesterday's close; for longer ranges, with the start of the range.
  const base = range === "1d" ? (r.meta.previousClose ?? r.meta.chartPreviousClose) : (r.meta.chartPreviousClose ?? closes[0]);
  return {
    price,
    base,
    change: base ? ((price - base) / base) * 100 : 0,
    closes,
    currency: r.meta.currency || "",
    name: r.meta.shortName || r.meta.longName || symbol,
    exchange: r.meta.fullExchangeName || r.meta.exchangeName || "",
    time: r.meta.regularMarketTime,
  };
}

/** Bars for a VN symbol. Indices and futures have their own paths, so a miss tries the others. */
async function vnBars(net, symbol, res, from, to) {
  const kinds = VN_INDEX.test(symbol) ? ["index", "stock", "derivative"]
    : /^VN30F|^41I/.test(symbol) ? ["derivative", "stock", "index"]
    : ["stock", "index", "derivative"];
  const q = new URLSearchParams({ from, to, symbol, resolution: res });
  for (const kind of kinds) {
    const r = await net.fetch(`${VN_API}/${kind}?${q}`, { cacheTtl: "1m" });
    if (r.status === 400) continue; // "invalid symbol" on this path
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    const data = JSON.parse(r.text);
    return { kind, t: data.t || [], c: data.c || [] };
  }
  throw new Error(T("unknown", { symbol }));
}

async function vn(net, symbol, range) {
  symbol = symbol.toUpperCase().replace(/\.VN$/, "");
  const spec = VN_RANGE[range] || VN_RANGE["1d"];
  const now = Math.floor(Date.now() / 1000);
  const { kind, t, c } = await vnBars(net, symbol, spec.res, now - spec.fetch * DAY, now);
  if (!c.length) throw new Error(T("noData", { symbol }));
  // Where the range starts: N days back, or the first bar of the Nth-last trading session.
  let start = now - (spec.days || 0) * DAY;
  if (!spec.days) {
    const days = [...new Set(t.map((x) => Math.floor((x + VN_TZ) / DAY)))];
    start = days[Math.max(0, days.length - spec.sessions)] * DAY - VN_TZ;
  }
  // No bar since the range began (a symbol not traded for a month): no data for this range,
  // rather than the older bars drawn as if they were it.
  const first = t.findIndex((x) => x >= start);
  if (first < 0) throw new Error(T("noData", { symbol }));
  // Stock prices come in thousands of đồng; indices and futures in points.
  const scale = kind === "stock" ? 1000 : 1;
  const closes = c.slice(first).map((v) => v * scale);
  // Compare with the close just before the range (yesterday's close for one day).
  const base = first > 0 ? c[first - 1] * scale : closes[0];
  const price = closes[closes.length - 1];
  return {
    price,
    base,
    change: base ? ((price - base) / base) * 100 : 0,
    closes,
    currency: kind === "stock" ? "VND" : "",
    // No company names in this API; the row shows what kind of symbol it is instead.
    name: T(kind),
    exchange: "DNSE",
    time: spec.days ? vnClose(t[t.length - 1], spec.res === "1W", now) : t[t.length - 1],
  };
}

/**
 * When a daily or weekly bar's last price is from. The bars are stamped with their opening time,
 * so this is the close (14:45, UTC+7) of the bar's day, never later than now: on a Saturday the
 * Friday close, not a time with no trading. A week's bar runs to the last weekday of it that has
 * opened (9:00) by now.
 */
function vnClose(last, weekly, now) {
  const day = (s) => Math.floor((s + VN_TZ) / DAY);
  let d = day(last);
  if (weekly) {
    const first = d;
    d = Math.max(first, Math.min(d + 4, day(now - 9 * 3600)));
    // Day 0 (1 January 1970) was a Thursday: (d + 4) % 7 is 0 on a Sunday and 6 on a Saturday.
    while (d > first && (d + 4) % 7 % 6 === 0) d--;
  }
  return Math.min(now, d * DAY - VN_TZ + 14.75 * 3600);
}

const quote = (net, s, range) => (s.source === "vn" ? vn : yahoo)(net, s.symbol.trim(), range);
const link = (s) => s.source === "vn"
  ? `https://fireant.vn/ma-chung-khoan/${encodeURIComponent(s.symbol.trim().toUpperCase().replace(/\.VN$/, ""))}`
  : `https://finance.yahoo.com/quote/${encodeURIComponent(s.symbol)}`;

/** Line chart of closes with the comparison price as a dashed line. */
function chart(closes, base) {
  const s = svg("svg", { class: "spark", viewBox: "0 0 100 30", preserveAspectRatio: "none" });
  if (closes.length < 2) return s;
  const lo = Math.min(base ?? Infinity, ...closes);
  const hi = Math.max(base ?? -Infinity, ...closes);
  const span = hi - lo || 1;
  const y = (v) => (28 - ((v - lo) / span) * 26).toFixed(2);
  const pts = closes.map((v, i) => `${((i / (closes.length - 1)) * 100).toFixed(2)},${y(v)}`);
  s.append(svg("path", { class: "area", d: `M0,30L${pts.join("L")}L100,30Z` }));
  if (base != null) s.append(svg("line", { class: "base", x1: 0, x2: 100, y1: y(base), y2: y(base), "vector-effect": "non-scaling-stroke" }));
  s.append(svg("path", { class: "line", d: `M${pts.join("L")}`, "vector-effect": "non-scaling-stroke" }));
  return s;
}

const num = (v, digits) => new Intl.NumberFormat(host.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);

function money(v, currency) {
  const n = num(v, v >= 1000 ? 0 : v >= 1 ? 2 : 4);
  const sym = { USD: "$", EUR: "€", GBP: "£", JPY: "¥" }[currency];
  return sym ? `${sym}${n}` : n;
}

const pct = (v) => `${v >= 0 ? "+" : ""}${num(v, 2)}%`;
// The day of an epoch time in the user's zone, to tell today's quotes from older ones.
const day = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t * 1000));

// A symbol's key: its source and its symbol as written.
const keyOf = (s) => `${s.source || "yahoo"}:${s.symbol.trim()}`;
const listOf = (cfg) => (cfg.symbols || []).filter((s) => s && s.symbol);
// Six digits are more than a chart shows, and keep the cache small.
const small = (v) => (v == null ? v : Number(v.toPrecision(6)));

// The panel's route: the params of the symbol it details, or null (it searches).
const detailOf = (route) => (route?.name === "detail" ? route.params || {} : null);
const detailKey = (p) => `detail:${p.source || "yahoo"}:${String(p.symbol || "")}`;
// The range picked in the detail's strip, for the symbol it was picked on: the page's own view,
// not an option. Another symbol starts at the widget's range.
let panelRange = null;
const pickedRange = () => {
  const p = detailOf(host.route);
  return p && panelRange?.key === detailKey(p) ? panelRange.range : null;
};

const w = host.widget({
  sources: {
    // The card: each symbol is a part, so adding one loads only it (docs/widget-data.md §6.1);
    // the chart's range changes them all. Not in the panel, which shows one symbol or a search.
    quotes: {
      key: (c, { route }) => (route ? null : c.range || "1d"),
      each: (c) => listOf(c).map((s) => ({ key: keyOf(s), symbol: s.symbol, source: s.source || "yahoo" })),
      load: async ({ part, config, fetch, fetchJson }) => {
        const q = await quote({ fetch, fetchJson }, part, config.range || "1d");
        return { ...q, closes: q.closes.map(small) };
      },
      keep: "1d",
    },
    // The panel's detail: one symbol at the range picked there (its view).
    detail: {
      key: (c, { route, view }) => {
        const p = detailOf(route);
        return p ? { symbol: String(p.symbol || ""), source: p.source || "yahoo", range: view || c.range || "1d" } : null;
      },
      load: ({ view, config, fetch, fetchJson }) => {
        // The route its key was worked out with: a new one stops this load (its key changed).
        const p = detailOf(host.route) || {};
        return quote({ fetch, fetchJson }, { symbol: String(p.symbol || ""), source: p.source || "yahoo" }, view || config.range || "1d");
      },
      keep: "1d",
    },
  },
  view: pickedRange,
  // "Today" in the footer turns into the date at midnight.
  tick: "minute",
  render({ sources, config, mode, route, changed, now }) {
    if (mode === "panel") return panel(config, route, sources.detail, changed);
    const { data, status } = sources.quotes;
    const symbols = listOf(config);
    // The minute tick: only the footer's day.
    if (changed.every((c) => c === "now")) {
      if (symbols.length && data) document.getElementById("foot").textContent = asOf(config.range || "1d", resultsOf(symbols, data, status), now);
      return;
    }
    if (changed.every((c) => c === "size" || c === "theme")) return roomy();
    // Nothing yet (a first start): the rows come with the first quote; no symbols says how to add one.
    if (!data && symbols.length && !status.error) return;
    draw(symbols, config.range || "1d", resultsOf(symbols, data, status), now);
  },
  // Channel "" is the first symbol; each symbol also has a channel of its own, named by the
  // symbol as written (glyx.yml: `markets#FPT`). The host drops channels nobody shows. Only
  // quotes loaded this session go out: the tray has no "as of" to tell an old one by.
  glance({ data, status, config }) {
    const symbols = listOf(config);
    if (!symbols.length) return null;
    const out = [];
    const seen = new Set();
    symbols.forEach((s, i) => {
      const q = data?.[keyOf(s)];
      if (!q || status.parts?.[keyOf(s)]?.from !== "load") return;
      const ch = s.symbol.trim();
      if (i === 0) out.push(glanceFor(s, q, ""));
      if (!seen.has(ch) && !ch.includes("#")) out.push(glanceFor(s, q, ch));
      seen.add(ch);
    });
    return out.length ? out : null;
  },
});

/**
 * { q } or { err } per symbol, as draw() takes them; a symbol still loading has neither. A symbol
 * whose last load failed shows why, not its older quote as if it were current; unless every one
 * failed (offline): then the card's own line says from when the quotes are, and they stay.
 */
function resultsOf(symbols, data, status) {
  const stale = !!status.error && status.error.code !== "PARTIAL";
  return symbols.map((s) => {
    const k = keyOf(s);
    const q = data?.[k];
    const err = status.parts?.[k]?.error;
    const failed = !!err && err.code !== "PARTIAL";
    return q && (!failed || stale) ? { q } : failed ? { err: err.message } : { loading: true };
  });
}

/** Draws the rows, the ticker and the footer; `results` has { q } or { err } per symbol. */
function draw(symbols, range, results, now) {
  // A symbol opens in the widget's panel, with a large chart and a link to its page.
  const opener = (s) => {
    const a = el("a");
    a.href = link(s);
    a.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      host.openPanel("detail", { symbol: s.symbol.trim(), name: s.name || "", source: s.source || "yahoo" });
    });
    return a;
  };
  document.getElementById("rows").replaceChildren(
    ...symbols.map((s, i) => {
      const r = results[i];
      const a = opener(s);
      const li = el("li", "", a);
      // The host's item menu: Open and Copy link (the row's link), and Copy (name and price).
      li.dataset.item = s.symbol.trim();
      if (!r.q) {
        a.append(el("div", "nm", el("b", "", s.name || s.symbol), el("small", r.err ? "err-row" : "", r.err || "…")));
        return li;
      }
      const q = r.q;
      const lo = Math.min(...q.closes, q.price);
      const hi = Math.max(...q.closes, q.price);
      a.title = `${q.name}${q.exchange ? ` · ${q.exchange}` : ""}${q.currency ? ` · ${q.currency}` : ""}`;
      a.append(
        el("div", "nm", el("b", "", s.name || s.symbol), el("small", "", s.name ? s.symbol : q.name)),
        el("div", "ch", el("div", "plot", chart(q.closes, q.base)), el("div", "ax", el("span", "", money(hi, q.currency)), el("span", "", money(lo, q.currency)))),
        el("div", "hl", el("div", "", `${T("h")} `, el("b", "", money(hi, q.currency))), el("div", "", `${T("l")} `, el("b", "", money(lo, q.currency)))),
        el("div", "px", el("b", "", money(q.price, q.currency)), el("span", "chg", pct(q.change))),
      );
      if (q.change < 0) li.className = "down";
      li.dataset.copy = `${s.name || s.symbol.trim()} ${money(q.price, q.currency)} (${pct(q.change)})`;
      return li;
    }),
  );
  // The ticker of one line tall and mini wide widgets: name, price, change and chart per symbol.
  document.getElementById("tick").replaceChildren(
    ...symbols.map((s, i) => {
      const r = results[i];
      const a = opener(s);
      // The item menu looks for a link inside the item, and this item is the link.
      a.dataset.item = s.symbol.trim();
      a.dataset.url = a.href;
      const name = el("span", "tk-nm", s.name || s.symbol);
      if (!r.q) {
        a.className = "tk";
        a.append(name, el("span", r.err ? "tk-err" : "", r.err || "…"));
        return a;
      }
      const q = r.q;
      a.className = `tk${q.change < 0 ? " down" : ""}`;
      a.title = `${s.name || s.symbol} ${money(q.price, q.currency)} (${pct(q.change)})`;
      a.dataset.copy = a.title;
      a.append(name, el("span", "tk-sym", s.name ? s.symbol : q.name), el("span", "tk-px", money(q.price, q.currency)),
        el("span", "tk-chg", `${q.change < 0 ? "▼" : "▲"} ${num(Math.abs(q.change), 2)}%`), el("div", "plot", chart(q.closes, q.base)));
      return a;
    }),
  );
  document.getElementById("foot").textContent = symbols.length ? asOf(range, results, now) : T("empty");
  // With the footer in place: it takes some of the room.
  roomy();
}

/**
 * "Today · as of 15:00"; quotes from an earlier day (a weekend, the cache) say which day, at `now`.
 * Nothing without a quote (every symbol failed): the rows say why.
 */
function asOf(range, results, now) {
  if (!results.some((r) => r.q)) return "";
  const latest = Math.max(0, ...results.filter((r) => r.q).map((r) => r.q.time || 0));
  const at = new Date(latest * 1000);
  const fmt = (o) => new Intl.DateTimeFormat(host.locale, { ...o, timeZone: host.timeZone }).format(at);
  const today = day(latest) === day(now.getTime() / 1000);
  const time = fmt({ hour: "2-digit", minute: "2-digit" });
  const date = fmt({ month: "short", day: "numeric" });
  // One day's chart is that day's session: its date names it when it is not today's.
  const what = range === "1d" ? (today ? T("today") : date) : STR[range] ? T(range) : range;
  return `${what} · ${T("asOf", { time: today || range === "1d" ? time : `${date} ${time}` })}`;
}

/**
 * Shapes the rows to the room a fixed widget has: --row, the height each row (or tile) gets, for
 * the charts to grow into; data-big when that is enough for a chart under the name and price.
 * Cards also take the number of columns that makes their tiles closest to 1.6:1, so a few symbols
 * fill a tall card in a grid instead of one row of small tiles; large tiles (data-big) get a
 * larger price and the chart's high and low.
 */
function roomy() {
  const rows = document.getElementById("rows");
  const cards = host.variant === "cards";
  const n = rows.children.length;
  const fixed = !!host.size.fixed;
  for (const li of rows.children) li.style.removeProperty("grid-column");
  if (!fixed || !n || rows.offsetParent === null) {
    rows.removeAttribute("data-big");
    rows.removeAttribute("data-tight");
    rows.style.removeProperty("--row");
    rows.style.removeProperty("grid-template-columns");
    return;
  }
  // In the page's px: the text size zooms the page, and the frame's px are not zoomed.
  const z = parseFloat(document.documentElement.style.zoom) || 1;
  const foot = document.getElementById("foot");
  const footH = foot.offsetParent !== null ? foot.getBoundingClientRect().height / z + 8 : 0;
  const room = (innerHeight - rows.getBoundingClientRect().top) / z - footH - parseFloat(getComputedStyle(document.body).paddingBottom);
  let per;
  if (cards) {
    const width = rows.getBoundingClientRect().width / z;
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const lines = Math.ceil(n / cols);
      const w = (width - (cols - 1) * 8) / cols;
      const h = (room - (lines - 1) * 8) / lines;
      // A tile under another needs room for its name, price and some chart (96 px); not
      // much taller than wide, which leaves a spike for a chart.
      if (w < 130 || h < (lines > 1 ? 96 : 84) || h > w * 1.25) continue;
      // Tiles near 1.6:1, and a full grid rather than one with a short last row.
      const score = Math.abs(Math.log(w / h / 1.6)) + (lines * cols - n) * 0.25;
      if (!best || score < best.score) best = { cols, w, h, score };
    }
    // No good grid: one row of tiles, as many as fit.
    best ||= { cols: Math.max(1, Math.min(n, Math.floor((width + 8) / 118))), h: room };
    best.w ??= (width - (best.cols - 1) * 8) / best.cols;
    // Two tracks a tile, so a short last row sits in the middle with tiles as large as the
    // others: its first tile starts half a tile in for each one missing.
    rows.style.gridTemplateColumns = `repeat(${best.cols * 2},minmax(0,1fr))`;
    const lines = Math.ceil(n / best.cols);
    const gap = lines * best.cols - n;
    [...rows.children].forEach((li, i) => {
      li.style.gridColumn = gap && lines > 1 && i === (lines - 1) * best.cols ? `${gap + 1} / span 2` : "span 2";
    });
    per = best.h;
    rows.toggleAttribute("data-big", per >= 180 && best.w >= 170);
    // Tiles under 120 px (two rows in 12×8 at a large text size) leave out the symbol line, as
    // a block tall card does, so the second row fits too.
    rows.toggleAttribute("data-tight", per < 120);
  } else {
    rows.style.removeProperty("grid-template-columns");
    const cols = getComputedStyle(rows).gridTemplateColumns.split(" ").length;
    per = room / Math.ceil(n / cols);
    rows.toggleAttribute("data-big", per >= 96);
  }
  rows.style.setProperty("--row", `${Math.floor(per)}px`);
  host.fit();
}
// A new size class or text size reaches render (changed "size", "theme"); a window resize
// within one class does not, and changes the room too.
addEventListener("resize", () => roomy());

/**
 * The glance of one symbol: names the card for screen readers (channel ""), and goes to the tray
 * and pills where glyx.yml names that channel in label.tray or label.pills.
 */
function glanceFor(s, q, channel) {
  const name = s.name || s.symbol.trim();
  return {
    // Whole percent, cut rather than rounded, to fit the tray's 4 characters: "+1%", "-12%".
    text: `${q.change >= 0 ? "+" : "-"}${Math.trunc(Math.abs(q.change))}%`,
    sub: `${name} ${money(q.price, q.currency)}\n${pct(q.change)}`,
    // Red for a fall, as on the card.
    level: q.change < 0 ? "error" : "ok",
    tooltip: `${name} ${money(q.price, q.currency)} (${pct(q.change)})`,
    channel,
  };
}

// ---- Panel: "search" and "detail" (docs/widget-architecture.md §6, §10.2) ----

const SEARCH = "https://query1.finance.yahoo.com/v1/finance/search";
const RANGES = { "1d": "1D", "5d": "5D", "1mo": "1M", "6mo": "6M", "1y": "1Y" };
const same = (a, b) => a.symbol.trim().toUpperCase() === b.symbol.trim().toUpperCase() && (a.source || "yahoo") === (b.source || "yahoo");

function panel(cfg, route, src, changed) {
  if (route?.name !== "detail") return search(cfg);
  // A load starting or ending, the tick: the detail stays as drawn.
  if (src.data && changed.every((c) => c === "now" || c === "status")) return;
  detail(cfg, route.params || {}, src);
}

/**
 * Adds a symbol to the widget's list (glyx.yml, through host.config.patch) and closes the panel:
 * as one item added to the list as glyx.yml has it when it is saved (a list op,
 * docs/widget-data.md §6.2), so a symbol added in Settings since the panel was drawn stays. One
 * that came onto the list meanwhile is not added twice. A change not saved says so, and the panel
 * stays; not for NOT_SAVED, where the user cancelled or the shell already said why.
 */
async function add(s) {
  const item = { symbol: s.symbol, ...(s.name ? { name: s.name } : {}), ...(s.source === "vn" ? { source: "vn" } : {}) };
  try {
    const listed = listOf(await host.config()).some((x) => same(x, s));
    if (!listed) await host.config.patch({ symbols: { $append: item } });
    host.closePanel({ added: s.symbol });
  } catch (e) {
    if (e?.code !== "NOT_SAVED") host.setStatus("error", e?.message || String(e));
  }
}

function button(text, cls, onclick) {
  const b = el("button", `btn ${cls}`, text);
  b.type = "button";
  b.onclick = onclick;
  return b;
}

let searchTimer = 0;
/** Symbols the search offers before anything is typed: Vietnam's index and a stock, a US stock, bitcoin, gold, the dollar in dong. */
const TRY = ["VNINDEX", "FPT", "AAPL", "BTC-USD", "GC=F", "USDVND=X"];
function search(cfg) {
  const box = document.getElementById("panel");
  if (box.dataset.view === "search") return;
  box.dataset.view = "search";
  const input = el("input", "find");
  input.placeholder = T("findPh");
  input.setAttribute("aria-label", T("find"));
  const hits = el("ul", "hits");
  const row = (s, kind, sub) => {
    const listed = (cfg.symbols || []).some((x) => same(x, s));
    return el("li", "",
      el("div", "who", el("b", "", s.symbol), el("small", "", sub)),
      kind ? el("span", "kind", kind) : null,
      button(T("view"), "", () => host.openPanel("detail", s)),
      listed ? el("span", "on", T("listed")) : button(T("add"), "primary", () => add(s)));
  };
  // Before anything is typed: what to type, and a few symbols to try with one click, so the
  // panel does not open on an empty field and nothing else.
  const idle = () => hits.replaceChildren(el("li", "idle", el("p", "", T("tryHint")),
    el("div", "try", ...TRY.map((sym) => button(sym, "", () => { input.value = sym; find(); })))));
  const find = async () => {
    const q = input.value.trim();
    if (!q) return idle();
    const r = await host.fetchJson(`${SEARCH}?${new URLSearchParams({ q, quotesCount: "8", newsCount: "0" })}`, { cacheTtl: "10m" }).catch(() => ({ quotes: [] }));
    const quotes = (r.quotes || []).filter((x) => x.symbol);
    const vn = /^[A-Z0-9]{3,10}$/i.test(q) ? [row({ symbol: q.toUpperCase(), name: "", source: "vn" }, "VN", T("vnHit"))] : [];
    hits.replaceChildren(...quotes.map((x) => row({ symbol: x.symbol, name: x.shortname || x.longname || "", source: "yahoo" }, x.quoteType, [x.shortname || x.longname, x.exchDisp].filter(Boolean).join(" · "))), ...vn);
    if (!hits.children.length) hits.append(el("li", "empty", T("noHit")));
  };
  input.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(find, 300);
  };
  box.replaceChildren(input, hits);
  idle();
  input.focus();
}

/** A symbol in full, at the range of the strip (the view), from the detail source. */
function detail(cfg, p, src) {
  const box = document.getElementById("panel");
  const s = { symbol: String(p.symbol || ""), name: p.name || "", source: p.source || "yahoo" };
  const key = detailKey(s);
  const range = pickedRange() || cfg.range || "1d";
  box.dataset.view = key;
  box.dataset.range = range;
  const q = src.data;
  // Its quote at this range has not come yet (or failed: the panel's dot says why).
  if (!q) return;
  const listed = (cfg.symbols || []).some((x) => same(x, s));
  const lo = Math.min(...q.closes);
  const hi = Math.max(...q.closes);
  const seg = el("div", "seg", ...Object.entries(RANGES).map(([k, t]) => {
    const b = button(t, k === range ? "on" : "", () => {
      // A view the detail source is keyed by: its quote at that range loads, or comes from the
      // host's cache at once.
      panelRange = { key, range: k };
      box.dataset.range = k;
      w.invalidate("view");
    });
    b.className = k === range ? "on" : "";
    return b;
  }));
  const open = el("a", "btn", T(s.source === "vn" ? "openVn" : "openYahoo"));
  open.href = link(s);
  box.replaceChildren(
    // DNSE gives no company name ("VN stock"), so a Vietnamese symbol is its own title.
    el("div", "dt-head", el("h2", "", s.name || (s.source === "vn" ? s.symbol : q.name) || s.symbol), el("span", "faint", [s.symbol, q.exchange, q.currency].filter(Boolean).join(" · "))),
    el("div", `dt-px${q.change < 0 ? " down" : ""}`, el("b", "", money(q.price, q.currency)), el("span", "chg", pct(q.change))),
    el("div", "dt-bar", seg, el("span", "small faint", T("asOf", { time: new Intl.DateTimeFormat(host.locale, { dateStyle: "medium", timeStyle: "short", timeZone: host.timeZone }).format(new Date((q.time || 0) * 1000)) }))),
    el("div", `big${q.change < 0 ? " down" : ""}`, chart(q.closes, q.base)),
    el("div", "stats",
      el("div", "", T("low"), el("b", "", money(lo, q.currency))),
      el("div", "", T("high"), el("b", "", money(hi, q.currency))),
      el("div", "", T("base"), el("b", "", q.base != null ? money(q.base, q.currency) : "–")),
      el("div", "", T("points"), el("b", "", q.closes.length.toLocaleString(host.locale)))),
    el("div", "dt-actions",
      listed ? el("span", "small faint", T("listed")) : button(T("addToList"), "primary", () => add(s)),
      button(T("another"), "", () => host.openPanel("search")),
      open),
  );
}
