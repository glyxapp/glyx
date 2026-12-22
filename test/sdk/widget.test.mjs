// node --test test/sdk/widget.test.mjs
// host.widget and host.hash in glyx-sdk.js (docs/widget-data.md §4.1-4.6, §11.2): the SDK runs in
// a bare VM with just enough of a page around it, and the test plays the shell and the host,
// answering the page's calls by hand.
import test, { after } from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
// The card Claude usage and ChatGPT usage share; their pages load it before their main.js.
const AI_USAGE = readFileSync(new URL("../../sdk/ai-usage.js", import.meta.url), "utf8");

// Timers the pages start (the SDK's 90 s refresh limit among them) go when the tests are done,
// so the run ends with them instead of waiting them out.
const timers = new Set();
const pageTimeout = (f, ms, ...a) => {
  const t = setTimeout(() => (timers.delete(t), f(...a)), ms);
  timers.add(t);
  return t;
};
const pageClear = (t) => (timers.delete(t), clearTimeout(t));
after(() => timers.forEach(clearTimeout));

/** A page running the SDK. `calls` are what it asked the shell, `posts` what it told it. */
function page({ instance = "rss-1", frame = "card:1", mode = "card", hidden = false } = {}) {
  const calls = [];
  const posts = [];
  const waiting = [];
  const onMessage = [];
  const el = () => ({ dataset: {}, style: { setProperty() {} }, toggleAttribute() {} });
  const win = {
    console,
    navigator: { language: "en" },
    document: { visibilityState: hidden ? "hidden" : "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener: (type, cb) => type === "message" && onMessage.push(cb),
    setTimeout: pageTimeout,
    clearTimeout: pageClear,
    AbortController,
    requestAnimationFrame: (f) => setTimeout(f, 0),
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
  const send = (data) => onMessage.forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance, frame, mode } });
  /** The next call of `method` not answered yet, waiting for it when it is not sent yet. */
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
  return {
    win,
    host: win.host,
    calls,
    posts,
    next,
    send,
    reply: (call, result) => send({ id: call.id, ok: true, result }),
    fail: (call, code) => send({ id: call.id, ok: false, error: { code, message: code } }),
    statuses: () => posts.filter((m) => m.type === "status"),
  };
}

/** Lets the page's promises, timers and frames run. */
const frames = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const row = (name, value, extra = {}) => ({ name, key: name, storageKey: name, shape: "value", version: 1, value, v: 1, rev: 1, epoch: "e1", ...extra });
const empty = { data: null, at: null, error: null, every: 600000, next: null };

/** A widget past its gate, with one source and no state; `renders` are its render args. */
async function started(def, { config = {}, cache = empty, p = page() } = {}) {
  const renders = [];
  const w = p.host.widget({ ...def, render: (a) => renders.push(a) });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), config);
  if (def.source) p.reply(await p.next("source.peek"), cache);
  await frames();
  return { ...p, w, renders };
}

test("host.hash is SHA-256 in base64url", () => {
  const { host } = page();
  for (const text of ["", "abc", "Tin mới 📰", "x".repeat(200), "a".repeat(55), "b".repeat(56)]) {
    const want = createHash("sha256").update(text, "utf8").digest();
    assert.equal(host.hash(text, 32), want.toString("base64url"));
    assert.equal(host.hash(text), want.subarray(0, 8).toString("base64url"));
  }
  assert.equal(host.hash("abc").length, 11);
  assert.ok(host.supports("widget") && host.supports("hash") && host.supports("source.each"));
});

test("the gate: the first draw comes from the cache, before any claim or held handler", async () => {
  const p = page();
  const order = [];
  const renders = [];
  p.host.widget({
    source: { load: async () => [9] },
    state: { hidden: { default: {} } },
    render: (a) => {
      order.push("render");
      renders.push(a);
    },
  });
  p.host.items.on("hide", (k) => order.push(`hide ${k}`));
  // The shell's init and a click come before the page has read anything.
  p.send({ event: "refresh", data: "init" });
  p.send({ event: "itemAction", data: { id: "hide", item: "x" } });
  p.reply(await p.next("config"), { feed: "a" });
  const [load, peek] = [await p.next("state.load"), await p.next("source.peek")];
  assert.equal(peek.args.key.length, 16);
  assert.ok(!p.calls.some((c) => c.method === "source.claim"));
  p.reply(load, [row("hidden", { a: 1 }, { shape: "map" })]);
  p.reply(peek, { ...empty, data: [1, 2], at: Date.now() - 1000 });
  const claim = await p.next("source.claim");
  await frames();
  assert.deepEqual(order, ["render", "hide x"]);
  const first = renders[0];
  assert.deepEqual([first.first, first.changed, first.data, first.status.from, first.state.hidden.value], [true, ["init"], [1, 2], "cache", { a: 1 }]);
  assert.equal(claim.args.reason, "init");
  p.reply(claim, { decision: "run", lease: "L1", startedAt: 1, every: 600000 });
  const put = await p.next("source.put");
  assert.deepEqual([put.args.lease, put.args.data, put.args.quality], ["L1", [9], "full"]);
  p.reply(put, { at: 123 });
  await frames();
  const last = renders.at(-1);
  assert.deepEqual([last.first, last.data, last.status.from, last.status.at], [false, [9], "load", 123]);
  assert.ok(last.changed.includes("data"));
});

test("the changes of one task draw once, with all that changed", async () => {
  const p = page();
  const renders = [];
  const w = p.host.widget({ state: { marks: { default: {} } }, render: (a) => renders.push(a.changed) });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("marks", {}, { shape: "map" })]);
  await frames();
  for (let i = 0; i < 5; i++) w.state.marks.patch({ [i]: i });
  await frames();
  assert.deepEqual(renders, [["init"], ["state.marks"]]);
  assert.deepEqual(w.state.marks.value, { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 });
});

test("the card's status follows the source's", async () => {
  const at = Date.now() - 5000;
  let fails = false;
  const p = await started({ source: { load: async () => { if (fails) throw new Error("HTTP 500"); return 1; } } }, { cache: { ...empty, data: 0, at } });
  const status = () => p.statuses().at(-1);
  // Data from the cache while the load runs: the yellow dot, with when the data is from.
  assert.deepEqual([status().status, status().at, status().stale], ["loading", at, false]);
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L1", every: 600000 });
  const put = Date.now();
  p.reply(await p.next("source.put"), { at: put });
  await frames();
  assert.deepEqual([status().status, status().at], ["ok", put]);
  // A failure keeps the data, and the host writes when it is from.
  fails = true;
  p.w.refresh();
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L2", every: 600000 });
  const failed = await p.next("source.fail");
  assert.deepEqual([failed.args.lease, failed.args.error.message], ["L2", "HTTP 500"]);
  p.reply(failed, { retryAt: 1 });
  await frames();
  assert.deepEqual([status().status, status().message, status().at, status().stale], ["error", "HTTP 500", put, true]);
  assert.equal(p.w.data, 1);
  // Offline, with nothing to show: the error alone.
  const q = await started({ source: { load: async () => 1 } });
  q.reply(await q.next("source.claim"), { decision: "skip", error: { code: "OFFLINE", message: "No network", at: 1 } });
  await frames();
  assert.deepEqual([q.statuses().at(-1).status, q.statuses().at(-1).message, q.w.status.error.code], ["error", "No network", "OFFLINE"]);
  // A partial load counts as good data.
  const r = await started({ source: { load: async () => r.host.partial([1], "1 of 2") } });
  r.reply(await r.next("source.claim"), { decision: "run", lease: "L3" });
  const partial = await r.next("source.put");
  assert.deepEqual([partial.args.quality, partial.args.error], ["partial", "1 of 2"]);
  r.reply(partial, { at: Date.now() });
  await frames();
  assert.deepEqual([r.statuses().at(-1).status, r.w.status.error.code], ["ok", "PARTIAL"]);
});

test("each: a load per part, complete at the last; options only drawn do not load again", async () => {
  const seen = [];
  const def = {
    source: { each: (c) => c.feeds.map((u) => ({ key: u })), load: async ({ part }) => [part.key], trim: (items) => items.slice(0, 1) },
    onData: (a) => seen.push([a.part, a.complete, a.runner, Object.keys(a.data || {}).sort()]),
  };
  const p = page();
  const renders = [];
  const w = p.host.widget({ ...def, render: (a) => renders.push(a) });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), { feeds: ["a", "b"], mute: [] });
  const peeks = [await p.next("source.peek"), await p.next("source.peek")];
  assert.deepEqual(peeks.map((c) => [c.args.key, c.args.part]), [[peeks[0].args.key, "a"], [peeks[0].args.key, "b"]]);
  peeks.forEach((c) => p.reply(c, empty));
  const claims = [await p.next("source.claim"), await p.next("source.claim")];
  p.reply(claims[0], { decision: "run", lease: "La" });
  p.reply(claims[1], { decision: "run", lease: "Lb" });
  const puts = [await p.next("source.put"), await p.next("source.put")];
  p.reply(puts[0], { at: 1 });
  await frames();
  p.reply(puts[1], { at: 2 });
  await frames();
  assert.deepEqual(seen, [["a", false, true, ["a"]], ["b", true, true, ["a", "b"]]]);
  assert.deepEqual(w.data, { a: ["a"], b: ["b"] });
  assert.deepEqual([w.status.at, w.status.parts.a.at], [1, 1]);
  // Muting a word is drawn, not loaded.
  const asked = p.calls.length;
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config"), { feeds: ["a", "b"], mute: ["x"] });
  await frames();
  // Whether a secret changed is asked too (a fingerprint, its answer not waited for).
  assert.deepEqual(p.calls.slice(asked).map((c) => c.method), ["config.secrets", "config"]);
  assert.ok(renders.at(-1).changed.includes("config"));
  // Another page loaded part a: heard here, not run here.
  p.send({ event: "source", data: { source: "main", keyHash: peeks[0].args.key, part: "a", kind: "put", at: 5, error: null, instance: "rss-2", frame: "card:9", data: ["a2"] } });
  await frames();
  assert.deepEqual(seen.at(-1), ["a", true, false, ["a", "b"]]);
  assert.deepEqual(w.data.a, ["a2"]);
  // A failed part shows the others, and says so.
  w.refresh();
  const again = [await p.next("source.claim"), await p.next("source.claim")];
  p.reply(again[0], { decision: "skip" });
  p.reply(again[1], { decision: "skip", error: { code: "HTTP_ERROR", message: "HTTP 500", at: 7 } });
  await frames();
  assert.deepEqual([w.status.error.code, w.status.error.message, Object.keys(w.data)], ["PARTIAL", "1/2 parts failed", ["a", "b"]]);
  // Every part failed (offline): the error itself, and the card says from when its data is.
  w.refresh();
  const off = [await p.next("source.claim"), await p.next("source.claim")];
  off.forEach((c) => p.reply(c, { decision: "skip", error: { code: "OFFLINE", message: "No network", at: 8 } }));
  await frames();
  assert.deepEqual([w.status.error.code, p.statuses().at(-1).status, p.statuses().at(-1).message, p.statuses().at(-1).stale, Object.keys(w.data)], ["OFFLINE", "error", "No network", true, ["a", "b"]]);
});

