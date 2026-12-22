// Portfolio: what you hold, worth now. Prices of Vietnamese stocks from DNSE's chart API (in
// thousands of đồng, as Markets reads them), of anything else from Yahoo Finance's chart API, and
// of gold from vang.today (the price a shop buys at: what the gold would fetch). Every holding is
// counted in đồng, through Yahoo's rate of its currency, and the totals shown in VND or USD. A
// coin is Yahoo's "<coin>-USD"; an "other" holding (land, savings, gold at a shop) has the price
// typed in. Nothing is sent but the symbols.
//
// The transactions are a table (state "txns", docs/data-tables.md): buys, sales, dividends and
// shares given, each with its fee and date, checked by the host on every write, and shown in
// Settings › Data to change or save as CSV. A symbol's transactions make one position, at its
// average cost; a sale or a dividend is realized (book.js). The option "holdings" held them before
// 0.4: its rows move into the table the first time a page runs (migrateHoldings).
//
// The functions below take the config with `holdings` as the transactions (bookCfg): the table's
// rows, so they read as they did and their tests stay.
//
// The same page is the Portfolio mini app's screen (host.mode "panel", screen.js): the value over
// time, each day's change and the daily report. Every load writes down that day's prices (state
// "prices", in đồng): with vang.today's year of gold prices, the history of what has none. An
// alarm loads once more late each day, so a day Glyx runs in the tray is written down too.
const YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart";
const DNSE = "https://services.entrade.com.vn/chart-api/v2/ohlcs";
const GOLD = "https://www.vang.today/api/prices";

const STR = {
  total: { en: "Worth", vi: "Tổng giá trị" },
  gain: { en: "Gain", vi: "Lãi" },
  loss: { en: "Loss", vi: "Lỗ" },
  cost: { en: "Cost {v}", vi: "Vốn {v}" },
  realizedL: { en: "Realized {v}", vi: "Đã chốt {v}" },
  today: { en: "today", vi: "hôm nay" },
  noPrice: { en: "No price", vi: "Không có giá" },
  oldPrice: { en: "Price of {when}: it could not be read just now", vi: "Giá lúc {when}: vừa rồi không đọc được" },
  tooMany: { en: "Only {n} held on that day", vi: "Ngày đó chỉ đang giữ {n}" },
  unknown: { en: "Symbol not found", vi: "Không tìm thấy mã này" },
  empty: { en: "Add what you hold: open the app, or type dt: buy 100 FPT 95k in the command palette", vi: "Thêm tài sản: mở ứng dụng, hoặc gõ dt: mua 100 FPT 95k trong bảng lệnh" },
  asOf: { en: "{when} · DNSE, Yahoo, vang.today", vi: "{when} · DNSE, Yahoo, vang.today" },
  qtyAt: { en: "{qty} × {price}", vi: "{qty} × {price}" },
  share: { en: "{p} of the total", vi: "{p} của tổng" },
  // Alerts and the command.
  alertAbove: { en: "{name} is at {price}, above {limit}", vi: "{name} đang ở {price}, trên {limit}" },
  alertBelow: { en: "{name} is at {price}, below {limit}", vi: "{name} đang ở {price}, dưới {limit}" },
  alertDrop: { en: "Your portfolio is down {p} today", vi: "Danh mục giảm {p} hôm nay" },
  alertDropBody: { en: "{v} less than yesterday's close", vi: "Thấp hơn {v} so với lúc đóng cửa hôm qua" },
  cmdHow: { en: "Say what, how many and the price: buy 100 FPT 95k, sell 0.5 ETH 3500, dividend 100 FPT 1500", vi: "Gõ loại, số lượng, mã và giá: mua 100 FPT 95k, bán 0,5 ETH 3500, cổ tức 100 FPT 1500" },
  cmdSaid: { en: "{side} {qty} {symbol}{at}", vi: "{side} {qty} {symbol}{at}" },
  sideBuy: { en: "Bought", vi: "Đã mua" },
  sideSell: { en: "Sold", vi: "Đã bán" },
  sideDividend: { en: "Dividend on", vi: "Cổ tức" },
  sideBonus: { en: "Bonus shares", vi: "Được thưởng" },
};
const T = host.strings(STR);
const el = host.el;
const B = PortfolioBook;
const { symOf, coinOf, keyOf } = B;

const DAY = 86400;

// ---- Prices ----

