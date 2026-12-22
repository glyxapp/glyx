// node --test test/sdk/data-widget.test.mjs
// The page of a data widget (sdk/data-widget.js, docs/widget-data.md §4.7, §6.1 glyx.rates): its
// manifest `source` is a source of host.widget, keyed by the URL and its headers (their values
// hashed), whose raw response the host keeps; the model is made when it is drawn. The SDK and the
// page run in a bare VM with a few stand-in elements, and the test plays the shell and the host.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const PAGE = readFileSync(new URL("../../sdk/data-widget.js", import.meta.url), "utf8");

/** Just enough of an element for the page and the SDK. */
class El {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.textContent = "";
    this.hidden = false;
    this.title = "";
    this.cls = new Set();
  }
  get className() {
    return [...this.cls].join(" ");
  }
  set className(v) {
    this.cls = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get classList() {
    const s = this.cls;
    return { toggle: (c, on = !s.has(c)) => (on ? s.add(c) : s.delete(c), on), contains: (c) => s.has(c), add: (c) => s.add(c), remove: (c) => s.delete(c) };
  }
  append(...n) {
    this.children.push(...n.filter((x) => x && typeof x === "object"));
  }
  replaceChildren(...n) {
    this.children = [];
    this.append(...n);
  }
  after() {}
  get nextElementSibling() {
    return null;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  getBoundingClientRect() {
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  }
  setAttribute() {}
  removeAttribute() {}
  toggleAttribute() {}
  hasAttribute() {
    return false;
  }
  addEventListener() {}
  querySelectorAll() {
    return [];
  }
  // A canvas, for the glance's emoji icon.
  getContext() {
    return { fillText() {}, drawImage() {} };
  }
  toDataURL() {
    return "data:image/png;base64,";
  }
}

const SPEC = {
  name: "Rates",
  source: { url: "https://api.example.com/v6/latest/{from}", headers: { Authorization: "Bearer {token}" } },
  glance: { value: "$.rates.{to}", unit: "{to}", label: "1 {from} in {to}", emoji: "💱" },
  collection: { items: "$.rates", keys: "{others}", title: "{key}", value: "{value}" },
};

/** The data widget's page with `spec` inlined, as protocol.rs serves it. */
function page(spec = SPEC) {
  const calls = [];
  const posts = [];
  const waiting = [];
  const onMessage = [];
  const els = new Map();
  const byId = (id) => {
    if (!els.has(id)) els.set(id, Object.assign(new El(), { id }));
    return els.get(id);
  };
  byId("spec").textContent = JSON.stringify(spec);
  const doc = {
    visibilityState: "visible",
    documentElement: new El("html"),
    body: new El("body"),
    getElementById: byId,
    createElement: (tag) => new El(tag),
    addEventListener() {},
    querySelectorAll: () => [],
  };
  const win = {
    console, navigator: { language: "en" }, document: doc, URL, setTimeout, clearTimeout, AbortController,
    addEventListener: (type, cb) => type === "message" && onMessage.push(cb),
    requestAnimationFrame: (f) => setTimeout(f, 0),
    getComputedStyle: () => ({ getPropertyValue: () => "", columnGap: "0", paddingLeft: "0", paddingRight: "0", paddingTop: "0", paddingBottom: "0", rowGap: "0" }),
    innerHeight: 300,
  };
  win.window = win;
  win.parent = {
    postMessage(msg) {
      const m = JSON.parse(JSON.stringify(msg));
      (typeof m.id === "number" ? calls : posts).push(m);
      waiting.splice(0).forEach((w) => w());
    },
  };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  vm.runInContext(PAGE, win);
  const send = (data) => onMessage.forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance: "rates-1", frame: "card:1", mode: "card" } });
  async function next(method) {
    for (;;) {
      const i = calls.findIndex((c) => c.method === method && !c.answered);
      if (i >= 0) {
        calls[i].answered = true;
        return calls[i];
      }
      await new Promise((r) => waiting.push(r));
    }
  }
  return { calls, posts, next, send, byId, reply: (call, result) => send({ id: call.id, ok: true, result }) };
}

const frames = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
// The source key's hash as the SDK makes it (§4.3.2): SHA-256 of its JSON, keys sorted.
const sorted = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const keyHash = (v) => createHash("sha256").update(JSON.stringify(sorted(v))).digest().subarray(0, 8).toString("hex");
const headerHash = (v) => createHash("sha256").update(v).digest().subarray(0, 16).toString("base64url");
const empty = { data: null, at: null, error: null, every: 21600000, next: null };
const config = { from: "USD", to: "VND", others: ["EUR", "JPY"], token: "STAND-IN-token" };

