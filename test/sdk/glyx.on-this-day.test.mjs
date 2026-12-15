// node --test test/sdk/glyx.on-this-day.test.mjs
// glyx.on-this-day: the English feed, Vietnamese Wikipedia's wikitext (the day's article and the
// main page's selection), the pictures query, the day in the user's time zone, the pick and the
// glance. The page runs in a bare VM with a host that records its widget; the fixtures are real
// answers of Wikipedia (November 9 and March 15, fetched 2026-11-09), the English ones trimmed.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const fixture = (name) => JSON.parse(read(`fixtures/glyx.on-this-day/${name}`));

/** An element that takes whatever the page does to it. */
function node() {
  const n = {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [], hidden: false, textContent: "",
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append() {}, prepend() {}, replaceChildren(...c) { n.children = c; }, remove() {}, after() {},
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {},
  };
  return n;
}

/** The plugin's page, loaded: its widget definition, handle, handlers and the elements it drew. */
function load({ locale = "en-US", timeZone = "UTC" } = {}) {
  const on = { actions: {} };
  const updates = {};
  const els = {};
  let invalidated = [];
  const w = { state: {}, data: null, invalidate: (r) => invalidated.push(r) };
  let def;
  const win = {
    URL, URLSearchParams, Intl, console,
    document: {
      getElementById: (id) => (els[id] ??= node()), querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      actions: { on: (id, cb) => (on.actions[id] = cb), update: (id, patch) => (updates[id] = { ...updates[id], ...patch }) },
      t: (s) => (typeof s === "string" ? s : s[locale.slice(0, 2)] ?? s.en), locale, timeZone, size: {}, mode: "card",
      setStatus() {}, openUrl: () => Promise.resolve(), fit() {},
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.on-this-day/main.js"), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, w, on, updates, els, run, invalidated: () => invalidated, reset: () => (invalidated = []) };
}

/** A fetchJson that answers from fixtures by what the URL asks for, and records the URLs. */
function fakeGet(routes) {
  const urls = [];
  const get = async (url) => {
    urls.push(url);
    for (const [test, answer] of routes) if (test(url)) return typeof answer === "function" ? answer(url) : JSON.parse(JSON.stringify(answer));
    throw Object.assign(new Error("HTTP 404"), { code: "HTTP_ERROR" });
  };
  return { get, urls };
}
const param = (url, k) => new URL(url).searchParams.get(k);

test("English feed: year, text, the subject page and its picture, newest first; BC years are negative", async () => {
  const { def } = load();
  const { get, urls } = fakeGet([[(u) => u.includes("/feed/onthisday/selected/11/09"), fixture("en-selected-1109.json")]]);
  const data = await def.source.load({ config: { type: "selected", language: "en" }, view: "11-09", fetchJson: get });
  assert.equal(urls[0], "https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/11/09");
  assert.equal(data.lang, "en");
  assert.equal(data.day, "11-09");
  assert.equal(data.items.length, 5);
  const years = data.items.map((i) => i.year);
  assert.deepEqual(years, [...years].sort((a, b) => b - a));
  // The page named after the event wins over the first page (a team's article).
  const game = data.items.find((i) => i.text.includes("Game of the Century"));
  assert.equal(game.title, "2019 LSU vs. Alabama football game");
  assert.match(game.url, /^https:\/\/en\.wikipedia\.org\/wiki\//);
  assert.match(game.pic, /^https:\/\/(thumb|upload)\.wikimedia\.org\//);

  const bc = load().def;
  const r = await bc.source.load({
    config: { type: "events", language: "en" }, view: "03-15",
    fetchJson: fakeGet([[(u) => u.includes("/events/03/15"), fixture("en-events-0315.json")]]).get,
  });
  assert.deepEqual(r.items.map((i) => i.year).slice(-3), [-44, -200, -474]);
  assert.equal(r.items.find((i) => i.year === -44).title, "Assassination of Julius Caesar");
});

test("English feed: holidays have no year; an entry without pages links to the day's article", async () => {
  const { def } = load();
  const hol = await def.source.load({ config: { type: "holidays", language: "en" }, view: "11-09", fetchJson: fakeGet([[() => true, fixture("en-holidays-1109.json")]]).get });
  assert.ok(hol.items.length > 0, "the feed has holidays to check");
  assert.ok(hol.items.every((i) => i.year === null));
  // "Christian feast day:\nBlessed …" is one line.
  assert.ok(hol.items.every((i) => !i.text.includes("\n")));
  const deaths = await def.source.load({ config: { type: "deaths", language: "en" }, view: "11-09", fetchJson: fakeGet([[() => true, fixture("en-deaths-1109.json")]]).get });
  const bare = deaths.items.find((i) => !i.title);
  assert.ok(bare, "the fixture keeps the death that has no page");
  assert.equal(bare.url, "https://en.wikipedia.org/wiki/November_9");
  assert.equal(bare.pic, "");
});

test("English feed: a broken answer throws a readable error; Wikipedia's 404 comes through", async () => {
  const { def } = load();
  await assert.rejects(def.source.load({ config: { type: "events" }, view: "11-09", fetchJson: async () => ({ title: "Not found" }) }), /Wikipedia sent nothing/);
  await assert.rejects(def.source.load({ config: { type: "events" }, view: "11-09", fetchJson: fakeGet([]).get }), /HTTP 404/);
});

test("Vietnamese day article: sections by kind, years linked or written, TCN, &ndash;, a year shared by its ** lines", () => {
  const { run } = load({ locale: "vi-VN" });
  const day = run("parseDay")(fixture("vi-parse-9-thang-11.json").parse.wikitext);
  assert.deepEqual(Object.keys(day).sort(), ["births", "deaths", "events", "holidays"]);
  assert.equal(day.events.length, 14);
  // "* 1946 _ Bản hiến pháp …": a year without a link, an underscore for a dash.
  const constitution = day.events.find((i) => i.year === 1946);
  assert.match(constitution.text, /^Bản hiến pháp đầu tiền/);
  assert.equal(constitution.subjects.length, 0);
  // "*[[1997]]" then two "**" lines: both are 1997.
  assert.deepEqual(day.deaths.filter((i) => i.year === 1997).map((i) => i.text.split(",")[0]), ["Nguyễn Xiển", "Trần Hiệu"]);
  assert.deepEqual(day.holidays.map((i) => [i.year, i.text]), [[null, "Ngày Pháp luật Việt Nam (bắt đầu từ 2013)"]]);
  // Links become words; the subject is the first page that is not a year or a date.
  const posada = day.events[0];
  assert.equal(posada.year, 1330);
  assert.ok(!/\[\[|\]\]/.test(posada.text));
  assert.equal(posada.subjects[0], "Trận Posada");
  assert.ok(day.deaths.every((i) => !i.subjects.some((s) => /^\d+$|tháng/.test(s))));

  const d15 = run("parseDay")(fixture("vi-parse-15-thang-3.json").parse.wikitext);
  assert.equal(d15.events[0].year, -44);
  assert.match(d15.events[0].text, /^Nhà độc tài vĩnh viễn/);
  assert.ok(d15.events.every((i) => !/&ndash;|<ref|\{\{/.test(i.text)));
  const y2019 = d15.events.filter((i) => i.year === 2019);
  assert.equal(y2019.length, 2);
  assert.match(y2019[0].text, /^Ngày đen tối nhất New Zealand/);
  assert.ok(d15.births.length > 100);
});

test("Vietnamese selection: templates expanded, the bold link is the subject, the heading line and the picture box left out", () => {
  const { run } = load({ locale: "vi-VN" });
  const items = run("parseList")(fixture("vi-expand-11-09.json").expandtemplates.wikitext);
  assert.deepEqual(items.map((i) => i.year), [1799, 1867, 1918, 1938, 2000]);
  assert.equal(items[0].subjects[0], "Đảo chính ngày 18 tháng Sương Mù");
  assert.equal(items[0].text.slice(0, 41), "Napoléon Bonaparte lãnh đạo một cuộc đảo ");
  assert.equal(items[3].subjects[0], "Kristallnacht");
});

test("Vietnamese load: the selection, then one pictures query; red links skipped through normalizing and redirects", async () => {
  const { def } = load({ locale: "vi-VN" });
  const { get, urls } = fakeGet([
    [(u) => param(u, "action") === "expandtemplates", fixture("vi-expand-11-09.json")],
    [(u) => param(u, "action") === "parse", fixture("vi-parse-9-thang-11.json")],
    [(u) => param(u, "action") === "query", fixture("vi-pageimages-9-thang-11.json")],
  ]);
  // "auto" follows the app's language.
  const sel = await def.source.load({ config: { type: "selected", language: "auto" }, view: "11-09", fetchJson: get });
  assert.equal(sel.lang, "vi");
  assert.equal(param(urls[0], "title"), "Wikipedia:Ngày này năm xưa/11/09");
  assert.equal(sel.items.length, 5);
  assert.deepEqual(sel.items.map((i) => i.year), [2000, 1938, 1918, 1867, 1799]);

  urls.length = 0;
  const ev = await def.source.load({ config: { type: "events", language: "vi" }, view: "11-09", fetchJson: get });
  assert.deepEqual(urls.map((u) => param(u, "action")), ["parse", "query"]);
  assert.equal(param(urls[0], "page"), "9 tháng 11");
  const titles = param(urls[1], "titles").split("|");
  assert.ok(titles.length <= 50 && titles.includes("Trận Posada"));
  const posada = ev.items.find((i) => i.year === 1330);
  // Trận Posada is missing: the entry links to its next page, Basarab I… is missing too, so none.
  assert.notEqual(posada.title, "Trận Posada");
  const tran = ev.items.find((i) => i.year === 1372);
  assert.equal(tran.title, "Trần Nghệ Tông");
  assert.equal(tran.url, "https://vi.wikipedia.org/wiki/Tr%E1%BA%A7n_Ngh%E1%BB%87_T%C3%B4ng");
  assert.match(tran.pic, /^https:\/\/thumb\.wikimedia\.org\//);
  // "Wilhelm II của Đức" is a redirect: still found, with the page it lands on.
  const kaiser = ev.items.find((i) => i.year === 1918);
  assert.ok(kaiser.title && kaiser.title !== "", "a redirect resolves");
  // No subject at all: the day's article.
  assert.equal(ev.items.find((i) => i.year === 1946).url, "https://vi.wikipedia.org/wiki/9_th%C3%A1ng_11");
});

test("Vietnamese load: no selection for the day falls back to its events; the pictures query failing keeps the entries", async () => {
  const { def } = load({ locale: "vi-VN" });
  const { get, urls } = fakeGet([
    // A missing page expands to a red link, which is no list.
    [(u) => param(u, "action") === "expandtemplates", { expandtemplates: { wikitext: "[[:Wikipedia:Ngày này năm xưa/11/09]]" } }],
    [(u) => param(u, "action") === "parse", fixture("vi-parse-9-thang-11.json")],
    [(u) => param(u, "action") === "query", () => { throw new Error("HTTP 429"); }],
  ]);
  const d = await def.source.load({ config: { type: "selected", language: "vi" }, view: "11-09", fetchJson: get });
  assert.deepEqual(urls.map((u) => param(u, "action")), ["expandtemplates", "parse", "query"]);
  assert.equal(d.items.length, 14);
  assert.ok(d.items.every((i) => i.pic === ""));
  // Unchecked, the entry links to its first page.
  assert.equal(d.items.find((i) => i.year === 1330).title, "Trận Posada");
  // The article missing altogether is an error.
  await assert.rejects(load().def.source.load({ config: { type: "births", language: "vi" }, view: "11-09", fetchJson: async () => ({ error: { code: "missingtitle" } }) }), /Wikipedia sent nothing/);
});

test("Wikitext to text: nested templates, references, comments, files, external links, entities", () => {
  const { run } = load();
  const plain = run("plain");
  assert.equal(plain("'''[[Hà Nội|Thủ đô]]''' {{lang|fr|{{IPA|x}}}}<ref name=a>{{cite web|url=x}}</ref> mở [https://example.com cửa]<!-- note -->&nbsp;&ndash; [[File:A.jpg|thumb|[[B]] c]]x"), "Thủ đô mở cửa – x");
  assert.equal(plain("<ref name=\"b\" />A &amp; B &#8211; C"), "A & B – C");
  assert.equal(plain(""), "");
  assert.equal(run("viYear")("44 TCN"), -44);
  assert.equal(run("viYear")("[[1989]]"), null);
  // A huge list stays whole and fast.
  const big = Array.from({ length: 2000 }, (_, i) => `* [[${1000 + (i % 900)}]] – [[Mục ${i}]] văn bản ${i}`).join("\n");
  const t0 = Date.now();
  assert.equal(run("parseList")(big).length, 2000);
  assert.ok(Date.now() - t0 < 2000);
  // Malformed input never throws.
  assert.deepEqual(run("parseList")("*\n**\n* [[\n* {{ }}\n"), []);
  assert.equal(run("parseList")("* [[ ]] – x")[0].text, "x");
});

test("The day follows host.timeZone and turns at midnight there", () => {
  const { run, def, invalidated } = load({ timeZone: "Asia/Ho_Chi_Minh" });
  // 18:30 UTC on 8 November is 01:30 on 9 November in Hà Nội.
  const late = new Date(Date.UTC(2026, 10, 8, 18, 30));
  assert.equal(run("dayKey")(late, "Asia/Ho_Chi_Minh"), "11-09");
  assert.equal(run("dayKey")(late, "America/New_York"), "11-08");
  run("shownDay = '11-08'");
  def.onTick({ now: new Date(Date.UTC(2026, 10, 8, 16, 59)) });
  assert.deepEqual(invalidated(), []);
  def.onTick({ now: new Date(Date.UTC(2026, 10, 8, 17, 0)) });
  assert.deepEqual(invalidated(), ["view"]);
  assert.equal(run("shownDay"), "11-09");
  assert.deepEqual(def.source.key({ type: "births", language: "vi" }, { view: "11-09" }), ["vi", "births", "11-09"]);
  assert.deepEqual(def.source.key({}, { view: "02-29" }), ["en", "selected", "02-29"]);
});

test("Dates and years as shown: day names in both languages, BC, years ago with no year 0", () => {
  const en = load();
  assert.equal(en.run("dayName")("11-09", "en-US"), "November 9");
  assert.equal(en.run("dayName")("02-29", "en-US"), "February 29");
  assert.equal(en.run("dayName")("11-09", "vi-VN"), "9 tháng 11");
  assert.equal(en.run("dayUrl")("en", "02-29"), "https://en.wikipedia.org/wiki/February_29");
  assert.equal(en.run("yearText")(-44), "44 BC");
  assert.equal(en.run("yearText")(1989), "1989");
  assert.equal(en.run("agoText")(1989, 2026), "37 years ago");
  assert.equal(en.run("agoText")(-1, 2026), "2,026 years ago");
  assert.equal(en.run("agoText")(2025, 2026), "a year ago");
  assert.equal(en.run("agoText")(2027, 2026), "");
  const vi = load({ locale: "vi-VN" });
  assert.equal(vi.run("yearText")(-44), "44 TCN");
  assert.equal(vi.run("agoText")(1026, 2026), "1.000 năm trước");
});

test("The pick: the same entry for a day on every load, pictures first, Another walks through all", async () => {
  const { def, on, run, invalidated, updates, els } = load();
  const data = await def.source.load({ config: { type: "selected", language: "en" }, view: "11-09", fetchJson: fakeGet([[() => true, fixture("en-selected-1109.json")]]).get });
  const cfg = { pictures: true };
  const first = run("featuredOf")(data, cfg);
  assert.equal(load().run("featuredOf")(data, cfg).text, first.text);
  assert.ok(first.pic);
  const seen = new Set([first.text]);
  for (let i = 0; i < data.items.length - 1; i++) {
    on.actions.another();
    seen.add(run("featuredOf")(data, cfg).text);
  }
  assert.equal(seen.size, data.items.length);
  assert.ok(invalidated().includes("pick"));
  // Another day starts from its first again.
  run("featuredOf")({ ...data, day: "11-10" }, cfg);
  assert.equal(run("picks"), 0);

  // render draws the entry and the rest, and disables Another for a single entry.
  def.render({ data, config: cfg, now: new Date(Date.UTC(2026, 10, 9)), changed: ["data"] });
  assert.equal(els.rows.children.length, data.items.length - 1);
  assert.ok(els.fYear.textContent);
  assert.equal(updates.another.disabled, false);
  def.render({ data: { ...data, items: data.items.slice(0, 1) }, config: cfg, now: new Date(), changed: ["data"] });
  assert.equal(updates.another.disabled, true);
  // Nothing listed: the empty line, never a throw.
  def.render({ data: { ...data, items: [] }, config: cfg, now: new Date(), changed: ["data"] });
  assert.equal(els.none.hidden, false);
  assert.match(els.none.textContent, /November 9/);
});

test("Glance: the year big and the entry, a holiday shows the day; nothing without entries", async () => {
  const { def } = load();
  const data = await def.source.load({ config: { type: "selected", language: "en" }, view: "11-09", fetchJson: fakeGet([[() => true, fixture("en-selected-1109.json")]]).get });
  const g = def.glance({ data, config: {} });
  assert.match(g.text, /^\d{4}$/);
  assert.ok(g.sub.length <= 78);
  assert.ok(g.tooltip.length <= 120);
  assert.match(g.tooltip, /^November 9, \d{4}: /);
  const hol = { lang: "en", type: "holidays", day: "11-09", items: [{ year: null, text: "World Freedom Day (United States)", title: "", url: "", pic: "" }] };
  assert.equal(def.glance({ data: hol, config: {} }).text, "11/9");
  assert.equal(def.glance({ data: null, config: {} }), null);
  assert.equal(def.glance({ data: { ...hol, items: [] }, config: {} }), null);
});