test("a page waiting for another's load takes its data, or claims when it is let go", async () => {
  const seen = [];
  const p = await started({ source: { load: async () => "mine" }, onData: (a) => seen.push([a.data, a.runner, a.complete]) });
  const claim = await p.next("source.claim");
  p.reply(claim, { decision: "wait", startedAt: 1 });
  await frames();
  assert.equal(p.w.status.loading, true);
  // The page loading it closed: this one claims again, and runs.
  p.send({ event: "source", data: { source: "main", keyHash: claim.args.key, part: null, kind: "release", claimable: true } });
  const again = await p.next("source.claim");
  assert.equal(again.args.reason, "init");
  p.reply(again, { decision: "run", lease: "L2" });
  p.reply(await p.next("source.put"), { at: 3 });
  await frames();
  assert.deepEqual(seen, [["mine", true, true]]);
});

test("a new key draws at once and never the old key's data; its load is let go", async () => {
  const p = await started({ source: { key: (c) => c.feed, load: () => new Promise(() => {}) } }, { config: { feed: "top" }, cache: { ...empty, data: ["top"], at: Date.now() } });
  const claim = await p.next("source.claim");
  p.reply(claim, { decision: "run", lease: "L1" });
  await frames();
  // The load never ends; a new option does not wait for it.
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config"), { feed: "new" });
  const leave = await p.next("source.leave");
  assert.equal(leave.args.key, claim.args.key);
  const peek = await p.next("source.peek");
  assert.notEqual(peek.args.key, claim.args.key);
  p.reply(peek, empty);
  const next = await p.next("source.claim");
  assert.equal(next.args.reason, "config");
  await frames();
  const last = p.renders.at(-1);
  assert.deepEqual([last.data, last.status.loading], [null, true]);
  assert.ok(!p.renders.slice(1).some((r) => r.data?.[0] === "top" && r.changed.includes("config")));
});

test("a hidden page sends its glance but does not draw", async () => {
  const p = page({ hidden: true });
  const renders = [];
  p.host.widget({ source: { load: async () => [1, 2, 3] }, render: (a) => renders.push(a.changed), glance: ({ data }) => ({ text: String(data?.length ?? 0) }) });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("source.peek"), empty);
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L1" });
  p.reply(await p.next("source.put"), { at: 1 });
  await frames();
  assert.deepEqual(renders, []);
  assert.deepEqual(p.calls.filter((c) => c.method === "label.set").map((c) => c.args.text), ["0", "3"]);
});

test("hold() keeps the draw until it lets go", async () => {
  const p = page();
  const renders = [];
  let editing = false;
  const w = p.host.widget({ state: { items: { default: [] } }, hold: () => editing, render: (a) => renders.push(a.changed) });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("items", [], { shape: "list" })]);
  await frames();
  editing = true;
  w.state.items.ops([{ op: "insert", item: { id: "1" } }]);
  await frames();
  assert.deepEqual(renders, [["init"]]);
  editing = false;
  w.invalidate("edit");
  await frames();
  assert.deepEqual(renders, [["init"], ["state.items", "edit"]]);
});

test("a legacy key from the config is read once, migrated with the config", async () => {
  const p = page({ instance: "rss-2" });
  const w = p.host.widget({
    state: { seen: { key: () => "seen2", default: null, legacy: ["@w/{id}/seen", (c) => `seen:${c.feeds.join(" ")}`], migrate: (old, from, { config }) => ({ from, n: old.length, feeds: config.feeds.length }) } },
    render() {},
  });
  p.reply(await p.next("config"), { feeds: ["a", "b"] });
  p.reply(await p.next("state.load"), [row("seen", null, { key: "seen2", storageKey: "@w/rss-2/seen2", version: 2, rev: 0 })]);
  const first = await p.next("state.legacy");
  assert.equal(first.args.key, "@w/rss-2/seen");
  p.reply(first, null);
  const second = await p.next("state.legacy");
  assert.equal(second.args.key, "seen:a b");
  p.reply(second, ["x", "y", "z"]);
  const cas = await p.next("state.cas");
  assert.deepEqual([cas.args.v, cas.args.value], [2, { from: 0, n: 3, feeds: 2 }]);
  p.reply(cas, { rev: 1, epoch: "e1", value: cas.args.value });
  await frames();
  assert.deepEqual(w.state.seen.value, { from: 0, n: 3, feeds: 2 });
});

test("an older plugin hears the reasons it always had", async () => {
  const p = page();
  const heard = [];
  p.host.onRefresh((reason) => heard.push(reason));
  for (const reason of ["init", "resume", "retry", "route"]) {
    p.send({ event: "refresh", data: reason });
    await frames();
  }
  assert.deepEqual(heard, ["init", "interval", "interval", "manual"]);
});

test("a status the plugin set stays until the source's changes", async () => {
  const p = page();
  const w = p.host.widget({
    source: { each: (c) => c.feeds.map((u) => ({ key: u })), load: async () => [1] },
    render: ({ data, changed }) => !data && changed.includes("init") && p.host.setStatus("error", "No feeds"),
  });
  p.reply(await p.next("config"), { feeds: [] });
  await frames();
  assert.deepEqual([p.statuses().at(-1).status, p.statuses().at(-1).message], ["error", "No feeds"]);
  // The minute tick, a state written: drawn again, and the plugin's error stays.
  w.invalidate("now");
  await frames();
  assert.deepEqual([p.statuses().at(-1).status, p.statuses().at(-1).message], ["error", "No feeds"]);
  // A render that throws says so, until a draw goes well.
  const r = page();
  let boom = true;
  const v = r.host.widget({ source: { load: () => new Promise(() => {}) }, render: () => { if (boom) throw new Error("bad"); } });
  r.reply(await r.next("config"), {});
  r.reply(await r.next("source.peek"), empty);
  await frames();
  assert.deepEqual([r.statuses().at(-1).status, r.statuses().at(-1).message], ["error", "render: bad"]);
  r.reply(await r.next("source.claim"), { decision: "run", lease: "L1" });
  await frames();
  assert.deepEqual([r.statuses().at(-1).status, r.statuses().at(-1).message], ["error", "render: bad"]);
  boom = false;
  v.invalidate("now");
  await frames();
  assert.equal(r.statuses().at(-1).status, "loading");
});

test("new options while the page starts are not lost", async () => {
  const p = page();
  const renders = [];
  p.host.widget({ source: { key: (c) => c.feed, load: () => new Promise(() => {}) }, render: (a) => renders.push(a.config) });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), { feed: "old" });
  const peek = await p.next("source.peek");
  // Saved in the drawer between the config and the cache.
  p.send({ event: "refresh", data: "config" });
  p.reply(peek, empty);
  p.reply(await p.next("config"), { feed: "new" });
  assert.equal((await p.next("source.leave")).args.key, peek.args.key);
  const next = await p.next("source.peek");
  assert.notEqual(next.args.key, peek.args.key);
  p.reply(next, empty);
  const claim = await p.next("source.claim");
  await frames();
  assert.deepEqual([claim.args.key, claim.args.reason], [next.args.key, "config"]);
  assert.deepEqual(renders.at(-1), { feed: "new" });
  assert.equal(p.calls.filter((c) => c.method === "source.claim" && c.args.key === peek.args.key).length, 0);
});

test("what a wait would wait for may come before the answer", async () => {
  const seen = [];
  const p = await started({ source: { load: async () => "mine" }, onData: (a) => seen.push([a.data, a.runner, a.complete]) });
  // Another page's put reaches this page before the host's "wait".
  const claim = await p.next("source.claim");
  p.send({ event: "source", data: { source: "main", keyHash: claim.args.key, part: null, kind: "put", at: 7, error: null, instance: "rss-2", frame: "card:9", data: [7] } });
  p.reply(claim, { decision: "wait", startedAt: 1 });
  await frames();
  assert.deepEqual([p.w.data, p.w.status.loading, p.statuses().at(-1).status], [[7], false, "ok"]);
  assert.deepEqual(seen.at(-1), [[7], false, true]);
  // The key let go before the "wait": claimed again.
  p.w.refresh({ fresh: false });
  const again = await p.next("source.claim");
  p.send({ event: "source", data: { source: "main", keyHash: claim.args.key, part: null, kind: "release", claimable: true } });
  p.reply(again, { decision: "wait", startedAt: 2 });
  const third = await p.next("source.claim");
  p.reply(third, { decision: "run", lease: "L3" });
  p.reply(await p.next("source.put"), { at: 9 });
  await frames();
  assert.deepEqual([p.w.data, p.w.status.loading], ["mine", false]);
});

