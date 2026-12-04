// node --test test/sdk/glyx.sentry.test.mjs
// Sentry (plugins/glyx.sentry): the request (address, organization, search with the projects, the
// period and order), the token as a bearer, an answer read (count as Sentry's string), refused
// tokens and unknown organizations said, what is new, and the glance. The answer follows the
// sample of Sentry's API reference (List an Organization's Issues).
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../plugins/glyx.sentry/manifest.json"));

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
  vm.runInContext(read("../../plugins/glyx.sentry/main.js"), win);
  return { def, run: (code) => vm.runInContext(code, win) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

const now = Date.now();
const iso = (t) => new Date(t).toISOString();
const ANSWER = JSON.stringify([
  { id: "1", shortId: "SHOP-1F", title: "TypeError: Cannot read properties of undefined (reading 'price')", culprit: "cart/checkout", level: "error", count: "1532", userCount: 87, firstSeen: iso(now - 2 * 3600000), lastSeen: iso(now - 60000), permalink: "https://acme.sentry.io/issues/1/", project: { id: "2", slug: "shop-web", name: "shop-web" }, metadata: { title: "TypeError" }, status: "unresolved" },
  { id: "2", shortId: "API-9", title: "TimeoutError", culprit: "GET /orders", level: "warning", count: "12", userCount: 0, firstSeen: iso(now - 40 * 86400000), lastSeen: iso(now - 5 * 3600000), permalink: "https://acme.sentry.io/issues/2/", project: { slug: "api" } },
]);

test("sentry: the manifest reaches only the Sentry address you set, and the token is a secret", () => {
  assert.deepEqual(manifest.permissions.net, ["$config.base"]);
  assert.equal(manifest.config.token.type, "secret");
  assert.ok(!manifest.config.base.quick, "an option naming the hosts reached cannot be quick");
});

test("sentry: the request: the address without its slash, the search with one or several projects", () => {
  const { run } = load();
  const url = (c) => new URL(run("urlOf")(c));
  const one = url({ base: "https://de.sentry.io/", org: "acme", projects: ["shop-web"], period: "7d", sort: "new" });
  assert.equal(one.origin + one.pathname, "https://de.sentry.io/api/0/organizations/acme/issues/");
  assert.equal(one.searchParams.get("query"), "is:unresolved project:shop-web");
  assert.equal(one.searchParams.get("statsPeriod"), "7d");
  assert.equal(one.searchParams.get("sort"), "new");
  const two = url({ org: "acme", projects: ["a", " b "], query: "is:unresolved level:error" });
  assert.equal(two.origin, "https://sentry.io");
  assert.equal(two.searchParams.get("query"), "is:unresolved level:error project:[a, b]");
  assert.equal(two.searchParams.get("statsPeriod"), "24h");
});

test("sentry: a load: the token as a bearer, the issues read, a refused token and an unknown organization said", async () => {
  const { run } = load();
  let asked;
  const fetch = (status, text = "") => async (url, init) => ((asked = init), { status, text });
  const data = plain(await run("load")({ config: { org: "acme", token: "⟦token⟧" }, fetch: fetch(200, ANSWER) }));
  assert.equal(asked.headers.authorization, "Bearer ⟦token⟧");
  assert.equal(data.issues.length, 2);
  assert.equal(data.issues[0].count, 1532);
  assert.equal(data.issues[0].users, 87);
  assert.equal(data.issues[0].short, "SHOP-1F");
  assert.equal(data.issues[1].level, "warning");
  await assert.rejects(run("load")({ config: { org: "acme", token: "x" }, fetch: fetch(401) }), /refused the token/);
  await assert.rejects(run("load")({ config: { org: "nope", token: "x" }, fetch: fetch(404) }), /No organization “nope”/);
  await assert.rejects(run("load")({ config: { org: "acme", token: "x" }, fetch: fetch(500) }), /HTTP 500/);
});

test("sentry: new is first seen within the period; the glance counts them", async () => {
  const { run } = load({ locale: "vi" });
  const data = await run("load")({ config: { org: "acme", token: "x" }, fetch: async () => ({ status: 200, text: ANSWER }) });
  assert.equal(run("isNew")(data.issues[0], "24h"), true);
  assert.equal(run("isNew")(data.issues[1], "14d"), false);
  const g = plain(run("glanceOf")(data, { period: "24h" }));
  assert.equal(g.text, "2");
  assert.equal(g.level, "warn");
  assert.match(g.sub, /^2 lỗi · 1 mới\nTypeError/);
  assert.equal(plain(run("glanceOf")({ issues: [] }, {})).sub, "Không có lỗi nào");
});