/** A Vietnamese stock or fund: the last daily close and the one before, in đồng. */
async function vnQuote(net, symbol) {
  const now = Math.floor(Date.now() / 1000);
  const q = new URLSearchParams({ from: now - 20 * DAY, to: now, symbol, resolution: "1D" });
  const r = await net.fetch(`${DNSE}/stock?${q}`, { cacheTtl: "1m" });
  if (r.status === 400) throw new Error(T("unknown"));
  if (r.status >= 400) throw new Error(`DNSE: HTTP ${r.status}`);
  const c = JSON.parse(r.text).c || [];
  if (!c.length) throw new Error(T("noPrice"));
  return { price: c[c.length - 1] * 1000, prev: (c.length > 1 ? c[c.length - 2] : c[c.length - 1]) * 1000, currency: "VND" };
}

/** Anything Yahoo quotes: now, the previous close, its currency. */
async function yahooQuote(net, symbol) {
  const q = new URLSearchParams({ range: "5d", interval: "1d" });
  const data = await net.fetchJson(`${YAHOO}/${encodeURIComponent(symbol)}?${q}`, { cacheTtl: "1m" });
  const m = data?.chart?.result?.[0]?.meta;
  if (!m) throw new Error(data?.chart?.error?.description || T("unknown"));
  const price = m.regularMarketPrice;
  if (price == null) throw new Error(T("noPrice"));
  const prev = prevClose(data.chart.result[0], m) ?? price;
  // London's and a few other markets' prices come in hundredths of their currency (GBp, ZAc,
  // ILA): as pounds, a share was worth a hundred times too much.
  const minor = MINOR[m.currency];
  return minor ? { price: price / 100, prev: prev / 100, currency: minor } : { price, prev, currency: (m.currency || "USD").toUpperCase() };
}
const MINOR = { GBp: "GBP", GBX: "GBP", ZAc: "ZAR", ILA: "ILS" };

/**
 * The close before the session a quote is of, from the days asked for. Over five days Yahoo's
 * meta has no `previousClose`, and `chartPreviousClose` is the close before the five: "today"
 * was the move of a week (+2.6 % for a day of +1.07 %), in the card, the movers, the tray and
 * the alert of a fall. The last bar is the session the price is of when it began under a day
 * before the price; the one before it closed the day before.
 */
function prevClose(r, m) {
  const closes = r?.indicators?.quote?.[0]?.close;
  const days = (r?.timestamp || []).map((t, i) => [t, closes?.[i]]).filter(([, c]) => c != null);
  if (!days.length) return m.previousClose ?? m.chartPreviousClose ?? null;
  const [lastAt, last] = days.at(-1);
  const current = m.regularMarketTime == null || m.regularMarketTime - lastAt < 86400;
  return current ? (days.length > 1 ? days.at(-2)[1] : m.chartPreviousClose ?? null) : last;
}

/** Gold by the tael from vang.today's list: what a shop buys at now, and that before today's change. */
function goldQuote(list, code) {
  const p = list?.prices?.[code];
  if (!p) throw new Error(T("unknown"));
  const price = p.buy || p.sell;
  if (!price) throw new Error(T("noPrice"));
  return { price, prev: price - (p.buy ? p.change_buy || 0 : p.change_sell || 0), currency: (p.currency || "VND").toUpperCase(), name: p.name };
}

/** The transactions that count (a symbol and a quantity), as the option has them. */
const holdingsOf = (cfg) => B.txnsOf(cfg?.holdings).map((x) => x.t);
/** The currency a market is priced in before a price comes: coins and Yahoo in dollars. */
const curOf = (source) => (source === "yahoo" || source === "crypto" ? "USD" : "VND");
/** An "other" holding's price: the last one typed in for it, else what it last cost. */
function typedPrice(cfg, key) {
  let price = null;
  let cost = null;
  for (const x of B.txnsOf(cfg?.holdings)) {
    if (x.key !== key) continue;
    if (Number(x.t.price) > 0) price = Number(x.t.price);
    if (x.side === "buy" && x.cost > 0) cost = x.cost;
  }
  return price ?? cost;
}
/** The keys with something held now, each once: what a load prices. */
const openKeys = (cfg) => B.positions(cfg?.holdings).filter((p) => p.qty > 0).map((p) => p.key);

