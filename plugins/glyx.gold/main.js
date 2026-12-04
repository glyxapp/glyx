// Gold prices from vang.today's public API (https://www.vang.today/vi/api): every brand's buy
// and sell now, with the change today, and 30 days of the main one for the chart. One load gets
// both; the host keeps the last of them a week for when the API cannot be reached. Prices of
// Vietnamese gold are in đồng per lượng (37.5 g); world gold is in USD per troy ounce.
const API = "https://www.vang.today/api/prices";

const STR = {
  buy: { en: "Buy", vi: "Mua" },
  sell: { en: "Sell", vi: "Bán" },
  kind: { en: "Gold", vi: "Loại vàng" },
  spread: { en: "Spread {n}", vi: "Chênh {n}" },
  today: { en: "today", vi: "hôm nay" },
  perLuong: { en: "M ₫/tael", vi: "tr/lượng" },
  perChi: { en: "M ₫/chỉ", vi: "tr/chỉ" },
  perOz: { en: "USD/oz", vi: "USD/oz" },
  days: { en: "{n} days", vi: "{n} ngày" },
  asOf: { en: "vang.today · {when}", vi: "vang.today · {when}" },
  bad: { en: "vang.today sent no prices", vi: "vang.today không trả về giá" },
  none: { en: "No price for this kind of gold", vi: "Không có giá cho loại vàng này" },
  noHistory: { en: "No history yet", vi: "Chưa có lịch sử giá" },
};
const T = host.strings(STR);
const el = host.el;

// Names of the kinds the API lists, shorter than its English ones; one it adds later shows as
// the API names it.
const NAMES = {
  SJL1L10: { en: "SJC bars", vi: "SJC miếng" },
  SJ9999: { en: "SJC rings 9999", vi: "SJC nhẫn 9999" },
  DOHNL: { en: "DOJI Hà Nội", vi: "DOJI Hà Nội" },
  DOHCML: { en: "DOJI HCMC", vi: "DOJI TP.HCM" },
  DOJINHTV: { en: "DOJI rings", vi: "DOJI nhẫn" },
  PQHNVM: { en: "PNJ Hà Nội", vi: "PNJ Hà Nội" },
  PQHN24NTT: { en: "PNJ 24K", vi: "PNJ 24K" },
  BTSJC: { en: "Bảo Tín SJC", vi: "Bảo Tín SJC" },
  BT9999NTT: { en: "Bảo Tín rings 9999", vi: "Bảo Tín nhẫn 9999" },
  VIETTINMSJC: { en: "Viettin SJC", vi: "Viettin SJC" },
  VNGSJC: { en: "VN Gold SJC", vi: "VN Gold SJC" },
  XAUUSD: { en: "World gold", vi: "Vàng thế giới" },
};
const nameOf = (code, p) => (NAMES[code] ? host.t(NAMES[code]) : p?.name || code);

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

const fmt = (v, min, max) => new Intl.NumberFormat(host.locale, { minimumFractionDigits: min, maximumFractionDigits: max }).format(v);
const isUsd = (p) => p?.currency === "USD";
/** How many đồng a price is divided by to be shown: millions, per lượng or per chỉ. */
const divOf = (cfg) => (cfg.unit === "chi" ? 1e7 : 1e6);

/** A price as shown: "144,5" (millions of đồng) or "4.134,1" (USD). */
function price(v, p, cfg) {
  if (!v) return "–";
  return isUsd(p) ? fmt(v, 1, 1) : fmt(v / divOf(cfg), 1, 2);
}
/** A change as shown, with its sign: "+2,1", "−0,35", or "" for none. */
function change(v, p, cfg) {
  if (!v) return "";
  const n = isUsd(p) ? fmt(Math.abs(v), 1, 1) : fmt(Math.abs(v) / divOf(cfg), 1, 2);
  return `${v > 0 ? "+" : "−"}${n}`;
}
const unitOf = (p, cfg) => T(isUsd(p) ? "perOz" : cfg.unit === "chi" ? "perChi" : "perLuong");
/** The price a kind is known by: what it sells at, or for world gold (no sell price) its quote. */
const headline = (p) => p.sell || p.buy;

/** Now's prices of every kind, and 30 days of `main`'s headline price, oldest first. */
async function load({ config, fetchJson }) {
  const main = config.main || "SJL1L10";
  const [now, past] = await Promise.all([
    fetchJson(API, { cacheTtl: "5m" }),
    fetchJson(`${API}?type=${encodeURIComponent(main)}&days=30`, { cacheTtl: "1h" }).catch(() => null),
  ]);
  if (!now?.success || !now.prices) throw new Error(T("bad"));
  const prices = {};
  for (const [code, p] of Object.entries(now.prices)) {
    prices[code] = {
      name: p.name,
      currency: p.currency,
      buy: p.buy || 0,
      sell: p.sell || 0,
      // The change of the price the kind is known by.
      change: (p.sell ? p.change_sell : p.change_buy) || 0,
    };
  }
  const history = (past?.history || [])
    .map((d) => ({ date: d.date, v: d.prices?.[main] ? d.prices[main].sell || d.prices[main].buy : 0 }))
    .filter((d) => d.v)
    .reverse();
  return { at: (now.timestamp || 0) * 1000 || Date.now(), main, prices, history };
}

