// node --test test/sdk/plugin-dev.test.mjs
// tools/plugin-dev (docs/sdk-kit.md §4): its host answers as Glyx does (tables checked by the
// SDK's own rules), and mock-host.mjs runs a real plugin with the real SDK in Node.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { devHost } from "../../tools/plugin-dev/host-core.mjs";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const manifest = {
  id: "acme.books", permissions: { storage: true, net: ["api.example.com"] },
  config: { name: { type: "string", default: "x", quick: true }, secret: { type: "string" } },
  state: { books: { scope: "plugin", kind: "user", shape: "table", fields: { title: { type: "string", required: true }, year: { type: "number", min: 0 } } } },
};

test("dev host: options, a table's rules, the network as the manifest allows", async () => {
  const h = devHost(manifest, { sdk: SDK });
  assert.deepEqual(await h.answer("config"), { name: "x" });
  await assert.rejects(h.answer("config.patch", { patch: { secret: "1" } }), (e) => e.code === "PERMISSION_DENIED");
  const put = await h.answer("db.put", { name: "books", rows: [{ id: "b1", title: "Dế Mèn", year: 1941 }], mode: "insert" });
  assert.deepEqual(put.ids, ["b1"]);
  await assert.rejects(h.answer("db.put", { name: "books", rows: [{ id: "b2", year: -1 }], mode: "insert" }), (e) => e.code === "BAD_ARGS" && /title: is required/.test(e.message));
  await assert.rejects(h.answer("state.patch", { name: "books", patch: {} }), (e) => /is a table/.test(e.message));
  assert.equal((await h.answer("db.query", { name: "books", where: { year: { lt: 1950 } } })).total, 1);
  await assert.rejects(h.answer("fetch", { url: "https://other.example/x" }), (e) => e.code === "PERMISSION_DENIED");
  await assert.rejects(h.answer("system"), (e) => e.code === "PERMISSION_DENIED", "a snapshot, for a page that declares system");
  await assert.rejects(h.answer("media"), (e) => e.code === "UNSUPPORTED");
});

test("mock host: Portfolio's dt: command writes its table, through the real SDK", async () => {
  const p = await mockHost("packages/cleon.portfolio", { locale: "vi-VN" });
  const done = await p.command("add", "mua 100 FPT 95k");
  assert.equal(done.ok, true, done.say);
  assert.match(done.say, /Đã mua 100 FPT/);
  const rows = p.rows("txns");
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].symbol, rows[0].qty, rows[0].cost, rows[0].source], ["FPT", 100, 95000, "vn"]);
  const bad = await p.command("add", "mua FPT");
  assert.equal(bad.ok, false);
  assert.equal(p.rows("txns").length, 1);
});

test("charts: round ticks across a range, and the points an axis names", async () => {
  const vm = await import("node:vm");
  const win = { Intl, Number, Math };
  win.globalThis = win;
  vm.createContext(win);
  vm.runInContext(readFileSync(new URL("../../sdk/glyx-charts.js", import.meta.url), "utf8"), win);
  const { ticks, xTicks } = win.GlyxCharts;
  assert.deepEqual([...ticks(0, 100)], [0, 25, 50, 75, 100]);
  assert.deepEqual([...ticks(-4.2, 9.8, 3)], [-5, 0, 5, 10]);
  assert.deepEqual([...ticks(5, 5)], [5]);
  assert.deepEqual([...xTicks(30, 4)], [0, 7, 14, 21, 29]);
  assert.deepEqual([...xTicks(1, 4)], [0]);
});

test("example: Reading log reads a book as typed, and adds up its months", async () => {
  const { monthsOf, parseBook } = await import("../../examples/module-widget/book.js");
  const num = (s) => Number(String(s).replace(/\./g, "").replace(",", "."));
  assert.deepEqual(parseBook("Dế Mèn, 120", num), { title: "Dế Mèn", pages: 120 });
  assert.deepEqual(parseBook("Số đỏ 1.220 trang", num), { title: "Số đỏ", pages: 1220 });
  assert.equal(parseBook("No pages", num), null);
  const m = monthsOf([{ done: "2026-03-02", pages: 10 }, { done: "2026-03-20", pages: 5 }, { done: "2025-03-01", pages: 99 }], 2026);
  assert.equal(m.length, 12);
  assert.equal(m[2].pages, 15);
});

test("the sources Glyx provides answer made-up readings, only with the permission they need", async () => {
  const at = Date.parse("2026-11-03T15:07:00Z");
  const usage = devHost({ id: "x.usage", permissions: { "ai.usage": ["codex"] } }, { sdk: SDK, now: () => at });
  const snap = await usage.answer("source.claim", { source: "main", key: "k", from: "aiUsage", args: { tzOffsetMinutes: -420 } });
  assert.equal(snap.decision, "host");
  // Only the providers the permission names, each with its windows and 35 days, today last.
  assert.deepEqual(snap.data.providers.map((p) => p.id), ["codex"]);
  const p = snap.data.providers[0];
  assert.deepEqual(p.windows.map((w) => w.kind), ["5h", "7d"]);
  assert.equal(p.days.length, 35);
  assert.equal((p.days[34].start + 7 * 3600) % 86400, 0, "days start at local midnight (UTC+7)");
  assert.equal(p.days[34].freshTokens, p.today.freshTokens);
  const keys = devHost({ id: "x.keys", permissions: { keys: true } }, { sdk: SDK, now: () => at });
  const k = await keys.answer("keys", { since: at / 1000 - 86400, daysSince: 0, tzOffsetMinutes: -420 });
  // Quarters from the one `since` falls in.
  const since = Math.floor((at / 1000 - 86400) / 900) * 900;
  assert.ok(k.days.length > 390 && k.slots.every(([t]) => t >= since && t % 900 === 0));
  // The same counts each time for the same time.
  assert.deepEqual(await keys.answer("keys", { since: at / 1000 - 86400, daysSince: 0, tzOffsetMinutes: -420 }), k);
  await assert.rejects(devHost({ id: "x.none" }, { sdk: SDK }).answer("keys", {}), { code: "PERMISSION_DENIED" });
  await assert.rejects(devHost({ id: "x.none" }, { sdk: SDK }).answer("aiUsage", {}), { code: "PERMISSION_DENIED" });
});