test("a legacy function giving a list reads every key once; migrate gets them by key", async () => {
  const p = page({ instance: "monitor-1" });
  const w = p.host.widget({
    state: {
      history: {
        default: {},
        legacy: (c) => c.targets.map((t) => `history:${t.url}`),
        migrate: (old, from) => Object.fromEntries(Object.entries(old).map(([k, v]) => [k.slice("history:".length), [from, ...v]])),
      },
    },
    render() {},
  });
  p.reply(await p.next("config"), { targets: [{ url: "a" }, { url: "b" }] });
  p.reply(await p.next("state.load"), [row("history", null, { shape: "map", rev: 0 })]);
  const reads = [await p.next("state.legacy"), await p.next("state.legacy")];
  assert.deepEqual(reads.map((r) => r.args.key), ["history:a", "history:b"]);
  p.reply(reads[0], [1, 2]);
  p.reply(reads[1], null);
  const cas = await p.next("state.cas");
  assert.deepEqual(cas.args.value, { a: [0, 1, 2] });
  p.reply(cas, { rev: 1, epoch: "e1", value: cas.args.value });
  await frames();
  assert.deepEqual(w.state.history.value, { a: [0, 1, 2] });
  assert.equal(p.calls.filter((c) => c.method === "state.legacy").length, 2);
});

test("named sources: each keyed on its own; a null key leaves one out; only the first follows the widget's refresh", async () => {
  const def = {
    sources: {
      list: { key: (c, { route }) => (route ? null : c.range), each: (c) => c.symbols.map((s) => ({ key: s })), load: async ({ part, config }) => `${part.key}@${config.range}` },
      detail: { key: (c, { route, view }) => (route?.name === "detail" ? { id: route.params.id, range: view || c.range } : null), load: async ({ view }) => `detail@${view}`, every: "5m" },
    },
  };
  // A card: the list's parts load, the detail does not.
  const p = page();
  const renders = [];
  const w = p.host.widget({ ...def, render: (a) => renders.push(a) });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), { range: "1d", symbols: ["A", "B"] });
  const peeks = [await p.next("source.peek"), await p.next("source.peek")];
  assert.deepEqual(peeks.map((c) => [c.args.source, c.args.part, c.args.first]), [["list", "A", undefined], ["list", "B", undefined]]);
  peeks.forEach((c) => p.reply(c, empty));
  const claims = [await p.next("source.claim"), await p.next("source.claim")];
  claims.forEach((c, i) => p.reply(c, { decision: "run", lease: `L${i}` }));
  const puts = [await p.next("source.put"), await p.next("source.put")];
  puts.forEach((c) => p.reply(c, { at: 5 }));
  await frames();
  const last = renders.at(-1);
  assert.deepEqual([last.sources.list.data, last.sources.detail.data, last.data], [{ A: "A@1d", B: "B@1d" }, null, { A: "A@1d", B: "B@1d" }]);
  assert.ok(last.changed.includes("data") && last.changed.includes("data.list"));
  assert.equal(p.statuses().at(-1).status, "ok");
  // Another symbol: only it loads.
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config"), { range: "1d", symbols: ["A", "B", "C"] });
  const added = await p.next("source.peek");
  assert.equal(added.args.part, "C");
  p.reply(added, empty);
  assert.equal((await p.next("source.claim")).args.part, "C");
  assert.equal(p.calls.filter((c) => c.method === "source.claim").length, 3);
  // A tick of the other source's name finds nothing to load on this page.
  p.send({ event: "refresh", data: "interval", source: { source: "detail", keyHash: "x", parts: [null] } });
  await frames();
  assert.equal(p.calls.filter((c) => c.method === "source.claim").length, 3);
  assert.equal(w.status.parts.C.loading, true);

  // A panel at a detail: only the detail, which is not the first source.
  const q = page({ instance: "mk-1", frame: "panel:2", mode: "panel" });
  q.send({ event: "context", data: { instance: "mk-1", frame: "panel:2", mode: "panel", route: { name: "detail", params: { id: "A" } } } });
  let picked = null;
  const panel = [];
  const v = q.host.widget({ ...def, view: () => picked, render: (a) => panel.push(a) });
  q.reply(await q.next("config"), { range: "1d", symbols: ["A"] });
  const peek = await q.next("source.peek");
  assert.deepEqual([peek.args.source, peek.args.first, peek.args.every], ["detail", false, 300000]);
  q.reply(peek, { ...empty, data: "detail@cached", at: Date.now() });
  const claim = await q.next("source.claim");
  q.reply(claim, { decision: "skip" });
  await frames();
  assert.deepEqual([panel.at(-1).sources.detail.data, panel.at(-1).sources.list.data], ["detail@cached", null]);
  assert.ok(!q.calls.some((c) => c.method === "source.peek" && c.args.source === "list"));
  // A range picked in the panel (its view): the detail's key changes, the old one is let go.
  picked = "1y";
  v.invalidate("view");
  assert.equal((await q.next("source.leave")).args.key, claim.args.key);
  const next = await q.next("source.peek");
  assert.notEqual(next.args.key, claim.args.key);
  q.reply(next, empty);
  q.reply(await q.next("source.claim"), { decision: "run", lease: "L9" });
  const put = await q.next("source.put");
  assert.equal(put.args.data, "detail@1y");
  q.reply(put, { at: 9 });
  await frames();
  assert.equal(panel.at(-1).sources.detail.data, "detail@1y");
  assert.ok(panel.at(-1).changed.includes("data.detail"));
  // A panel sends no glance of its own.
  assert.ok(!q.calls.some((c) => c.method === "label.set" || c.method === "label.clear"));
});

test("Monitor: an outage told earlier never hides the next one; one outage is told once", async () => {
  // The plugin's own rules, run with just a host that records its widget.
  const win = { addEventListener() {}, host: { widget() {}, onSize() {}, t: (s) => s.en, locale: "en", timeZone: "UTC" } };
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL("../../plugins/glyx.monitor/main.js", import.meta.url), "utf8"), win);
  const { turned, claim } = win;
  const alerted = {
    value: {},
    async update(fn) {
      this.value = fn(JSON.parse(JSON.stringify(this.value)));
    },
  };
  const target = { name: "api", url: "https://api" };
  let checks = [];
  /** A check of the address; what it turned by `after`, claimed when `notify`. */
  const check = async (up, { after = 2, notify = true } = {}) => {
    const c = { t: checks.length * 60_000 + 1, up, label: up ? "1 ms" : "down" };
    checks = [...checks, c];
    const what = turned(target, c, checks, after);
    if (!what || !notify) return null;
    const won = await claim(alerted, [{ what: what[0], url: target.url, t: c.t, since: what[2], item: what[1] }]);
    return won.map((x) => x.what).join() || "told already";
  };
  await check(true);
  await check(false);
  assert.equal(await check(false), "down");
  // Another card of the address, down after 3: the same outage, told already.
  checks = checks.slice(0, -1);
  await check(false);
  assert.equal(await check(false, { after: 3 }), "told already");
  // Back up while no card notifies: nothing is told of it.
  assert.equal(await check(true, { notify: false }), null);
  // The next outage is news all the same, and so is its end.
  await check(false);
  assert.equal(await check(false), "down");
  assert.equal(await check(true), "back");
  assert.equal(await claim(alerted, [{ what: "back", url: target.url, t: checks.at(-1).t, since: checks.at(-3).t }]).then((w) => w.length), 0);
  // failAfter raised during an outage: its end is not "back" by the new count; the next is told.
  await check(false);
  assert.equal(await check(false), "down");
  await check(false, { after: 5 });
  assert.equal(await check(true, { after: 5 }), null);
  await check(false, { after: 5 });
  for (let i = 0; i < 3; i++) await check(false, { after: 5 });
  assert.equal(await check(false, { after: 5 }), "down");
});

test("Markets: a symbol that failed shows why, not its older quote; no quote, no \"as of\"", () => {
  // The plugin's card, drawn into a few fake elements with just a host that records its widget.
  const node = (tag) => {
    const n = {
      tag, children: [], dataset: {}, style: { removeProperty() {}, setProperty() {} }, className: "", textContent: "",
      append: (...c) => n.children.push(...c.map((x) => (typeof x === "string" ? { text: x, children: [] } : x))),
      replaceChildren: (...c) => {
        n.children = [];
        n.append(...c);
      },
      setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, addEventListener() {},
    };
    return n;
  };
  const text = (n) => (n.text ?? n.textContent ?? "") + n.children.map(text).join("");
  const byId = { rows: node("ul"), tick: node("div"), foot: node("div") };
  let def;
  const win = {
    addEventListener() {},
    document: { getElementById: (id) => byId[id], createElement: node, createElementNS: (_, t) => node(t) },
    host: { widget: (d) => ((def = d), {}), t: (s) => s.en, locale: "en-GB", timeZone: "UTC", size: {}, variant: "list" },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL("../../plugins/glyx.markets/main.js", import.meta.url), "utf8"), win);
  const now = new Date("2026-11-02T15:10:00Z");
  const quote = (price, time) => ({ price, base: price, change: 0, closes: [price, price], currency: "USD", name: "x", exchange: "", time });
  const symbols = [{ symbol: "AAPL" }, { symbol: "FPT", source: "vn" }];
  const draw = (data, parts, error = null) =>
    def.render({ sources: { quotes: { data, status: { error, parts } } }, config: { symbols }, mode: "card", changed: ["data.quotes"], now });
  const rows = () => byId.rows.children.map(text);
  const today = Date.parse("2026-11-02T15:05:00Z") / 1000;
  const old = Date.parse("2026-11-02T09:00:00Z") / 1000;
  const http = { code: "NET_ERROR", message: "HTTP 500", at: 1 };

  // FPT's load failed; its quote of the morning stays in the cache but is not drawn as current.
  draw({ "yahoo:AAPL": quote(200, today), "vn:FPT": quote(90000, old) }, { "yahoo:AAPL": {}, "vn:FPT": { error: http } }, { code: "PARTIAL", message: "1/2 parts failed" });
  assert.ok(rows()[0].includes("$200.00"));
  assert.ok(rows()[1].includes("HTTP 500") && !rows()[1].includes("90,000"));
  assert.equal(byId.rows.children[1].children[0].children[0].children[1].className, "err-row");
  assert.equal(byId.foot.textContent, "Today · as of 15:05");
  // Every symbol failed (offline): the card's line says how old they are, and the quotes stay.
  draw({ "yahoo:AAPL": quote(200, old), "vn:FPT": quote(90000, old) }, { "yahoo:AAPL": { error: http }, "vn:FPT": { error: http } }, http);
  assert.ok(rows()[0].includes("$200.00") && rows()[1].includes("90,000"));
  assert.equal(byId.foot.textContent, "Today · as of 09:00");
  // Every symbol failed with nothing cached: the rows say why, and no footer of 1970.
  draw(null, { "yahoo:AAPL": { error: http }, "vn:FPT": { error: http } }, http);
  assert.deepEqual(rows().map((r) => r.includes("HTTP 500")), [true, true]);
  assert.equal(byId.foot.textContent, "");
  // The minute tick on that card leaves the footer empty too.
  def.render({ sources: { quotes: { data: {}, status: { error: http, parts: {} } } }, config: { symbols }, mode: "card", changed: ["now"], now });
  assert.equal(byId.foot.textContent, "");
});

