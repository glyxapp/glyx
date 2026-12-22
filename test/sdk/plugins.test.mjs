// node --test test/sdk/plugins.test.mjs
// The saved, Read later, read, learning and shuffle states of RSS, Hacker News and Vocabulary
// (docs/widget-data.md §7.1, §7.2, §12.9): each plugin's page runs in a bare VM with a host that
// records its widget and what it writes, and elements that do nothing.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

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

/** A state handle whose writes go to `writes` as [name, op, arg]; its value is set by the test. */
function handle(writes, name, value) {
  const h = { value };
  for (const op of ["patch", "ops", "set"]) h[op] = (arg) => (writes.push([name, op, JSON.parse(JSON.stringify(arg))]), Promise.resolve());
  h.update = () => Promise.resolve();
  return h;
}

/** The plugin's page, loaded: its widget definition, the handle it got, its handlers and writes. */
function load(files, { states, variant = "list", data = null, extra = {} } = {}) {
  const writes = [];
  const on = { items: {}, actions: {} };
  const updates = {};
  const w = { state: {}, data, invalidate() {} };
  for (const [name, value] of Object.entries(states)) w.state[name] = handle(writes, name, value);
  let def;
  const win = {
    URL, Intl, console,
    innerWidth: 800, innerHeight: 600,
    addEventListener() {},
    MutationObserver: class { observe() {} },
    document: {
      getElementById: node, querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      items: { on: (id, cb) => (on.items[id] = cb) },
      actions: { on: (id, cb) => (on.actions[id] = cb), update: (id, patch) => (updates[id] = { ...updates[id], ...patch }) },
      t: (s) => (typeof s === "string" ? s : s.en), locale: "en", timeZone: "UTC", size: {}, variant, mode: "card",
      hash: (text, bytes = 8) => createHash("sha256").update(String(text)).digest().subarray(0, bytes).toString("base64url"),
      setHeader() {}, setStatus() {}, openUrl: () => Promise.resolve(), openPanel() {}, fit() {},
      visible: true, onVisibility: () => () => {},
      config: { patch: () => Promise.resolve() },
    },
    ...extra,
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  const run = (code) => vm.runInContext(code, win);
  return { win, def, w, on, writes, updates, run };
}

const story = (n, extra = {}) => ({ title: `Story ${n}`, link: `https://example.com/${n}`, date: 1_700_000_000_000 + n * 60000, source: "Example", site: "example.com", ...extra });
const RSS = ["../../plugins/glyx.rss/catalog.js", "../../plugins/glyx.rss/main.js"];
const rssStates = () => ({ hidden: {}, opened: {}, seen: null, saved: {}, later: [], seed: 7 });

test("RSS: newest first by default; shuffled by the widget's seed, the same across loads, another with a new seed", () => {
  const { run } = load(RSS, { states: rssStates() });
  const items = Array.from({ length: 20 }, (_, i) => story(i));
  const keys = (list) => list.map((it) => it.link);
  const newest = keys(run("prepare")(items.slice(), {}, 7));
  assert.deepEqual(newest, keys(items.slice().reverse()));
  // The option's default leaves it as it always was.
  assert.deepEqual(keys(run("prepare")(items.slice(), { order: "newest" }, 7)), newest);
  const shuffled = keys(run("prepare")(items.slice(), { order: "shuffle" }, 7));
  assert.notDeepEqual(shuffled, newest);
  assert.deepEqual([...shuffled].sort(), [...newest].sort());
  // Loaded again, or with stories in another order, the same seed gives the same order.
  assert.deepEqual(keys(run("prepare")(items.slice().reverse(), { order: "shuffle" }, 7)), shuffled);
  // A story that comes in later falls in somewhere; the others keep their order.
  const more = keys(run("prepare")([...items, story(99)], { order: "shuffle" }, 7));
  assert.deepEqual(more.filter((k) => !k.endsWith("/99")), shuffled);
  // Reshuffle: another seed, another order.
  assert.notDeepEqual(keys(run("prepare")(items.slice(), { order: "shuffle" }, 8)), shuffled);
});

test("RSS: a feed in another script keeps its stories; the same headline twice is one, a muted word mutes", () => {
  const { run } = load(RSS, { states: rssStates() });
  const titles = (list) => list.map((it) => it.title);
  // Kept as a-z0-9 alone, each of these titles folded to nothing and the feed was one story.
  const feed = ["東京で初雪", "大阪の桜が開花", "Москва: первый снег", "أخبار اليوم", "ข่าววันนี้", "Tin tức hôm nay"].map((title, i) => story(i, { title }));
  assert.equal(run("prepare")(feed.slice(), {}, 7).length, 6);
  // The same headline from two papers is still one story, the other counted under it.
  const twice = run("prepare")([story(1, { title: "東京で初雪" }), story(2, { title: "東京で初雪!" }), story(3, { title: "Tin tức hôm nay" }), story(4, { title: "tin tuc hom nay" })], {}, 7);
  assert.deepEqual(titles(twice), ["tin tuc hom nay", "東京で初雪!"]);
  assert.deepEqual(twice.map((it) => it.more), [1, 1]);
  // A word muted in that script mutes; stories with no title at all are not copies of each other.
  assert.deepEqual(titles(run("prepare")(feed.slice(), { mute: ["снег", "桜"] }, 7)).sort(), ["Tin tức hôm nay", "أخبار اليوم", "ข่าววันนี้", "東京で初雪"].sort());
  assert.equal(run("prepare")([story(1, { title: "" }), story(2, { title: "" }), story(3, { title: "!!!" })], {}, 7).length, 3);
});

test("RSS: every story the widget has now is kept as seen, however many, so none is new again at the next load", () => {
  const { run } = load(RSS, { states: rssStates() });
  const keys = (n, from = 0) => Array.from({ length: n }, (_, i) => `k${from + i}`);
  // Seven full feeds: 420 stories. All are seen after the load; with what was seen before, no more than that.
  const after = run("seenAfter")(keys(420), keys(300, 1000));
  assert.equal(after.length, 420);
  assert.ok(keys(420).every((k) => after.includes(k)));
  // Fewer than the cap: the rest of it is what was seen before, newest load first.
  const few = run("seenAfter")(keys(30), keys(500, 1000));
  assert.deepEqual([few.length, few[0], few[30], few.at(-1)], [400, "k0", "k1000", "k1369"]);
  assert.deepEqual([...run("seenAfter")(["a", "b"], ["b", "c"])], ["a", "b", "c"]);
});

test("RSS: Save and Read later keep the story; Undo puts an unsaved one back; opening a Read later story marks it read", async () => {
  const { w, on, writes, run } = load(RSS, { states: rssStates() });
  const it = story(1, { image: "https://img.example/1.jpg", summary: "long text", points: 3 });
  run("view").items = [it];
  const key = it.link;

  on.items.save(key);
  const [name, op, patch] = writes.shift();
  assert.deepEqual([name, op], ["saved", "patch"]);
  const kept = patch[key];
  assert.equal(typeof kept.at, "number");
  delete kept.at;
  // Enough to draw it once it has left the feed, and nothing more (no summary, no points).
  assert.deepEqual(kept, { title: "Story 1", link: key, source: "Example", site: "example.com", image: "https://img.example/1.jpg", date: it.date });

  on.items.later(key);
  const [lname, lop, lops] = writes.shift();
  assert.deepEqual([lname, lop, lops[0].op, lops[0].at], ["later", "ops", "insert", "start"]);
  assert.equal(lops[0].item.id.length, 11);
  assert.equal(lops[0].item.key, key);

  // As the host has them now.
  w.state.saved.value = { [key]: { ...kept, at: 5 } };
  w.state.later.value = [lops[0].item];
  // Twice in Read later adds nothing.
  on.items.later(key);
  assert.equal(writes.length, 0);

  // Opened: marked opened, and read in Read later.
  run("markRead")(key);
  assert.deepEqual(writes.map((x) => [x[0], x[1]]), [["opened", "patch"], ["later", "ops"]]);
  assert.deepEqual(writes[1][2], [{ op: "update", id: lops[0].item.id, patch: { done: writes[1][2][0].patch.done } }]);
  writes.length = 0;

  // Unsaved, then Undo: the story comes back as it was saved.
  on.items.unsave(key);
  assert.deepEqual(writes.shift(), ["saved", "patch", { [key]: null }]);
  w.state.saved.value = {};
  on.actions.undo();
  assert.deepEqual(writes.shift(), ["saved", "patch", { [key]: { ...kept, at: 5 } }]);

  // Out of Read later, then Undo: back where it was.
  on.items.unlater(key);
  assert.deepEqual(writes.shift(), ["later", "ops", [{ op: "remove", ids: [lops[0].item.id] }]]);
  w.state.later.value = [];
  on.actions.undo();
  assert.deepEqual(writes.shift(), ["later", "ops", [{ op: "insert", item: lops[0].item, at: 0 }]]);
});

test("RSS: a saved story is drawn from what was kept once the feed has dropped it; Read later lists those read last", () => {
  const { w, run } = load(RSS, { states: rssStates() });
  w.state.saved.value = { a: { title: "A", link: "a", at: 1 }, b: { title: "B", link: "b", at: 2, date: 9 } };
  assert.deepEqual(run("savedStories")().map((s) => [s.title, Number.isNaN(s.date) ? "NaN" : s.date]), [["B", 9], ["A", "NaN"]]);
  w.state.later.value = [{ id: "1", key: "x", title: "X", done: 5 }, { id: "2", key: "y", title: "Y" }];
  assert.deepEqual(run("laterStories")().map((s) => s.title), ["Y", "X"]);
  // The item menu: Save or Remove from saved, Read later or Remove, Hide on the feed.
  assert.equal(run("itemActionsOf")("y"), "save unlater hide");
  // Read there, it stays in Read later (with its tick) until taken out.
  assert.equal(run("itemActionsOf")("x"), "save unlater hide");
  assert.equal(run("itemActionsOf")("z"), "save later hide");
  assert.equal(run("itemActionsOf")("a", false), "unsave later");
});

test("RSS: entities a feed escaped once too often are decoded, once, and tags stay text", () => {
  // The HTML pass of the page, as far as these titles need it: one level of &amp;.
  const DOMParser = class { parseFromString(s) { return { body: { textContent: s.replace(/&amp;/g, "&") } }; } };
  const { run } = load(RSS, { states: rssStates(), extra: { DOMParser } });
  // VietNamNet: `&amp;apos;` inside CDATA reaches the page as text.
  assert.equal(run("plainTitle")("5 cầu thủ trẻ &amp;apos;mới toanh&amp;apos;"), "5 cầu thủ trẻ 'mới toanh'");
  const left = run("leftoverEntities");
  assert.equal(left("Tom &quot;&#8217;&#x2019;&lt;b&gt;"), "Tom \"’’<b>");
  // One level only, and what is not an entity stays as it was.
  assert.equal(left("&amp;apos; AT&T &bogus; &#0; &;"), "&apos; AT&T &bogus; &#0; &;");
  assert.equal(left("Plain title"), "Plain title");
  // Summaries too.
  assert.equal(run("summaryOf")("Đàn em &amp;apos;Hiệp đen&amp;apos;", "x").summary, "Đàn em 'Hiệp đen'");
});

test("RSS: Read later read more than a week ago leaves the list when the feeds load", () => {
  const { def, w, writes } = load(RSS, { states: rssStates() });
  const now = Date.now();
  w.state.later.value = [{ id: "old", key: "o", done: now - 8 * 864e5 }, { id: "new", key: "n", done: now - 864e5 }, { id: "open", key: "p" }];
  def.onData({ data: {}, config: { feeds: [] }, state: w.state, complete: true, mode: "card" });
  assert.deepEqual(writes.filter((x) => x[0] === "later"), [["later", "ops", [{ op: "remove", ids: ["old"] }]]]);
});

test("RSS: the manifest declares saved, later and seed as Settings shows them", () => {
  const m = JSON.parse(read("../../plugins/glyx.rss/manifest.json"));
  assert.deepEqual(m.state.saved, { scope: "plugin", kind: "user", shape: "map", label: { en: "Saved stories", vi: "Tin đã lưu" }, count: { en: "{n} saved", vi: "{n} tin đã lưu" } });
  assert.equal(m.state.later.shape, "list");
  assert.equal(m.state.later.kind, "user");
  assert.equal(m.state.seed.scope, "widget");
  assert.equal(m.config.order.default, "newest");
  for (const id of ["save", "unsave", "later", "unlater", "hide", "unhide"]) assert.ok(m.itemActions[id], id);
});

test("RSS: a world topic and one site come from the catalog, each story named by its site", () => {
  const { run } = load(RSS, { states: rssStates() });
  const resolve = run("resolveFeeds");
  const science = resolve({ source: "world", world: "science" });
  assert.deepEqual(science.map((f) => f.name), ["NASA", "ScienceDaily", "Quanta", "New Scientist", "BBC News", "The Guardian"]);
  assert.deepEqual(JSON.parse(JSON.stringify(resolve({ source: "site", site: "theverge" }))), [{ url: "https://www.theverge.com/rss/index.xml", name: "The Verge" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(resolve({ source: "site", site: "nope" }))), []);
  assert.deepEqual(JSON.parse(JSON.stringify(resolve({ source: "world", world: "nope" }))), []);
});

test("RSS: the manifest offers every topic and site of the catalog, may reach each feed's host, and has each as a choice of Feed URLs", () => {
  const m = JSON.parse(read("../../plugins/glyx.rss/manifest.json"));
  const { run } = load(RSS, { states: rssStates() });
  const [PAPERS, SITES, WORLD, CATEGORIES, TOPICS] = ["PAPERS", "SITES", "WORLD", "CATEGORIES", "TOPICS"].map((n) => run(n));
  assert.deepEqual(m.config.world.values, Object.keys(WORLD));
  assert.deepEqual(m.config.site.values, Object.keys(SITES));
  assert.deepEqual(Object.keys(m.config.site.labels), Object.keys(SITES));
  for (const v of ["world", "site"]) assert.ok(m.config.source.values.includes(v) && m.config.source.labels[v], v);
  const feeds = [
    ...Object.values(PAPERS).map((p) => p.home),
    ...Object.values(SITES).map((s) => s.home),
    ...[WORLD, CATEGORIES, TOPICS].flatMap((group) => Object.values(group).flat().map(([, url]) => url)),
  ];
  const net = new Set(m.permissions.net);
  for (const url of feeds) assert.ok(net.has(new URL(url).hostname), `${new URL(url).hostname} is not in net`);
  // Every paper's and site's feed is a choice, and each choice once, with a name.
  const choices = m.config.feeds.choices;
  const values = choices.map((c) => c.value);
  assert.equal(new Set(values).size, values.length);
  for (const url of [...Object.values(PAPERS).map((p) => p.home), ...Object.values(WORLD).flat().map(([, u]) => u)]) assert.ok(values.includes(url), url);
  for (const c of choices) assert.ok(c.label && new URL(c.value).protocol === "https:", c.value);
  assert.equal(m.config.feeds.suggest, "feed");
});

test("RSS: an address that is a web page reads the feed the page links to; one elsewhere is named", async () => {
  const { run } = load(RSS, { states: rssStates() });
  const page = (head) => `<!DOCTYPE html><html><head>${head}</head><body><link rel="alternate" type="application/rss+xml" href="/not-this"></body></html>`;
  const pageFeed = run("pageFeed");
  assert.equal(pageFeed(page(`<link rel="stylesheet" href="/a.css"><link rel='alternate home' type='application/atom+xml' href='feed.xml?a=1&amp;b=2'>`), "https://site.example/news/"), "https://site.example/news/feed.xml?a=1&b=2");
  assert.equal(pageFeed(page(`<link rel="alternate" type="application/json+oembed" href="/o">`), "https://site.example/"), null);
  assert.equal(run("isPage")("﻿ <!doctype html><html>"), true);
  assert.equal(run("isPage")(`<?xml version="1.0"?><rss>`), false);

  const feedText = run("feedText");
  const sites = {
    "https://site.example/": { status: 200, text: page(`<link rel="alternate" type="application/rss+xml" href="/rss">`), url: "https://site.example/" },
    "https://site.example/rss": { status: 200, text: "<rss><channel></channel></rss>" },
    "https://other.example/": { status: 200, text: page(`<link rel="alternate" type="application/rss+xml" href="https://feeds.elsewhere.example/x">`) },
    "https://plain.example/": { status: 200, text: page("") },
    "https://feed.example/rss": { status: 200, text: "<rss></rss>" },
  };
  const fetch = async (url) => {
    if (url.includes("elsewhere")) throw Object.assign(new Error("blocked"), { code: "NET_BLOCKED" });
    return sites[url] || { status: 404, text: "" };
  };
  assert.equal(await feedText(fetch, "https://feed.example/rss"), "<rss></rss>");
  assert.equal(await feedText(fetch, "https://site.example/"), "<rss><channel></channel></rss>");
  await assert.rejects(feedText(fetch, "https://other.example/"), /https:\/\/feeds\.elsewhere\.example\/x/);
  await assert.rejects(feedText(fetch, "https://plain.example/"), /a web page, not a feed/);
  await assert.rejects(feedText(fetch, "https://missing.example/"), /HTTP 404/);
});

test("Monitor: a target's URL offers well-known services, each named, and the servers the app finds", () => {
  const m = JSON.parse(read("../../plugins/glyx.monitor/manifest.json"));
  const url = m.config.targets.item.url;
  assert.equal(url.suggest, "server");
  const values = url.choices.map((c) => c.value);
  assert.equal(new Set(values).size, values.length);
  for (const c of url.choices) {
    // An address of its own, reached by $config.targets.url; the pick names the target as the choice is named.
    assert.ok(new URL(c.value).protocol === "https:" && c.label && c.detail.en && c.detail.vi, c.value);
    assert.deepEqual(c.set, { name: c.label });
  }
  assert.ok(m.permissions.net.includes("$config.targets.url") && m.permissions["net.lan"]);
  assert.ok(m.config.targets.description.en && m.config.targets.description.vi);
});

const HN = ["../../plugins/glyx.hackernews/main.js"];
const hnStory = (id, extra = {}) => ({ id, type: "story", title: `HN ${id}`, url: `https://x.example/${id}`, score: id * 10, descendants: id, by: "pg", time: 1_700_000_000 + id, ...extra });

test("Hacker News: as the feed ranks them by default, cut to the limit; shuffled from the 30 by the seed", () => {
  const { run } = load(HN, { states: { read: {}, saved: {}, seed: 3 } });
  const data = Array.from({ length: 30 }, (_, i) => hnStory(i + 1));
  const ids = (list) => list.map((s) => s.id);
  const arrange = run("arrange");
  assert.deepEqual(ids(arrange(data, { limit: 5, order: "feed" }, 3)), [1, 2, 3, 4, 5]);
  const shuffled = ids(arrange(data, { limit: 5, order: "shuffle" }, 3));
  assert.equal(shuffled.length, 5);
  assert.notDeepEqual(shuffled, [1, 2, 3, 4, 5]);
  assert.deepEqual(ids(arrange(data.slice().reverse(), { limit: 5, order: "shuffle" }, 3)), shuffled);
  assert.notDeepEqual(ids(arrange(data, { limit: 30, order: "shuffle" }, 4)), ids(arrange(data, { limit: 30, order: "shuffle" }, 3)));
});

test("Hacker News: Save keeps what the row shows; a saved story can be unsaved after it left the feed; opened stories are marks", () => {
  const data = [hnStory(1), hnStory(2, { kids: [1, 2, 3], text: "long" })];
  const { w, on, writes, run } = load(HN, { states: { read: {}, saved: {}, seed: 3 }, data });
  on.items.save("2");
  const [name, op, patch] = writes.shift();
  assert.deepEqual([name, op], ["saved", "patch"]);
  const kept = patch["2"];
  assert.equal(typeof kept.at, "number");
  delete kept.at;
  assert.deepEqual(kept, { id: 2, type: "story", title: "HN 2", url: "https://x.example/2", score: 20, descendants: 2, by: "pg", time: 1_700_000_002 });
  w.state.saved.value = { 2: { ...kept, at: 1 } };
  // Twice saves nothing more.
  on.items.save("2");
  assert.equal(writes.length, 0);
  w.data = [];
  on.items.unsave("2");
  assert.deepEqual(writes.shift(), ["saved", "patch", { 2: null }]);
  run("markRead")(5);
  const [rname, rop, rpatch] = writes.shift();
  assert.deepEqual([rname, rop, Object.keys(rpatch)], ["read", "patch", ["5"]]);
  assert.equal(typeof rpatch[5], "number");
});

test("Hacker News: the manifest has storage and declares read (7 days, 500) and saved", () => {
  const m = JSON.parse(read("../../plugins/glyx.hackernews/manifest.json"));
  assert.equal(m.permissions.storage, true);
  assert.deepEqual([m.state.read.scope, m.state.read.kind, m.state.read.shape, m.state.read.maxAge, m.state.read.max], ["plugin", "state", "map", "7d", 500]);
  assert.deepEqual([m.state.saved.scope, m.state.saved.kind, m.state.saved.shape], ["plugin", "user", "map"]);
  assert.equal(m.config.order.default, "feed");
});

const VOCAB = ["../../packages/cleon.vocab/main.js"];
test("Vocabulary: a word is known, learning or new; marking one takes it out of the other; the renamed ids go too", () => {
  const page = load(VOCAB, {
    variant: "grid",
    states: { known: ["a", "old-b"], learning: ["c"], daily: null, voiceHint: false, at: null, seed: 1 },
    extra: { VocabWriting: { el: node }, VocabSpeech: { onVoices() {}, stop() {}, speak() {} } },
  });
  const { w, writes, run, on } = page;
  page.win.__state = w.state;
  run("Object.assign(st, __state); pack = { renamed: { 'old-b': 'b' } }; readKnown();");
  const stateOf = run("stateOf");
  assert.deepEqual(["a", "b", "c", "d"].map((id) => stateOf(id)), ["known", "known", "learning", "new"]);

  // Known to learning: out of known (with the id it had before), into learning.
  run("toggleLearning")("b");
  assert.deepEqual(writes.splice(0), [["known", "ops", [{ op: "remove", values: ["b", "old-b"] }]], ["learning", "ops", [{ op: "add", values: ["b"] }]]]);
  // Learning to known, from the item menu.
  on.items.known("c");
  assert.deepEqual(writes.splice(0), [["learning", "ops", [{ op: "remove", values: ["c"] }]], ["known", "ops", [{ op: "add", values: ["c"] }]]]);
  // New to learning, and back to new.
  on.items.learning("d");
  assert.deepEqual(writes.splice(0), [["learning", "ops", [{ op: "add", values: ["d"] }]]]);
  w.state.learning.value = ["d"];
  run("readKnown()");
  on.items.unlearning("d");
  assert.deepEqual(writes.splice(0), [["learning", "ops", [{ op: "remove", values: ["d"] }]]]);
  // What it is already writes nothing.
  on.items.known("a");
  assert.equal(writes.length, 0);
});

test("Vocabulary: Reshuffle gives the widget a new seed and the words a new order", () => {
  const page = load(VOCAB, {
    variant: "card",
    states: { known: [], learning: [], daily: null, voiceHint: false, at: null, seed: 1 },
    extra: { VocabWriting: { el: node }, VocabSpeech: { onVoices() {}, stop() {}, speak() {} } },
  });
  const { w, writes, run, on } = page;
  page.win.__state = w.state;
  run("Object.assign(st, __state); pack = { id: 'en', system: 'cefr' }; lvl = { id: 'a1' }; words = Array.from({ length: 40 }, (_, i) => ({ id: 'w' + i })); cfg = { order: 'shuffle' }; seed = 1; buildOrder();");
  const before = run("order.slice()");
  on.actions.reshuffle();
  const [name, op, value] = writes.shift();
  assert.deepEqual([name, op], ["seed", "set"]);
  assert.equal(typeof value, "number");
  page.win.__seed = value === 1 ? 2 : value;
  run("seed = __seed; buildOrder();");
  assert.notDeepEqual(run("order.slice()"), before);
  // As listed, a seed changes nothing.
  run("cfg = { order: 'list' }; buildOrder();");
  assert.deepEqual(run("order.slice()"), Array.from({ length: 40 }, (_, i) => `w${i}`));
});

test("Vocabulary: the manifest declares learning by language, with its count", () => {
  const m = JSON.parse(read("../../packages/cleon.vocab/manifest.json"));
  assert.deepEqual(m.state.learning, { scope: "plugin", kind: "user", shape: "set", key: "learning:*", label: { en: "Learning", vi: "Đang học" }, count: { en: "{n} learning", vi: "{n} từ đang học" } });
  for (const id of ["learning", "unlearning"]) assert.ok(m.itemActions[id], id);
  assert.equal(m.actions.learning.kind, "toggle");
  assert.equal(m.actions.reshuffle.hidden, true);
});