/** The 30-day line of the main kind, its lowest and highest marked, its first and last day under it. */
function drawChart(data, cfg) {
  const box = document.getElementById("chart");
  const pts = data.history;
  const p = data.prices[data.main];
  if (pts.length < 2) {
    box.replaceChildren(el("div", "empty", T("noHistory")));
    return;
  }
  const vals = pts.map((d) => d.v);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const y = (v) => (37 - ((v - lo) / span) * 34).toFixed(2);
  const xy = vals.map((v, i) => `${((i / (vals.length - 1)) * 100).toFixed(2)},${y(v)}`);
  const s = svg("svg", { viewBox: "0 0 100 40", preserveAspectRatio: "none", class: vals.at(-1) >= vals[0] ? "up" : "down" });
  s.append(svg("path", { class: "area", d: `M0,40L${xy.join("L")}L100,40Z` }));
  s.append(svg("path", { class: "line", d: `M${xy.join("L")}`, "vector-effect": "non-scaling-stroke" }));
  const day = (iso) => new Intl.DateTimeFormat(host.locale, { day: "numeric", month: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  box.replaceChildren(
    el("div", "c-plot", s, el("span", "c-hi", price(hi, p, cfg)), el("span", "c-lo", price(lo, p, cfg))),
    el("div", "c-axis", el("span", "", day(pts[0].date)), el("span", "", T("days", { n: pts.length })), el("span", "", day(pts.at(-1).date))),
  );
  box.title = `${nameOf(data.main, p)}: ${price(lo, p, cfg)} – ${price(hi, p, cfg)} ${unitOf(p, cfg)}`;
}

/** The kinds listed: the chosen ones the API has, in the order the option lists them. */
const listed = (data, cfg) => (cfg.types?.length ? cfg.types : Object.keys(data.prices)).filter((c) => data.prices[c]);

function draw(data, cfg) {
  const p = data.prices[data.main];
  document.getElementById("hNone").hidden = !!p;
  document.getElementById("hNone").textContent = T("none");
  document.getElementById("hMain").hidden = !p;
  if (p) {
    const chg = change(p.change, p, cfg);
    document.getElementById("hName").textContent = nameOf(data.main, p);
    document.getElementById("hSell").textContent = price(headline(p), p, cfg);
    document.getElementById("hUnit").textContent = unitOf(p, cfg);
    const c = document.getElementById("hChg");
    c.textContent = chg ? `${chg} ${T("today")}` : "";
    c.className = `chg ${p.change > 0 ? "up" : p.change < 0 ? "down" : ""}`;
    c.hidden = !chg;
    document.getElementById("hSub").replaceChildren(
      ...(p.sell && p.buy
        ? [el("span", "", `${T("buy")} `, el("b", "", price(p.buy, p, cfg))), el("span", "", T("spread", { n: price(p.sell - p.buy, p, cfg) }))]
        : []),
    );
  }
  drawChart(data, cfg);

  const rows = listed(data, cfg).filter((c) => c !== data.main || listed(data, cfg).length === 1);
  document.getElementById("rows").replaceChildren(
    el("li", "head", el("span", "", T("kind")), el("span", "", T("buy")), el("span", "", T("sell"))),
    ...rows.map((code) => {
      const x = data.prices[code];
      const chg = change(x.change, x, cfg);
      const li = el("li", isUsd(x) ? "usd" : "",
        el("span", "n", nameOf(code, x)),
        el("span", "v", price(x.buy, x, cfg)),
        el("span", "v sell", x.sell ? price(x.sell, x, cfg) : el("small", "", isUsd(x) ? "USD/oz" : "–")),
        chg ? el("span", `chg ${x.change > 0 ? "up" : "down"}`, chg) : el("span", "chg", ""));
      li.title = `${nameOf(code, x)} · ${unitOf(x, cfg)}`;
      return li;
    }),
  );
  const when = new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric", timeZone: host.timeZone }).format(data.at);
  document.getElementById("foot").textContent = `${T("asOf", { when })} · ${host.t(cfg.unit === "chi" ? STR.perChi : STR.perLuong)}`;
}

/** The tray's and pills' line: the main kind's price, short enough for 4 characters, and its change. */
function glanceOf(data, cfg) {
  const p = data?.prices?.[data.main];
  if (!p) return null;
  const v = headline(p);
  const text = isUsd(p) ? String(Math.round(v)) : cfg.unit === "chi" ? (v / 1e7).toFixed(1) : String(Math.round(v / 1e6));
  const chg = change(p.change, p, cfg);
  return {
    emoji: "🪙",
    text,
    sub: `${nameOf(data.main, p)} ${price(v, p, cfg)} ${unitOf(p, cfg)}${chg ? `\n${chg} ${T("today")}` : ""}`,
    trend: p.change > 0 ? "up" : p.change < 0 ? "down" : undefined,
    level: p.change < 0 ? "error" : "ok",
    tooltip: `${nameOf(data.main, p)}: ${price(v, p, cfg)} ${unitOf(p, cfg)}${chg ? ` (${chg})` : ""}`,
  };
}

host.widget({
  // The main kind is the key (its history is loaded); the kinds listed and the unit are only drawn.
  source: {
    key: (c) => [c.main || "SJL1L10"],
    load,
    keep: "7d",
  },
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});