test("Bookmarks: a remove tries once more on CONFLICT only; NOT_SAVED (Cancel) asks no second time", async () => {
  // The plugin with just a host whose config.patch rejects with `codes`, one per call.
  const run = async (codes, links) => {
    const patches = [];
    const toasts = [];
    const on = {};
    const host = {
      t: (s) => s.en, locale: "en", onSize() {}, setHeader() {}, fit() {}, onRefresh() {},
      onDrop: (f) => (on.drop = f),
      items: { on: (name, f) => (on[name] = f) },
      toast: (text) => toasts.push(text),
      log() {},
      config: Object.assign(async () => ({ links }), {
        patch: async (p) => {
          patches.push(p);
          const code = codes.shift();
          if (code) throw { code, message: code };
        },
      }),
    };
    const win = { addEventListener() {}, document: { querySelectorAll: () => [] }, host, URL };
    vm.createContext(hostHelpers(win));
    vm.runInContext(readFileSync(new URL("../../plugins/glyx.bookmarks/main.js", import.meta.url), "utf8"), win);
    return { patches, toasts, on };
  };
  const links = [{ url: "https://a.example" }, { url: "https://b.example" }];
  // The user cancelled the comments dialog: one patch, so one dialog, then "not saved".
  const cancelled = await run(["NOT_SAVED"], links);
  await cancelled.on.remove("1 https://b.example");
  assert.equal(cancelled.patches.length, 1);
  assert.deepEqual(cancelled.toasts, ["Links not saved, try again"]);
  // The list moved: once more, on the list as it is now.
  const moved = await run(["CONFLICT"], links);
  await moved.on.remove("0 https://b.example");
  assert.deepEqual(moved.patches.map((p) => p.links.$removeAt), [0, 1]);
  assert.deepEqual(moved.toasts, []);
  // A drop not saved says so, rather than nothing.
  const dropped = await run(["NOT_SAVED"], links);
  await dropped.on.drop({ value: "https://c.example" });
  assert.deepEqual(dropped.toasts, ["Links not saved, try again"]);
});

// Wave 6 (docs/widget-data.md §12.6): sources the host provides, headless frames, the host's
// clock and alarms.

/** A widget with a source the host provides, past its gate: the claim answered with `read`. */
async function provided(p, source, read, extra = {}) {
  const renders = [];
  const datas = [];
  const w = p.host.widget({ source, render: (a) => renders.push(a), onData: (a) => datas.push(a), ...extra });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), {});
  const peek = await p.next("source.peek");
  p.reply(peek, { data: null, at: null, error: null, every: 5000, next: null, runner: true });
  const claim = await p.next("source.claim");
  p.reply(claim, { decision: "host", every: 5000, next: null, error: null, at: Date.now(), runner: true, ...read });
  await frames();
  return { w, renders, datas, peek, claim };
}

test("a source the host provides: no load; the claim's answer and the host's pushes bring its data, one runner per widget", async () => {
  const p = page({ instance: "system-1", frame: "card:1" });
  const source = { from: "system", args: () => ({ history: { window: "5m", max: 60 } }) };
  const { renders, datas, peek, claim } = await provided(p, source, { data: { n: 1 } });
  // The host is told what it reads, and with what; the key follows both.
  assert.deepEqual([peek.args.from, peek.args.args, claim.args.from, claim.args.reason], ["system", { history: { window: "5m", max: 60 } }, "system", "init"]);
  assert.equal(peek.args.key.length, 16);
  assert.deepEqual(datas.map((d) => [d.data.n, d.runner, d.mode]), [[1, true, "card"]]);
  assert.equal(renders.at(-1).data.n, 1);
  // The host's pushes: every page hears them; this one runs what is done once per widget only
  // while the host names it its widget's runner.
  const push = (n, runners) => p.send({ event: "source", data: { plugin: "glyx.system", source: "main", keyHash: claim.args.key, part: null, kind: "put", at: Date.now(), data: { n }, from: "system", frame: null, runners } });
  push(2, { "system-1": "card:1", "system-2": "card:9" });
  push(3, { "system-1": "panel:4" });
  await frames();
  assert.deepEqual(datas.map((d) => [d.data.n, d.runner]), [[1, true], [2, true], [3, false]]);
  assert.equal(renders.at(-1).data.n, 3);
  assert.equal(renders.at(-1).status.from, "load");
  // A push is no load: the dot never turns yellow, and nothing is put.
  assert.deepEqual(p.statuses().map((s) => s.status).filter((s, i, all) => s !== all[i - 1]), ["loading", "ok"]);
  assert.ok(!p.calls.some((c) => c.method === "source.put" || c.method === "source.fail"));
  // The refresh button asks the host to read it now, past its caches.
  p.host.refresh();
  const again = await p.next("source.claim");
  assert.deepEqual([again.args.reason, again.args.fresh, again.args.from], ["manual", true, "system"]);
  assert.throws(() => page().host.widget({ source: { from: "weather" }, render() {} }), /needs a load/);
});

test("revive shows the data as of now; a fault the data tells is the card's error, the data still drawn", async () => {
  const p = page();
  const now = Date.now();
  const source = {
    from: "aiUsage",
    args: () => ({ tzOffsetMinutes: 0 }),
    keep: "forever",
    // A window past its reset is back to 0 between two readings, and in data from the cache.
    revive: (d, { now: at }) => ({ ...d, used: d.resetsAt <= at.getTime() ? 0 : d.used }),
    fault: (d) => d.apiError || null,
  };
  const { renders, claim } = await provided(p, source, { data: { used: 80, resetsAt: now - 1000 } });
  assert.equal(claim.args.keep, "forever");
  assert.equal(renders.at(-1).data.used, 0);
  assert.equal(p.statuses().at(-1).status, "ok");
  p.send({ event: "source", data: { plugin: "glyx.claude-usage", source: "main", keyHash: claim.args.key, kind: "put", at: Date.now(), data: { used: 50, resetsAt: now + 3600000, apiError: "Quota API: HTTP 500" }, from: "aiUsage", runners: {} } });
  await frames();
  assert.equal(renders.at(-1).data.used, 50);
  assert.deepEqual(renders.at(-1).status.error, { code: "FAULT", message: "Quota API: HTTP 500", at: renders.at(-1).status.at });
  // The shell's error line says it, not "Showing the data of": the data is of now.
  assert.deepEqual(p.statuses().at(-1), { glyx: 1, type: "status", status: "error", message: "Quota API: HTTP 500", at: null, stale: false });
});

test("a headless frame never draws; its glance and onData run, once per push", async () => {
  const p = page({ instance: "system-1", frame: "headless:3", mode: "headless" });
  const source = { from: "system", args: () => ({}) };
  const glance = ({ data, mode }) => ({ text: `${data?.n ?? "-"}`, sub: mode });
  const { renders, datas, claim } = await provided(p, source, { data: { n: 1 } }, { glance });
  p.send({ event: "source", data: { plugin: "glyx.system", source: "main", keyHash: claim.args.key, kind: "put", at: Date.now(), data: { n: 2 }, from: "system", runners: { "system-1": "headless:3" } } });
  await frames();
  assert.deepEqual(renders, []);
  assert.deepEqual(datas.map((d) => [d.data.n, d.mode, d.runner]), [[1, "headless", true], [2, "headless", true]]);
  assert.deepEqual(p.calls.filter((c) => c.method === "label.set").map((c) => [c.args.text, c.args.sub]), [["-", "headless"], ["1", "headless"], ["2", "headless"]]);
  assert.equal(p.host.mode, "headless");
  assert.ok(p.host.supports("headless") && p.host.supports("source.host") && p.host.supports("revive"));
});

