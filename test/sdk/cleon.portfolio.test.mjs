// node --test test/sdk/cleon.portfolio.test.mjs
// Portfolio (packages/cleon.portfolio): a load from DNSE, Yahoo and vang.today with the rates of
// other currencies, the sums (value, cost, gain, today's change, shares) in VND and USD, a holding
// without a price or a cost, the order, money in words, the glance with amounts private, coins and
// typed-in prices, the day's prices written down, and history.js: closes by day, merging, the
// timeline with purchases, the range's report; book.js: buys, sales at the average cost,
// dividends; the timeline with a sale; the command's text; the alerts.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../packages/cleon.portfolio/manifest.json"));

function load({ locale = "en", patched = [] } = {}) {
  let def;
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {} });
  const win = {
    URL, URLSearchParams, Intl, console,
    document: { getElementById: node, createElement: node, body: node() },
    host: {
      widget: (d) => ((def = d), { invalidate() {} }),
      hash: (t) => createHash("sha256").update(String(t)).digest("hex"),
      config: { patch: async (p) => void patched.push(p) },
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh",
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../packages/cleon.portfolio/book.js"), win);
  vm.runInContext(read("../../packages/cleon.portfolio/main.js"), win);
  return { def, run: (code) => vm.runInContext(code, win) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${what}: ${a} ≠ ${b}`);

const HOLDINGS = [
  { symbol: "fpt", source: "vn", qty: 100, cost: 95000 },
  { symbol: "BTC-USD", source: "yahoo", qty: 0.01, cost: 60000, name: "Bitcoin" },
  { symbol: "SJ9999", source: "gold", qty: 2, cost: 120000000 },
  { symbol: "NOPE", source: "vn", qty: 10, cost: 1000 },
  { symbol: "VNM", source: "vn", qty: 0 },
];

/** The network the load sees: DNSE's bars, Yahoo's meta, vang.today's list; what it was asked. */
function network() {
  const asked = [];
  const yahoo = { "BTC-USD": { regularMarketPrice: 90000, previousClose: 88000, currency: "USD" }, "USDVND=X": { regularMarketPrice: 26000, currency: "VND" } };
  const fetchJson = async (url) => {
    asked.push(url);
    if (url.startsWith("https://www.vang.today/")) return { success: true, prices: { SJ9999: { name: "SJC 9999", buy: 150000000, sell: 152000000, change_buy: 1000000, currency: "VND" } } };
    const sym = decodeURIComponent(url.split("/chart/")[1].split("?")[0]);
    if (yahoo[sym]) return { chart: { result: [{ meta: yahoo[sym] }] } };
    return { chart: { result: null, error: { description: "No data found, symbol may be delisted" } } };
  };
  const fetch = async (url) => {
    asked.push(url);
    if (url.includes("symbol=FPT")) return { status: 200, text: JSON.stringify({ t: [1, 2, 3], c: [100, 98, 105] }) };
    return { status: 400, text: "invalid symbol" };
  };
  return { fetch, fetchJson, asked };
}

test("portfolio: the manifest reaches the three price sources only; its transactions are a table", () => {
  assert.deepEqual(manifest.permissions.net, ["query1.finance.yahoo.com", "services.entrade.com.vn", "www.vang.today"]);
  const txns = manifest.state.txns;
  assert.equal(txns.shape, "table");
  assert.deepEqual(Object.keys(txns.fields), ["date", "side", "source", "symbol", "qty", "cost", "fee", "price", "name"]);
  // Every field an item of the old option had is a field of the table, so each moves whole.
  for (const k of Object.keys(manifest.config.holdings.item)) assert.ok(k in txns.fields, k);
  assert.equal(manifest.config.holdings.deprecated, true);
  assert.deepEqual(manifest.config.holdings.default, []);
});

test("portfolio: the old option's transactions move into the table once, with ids from what they are", async () => {
  const patched = [];
  const { run } = load({ patched });
  const list = [
    { symbol: "fpt", source: "vn", qty: 100, cost: 95000, date: "2026-01-02" },
    { symbol: "Sổ VCB", source: "manual", qty: 1, price: 103e6 },
    { symbol: "FPT", source: "vn", side: "sell", qty: 50, cost: 120000, date: "2026-03-01" },
    { symbol: "", qty: 3 },
  ];
  const put = [];
  const fields = manifest.state.txns.fields;
  const state = { txns: { value: {}, fields, put: async (rows) => void put.push(...rows) } };
  await run("migrateHoldings")({ holdings: list }, state);
  assert.equal(put.length, 3);
  assert.deepEqual(plain(put.map(({ id, ...r }) => r)), [
    { source: "vn", symbol: "FPT", qty: 100, cost: 95000, date: "2026-01-02" },
    { source: "manual", symbol: "Sổ VCB", qty: 1, price: 103e6 },
    { side: "sell", source: "vn", symbol: "FPT", qty: 50, cost: 120000, date: "2026-03-01" },
  ].map((r) => Object.fromEntries(Object.keys(fields).filter((k) => k in r).map((k) => [k, r[k]]))));
  assert.ok(put.every((r) => /^m[0-9a-f]{16}$/.test(r.id)));
  assert.deepEqual(patched, [{ holdings: [] }]);
  // A second page that finds them there puts none again.
  state.txns.value = Object.fromEntries(put.map(({ id, ...r }) => [id, r]));
  const again = put.length;
  await run("migrateHoldings")({ holdings: list }, state);
  assert.equal(put.length, again);
  // The rows read back as the transactions the sums count.
  const cfg = plain(run("bookCfg")({ currency: "VND" }, state));
  assert.equal(cfg.holdings.length, 3);
  assert.equal(plain(run("PortfolioBook.positions")(cfg.holdings))[0].qty, 50);
});

test("portfolio: a load: each market's price, a symbol that is none, no request for a holding of 0, the dollar's rate", async () => {
  const { run } = load();
  const net = network();
  const data = plain(await run("load")({ config: { holdings: HOLDINGS }, ...net }));
  assert.deepEqual(Object.keys(data.quotes).sort(), ["gold:SJ9999", "vn:FPT", "vn:NOPE", "yahoo:BTC-USD"]);
  assert.deepEqual(data.quotes["vn:FPT"], { price: 105000, prev: 98000, currency: "VND" });
  assert.deepEqual(data.quotes["yahoo:BTC-USD"], { price: 90000, prev: 88000, currency: "USD" });
  assert.deepEqual(data.quotes["gold:SJ9999"], { price: 150000000, prev: 149000000, currency: "VND", name: "SJC 9999" });
  assert.equal(data.quotes["vn:NOPE"].error, "Symbol not found");
  assert.deepEqual(data.fx, { VND: 1, USD: 26000 });
  assert.ok(!net.asked.some((u) => u.includes("VNM")), "VNM has no quantity");
});

test("portfolio: the sums in đồng: value, cost, gain, today, shares; the one without a price apart", async () => {
  const { run } = load();
  const data = await run("load")({ config: { holdings: HOLDINGS }, ...network() });
  const s = plain(run("sums")(data, { holdings: HOLDINGS }));
  // FPT 10.5M, Bitcoin 900 USD = 23.4M, gold 300M.
  near(s.total, 10_500_000 + 23_400_000 + 300_000_000, "total");
  near(s.cost, 9_500_000 + 600 * 26000 + 240_000_000, "cost");
  near(s.gain, s.total - s.cost, "gain");
  near(s.day, 700_000 + 20 * 26000 + 2_000_000, "today");
  // Largest first, the one in error last.
  assert.deepEqual(s.rows.map((r) => r.symbol), ["SJ9999", "BTC-USD", "FPT", "NOPE"]);
  assert.equal(s.rows[3].error, "Symbol not found");
  near(s.rows.slice(0, 3).reduce((a, r) => a + r.share, 0), 1, "shares");
  near(s.rows[2].gainPct, ((105000 - 95000) / 95000) * 100, "FPT gain %");
  assert.equal(s.rows[1].name, "Bitcoin");
  assert.equal(s.rows[0].name, "SJC 9999");
});

test("portfolio: in dollars; without a cost the value counts as its cost; another order", async () => {
  const { run } = load();
  const holdings = [{ symbol: "FPT", source: "vn", qty: 100 }, { symbol: "BTC-USD", source: "yahoo", qty: 0.01, cost: 60000 }];
  const data = await run("load")({ config: { holdings, currency: "USD" }, ...network() });
  const s = plain(run("sums")(data, { holdings, currency: "USD", sort: "gain" }));
  assert.equal(s.show, "USD");
  near(s.total, 10_500_000 / 26000 + 900, "total in USD");
  near(s.gain, 300, "only Bitcoin gains");
  assert.equal(s.rows[0].symbol, "BTC-USD");
  assert.equal(s.rows[1].gainPct, null);
});

test("portfolio: money in words, short and long, in Vietnamese", () => {
  const { run } = load({ locale: "vi" });
  const money = run("money");
  assert.equal(money(333_900_000, "VND"), "333.900.000 ₫");
  assert.equal(money(333_900_000, "VND", { short: true }), "333,9 tr");
  assert.equal(money(1_250_000_000, "VND", { short: true }), "1,25 tỷ");
  assert.equal(run("pct")(12.345), "+12,3%");
  assert.equal(run("pct")(-0.5), "−0,5%");
  assert.equal(run("signed")(-2_000_000, "VND", { short: true }), "−2 tr");
});

test("portfolio: the glance: the gain in %, the amounts only when they are not private", async () => {
  const { run } = load();
  const data = await run("load")({ config: { holdings: HOLDINGS }, ...network() });
  const open = plain(run("glanceOf")(data, { holdings: HOLDINGS }));
  const s = run("sums")(data, { holdings: HOLDINGS });
  assert.equal(open.text, `+${Math.round(s.gainPct)}`);
  assert.match(open.sub, /M ₫/);
  const priv = plain(run("glanceOf")(data, { holdings: HOLDINGS, private: true }));
  assert.doesNotMatch(priv.sub, /₫/);
  assert.match(priv.sub, /^Gain \+/);
  assert.equal(run("glanceOf")(data, { holdings: [] }), null);
});

// ---- Coins, typed-in prices, the day's prices written down ----

test("portfolio: a coin is Yahoo's <coin>-USD; an Other holding counts at its typed-in price, with no load", async () => {
  const { run } = load();
  const net = network();
  const holdings = [
    { symbol: "btc", source: "crypto", qty: 0.01, cost: 60000 },
    { symbol: "Đất", source: "manual", qty: 1, cost: 1_000_000_000, price: 1_200_000_000 },
    { symbol: "SỔ", source: "manual", qty: 2, cost: 50_000_000 },
  ];
  const data = await run("load")({ config: { holdings }, ...net });
  assert.ok(net.asked.some((u) => u.includes("/chart/BTC-USD?")), "BTC asked as BTC-USD");
  assert.ok(!net.asked.some((u) => /%C4%90|Đ|S%E1%BB%94/.test(u)), "nothing asked for a typed-in price");
  const s = plain(run("sums")(data, { holdings }));
  const land = s.rows.find((r) => r.source === "manual" && r.qty === 1);
  near(land.value, 1_200_000_000, "land at its price");
  near(land.gain, 200_000_000, "land's gain");
  assert.equal(land.dayPct, 0);
  const book = s.rows.find((r) => r.qty === 2);
  near(book.value, 100_000_000, "no price: at its cost");
  assert.equal(plain(run("holdingsOf")({ holdings }).map(run("keyOf"))).join(), "crypto:BTC-USD,manual:ĐẤT,manual:SỔ");
});

test("portfolio: the day's prices written down in đồng, with the dollar's rate", async () => {
  const { run } = load();
  const holdings = [...HOLDINGS, { symbol: "X", source: "manual", qty: 1, price: 5_000_000 }];
  const data = await run("load")({ config: { holdings }, ...network() });
  const day = plain(run("pricesOf")(data, { holdings }));
  assert.deepEqual(day, { p: { "vn:FPT": 105000, "yahoo:BTC-USD": 90000 * 26000, "gold:SJ9999": 150000000, "manual:X": 5_000_000 }, u: 26000 });
  assert.equal(run("pricesOf")({ quotes: [], fx: { VND: 1 } }, { holdings: [] }), null);
});

// ---- History (history.js) ----

function history() {
  const win = { Intl, Date, Math, Number, Map, Set, Object, Array, String, JSON };
  vm.createContext(win);
  vm.runInContext(`${read("../../packages/cleon.portfolio/book.js")}\n${read("../../packages/cleon.portfolio/history.js")}\nthis.H = PortfolioHistory;`, win);
  return win.H;
}

test("history: closes from Yahoo and DNSE by day; carried forward over days without one", () => {
  const H = history();
  // Yahoo: a Vietnamese-hours exchange offset puts 17:00 UTC on the next day.
  const y = H.yahooSeries({ chart: { result: [{ meta: { currency: "usd", gmtoffset: 25200 }, timestamp: [Date.UTC(2026, 10, 2, 17) / 1000, Date.UTC(2026, 10, 3, 17) / 1000], indicators: { quote: [{ close: [10, null] }] } }] } });
  assert.equal(y.currency, "USD");
  assert.deepEqual([...y.closes], [["2026-11-03", 10]]);
  const d = H.dnseSeries({ t: [Date.UTC(2026, 10, 2) / 1000, Date.UTC(2026, 10, 4) / 1000], c: [100, 101.5] });
  assert.deepEqual([...d.closes], [["2026-11-02", 100000], ["2026-11-04", 101500]]);
  const days = H.span("2026-11-01", "2026-11-05");
  assert.deepEqual(days, ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);
  assert.deepEqual(H.carry(d.closes, days), [null, 100000, 100000, 101500, 101500]);
  // In đồng at each day's rate, today's rate before the first one.
  const vnd = H.inVnd({ currency: "USD", closes: new Map([["2026-11-01", 2], ["2026-11-03", 3]]) }, new Map([["2026-11-02", 25000]]), 26000);
  assert.deepEqual([...vnd], [["2026-11-01", 52000], ["2026-11-03", 75000]]);
});

test("history: fetched closes first, then the prices written down, today's live price over both", () => {
  const H = history();
  const m = H.mergePrices({
    fetched: { "vn:FPT": new Map([["2026-11-02", 100]]) },
    recorded: { "2026-11-01": { p: { "vn:FPT": 90, "gold:SJ9999": 1000 } }, "2026-11-02": { p: { "vn:FPT": 95 } }, bad: { p: { "vn:FPT": 1 } } },
    live: { "vn:FPT": 110, "gold:SJ9999": 1200 },
    today: "2026-11-03",
  });
  assert.deepEqual([...m["vn:FPT"]].sort(), [["2026-11-01", 90], ["2026-11-02", 100], ["2026-11-03", 110]]);
  assert.deepEqual([...m["gold:SJ9999"]].sort(), [["2026-11-01", 1000], ["2026-11-03", 1200]]);
});

test("history: each day's value and cost; a buy or a sale moves the value, not the day's change", () => {
  const H = history();
  const days = H.span("2026-11-01", "2026-11-05");
  const prices = {
    a: new Map([["2026-11-01", 10], ["2026-11-02", 11], ["2026-11-04", 12], ["2026-11-05", 13]]),
    b: new Map([["2026-11-03", 100]]),
  };
  const txns = [
    { key: "a", side: "buy", qty: 10, cost: 9, fee: 0, date: null },
    { key: "b", side: "buy", qty: 1, cost: 80, fee: 0, date: "2026-11-03" },
    // Half of a sold on the 5th at 13, its fee 1: realized 5 × (13 − 9) − 1 = 19.
    { key: "a", side: "sell", qty: 5, cost: 13, fee: 1, date: "2026-11-05" },
  ];
  const tl = plain(H.timeline({ txns, prices, days }));
  assert.deepEqual(tl.map((d) => d.value), [100, 110, 210, 220, 165]);
  assert.deepEqual(tl.map((d) => d.cost), [90, 90, 170, 170, 125]);
  assert.deepEqual(tl.map((d) => d.change), [0, 10, 0, 10, 10]);
  assert.deepEqual(tl.map((d) => d.realized), [0, 0, 0, 0, 19]);
  assert.equal(tl[4].gain, 165 - 125 + 19);
  near(tl[1].changePct, 10, "day 2 %");
  near(tl[3].changePct, (10 / 210) * 100, "day 4 % on what was held");
  assert.equal(tl[1].rows[1].held, false);
  assert.equal(tl[2].rows[1].held, true);
  assert.equal(tl[2].rows[1].moved, true);
  assert.equal(tl[4].rows[0].qty, 5);
  // Before its first price a holding counts at that price: no jump the market did not make.
  const early = plain(H.timeline({ txns: [{ key: "b", side: "buy", qty: 1, cost: 80, fee: 0, date: null }], prices, days }));
  assert.deepEqual(early.map((d) => d.value), [100, 100, 100, 100, 100]);
  assert.deepEqual(early.map((d) => d.change), [0, 0, 0, 0, 0]);
  // With no price at all, at what it cost.
  assert.deepEqual(plain(H.timeline({ txns: [{ key: "z", side: "buy", qty: 2, cost: 5, fee: 0, date: null }], prices, days })).map((d) => d.value), [10, 10, 10, 10, 10]);
});

test("history: vang.today's history by day, and a series as % from its first day", () => {
  const H = history();
  const g = H.goldSeries({ history: [{ date: "2026-11-02", prices: { SJ9999: { buy: 130e6, sell: 133e6 } } }, { date: "2026-11-01", prices: { SJ9999: { buy: 0, sell: 132e6 } } }, { date: "bad", prices: { SJ9999: { buy: 1 } } }] }, "SJ9999");
  assert.deepEqual([...g.closes].sort(), [["2026-11-01", 132e6], ["2026-11-02", 130e6]]);
  const days = H.span("2026-10-31", "2026-11-03");
  assert.deepEqual(plain(H.indexed(new Map([["2026-11-01", 100], ["2026-11-03", 110]]), days)).map((v) => (v == null ? null : Math.round(v * 10) / 10)), [null, 0, 0, 10]);
});

// ---- The book (book.js) ----

test("book: buys at the average cost, a sale realizes what it fetched above it, dividends and shares given", () => {
  const { run } = load();
  const list = [
    { symbol: "FPT", source: "vn", qty: 100, cost: 100, fee: 50, date: "2026-01-02" },
    { symbol: "FPT", source: "vn", qty: 100, cost: 120, date: "2026-02-01" },
    { symbol: "FPT", source: "vn", side: "sell", qty: 50, cost: 150, fee: 25, date: "2026-03-01" },
    { symbol: "FPT", source: "vn", side: "dividend", qty: 150, cost: 2, date: "2026-04-01" },
    { symbol: "FPT", source: "vn", side: "bonus", qty: 15, date: "2026-05-01" },
    // Listed out of order: counted by its date.
    { symbol: "btc", source: "crypto", qty: 1, cost: 50000, date: "2025-12-01", name: "Bitcoin" },
    { symbol: "BTC", source: "crypto", side: "sell", qty: 1, cost: 40000 },
    { symbol: "", qty: 5 },
  ];
  const [fpt, btc] = plain(run("PortfolioBook.positions")(list));
  // (100 × 100 + 50 + 100 × 120) / 200 = 110.25 each; 50 sold at 150 less 25: 50 × (150 − 110.25) − 25.
  assert.equal(fpt.qty, 165);
  near(fpt.basis, 150 * 110.25, "basis after the sale, shares given at nothing");
  near(fpt.realized, 50 * (150 - 110.25) - 25 + 300, "the sale and the dividend");
  assert.equal(fpt.dividends, 300);
  assert.equal(fpt.fees, 75);
  // The sale without a date comes first, before the buy: nothing to sell then.
  assert.equal(btc.key, "crypto:BTC-USD");
  assert.equal(btc.qty, 1);
  assert.equal(btc.realized, 0);
  assert.equal(btc.name, "Bitcoin");
});

test("portfolio: the sums split what is not yet realized from what was; one all sold is apart", async () => {
  const { run } = load();
  const holdings = [
    { symbol: "FPT", source: "vn", qty: 100, cost: 95000 },
    { symbol: "FPT", source: "vn", qty: 100, cost: 115000, date: "2026-02-01" },
    { symbol: "FPT", source: "vn", side: "sell", qty: 50, cost: 120000, date: "2026-03-01" },
    { symbol: "SJ9999", source: "gold", qty: 1, cost: 120000000 },
    { symbol: "SJ9999", source: "gold", side: "sell", qty: 1, cost: 160000000, date: "2026-04-01" },
  ];
  const net = network();
  const data = await run("load")({ config: { holdings }, ...net });
  assert.ok(!net.asked.some((u) => u.includes("vang.today")), "nothing loaded for gold all sold");
  const s = plain(run("sums")(data, { holdings }));
  assert.equal(s.rows.length, 1);
  assert.equal(s.rows[0].qty, 150);
  near(s.rows[0].avg, 105000, "average cost");
  near(s.cost, 150 * 105000, "cost of what is held");
  near(s.unrealized, 150 * (105000 - 105000) + 0, "at 105 000 now, nothing yet");
  near(s.realized, 50 * (120000 - 105000) + 40_000_000, "FPT's sale and the gold");
  assert.equal(s.closed.length, 1);
  assert.equal(s.closed[0].key, "gold:SJ9999");
  near(s.gain, s.unrealized + s.realized, "gain");
  near(s.gainPct, (s.gain / (200 * 105000 + 120_000_000)) * 100, "on all that was put in");
});

// ---- The command ----

test("command: dt: buy, sell, dividend; numbers the Vietnamese and the English way; the market guessed", () => {
  const { run } = load({ locale: "vi" });
  const parse = (text, cfg) => plain(run("parseCommand")(text, cfg));
  const today = run("todayKey")();
  assert.deepEqual(parse("mua 100 FPT 95k"), { symbol: "FPT", source: "vn", qty: 100, cost: 95000, date: today });
  assert.deepEqual(parse("bán 0,5 eth 3.200 phí 2 15/11/2026"), { symbol: "ETH", source: "crypto", qty: 0.5, side: "sell", cost: 3200, fee: 2, date: "2026-11-15" });
  assert.deepEqual(parse("cổ tức 200 VNM 1.500"), { symbol: "VNM", source: "vn", qty: 200, side: "dividend", cost: 1500, date: today });
  assert.deepEqual(parse("1 SJ9999 132tr"), { symbol: "SJ9999", source: "gold", qty: 1, cost: 132e6, date: today });
  assert.deepEqual(parse("buy 5 AAPL 190.5"), { symbol: "AAPL", source: "vn", qty: 5, cost: 190.5, date: today }, "a 4-letter symbol not held is VN's");
  assert.deepEqual(parse("buy 5 AAPL 190.5", { holdings: [{ symbol: "AAPL", source: "yahoo", qty: 1 }] }).source, "yahoo", "held: its market");
  assert.equal(parse("mua 2 us VOO 500").source, "yahoo");
  assert.deepEqual(parse("mua 1 khác Sổ 100tr"), { symbol: "Sổ", source: "manual", qty: 1, cost: 1e8, date: today, price: 1e8 });
  assert.equal(parse("mua 1,2tr FPT").qty, 1_200_000);
  assert.ok(parse("FPT").error, "no quantity");
  assert.ok(parse("100").error, "no symbol");
});

// ---- Alerts ----

test("alerts: a price above or below, the day's drop, each once a day", async () => {
  const { run } = load({ locale: "vi" });
  const holdings = [{ symbol: "FPT", source: "vn", qty: 100, cost: 95000 }];
  const data = await run("load")({ config: { holdings }, ...network() });
  const cfg = { holdings, alerts: [{ key: "vn:FPT", above: 100000 }, { key: "vn:FPT", below: 90000 }], dropAlert: 5 };
  const due = plain(run("alertsOf")(data, cfg));
  assert.equal(due.length, 1);
  assert.match(due[0].title, /FPT đang ở 105\.000, trên 100\.000/);
  assert.deepEqual(plain(run("alertsOf")(data, cfg, { [due[0].id]: 1 })), [], "said today already");
  // FPT from 98 000 to 90 000: down 8% today.
  data.quotes["vn:FPT"] = { price: 90000, prev: 98000, currency: "VND" };
  const drop = plain(run("alertsOf")(data, cfg));
  assert.deepEqual(drop.map((a) => a.id.split("|").slice(1).join("|")), ["vn:FPT|below|90000", "drop"]);
  assert.match(drop[1].title, /giảm 8,2%/);
});

test("history: the range's report chains the days' % and names the best and worst day", () => {
  const H = history();
  const tl = [
    { day: "2026-11-01", value: 100, change: 0, changePct: 0 },
    { day: "2026-11-02", value: 110, change: 10, changePct: 10 },
    { day: "2026-11-03", value: 99, change: -11, changePct: -10 },
    { day: "2026-11-04", value: 199, change: 0, changePct: 0 },
  ];
  const s = plain(H.summary(tl));
  near(s.returnPct, -1, "1.1 × 0.9 − 1");
  assert.equal(s.net, 99);
  assert.equal(s.market, -1);
  assert.equal(s.best.day, "2026-11-02");
  assert.equal(s.worst.day, "2026-11-03");
  assert.deepEqual([s.up, s.down], [1, 1]);
  assert.equal(H.summary([]), null);
});

test("history: ranges and Yahoo's range that covers them", () => {
  const H = history();
  assert.equal(H.rangeStart("1M", "2026-11-28"), "2026-10-29");
  assert.equal(H.rangeStart("YTD", "2026-11-28"), "2026-01-01");
  assert.equal(H.rangeStart("ALL", "2026-11-28", "2025-03-01"), "2025-03-01");
  assert.equal(H.rangeStart("ALL", "2026-11-28", "2010-01-01"), "2021-11-29");
  assert.equal(H.rangeStart("ALL", "2026-11-28", null), "2026-10-29");
  assert.equal(H.yahooRange("2026-10-29", "2026-11-28"), "3mo");
  assert.equal(H.yahooRange("2025-11-28", "2026-11-28"), "2y");
  assert.equal(H.dayOf(Date.UTC(2026, 10, 27, 18), "Asia/Ho_Chi_Minh"), "2026-11-28");
});
