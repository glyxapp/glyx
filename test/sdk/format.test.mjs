// node --test test/sdk/format.test.mjs
// host.format (sdk/glyx-sdk.js): money, numbers, %, dates and numbers as typed, in Vietnamese and
// in English. The SDK runs in a bare VM; the shell's context names the language and time zone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");

function hostIn(locale) {
  const onMessage = [];
  const el = () => ({ dataset: {}, style: { setProperty() {} }, toggleAttribute() {} });
  const win = {
    console, navigator: { language: "en" }, setTimeout, clearTimeout,
    document: { visibilityState: "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener: (type, cb) => type === "message" && onMessage.push(cb),
  };
  win.window = win;
  win.parent = { postMessage() {} };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  for (const cb of onMessage) cb({ source: win.parent, data: { glyx: 1, event: "context", data: { instance: "w-1", frame: "card:1", mode: "card", locale, timeZone: "Asia/Ho_Chi_Minh" } } });
  return win.host;
}

test("format: money as said in Vietnam, and in English", () => {
  const f = hostIn("vi-VN").format;
  assert.equal(f.money(1234567), "1.234.567 ₫");
  assert.equal(f.money(95000, "VND", { short: true }), "95k");
  assert.equal(f.money(1_200_000, "VND", { short: true }), "1,2 tr");
  assert.equal(f.money(1_250_000_000, "VND", { short: true }), "1,25 tỷ");
  assert.equal(f.money(-2_000_000, "VND", { short: true, signed: true }), "−2 tr");
  assert.equal(f.money(5000, "VND", { signed: true }), "+5.000 ₫");
  assert.match(f.money(59306.4, "USD"), /59\.306/);
  const e = hostIn("en-US").format;
  assert.equal(e.money(1_200_000, "VND", { short: true }), "1.2M ₫");
  assert.equal(e.money(12.5, "USD"), "$12.50");
  assert.equal(e.money(NaN), "–");
});

test("format: numbers, percentages, dates and times ago", () => {
  const f = hostIn("vi-VN").format;
  assert.equal(f.number(1234.5678), "1.234,57");
  assert.equal(f.percent(12.345), "+12,3%");
  assert.equal(f.percent(-0.04), "0,0%");
  assert.equal(f.percent(-3.21, { signed: false }), "−3,2%");
  assert.equal(f.percent(150), "+150%");
  assert.equal(f.date("2026-11-28"), "28/11/2026");
  assert.match(f.date("2026-11-28", { style: "weekday" }), /28\/11\/2026/);
  const now = Date.UTC(2026, 10, 28, 12);
  assert.equal(f.relative(now - 5 * 60e3, { now }), "5 phút trước");
  assert.equal(hostIn("en-US").format.relative(now + 2 * 86400e3, { now }), "in 2 days");
});

test("format: a number as typed, the Vietnamese way and the English", () => {
  const p = hostIn("vi-VN").format.parseNumber;
  for (const [s, want] of [["95.000", 95000], ["1,5", 1.5], ["1.234,5", 1234.5], ["1,234.5", 1234.5], ["0.01", 0.01], ["95k", 95000], ["1,2tr", 1_200_000], ["1.5 tỷ", 1.5e9], ["2 triệu", 2e6], ["−3", -3], ["abc", null], ["", null], ["5 cái", null]]) {
    assert.equal(p(s), want, s);
  }
  assert.equal(hostIn("vi-VN").supports("format"), true);
});