test("ticks: the host's clock and the page's timer tell a unit once; a tick that follows a state moves the clock source", async () => {
  const p = page();
  // The page's clock stands where the test puts it, and its ticks' timers go off when the test
  // says: by the real ones, a second that began meanwhile was one more tick, of a time long
  // before the ticks sent here (a clock set back, to the page). Always at the start of a second,
  // so that no tick is due in less than one and goes by the real clock with the short timers.
  let now = Math.floor(Date.now() / 60000) * 60000;
  const later = now + 70000;
  vm.runInContext("Date", p.win).now = () => now;
  const due = new Set();
  p.win.setTimeout = (f, ms, ...a) => {
    if (ms < 1000 || ms > 61000) return pageTimeout(f, ms, ...a);
    const t = { f };
    due.add(t);
    return t;
  };
  p.win.clearTimeout = (t) => due.delete(t) || pageClear(t);
  const ticks = [];
  const w = p.host.widget({
    source: { from: "clock" },
    state: { timer: { default: null } },
    tick: ({ state }) => (state.timer?.value?.running ? "second" : state.timer?.value?.off ? null : "minute"),
    onTick: (a) => ticks.push([a.unit, a.runner]),
    render() {},
  });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("timer", null)]);
  const peek = await p.next("source.peek");
  // The clock reads nothing: the host learns the tick the page wants, for when the window hides.
  assert.deepEqual([peek.args.from, peek.args.args], ["clock", { tick: "minute" }]);
  p.reply(peek, { data: null, at: null, error: null, every: 0, next: null, runner: true });
  p.reply(await p.next("source.claim"), { decision: "skip", data: null, at: null, every: 0, next: null });
  await frames();
  // The host's clock while hidden: once per minute, however many ticks say so.
  p.send({ event: "tick", data: { unit: "minute", at: later } });
  p.send({ event: "tick", data: { unit: "second", at: later + 1000 } });
  await frames();
  assert.deepEqual(ticks, [["minute", true]]);
  // The page's own timer, in the minute the host's clock told already: not told again.
  assert.equal(due.size, 1, "the page set a timer for its next minute");
  now = later + 5000;
  for (const t of [...due]) due.delete(t), t.f();
  await frames();
  assert.deepEqual(ticks, [["minute", true]]);
  // It runs: the tick is by the second, and the host is told (a new clock key, the old let go).
  w.state.timer.set({ running: true });
  const leave = await p.next("source.leave");
  const moved = await p.next("source.peek");
  assert.deepEqual([leave.args.args, moved.args.args], [{ tick: "minute" }, { tick: "second" }]);
  assert.equal(due.size, 1, "the timer of the next second in place of the minute's");
  p.reply(moved, { data: null, at: null, error: null, every: 0, next: null, runner: true });
  p.send({ event: "tick", data: { unit: "second", at: later + 61000 } });
  // A tick of the host that comes late (an earlier second) is not told after a later one.
  p.send({ event: "tick", data: { unit: "second", at: later + 60500 } });
  await frames();
  assert.deepEqual(ticks, [["minute", true], ["second", true]]);
  // The clock set back two hours (one that ran ahead, put right) is a new time, not a late tick:
  // the seconds go on from there. Nothing was told until the clock had passed where it had been.
  p.send({ event: "tick", data: { unit: "second", at: later - 7200000 } });
  p.send({ event: "tick", data: { unit: "second", at: later - 7199000 } });
  await frames();
  assert.deepEqual(ticks.slice(2), [["second", true], ["second", true]]);
  // No tick: no timer left behind (nor this test's process kept alive by it).
  w.state.timer.set({ off: true });
  await frames();
  p.send({ event: "tick", data: { unit: "minute", at: later + 200000 } });
  await frames();
  assert.equal(ticks.length, 4);
});

test("a source's args follow the time: a new day is a new key", async () => {
  const p = page();
  let day = 100;
  const { claim } = await provided(p, { from: "keys", args: () => ({ since: day }) }, { data: { total: 1 } });
  assert.deepEqual(claim.args.args, { since: 100 });
  day = 200;
  p.send({ event: "source", data: { plugin: "glyx.keys", source: "main", keyHash: claim.args.key, kind: "put", at: Date.now(), data: { total: 2 }, from: "keys", runners: {} } });
  const leave = await p.next("source.leave");
  const peek = await p.next("source.peek");
  assert.deepEqual([leave.args.key, peek.args.args], [claim.args.key, { since: 200 }]);
  assert.notEqual(peek.args.key, claim.args.key);
});

test("Claude usage and ChatGPT usage: a page loaded again asks for attention from the data it holds, once", () => {
  for (const [plugin, id] of [["glyx.claude-usage", "claude"], ["glyx.chatgpt-usage", "codex"]]) {
    // The plugin's page, with a host that records its widget and the attention it asks for.
    let def;
    const asked = [];
    const node = () => ({ dataset: {}, style: {}, addEventListener() {}, setAttribute() {}, replaceChildren() {} });
    const win = {
      document: { getElementById: node, querySelectorAll: () => [], createElement: node, addEventListener() {} },
      Date, Intl, Math, JSON, setTimeout: pageTimeout, clearTimeout: pageClear,
      host: {
        widget: (d) => ((def = d), { state: {} }), supports: () => true, setHeader() {}, t: (s) => s.en, locale: "en", timeZone: "UTC",
        actions: { on() {}, update() {} }, setPresence: (...a) => asked.push(a), refresh() {}, onRefresh() {}, notify: () => Promise.resolve(),
      },
    };
    vm.createContext(hostHelpers(win));
    // The page's scripts in its order: the card both share (sdk/ai-usage.js), then the widget's own.
    vm.runInContext(AI_USAGE, win);
    vm.runInContext(readFileSync(new URL(`../../plugins/${plugin}/main.js`, import.meta.url), "utf8"), win);
    const at = (pct) => ({ providers: [{ id, windows: [{ kind: "5h", usedPct: pct, resetsAt: Date.now() / 1000 + 3600, source: "server", asOf: Date.now() / 1000 }] }] });
    // What it held when the card opened, no reading yet (no onData): the first glance asks.
    def.glance({ data: at(90), config: {}, icons: {} });
    assert.deepEqual(asked.map((a) => [a[0], a[1].level]), [["alert", "warn"]], plugin);
    // Every flush glances again: told only when the attention changes.
    def.glance({ data: at(90), config: {}, icons: {} });
    def.glance({ data: at(50), config: {}, icons: {} });
    assert.deepEqual(asked.map((a) => a[0]), ["alert", "normal"], plugin);
  }
});

test("Claude usage and ChatGPT usage: a week that ends is kept for ‹ ›, compacted, and each day's tokens are kept, never lowered", async () => {
  for (const [plugin, id] of [["glyx.claude-usage", "claude"], ["glyx.chatgpt-usage", "codex"]]) await usageHistory(plugin, id);
});

