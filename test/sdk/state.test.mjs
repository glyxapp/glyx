// node --test test/sdk/state.test.mjs
// host.state in glyx-sdk.js (docs/widget-data.md §4.4.1, §11.2): the SDK runs in a bare VM with
// just enough of a page around it, and the test plays the shell, answering its calls by hand.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");

/**
 * A page running the SDK. `calls` are what it asked the shell; `answer` replies to one. `timeout`
 * stands in for the page's setTimeout (a test fires the SDK's two-minute limit by hand), `locale`
 * is the language the shell names.
 */
function page({ instance = "words-1", frame = "card:1", mode = "card", timeout = setTimeout, locale = null } = {}) {
  const calls = [];
  const waiting = [];
  const onMessage = [];
  const el = () => ({ dataset: {}, style: { setProperty() {} }, toggleAttribute() {} });
  const win = {
    console,
    navigator: { language: "en" },
    document: { visibilityState: "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener: (type, cb) => type === "message" && onMessage.push(cb),
    setTimeout: timeout,
    clearTimeout,
  };
  win.window = win;
  const posts = [];
  win.parent = {
    postMessage(msg) {
      if (typeof msg.id !== "number") return void posts.push(JSON.parse(JSON.stringify(msg)));
      calls.push(JSON.parse(JSON.stringify(msg)));
      waiting.splice(0).forEach((w) => w());
    },
  };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  const send = (data) => onMessage.forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance, frame, mode, locale } });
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
    host: win.host,
    calls,
    posts,
    send,
    next,
    reply: (call, result) => send({ id: call.id, ok: true, result }),
    fail: (call, code, message = code) => send({ id: call.id, ok: false, error: { code, message } }),
    event: (data) => send({ event: "state", data }),
    /** The last status the page sent the shell: the card's dot and error line. */
    status: () => posts.filter((m) => m.type === "status").at(-1),
  };
}