async function load({ config, view, fetch, fetchJson, prev }) {
  const net = { fetch, fetchJson };
  // The keys the table holds now (view), or for a page of an older shape the config's.
  const keys = (Array.isArray(view) ? view : openKeys(config)).filter((k) => !k.startsWith("manual:"));
  let goldList = null;
  if (keys.some((k) => k.startsWith("gold:"))) goldList = await fetchJson(GOLD, { cacheTtl: "5m" }).catch(() => null);
  const quotes = {};
  await Promise.all(keys.map(async (key) => {
    const src = key.slice(0, key.indexOf(":"));
    const symbol = key.slice(key.indexOf(":") + 1);
    try {
      if (src === "gold") {
        if (!goldList?.prices) throw new Error(T("noPrice"));
        quotes[key] = goldQuote(goldList, symbol);
      } else if (src === "vn") quotes[key] = await vnQuote(net, symbol);
      else quotes[key] = await yahooQuote(net, symbol);
    } catch (e) {
      // A price read before stands while this reading fails (a 429, the network gone a moment),
      // marked with when it is of: one failure put an error in its place, and the holding left
      // the total though the last reading is kept for a week.
      const had = prev?.quotes?.[key];
      quotes[key] = had && !had.error ? { ...had, asOf: had.asOf ?? prev.at } : { error: String(e?.message || e) };
    }
  }));
  // Each currency other than đồng, in đồng; the dollar always: the totals may be shown in it, and
  // the day's rate is written down with it.
  const currencies = new Set(Object.values(quotes).filter((q) => q.currency && q.currency !== "VND").map((q) => q.currency));
  currencies.add("USD");
  const fx = { VND: 1 };
  await Promise.all([...currencies].map(async (c) => {
    try {
      fx[c] = (await yahooQuote(net, `${c}VND=X`)).price;
    } catch {
      // The rate read before, as for a price.
      if (prev?.fx?.[c] > 0) fx[c] = prev.fx[c];
    }
  }));
  return { at: Date.now(), quotes, fx };
}

// ---- Sums ----

/** A position's quote: the one loaded, or for an "other" holding its typed-in price. */
function quoteOf(data, cfg, key) {
  if (key.startsWith("manual:")) {
    const price = typedPrice(cfg, key);
    return price ? { price, prev: price, currency: "VND" } : { error: T("noPrice") };
  }
  return data?.quotes?.[key] || { error: T("noPrice") };
}

/**
 * Each position's row and the totals, in the shown currency: `{ rows, closed, total, cost,
 * unrealized, realized, gain, gainPct, invested, day, dayPct }`. `rows` are what is held (a row
 * with no price has its error and is left out of the totals); `closed` what was all sold, with
 * what it realized. A buy without a cost counts at today's price, so it has no gain; a position
 * with no cost at all has none to show.
 */
function sums(data, cfg) {
  const show = cfg.currency === "USD" ? "USD" : "VND";
  const fx = data?.fx || { VND: 1 };
  const toShow = (v, cur) => {
    const vnd = fx[cur] ? v * fx[cur] : null;
    if (vnd == null) return null;
    return show === "VND" ? vnd : fx.USD ? vnd / fx.USD : null;
  };
  const quotes = {};
  const priceOf = (key) => {
    const q = (quotes[key] ??= quoteOf(data, cfg, key));
    return q.error ? null : q.price;
  };
  const rows = [];
  const closed = [];
  B.positions(cfg.holdings, priceOf).forEach((p, i) => {
    const q = quotes[p.key] ?? quoteOf(data, cfg, p.key);
    const currency = q.currency || curOf(p.source);
    const row = {
      i,
      key: p.key,
      symbol: p.symbol,
      name: p.name || (p.source === "gold" ? q.name || p.symbol : p.source === "crypto" ? p.symbol.replace(/-USD$/, "") : p.symbol),
      source: p.source,
      qty: p.qty,
      currency,
      txns: p.txns.length,
      realized: toShow(p.realized, currency) ?? 0,
      dividends: toShow(p.dividends, currency) ?? 0,
      invested: toShow(p.invested, currency) ?? 0,
    };
    if (!(p.qty > 0)) return closed.push(row);
    if (q.error) return rows.push({ ...row, error: q.error });
    const value = toShow(q.price * p.qty, currency);
    if (value == null) return rows.push({ ...row, error: T("noPrice") });
    const prevValue = toShow(q.prev * p.qty, currency);
    const noCost = p.missing >= p.qty;
    const cost = toShow(p.basis, currency);
    rows.push({
      ...row,
      price: q.price,
      asOf: q.asOf ?? null,
      avg: p.qty ? p.basis / p.qty : null,
      value,
      day: value - prevValue,
      dayPct: prevValue ? ((value - prevValue) / prevValue) * 100 : 0,
      cost,
      gain: noCost ? null : value - cost,
      gainPct: noCost || !cost ? null : ((value - cost) / cost) * 100,
    });
  });
  const ok = rows.filter((r) => !r.error);
  const total = ok.reduce((s, r) => s + r.value, 0);
  const cost = ok.reduce((s, r) => s + (r.cost ?? r.value), 0);
  const day = ok.reduce((s, r) => s + r.day, 0);
  const realized = [...ok, ...closed].reduce((s, r) => s + r.realized, 0);
  const invested = [...ok, ...closed].reduce((s, r) => s + r.invested, 0);
  for (const r of ok) r.share = total ? r.value / total : 0;
  const order = {
    value: (a, b) => (b.value ?? -1) - (a.value ?? -1),
    gain: (a, b) => (b.gainPct ?? -Infinity) - (a.gainPct ?? -Infinity),
    today: (a, b) => (b.dayPct ?? -Infinity) - (a.dayPct ?? -Infinity),
    list: (a, b) => a.i - b.i,
  }[cfg.sort || "value"] || ((a, b) => a.i - b.i);
  const unrealized = total - cost;
  const gain = unrealized + realized;
  return {
    show,
    rows: [...rows].sort(order),
    closed,
    total,
    cost,
    unrealized,
    realized,
    invested,
    gain,
    gainPct: invested ? (gain / invested) * 100 : cost ? (unrealized / cost) * 100 : 0,
    day,
    dayPct: total - day ? (day / (total - day)) * 100 : 0,
  };
}

