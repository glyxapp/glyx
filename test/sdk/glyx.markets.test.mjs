// node --test test/sdk/glyx.markets.test.mjs
// Markets (plugins/glyx.markets/main.js), the Vietnamese source: a daily or weekly range's "as of"
// is the close of its last bar's day, never a weekend or a time before the market opened, and a
// range with no bar in it has no data rather than the older bars. The page runs in a bare VM with
// just enough of a host to load, as the Markets test in test/sdk/widget.test.mjs does. The panel's
// "Add to list" is clicked on a fake glyx.yml that Settings changed since the panel was drawn.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";
// What the shell does with a widget's own option edit, once the host has checked it.
import { patchConfig } from "../../src/config.js";

const at = (iso) => Date.parse(iso) / 1000;

/** main.js loaded with its clock at `iso`; DNSE answers every path with `bars` ({ t, c }). */
function load(iso) {
  const node = () => ({ dataset: {}, style: {}, append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} });
  const win = {
    addEventListener() {},
    URLSearchParams,
    Date: Object.assign(function () {}, { now: () => Date.parse(iso), parse: Date.parse }),
    document: { getElementById: node, createElement: node, createElementNS: node },
    host: { widget: () => ({}), t: (s) => s.en, locale: "en-GB", timeZone: "UTC", size: {}, variant: "list" },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL("../../plugins/glyx.markets/main.js", import.meta.url), "utf8"), win);
  return win;
}
const dnse = (t, c = t.map(() => 100)) => ({ fetch: async () => ({ status: 200, text: JSON.stringify({ t, c }) }) });
// The day's bar as DNSE stamps it, at its opening (07:00 UTC+7 here); the close is 14:45 UTC+7.
const bar = (date) => at(`${date}T00:00:00Z`);
const close = (date) => at(`${date}T07:45:00Z`);

test("a daily range's \"as of\" is its last bar's close, not now's day", async () => {
  // Saturday 21 November: the last bar is Friday's, so is the time.
  const sat = load("2026-11-21T03:00:00Z");
  const days = ["2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"];
  assert.equal((await sat.vn(dnse(days.map(bar)), "FPT", "1mo")).time, close("2026-11-20"));
  // Monday 08:00 (UTC+7), before the open: still Friday's close.
  const early = load("2026-11-23T01:00:00Z");
  assert.equal((await early.vn(dnse(days.map(bar)), "FPT", "6mo")).time, close("2026-11-20"));
  // During a session with its bar in: now, not the close to come.
  const open = load("2026-11-20T03:00:00Z");
  assert.equal((await open.vn(dnse(days.map(bar)), "FPT", "1mo")).time, at("2026-11-20T03:00:00Z"));
});

test("a weekly range's \"as of\" is the last weekday of its week that has opened", () => {
  const w = load("2026-11-20T00:00:00Z");
  const monday = bar("2026-11-16");
  // Wednesday afternoon: now. Wednesday before the open: Tuesday's close.
  assert.equal(w.vnClose(monday, true, at("2026-11-18T05:00:00Z")), at("2026-11-18T05:00:00Z"));
  assert.equal(w.vnClose(monday, true, at("2026-11-18T01:00:00Z")), close("2026-11-17"));
  // The weekend and the next Monday before its bar: Friday's close.
  assert.equal(w.vnClose(monday, true, at("2026-11-22T05:00:00Z")), close("2026-11-20"));
  assert.equal(w.vnClose(monday, true, at("2026-11-23T01:00:00Z")), close("2026-11-20"));
  // Monday before the open with this week's bar already there: never before the bar's own day.
  assert.equal(w.vnClose(monday, true, at("2026-11-16T01:00:00Z")), at("2026-11-16T01:00:00Z"));
  // A daily bar keeps to its own day.
  assert.equal(w.vnClose(monday, false, at("2026-11-22T05:00:00Z")), close("2026-11-16"));
});

test("a range with no bar in it has no data, not the whole fetch drawn as the range", async () => {
  const w = load("2026-11-20T05:00:00Z");
  // The last trade was two months ago: the month has nothing.
  const old = [bar("2026-09-14"), bar("2026-09-15")];
  await assert.rejects(w.vn(dnse(old), "FPT", "1mo"), /No data for FPT/);
  // One bar in the month: that bar, compared with the one before.
  const q = await w.vn(dnse([...old, bar("2026-11-19")], [10, 11, 12]), "FPT", "1mo");
  assert.deepEqual([q.closes, q.base], [[12000], 11000]);
  assert.ok(Math.abs(q.change - (100 / 11)) < 1e-9);
});

const copy = (v) => JSON.parse(JSON.stringify(v));
const settled = () => new Promise((r) => setTimeout(r, 0));

/**
 * The panel's detail of `symbol`, drawn with the options as `yml` (the widget's part of a fake
 * glyx.yml) has them at that moment. The host reads `yml` for host.config() and saves a patch to
 * it as the shell does, or refuses it with `rec.refuse` (a code). `add()` clicks "Add to list".
 */
