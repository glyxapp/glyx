// node --test test/sdk/glyx.datalink.test.mjs
// Data link (plugins/glyx.datalink): paths into JSON, CSV with quotes and other separators, cells
// and columns, numbers written the Vietnamese and the English way, what is picked for the number,
// chart and list, the load, and the glance.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../plugins/glyx.datalink/manifest.json"));

function load({ locale = "en" } = {}) {
  let def;
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {} });
  const win = {
    URL, Intl, console,
    document: { getElementById: node, createElement: node, createElementNS: node },
    host: {
      widget: (d) => ((def = d), {}),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh",
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.datalink/main.js"), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, run };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

const SHEET = `Ngày,Doanh thu,Đơn
2026-11-24,"12.500.000",31
2026-11-25,"9.800.000",22
2026-11-26,"14.200.000",40
`;

test("data link: the manifest reaches only the user's link (and Google's CDN for a Sheet)", () => {
  assert.deepEqual(manifest.permissions.net, ["$config.url", "*.googleusercontent.com"]);
  assert.equal(manifest.config.url.type, "url");
  assert.equal(manifest.config.token.type, "secret");
});

test("data link: paths into JSON: dots, indexes, quoted keys, from the end, $", () => {
  const { run } = load();
  const at = run("at");
  const doc = { data: { total: 42, items: [{ price: 1 }, { price: 2 }], "US Dollar": 25000 } };
  assert.equal(at(doc, "data.total"), 42);
  assert.equal(at(doc, "$.data.items[1].price"), 2);
  assert.equal(at(doc, "data.items.-1.price"), 2);
  assert.equal(at(doc, "data['US Dollar']"), 25000);
  assert.equal(at(doc, "data.nothing.here"), undefined);
  assert.equal(at([5, 6], "[0]"), 5);
});

test("data link: CSV: quotes, doubled quotes, line breaks inside, ; and tabs, a BOM", () => {
  const { run } = load();
  const csv = run("parseCsv");
  assert.deepEqual(plain(csv('a,b\n"x, y","say ""hi"""\n')), [["a", "b"], ["x, y", 'say "hi"']]);
  assert.deepEqual(plain(csv('a;b\r\n1;"two\nlines"\r\n')), [["a", "b"], ["1", "two\nlines"]]);
  assert.deepEqual(plain(csv("﻿a\tb\n1\t2")), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(plain(csv("a,b\n\n,\n1,2\n")), [["a", "b"], ["1", "2"]]);
});

test("data link: numbers written every way; text is not one", () => {
  const { run } = load();
  const n = run("numberOf");
  assert.equal(n("12.500.000"), 12500000);
  assert.equal(n("1,234,567.8"), 1234567.8);
  assert.equal(n("1.234.567,8"), 1234567.8);
  assert.equal(n("1,234"), 1234);
  assert.equal(n("3,5"), 3.5);
  assert.equal(n("730.000"), 730000);
  assert.equal(n("0.125"), 0.125);
  assert.equal(n("3.5"), 3.5);
  assert.equal(n("12%"), 12);
  assert.equal(n("$9.99"), 9.99);
  assert.equal(n("2 450 ₫"), 2450);
  assert.equal(n("-7"), -7);
  assert.equal(n(42), 42);
  for (const bad of ["", "abc", null, true, "12abc34", NaN]) assert.equal(n(bad), null, String(bad));
});

test("data link: a sheet: a column's last value with its chart, a cell, the rows newest first", () => {
  const { run } = load();
  const parsed = run("parseBody")(SHEET, "text/csv", "auto");
  assert.equal(parsed.kind, "csv");
  const pick = (cfg) => plain(run("pick")(parsed, cfg));
  const col = pick({ value: "doanh thu" });
  assert.equal(col.value, "14.200.000");
  assert.deepEqual(col.series, [12500000, 9800000, 14200000]);
  assert.equal(pick({ value: "C3" }).value, "22");
  assert.equal(pick({ value: "B" }).value, "14.200.000");
  const list = pick({ items: "rows", itemTitle: "Ngày", itemValue: "Đơn" });
  assert.deepEqual(list.rows, [["2026-11-26", "40"], ["2026-11-25", "22"], ["2026-11-24", "31"]]);
  assert.equal(list.count, 3);
  // A sheet that adds rows at the top.
  const top = run("parseBody")("d,v\n3,30\n2,20\n1,10\n", "", "csv");
  const t = plain(run("pick")(top, { value: "v", newest: "first", items: "rows" }));
  assert.equal(t.value, "30");
  assert.deepEqual(t.series, [10, 20, 30]);
  assert.deepEqual(t.rows[0], ["3", "30"]);
});

test("data link: JSON: the number at a path, a list of objects or an object's keys", () => {
  const { run } = load();
  const parsed = run("parseBody")('{"shop":{"today":1520000,"orders":[{"name":"A","qty":3},{"name":"B","qty":5}],"stock":{"tea":4,"coffee":9}}}', "application/json", "auto");
  const pick = (cfg) => plain(run("pick")(parsed, cfg));
  assert.equal(pick({ value: "shop.today" }).value, 1520000);
  const orders = pick({ items: "shop.orders", itemTitle: "name", itemValue: "qty" });
  assert.deepEqual(orders.rows, [["A", 3], ["B", 5]]);
  assert.deepEqual(orders.series, [3, 5]);
  // With a main number, the list is not drawn as its chart.
  assert.deepEqual(pick({ value: "shop.today", items: "shop.orders", itemValue: "qty" }).series, []);
  assert.deepEqual(pick({ items: "shop.orders" }).rows, [["A", 3], ["B", 5]]);
  assert.deepEqual(pick({ items: "shop.stock" }).rows, [["tea", 4], ["coffee", 9]]);
});

test("data link: what is neither JSON nor CSV is refused; JSON asked for and broken too", () => {
  const { run } = load();
  assert.throws(() => run("parseBody")("<!doctype html><p>Sign in", "text/html", "auto"), /neither JSON nor CSV/);
  assert.throws(() => run("parseBody")("{broken", "", "json"), /neither JSON nor CSV/);
  assert.throws(() => run("parseBody")("   ", "", "auto"), /neither JSON nor CSV/);
});

test("data link: a load: the token as a bearer, an HTTP error said, no link loads nothing", async () => {
  const { run } = load();
  const loadFn = run("load");
  let asked;
  const fetch = (status, text, headers = {}) => async (url, init) => ((asked = { url, init }), { status, text, headers });
  const d = await loadFn({ config: { url: "https://api.example.com/x", token: "⟦secret⟧", value: "a" }, fetch: fetch(200, '{"a":1}', { "content-type": "application/json" }) });
  assert.equal(asked.init.headers.authorization, "Bearer ⟦secret⟧");
  assert.equal(d.parsed.json.a, 1);
  await assert.rejects(loadFn({ config: { url: "https://x.example/y" }, fetch: fetch(403, "") }), /HTTP 403/);
  assert.equal((await loadFn({ config: {}, fetch: fetch(200, "") })).parsed, null);
  // No token: no Authorization header at all.
  await loadFn({ config: { url: "https://x.example/y" }, fetch: fetch(200, "a,b\n1,2") });
  assert.deepEqual(plain(asked.init.headers), {});
});

test("data link: how a value shows, the glance's four characters", () => {
  const { run } = load({ locale: "vi" });
  const show = run("show");
  assert.equal(show(14200000, {}), "14.200.000");
  assert.equal(show("3,5", { decimals: 2 }), "3,50");
  assert.equal(show("OK", {}), "OK");
  assert.equal(show(undefined, {}), "–");
  const parsed = run("parseBody")(SHEET, "", "csv");
  const g = run("glanceOf")({ parsed }, { value: "Doanh thu", label: "Hôm nay", unit: "₫" });
  assert.equal(g.text, "14M");
  assert.equal(g.sub, "Hôm nay\n14.200.000 ₫");
  assert.equal(run("glanceOf")({ parsed }, {}), null);
});