test("a data widget's source: keyed by URL and hashed headers, the raw response kept, drawn from the cache first", async () => {
  const p = page();
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), config);
  const peek = await p.next("source.peek");
  // The key is the URL with the options and the headers with their values hashed: no header
  // value (a token's stand-in) is in what the host is told, nor in what the key is made from.
  assert.equal(peek.args.key, keyHash({ url: "https://api.example.com/v6/latest/USD", headers: { Authorization: headerHash("Bearer STAND-IN-token") } }));
  assert.ok(!JSON.stringify(peek.args).includes("STAND-IN"));
  assert.deepEqual([peek.args.source, peek.args.keep], ["main", 86400000]);
  // The last response is drawn at once, before any load.
  const cached = { rates: { VND: 25000, EUR: 0.9, JPY: 150, GBP: 0.8 } };
  p.reply(peek, { ...empty, data: cached, at: Date.now() - 60000 });
  const claim = await p.next("source.claim");
  await frames();
  assert.equal(p.byId("value").textContent, "25,000");
  assert.deepEqual(p.byId("items").children.map((li) => li.dataset.item), ["EUR", "JPY"]);
  assert.equal(p.calls.find((c) => c.method === "label.set")?.args.text, "25,000");
  // A load: the request as before, and the response kept as it came.
  p.reply(claim, { decision: "run", lease: "L1", every: 21600000 });
  const fetch = await p.next("fetch");
  assert.deepEqual([fetch.args.url, fetch.args.headers], ["https://api.example.com/v6/latest/USD", { Authorization: "Bearer STAND-IN-token" }]);
  const fresh = { result: "success", rates: { VND: 26000, EUR: 0.91, JPY: 151 } };
  p.reply(fetch, { status: 200, url: fetch.args.url, text: JSON.stringify(fresh) });
  const put = await p.next("source.put");
  assert.deepEqual([put.args.lease, put.args.data, put.args.quality], ["L1", fresh, "full"]);
  p.reply(put, { at: Date.now() });
  await frames();
  assert.equal(p.byId("value").textContent, "26,000");
  assert.equal(p.posts.filter((m) => m.type === "status").at(-1).status, "ok");
  // No host.cache any more.
  assert.ok(!p.calls.some((c) => c.method.startsWith("cache.")));
});

test("a data widget's failed load keeps the data shown, and the host writes when it is from", async () => {
  const p = page();
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), config);
  const at = Date.now() - 3600000;
  p.reply(await p.next("source.peek"), { ...empty, data: { rates: { VND: 25000 } }, at });
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L1" });
  const fetch = await p.next("fetch");
  p.reply(fetch, { status: 503, url: fetch.args.url, text: "" });
  const failed = await p.next("source.fail");
  assert.equal(failed.args.error.message, "api.example.com answered HTTP 503");
  p.reply(failed, { retryAt: Date.now() + 30000 });
  await frames();
  const status = p.posts.filter((m) => m.type === "status").at(-1);
  assert.deepEqual([status.status, status.message, status.at, status.stale], ["error", "api.example.com answered HTTP 503", at, true]);
  assert.equal(p.byId("value").textContent, "25,000");
  // Another token is another key; the same token with other options too.
  const q = page();
  q.send({ event: "refresh", data: "init" });
  q.reply(await q.next("config"), { ...config, token: "OTHER" });
  assert.notEqual((await q.next("source.peek")).args.key, p.calls.find((c) => c.method === "source.peek").args.key);
});

test("a response that is not JSON fails the load with what the host answered", async () => {
  const p = page();
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), config);
  p.reply(await p.next("source.peek"), empty);
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L1" });
  const fetch = await p.next("fetch");
  p.reply(fetch, { status: 200, url: fetch.args.url, text: "<html>" });
  const failed = await p.next("source.fail");
  assert.equal(failed.args.error.message, "api.example.com did not answer with JSON");
  p.reply(failed, { retryAt: 1 });
  await frames();
  assert.equal(p.posts.filter((m) => m.type === "status").at(-1).status, "error");
  assert.equal(p.byId("value").textContent, "");
});

test("a request with a secret is the widget's own, and a new secret loads again though its stand-in is the same", async () => {
  const p = page();
  p.send({ event: "refresh", data: "init" });
  const hidden = { ...config, token: "__glyx_secret_token__" };
  p.reply(await p.next("config"), hidden);
  p.reply(await p.next("config.secrets"), "f1");
  const peek = await p.next("source.peek");
  // Two widgets with other accounts' tokens have the same stand-in: never one entry for both.
  assert.equal(peek.args.shared, false);
  p.reply(peek, { ...empty, data: { rates: { VND: 25000 } }, at: Date.now() - 1000 });
  const claim = await p.next("source.claim");
  assert.equal(claim.args.shared, false);
  p.reply(claim, { decision: "fresh" });
  await frames();
  // Saved again with the same token: the key and the fingerprint as before, nothing loads.
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config.secrets"), "f1");
  p.reply(await p.next("config"), hidden);
  await frames();
  assert.ok(!p.calls.some((c) => c.method === "source.claim" && !c.answered));
  // A new token (a wrong one fixed, another account's): the same key, another fingerprint.
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config.secrets"), "f2");
  p.reply(await p.next("config"), hidden);
  const again = await p.next("source.claim");
  assert.deepEqual([again.args.key, again.args.reason, again.args.fresh], [peek.args.key, "config", true]);
  // A request without a secret is shared, as before.
  const q = page({ ...SPEC, source: { url: SPEC.source.url } });
  q.send({ event: "refresh", data: "init" });
  q.reply(await q.next("config"), config);
  assert.equal((await q.next("source.peek")).args.shared, true);
});

test("a number filled into the address or a header is written as it is, not as the card shows it", async () => {
  const p = page({
    name: "Search",
    source: { url: "https://api.example.com/search?hitsPerPage={limit}&q={query}", headers: { "X-Limit": "{limit}" } },
    glance: { value: "$.total", label: "{query}" },
  });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), { limit: 1000, query: "a b&c" });
  p.reply(await p.next("source.peek"), { ...empty, data: { total: 41234567 }, at: Date.now() - 60000 });
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L1", every: 21600000 });
  const fetch = await p.next("fetch");
  // Shown, the option asked for `hitsPerPage=1,000` (the comma encoded), and sent "1,000" in the header.
  assert.equal(fetch.args.url, "https://api.example.com/search?hitsPerPage=1000&q=a%20b%26c");
  assert.deepEqual(fetch.args.headers, { "X-Limit": "1000" });
  // On the card the number is still shown grouped.
  await frames();
  assert.equal(p.byId("value").textContent, "41,234,567");
});