// ---- Words ----

/** Money as shown: đồng whole (or in millions when large and short), dollars with cents. */
function money(v, cur, { short = false } = {}) {
  if (v == null || !Number.isFinite(v)) return "–";
  if (cur === "VND") {
    if (short && Math.abs(v) >= 1e9) return `${new Intl.NumberFormat(host.locale, { maximumFractionDigits: 2 }).format(v / 1e9)} ${host.t({ en: "B ₫", vi: "tỷ" })}`;
    if (short && Math.abs(v) >= 1e6) return `${new Intl.NumberFormat(host.locale, { maximumFractionDigits: 1 }).format(v / 1e6)} ${host.t({ en: "M ₫", vi: "tr" })}`;
    return `${new Intl.NumberFormat(host.locale, { maximumFractionDigits: 0 }).format(v)} ₫`;
  }
  return new Intl.NumberFormat(host.locale, { style: "currency", currency: cur, maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }).format(v);
}
const signed = (v, cur, o) => (v > 0 ? "+" : v < 0 ? "−" : "") + money(Math.abs(v), cur, o);
/** A change in %: one decimal under 100, signed unless it rounds to nothing. */
function pct(p) {
  if (p == null || !Number.isFinite(p)) return "";
  const d = Math.abs(p) >= 100 ? 0 : 1;
  const a = Number(Math.abs(p).toFixed(d));
  return `${a && p > 0 ? "+" : a && p < 0 ? "−" : ""}${new Intl.NumberFormat(host.locale, { maximumFractionDigits: d, minimumFractionDigits: d }).format(a)}%`;
}
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const qtyText = (q) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: 8 }).format(q);
/** A price in its own currency: đồng whole, others as their currency. */
const priceText = (v, cur) => (cur === "VND" ? new Intl.NumberFormat(host.locale, { maximumFractionDigits: 0 }).format(v) : new Intl.NumberFormat(host.locale, { style: "currency", currency: cur, maximumFractionDigits: v >= 1000 ? 0 : 2 }).format(v));

// ---- Drawing ----

const COLORS = ["var(--accent)", "#e0a82e", "#7fd18b", "#f7768e", "#bb9af7", "#2ac3de", "#ff9e64", "#9ece6a"];

