// node --test test/sdk/glyx.free-games.test.mjs
// Free games (plugins/glyx.free-games): the request for the stores chosen, reading GamerPower's
// answer (a list, or its "none" object), the names and stores shown, when an offer ends, and the
// glance. The fixture is GamerPower's real answer of 2026-11-27, descriptions cut
// (test/sdk/fixtures/glyx.free-games/filter.json).
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const FIXTURE = read("fixtures/glyx.free-games/filter.json");
const manifest = JSON.parse(read("../../plugins/glyx.free-games/manifest.json"));

function load({ locale = "en" } = {}) {
  let def;
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {} });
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
  vm.runInContext(read("../../plugins/glyx.free-games/main.js"), win);
  return { def, run: (code) => vm.runInContext(code, win) };
}

test("free games: the manifest asks only GamerPower, for data and its pictures", () => {
  assert.deepEqual(manifest.permissions, { net: ["www.gamerpower.com"], images: ["www.gamerpower.com"], label: true });
  assert.ok(manifest.presets.some((p) => p.config.platforms.length), "some preset has platforms to check");
  for (const p of manifest.presets) for (const s of p.config.platforms) assert.ok(manifest.config.platforms.values.includes(s), s);
});

test("free games: one store asks /giveaways, several /filter, none every store", () => {
  const { run } = load();
  const url = run("urlOf");
  assert.equal(url({ platforms: ["steam"], type: "game", sort: "date" }), "https://www.gamerpower.com/api/giveaways?type=game&sort-by=date&platform=steam");
  assert.equal(url({ platforms: ["epic-games-store", "steam", "gog"] }), "https://www.gamerpower.com/api/filter?type=game&sort-by=date&platform=epic-games-store.steam.gog");
  assert.equal(url({ platforms: [], type: "loot", sort: "popularity" }), "https://www.gamerpower.com/api/giveaways?type=loot&sort-by=popularity");
});

test("free games: GamerPower's list: names without the giveaway words, the store, the price, the end", () => {
  const { run } = load();
  const items = run("parse")(JSON.parse(FIXTURE));
  assert.equal(items.length, 3);
  const [a, b, c] = items;
  assert.equal(a.title, "Bread and Fred");
  assert.equal(a.store, "Epic");
  assert.equal(a.worth, "$14.99");
  assert.equal(a.ends, Date.UTC(2026, 11, 3, 23, 59));
  assert.match(a.url, /^https:\/\/www\.gamerpower\.com\/open\//);
  assert.equal(b.title, "Contractor: The Clean Up Part 2");
  assert.equal(c.title, "Dwarven Realms");
  assert.equal(c.store, "Steam");
  // "N/A": no end.
  assert.equal(c.ends, null);
});

test("free games: none on the stores is an empty list; anything else is an error", () => {
  const { run } = load();
  assert.deepEqual([...run("parse")({ status: 0, status_message: "No category found, please check the correct parameters." })], []);
  assert.throws(() => run("parse")("<html>"), /nothing readable/);
  assert.throws(() => run("parse")(null), /nothing readable/);
});

test("free games: a load: 201 is none, another status an error, the list read", async () => {
  const { run } = load();
  const loadFn = run("load");
  const answer = (status, text = "") => async () => ({ status, text });
  assert.deepEqual([...(await loadFn({ config: {}, fetch: answer(201) })).items], []);
  await assert.rejects(loadFn({ config: {}, fetch: answer(500) }), /HTTP 500/);
  const data = await loadFn({ config: { platforms: ["epic-games-store", "steam"] }, fetch: answer(200, FIXTURE) });
  assert.equal(data.items.length, 3);
});

test("free games: titles, stores and prices of other shapes", () => {
  const { run } = load();
  assert.equal(run("titleOf")("Dwarven Realms (Steam) Key Giveaway"), "Dwarven Realms");
  assert.equal(run("titleOf")("Some Game Giveaway"), "Some Game");
  assert.equal(run("titleOf")("No suffix here"), "No suffix here");
  assert.equal(run("storeOf")("PC, DRM-Free"), "DRM-free");
  assert.equal(run("storeOf")("Android, iOS"), "Android");
  assert.equal(run("storeOf")("PC"), "PC");
  assert.equal(run("worthOf")("N/A"), "");
  assert.equal(run("worthOf")("$0.00"), "");
  assert.equal(run("worthOf")("€9,99"), "€9,99");
});

test("free games: when an offer ends, in Vietnamese too; the glance", () => {
  const { run } = load({ locale: "vi" });
  const now = Date.UTC(2026, 10, 27, 12);
  const end = run("endText");
  assert.equal(end(Date.UTC(2026, 11, 3, 23, 59), now), "còn 6 ngày");
  assert.equal(end(now + 30 * 3600000, now), "hết ngày mai");
  assert.equal(end(now + 3600000, now), "hết hôm nay");
  assert.equal(end(null, now), "đến khi hết");
  const g = run("glanceOf")({ items: run("parse")(JSON.parse(FIXTURE)) });
  assert.equal(g.text, "3");
  assert.equal(g.sub, "3 đang miễn phí\nBread and Fred");
  assert.equal(run("glanceOf")({ items: [] }).text, "0");
});
