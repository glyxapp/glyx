// node --test test/shell/feed-suggest.test.mjs
// The settings form's suggestions for a feed option (src/feed-suggest.js): a site's address typed
// where a feed goes, the feeds the app found on it (feed_find) as picks, and what it says when it
// finds none or cannot open the site.
import test from "node:test";
import assert from "node:assert/strict";
import { feedSuggest, joinSuggest, siteOf } from "../../src/feed-suggest.js";

const SPEC = { type: "url[]", suggest: "feed" };

test("a site is read from an address, and only from one", () => {
  assert.equal(siteOf("theverge.com"), "theverge.com");
  assert.equal(siteOf(" https://www.theverge.com/tech "), "theverge.com");
  assert.equal(siteOf("http://dantri.com.vn"), "dantri.com.vn");
  for (const not of ["", "news", "the verge", "theverge.c", "ftp://a.example", "javascript:alert(1)", "user@a.example"]) assert.equal(siteOf(not), null, not);
});

test("the feeds found are picks; the app is asked once per address, as it was typed", async () => {
  const calls = [];
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    return [{ url: "https://www.theverge.com/rss/index.xml", title: "The Verge" }, { url: "https://www.theverge.com/rss/ai/index.xml", title: "" }];
  };
  const s = feedSuggest(invoke, "en");
  const out = await s.find("feeds", SPEC, " theverge.com ");
  assert.deepEqual(calls, [["feed_find", { address: "theverge.com" }]]);
  assert.deepEqual(out, [
    { label: "The Verge", detail: "https://www.theverge.com/rss/index.xml", value: "https://www.theverge.com/rss/index.xml" },
    // No title: named by its site.
    { label: "theverge.com", detail: "https://www.theverge.com/rss/ai/index.xml", value: "https://www.theverge.com/rss/ai/index.xml" },
  ]);
  await s.find("feeds", SPEC, "TheVerge.com");
  assert.equal(calls.length, 1);
  assert.equal(s.busy("feeds", SPEC, "theverge.com"), "Looking for feeds on theverge.com…");
  assert.equal(s.busy("feeds", SPEC, "verge"), null);
  assert.equal(s.delay("feeds", SPEC), 600);
  // Other options, and words that are not an address, ask nothing.
  assert.deepEqual(await s.find("location", { suggest: "place" }, "theverge.com"), []);
  assert.deepEqual(await s.find("feeds", SPEC, "verge"), []);
  assert.equal(calls.length, 1);
});

test("none found and a site that cannot be opened are said, in the user's language; the feed itself typed offers nothing", async () => {
  assert.deepEqual(await feedSuggest(async () => [], "vi-VN").find("feeds", SPEC, "example.com"), [{ label: "Không tìm thấy feed nào trên example.com", note: true }]);
  let n = 0;
  const failing = feedSuggest(async () => {
    n++;
    throw new Error("Cannot download");
  }, "en");
  assert.deepEqual(await failing.find("feeds", SPEC, "down.example"), [{ label: "Could not open down.example", note: true }]);
  // A failure is asked again next time.
  await failing.find("feeds", SPEC, "down.example");
  assert.equal(n, 2);
  const itself = feedSuggest(async () => [{ url: "https://hnrss.org/frontpage", title: "Hacker News" }], "en");
  assert.deepEqual(await itself.find("feeds", SPEC, "hnrss.org/frontpage/"), []);
});

test("joined, each answers for its own options", async () => {
  const place = { linked: (k, spec) => (spec.suggest === "place" ? ["latitude"] : []), find: async (k, spec) => (spec.suggest === "place" ? [{ label: "Hue" }] : []) };
  const feed = feedSuggest(async () => [{ url: "https://a.example/feed", title: "A" }], "en");
  const s = joinSuggest(place, feed);
  assert.deepEqual(await s.find("location", { suggest: "place" }, "Hue"), [{ label: "Hue" }]);
  assert.deepEqual((await s.find("feeds", SPEC, "a.example")).map((x) => x.value), ["https://a.example/feed"]);
  assert.deepEqual(s.linked("location", { suggest: "place" }), ["latitude"]);
  assert.equal(s.delay("location", { suggest: "place" }), undefined);
  assert.equal(s.delay("feeds", SPEC), 600);
  assert.equal(s.busy("location", { suggest: "place" }, "Hue"), null);
});
