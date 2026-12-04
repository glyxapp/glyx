// node --test test/sdk/glyx.tv.test.mjs
// TV (plugins/glyx.tv/youtube.js): a channel written as an @handle is read from its page once, its
// UC id kept in the plugin's storage with the time, so the host does not keep (and hand the page
// again) the channel's 1 MB page; the page is read again after a month, or at most daily when the
// channel's feed 404s, and a failed read never loses the kept id. The page runs in a bare VM with a
// host that records what it is asked, as test/sdk/plugins.test.mjs does.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const A = "UC" + "a".repeat(22);
const B = "UC" + "b".repeat(22);

/**
 * youtube.js loaded; `pages` answers each URL (a function of how many times it was asked); with
 * `clock`, its Date.now is `clock.now`.
 */
function load(pages, storage = new Map(), clock = null) {
  const fetched = [];
  const win = {
    URL, URLSearchParams, console, JSON, Promise, Number,
    Date: clock ? { now: () => clock.now, parse: Date.parse } : Date,
    // The feed's XML is not read here: an empty document is enough for the calls under test.
    DOMParser: class {
      parseFromString() {
        return { getElementsByTagName: () => [] };
      }
    },
    host: {
      hash: (s) => `h(${s})`,
      fetch: async (url, opts) => {
        fetched.push([url, opts?.cacheTtl]);
        const n = fetched.filter(([u]) => u === url).length;
        const page = Object.entries(pages).find(([k]) => url.includes(k))?.[1];
        return page ? page(n) : { status: 404, text: "" };
      },
      storage: {
        get: async (k) => storage.get(k) ?? null,
        set: async (k, v) => void storage.set(k, v),
        delete: async (k) => void storage.delete(k),
      },
    },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(read("../../plugins/glyx.tv/youtube.js"), win);
  return { yt: win.yt, fetched, storage };
}

const channelPage = (id) => () => ({ status: 200, text: `<link rel="canonical" href="https://www.youtube.com/channel/${id}">` });
const feed = () => ({ status: 200, text: "<feed/>" });

const DAY = 864e5;
const ago = (days) => Date.now() - days * DAY;
const pagesOf = (fetched, h) => fetched.filter(([u]) => u.includes(`/${h}`)).length;
const notFound = () => ({ status: 404, text: "" });

test("a handle's page is fetched once, uncached, and its id kept in storage with the time", async () => {
  const { yt, fetched, storage } = load({ "/@news": channelPage(A), [`channel_id=${A}`]: feed });
  const t = yt.parseLink("@news");
  const [a, b] = await Promise.all([yt.channelId(t), yt.channelId(t)]);
  assert.equal(a, A);
  assert.equal(b, A);
  await yt.latest(t);
  await yt.playable(t);
  const pages = fetched.filter(([u]) => u.includes("/@news"));
  assert.deepEqual(pages, [["https://www.youtube.com/@news", "0"]]);
  const kept = storage.get("channel.h(@news)");
  assert.equal(kept.id, A);
  assert.ok(Date.now() - kept.at < 5000);
});

test("a kept id younger than a month is used without the page", async () => {
  const { yt, fetched } = load({ [`channel_id=${A}`]: feed }, new Map([["channel.h(@news)", { id: A, at: ago(29) }]]));
  assert.equal(await yt.channelId(yt.parseLink("@news")), A);
  assert.ok(!fetched.some(([u]) => u.includes("/@news")));
});

test("a kept id older than a month reads the page once, and takes the channel the handle moved to", async () => {
  const { yt, fetched, storage } = load({ "/@news": channelPage(B), [`channel_id=${B}`]: feed }, new Map([["channel.h(@news)", { id: A, at: ago(31) }]]));
  const t = yt.parseLink("@news");
  assert.equal(await yt.channelId(t), B);
  await yt.latest(t);
  assert.equal(await yt.channelId(t), B);
  assert.equal(pagesOf(fetched, "@news"), 1);
  assert.ok(!fetched.some(([u]) => u.includes(A)));
  assert.equal(storage.get("channel.h(@news)").id, B);
});

test("a bare id kept before the time was is read again, and stands if the page has none", async () => {
  const { yt, fetched, storage } = load({ "/@news": () => ({ status: 200, text: "<html>consent</html>" }) }, new Map([["channel.h(@news)", A]]));
  const t = yt.parseLink("@news");
  assert.equal(await yt.channelId(t), A);
  assert.equal(await yt.channelId(t), A);
  assert.equal(pagesOf(fetched, "@news"), 1);
  assert.equal(storage.get("channel.h(@news)"), A);
});

test("a feed that 404s reads the page again and follows the handle to its new channel", async () => {
  const { yt, fetched, storage } = load({ "/@news": channelPage(B), [`channel_id=${B}`]: feed }, new Map([["channel.h(@news)", { id: A, at: ago(2) }]]));
  await yt.latest(yt.parseLink("@news"));
  assert.equal(storage.get("channel.h(@news)").id, B);
  assert.deepEqual(fetched.map(([u]) => u.replace("https://www.youtube.com", "")), [
    `/feeds/videos.xml?channel_id=${A}`,
    "/@news",
    `/feeds/videos.xml?channel_id=${B}`,
  ]);
});

test("a feed that keeps answering 404 reads the page at most once, also for callers at once", async () => {
  const { yt, fetched, storage } = load({ "/@gone": channelPage(A), [`channel_id=${A}`]: notFound }, new Map([["channel.h(@gone)", { id: A, at: ago(2) }]]));
  const t = yt.parseLink("@gone");
  await Promise.all([1, 2, 3].map(() => assert.rejects(yt.latest(t), (e) => e.code === "HTTP")));
  for (let i = 0; i < 3; i++) await assert.rejects(yt.latest(t), (e) => e.code === "HTTP");
  assert.equal(pagesOf(fetched, "@gone"), 1);
  // The same id, read again: its time is new, so the next page waits a day too.
  const kept = storage.get("channel.h(@gone)");
  assert.equal(kept.id, A);
  assert.ok(Date.now() - kept.at < 5000);
});

test("a fresh id whose feed 404s does not read the page", async () => {
  const { yt, fetched } = load({ "/@gone": channelPage(A), [`channel_id=${A}`]: notFound }, new Map([["channel.h(@gone)", { id: A, at: ago(0.5) }]]));
  await assert.rejects(yt.latest(yt.parseLink("@gone")), (e) => e.code === "HTTP");
  assert.equal(pagesOf(fetched, "@gone"), 0);
});

test("a failed page read after a 404 keeps the stored id", async () => {
  for (const page of [() => { throw new Error("offline"); }, () => ({ status: 200, text: "<html></html>" })]) {
    const stored = { id: A, at: ago(2) };
    const { yt, fetched, storage } = load({ "/@news": page, [`channel_id=${A}`]: notFound }, new Map([["channel.h(@news)", stored]]));
    const t = yt.parseLink("@news");
    await assert.rejects(yt.latest(t), (e) => e.code === "HTTP");
    await assert.rejects(yt.latest(t), (e) => e.code === "HTTP");
    assert.equal(pagesOf(fetched, "@news"), 1);
    assert.deepEqual(storage.get("channel.h(@news)"), stored);
    assert.equal(await yt.channelId(t), A);
  }
});

test("another widget's fresh read is taken from storage on a 404, without the page", async () => {
  const storage = new Map([["channel.h(@news)", { id: A, at: ago(2) }]]);
  const { yt, fetched } = load({ "/@news": channelPage(B), [`channel_id=${A}`]: notFound, [`channel_id=${B}`]: feed }, storage);
  const t = yt.parseLink("@news");
  assert.equal(await yt.channelId(t), A);
  storage.set("channel.h(@news)", { id: B, at: Date.now() });
  await yt.latest(t);
  assert.equal(await yt.channelId(t), B);
  assert.equal(pagesOf(fetched, "@news"), 0);
});

test("a page open for over a month looks the id up again, and a failed read retries a day later", async () => {
  const clock = { now: Date.now() };
  let page = channelPage(A);
  const { yt, fetched, storage } = load({ "/@news": (n) => page(n) }, new Map(), clock);
  const t = yt.parseLink("@news");
  assert.equal(await yt.channelId(t), A);
  clock.now += 29 * DAY;
  assert.equal(await yt.channelId(t), A);
  assert.equal(pagesOf(fetched, "@news"), 1);
  clock.now += 2 * DAY;
  page = () => ({ status: 200, text: "<html></html>" });
  assert.equal(await yt.channelId(t), A);
  assert.equal(await yt.channelId(t), A);
  assert.equal(pagesOf(fetched, "@news"), 2);
  clock.now += DAY + 1;
  page = channelPage(B);
  assert.equal(await yt.channelId(t), B);
  assert.equal(pagesOf(fetched, "@news"), 3);
  assert.equal(storage.get("channel.h(@news)").id, B);
});

test("a page without an id is not kept, and asked again next time", async () => {
  const { yt, fetched, storage } = load({ "/@gone": () => ({ status: 200, text: "<html></html>" }) });
  const t = yt.parseLink("@gone");
  await assert.rejects(yt.channelId(t), (e) => e.code === "NOT_FOUND");
  await assert.rejects(yt.channelId(t), (e) => e.code === "NOT_FOUND");
  assert.equal(fetched.length, 2);
  assert.equal(storage.size, 0);
});