/** Runs `fn` with console.warn silent: a write that is not kept is said there once per code. */
async function quiet(fn) {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const loaded = (value, extra = {}) => [{ name: "known", key: "known:en", storageKey: "known:en", shape: "set", version: 1, value, v: 1, rev: 3, epoch: "e1", ...extra }];

/** A page with handle `known` (a set, at rev 3 of epoch "e1") open. */
async function open(value = ["a"], opts = { key: "known:en" }, extra = {}) {
  const p = page();
  const handle = p.host.state("known", opts);
  p.reply(await p.next("state.load"), loaded(value, extra));
  return { ...p, known: await handle };
}

test("a write shows at once and the host's reply replaces it", async () => {
  const { known, next, reply } = await open();
  const seen = [];
  known.onChange((v, info) => seen.push([v, info.by]));
  const done = known.ops([{ op: "add", values: ["b"] }]);
  assert.deepEqual(known.value, ["a", "b"]);
  const call = await next("state.ops");
  assert.deepEqual(call.args, { name: "known", key: "known:en", ops: [{ op: "add", values: ["b"] }], default: null, v: 1 });
  // The host merged in a write from another page the same moment.
  reply(call, { rev: 5, epoch: "e1", value: ["a", "z", "b"] });
  await done;
  assert.deepEqual([known.value, known.rev], [["a", "z", "b"], 5]);
  assert.deepEqual(seen, [[["a", "b"], "self"], [["a", "z", "b"], "self"]]);
});

test("an event for one write never undoes another still on its way", async () => {
  const { known, next, reply, event } = await open();
  const one = known.ops([{ op: "add", values: ["b"] }]);
  const two = known.ops([{ op: "add", values: ["c"] }]);
  const [first, second] = [await next("state.ops"), await next("state.ops")];
  // The event of the first write comes before its reply and before the second is answered.
  event({ scope: "plugin", instance: "words-1", frame: "card:1", name: "known", key: "known:en", rev: 4, epoch: "e1", value: ["a", "b"] });
  assert.deepEqual(known.value, ["a", "b", "c"]);
  reply(second, { rev: 5, epoch: "e1", value: ["a", "b", "c"] });
  await two;
  // The first write's reply comes last, with an older revision: base stays at rev 5.
  reply(first, { rev: 4, epoch: "e1", value: ["a", "b"] });
  await one;
  assert.deepEqual([known.value, known.rev], [["a", "b", "c"], 5]);
});

test("a failed write is dropped again and rejects", async () => {
  const { known, next, fail } = await open();
  const done = known.ops([{ op: "add", values: ["b"] }]);
  assert.deepEqual(known.value, ["a", "b"]);
  fail(await next("state.ops"), "QUOTA_EXCEEDED");
  await assert.rejects(done, (e) => e.code === "QUOTA_EXCEEDED");
  assert.deepEqual(known.value, ["a"]);
});

test("an older revision is ignored; another epoch or the host's own change is not", async () => {
  const { known, event } = await open();
  const base = { scope: "plugin", instance: "words-2", frame: "card:7", name: "known", key: "known:en", epoch: "e1" };
  event({ ...base, rev: 2, value: ["old"] });
  event({ ...base, rev: 3, value: ["same"] });
  assert.deepEqual(known.value, ["a"]);
  event({ ...base, rev: 1, epoch: "e2", value: ["cleared"] });
  assert.deepEqual([known.value, known.rev], [["cleared"], 1]);
  // Written by the host (no frame): taken whatever its revision.
  event({ ...base, frame: null, instance: null, epoch: "e2", rev: 0, value: ["imported"] });
  assert.deepEqual(known.value, ["imported"]);
  // Another key, or another state, is not this handle's.
  event({ ...base, epoch: "e2", key: "known:vi", rev: 9, value: ["vi"] });
  event({ ...base, epoch: "e2", name: "learning", rev: 9, value: ["x"] });
  assert.deepEqual(known.value, ["imported"]);
});

test("whose change it is comes from the instance and frame that wrote it", async () => {
  const { known, event } = await open();
  const by = [];
  known.onChange((_, info) => by.push(info.by));
  let rev = 3;
  const from = (instance, frame) => event({ scope: "plugin", instance, frame, name: "known", key: "known:en", rev: ++rev, epoch: "e1", value: [String(rev)] });
  from("words-1", "card:1");
  from("words-1", "panel:2");
  from("words-2", "card:3");
  from(null, null);
  assert.deepEqual(by, ["self", "panel", "widget", "host"]);
});

test("a change the sync brought is by \"sync\", with the computer that made it", async () => {
  const { known, event } = await open();
  const heard = [];
  known.onChange((v, info) => heard.push([info.by, info.device?.name ?? null, [...v]]));
  const at = { scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", epoch: "e1" };
  event({ ...at, rev: 4, value: ["a", "b"], sync: true, device: { id: "d2", name: "HOME" } });
  event({ ...at, rev: 5, value: ["a"], sync: false, device: null });
  await tick();
  assert.deepEqual(heard, [["sync", "HOME", ["a", "b"]], ["host", null, ["a"]]]);
  assert.deepEqual(known.devices, [], "not a state each computer keeps its own of");
});

test("a state each computer keeps its own of: devices is this one's value and the others' copies", async () => {
  const me = { id: "d1", name: "OFFICE" };
  const devices = { me, others: [{ id: "d2", name: "HOME", value: ["x"], at: 50, v: 1 }] };
  const { known, event, next, reply, calls } = await open(["a"], { key: "known:en" }, { devices });
  const view = () => known.devices.map((d) => [d.id, d.name, d.me, [...(d.value || [])], d.at]);
  assert.deepEqual(view(), [["d1", "OFFICE", true, ["a"], null], ["d2", "HOME", false, ["x"], 50]]);
  // What this computer writes shows in its own entry at once; the others' are as they were.
  const set = known.set(["a", "b"]);
  assert.deepEqual(view(), [["d1", "OFFICE", true, ["a", "b"], null], ["d2", "HOME", false, ["x"], 50]]);
  reply(await next("state.set"), { rev: 4, epoch: "e1", value: ["a", "b"], v: 1 });
  await set;
  // Another computer's copy changed: the handlers hear it, the value is this computer's still.
  const heard = [];
  known.onChange((v, info) => heard.push([info.by, info.device.name, [...v]]));
  const others = [{ id: "d2", name: "HOME", value: ["x", "y"], at: 60 }, { id: "d3", value: null }];
  event({ scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", sync: true, device: { id: "d2", name: "HOME" }, devices: { me, others } });
  await tick();
  assert.deepEqual(heard, [["sync", "HOME", ["a", "b"]]]);
  assert.deepEqual(view().slice(1), [["d2", "HOME", false, ["x", "y"], 60], ["d3", "", false, [], null]]);
  assert.equal(calls.filter((c) => c.method === "state.get").length, 0, "nothing is read again for it");
  assert.equal(known.rev, 4);
});

test("a plain value two computers both changed is merged by the state's own merge, at open and when it comes", async () => {
  // What the other computer wrote waits on the host (`held`); the page is given both and what
  // it returns is what it asks the host to keep (`set`).
  const p = page();
  const merge = (mine, theirs) => [...new Set([...mine.split("\n"), ...theirs.split("\n")])].join("\n");
  const handle = p.host.state("known", { key: "known:en", merge });
  p.reply(await p.next("state.load"), loaded("milk\nbread", { shape: "value", held: { v: 1, value: "milk\neggs", merge: true } }));
  const first = await p.next("state.merge");
  assert.deepEqual(first.args, { name: "known", key: "known:en", value: "milk\nbread\neggs", v: 1, from: 1, set: true });
  p.reply(first, { rev: 4, epoch: "e1", value: "milk\nbread\neggs" });
  const memo = await handle;
  assert.deepEqual([memo.value, memo.rev], ["milk\nbread\neggs", 4]);
  // The same while the page is open: the host says another one waits, and the page merges it.
  p.event({ scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", sync: true, device: { id: "d2", name: "HOME" }, held: { v: 1, value: "milk\ntea", merge: true } });
  const second = await p.next("state.merge");
  assert.deepEqual([second.args.value, second.args.set], ["milk\nbread\neggs\ntea", true]);
  p.reply(second, { rev: 5, epoch: "e1", value: "milk\nbread\neggs\ntea" });
  await tick();
  assert.equal(memo.value, "milk\nbread\neggs\ntea");
  // A state with no merge of its own leaves it to the host's rules, as an import's value.
  const q = page();
  const plain = q.host.state("known", { key: "known:en" });
  q.reply(await q.next("state.load"), loaded("mine", { shape: "value", held: { v: 1, value: "theirs", merge: true } }));
  const asked = await q.next("state.merge");
  assert.deepEqual(asked.args, { name: "known", key: "known:en", value: "theirs", v: 1, from: 1 });
  q.reply(asked, { rev: 4, epoch: "e1", value: "mine" });
  assert.equal((await plain).value, "mine");
  // This computer, and whether its writes reach the others: asked of the host.
  const who = q.host.device();
  q.reply(await q.next("device"), { id: "d1", name: "OFFICE" });
  const how = q.host.sync.status();
  q.reply(await q.next("sync.status"), { state: "synced", last: 5, waiting: false });
  assert.deepEqual([await who, (await how).state], [{ id: "d1", name: "OFFICE" }, "synced"]);
});

test("a widget's own state hears only its own widget", async () => {
  const { known, event } = await open(["a"], { key: "known:en" });
  event({ scope: "widget", instance: "words-2", frame: "card:3", name: "known", key: "known:en", rev: 8, epoch: "e1", value: ["b"] });
  assert.deepEqual(known.value, ["a"]);
});

test("a large value is read when the event leaves it out", async () => {
  const { known, event, next, reply } = await open();
  event({ scope: "plugin", instance: "words-2", frame: "card:3", name: "known", key: "known:en", rev: 6, epoch: "e1" });
  reply(await next("state.get"), { value: ["big"], v: 1, rev: 6, epoch: "e1" });
  await tick();
  assert.deepEqual(known.value, ["big"]);
});

test("update reads, changes and writes, again after a conflict", async () => {
  const { known, next, reply, fail } = await open();
  const done = known.update((v) => [...v, "n"]);
  reply(await next("state.get"), { value: ["a", "x"], v: 1, rev: 4, epoch: "e1" });
  const cas = await next("state.cas");
  assert.deepEqual([cas.args.rev, cas.args.value], [4, ["a", "x", "n"]]);
  fail(cas, "CONFLICT");
  reply(await next("state.get"), { value: ["a", "x", "y"], v: 1, rev: 5, epoch: "e1" });
  const again = await next("state.cas");
  assert.deepEqual([again.args.rev, again.args.value], [5, ["a", "x", "y", "n"]]);
  reply(again, { rev: 6, epoch: "e1", value: ["a", "x", "y", "n"] });
  await done;
  assert.deepEqual([known.value, known.rev], [["a", "x", "y", "n"], 6]);
});

test("update gives up after five conflicts, and only then does the card say the change was not kept", async () => {
  const { known, next, reply, fail, status } = await open();
  const done = known.update((v) => [...v, "n"]);
  for (let i = 0; i < 5; i++) {
    // A conflict that is tried again is nobody's news.
    assert.equal(status(), undefined);
    reply(await next("state.get"), { value: ["a"], v: 1, rev: 3 + i, epoch: "e1" });
    fail(await next("state.cas"), "CONFLICT", 'state "known" changed (revision 9, not 8)');
  }
  await quiet(() => assert.rejects(done, (e) => e.code === "CONFLICT"));
  // The host's message is for the plugin's author: the card has the plain sentence.
  assert.deepEqual([status().status, status().code, status().message], ["error", "CONFLICT", "Could not save. Your last change was not kept."]);
});

test("a CONFLICT that is tried again shows nothing: update's own, and a first value another page saved first", async () => {
  const { known, next, reply, fail, status } = await open();
  const done = known.update((v) => [...v, "n"]);
  reply(await next("state.get"), { value: ["a"], v: 1, rev: 3, epoch: "e1" });
  fail(await next("state.cas"), "CONFLICT");
  reply(await next("state.get"), { value: ["a", "x"], v: 1, rev: 4, epoch: "e1" });
  reply(await next("state.cas"), { rev: 5, epoch: "e1", value: ["a", "x", "n"] });
  await done;
  assert.equal(status(), undefined);
  // A page that lost the race to save its first value reads the winner's, and says nothing either.
  const p = page();
  const handle = p.host.state("seed", { default: () => 42 });
  p.reply(await p.next("state.load"), [{ name: "seed", key: "seed", storageKey: "seed", shape: "value", version: 1, value: null, v: 1, rev: 0, epoch: "e1" }]);
  p.fail(await p.next("state.cas"), "CONFLICT");
  p.reply(await p.next("state.get"), { value: 7, v: 1, rev: 1, epoch: "e1" });
  assert.equal((await handle).value, 7);
  assert.equal(p.status(), undefined);
});

test("a default function runs once and is saved; a page that lost the race reads the winner", async () => {
  const p = page();
  let runs = 0;
  const handle = p.host.state("seed", { default: () => ++runs * 10 });
  p.reply(await p.next("state.load"), [{ name: "seed", key: "seed", storageKey: "@w/words-1/seed", shape: "value", version: 1, value: null, v: 1, rev: 2, epoch: "e1" }]);
  const cas = await p.next("state.cas");
  assert.deepEqual([cas.args.rev, cas.args.value], [2, 10]);
  p.fail(cas, "CONFLICT");
  p.reply(await p.next("state.get"), { value: 77, v: 1, rev: 3, epoch: "e1" });
  const seed = await handle;
  assert.deepEqual([seed.value, seed.rev, runs], [77, 3, 1]);
  // A value default is not saved: it shows until something is written, and patch starts from it.
  const q = page();
  const pageHandle = q.host.state("page", { default: { page: 1, extra: 0 } });
  q.reply(await q.next("state.load"), [{ name: "page", key: "page", storageKey: "page", shape: "value", version: 1, value: null, v: 1, rev: 0, epoch: "e1" }]);
  const pg = await pageHandle;
  assert.deepEqual(pg.value, { page: 1, extra: 0 });
  pg.patch({ page: 2 });
  assert.deepEqual(pg.value, { page: 2, extra: 0 });
  assert.deepEqual((await q.next("state.patch")).args.default, { page: 1, extra: 0 });
  assert.ok(!q.calls.some((c) => c.method === "state.cas"));
});

test("a legacy key is carried over once through migrate", async () => {
  const p = page({ instance: "rss-2" });
  const handle = p.host.state("seen", { default: {}, legacy: ["@w/{id}/seen", "seen"], migrate: (old, from) => ({ from, keys: Object.keys(old) }) });
  p.reply(await p.next("state.load"), [{ name: "seen", key: "seen2", storageKey: "@w/rss-2/seen2", shape: "value", version: 2, value: null, v: 1, rev: 0, epoch: "e1" }]);
  const first = await p.next("state.legacy");
  // The host learns which state reads the old key, for its sweep of obsolete keys.
  assert.deepEqual(first.args, { key: "@w/rss-2/seen", name: "seen" });
  p.reply(first, null);
  const second = await p.next("state.legacy");
  assert.equal(second.args.key, "seen");
  p.reply(second, { x: 1, y: 2 });
  const cas = await p.next("state.cas");
  assert.deepEqual([cas.args.rev, cas.args.v, cas.args.value], [0, 2, { from: 0, keys: ["x", "y"] }]);
  p.reply(cas, { rev: 1, epoch: "e1", value: { from: 0, keys: ["x", "y"] } });
  const seen = await handle;
  assert.deepEqual(seen.value, { from: 0, keys: ["x", "y"] });
  // Writes carry the declaration's data version.
  seen.set({});
  assert.equal((await p.next("state.set")).args.v, 2);
});

test("a legacy function reads the config, and with a list every key of it", async () => {
  const p = page({ instance: "monitor-1" });
  const migrate = (old, from) => ({ from, urls: Object.fromEntries(Object.entries(old).map(([k, v]) => [k.slice("history:".length), v.length])) });
  const handle = p.host.state("history", { default: {}, legacy: (c) => c.targets.map((t) => `history:${t.url}`), migrate });
  p.reply(await p.next("state.load"), [{ name: "history", key: "history", storageKey: "history", shape: "map", version: 1, value: null, v: 1, rev: 0, epoch: "e1" }]);
  p.reply(await p.next("config"), { targets: [{ url: "https://a" }, { url: "https://b" }, { url: "https://c" }] });
  // All of them at once; those without a value are left out of what migrate gets.
  const reads = [await p.next("state.legacy"), await p.next("state.legacy"), await p.next("state.legacy")];
  assert.deepEqual(reads.map((r) => [r.args.key, r.args.name]), [["history:https://a", "history"], ["history:https://b", "history"], ["history:https://c", "history"]]);
  p.reply(reads[0], [{ t: 1 }, { t: 2 }]);
  p.reply(reads[1], null);
  p.reply(reads[2], [{ t: 3 }]);
  const cas = await p.next("state.cas");
  assert.deepEqual([cas.args.rev, cas.args.value], [0, { from: 0, urls: { "https://a": 2, "https://c": 1 } }]);
  p.reply(cas, { rev: 1, epoch: "e1", value: cas.args.value });
  assert.deepEqual((await handle).value, { from: 0, urls: { "https://a": 2, "https://c": 1 } });
  // None with a value: nothing to carry over, nothing saved.
  const q = page();
  const empty = q.host.state("history", { default: {}, legacy: [(c) => `history:${c.url}`, "old"], migrate });
  q.reply(await q.next("state.load"), [{ name: "history", key: "history", storageKey: "history", shape: "map", version: 1, value: null, v: 1, rev: 0, epoch: "e1" }]);
  q.reply(await q.next("config"), { url: "x" });
  const first = await q.next("state.legacy");
  assert.equal(first.args.key, "history:x");
  q.reply(first, null);
  q.reply(await q.next("state.legacy"), null);
  assert.deepEqual((await empty).value, {});
  assert.ok(!q.calls.some((c) => c.method === "state.cas"));
});

test("a shared map's old keys follow each widget: every widget adds the entries it carries over", async () => {
  const migrate = (old) => Object.fromEntries(Object.entries(old).map(([k, v]) => [k.slice("history:".length), v]));
  const opts = { default: {}, legacy: (c) => c.targets.map((t) => `history:${t.url}`), migrate };
  const row = (value, rev) => [{ name: "history", key: "history", storageKey: "history", shape: "map", version: 1, value, v: 1, rev, epoch: "e1" }];
  // Two widgets open at once with other addresses: "Work" loses the race, then adds its own.
  const work = page({ instance: "monitor-2" });
  const handle = work.host.state("history", opts);
  work.reply(await work.next("state.load"), row(null, 0));
  work.reply(await work.next("config"), { targets: [{ url: "https://api" }, { url: "https://nas" }] });
  work.reply(await work.next("state.legacy"), [{ t: 1 }]);
  work.reply(await work.next("state.legacy"), [{ t: 2 }]);
  work.fail(await work.next("state.cas"), "CONFLICT");
  work.reply(await work.next("state.get"), { value: { "https://nas": [{ t: 9 }], "https://router": [{ t: 3 }] }, v: 1, rev: 1, epoch: "e1" });
  // Only the entry the map lacks; one another widget wrote stays as it is.
  const add = await work.next("state.cas");
  assert.deepEqual([add.args.rev, add.args.value], [1, { "https://nas": [{ t: 9 }], "https://router": [{ t: 3 }], "https://api": [{ t: 1 }] }]);
  work.fail(add, "CONFLICT");
  work.reply(await work.next("state.get"), { value: { "https://nas": [{ t: 9 }], "https://router": [{ t: 4 }] }, v: 1, rev: 2, epoch: "e1" });
  const again = await work.next("state.cas");
  assert.deepEqual([again.args.rev, again.args.value], [2, { "https://nas": [{ t: 9 }], "https://router": [{ t: 4 }], "https://api": [{ t: 1 }] }]);
  work.reply(again, { rev: 3, epoch: "e1", value: again.args.value });
  assert.deepEqual(Object.keys((await handle).value), ["https://nas", "https://router", "https://api"]);
  // One that opens later, the map stored already: its old keys are read, its missing entries added.
  const later = page({ instance: "monitor-3" });
  const h2 = later.host.state("history", opts);
  later.reply(await later.next("state.load"), row({ "https://nas": [{ t: 9 }] }, 5));
  later.reply(await later.next("config"), { targets: [{ url: "https://nas" }, { url: "https://db" }] });
  later.reply(await later.next("state.legacy"), [{ t: 1 }]);
  later.reply(await later.next("state.legacy"), [{ t: 7 }]);
  const cas = await later.next("state.cas");
  assert.deepEqual([cas.args.rev, cas.args.value], [5, { "https://nas": [{ t: 9 }], "https://db": [{ t: 7 }] }]);
  later.reply(cas, { rev: 6, epoch: "e1", value: cas.args.value });
  assert.deepEqual((await h2).value, { "https://nas": [{ t: 9 }], "https://db": [{ t: 7 }] });
  // Every entry there already (or no old key left): nothing is written.
  const done = page({ instance: "monitor-4" });
  const h3 = done.host.state("history", opts);
  done.reply(await done.next("state.load"), row({ "https://nas": [{ t: 9 }] }, 6));
  done.reply(await done.next("config"), { targets: [{ url: "https://nas" }, { url: "https://gone" }] });
  done.reply(await done.next("state.legacy"), [{ t: 1 }]);
  done.reply(await done.next("state.legacy"), null);
  assert.deepEqual((await h3).value, { "https://nas": [{ t: 9 }] });
  assert.ok(!done.calls.some((c) => c.method === "state.cas"));
  // Another widget's carry-over heard while the old keys are read: saved against the revision it
  // read at open, so it loses rather than overwrites, then adds its own entries.
  const heard = page({ instance: "monitor-5" });
  const h4 = heard.host.state("history", opts);
  heard.reply(await heard.next("state.load"), row(null, 0));
  heard.reply(await heard.next("config"), { targets: [{ url: "https://api" }] });
  const read = await heard.next("state.legacy");
  heard.event({ scope: "plugin", instance: "monitor-1", frame: "card:7", name: "history", key: "history", rev: 1, epoch: "e1", value: { "https://nas": [{ t: 9 }] } });
  await tick();
  heard.reply(read, [{ t: 1 }]);
  const first = await heard.next("state.cas");
  assert.deepEqual([first.args.rev, first.args.value], [0, { "https://api": [{ t: 1 }] }]);
  heard.fail(first, "CONFLICT");
  heard.reply(await heard.next("state.get"), { value: { "https://nas": [{ t: 9 }] }, v: 1, rev: 1, epoch: "e1" });
  const added = await heard.next("state.cas");
  assert.deepEqual([added.args.rev, added.args.value], [1, { "https://nas": [{ t: 9 }], "https://api": [{ t: 1 }] }]);
  heard.reply(added, { rev: 2, epoch: "e1", value: added.args.value });
  assert.deepEqual((await h4).value, { "https://nas": [{ t: 9 }], "https://api": [{ t: 1 }] });
});

test("an older data version is migrated and saved with the new one", async () => {
  const p = page();
  const handle = p.host.state("known", { key: "known:en", migrate: (old, from) => old.map((w) => `${w}@${from}`) });
  p.reply(await p.next("state.load"), loaded(["a"], { version: 2, v: 1 }));
  const cas = await p.next("state.cas");
  // An upgrade: the host keeps its items' times, as reshaping one is no edit.
  assert.deepEqual([cas.args.value, cas.args.v, cas.args.rev, cas.args.upgrade], [["a@1"], 2, 3, true]);
  p.reply(cas, { rev: 4, epoch: "e1", value: ["a@1"] });
  assert.deepEqual((await handle).value, ["a@1"]);
});

test("an async migrate is awaited, and its failure is MIGRATE_FAILED", async () => {
  const p = page();
  const handle = p.host.state("known", { key: "known:en", legacy: "old", migrate: async (old, from, ctx) => [...(await ctx.legacy("x")), ...old] });
  p.reply(await p.next("state.load"), loaded(null, { rev: 0 }));
  p.reply(await p.next("state.legacy"), ["a"]);
  p.reply(await p.next("state.legacy"), ["x"]);
  const cas = await p.next("state.cas");
  assert.deepEqual(cas.args.value, ["x", "a"]);
  p.reply(cas, { rev: 1, epoch: "e1", value: ["x", "a"] });
  assert.deepEqual((await handle).value, ["x", "a"]);
  const q = page();
  const failing = q.host.state("known", { key: "known:en", legacy: "old", migrate: async () => Promise.reject(new Error("bad")) });
  q.reply(await q.next("state.load"), loaded(null, { rev: 0 }));
  q.reply(await q.next("state.legacy"), ["a"]);
  await assert.rejects(failing, (e) => e.code === "MIGRATE_FAILED");
  assert.ok(!q.calls.some((c) => c.method === "state.cas"));
});

test("a default function stands in again after a delete", async () => {
  let runs = 0;
  const { known, next, reply, event } = await open(["a"], { key: "known:en", default: () => ["seed", ++runs] });
  assert.equal(runs, 0);
  known.delete();
  assert.deepEqual(known.value, ["seed", 1]);
  reply(await next("state.delete"), { rev: 4, epoch: "e1", value: null });
  await tick();
  assert.deepEqual(known.value, ["seed", 1]);
  // Ops after it start from the same default on the host.
  known.ops([{ op: "add", values: ["b"] }]);
  assert.deepEqual((await next("state.ops")).args.default, ["seed", 1]);
  // Another page's delete: the default shows, computed once.
  event({ scope: "plugin", instance: "words-2", frame: "card:3", name: "known", key: "known:en", rev: 9, epoch: "e1", value: null });
  assert.deepEqual(known.value.slice(0, 2), ["seed", 1]);
  assert.equal(runs, 1);
});

test("ops and patches apply locally as the host applies them", async () => {
  const p = page();
  const handle = p.host.state("todo", {});
  p.reply(await p.next("state.load"), [{ name: "todo", key: "todo", storageKey: "todo", shape: "list", version: 1, value: [{ id: "1" }, { id: "2" }], v: 1, rev: 1, epoch: "e1" }]);
  const todo = await handle;
  todo.ops([
    { op: "insert", item: { id: "3" }, at: "start" },
    { op: "insert", item: { id: "1", t: "again" } },
    { op: "insert", item: { id: "4" }, at: { after: "nope" } },
    { op: "update", id: "2", patch: { done: true, id: "x" } },
    { op: "move", id: "4", to: { after: "3" } },
    { op: "remove", ids: ["1"] },
  ]);
  assert.deepEqual(todo.value, [{ id: "3" }, { id: "4" }, { id: "2", done: true }]);
  const q = page();
  const mapHandle = q.host.state("hidden", {});
  q.reply(await q.next("state.load"), [{ name: "hidden", key: "hidden", storageKey: "hidden", shape: "map", version: 1, value: { a: { x: 1 }, b: 2 }, v: 1, rev: 1, epoch: "e1" }]);
  const hidden = await mapHandle;
  // A map entry is set whole, not merged.
  hidden.patch({ a: { y: 2 }, b: null, c: 3 });
  assert.deepEqual(hidden.value, { a: { y: 2 }, c: 3 });
});

test("host.supports says so", () => {
  const { host } = page();
  assert.ok(host.supports("state") && host.supports("state.ops") && host.supports("state.cas"));
});

test("a card says which key it uses, a panel does not", async () => {
  const p = await open(["a"]);
  assert.deepEqual((await p.next("state.keys")).args, { keys: [{ name: "known", key: "known:en" }] });
  const q = page({ frame: "panel:2", mode: "panel" });
  const handle = q.host.state("known", { key: "known:en" });
  q.reply(await q.next("state.load"), loaded(["a"]));
  await handle;
  await tick();
  assert.ok(!q.calls.some((c) => c.method === "state.keys"));
});

test("a value a bundle brought at an older version is migrated, then merged on the host", async () => {
  const p = page();
  const handle = p.host.state("known", { key: "known:en", migrate: (old, from) => old.map((w) => `${w}@${from}`) });
  const held = { v: 1, value: ["b"], at: { b: 5 }, take: false };
  p.reply(await p.next("state.load"), loaded(["a@1"], { version: 2, v: 2, held }));
  const merge = await p.next("state.merge");
  assert.deepEqual(merge.args, { name: "known", key: "known:en", value: ["b@1"], v: 2, from: 1 });
  // The host merged it with what it has (and told every page, by the host).
  p.reply(merge, { rev: 4, epoch: "e1", value: ["a@1", "b@1"] });
  const known = await handle;
  assert.deepEqual([known.value, known.rev], [["a@1", "b@1"], 4]);
  assert.ok(!p.calls.some((c) => c.method === "state.cas"));
});

test("with no migrate, a value an import waits to merge into is saved at this version first", async () => {
  // Version 2 raised in place (old code reads the new shape): nothing to migrate, but the host
  // merges a held value of version 2 only into a value at version 2.
  const p = page();
  const handle = p.host.state("known", { key: "known:en" });
  p.reply(await p.next("state.load"), loaded(["a"], { version: 2, v: 1, held: { v: 2, value: ["b"] } }));
  const cas = await p.next("state.cas");
  assert.deepEqual([cas.args.value, cas.args.v, cas.args.rev, cas.args.upgrade], [["a"], 2, 3, true]);
  p.reply(cas, { rev: 4, epoch: "e1", value: ["a"] });
  const merge = await p.next("state.merge");
  assert.deepEqual([merge.args.value, merge.args.v, merge.args.from], [["b"], 2, 2]);
  p.reply(merge, { rev: 5, epoch: "e1", value: ["a", "b"] });
  assert.deepEqual((await handle).value, ["a", "b"]);
  // With nothing waiting, it stays at its version until a write.
  const q = page();
  const plain = q.host.state("known", { key: "known:en" });
  q.reply(await q.next("state.load"), loaded(["a"], { version: 2, v: 1 }));
  await plain;
  assert.ok(!q.calls.some((c) => c.method === "state.cas"));
});

test("a held value a newer version wrote, or one that fails to merge, waits; the state opens", async () => {
  const p = page();
  const newer = p.host.state("known", { key: "known:en" });
  p.reply(await p.next("state.load"), loaded(["a"], { held: { v: 3, value: ["z"] } }));
  assert.deepEqual((await newer).value, ["a"]);
  assert.ok(!p.calls.some((c) => c.method === "state.merge"));
  const q = page();
  const failing = q.host.state("known", { key: "known:en" });
  q.reply(await q.next("state.load"), loaded(["a"], { held: { v: 1, value: [1, {}] } }));
  q.fail(await q.next("state.merge"), "BAD_ARGS");
  assert.deepEqual((await failing).value, ["a"]);
});

test("values held at several versions merge one by one; none into what a newer version stored", async () => {
  const p = page();
  const handle = p.host.state("known", { key: "known:en", migrate: (old, from) => old.map((w) => `${w}@${from}`) });
  const held = [{ v: 1, value: ["b"] }, { v: 2, value: ["c"] }];
  p.reply(await p.next("state.load"), loaded(["a"], { version: 3, v: 3, held }));
  const first = await p.next("state.merge");
  assert.deepEqual([first.args.value, first.args.from, first.args.v], [["b@1"], 1, 3]);
  p.reply(first, { rev: 2, epoch: "e1", value: ["a", "b@1"] });
  const second = await p.next("state.merge");
  assert.deepEqual([second.args.value, second.args.from], [["c@2"], 2]);
  p.reply(second, { rev: 3, epoch: "e1", value: ["a", "b@1", "c@2"] });
  assert.deepEqual((await handle).value, ["a", "b@1", "c@2"]);
  // Stored by version 3 while this page runs 2 (a plugin downgraded): the held value waits.
  const q = page();
  const older = q.host.state("known", { key: "known:en" });
  q.reply(await q.next("state.load"), loaded(["a"], { version: 2, v: 3, held: { v: 2, value: ["z"] } }));
  assert.deepEqual((await older).value, ["a"]);
  assert.ok(!q.calls.some((c) => c.method === "state.merge"));
});

test("a value the host wrote at an older version is migrated and saved before it shows", async () => {
  const p = page();
  const handle = p.host.state("known", { key: "known:en", migrate: (old, from) => old.map((w) => `${w}@${from}`) });
  p.reply(await p.next("state.load"), loaded(["a"], { version: 2, v: 2 }));
  const known = await handle;
  const seen = [];
  known.onChange((v) => seen.push(v));
  // An import put a value of version 1 under a key this computer did not have.
  p.event({ scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", rev: 4, epoch: "e1", v: 1, value: ["b"] });
  const cas = await p.next("state.cas");
  assert.deepEqual([cas.args.value, cas.args.v, cas.args.rev, cas.args.upgrade], [["b@1"], 2, 4, true]);
  p.reply(cas, { rev: 5, epoch: "e1", value: ["b@1"] });
  await tick();
  assert.deepEqual([known.value, known.rev, seen], [["b@1"], 5, [["b@1"]]]);
  // Another page saved its migration first: this one takes what the host has then.
  p.event({ scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", rev: 6, epoch: "e1", v: 1, value: ["c"] });
  p.fail(await p.next("state.cas"), "CONFLICT");
  p.reply(await p.next("state.get"), loaded(["c@1"], { version: 2, v: 2, rev: 7 })[0]);
  await tick();
  assert.deepEqual([known.value, known.rev], [["c@1"], 7]);
  // At its own version, or with no migrate, the host's value is taken as it is.
  p.event({ scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", rev: 8, epoch: "e1", v: 2, value: ["d"] });
  await tick();
  assert.deepEqual(known.value, ["d"]);
  const q = page();
  const plain = q.host.state("known", { key: "known:en" });
  q.reply(await q.next("state.load"), loaded(["a"], { version: 2, v: 2 }));
  const k = await plain;
  q.event({ scope: "plugin", instance: null, frame: null, name: "known", key: "known:en", rev: 4, epoch: "e1", v: 1, value: ["b"] });
  await tick();
  assert.deepEqual(k.value, ["b"]);
  assert.ok(!q.calls.some((c) => c.method === "state.cas"));
});

test("READ_ONLY: a refused write goes from the value, says the host's words, and is not tried again", async () => {
  const why = "The data folder is moving, so nothing widgets save now is kept; Glyx restarts in a moment.";
  const { known, next, fail, reply, calls } = await open();
  const warn = console.warn;
  const warned = [];
  console.warn = (m) => warned.push(String(m));
  try {
    const done = known.ops([{ op: "add", values: ["b"] }]);
    assert.deepEqual(known.value, ["a", "b"]);
    fail(await next("state.ops"), "READ_ONLY", why);
    await assert.rejects(done, (e) => e.code === "READ_ONLY" && e.message === why);
    assert.deepEqual(known.value, ["a"]);
    // update reads, is refused once, and rejects: no five tries against a folder that takes no writes.
    const updated = known.update((v) => [...v, "c"]);
    reply(await next("state.get"), { value: ["a"], v: 1, rev: 3, epoch: "e1" });
    fail(await next("state.cas"), "READ_ONLY", why);
    await assert.rejects(updated, (e) => e.code === "READ_ONLY");
    await tick();
    assert.equal(calls.filter((c) => c.method === "state.cas").length, 1);
    assert.deepEqual(known.value, ["a"]);
    // Said once in the console, however many writes are refused.
    assert.equal(warned.filter((m) => m.includes(why)).length, 1);
  } finally {
    console.warn = warn;
  }
  // A page opening while the folder takes no writes still opens: its first value shows, unsaved.
  const p = page();
  const handle = p.host.state("seed", { default: () => 42 });
  p.reply(await p.next("state.load"), [{ name: "seed", key: "seed", storageKey: "seed", shape: "value", version: 1, value: null, v: 1, rev: 0, epoch: "e1" }]);
  p.fail(await p.next("state.cas"), "READ_ONLY", why);
  const seed = await handle;
  assert.deepEqual([seed.value, seed.rev], [42, 0]);
  assert.ok(!p.calls.some((c) => c.method === "state.get"));
});

// docs/widget-data.md §11.2: what the earlier waves left without a test.

test("the compatibility layer: a plugin on storage.* and cache.* alone works as before, and its own write does not come back to it", async () => {
  const p = page();
  const heard = [];
  p.host.storage.onChange((key) => heard.push(key));
  const set = p.host.storage.set("todo:Home", [{ id: "a" }]);
  const call = await p.next("storage.set");
  assert.deepEqual(call.args, { key: "todo:Home", value: [{ id: "a" }] });
  p.reply(call, null);
  await set;
  // The shell tells the other pages of the plugin, never the writer (main.js answer): nothing here.
  assert.deepEqual(heard, []);
  const got = p.host.storage.get("todo:Home");
  p.reply(await p.next("storage.get"), [{ id: "a" }]);
  assert.deepEqual(await got, [{ id: "a" }]);
  // Another page's write reaches it as before.
  p.send({ event: "storage", data: { key: "todo:Home" } });
  assert.deepEqual(heard, ["todo:Home"]);
  // A full cache is said in the log once, and the call does not fail.
  const one = p.host.cache.set("view", 1);
  p.fail(await p.next("cache.set"), "QUOTA_EXCEEDED");
  await one;
  const log = await p.next("log");
  assert.match(log.args.args[0], /QUOTA_EXCEEDED/);
  const two = p.host.cache.set("view", 2);
  p.fail(await p.next("cache.set"), "QUOTA_EXCEEDED");
  await two;
  await tick();
  assert.equal(p.calls.filter((c) => c.method === "log").length, 1);
  // No state of its own: the status line is the plugin's, the SDK sends none.
  assert.deepEqual(p.posts.filter((m) => m.type === "status"), []);
});

test("two pages migrate an older value once: the second's save meets a CONFLICT and takes the first's", async () => {
  let runs = 0;
  const migrate = (old) => (runs++, old.map((w) => `${w}!`));
  const a = page({ frame: "card:1" });
  const b = page({ frame: "card:2" });
  const ha = a.host.state("known", { key: "known:en", migrate });
  const hb = b.host.state("known", { key: "known:en", migrate });
  a.reply(await a.next("state.load"), loaded(["x"], { version: 2, v: 1 }));
  b.reply(await b.next("state.load"), loaded(["x"], { version: 2, v: 1 }));
  const [ca, cb] = [await a.next("state.cas"), await b.next("state.cas")];
  a.reply(ca, { rev: 4, epoch: "e1", value: ["x!"] });
  b.fail(cb, "CONFLICT");
  // The second reads what the first saved, at the new version, and does not migrate it again.
  b.reply(await b.next("state.get"), { value: ["x!"], v: 2, rev: 4, epoch: "e1" });
  assert.deepEqual([(await ha).value, (await hb).value], [["x!"], ["x!"]]);
  assert.equal(runs, 2, "each page ran migrate once, on the value it read");
  assert.equal(b.calls.filter((c) => c.method === "state.cas").length, 1);
});

test("a write the host refuses goes from the value, and a page without host.widget says so with setStatus(\"error\")", async () => {
  const { known, next, fail, reply, posts } = await open();
  const warn = console.warn;
  console.warn = () => {};
  try {
    const one = known.ops([{ op: "add", values: ["b"] }]);
    assert.deepEqual(known.value, ["a", "b"]);
    fail(await next("state.ops"), "QUOTA_EXCEEDED", "plugin storage is limited to 16 MB");
    await assert.rejects(one, (e) => e.code === "QUOTA_EXCEEDED");
    assert.deepEqual(known.value, ["a"]);
    const status = posts.filter((m) => m.type === "status").at(-1);
    assert.deepEqual([status.status, status.code, status.message], ["error", "QUOTA_EXCEEDED", "plugin storage is limited to 16 MB"]);
  } finally {
    console.warn = warn;
  }
  // The next one that goes through ends it.
  const two = known.ops([{ op: "add", values: ["c"] }]);
  reply(await next("state.ops"), { rev: 4, epoch: "e1", value: ["a", "c"] });
  await two;
  assert.equal(posts.filter((m) => m.type === "status").at(-1).status, "ok");
});

test("atOf: a value carried over from old keys tells the host when its items were made", async () => {
  const p = page();
  const handle = p.host.state("known", { key: "todo:Home", legacy: "todo:Home", atOf: (it) => it?.at ?? null });
  p.reply(await p.next("state.load"), [{ name: "known", key: "todo:Home", storageKey: "todo:Home", shape: "list", version: 1, value: null, v: 1, rev: 0, epoch: "e1" }]);
  p.reply(await p.next("state.legacy"), [{ id: "a", at: 5 }, { id: "b" }]);
  const cas = await p.next("state.cas");
  p.reply(cas, { rev: 1, epoch: "e1", value: cas.args.value });
  await handle;
  const dates = await p.next("state.dates");
  assert.deepEqual(dates.args, { name: "known", key: "todo:Home", at: { a: 5 } });
});

test("a state whose data folder cannot be read for now (READ_ONLY) is loaded again, not shown as broken", async () => {
  const p = page();
  const opened = p.host.state("known", { default: [] });
  p.fail(await p.next("state.load"), "READ_ONLY", "cannot be read for now");
  // Tried again a second later; the folder reads now.
  p.reply(await p.next("state.load"), [{ name: "known", key: "known", storageKey: "known", shape: "value", version: 1, value: ["a"], v: 1, rev: 3, epoch: "e1" }]);
  const handle = await opened;
  assert.deepEqual(handle.value, ["a"]);
  // Any other error is the widget's at once.
  const q = page();
  const failed = q.host.state("known", { default: [] });
  q.fail(await q.next("state.load"), "INTERNAL");
  await assert.rejects(failed, (e) => e.code === "INTERNAL");
});

// A write that was not kept is said on the card, whatever the reason (§4.4.1).

const NOT_KEPT = "Could not save. Your last change was not kept.";

test("a write the disk failed (INTERNAL) says so with the host's words, and still rejects to the plugin", async () => {
  const { known, next, fail, reply, status } = await open();
  await quiet(async () => {
    const done = known.ops([{ op: "add", values: ["b"] }]);
    fail(await next("state.ops"), "INTERNAL", "There is not enough space on the disk. (os error 112)");
    // The plugin's own catch hears it as before; most swallow it, so the card speaks too.
    await assert.rejects(done, (e) => e.code === "INTERNAL");
  });
  assert.deepEqual(known.value, ["a"]);
  assert.deepEqual([status().status, status().code], ["error", "INTERNAL"]);
  assert.equal(status().message, "Could not save (There is not enough space on the disk. (os error 112)). Your last change was not kept.");
  // The next write of it that goes through ends the line.
  const again = known.ops([{ op: "add", values: ["b"] }]);
  reply(await next("state.ops"), { rev: 4, epoch: "e1", value: ["a", "b"] });
  await again;
  assert.equal(status().status, "ok");
});

test("a write that got no answer (TIMEOUT) says so in the user's language, and still rejects", async () => {
  // The SDK's two-minute limits are kept here, to be run by hand.
  const limits = [];
  const p = page({ locale: "vi-VN", timeout: (fn, ms) => (ms === 120000 ? (limits.push(fn), {}) : setTimeout(fn, ms)) });
  const handle = p.host.state("known", { key: "known:en" });
  p.reply(await p.next("state.load"), loaded(["a"]));
  const known = await handle;
  await quiet(async () => {
    const done = known.set(["a", "b"]);
    await p.next("state.set");
    assert.deepEqual(known.value, ["a", "b"]);
    limits.at(-1)();
    await assert.rejects(done, (e) => e.code === "TIMEOUT");
  });
  assert.deepEqual(known.value, ["a"]);
  assert.deepEqual([p.status().status, p.status().code, p.status().message], ["error", "TIMEOUT", "Không lưu được. Thay đổi vừa rồi chưa được giữ lại."]);
});

test("a mistake of the plugin's own (BAD_ARGS) takes the change back too, so the card says it plainly", async () => {
  const { known, next, fail, status } = await open();
  await quiet(async () => {
    const done = known.ops([{ op: "insert", item: {} }]);
    fail(await next("state.ops"), "BAD_ARGS", "ops: insert needs an item with an id");
    await assert.rejects(done, (e) => e.code === "BAD_ARGS" && /needs an item/.test(e.message));
  });
  assert.deepEqual([status().status, status().code, status().message], ["error", "BAD_ARGS", NOT_KEPT]);
});

test("update whose read fails says so as well: the change was not made", async () => {
  const { known, next, fail, status, calls } = await open();
  await quiet(async () => {
    const done = known.update((v) => [...v, "n"]);
    fail(await next("state.get"), "INTERNAL", "The file could not be read");
    await assert.rejects(done, (e) => e.code === "INTERNAL");
  });
  assert.ok(!calls.some((c) => c.method === "state.cas"));
  assert.equal(status().message, "Could not save (The file could not be read). Your last change was not kept.");
});

test("what update's own function throws goes back to the caller and is not said as a failed save", async () => {
  const { known, next, reply, status, calls } = await open();
  const full = Object.assign(new Error("the list is full"), { code: "FULL" });
  const done = known.update(() => {
    throw full;
  });
  reply(await next("state.get"), { value: ["a"], rev: 3, epoch: "e1", v: 1 });
  await assert.rejects(done, (e) => e === full);
  assert.ok(!calls.some((c) => c.method === "state.cas"), "nothing was written");
  assert.notEqual(status()?.status, "error");
});

/** A page with two states open, `a` and `b`, both lists at rev 1. */
async function two() {
  const p = page();
  const row = (name) => ({ name, key: name, storageKey: name, shape: "list", version: 1, value: [], v: 1, rev: 1, epoch: "e1" });
  const handles = [p.host.state("a"), p.host.state("b")];
  for (const name of ["a", "b"]) p.reply(await p.next("state.load"), [row(name)]);
  const [a, b] = await Promise.all(handles);
  /** Writes `item` to `handle`; the host keeps it (at revision `rev`), or fails with `code`. */
  const write = async (handle, item, { rev = 0, code = null, message = code } = {}) => {
    const done = handle.ops([{ op: "insert", item: { id: item } }]);
    const call = await p.next("state.ops");
    if (code) p.fail(call, code, message);
    else p.reply(call, { rev, epoch: "e1", value: [{ id: item }] });
    await done.catch(() => {});
  };
  return { ...p, a, b, write };
}

test("what was not kept is told per state: another state's write never clears it, its own does, and the latest still standing shows", async () => {
  const { a, b, write, status, event } = await two();
  await quiet(async () => {
    await write(a, "big", { code: "TOO_LARGE", message: "a value may be 1 MB at most" });
    assert.deepEqual([status().status, status().code], ["error", "TOO_LARGE"]);
    // b saves: a's line stands, as a's change is still lost.
    await write(b, "1", { rev: 2 });
    assert.deepEqual([status().status, status().code, status().message], ["error", "TOO_LARGE", "a value may be 1 MB at most"]);
    // b fails after it: the card shows the latest.
    await write(b, "2", { code: "INTERNAL", message: "disk" });
    assert.deepEqual([status().code, status().message], ["INTERNAL", "Could not save (disk). Your last change was not kept."]);
    // b saves again: back to a's, which nothing has ended.
    await write(b, "3", { rev: 3 });
    assert.deepEqual([status().status, status().code], ["error", "TOO_LARGE"]);
    // a saves: nothing is left to say.
    await write(a, "small", { rev: 2 });
    assert.equal(status().status, "ok");
    // A value the host puts in a's place (an import, a reset) ends a's line too; one for b does not.
    await write(a, "big", { code: "TOO_LARGE" });
    event({ scope: "plugin", instance: null, frame: null, name: "b", key: "b", rev: 9, epoch: "e1", value: [] });
    assert.equal(status().status, "error");
    event({ scope: "plugin", instance: null, frame: null, name: "a", key: "a", rev: 9, epoch: "e1", value: [] });
    assert.equal(status().status, "ok");
  });
});

test("a rejected storage.set or storage.delete says so and still rejects; the same key written ends it, and cache.set stays quiet", async () => {
  const p = page();
  await quiet(async () => {
    const set = p.host.storage.set("todo:Home", [{ id: "a" }]);
    p.fail(await p.next("storage.set"), "INTERNAL", "disk");
    await assert.rejects(set, (e) => e.code === "INTERNAL");
    assert.deepEqual([p.status().status, p.status().code, p.status().message], ["error", "INTERNAL", "Could not save (disk). Your last change was not kept."]);
    // The host's own sentence, for the codes that have one for the user.
    const gone = p.host.storage.widget.delete("view");
    p.fail(await p.next("storage.delete"), "READ_ONLY", "The data folder is moving.");
    await assert.rejects(gone, (e) => e.code === "READ_ONLY");
    assert.deepEqual([p.status().code, p.status().message], ["READ_ONLY", "The data folder is moving."]);
    // Another key saved, or the widget's own key of the same name, ends neither line.
    for (const write of [() => p.host.storage.set("other", 1), () => p.host.storage.set("view", 1)]) {
      const ok = write();
      p.reply(await p.next("storage.set"), null);
      await ok;
    }
    assert.equal(p.status().code, "READ_ONLY");
    const view = p.host.storage.widget.set("view", 1);
    p.reply(await p.next("storage.set"), null);
    await view;
    assert.equal(p.status().code, "INTERNAL");
    const home = p.host.storage.delete("todo:Home");
    p.reply(await p.next("storage.delete"), null);
    await home;
    assert.equal(p.status().status, "ok");
  });
  // Data that can be made again: a failed cache.set is for the host's log, never the card.
  const said = p.posts.length;
  const cached = p.host.cache.set("view", 1);
  p.fail(await p.next("cache.set"), "INTERNAL", "disk");
  await cached;
  assert.equal(p.posts.length, said);
});
