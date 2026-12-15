// node --test test/sdk/glyx.picture-of-the-day.test.mjs
// glyx.picture-of-the-day: Bing's archive, APOD's feed on science.nasa.gov and Wikipedia's featured
// feed (its Commons picture), the credit each gives, the day in the user's time zone, ‹ › and the
// glance. The page runs in a bare VM with a host that records its widget; the fixtures are real
// answers fetched on 2026-11-09 (APOD's feed cut to six items, the Wikipedia feeds to `image`).
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const dir = "fixtures/glyx.picture-of-the-day/";
const fixture = (name) => (name.endsWith(".json") ? JSON.parse(read(dir + name)) : read(dir + name));

/** An element that takes whatever the page does to it. */
function node() {
  const n = {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [], hidden: false, textContent: "",
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append(...c) { for (const x of c) typeof x === "string" ? (n.textContent += x) : n.children.push(x); }, prepend() {}, replaceChildren(...c) { n.children = c; }, remove() {}, after() {},
    setAttribute() {}, removeAttribute(k) { if (k === "src") n.src = undefined; }, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {},
  };
  return n;
}

function load({ locale = "en-US", timeZone = "UTC" } = {}) {
  const on = { actions: {} };
  const updates = {};
  const els = {};
  const opened = [];
  let invalidated = [];
  const w = { state: {}, data: null, invalidate: (r) => invalidated.push(r) };
  let def;
  const html = node();
  const win = {
    URL, URLSearchParams, Intl, console,
    document: {
      getElementById: (id) => (els[id] ??= node()), querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: html, addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      actions: { on: (id, cb) => (on.actions[id] = cb), update: (id, patch) => (updates[id] = { ...updates[id], ...patch }) },
      t: (s) => (typeof s === "string" ? s : s[locale.slice(0, 2)] ?? s.en), locale, timeZone, size: {}, mode: "card",
      setStatus() {}, openUrl: (u) => (opened.push(u), Promise.resolve()), fit() {},
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.picture-of-the-day/main.js"), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, w, on, updates, els, html, opened, run, invalidated: () => invalidated };
}

const ctx = (config, view, answers) => {
  const urls = [];
  const answer = (url) => {
    urls.push(url);
    for (const [t, a] of answers) if (t(url)) return a;
    throw Object.assign(new Error("HTTP 404"), { code: "HTTP_ERROR" });
  };
  return {
    urls,
    args: {
      config, view,
      fetchJson: async (url) => JSON.parse(JSON.stringify(answer(url))),
      fetch: async (url) => ({ status: 200, text: answer(url), headers: {}, url }),
    },
  };
};

test("Bing: eight days newest first, the caption and credit split from its copyright, both cuts, the edition", async () => {
  const { def, run } = load();
  const c = ctx({ source: "bing" }, { today: "2026-11-09", offset: 0 }, [[(u) => u.includes("HPImageArchive"), fixture("bing-en-us.json")]]);
  const data = await def.source.load(c.args);
  assert.equal(c.urls[0], "https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=en-US");
  assert.equal(data.source, "bing");
  assert.equal(data.days.length, 8);
  const d = data.days[0];
  assert.equal(d.date, "2026-11-08");
  assert.equal(d.title, "A celebration that shines");
  assert.equal(d.caption, "Lanterns for Diwali, Mumbai, Maharashtra, India");
  assert.equal(d.credit, "© Dinodia Photo/Getty Images");
  assert.equal(d.image, "https://www.bing.com/th?id=OHR.DiwaliLamps_EN-US0788074051_1920x1080.jpg");
  assert.equal(d.portrait, "https://www.bing.com/th?id=OHR.DiwaliLamps_EN-US0788074051_1080x1920.jpg");
  assert.match(d.page, /^https:\/\/www\.bing\.com\/search\?/);
  assert.ok(data.days.every((x, i, a) => !i || a[i - 1].date > x.date));
  // The region's edition when Bing has it, the United States' otherwise.
  assert.equal(run("marketOf")({}, "en-GB"), "en-GB");
  assert.equal(run("marketOf")({}, "vi-VN"), "en-US");
  assert.equal(run("marketOf")({ market: "ja-JP" }, "vi-VN"), "ja-JP");
  assert.equal(run("marketOf")({ market: "xx" }, "en-AU"), "en-AU");
});

test("Bing: an edition that titles every picture Info has the caption as its title; nothing usable is an error", async () => {
  const { run } = load();
  const days = run("fromBing")(fixture("bing-vi-vn.json"));
  assert.ok(days.length > 0, "the edition has pictures to check");
  assert.ok(days.every((d) => d.title !== "Info" && d.title && d.caption === "" && d.credit.startsWith("©")));
  assert.equal(days[0].title, "Flamingos in Ebro Delta Natural Park, Catalonia, Spain");
  assert.throws(() => run("fromBing")({ images: [] }), /Bing sent no picture/);
  assert.throws(() => run("fromBing")(null), /Bing sent no picture/);
  // A credit with parentheses of its own, and a caption without any credit.
  assert.deepEqual({ ...run("splitCopyright")("A (B) place (© Someone (Agency)/Getty)") }, { caption: "A (B) place", credit: "© Someone (Agency)/Getty" });
  assert.deepEqual({ ...run("splitCopyright")("Just a place") }, { caption: "Just a place", credit: "" });
});

test("APOD: the feed's pictures at 1600 px, titles and credits decoded, the explanation trimmed, dates in Washington", async () => {
  const { def } = load();
  const c = ctx({ source: "apod" }, { today: "2026-11-09", offset: 0 }, [[(u) => u === "https://science.nasa.gov/feed/apod-basic/", fixture("apod-basic.xml")]]);
  const data = await def.source.load(c.args);
  assert.equal(data.days.length, 6);
  const d = data.days[0];
  assert.equal(d.date, "2026-11-08");
  assert.equal(d.title, "Major Fireball Meteor");
  assert.equal(d.credit, "© Ollie Taylor");
  assert.equal(d.image, "https://assets.science.nasa.gov/dynamicimage/assets/science/cds/apod/apod/2026/november/meteor2017_Taylor_1200.jpg?w=1600&h=1600&fit=clip");
  assert.equal(d.page, "https://science.nasa.gov/image-article/apod-2026-november-8-major-fireball-meteor/");
  assert.match(d.caption, /^The sky glows with soft pinkish colors/);
  assert.ok(!/Explanation:|Tomorrow's picture|<a /.test(d.caption));
  assert.ok(d.caption.length <= 600);
  assert.equal(d.video, false);
  assert.equal(data.days.find((x) => x.date === "2026-10-24").title, "Rosetta's Selfie");
  // "<em>Image Credit:</em> NASA, …" loses its label.
  assert.ok(!/^image credit/i.test(data.days.find((x) => x.title.startsWith("Sonified")).credit));
  assert.ok(data.days.every((x, i, a) => !i || a[i - 1].date > x.date));
});

test("APOD: an item without a picture (a video) keeps its page; a feed without items is an error", async () => {
  const { run } = load();
  const xml = `<rss><channel><item><title>A Video</title><link>https://science.nasa.gov/image-article/apod-x/</link><pubDate>Mon, 09 Nov 2026 05:05:00 +0000</pubDate><apod:hdurl>https://assets.science.nasa.gov/x/clip.mp4</apod:hdurl><apod:credit><![CDATA[<a href="https://x">Some One</a>]]></apod:credit></item><item><title>No date</title></item></channel></rss>`;
  const days = run("fromApod")(xml);
  assert.equal(days.length, 1);
  assert.equal(days[0].video, true);
  assert.equal(days[0].image, "");
  assert.equal(days[0].credit, "Some One");
  assert.equal(days[0].date, "2026-11-09");
  assert.throws(() => run("fromApod")("<rss></rss>"), /NASA APOD sent no picture/);
  assert.throws(() => run("fromApod")("<html>Bad gateway</html>"), /NASA APOD sent no picture/);
  assert.equal(run("apodImage")("http://insecure/x.jpg"), "");
  assert.equal(run("apodImage")("https://assets.science.nasa.gov/content/dam/x.jpg?w=1200"), "https://assets.science.nasa.gov/content/dam/x.jpg?w=1200");
});

test("Wikimedia: the day the view points at, from the Wikipedia of the app's language, at 1280 px, with author and license", async () => {
  const vi = load({ locale: "vi-VN", timeZone: "Asia/Ho_Chi_Minh" });
  const c = ctx({ source: "wikimedia" }, { today: "2026-11-09", offset: 1 }, [[(u) => u.includes("/feed/featured/2026/11/08"), fixture("wikimedia-vi-2026-11-08.json")]]);
  const data = await vi.def.source.load(c.args);
  assert.equal(c.urls[0], "https://vi.wikipedia.org/api/rest_v1/feed/featured/2026/11/08");
  assert.equal(data.days.length, 1);
  const d = data.days[0];
  assert.equal(d.date, "2026-11-08");
  assert.equal(d.title, "002 Asian green bee-eaters in Keoladeo National Park Photo by Giles Laurent");
  assert.equal(d.credit, "Giles Laurent · CC BY-SA 4.0");
  assert.match(d.image, /^https:\/\/(thumb|upload)\.wikimedia\.org\/.*\/1280px-/);
  assert.match(d.page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);

  const en = load();
  const c2 = ctx({ source: "wikimedia" }, { today: "2026-11-09", offset: 0 }, [[(u) => u.startsWith("https://en.wikipedia.org/api/rest_v1/feed/featured/2026/11/09"), fixture("wikimedia-en-2026-11-09.json")]]);
  const himalaya = (await en.def.source.load(c2.args)).days[0];
  assert.equal(himalaya.title, "Panorama of Himalayas from Ranikhet, Uttarakhand, India");
  assert.match(himalaya.caption, /^Panoramic view of the Kumaon Himalaya/);
  assert.equal(himalaya.credit, "Original: Harshit SR Derivative work: UnpetitproleX · CC BY-SA 4.0");
});

test("Wikimedia: picture sizes, videos, and a day without a picture", () => {
  const { run } = load();
  const thumb = "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4d/A.jpg/960px-A.jpg?utm_source=x";
  assert.equal(run("commonsImage")({ thumbnail: { source: thumb }, image: { source: "https://upload.wikimedia.org/A.jpg", width: 7570 } }), "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4d/A.jpg/1280px-A.jpg?utm_source=x");
  assert.equal(run("commonsImage")({ thumbnail: { source: thumb }, image: { source: "https://upload.wikimedia.org/A.jpg", width: 900 } }), "https://upload.wikimedia.org/A.jpg");
  assert.equal(run("commonsImage")({}), "");
  const video = run("fromWikimedia")({ image: { title: "File:Sea_turtle.webm", thumbnail: { source: thumb }, file_page: "https://commons.wikimedia.org/wiki/File:Sea_turtle.webm" } }, "2026-11-09", "en")[0];
  assert.equal(video.video, true);
  assert.equal(video.title, "Sea turtle");
  assert.ok(video.image);
  assert.throws(() => run("fromWikimedia")({ tfa: {} }, "2026-11-09", "en"), /Wikimedia Commons has no picture for November 9, 2026/);
});

test("Keys and the day: Bing by edition and today, APOD by today, Wikimedia by the day shown; today follows host.timeZone", () => {
  const { def, run, invalidated } = load({ timeZone: "Asia/Ho_Chi_Minh" });
  assert.deepEqual(def.source.key({ source: "bing", market: "en-GB" }, { view: { today: "2026-11-09", offset: 3 } }), ["bing", "en-GB", "2026-11-09"]);
  assert.deepEqual(def.source.key({ source: "apod" }, { view: { today: "2026-11-09", offset: 3 } }), ["apod", "", "2026-11-09"]);
  assert.deepEqual(def.source.key({ source: "wikimedia" }, { view: { today: "2026-03-01", offset: 1 } }), ["wikimedia", "en", "2026-02-28"]);
  assert.equal(run("daysBefore")("2024-03-01", 1), "2024-02-29");
  assert.equal(run("daysBefore")("2026-01-01", 1), "2025-12-31");
  // 17:00 UTC is midnight in Hà Nội: a new day, back to its newest picture.
  assert.equal(run("todayOf")(new Date(Date.UTC(2026, 10, 8, 17, 0)), "Asia/Ho_Chi_Minh"), "2026-11-09");
  run("today = '2026-11-08'; offset = 2");
  def.onTick({ now: new Date(Date.UTC(2026, 10, 8, 16, 59)) });
  assert.deepEqual(invalidated(), []);
  def.onTick({ now: new Date(Date.UTC(2026, 10, 8, 17, 0)) });
  assert.deepEqual(invalidated(), ["view"]);
  assert.equal(run("today"), "2026-11-09");
  assert.equal(run("offset"), 0);
});

test("‹ ›: through Bing's days and no further; Commons 30 days back; the pager and Open follow", async () => {
  const { def, w, on, run, updates, els, opened } = load();
  run("today = '2026-11-09'");
  const data = await def.source.load(ctx({ source: "bing" }, { today: "2026-11-09", offset: 0 }, [[() => true, fixture("bing-en-us.json")]]).args);
  w.data = data;
  const render = () => def.render({ data, config: { source: "bing" }, size: { px: { width: 600, height: 300 } }, changed: ["data"] });
  render();
  assert.deepEqual({ ...updates.day }, { text: "Nov 8", first: false, last: true, disabled: false });
  assert.equal(els.img.src, data.days[0].image);
  assert.match(els.cCredit.textContent, /^© Dinodia Photo\/Getty Images · Bing · November 8, 2026$/);
  // › at the newest does nothing; ‹ seven times reaches the oldest, an eighth does nothing.
  on.actions.day("next");
  assert.equal(run("offset"), 0);
  for (let i = 0; i < 8; i++) on.actions.day("prev");
  assert.equal(run("offset"), 7);
  render();
  assert.equal(updates.day.first, true);
  assert.equal(els.cTitle.textContent, data.days[7].title);
  on.actions.open();
  assert.deepEqual(opened, [data.days[7].page]);
  // A card taller than wide shows Bing's portrait cut.
  def.render({ data, config: {}, size: { px: { width: 300, height: 600 } }, changed: ["size"] });
  assert.equal(els.img.src, data.days[7].portrait);

  // Commons: a day per load, 30 back at most.
  run("offset = 0");
  w.data = { source: "wikimedia", days: [{ date: "2026-11-09", title: "x", caption: "", credit: "", image: "", page: "https://commons.wikimedia.org/x", video: false }] };
  for (let i = 0; i < 40; i++) on.actions.day("prev");
  assert.equal(run("offset"), 29);
  assert.equal(updates.day.text, "Oct 11");
});

test("No picture: a video says where to watch it, a failed picture where to open it", () => {
  const { def, run, els, html } = load();
  run("today = '2026-11-09'");
  const video = { source: "apod", days: [{ date: "2026-11-09", title: "A Video", caption: "", credit: "", image: "", page: "https://science.nasa.gov/x", video: true }] };
  def.render({ data: video, config: { caption: "hover" }, size: {}, changed: ["data"] });
  assert.equal(els.ph.hidden, false);
  assert.match(els.ph.children[1].textContent, /watch it on NASA APOD/);
  assert.equal(html.dataset.caption, "hover");
  const pic = { source: "bing", days: [{ date: "2026-11-09", title: "P", caption: "", credit: "", image: "https://www.bing.com/th?id=x_1920x1080.jpg", page: "https://www.bing.com", video: false }] };
  def.render({ data: pic, config: {}, size: {}, changed: ["data"] });
  assert.equal(els.ph.hidden, true);
  els.img.onerror();
  assert.equal(els.ph.hidden, false);
  assert.match(els.ph.children[1].textContent, /did not load: open it on Bing/);
});

test("Glance: the day, the title, the credit in the tooltip; nothing without data", async () => {
  const { def, run } = load({ locale: "vi-VN" });
  run("today = '2026-11-09'; offset = 0");
  const data = await def.source.load(ctx({ source: "bing" }, { today: "2026-11-09", offset: 0 }, [[() => true, fixture("bing-en-us.json")]]).args);
  const g = def.glance({ data });
  assert.equal(g.text, "8/11");
  assert.equal(g.sub, "A celebration that shines");
  assert.equal(g.tooltip, "A celebration that shines\n© Dinodia Photo/Getty Images");
  assert.equal(def.glance({ data: null }), null);
  const long = { source: "apod", days: [{ date: "2026-11-09", title: "x".repeat(300), credit: "y".repeat(300) }] };
  const gl = def.glance({ data: long });
  assert.ok(gl.sub.length <= 78 && gl.tooltip.length <= 120);
});
