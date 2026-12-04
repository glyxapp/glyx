// Vietcombank's exchange rates from the XML its own site publishes (one list of about twenty
// currencies, each with a cash buy, a transfer buy and a sell rate in đồng, and the time the bank
// set them). The feed asks for no more than one request every 5 minutes, so the widget refreshes
// every 30 minutes by default, never under 10, and the host keeps the last list a week for when
// the bank cannot be reached. No other Vietnamese bank publishes a public list that answers
// without a browser (BIDV's, for one, sits behind a bot check), so this is Vietcombank's alone.
const FEED = "https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx";

const STR = {
  cash: { en: "Cash buy", vi: "Mua tiền mặt" },
  transfer: { en: "Transfer buy", vi: "Mua chuyển khoản" },
  sell: { en: "Sell", vi: "Bán" },
  cashShort: { en: "Cash", vi: "Mua TM" },
  transferShort: { en: "Transfer", vi: "Mua CK" },
  sellShort: { en: "Sell", vi: "Bán" },
  currency: { en: "Currency", vi: "Ngoại tệ" },
  since: { en: "since {date}", vi: "so với {date}" },
  asOf: { en: "Vietcombank · {when}", vi: "Vietcombank · {when}" },
  perUnit: { en: "₫ per {code}", vi: "₫ / {code}" },
  bad: { en: "Vietcombank sent no rates", vi: "Vietcombank không trả về tỷ giá" },
  httpError: { en: "Vietcombank answered HTTP {status}", vi: "Vietcombank trả về HTTP {status}" },
  none: { en: "Vietcombank lists no rate for {code}", vi: "Vietcombank không niêm yết tỷ giá {code}" },
  noRate: { en: "not quoted", vi: "không niêm yết" },
};
const T = host.strings(STR);
const el = host.el;

// Names of the currencies the bank lists, in both languages; one it adds later shows by the
// bank's English name.
const NAMES = {
  USD: { en: "US dollar", vi: "Đô la Mỹ" },
  EUR: { en: "Euro", vi: "Euro" },
  JPY: { en: "Japanese yen", vi: "Yên Nhật" },
  GBP: { en: "Pound sterling", vi: "Bảng Anh" },
  CNY: { en: "Chinese yuan", vi: "Nhân dân tệ" },
  KRW: { en: "Korean won", vi: "Won Hàn Quốc" },
  AUD: { en: "Australian dollar", vi: "Đô la Úc" },
  SGD: { en: "Singapore dollar", vi: "Đô la Singapore" },
  CAD: { en: "Canadian dollar", vi: "Đô la Canada" },
  CHF: { en: "Swiss franc", vi: "Franc Thuỵ Sĩ" },
  HKD: { en: "Hong Kong dollar", vi: "Đô la Hồng Kông" },
  THB: { en: "Thai baht", vi: "Baht Thái" },
  MYR: { en: "Malaysian ringgit", vi: "Ringgit Malaysia" },
  INR: { en: "Indian rupee", vi: "Rupee Ấn Độ" },
  DKK: { en: "Danish krone", vi: "Krone Đan Mạch" },
  NOK: { en: "Norwegian krone", vi: "Krone Na Uy" },
  SEK: { en: "Swedish krona", vi: "Krona Thuỵ Điển" },
  RUB: { en: "Russian ruble", vi: "Rúp Nga" },
  SAR: { en: "Saudi riyal", vi: "Riyal Ả Rập Xê Út" },
  KWD: { en: "Kuwaiti dinar", vi: "Dinar Kuwait" },
};
const nameOf = (code, r) => (NAMES[code] ? host.t(NAMES[code]) : r?.name || code);
const RATES = ["cash", "transfer", "sell"];

/** "25,320.00" as a number; "-" (not quoted), empty or nonsense as null. */
function amount(s) {
  const t = String(s ?? "").replace(/,/g, "").trim();
  const n = Number(t);
  return t && Number.isFinite(n) && n > 0 ? n : null;
}