async function usageHistory(plugin, id) {
  let def;
  const node = () => ({ dataset: {}, style: {}, addEventListener() {}, setAttribute() {}, replaceChildren() {} });
  const win = {
    document: { getElementById: node, querySelectorAll: () => [], createElement: node, addEventListener() {} },
    Date, Intl, Math, JSON, Map, setTimeout: pageTimeout, clearTimeout: pageClear,
    host: {
      widget: (d) => ((def = d), { state: {} }), supports: () => true, setHeader() {}, t: (s) => s.en, locale: "en", timeZone: "UTC",
      actions: { on() {}, update() {} }, setPresence() {}, refresh() {}, onRefresh() {}, notify: () => Promise.resolve(),
    },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(AI_USAGE, win);
  vm.runInContext(readFileSync(new URL(`../../plugins/${plugin}/main.js`, import.meta.url), "utf8"), win);
  const usage = win.GlyxAiUsage;
  const handle = (value) => ({
    value,
    async patch(p) { this.value = { ...this.value, ...p }; },
    async update(fn) { this.value = fn(JSON.parse(JSON.stringify(this.value))); },
  });
  const now = Math.round(Date.now() / 1000), WEEK = 7 * 86400;
  // The week that ended an hour ago: flat at 5% for hours, then 40% just before its reset.
  const r0 = now - 3600, s0 = r0 - WEEK;
  const pts = [[s0 + 3600, 5], [s0 + 7200, 5], [s0 + 10800, 5], [s0 + 5 * 3600, 5], [s0 + 7 * 3600, 5], [r0 - 3600, 40]];
  const state = { alerts: handle({}), history: handle({ "7d": { reset: r0, pts } }), weeks: handle({}), days: handle({}) };
  const today = new Date().toISOString().slice(0, 10);
  const dayStart = Date.parse(`${today}T00:00:00Z`) / 1000;
  const reading = (fresh) => ({
    providers: [{
      id, available: true,
      windows: [{ kind: "7d", usedPct: 2, resetsAt: r0 + WEEK, source: "server", asOf: now }],
      days: [{ start: dayStart, freshTokens: fresh, inputTokens: fresh - 10, outputTokens: 10, cacheWriteTokens: 0 }],
    }],
  });
  def.onData({ data: reading(100), config: {}, state, runner: true });
  await new Promise((r) => setTimeout(r, 20));
  // Kept by its reset, in minutes from its start: the last of every 2 hours, a flat run's middle left out.
  assert.deepEqual(JSON.parse(JSON.stringify(state.weeks.value)), { [r0]: { pts: [[60, 5], [420, 5], [WEEK / 60 - 60, 40]] } });
  assert.equal(state.history.value["7d"].reset, r0 + WEEK);
  assert.deepEqual(state.history.value["7d"].pts.map((x) => x[1]), [2]);
  assert.deepEqual(JSON.parse(JSON.stringify(state.days.value)), { [today]: { f: 100, i: 90, o: 10, w: 0 } });
  // A day read lower (a log Claude Code deleted) keeps what was kept; the week is not kept twice.
  const before = state.weeks.value;
  def.onData({ data: reading(40), config: {}, state, runner: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.days.value[today].f, 100);
  assert.equal(state.weeks.value, before);
  // The past week, as ‹ › finds it: not the one going on, drawn flat from its last reading to its end.
  const w = reading(0).providers[0].windows[0];
  const past = usage.pastWeeks({ ...state.weeks.value, [r0 + WEEK]: { pts: [[1, 1]] } }, w);
  assert.deepEqual(past.map((x) => x[0]), [r0]);
  const s = usage.pastWeek((key) => key, ...past[0]);
  assert.deepEqual([s.start, s.end, s.used, s.pts.at(-1)], [s0, r0, 40, [r0, 40]]);
  // The tokens of a week before, from the days kept.
  const t = usage.tokenDays({ days: [] }, { [usage.addDays(today, -8)]: { f: 7, i: 7, o: 0, w: 0 }, [usage.addDays(today, -20)]: { f: 1 } }, 1);
  assert.deepEqual(t.days.map((d) => d.freshTokens), [0, 0, 0, 0, 0, 7, 0]);
  assert.equal(t.more, true);
  // The same reset moved by a few seconds is the same week, not a new one.
  assert.equal(usage.sameReset(r0, r0 + 5, "7d"), true);
  assert.equal(usage.sameReset(r0, r0 + WEEK, "7d"), false);
}

test("new options: a source the host provides is peeked again on the same key, so the host hears a new refresh", async () => {
  const p = page({ instance: "claude-1" });
  const { claim } = await provided(p, { from: "aiUsage", args: () => ({ tzOffsetMinutes: 0 }) }, { data: { used: 1 } });
  // The widget's refresh went from 1 min to 15 min in Settings: the key is the same, nothing is
  // claimed, but the host is told again of the page (the period is the bridge's, from the config).
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config"), { refresh: "15m" });
  const peek = await p.next("source.peek");
  assert.deepEqual([peek.args.key, peek.args.from], [claim.args.key, "aiUsage"]);
  p.reply(peek, { data: { used: 1 }, at: Date.now(), error: null, every: 900000, next: null, runner: true });
  await frames();
  assert.equal(p.calls.filter((c) => c.method === "source.claim").length, 1);
  assert.ok(!p.calls.some((c) => c.method === "source.leave"));
});

test("host.alarm: set and cancel; one going off reaches onAlarm on the widget's runner and alarm.on", async () => {
  const p = page();
  const heard = [];
  p.host.alarm.on((a) => heard.push(["on", a.name, a.at]));
  p.host.widget({ render() {}, onAlarm: (a) => heard.push(["onAlarm", a.name, a.runner]) });
  // One that comes before the page opened waits for the gate.
  p.send({ event: "alarm", data: { name: "early", at: 1 } });
  p.reply(await p.next("config"), {});
  await frames();
  const set = p.host.alarm.set("end", new Date(5000), { title: "Time's up" });
  const c = await p.next("alarm.set");
  assert.deepEqual(c.args, { name: "end", at: 5000, title: "Time's up", body: "" });
  p.reply(c, null);
  await set;
  p.host.alarm.cancel("end");
  assert.deepEqual((await p.next("alarm.cancel")).args, { name: "end" });
  p.send({ event: "alarm", data: { name: "end", at: 5000 } });
  await frames();
  assert.deepEqual(heard, [["on", "early", 1], ["onAlarm", "early", true], ["on", "end", 5000], ["onAlarm", "end", true]]);
  assert.ok(p.host.supports("alarm"));
});

test("Timer: a widget takes the old shared timer over within a minute of the first, later ones start fresh", () => {
  // The plugin's page with a host that records its widget and its writes, and elements that do nothing.
  const node = () => ({ dataset: {}, style: {}, addEventListener() {}, setAttribute() {}, replaceChildren() {}, getClientRects: () => [] });
  const writes = [];
  let def;
  const win = {
    document: { getElementById: node, querySelectorAll: () => [], createElement: node },
    Date,
    host: {
      widget: (d) => ((def = d), { state: {} }), supports: () => true, setHeader() {}, t: (s) => s.en, locale: "en", timeZone: "UTC", variant: "pomodoro",
      storage: { set: (k, v) => (writes.push([k, v]), Promise.resolve()) },
    },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL("../../plugins/glyx.timer/main.js", import.meta.url), "utf8"), win);
  const timer = def.state.timer;
  const config = { focus: 25, shortBreak: 5, longBreak: 15, longEvery: 4 };
  // The old keys: the shared timer, and when it moved to a widget of its own.
  assert.deepEqual(timer.key(config), "timer:pomodoro");
  assert.deepEqual(timer.legacy(config), ["timer:pomodoro", "timer:pomodoro:moved"]);
  const shared = { running: true, endsAt: Date.now() + 600000, left: 1500000, total: 1500000, phase: "focus", round: 2, day: "2026-11-02", done: 2 };
  // The first widget takes it over, and marks when.
  const first = timer.migrate({ "timer:pomodoro": shared }, 0, { config });
  assert.deepEqual([first.round, first.done, first.running], [2, 2, true]);
  assert.deepEqual(writes.map((w) => w[0]), ["timer:pomodoro:moved"]);
  // Another within a minute (the same start) takes it over too, and marks nothing.
  const second = timer.migrate({ "timer:pomodoro": shared, "timer:pomodoro:moved": Date.now() - 20000 }, 0, { config });
  assert.deepEqual([second.round, second.running, writes.length], [2, true, 1]);
  // One added later starts fresh, not from a round that has long moved on.
  const later = timer.migrate({ "timer:pomodoro": shared, "timer:pomodoro:moved": Date.now() - 120000 }, 0, { config });
  assert.deepEqual([later.round, later.running, later.left, later.phase], [0, false, 25 * 60000, "focus"]);
  // It ticks by the second while it runs, not at all otherwise.
  assert.equal(def.tick({ config, variant: "pomodoro", state: { timer: { value: shared } } }), "second");
  assert.equal(def.tick({ config, variant: "pomodoro", state: { timer: { value: null } } }), null);
});

test("Monitor: a widget in a pill on another page (its hidden frame) tells an outage; a panel does not", async () => {
  // The plugin's onData, with a host that records its widget and what it notifies.
  let def;
  const told = [];
  const win = {
    addEventListener() {}, setTimeout: pageTimeout, clearTimeout: pageClear,
    host: {
      widget: (d) => (def = d), onSize() {}, setPresence() {}, t: (s) => s.en, locale: "en", timeZone: "UTC",
      notify: (title) => (told.push(title), Promise.resolve()),
    },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL("../../plugins/glyx.monitor/main.js", import.meta.url), "utf8"), win);
  const url = "https://api";
  const config = { targets: [{ name: "api", url }], failAfter: 2 };
  const handle = (value) => ({
    value,
    async patch(p) { this.value = { ...this.value, ...p }; },
    async update(fn) { this.value = fn(JSON.parse(JSON.stringify(this.value))); },
  });
  const st = { history: handle({}), alerted: handle({}) };
  const check = (i, up, mode) => def.onData({ data: { [url]: { t: i * 60_000 + 1, up, label: up ? "1 ms" : "down" } }, part: url, runner: mode !== "panel", complete: true, mode, config, state: st });
  // A panel's copy says nothing: its card does.
  check(1, false, "panel");
  check(2, false, "panel");
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(told, []);
  // The hidden frame writes the checks and tells the outage, once.
  st.history.value = {};
  check(3, true, "headless");
  check(4, false, "headless");
  check(5, false, "headless");
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(st.history.value[url].length, 3);
  assert.deepEqual(told, ["api down"]);
  assert.equal(st.alerted.value[url].up, false);
});

test("Timer: the end alarm follows the timer as the page finds it, its variant and its options", () => {
  /** The plugin's page opened on `value` (the state `timer`): the alarms it set and cancelled. */
  const open = ({ variant = "pomodoro", value = null, mode = "card", config = {} } = {}) => {
    const node = () => ({ dataset: {}, style: {}, addEventListener() {}, setAttribute() {}, replaceChildren() {}, getClientRects: () => [] });
    const asked = [];
    let def;
    const win = {
      document: { getElementById: node, querySelectorAll: () => [], createElement: node },
      Date, Intl, JSON,
      host: {
        widget: (d) => ((def = d), { state: { timer: { value }, stats: { value: null } } }), supports: () => true, setHeader() {},
        t: (s) => s.en, locale: "en", timeZone: "UTC", variant, mode, storage: { set: () => Promise.resolve() },
        alarm: {
          set: (name, at, opts) => (asked.push(["set", name, at, opts.title ?? null, opts.body ?? null]), Promise.resolve()),
          cancel: (name) => (asked.push(["cancel", name]), Promise.resolve(true)),
        },
      },
    };
    vm.createContext(hostHelpers(win));
    vm.runInContext(readFileSync(new URL("../../plugins/glyx.timer/main.js", import.meta.url), "utf8"), win);
    const cfg = { focus: 25, shortBreak: 5, longBreak: 15, longEvery: 4, autoStart: true, ...config };
    return { asked, glance: () => def.glance({ config: cfg }), win };
  };
  const endsAt = Date.now() + 600000;
  const running = { running: true, endsAt, left: 1500000, total: 1500000, phase: "focus", round: 0, day: "2026-11-02", done: 0 };
  // A round already running when the page opens (an update mid-round, a restore) gets its alarm,
  // once; it never says the next round started, as no page may be there to start it.
  const a = open({ value: running });
  a.glance();
  a.glance();
  assert.deepEqual(a.asked, [["set", "end", endsAt, "Focus round done", "Next: Short break, 5 min"]]);
  // Notifications turned off: set again without words.
  const b = open({ value: running, config: { notify: false } });
  b.glance();
  assert.deepEqual(b.asked, [["set", "end", endsAt, null, null]]);
  // The widget now a stopwatch (or the other variant's timer idle): the old end is cancelled.
  const c = open({ variant: "stopwatch", value: null });
  c.glance();
  assert.deepEqual(c.asked, [["cancel", "end"]]);
  // A round past its end is left to the end (late, or its alarm rang); a panel asks nothing.
  const d = open({ value: { ...running, endsAt: Date.now() - 1000 } });
  d.glance();
  assert.deepEqual(d.asked, []);
  const e = open({ value: running, mode: "panel" });
  e.glance();
  assert.deepEqual(e.asked, []);
});

