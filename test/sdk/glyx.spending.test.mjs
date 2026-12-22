// node --test test/sdk/glyx.spending.test.mjs
// Spending (plugins/glyx.spending): reading an amount as it is typed in Vietnamese or English,
// guessing the category, the month from the day it starts, the sums against a budget, money in
// words, a write to the book, and the glance.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../plugins/glyx.spending/manifest.json"));

function load({ locale = "vi" } = {}) {
  let def;
  const ops = [];
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {}, firstElementChild: { style: {} } });
  const win = {
    URL, Intl, console,
    document: { getElementById: node, createElement: node, body: node() },
    host: {
      widget: (d) => ((def = d), { state: { entries: { ops: async (o) => void ops.push(...o) } } }),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh",
      items: { on() {} }, toast: async () => false, setHeader() {},
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.spending/main.js"), win);
  return { def, ops, run: (code) => vm.runInContext(code, win) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));
// 27 November 2026, 12:00 in Hà Nội.
const NOW = Date.UTC(2026, 10, 27, 5);
const at = (d, h = 12) => Date.UTC(2026, 10, d, h - 7);

test("spending: the manifest keeps the book on this computer and offers 'chi …' in the palette", () => {
  assert.deepEqual(manifest.permissions, { storage: true, label: true });
  assert.equal(manifest.state.entries.kind, "user");
  assert.deepEqual(manifest.contributes.commands[0].prefix, ["chi", "spend"]);
});

test("spending: an amount typed every way, before or after its note, money in with +", () => {
  const { run } = load();
  const p = (s) => plain(run("parseEntry")(s));
  assert.deepEqual(p("35k phở bò"), { amount: 35000, income: false, note: "phở bò", cat: "food" });
  assert.deepEqual(p("1,2tr tiền điện"), { amount: 1200000, income: false, note: "tiền điện", cat: "bills" });
  assert.equal(p("1.2m electricity").amount, 1200000);
  assert.equal(p("1tr2 cafe").amount, 1200000);
  assert.equal(p("150.000 grab").amount, 150000);
  assert.equal(p("150000").amount, 150000);
  assert.equal(p("grab đi làm 45k").note, "grab đi làm");
  assert.equal(p("2 triệu học phí").amount, 2000000);
  assert.equal(p("35 nghìn trà sữa").amount, 35000);
  assert.deepEqual(p("+15tr lương"), { amount: 15000000, income: true, note: "lương", cat: "income" });
  for (const bad of ["", "phở", "0k", "abc 12x", null]) assert.equal(run("parseEntry")(bad), null, String(bad));
  // A count before the amount is not the amount: the number with a unit is ("2 bát phở 70k" was 2 ₫).
  assert.deepEqual(p("2 bát phở 70k"), { amount: 70000, income: false, note: "2 bát phở", cat: "food" });
  assert.equal(p("ăn trưa 2 người 180k").amount, 180000);
  assert.equal(p("netflix 1 tháng 260k").amount, 260000);
  // A lone m, k or b after a count is a word of the note, not a unit ("5 m vải" was 5 million).
  assert.deepEqual([p("5 m vải 200k").amount, p("5 m vải 200k").note], [200000, "5 m vải"]);
  // No unit anywhere: the first number of a thousand or more, else the first.
  assert.equal(p("phở 2 bát 70000").amount, 70000);
  assert.equal(p("2 3").amount, 2);
});

test("spending: the category from the words, without accents, a #tag over them, other when unknown", () => {
  const { run } = load();
  const cat = run("guessCat");
  assert.equal(cat("cơm trưa"), "food");
  assert.equal(cat("ăn sáng"), "food");
  assert.equal(cat("đổ xăng"), "transport");
  assert.equal(cat("tiền nước tháng 11"), "bills");
  assert.equal(cat("tiền nhà"), "bills");
  assert.equal(cat("Netflix"), "bills");
  assert.equal(cat("áo khoác shopee"), "shopping");
  assert.equal(cat("vé xem phim CGV"), "fun");
  assert.equal(cat("thuốc cảm"), "health");
  assert.equal(cat("quà sinh nhật mẹ"), "family");
  // "cho" (for) is not "chợ" (market): school, not food.
  assert.equal(cat("cho con đi học"), "learning");
  assert.equal(cat("cafe #suc"), "health");
  // Whole words, the longest phrase first: "học phí" is not "phí đường"; "quán cơm" is food, not clothes.
  assert.equal(cat("học phí kỳ 2"), "learning");
  assert.equal(cat("quán cơm gà"), "food");
  assert.equal(cat("trả nợ Lan"), "other");
  assert.equal(cat("tã cho bé"), "other");
  assert.equal(cat("cước điện thoại"), "bills");
  assert.equal(cat("đi chợ"), "food");
  assert.equal(cat("lặt vặt"), "other");
});

test("spending: the month from the day it starts, how many days it has and are left", () => {
  const { run } = load();
  assert.deepEqual(plain(run("monthOf")(NOW, 1)), { from: 20261101, to: 20261201, days: 30, left: 4 });
  // Paid on the 25th: 25 November to 24 December.
  assert.deepEqual(plain(run("monthOf")(NOW, 25)), { from: 20261125, to: 20261225, days: 30, left: 28 });
  // Before the 25th, the month that began on 25 October.
  assert.deepEqual(plain(run("monthOf")(at(10), 25)), { from: 20261025, to: 20261125, days: 31, left: 15 });
  // Across the year.
  assert.equal(run("monthOf")(Date.UTC(2027, 0, 3), 10).from, 20261210);
});

test("spending: this month's sums against the budget: today, income apart, categories largest first", () => {
  const { run } = load();
  const list = [
    { at: at(27), amount: 35000, cat: "food" },
    { at: at(27), amount: 45000, cat: "transport" },
    { at: at(20), amount: 1200000, cat: "bills" },
    { at: at(5), amount: 15000000, income: true, cat: "income" },
    { at: Date.UTC(2026, 9, 30), amount: 999000, cat: "food" },
  ];
  const s = plain(run("summary")(list, { budget: 5000000, monthStart: 1 }, NOW));
  assert.equal(s.spent, 1280000);
  assert.equal(s.today, 80000);
  assert.equal(s.income, 15000000);
  assert.deepEqual(s.cats.map((c) => c.id), ["bills", "transport", "food"]);
  assert.equal(s.left, 3720000);
  // Four days left, today among them.
  assert.equal(s.perDay, 930000);
  assert.equal(run("summary")(list, {}, NOW).left, null);
});

test("spending: money as it is said, in Vietnamese and English", () => {
  const vi = load().run("vnd");
  assert.equal(vi(35000), "35k");
  assert.equal(vi(1200000), "1,2tr");
  assert.equal(vi(15000000), "15tr");
  assert.equal(vi(250000000), "250tr");
  assert.equal(vi(1250000000), "1,25 tỷ");
  assert.equal(vi(800), "800₫");
  assert.equal(vi(1234567, { full: true }), "1.234.567 ₫");
  assert.equal(load({ locale: "en" }).run("vnd")(1200000), "1.2M");
});

test("spending: a line added goes to the top of the book; one with no amount is refused", async () => {
  const t = load();
  const item = plain(await t.run("add")("35k phở"));
  assert.equal(t.ops.length, 1);
  assert.equal(t.ops[0].op, "insert");
  assert.equal(t.ops[0].at, "start");
  assert.equal(item.amount, 35000);
  assert.equal(item.cat, "food");
  assert.throws(() => t.run("add")("phở"), /Bắt đầu bằng số tiền/);
});

test("spending: the glance: spent this month, today and what is left", () => {
  const { run } = load();
  const list = [{ at: Date.now(), amount: 1200000, cat: "bills" }];
  const g = plain(run("glanceOf")(list, { budget: 5000000 }));
  assert.equal(g.text, "1,2tr");
  assert.equal(g.sub, "Hôm nay 1,2tr\ncòn 3,8tr");
  assert.equal(g.progress, 24);
  assert.equal(plain(run("glanceOf")([], {})).text, "0₫");
});