function draw(data, cfg) {
  const s = sums(data, cfg);
  document.body.classList.toggle("priv", !!cfg.private);
  const any = s.rows.length > 0;
  document.getElementById("hero").hidden = !any;
  document.getElementById("empty").hidden = any;
  document.getElementById("empty").textContent = T("empty");
  if (!any) {
    document.getElementById("rows").replaceChildren();
    document.getElementById("alloc").replaceChildren();
    document.getElementById("foot").textContent = "";
    return;
  }
  document.getElementById("lbl").textContent = T("total");
  document.getElementById("tot").textContent = money(s.total, s.show);
  const g = document.getElementById("gain");
  g.className = `chg ${tone(s.gain)}`;
  g.replaceChildren(el("span", "money", signed(s.gain, s.show, { short: true })), ` ${pct(s.gainPct)}`);
  const d = document.getElementById("day");
  d.className = `sub ${tone(s.day)}`;
  d.replaceChildren(el("span", "money", signed(s.day, s.show, { short: true })), ` ${pct(s.dayPct)} ${T("today")}`);
  document.getElementById("costLine").replaceChildren(
    el("span", "money", T("cost", { v: money(s.cost, s.show, { short: true }) })),
    s.realized ? el("span", `money ${tone(s.realized)}`, ` · ${T("realizedL", { v: signed(s.realized, s.show, { short: true }) })}`) : "",
  );

  // Each holding's share as one bar.
  const ok = s.rows.filter((r) => !r.error);
  document.getElementById("alloc").replaceChildren(...ok.map((r, i) => {
    const seg = el("i");
    seg.style.width = `${(r.share * 100).toFixed(2)}%`;
    seg.style.background = COLORS[i % COLORS.length];
    seg.title = `${r.name} · ${T("share", { p: pct(r.share * 100).replace(/^\+/, "") })}`;
    return seg;
  }));
  const colorOf = new Map(ok.map((r, i) => [r.i, COLORS[i % COLORS.length]]));

  document.getElementById("rows").replaceChildren(...s.rows.map((r) => {
    const li = el("li", r.error ? "bad" : "");
    const sw = el("span", "sw");
    sw.style.background = colorOf.get(r.i) || "var(--surface-2)";
    if (r.error) {
      li.append(sw, el("span", "nm", el("b", "", r.name), el("small", "", r.error)));
      return li;
    }
    li.append(
      sw,
      el("span", "nm", el("b", "", r.name), el("small", "", el("span", "money", T("qtyAt", { qty: qtyText(r.qty), price: priceText(r.price, r.currency) })))),
      el("span", "val", el("b", "money", money(r.value, s.show, { short: true })), el("small", `${tone(r.dayPct)}`, `${pct(r.dayPct)} ${T("today")}`)),
      el("span", `pl ${tone(r.gain)}`, r.gainPct == null ? "" : pct(r.gainPct)),
    );
    li.title = [`${r.symbol} · ${qtyText(r.qty)} × ${priceText(r.price, r.currency)} ${r.currency}`, r.gain != null ? `${signed(r.gain, s.show)} (${pct(r.gainPct)})` : "", T("share", { p: pct(r.share * 100).replace(/^\+/, "") })].filter(Boolean).join("\n");
    // A price kept from an earlier reading says so, and of when.
    if (r.asOf) {
      li.classList.add("old");
      li.title += `\n${T("oldPrice", { when: new Intl.DateTimeFormat(host.locale, { dateStyle: "short", timeStyle: "short", timeZone: host.timeZone }).format(r.asOf) })}`;
    }
    return li;
  }));
  const when = new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(data.at);
  document.getElementById("foot").textContent = T("asOf", { when });
}

/**
 * The day's price of each holding in đồng, and the dollar's rate, as state "prices" keeps them:
 * `{ p: { "<market>:<symbol>": đồng }, u: rate }`, or null when no price came.
 */
function pricesOf(data, cfg) {
  const p = {};
  for (const key of openKeys(cfg)) {
    const q = quoteOf(data, cfg, key);
    if (q.error || !(q.price > 0)) continue;
    const rate = data?.fx?.[q.currency];
    if (rate) p[key] = q.price * rate;
  }
  if (!Object.keys(p).length) return null;
  return data?.fx?.USD ? { p, u: data.fx.USD } : { p };
}
/** Today (YYYY-MM-DD) in the dashboard's time zone, as history.js dayOf counts days. */
const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());

/** The tray's and pills' line: the total gain in % (and the amounts unless they are private). */
function glanceOf(data, cfg) {
  if (!data || !holdingsOf(cfg).length) return null;
  const s = sums(data, cfg);
  if (!s.rows.some((r) => !r.error)) return null;
  const p = s.gainPct;
  const text = `${p > 0 ? "+" : p < 0 ? "-" : ""}${Math.abs(p) >= 10 ? Math.round(Math.abs(p)) : Math.abs(p).toFixed(1)}`.slice(0, 4);
  const sub = cfg.private
    ? `${T(s.gain < 0 ? "loss" : "gain")} ${pct(p)}\n${pct(s.dayPct)} ${T("today")}`
    : `${money(s.total, s.show, { short: true })} · ${pct(p)}\n${signed(s.day, s.show, { short: true })} ${T("today")}`;
  return { emoji: "💼", text, sub, trend: s.day > 0 ? "up" : s.day < 0 ? "down" : undefined, level: p < 0 ? "error" : "ok" };
}