function detailOf(yml, symbol) {
  const rec = { patches: [], closed: [], status: [], refuse: null };
  const node = (tag) => {
    const n = { tag, dataset: {}, style: {}, children: [], setAttribute() {}, addEventListener() {} };
    n.append = (...c) => void n.children.push(...c);
    n.replaceChildren = (...c) => void (n.children = c);
    return n;
  };
  const box = node("div");
  const config = Object.assign(async () => copy(yml), {
    patch: async (patch) => {
      rec.patches.push(copy(patch));
      if (rec.refuse) throw Object.assign(new Error(`refused: ${rec.refuse}`), { code: rec.refuse });
      Object.assign(yml, patchConfig(yml, copy(patch)));
    },
  });
  const win = {
    addEventListener() {}, URLSearchParams, Date, Intl,
    document: { getElementById: () => box, createElement: node, createElementNS: (_, tag) => node(tag) },
    host: {
      widget: () => ({ invalidate() {} }), t: (s) => s.en, locale: "en-GB", timeZone: "UTC", size: {}, variant: "list",
      mode: "panel", route: { name: "detail", params: symbol }, config,
      closePanel: (result) => rec.closed.push(copy(result)), setStatus: (...a) => rec.status.push(a), openPanel() {},
    },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL("../../plugins/glyx.markets/main.js", import.meta.url), "utf8"), win);
  win.detail(copy(yml), symbol, { data: { price: 410, change: 1.2, currency: "USD", closes: [400, 410], base: 405, time: at("2026-11-20T15:00:00Z") } });
  const find = (n) => (n?.tag === "button" && n.children.includes("Add to list") ? n : (n?.children || []).map(find).find(Boolean));
  rec.button = () => find(box);
  rec.add = async () => (rec.button().onclick(), settled());
  return rec;
}

test("Add to list adds one symbol to the list as glyx.yml has it, so one added in Settings meanwhile stays", async () => {
  const yml = { range: "1d", symbols: [{ symbol: "AAPL" }, { symbol: "FPT", source: "vn" }] };
  const panel = detailOf(yml, { symbol: "MSFT", name: "Microsoft", source: "yahoo" });
  // Settings adds a symbol while the panel is open: the panel is not drawn again.
  yml.symbols.push({ symbol: "VNINDEX", name: "VN-Index", source: "vn" });
  await panel.add();
  assert.deepEqual(panel.patches, [{ symbols: { $append: { symbol: "MSFT", name: "Microsoft" } } }], "one item, not the list the panel was drawn with");
  assert.deepEqual(yml.symbols, [{ symbol: "AAPL" }, { symbol: "FPT", source: "vn" }, { symbol: "VNINDEX", name: "VN-Index", source: "vn" }, { symbol: "MSFT", name: "Microsoft" }]);
  assert.deepEqual(panel.closed, [{ added: "MSFT" }]);
  assert.deepEqual(panel.status, []);
  // A Vietnamese symbol keeps its source; no name, no empty name.
  const vnYml = { symbols: [{ symbol: "AAPL" }] };
  const vnPanel = detailOf(vnYml, { symbol: "HPG", source: "vn" });
  await vnPanel.add();
  assert.deepEqual(vnYml.symbols, [{ symbol: "AAPL" }, { symbol: "HPG", source: "vn" }]);
});

test("Add to list does not add a symbol that came onto the list since the panel was drawn", async () => {
  const yml = { symbols: [{ symbol: "AAPL" }] };
  const panel = detailOf(yml, { symbol: "MSFT", name: "Microsoft", source: "yahoo" });
  assert.ok(panel.button(), "not on the list when the panel was drawn");
  yml.symbols.push({ symbol: "msft " });
  await panel.add();
  assert.deepEqual(panel.patches, []);
  assert.deepEqual(yml.symbols, [{ symbol: "AAPL" }, { symbol: "msft " }]);
  assert.deepEqual(panel.closed, [{ added: "MSFT" }]);
});

test("Add to list says a change the host refused and keeps the panel; one the user cancelled is not an error", async () => {
  const yml = { symbols: [{ symbol: "AAPL" }] };
  const panel = detailOf(yml, { symbol: "MSFT", source: "yahoo" });
  panel.refuse = "BAD_ARGS";
  await panel.add();
  assert.deepEqual(panel.status, [["error", "refused: BAD_ARGS"]]);
  assert.deepEqual(panel.closed, [], "the panel stays, to try again");
  // NOT_SAVED: the user said Cancel, or the shell already showed why.
  panel.status.length = 0;
  panel.refuse = "NOT_SAVED";
  await panel.add();
  assert.deepEqual([panel.status, panel.closed], [[], []]);
  assert.deepEqual(yml.symbols, [{ symbol: "AAPL" }]);
});
