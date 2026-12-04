// node --test test/sdk/glyx.bank-rates.test.mjs
// Bank exchange rates (plugins/glyx.bank-rates): reading Vietcombank's XML, its time in Vietnam,
// the change since the day before, the formatting and the glance. The page runs in a bare VM with
// a host that records what it is asked, as test/sdk/plugins.test.mjs does. The fixture is the
// bank's real list of 2026-11-09 (test/sdk/fixtures/glyx.bank-rates/vietcombank.xml).
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const FEED = read("fixtures/glyx.bank-rates/vietcombank.xml");

/** An element that takes whatever the page does to it. */
function node() {
  const n = {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [],
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append() {}, prepend() {}, replaceChildren() {}, remove() {}, after() {},
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {},
  };
  return n;
}

/** The plugin's page, loaded: its widget definition and a way to reach its functions. */
function load(files, { locale = "en" } = {}) {
  let def;
  const win = {
    URL, Intl, console,
    document: {
      getElementById: node, querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), { state: {}, data: null }),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh", size: {}, mode: "card",
      setStatus() {}, setPresence() {}, fit() {},
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, run };
}

const FILES = ["../../plugins/glyx.bank-rates/main.js"];
const answer = (status, text) => async () => ({ status, text });

test("bank rates: the bank's list: every currency's three rates, a rate it does not quote, its time in Vietnam", () => {
  const { run } = load(FILES);
  const feed = run("parseFeed")(FEED);
  assert.equal(Object.keys(feed.rates).length, 20);
  assert.deepEqual({ ...feed.rates.USD }, { name: "Us Dollar", cash: 25320, transfer: 25350, sell: 25730 });
  assert.deepEqual({ ...feed.rates.JPY }, { name: "Yen", cash: 155.32, transfer: 156.89, sell: 166.02 });
  // "-": no cash rate for the krone.
  assert.equal(feed.rates.DKK.cash, null);
  assert.equal(feed.rates.DKK.transfer, 3740.82);
  // 11:16:35 AM in Hà Nội is 04:16:35 UTC.
  assert.equal(feed.at, Date.UTC(2026, 10, 9, 4, 16, 35));
});

test("bank rates: the bank's time: AM and PM, midnight and noon, a 24-hour clock, nonsense", () => {
  const { run } = load(FILES);
  const vnTime = run("vnTime");
  assert.equal(vnTime("11/9/2026 12:05:00 AM"), Date.UTC(2026, 10, 8, 17, 5, 0));
  assert.equal(vnTime("11/9/2026 12:30:00 PM"), Date.UTC(2026, 10, 9, 5, 30, 0));
  assert.equal(vnTime("1/2/2027 3:07:09 pm"), Date.UTC(2027, 0, 2, 8, 7, 9));
  assert.equal(vnTime("11/9/2026 23:10"), Date.UTC(2026, 10, 9, 16, 10, 0));
  for (const bad of ["", null, "2026-11-09T11:16:35", "yesterday", "13/45/2026"]) assert.equal(vnTime(bad), null, String(bad));
  assert.equal(run("vnDay")(Date.UTC(2026, 10, 8, 17, 5)), "2026-11-09");
});

test("bank rates: what is not the list is refused; a list without its time is shown as of now", async () => {
  const { run } = load(FILES);
  const parse = run("parseFeed");
  for (const bad of ["", "<html><body>Service Unavailable</body></html>", "<ExrateList></ExrateList>", '<Exrate CurrencyCode="US" Buy="1" />', '<Exrate CurrencyCode="USD" Buy="-" Transfer="-" Sell="-" />']) {
    assert.throws(() => parse(bad), /Vietcombank sent no rates/);
  }
  const loadFn = run("load");
  await assert.rejects(loadFn({ fetch: answer(503, ""), prev: null }), /HTTP 503/);
  const before = Date.now();
  const data = await loadFn({ fetch: answer(200, '<Exrate CurrencyCode="usd" CurrencyName="US &amp; DOLLAR " Buy="1,000.5" Transfer="x" Sell="1,100" />'), prev: null });
  assert.ok(data.at >= before);
  assert.deepEqual({ ...data.rates.USD }, { name: "Us & Dollar", cash: 1000.5, transfer: null, sell: 1100 });
  // A list of a thousand currencies still reads.
  const huge = Array.from({ length: 1000 }, (_, i) => `<Exrate CurrencyCode="${String.fromCharCode(65 + (i % 26), 65 + ((i / 26) % 26 | 0), 65 + ((i / 676) | 0))}" Buy="1" Transfer="2" Sell="3" />`).join("\n");
  assert.equal(Object.keys(parse(huge).rates).length, 1000);
});