// ---- Alerts ----

/**
 * What to tell now: each price alert (option "alerts": { key, above, below }, in the market's
 * currency) a price crossed, and the day's drop past option "dropAlert" (%), each once a day:
 * `[{ id, title, body }]`, `id` for state "alerted".
 */
function alertsOf(data, cfg, said = {}) {
  if (!data) return [];
  const out = [];
  const day = todayKey();
  const s = sums(data, cfg);
  const names = new Map(s.rows.map((r) => [r.key, r.name]));
  for (const a of Array.isArray(cfg.alerts) ? cfg.alerts : []) {
    const q = quoteOf(data, cfg, String(a?.key || ""));
    if (q.error || !(q.price > 0)) continue;
    const name = names.get(a.key) || String(a.key).split(":")[1];
    const fmt = (v) => priceText(v, q.currency);
    if (Number(a.above) > 0 && q.price >= Number(a.above)) out.push({ id: `${day}|${a.key}|above|${a.above}`, title: T("alertAbove", { name, price: fmt(q.price), limit: fmt(Number(a.above)) }) });
    if (Number(a.below) > 0 && q.price <= Number(a.below)) out.push({ id: `${day}|${a.key}|below|${a.below}`, title: T("alertBelow", { name, price: fmt(q.price), limit: fmt(Number(a.below)) }) });
  }
  const drop = Number(cfg.dropAlert);
  if (drop > 0 && s.dayPct <= -drop) out.push({ id: `${day}|drop`, title: T("alertDrop", { p: pct(s.dayPct).replace(/^−/, "") }), body: T("alertDropBody", { v: money(Math.abs(s.day), s.show, { short: true }) }) });
  return out.filter((a) => !said[a.id]);
}

// ---- The command: dt: mua 100 FPT 95k ----

const GOLD_CODES = ["SJL1L10", "SJ9999", "DOHNL", "DOHCML", "DOJINHTV", "PQHNVM", "PQHN24NTT", "BTSJC", "BT9999NTT", "VIETTINMSJC", "VNGSJC"];
const COINS = ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "ADA", "TRX", "TON", "DOT", "AVAX", "LINK", "LTC", "SHIB", "USDT", "USDC", "SUI", "NEAR", "MATIC", "POL", "ATOM", "XLM", "BCH", "UNI", "APT", "ARB", "OP"];
const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const SIDE_WORDS = { mua: "buy", buy: "buy", ban: "sell", sell: "sell", "co tuc": "dividend", cotuc: "dividend", div: "dividend", dividend: "dividend", thuong: "bonus", bonus: "bonus" };
const MARKET_WORDS = { vang: "gold", gold: "gold", coin: "crypto", crypto: "crypto", us: "yahoo", yahoo: "yahoo", khac: "manual", other: "manual", ck: "vn", vn: "vn" };
const UNITS = { k: 1e3, nghin: 1e3, ngan: 1e3, tr: 1e6, trieu: 1e6, m: 1e6, ty: 1e9, b: 1e9, bn: 1e9 };

/** A number as typed: 95.000 and 1,5 the Vietnamese way, 0.01 and 1,500 the English, with k, tr, tỷ. */
function parseNum(s) {
  const m = /^(\d[\d.,]*)\s*([a-z]*)$/.exec(fold(s));
  if (!m) return null;
  let n = m[1];
  const unit = m[2] ? UNITS[m[2]] : 1;
  if (!unit) return null;
  // Groups of three are thousands (95.000), but not after a lone 0: "0.005 BTC" was 5.
  if (/^\d{1,3}([.,]\d{3})+$/.test(n) && !/^0[.,]/.test(n) && !(unit > 1)) n = n.replace(/[.,]/g, "");
  else n = n.replace(/,/g, ".");
  if ((n.match(/\./g) || []).length > 1) return null;
  const v = Number(n) * unit;
  return Number.isFinite(v) ? v : null;
}

