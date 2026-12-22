// node --test test/sdk/glyx.ai-cost.test.mjs
// API cost (plugins/glyx.ai-cost): the range asked, Anthropic's cost analytics request (headers,
// group_by[], paging) and its amounts in cents, OpenAI's costs request and its dollars, one
// provider failing, the month's sums, yesterday and the pace, and the glance. Answers follow the
// shapes of Anthropic's Usage and Cost Analytics API and OpenAI's Costs API references.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../plugins/glyx.ai-cost/manifest.json"));
// 27 November 2026, 12:00 UTC.
const NOW = Date.UTC(2026, 10, 27, 12);
const D = (m, d) => Date.UTC(2026, m - 1, d);

function load({ locale = "en" } = {}) {
  let def;
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {}, firstElementChild: { style: {} } });
  const win = {
    URL, URLSearchParams, Intl, console,
    document: { getElementById: node, createElement: node, body: node() },
    host: {
      widget: (d) => ((def = d), {}),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh",
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.ai-cost/main.js"), win);
  return { def, run: (code) => vm.runInContext(code, win) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

/** Anthropic's answer, in two pages; OpenAI's in one. */
function network({ anthropic = 200, openai = 200 } = {}) {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push({ url: new URL(url), init });
    const u = new URL(url);
    if (u.host === "api.anthropic.com") {
      if (anthropic !== 200) return { status: anthropic, text: "{}" };
      const page2 = u.searchParams.get("page") === "p2";
      const row = (day, model, cents) => ({ starting_at: new Date(day).toISOString(), ending_at: new Date(day + 864e5).toISOString(), group: { model }, cost: { currency: "USD", amount: cents, list_amount: cents, requests: 3 } });
      return { status: 200, text: JSON.stringify(page2
        ? { data: [row(D(11, 20), "claude-sonnet-5-5", "250.000000")], has_more: false, next_page: null, data_refreshed_at: "2026-11-27T08:00:00Z" }
        : { data: [row(D(11, 26), "claude-opus-5-5", "1234.500000"), row(D(10, 30), "claude-opus-5-5", "10000.000000")], has_more: true, next_page: "p2", data_refreshed_at: "2026-11-27T08:00:00Z" }) };
    }
    if (u.host === "api.openai.com") {
      if (openai !== 200) return { status: openai, text: "{}" };
      const bucket = (day, results) => ({ object: "bucket", start_time: day / 1000, end_time: day / 1000 + 86400, results });
      const res = (item, value) => ({ object: "organization.costs.result", amount: { value, currency: "usd" }, line_item: item, project_id: null });
      return { status: 200, text: JSON.stringify({ object: "page", data: [bucket(D(11, 26), [res("gpt-5, input", 1.5), res("gpt-5, output", 3.25)]), bucket(D(11, 1), [res("web search tool calls", 0.5)])], has_more: false, next_page: null }) };
    }
    throw new Error(url);
  };
  return { fetch, asked };
}

test("ai cost: the manifest reaches the two cost APIs only, both keys secrets", () => {
  assert.deepEqual(manifest.permissions.net, ["api.anthropic.com", "api.openai.com"]);
  assert.equal(manifest.config.anthropicKey.type, "secret");
  assert.equal(manifest.config.openaiKey.type, "secret");
});

test("ai cost: the range: 30 days, or from the 1st when further, never before 2026", () => {
  const { run } = load();
  const r = plain(run("rangeOf")(NOW));
  assert.equal(r.from, D(10, 29));
  assert.equal(r.first, D(11, 1));
  // On the 31st the month began 30 days ago.
  assert.equal(plain(run("rangeOf")(Date.UTC(2026, 11, 31, 9))).from, D(12, 1));
  assert.equal(plain(run("rangeOf")(Date.UTC(2026, 0, 10))).from, Date.UTC(2026, 0, 1));
});

test("ai cost: the requests: Anthropic's headers, group_by[] and pages; OpenAI's bearer and seconds", async () => {
  const { run } = load();
  const net = network();
  const data = plain(await run("load")({ config: { anthropicKey: "⟦a⟧", openaiKey: "⟦o⟧" }, fetch: net.fetch, now: NOW }));
  const an = net.asked.filter((a) => a.url.host === "api.anthropic.com");
  assert.equal(an.length, 2);
  assert.deepEqual(an[0].init.headers, { "x-api-key": "⟦a⟧", "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" });
  assert.equal(an[0].url.searchParams.get("group_by[]"), "model");
  assert.equal(an[0].url.searchParams.get("time_bucket_width"), "1d");
  assert.equal(an[0].url.searchParams.get("starting_at"), new Date(D(10, 29)).toISOString());
  assert.equal(an[1].url.searchParams.get("page"), "p2");
  const oa = net.asked.find((a) => a.url.host === "api.openai.com");
  assert.equal(oa.init.headers.authorization, "Bearer ⟦o⟧");
  assert.equal(oa.url.searchParams.get("start_time"), String(D(10, 29) / 1000));
  assert.equal(oa.url.searchParams.get("group_by[]"), "line_item");
  // Cents to dollars; line items to models.
  assert.deepEqual(data.providers.anthropic.rows[0], { day: "2026-11-26", model: "claude-opus-5-5", usd: 12.345 });
  assert.deepEqual(data.providers.openai.rows.map((r) => r.model), ["gpt-5", "gpt-5", "web search tool calls"]);
  assert.equal(data.providers.anthropic.refreshed, Date.parse("2026-11-27T08:00:00Z"));
});

test("ai cost: the month's sums by provider and model, yesterday, the 30 days and the pace", async () => {
  const { run } = load();
  const data = await run("load")({ config: { anthropicKey: "a", openaiKey: "o" }, fetch: network().fetch, now: NOW });
  const s = plain(run("sums")(data, NOW));
  // October's day is in the chart, not the month.
  assert.equal(Math.round(s.month.anthropic * 1000), 14845);
  assert.equal(s.month.openai, 5.25);
  assert.equal(Math.round(s.yesterday * 1000), 12345 + 4750);
  assert.equal(s.days.length, 30);
  assert.equal(s.days.at(-2).day, "2026-11-26");
  assert.deepEqual(s.models.map((m) => m.model), ["claude-opus-5-5", "gpt-5", "claude-sonnet-5-5", "web search tool calls"]);
  // 26 full days so far, over November's 30.
  assert.equal(Math.round(s.pace * 100), Math.round(((s.month.total / 26) * 30) * 100));
});

test("ai cost: one provider refusing its key leaves the other; both failing is the load's error; no key at all", async () => {
  const { run } = load();
  const half = plain(await run("load")({ config: { anthropicKey: "a", openaiKey: "o" }, fetch: network({ openai: 401 }).fetch, now: NOW }));
  assert.equal(half.providers.openai.error, "OpenAI refused the admin key");
  assert.ok(half.providers.anthropic.rows.length);
  await assert.rejects(run("load")({ config: { anthropicKey: "a", openaiKey: "o" }, fetch: network({ anthropic: 500, openai: 403 }).fetch, now: NOW }), /Anthropic: HTTP 500 · OpenAI refused/);
  assert.equal(plain(await run("load")({ config: {}, fetch: network().fetch, now: NOW })).none, true);
});

test("ai cost: the glance: this month in dollars, against the budget", async () => {
  const { run } = load();
  const data = await run("load")({ config: { anthropicKey: "a" }, fetch: network().fetch, now: Date.now() });
  const g = plain(run("glanceOf")(data, { budget: 100 }));
  assert.match(g.text, /^\$\d+$/);
  assert.ok(g.progress >= 0 && g.progress <= 100);
  assert.equal(run("glanceOf")({ none: true }, {}), null);
});

test("ai cost: a provider that fails keeps the days read of it before, with why it failed", async () => {
  const { run } = load();
  const config = { anthropicKey: "a", openaiKey: "o" };
  const first = plain(await run("load")({ config, fetch: network().fetch, now: NOW }));
  const month = (d) => plain(run("sums")(d, NOW)).month;
  const whole = month(first);
  assert.ok(whole.openai > 0 && whole.anthropic > 0);
  // OpenAI's request fails: read as nothing, its dollars left "this month".
  const half = plain(await run("load")({ config, fetch: network({ openai: 500 }).fetch, now: NOW }));
  assert.equal(month(half).openai, 0);
  const kept = plain(await run("load")({ config, fetch: network({ openai: 500 }).fetch, prev: first, now: NOW }));
  assert.match(kept.providers.openai.error, /500/);
  assert.equal(kept.providers.openai.asOf, first.at);
  assert.deepEqual(month(kept), whole);
});