test("bank rates: the change goes against the last list of an earlier day, carried from load to load", async () => {
  const { run } = load(FILES);
  const loadFn = run("load");
  const today = await loadFn({ fetch: answer(200, FEED), prev: null });
  assert.equal(today.day, "2026-11-09");
  assert.equal(today.base, null);
  // Yesterday's list, as the host kept it: it becomes the base.
  const yesterday = { at: Date.UTC(2026, 10, 8, 9), day: "2026-11-08", rates: { USD: { name: "Us Dollar", cash: 25300, transfer: 25330, sell: 25710 }, JPY: { cash: 155, transfer: 157, sell: 166.37 } }, base: null };
  const next = await loadFn({ fetch: answer(200, FEED), prev: yesterday });
  assert.deepEqual(JSON.parse(JSON.stringify(next.base)), { day: "2026-11-08", rates: { USD: { cash: 25300, transfer: 25330, sell: 25710 }, JPY: { cash: 155, transfer: 157, sell: 166.37 } } });
  const delta = run("deltaOf");
  assert.equal(delta(next, "USD", "sell"), 20);
  assert.equal(delta(next, "JPY", "sell"), -0.35);
  assert.equal(delta(next, "EUR", "sell"), 0);
  // A later load the same day keeps that base.
  const later = await loadFn({ fetch: answer(200, FEED), prev: next });
  assert.deepEqual(later.base, next.base);
  const change = run("change");
  assert.deepEqual([change(20), change(-0.35), change(1234), change(0), change(2.5)], ["+20", "−0.35", "+1,234", "", "+2.5"]);
  assert.equal(load(FILES, { locale: "vi" }).run("change")(-0.35), "−0,35");
});

test("bank rates: the rates as shown, the currencies listed, the glance", async () => {
  const { run, def } = load(FILES);
  const rate = run("rate");
  assert.deepEqual([rate(25730), rate(166.02), rate(19.6), rate(null)], ["25,730", "166.02", "19.60", "–"]);
  const data = await run("load")({ fetch: answer(200, FEED), prev: { day: "2026-11-08", at: 0, rates: { USD: { sell: 25710, transfer: 25350, cash: 25320 } } } });
  const listed = run("listed");
  assert.deepEqual(listed(data, { main: "USD", currencies: ["EUR", "USD", "XYZ", "JPY"] }), ["EUR", "JPY"]);
  assert.deepEqual(listed(data, { main: "USD", currencies: ["USD"] }), ["USD"]);
  assert.equal(listed(data, { main: "USD", currencies: [] }).length, 19);
  // USD sell in thousands, up since yesterday.
  const g = def.glance({ data, config: { main: "USD", rate: "sell" } });
  assert.equal(g.text, "25.7");
  assert.equal(g.trend, "up");
  assert.equal(g.sub, "USD Sell 25,730 ₫\n+20 since 11/8");
  // Transfer, no change known for it: no arrow.
  const t = def.glance({ data, config: { main: "USD", rate: "transfer" } });
  assert.deepEqual([t.text, t.trend], ["25.4", undefined]);
  assert.equal(def.glance({ data, config: { main: "JPY" } }).text, "166");
  assert.equal(def.glance({ data, config: { main: "KRW" } }).text, "19.6");
  assert.equal(def.glance({ data, config: { main: "THB" } }).text, "778");
  // A cash rate the bank does not quote: its sell rate.
  assert.equal(def.glance({ data, config: { main: "DKK", rate: "cash" } }).text, "3.9");
  assert.equal(def.glance({ data, config: { main: "XYZ" } }), null);
  assert.equal(def.glance({ data: null, config: {} }), null);
  const vi = load(FILES, { locale: "vi" });
  const gv = vi.def.glance({ data, config: { main: "USD" } });
  assert.equal(gv.text, "25,7");
  assert.equal(gv.sub, "USD Bán 25.730 ₫\n+20 so với 8/11");
});

test("bank rates: the card draws a main currency the bank lists or not, without throwing", async () => {
  const { def, run } = load(FILES);
  const data = await run("load")({ fetch: answer(200, FEED), prev: null });
  for (const config of [{}, { main: "EUR", rate: "cash", currencies: ["USD", "JPY"] }, { main: "XYZ" }, { main: "DKK", rate: "cash" }]) {
    def.render({ data, config, changed: ["data"] });
  }
  def.render({ data: null, config: {}, changed: ["init"] });
});