test("READ_ONLY: the card's error line says why a write was refused, until one goes through", async () => {
  const why = "The data folder D:\\Glyx is not available, so Glyx runs read-only and keeps nothing widgets save.";
  const p = page();
  const renders = [];
  const w = p.host.widget({ state: { items: { default: [] } }, render: (a) => renders.push(a.state.items.value) });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("items", [], { shape: "list" })]);
  await frames();
  assert.equal(p.statuses().at(-1).status, "ok");
  const warn = console.warn;
  console.warn = () => {};
  try {
    const one = w.state.items.ops([{ op: "insert", item: { id: "1" } }]);
    p.send({ id: (await p.next("state.ops")).id, ok: false, error: { code: "READ_ONLY", message: why } });
    await assert.rejects(one, (e) => e.code === "READ_ONLY");
    await frames();
    assert.deepEqual([p.statuses().at(-1).status, p.statuses().at(-1).message], ["error", why]);
    assert.deepEqual(w.state.items.value, []);
    assert.deepEqual(renders.at(-1), []);
  } finally {
    console.warn = warn;
  }
  // The folder takes writes again: the next write clears the line.
  const two = w.state.items.ops([{ op: "insert", item: { id: "2" } }]);
  p.reply(await p.next("state.ops"), { rev: 2, epoch: "e1", value: [{ id: "2" }] });
  await two;
  await frames();
  assert.deepEqual([p.statuses().at(-1).status, p.statuses().at(-1).message], ["ok", undefined]);
});

test("a full store: the write goes, the error line says so with its code, and a page older than the data asks to be loaded again once", async () => {
  const p = page();
  const w = p.host.widget({ state: { items: { default: [] } }, render() {} });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("items", [], { shape: "list" })]);
  await frames();
  const warn = console.warn;
  console.warn = () => {};
  try {
    const one = w.state.items.ops([{ op: "insert", item: { id: "1" } }]);
    p.send({ id: (await p.next("state.ops")).id, ok: false, error: { code: "QUOTA_EXCEEDED", message: "plugin storage is limited to 16 MB" } });
    await assert.rejects(one, (e) => e.code === "QUOTA_EXCEEDED");
    await frames();
    const last = p.statuses().at(-1);
    assert.deepEqual([last.status, last.code, last.message], ["error", "QUOTA_EXCEEDED", "plugin storage is limited to 16 MB"]);
    assert.deepEqual(w.state.items.value, []);
    // Older code than the data (installed over it): the shell is asked, once, to load the page again.
    for (let i = 0; i < 2; i++) {
      const stale = w.state.items.ops([{ op: "insert", item: { id: "s" } }]);
      p.send({ id: (await p.next("state.ops")).id, ok: false, error: { code: "STALE_CODE", message: "older code" } });
      await assert.rejects(stale);
    }
    await frames();
    assert.equal(p.posts.filter((m) => m.type === "stale").length, 1);
    assert.equal(p.statuses().at(-1).code, "STALE_CODE");
    // Any other failure (the disk) is said too: a plain sentence around the host's words.
    const lost = w.state.items.ops([{ op: "insert", item: { id: "d" } }]);
    p.send({ id: (await p.next("state.ops")).id, ok: false, error: { code: "INTERNAL", message: "disk" } });
    await assert.rejects(lost, (e) => e.code === "INTERNAL");
    await frames();
    assert.deepEqual([p.statuses().at(-1).code, p.statuses().at(-1).message], ["INTERNAL", "Could not save (disk). Your last change was not kept."]);
  } finally {
    console.warn = warn;
  }
  const two = w.state.items.ops([{ op: "insert", item: { id: "2" } }]);
  p.reply(await p.next("state.ops"), { rev: 2, epoch: "e1", value: [{ id: "2" }] });
  await two;
  await frames();
  assert.deepEqual([p.statuses().at(-1).status, p.statuses().at(-1).code], ["ok", undefined]);
});

test("each: changed names the part that came; a slow render is said once", async () => {
  const p = page();
  const renders = [];
  p.host.widget({
    source: { each: (c) => c.feeds.map((u) => ({ key: u })), load: async ({ part }) => [part.key] },
    render: (a) => {
      renders.push(a.changed);
      const until = Date.now() + 60;
      while (Date.now() < until);
    },
  });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), { feeds: ["a", "b"] });
  for (const c of [await p.next("source.peek"), await p.next("source.peek")]) p.reply(c, empty);
  const claims = [await p.next("source.claim"), await p.next("source.claim")];
  p.reply(claims[0], { decision: "run", lease: "La" });
  const put = await p.next("source.put");
  p.reply(put, { at: 1 });
  await frames();
  assert.ok(renders.at(-1).includes("data.a") && renders.at(-1).includes("data") && !renders.at(-1).includes("data.b"));
  p.reply(claims[1], { decision: "run", lease: "Lb" });
  p.reply(await p.next("source.put"), { at: 2 });
  await frames();
  assert.ok(renders.at(-1).includes("data.b"));
  const slow = p.posts.filter((m) => m.type === "slow");
  assert.equal(slow.length, 1, "at most once a minute");
  assert.ok(slow[0].ms > 50);
});

test("no write waits in the page: each leaves at once, in the order made, and update's goes behind them", async () => {
  const p = page();
  const w = p.host.widget({ state: { marks: { default: {} } }, render() {} });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("marks", {}, { shape: "map" })]);
  await frames();
  const writes = [];
  for (let i = 0; i < 25; i++) writes.push(w.state.marks.patch({ [`k${i}`]: i }));
  const updated = w.state.marks.update((v) => ({ ...v, last: true }));
  // None answered yet, and all 25 are with the shell already (its queue keeps their order and
  // outlives this iframe, src/frames.js): a page taken away now loses none of them.
  const sent = p.calls.filter((c) => c.method === "state.patch");
  assert.deepEqual(sent.map((c) => c.args.patch), Array.from({ length: 25 }, (_, i) => ({ [`k${i}`]: i })));
  assert.equal(Object.keys(w.state.marks.value).length, 25, "all shown at once");
  // update reads, then writes: its compare-and-set leaves after every write made before it.
  p.reply(await p.next("state.get"), { value: {}, v: 1, rev: 1, epoch: "e1" });
  const cas = await p.next("state.cas");
  assert.ok(sent.every((c) => c.id < cas.id), "the shell hears the 25 first");
  let value = {};
  for (const c of sent) p.reply(c, { rev: c.id, epoch: "e1", value: (value = { ...value, ...c.args.patch }) });
  p.reply(cas, { rev: cas.id, epoch: "e1", value: { ...value, last: true } });
  await Promise.all([...writes, updated]);
  assert.equal(Object.keys(w.state.marks.value).length, 26);
});

test("the runner of ticks and alarms is the page the shell names; old onTick handlers hear the host's clock and can stop", async () => {
  const p = page({ mode: "card" });
  p.send({ event: "context", data: { instance: "rss-1", frame: "lab:2", mode: "card", runner: false } });
  const heard = [];
  p.host.widget({ render() {}, onAlarm: (a) => heard.push(a.runner) });
  p.reply(await p.next("config"), {});
  await frames();
  p.send({ event: "alarm", data: { name: "x", at: 1 } });
  await frames();
  assert.deepEqual(heard, [false]);
  // host.onTick: a minute of the host's clock reaches it once, and no more once stopped.
  const ticks = [];
  const stop = p.host.onTick("minute", (now) => ticks.push(now.getTime()));
  const at = Math.floor(Date.now() / 60000) * 60000 + 60000;
  p.send({ event: "tick", data: { unit: "minute", at } });
  p.send({ event: "tick", data: { unit: "minute", at: at + 10 } });
  assert.deepEqual(ticks, [at]);
  // A minute a little older is a late message; one two hours older is the clock set back.
  p.send({ event: "tick", data: { unit: "minute", at: at - 30000 } });
  p.send({ event: "tick", data: { unit: "minute", at: at - 7200000 } });
  p.send({ event: "tick", data: { unit: "minute", at: at - 7140000 } });
  assert.deepEqual(ticks.splice(1), [at - 7200000, at - 7140000]);
  stop();
  p.send({ event: "tick", data: { unit: "minute", at: at + 60000 } });
  assert.deepEqual(ticks, [at]);
});

test("atOf: items the host stamped when it first saw them get their own times", async () => {
  const p = page();
  p.host.widget({ state: { hidden: { default: {}, atOf: (v) => (typeof v === "number" ? v : null) } }, render() {} });
  p.reply(await p.next("config"), {});
  p.reply(await p.next("state.load"), [row("hidden", { a: 100, b: "x", c: 300 }, { shape: "map", stamped: ["a", "b"] })]);
  const dates = await p.next("state.dates");
  assert.deepEqual(dates.args, { name: "hidden", at: { a: 100 } });
});

test("new options while a load runs: its part goes, the new key loads, and the old load's data is never drawn", async () => {
  const p = page();
  const renders = [];
  let release;
  const w = p.host.widget({
    source: { key: (c) => c.feed, load: ({ config }) => (config.feed === "a" ? new Promise((r) => (release = r)) : Promise.resolve(["b"])) },
    render: (a) => renders.push(a.data),
  });
  p.send({ event: "refresh", data: "init" });
  p.reply(await p.next("config"), { feed: "a" });
  p.reply(await p.next("source.peek"), empty);
  p.reply(await p.next("source.claim"), { decision: "run", lease: "La" });
  await frames();
  assert.equal(w.status.loading, true);
  p.send({ event: "refresh", data: "config" });
  p.reply(await p.next("config"), { feed: "b" });
  const leave = await p.next("source.leave");
  p.reply(await p.next("source.peek"), empty);
  p.reply(await p.next("source.claim"), { decision: "run", lease: "Lb" });
  p.reply(await p.next("source.put"), { at: 2 });
  await frames();
  assert.deepEqual(w.data, ["b"]);
  release(["a"]);
  await frames();
  assert.deepEqual(w.data, ["b"]);
  assert.ok(!p.calls.some((c) => c.method === "source.put" && c.args.lease === "La"), "the old load's data is not put");
  assert.ok(renders.length > 0 && renders.every((d) => d === null || d[0] === "b"), "it rendered, and never the old feed");
  assert.notEqual(leave.args.key, p.calls.filter((c) => c.method === "source.claim").at(-1).args.key);
});