/** A date as typed: 2026-09-01, 1/9, 01/09/2026. */
function parseDate(s, today = todayKey()) {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return s;
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s);
  if (!m) return null;
  const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : today.slice(0, 4);
  const d = `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ? null : d;
}

/**
 * The command's text as a transaction for the option, or { error }:
 * "[mua|bán|cổ tức|thưởng] <qty> <symbol> [giá] [phí <fee>] [ngày]", market from a word (vàng,
 * coin, us, khác), else the symbol already held, a gold code, a known coin, a Yahoo symbol, or VN.
 */
function parseCommand(text, cfg = {}) {
  // "100 x FPT", "FPT @ 95k": the x and @ between are only words.
  let rest = ` ${fold(text)} `.replace(/\s[@×x](?=\s)/g, " ");
  let side = "buy";
  for (const [w, s] of Object.entries(SIDE_WORDS)) {
    const at = rest.indexOf(` ${w} `);
    if (at >= 0) {
      side = s;
      rest = rest.slice(0, at) + " " + rest.slice(at + w.length + 1);
      break;
    }
  }
  const original = String(text).split(/\s+/).filter(Boolean);
  const tokens = rest.split(/\s+/).filter(Boolean);
  let market = null;
  let qty = null;
  let symbol = null;
  let price = null;
  let fee = null;
  let date = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (MARKET_WORDS[t] && !market) {
      market = MARKET_WORDS[t];
      continue;
    }
    if (t === "phi" || t === "fee") {
      fee = parseNum(tokens[++i] || "");
      continue;
    }
    if (t === "ngay" || t === "on") continue;
    const d = parseDate(t);
    if (d) {
      date = d;
      continue;
    }
    const n = parseNum(t);
    if (n != null && /^\d/.test(t)) {
      if (qty == null && symbol == null) qty = n;
      else if (price == null) price = n;
      continue;
    }
    if (!symbol) {
      // Its case as typed: an "other" holding keeps its name.
      symbol = original.find((o) => fold(o) === t) || t;
      continue;
    }
  }
  if (!symbol) return { error: T("cmdHow") };
  if (!(qty > 0)) return { error: T("cmdHow") };
  const up = symbol.toUpperCase();
  const held = (cfg.holdings || []).find((h) => symOf(h) === up || symOf(h) === up.replace(/-USD$/, ""));
  const source = market || held?.source || (GOLD_CODES.includes(up) ? "gold" : COINS.includes(up.replace(/-USD$/, "")) ? "crypto" : /[-.^=]/.test(up) ? "yahoo" : "vn");
  const item = { symbol: source === "manual" ? symbol : up, source, qty };
  if (side !== "buy") item.side = side;
  if (price != null) item.cost = price;
  if (fee) item.fee = fee;
  item.date = date || todayKey();
  if (held?.name && source === held.source) item.name = held.name;
  if (source === "manual" && price != null && side === "buy") item.price = price;
  return item;
}

// ---- The table of transactions ----

/** The transactions: the table's rows, each with its id, in the order added. */
const rowsOf = (state) => Object.entries(state?.txns?.value || {}).map(([id, r]) => Object.assign({ id }, r));
/** The config as the functions above read it: `holdings` is the table's rows. */
const bookCfg = (config, state) => Object.assign({}, config, { holdings: rowsOf(state) });
/** The markets and symbols the table holds now, what a load prices: the source's view. */
let held = [];

/**
 * Portfolio before 0.4 kept its transactions in the option "holdings": they go into the table,
 * each with an id made from what it is and where it was, so two pages (or two widgets with the
 * same list) doing it at once put each row once. Then the option is emptied.
 */
let migrating = false;
async function migrateHoldings(config, state) {
  const list = Array.isArray(config?.holdings) ? config.holdings : [];
  if (migrating || !list.length || !state?.txns?.put) return;
  migrating = true;
  try {
    const have = state.txns.value || {};
    const fields = Object.keys(state.txns.fields || {});
    // In the order the list had them: the table keeps the order rows are added in.
    const rows = B.txnsOf(list).sort((a, b) => a.at - b.at).map((x) => {
      const row = { id: `m${host.hash(`${x.at}|${JSON.stringify(x.t)}`).slice(0, 16)}` };
      for (const f of fields) if (x.t[f] != null && x.t[f] !== "") row[f] = f === "symbol" && x.t.source !== "manual" ? symOf(x.t) : x.t[f];
      if (!row.source) row.source = "vn";
      return row;
    }).filter((r) => !have[r.id]);
    if (rows.length) await state.txns.put(rows);
    await host.config.patch({ holdings: [] });
  } catch (e) {
    console.warn(`Portfolio: the old list of holdings waits to move into the table (${e?.message || e})`);
  } finally {
    migrating = false;
  }
}

// ---- The widget ----

// The card's total opens the app's screen.
document.getElementById("hero").addEventListener("click", () => host.mode !== "panel" && host.openApp?.());

/** The next late evening (23:40 here): when the day's prices are loaded once more and written down. */
function nextClose(now = Date.now()) {
  const day = todayKey();
  const at = (d) => {
    // 23:40 in the dashboard's zone: from the zone's offset at noon that day.
    const noon = Date.parse(`${d}T12:00:00Z`);
    const local = new Intl.DateTimeFormat("en-US", { timeZone: host.timeZone, hour: "numeric", hourCycle: "h23" }).format(noon);
    const offset = (Number(local) - 12) * 3600e3;
    return Date.parse(`${d}T23:40:00Z`) - offset;
  };
  const today = at(day);
  return today > now + 60e3 ? today : at(new Date(Date.parse(`${day}T00:00:00Z`) + 86400e3).toISOString().slice(0, 10));
}
let armed = 0;
function arm() {
  if (!host.supports?.("alarm") || Date.now() - armed < 3600e3) return;
  armed = Date.now();
  host.alarm.set("close", nextClose()).catch(() => {});
}

const widget = host.widget({
  state: {
    // The transactions (manifest state "txns", shape "table").
    txns: { default: {} },
    // Each day's prices in đồng and the dollar's rate: { "2026-11-28": { p: {...}, u } }.
    prices: { default: {} },
    // The alerts said, so each is said once a day.
    alerted: { default: {} },
  },
  // The symbols the table holds and the currency of the totals decide what is loaded; quantities
  // and costs are only counted.
  view: () => held,
  source: {
    key: (c, { view }) => [view, c.currency || "VND"],
    load,
    keep: "7d",
  },
  render({ data, config, state, changed, first }) {
    const cfg = bookCfg(config, state);
    // A change of the symbols held loads their prices (the source's key is the view).
    const keys = openKeys(cfg).filter((k) => !k.startsWith("manual:"));
    if (JSON.stringify(keys) !== JSON.stringify(held)) {
      held = keys;
      queueMicrotask(() => widget.invalidate("view"));
    }
    if (config.holdings?.length) queueMicrotask(() => void migrateHoldings(config, state));
    // The app's screen (a page or its own window) is drawn by screen.js, with or without prices yet.
    if (host.mode === "panel") return PortfolioScreen.render({ data, config: cfg, state, changed, first });
    if (!data) return;
    draw(data, cfg);
  },
  // Today's prices written down once per load, on one page: merged into the day, so the last
  // load of a day is its close, and widgets with other holdings add theirs. Then the alerts.
  onData({ data, config: options, state, runner }) {
    if (!runner || !state?.prices) return;
    const config = bookCfg(options, state);
    const day = pricesOf(data, config);
    if (day) state.prices.patch({ [todayKey()]: day }).catch(() => {});
    arm();
    const due = alertsOf(data, config, state.alerted?.value || {});
    if (!due.length) return;
    state.alerted?.patch(Object.fromEntries(due.map((a) => [a.id, Date.now()]))).catch(() => {});
    for (const a of due) host.notify?.(a.title, a.body).catch(() => {});
  },
  onAlarm({ name, runner }) {
    if (name !== "close" || !runner) return;
    armed = 0;
    // A fresh load: onData writes the day down (and arms the next evening).
    void widget.refresh({ fresh: true }).catch(() => {});
  },
  glance: ({ data, config, state }) => glanceOf(data, bookCfg(config, state)),
});

// dt: mua 100 FPT 95k (manifest contributes.commands "add").
host.commands?.on("add", async ({ text }) => {
  const cfg = bookCfg(widget.config || {}, widget.state);
  const item = parseCommand(text, cfg);
  if (item.error) return { ok: false, say: item.error };
  // A sale of more than is held, as the form refuses it: the book sold what there was and the
  // command said "sold", the rest of the quantity typed gone without a word.
  const short = B.shortOf([...(cfg.holdings || []), item], item);
  if (short != null) return { ok: false, say: T("tooMany", { n: qtyText(short) }) };
  try {
    await widget.state.txns.insert(item);
  } catch (e) {
    return { ok: false, say: String(e?.message || e).replace(/^rows\[0\]\./, "") };
  }
  const side = { buy: "sideBuy", sell: "sideSell", dividend: "sideDividend", bonus: "sideBonus" }[item.side || "buy"];
  const cur = curOf(item.source);
  return { say: T("cmdSaid", { side: T(side), qty: qtyText(item.qty), symbol: item.name || item.symbol, at: item.cost != null ? ` × ${priceText(item.cost, cur)}` : "" }) };
});