/** The bank's "11/9/2026 11:16:35 AM", Vietnam time (UTC+7, no daylight saving), in ms; null if not that. */
function vnTime(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(String(s ?? "").trim());
  if (!m) return null;
  let h = Number(m[4]) % 24;
  if (m[7]) h = (h % 12) + (/pm/i.test(m[7]) ? 12 : 0);
  const t = Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), h - 7, Number(m[5]), Number(m[6] || 0));
  return Number.isFinite(t) ? t : null;
}
/** The day (YYYY-MM-DD) of `t` in Vietnam. */
const vnDay = (t) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);

const unescape = (s) => String(s ?? "").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** The bank's padded upper-case names ("US DOLLAR           ") as "US Dollar". */
const titleCase = (s) => unescape(s).trim().toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/**
 * The feed's rates by currency code and the time it gives. Its markup is one flat list of
 * attributes, read with patterns: the page has a DOMParser, the tests do not.
 */
function parseFeed(text) {
  const src = String(text ?? "");
  const rates = {};
  for (const m of src.matchAll(/<Exrate\b([^>]*?)\/?>/gi)) {
    const attr = (name) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(m[1])?.[1];
    const code = String(attr("CurrencyCode") ?? "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const r = { name: titleCase(attr("CurrencyName")), cash: amount(attr("Buy")), transfer: amount(attr("Transfer")), sell: amount(attr("Sell")) };
    if (r.cash || r.transfer || r.sell) rates[code] = r;
  }
  if (!Object.keys(rates).length) throw new Error(T("bad"));
  return { at: vnTime(/<DateTime>\s*([^<]*?)\s*<\/DateTime>/i.exec(src)?.[1]), rates };
}

/**
 * The rates to compare with for the change: the last list of an earlier day this source saw,
 * carried from load to load (`prev`), so "since" is yesterday's close while the app runs daily.
 */
function baseOf(prev, day) {
  if (!prev?.rates) return null;
  if (prev.day && prev.day !== day) {
    const rates = {};
    for (const [code, r] of Object.entries(prev.rates)) rates[code] = { cash: r.cash, transfer: r.transfer, sell: r.sell };
    return { day: prev.day, rates };
  }
  return prev.base || null;
}

async function load({ fetch, prev }) {
  const r = await fetch(FEED, { cacheTtl: "5m" });
  if (r.status >= 400) throw new Error(T("httpError", { status: r.status }));
  const feed = parseFeed(r.text);
  const at = feed.at || Date.now();
  const day = vnDay(at);
  return { at, day, rates: feed.rates, base: baseOf(prev, day) };
}

const fmt = (v, digits) => new Intl.NumberFormat(host.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
/** `v` with up to `max` decimals, none written when they are zeros. */
const short = (v, max) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: max }).format(v);
/** A rate as shown: whole đồng from 1,000 up ("25.730"), two decimals under it ("166,02"). */
const rate = (v) => (v == null ? "–" : fmt(v, v >= 1000 ? 0 : 2));
/** A change with its sign, "+20", "−0,35", or "" for none. */
function change(d) {
  if (!d) return "";
  const a = Math.abs(d);
  return `${d > 0 ? "+" : "−"}${short(a, a >= 100 ? 0 : a >= 1 ? 1 : 2)}`;
}
const dateOf = (day) => new Intl.DateTimeFormat(host.locale, { day: "numeric", month: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** The change of `code`'s `kind` rate since the base day, 0 when there is nothing to compare. */
function deltaOf(data, code, kind) {
  const now = data.rates[code]?.[kind];
  const was = data.base?.rates?.[code]?.[kind];
  return now && was ? Math.round((now - was) * 100) / 100 : 0;
}

const mainOf = (cfg) => (typeof cfg.main === "string" && cfg.main ? cfg.main : "USD");
const kindOf = (cfg) => (RATES.includes(cfg.rate) ? cfg.rate : "sell");
/** The rate a currency's number goes by: the chosen kind, else the first it has. */
const headline = (r, kind) => r[kind] ?? r.sell ?? r.transfer ?? r.cash;
/** The currencies listed: the chosen ones the bank quotes, in the option's order, the main one left out. */
function listed(data, cfg) {
  const chosen = Array.isArray(cfg.currencies) && cfg.currencies.length ? cfg.currencies : Object.keys(data.rates);
  const all = chosen.filter((c) => data.rates[c]);
  return all.length === 1 ? all : all.filter((c) => c !== mainOf(cfg));
}

function draw(data, cfg) {
  const code = mainOf(cfg);
  const kind = kindOf(cfg);
  const r = data.rates[code];
  document.getElementById("hNone").hidden = !!r;
  document.getElementById("hNone").textContent = T("none", { code });
  document.getElementById("hMain").hidden = !r;
  if (r) {
    const d = deltaOf(data, code, kind);
    document.getElementById("hName").textContent = `${code} · ${nameOf(code, r)} · ${T(kind)}`;
    document.getElementById("hVal").textContent = rate(headline(r, kind));
    document.getElementById("hUnit").textContent = T("perUnit", { code });
    const c = document.getElementById("hChg");
    c.hidden = !d;
    c.textContent = d ? `${change(d)} ${T("since", { date: dateOf(data.base.day) })}` : "";
    c.className = `chg ${d > 0 ? "up" : d < 0 ? "down" : ""}`;
    document.getElementById("hSub").replaceChildren(
      // Each label long and short; the short one when the hero is short (index.html).
      ...RATES.filter((k) => k !== kind).map((k) => el("span", "", el("i", "lg", T(k)), el("i", "sh", T(`${k}Short`)), " ", el("b", "", r[k] == null ? T("noRate") : rate(r[k])))),
    );
  }
  const codes = listed(data, cfg);
  document.getElementById("rows").replaceChildren(
    el("li", "head", el("span", "", T("currency")), el("span", "", T("cashShort")), el("span", "", T("transferShort")), el("span", "", T("sellShort")), el("span", "", "")),
    ...codes.map((c) => {
      const x = data.rates[c];
      const d = deltaOf(data, c, "sell");
      const li = el("li", "",
        el("span", "n", el("b", "", c), el("small", "", nameOf(c, x))),
        el("span", "v", rate(x.cash)),
        el("span", "v", rate(x.transfer)),
        el("span", "v sell", rate(x.sell)),
        el("span", `chg ${d > 0 ? "up" : d < 0 ? "down" : ""}`, change(d)));
      li.title = [`${c} · ${nameOf(c, x)}`, ...RATES.map((k) => `${T(k)}: ${x[k] == null ? T("noRate") : rate(x[k])}`), d ? `${T("sell")} ${change(d)} ${T("since", { date: dateOf(data.base.day) })}` : ""].filter(Boolean).join("\n");
      return li;
    }),
  );
  const when = new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric", timeZone: host.timeZone }).format(data.at);
  document.getElementById("foot").textContent = T("asOf", { when });
}

/** The tray's and pills' line: the main rate in thousands ("25,7") or as is ("166"), and its change. */
function glanceOf(data, cfg) {
  const code = mainOf(cfg);
  const kind = kindOf(cfg);
  const r = data?.rates?.[code];
  if (!r) return null;
  const v = headline(r, kind);
  if (v == null) return null;
  const text = v >= 1000 ? short(v / 1000, 1) : short(v, v >= 100 ? 0 : 1);
  const d = deltaOf(data, code, kind);
  const since = d ? `${change(d)} ${T("since", { date: dateOf(data.base.day) })}` : "";
  return {
    emoji: "💱",
    text,
    sub: `${code} ${T(kind)} ${rate(v)} ₫${since ? `\n${since}` : ""}`,
    trend: d > 0 ? "up" : d < 0 ? "down" : undefined,
    tooltip: `${code} · ${nameOf(code, r)}: ${rate(v)} ₫ (${T(kind)})${since ? ` · ${since}` : ""}`,
  };
}

host.widget({
  // One list for every widget: what is shown of it is only drawn.
  source: {
    key: () => "vcb",
    load,
    keep: "7d",
  },
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});