// Refresh feedback (docs/widget-architecture.md §13.2c): after a refresh button's refresh the
// page tells the shell how it went, { type: "refreshed", result: "new" | "same" | "error" }.
const refreshed = (p) => p.posts.filter((m) => m.type === "refreshed").map((m) => (m.message ? [m.result, m.message] : m.result));

test("refreshed: new data from a load, then a failure with its reason", async () => {
  let n = 0;
  let fails = false;
  const p = await started({ source: { load: async () => { if (fails) throw new Error("HTTP 503"); return ++n; } } });
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L1", every: 600000 });
  p.reply(await p.next("source.put"), { at: Date.now() });
  await frames();
  // The first claim is not a refresh button's: nothing is said.
  assert.deepEqual(refreshed(p), []);
  p.send({ event: "refresh", data: "manual", fresh: true });
  const claim = await p.next("source.claim");
  assert.deepEqual([claim.args.reason, claim.args.fresh], ["manual", true]);
  p.reply(claim, { decision: "run", lease: "L2", every: 600000 });
  await frames();
  assert.deepEqual(refreshed(p), []);
  p.reply(await p.next("source.put"), { at: Date.now() });
  await frames();
  assert.deepEqual(refreshed(p), ["new"]);
  fails = true;
  p.send({ event: "refresh", data: "manual", fresh: true });
  p.reply(await p.next("source.claim"), { decision: "run", lease: "L3", every: 600000 });
  p.reply(await p.next("source.fail"), { retryAt: 1 });
  await frames();
  assert.deepEqual(refreshed(p), ["new", ["error", "HTTP 503"]]);
  // Offline: the claim is skipped with an error.
  p.send({ event: "refresh", data: "manual", fresh: true });
  p.reply(await p.next("source.claim"), { decision: "skip", error: { code: "OFFLINE", message: "No network", at: 1 } });
  await frames();
  assert.deepEqual(refreshed(p).at(-1), ["error", "No network"]);
});

test("refreshed: same when the data did not change (fresh in the cache, or a host read of the same numbers)", async () => {
  const p = await started({ source: { load: async () => 1 } }, { cache: { ...empty, data: 1, at: Date.now() } });
  p.reply(await p.next("source.claim"), { decision: "skip", every: 600000 });
  await frames();
  p.send({ event: "refresh", data: "manual", fresh: true });
  p.reply(await p.next("source.claim"), { decision: "skip", every: 600000 });
  await frames();
  assert.deepEqual(refreshed(p), ["same"]);
  // aiUsage: a snapshot's own time is not news; its numbers are.
  const snap = (used, generatedAt) => ({ generatedAt, providers: [{ id: "claude", windows: [{ kind: "5h", usedPct: used }] }] });
  const q = await started({ source: { from: "aiUsage", args: { tzOffsetMinutes: 0 } } }, { cache: { ...empty, data: snap(10, 1), at: 1000 } });
  q.reply(await q.next("source.claim"), { decision: "host", data: snap(10, 2), at: 2000 });
  await frames();
  q.send({ event: "refresh", data: "manual", fresh: true });
  q.reply(await q.next("source.claim"), { decision: "host", data: snap(10, 3), at: 3000 });
  await frames();
  q.send({ event: "refresh", data: "manual", fresh: true });
  q.reply(await q.next("source.claim"), { decision: "host", data: snap(12, 4), at: 4000 });
  await frames();
  assert.deepEqual(refreshed(q), ["same", "new"]);
  // A refresh of a ticking source or an interval is no button's: nothing is said.
  q.send({ event: "refresh", data: "interval" });
  q.reply(await q.next("source.claim"), { decision: "host", data: snap(13, 5), at: 5000 });
  await frames();
  assert.deepEqual(refreshed(q), ["same", "new"]);
});

test("refreshed: a widget with no source is up to date at once; a refresh before the gate is told after it", async () => {
  const p = await started({ state: {} });
  p.send({ event: "refresh", data: "manual", fresh: true });
  await frames();
  assert.deepEqual(refreshed(p), ["same"]);
  // Clicked while the page still reads its config: told once its first claim is done.
  const q = page();
  q.host.widget({ source: { load: async () => 7 }, render() {} });
  q.send({ event: "refresh", data: "init" });
  q.send({ event: "refresh", data: "manual", fresh: true });
  q.reply(await q.next("config"), {});
  q.reply(await q.next("source.peek"), empty);
  const claim = await q.next("source.claim");
  assert.equal(claim.args.fresh, true);
  q.reply(claim, { decision: "run", lease: "L1" });
  q.reply(await q.next("source.put"), { at: Date.now() });
  await frames();
  assert.deepEqual(refreshed(q), ["new"]);
});

test("refreshed: an onRefresh page says new when its handlers resolve, error when one throws", async () => {
  const p = page();
  let fail = false;
  let hold = null;
  p.host.onRefresh(async (reason) => {
    await frames(1);
    if (hold) await hold;
    if (fail && reason === "manual") throw new Error("Feed down");
  });
  p.send({ event: "refresh", data: "init" });
  await frames(6);
  assert.deepEqual(refreshed(p), []);
  p.send({ event: "refresh", data: "manual", fresh: true });
  await frames(6);
  assert.deepEqual(refreshed(p), ["new"]);
  fail = true;
  p.send({ event: "refresh", data: "manual", fresh: true });
  await frames(6);
  assert.deepEqual(refreshed(p), ["new", ["error", "Feed down"]]);
  // A click while a refresh runs is told after the one it waited for.
  fail = false;
  let release;
  hold = new Promise((r) => (release = r));
  p.send({ event: "refresh", data: "interval" });
  p.send({ event: "refresh", data: "manual", fresh: true });
  await frames(6);
  assert.equal(refreshed(p).length, 2);
  hold = null;
  release();
  await frames(8);
  assert.deepEqual(refreshed(p).slice(2), ["new"]);
});

test("a command with a seq says how it went: its say, false, a throw, async, no handler; none without a seq", async () => {
  const p = page({ instance: "@app:glyx.notes", mode: "headless" });
  const done = () => p.posts.filter((m) => m.type === "commandDone");
  p.host.commands.on("say", ({ text }) => ({ say: `Added ${text}` }));
  p.host.commands.on("no", () => false);
  p.host.commands.on("throw", () => {
    throw new Error("Inbox is full");
  });
  p.host.commands.on("later", async ({ text }) => (await new Promise((r) => setTimeout(r, 5)), { open: true, say: text }));
  p.host.commands.on("two", () => undefined);
  p.host.commands.on("two", () => ({ ok: false, say: "x".repeat(300) }));
  p.host.commands.on("old", () => {});
  const run = async (id, text, seq) => {
    p.send({ event: "command", data: { id, text, seq } });
    await frames(6);
    await new Promise((r) => setTimeout(r, 10));
    return done().find((m) => m.seq === seq);
  };
  const pick = (m) => m && [m.ok, m.say, m.open];
  assert.deepEqual(pick(await run("say", "milk", "s1")), [true, "Added milk", false]);
  assert.deepEqual(pick(await run("no", "", "s2")), [false, "", false]);
  assert.deepEqual(pick(await run("throw", "", "s3")), [false, "Inbox is full", false]);
  assert.deepEqual(pick(await run("later", "hi", "s4")), [true, "hi", true]);
  // One handler of two failing fails it; the say is cut to 160.
  const two = await run("two", "", "s5");
  assert.deepEqual([two.ok, two.say.length], [false, 160]);
  // A handler that returns nothing (one written before replies) did it.
  assert.deepEqual(pick(await run("old", "", "s6")), [true, "", false]);
  assert.deepEqual(pick(await run("nobody", "", "s7")), [false, "", false]);
  // From an older shell, with no seq: the handler runs, nothing is posted.
  const before = done().length;
  let ran = 0;
  p.host.commands.on("quiet", () => void ran++);
  p.send({ event: "command", data: { id: "quiet", text: "" } });
  await frames(6);
  assert.equal(ran, 1);
  assert.equal(done().length, before);
});

test("a command's reply waits for the gate: the handler runs once the widget's state is read", async () => {
  const p = page();
  const seen = [];
  p.host.widget({ state: { items: { default: [] } }, render: () => {} });
  p.host.commands.on("add", ({ text }) => (seen.push(text), { say: "ok" }));
  p.send({ event: "refresh", data: "init" });
  p.send({ event: "command", data: { id: "add", text: "milk", seq: "g1" } });
  p.reply(await p.next("config"), {});
  await frames();
  assert.deepEqual(seen, []);
  assert.ok(!p.posts.some((m) => m.type === "commandDone"));
  p.reply(await p.next("state.load"), [row("items", [], { shape: "list" })]);
  await frames(8);
  assert.deepEqual(seen, ["milk"]);
  assert.deepEqual(p.posts.filter((m) => m.type === "commandDone").map((m) => [m.seq, m.ok, m.say]), [["g1", true, "ok"]]);
});

test("host.commands.run asks the shell for another package's command, with whether a gesture led to it", async () => {
  const p = page();
  assert.equal(p.host.supports("commands.run"), true);
  // No userActivation (an old WebView): counted as a gesture, as openUrl does.
  const done = p.host.commands.run("glyx.todo", "add", "Call Nam back");
  const call = await p.next("commands.run");
  assert.deepEqual(call.args, { plugin: "glyx.todo", id: "add", text: "Call Nam back", gesture: true });
  p.reply(call, { name: "To-do", title: "Shopping" });
  assert.deepEqual(JSON.parse(JSON.stringify(await done)), { name: "To-do", title: "Shopping" });
  // Not from a click or key: the shell asks the user; a refusal rejects with its code.
  p.win.navigator.userActivation = { isActive: false };
  const asked = p.host.commands.run("glyx.calendar", "add", 5);
  const second = await p.next("commands.run");
  assert.deepEqual(second.args, { plugin: "glyx.calendar", id: "add", text: "5", gesture: false });
  p.fail(second, "CANCELLED");
  await assert.rejects(asked, { code: "CANCELLED" });
});
