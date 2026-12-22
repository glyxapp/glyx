// node --test test/sdk/db.test.mjs
// Tables in glyx-sdk.js (docs/data-tables.md §8): host.db and the table part of a state handle.
// The SDK runs in a bare VM, and the test plays the shell, answering its calls by hand (as
// state.test.mjs does). The queries are the cases svc/table.rs runs too (fixtures/table-queries.json).
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const FX = JSON.parse(readFileSync(new URL("./fixtures/table-queries.json", import.meta.url), "utf8"));
const plain = (v) => JSON.parse(JSON.stringify(v));

function page() {
  const calls = [];
  const waiting = [];
  const onMessage = [];
  const el = () => ({ dataset: {}, style: { setProperty() {} }, toggleAttribute() {} });
  const win = {
    console,
    navigator: { language: "en" },
    document: { visibilityState: "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener: (type, cb) => type === "message" && onMessage.push(cb),
    setTimeout,
    clearTimeout,
  };
  win.window = win;
  win.parent = {
    postMessage(msg) {
      if (typeof msg.id !== "number") return;
      calls.push(JSON.parse(JSON.stringify(msg)));
      waiting.splice(0).forEach((w) => w());
    },
  };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  const send = (data) => onMessage.forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance: "pf-1", frame: "card:1", mode: "card" } });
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
    next,
    reply: (call, result) => send({ id: call.id, ok: true, result }),
    fail: (call, code, message = code) => send({ id: call.id, ok: false, error: { code, message } }),
    event: (data) => send({ event: "state", data }),
  };
}

const loaded = (value, fields = FX.fields) => [{ name: "txns", key: "txns", storageKey: "txns", shape: "map", version: 1, fields, value, v: 1, rev: 3, epoch: "e1" }];

async function open(value = FX.table) {
  const p = page();
  const handle = p.host.db("txns");
  p.reply(await p.next("state.load"), loaded(value));
  return { ...p, t: await handle };
}

/** Runs `fn` with console.warn silent: a write that is not kept is said there. */
async function quiet(fn) {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
}

test("db: rows with their ids in the order added, one row, the fields; supports('db')", async () => {
  const { host, t } = await open();
  assert.equal(host.supports("db"), true);
  assert.deepEqual(plain(t.rows.map((r) => r.id)), ["a", "b", "c", "d"]);
  assert.deepEqual(plain(t.get("c")), { id: "c", ...FX.table.c });
  assert.equal(t.get("zz"), null);
  assert.equal(t.fields.qty.type, "number");
});

test("db: the queries give what svc/table.rs gives (the shared cases)", async () => {
  const { t } = await open();
  for (const c of FX.cases) {
    const { rows, total } = t.query(c.q);
    assert.deepEqual([plain(rows.map((r) => r.id)), total], [c.ids, c.total], JSON.stringify(c.q));
  }
  for (const q of FX.bad) assert.throws(() => t.query(q), (e) => e.code === "BAD_ARGS", JSON.stringify(q));
});

test("db: an insert shows at once, sends checked rows, and takes the host's answer", async () => {
  const p = await open({});
  const done = p.t.insert({ symbol: "FPT", qty: 100 });
  const call = await p.next("db.put");
  assert.equal(call.args.mode, "insert");
  assert.equal(call.args.name, "txns");
  const id = call.args.rows[0].id;
  assert.match(id, /^[A-Za-z0-9_.:-]{1,64}$/);
  // Shown before the host answers, the default of "side" filled in.
  assert.deepEqual(plain(p.t.rows), [{ id, symbol: "FPT", qty: 100, side: "buy" }]);
  p.reply(call, { rev: 4, epoch: "e1", value: { [id]: { symbol: "FPT", qty: 100, side: "buy" } }, ids: [id] });
  assert.equal(await done, id);
  assert.equal(p.t.rev, 4);
  // Several at once give their ids, an id given is kept.
  const many = p.t.insert([{ id: "x1", symbol: "A", qty: 1 }, { symbol: "B", qty: 2 }]);
  const c2 = await p.next("db.put");
  assert.equal(c2.args.rows[0].id, "x1");
  p.reply(c2, { rev: 5, epoch: "e1", value: {} });
  assert.equal((await many).length, 2);
});

test("db: a wrong row rejects at once, before anything is sent; check() says why for a form", async () => {
  const p = await open();
  const before = p.calls.length;
  await assert.rejects(p.t.insert({ symbol: "FPT", qty: -1 }), (e) => e.code === "BAD_ARGS" && e.message === "rows[0].qty: must be at least 0");
  await assert.rejects(p.t.insert({ symbol: "FPT", qty: 1, price: 3 }), (e) => e.message === "rows[0].price: not a field of this table");
  await assert.rejects(p.t.insert({ id: "a", symbol: "FPT", qty: 1 }), (e) => e.code === "CONFLICT");
  await assert.rejects(p.t.update("zz", { qty: 1 }), (e) => e.code === "CONFLICT");
  await assert.rejects(p.t.update("a", { date: "2026-02-30" }), (e) => e.message === "rows[0].date: must be a date as YYYY-MM-DD");
  assert.equal(p.calls.length, before, "nothing sent");
  assert.equal(p.t.check({ symbol: "", qty: 1 }), "symbol: is required");
  assert.equal(p.t.check({ qty: 2 }, { update: "a" }), "");
  assert.equal(p.t.check({ symbol: null }, { update: "a" }), "symbol: is required");
  // A table is not patched as a map is.
  await assert.rejects(p.t.patch({ a: null }), (e) => e.code === "BAD_ARGS");
  await assert.rejects(p.t.ops([]), (e) => e.code === "BAD_ARGS");
});

test("db: update is a shallow patch, put the whole row, remove the rows; a refusal undoes it", async () => {
  const p = await open();
  const up = p.t.update("a", { qty: 150, tags: null });
  const c1 = await p.next("db.put");
  assert.deepEqual(plain(c1.args), { name: "txns", rows: [{ qty: 150, tags: null, id: "a" }], mode: "update", v: 1 });
  assert.deepEqual(plain(p.t.get("a")), { id: "a", date: "2026-01-05", side: "buy", symbol: "FPT", qty: 150 });
  // The host says no: what showed goes back.
  await quiet(async () => {
    p.fail(c1, "BAD_ARGS", "rows[0].qty: must be at most 100");
    await assert.rejects(up, (e) => e.code === "BAD_ARGS");
  });
  assert.equal(p.t.get("a").qty, 100);
  const put = p.t.put({ id: "b", symbol: "FPT", qty: 1 });
  const c2 = await p.next("db.put");
  assert.equal(c2.args.mode, "replace");
  assert.deepEqual(plain(p.t.get("b")), { id: "b", symbol: "FPT", qty: 1 });
  p.reply(c2, { rev: 4, epoch: "e1", value: Object.assign({}, FX.table, { b: { symbol: "FPT", qty: 1 } }) });
  assert.equal(await put, "b");
  const rm = p.t.remove(["c", "d"]);
  const c3 = await p.next("db.remove");
  assert.deepEqual(plain(c3.args.ids), ["c", "d"]);
  assert.deepEqual(plain(p.t.rows.map((r) => r.id)), ["a", "b"]);
  p.reply(c3, { rev: 5, epoch: "e1", value: { a: FX.table.a, b: { symbol: "FPT", qty: 1 } } });
  await rm;
});

test("db: another page's write reaches the rows; a state that is no table is refused", async () => {
  const p = await open();
  p.event({ plugin: "cleon.portfolio", scope: "plugin", instance: "pf-2", frame: "card:9", name: "txns", key: "txns", rev: 9, epoch: "e1", v: 1, value: { z: { symbol: "Z", qty: 1 } } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(plain(p.t.rows), [{ id: "z", symbol: "Z", qty: 1 }]);
  const q = page();
  const h = q.host.db("prices");
  q.reply(await q.next("state.load"), [{ name: "prices", key: "prices", storageKey: "prices", shape: "map", version: 1, value: {}, v: 1, rev: 1, epoch: "e1" }]);
  await assert.rejects(h, (e) => e.code === "BAD_ARGS");
});

test("db: a large table's write answers without its value, and the page reads it again", async () => {
  const p = await open();
  const done = p.t.update("a", { qty: 7 });
  const call = await p.next("db.put");
  p.reply(call, { rev: 4, epoch: "e1", ids: ["a"] });
  const get = await p.next("state.get");
  p.reply(get, { name: "txns", key: "txns", value: Object.assign({}, FX.table, { a: Object.assign({}, FX.table.a, { qty: 7 }) }), v: 1, rev: 4, epoch: "e1" });
  await done;
  assert.equal(p.t.get("a").qty, 7);
  assert.equal(p.t.rev, 4);
});

test("db: totals per group give what svc/table.rs gives (the shared cases)", async () => {
  const { t } = await open();
  for (const c of FX.groups) {
    const { groups, total } = t.query(c.q);
    assert.deepEqual([plain(groups), total], [c.groups, c.total], JSON.stringify(c.q));
  }
  for (const q of FX.badGroups) assert.throws(() => t.query(q), (e) => e.code === "BAD_ARGS", JSON.stringify(q));
});

test("toast: one past the host's limit resolves null (not shown; false is one shown whose button was not used), and is not thrown", async () => {
  const p = page();
  const shown = p.host.toast("Saved");
  p.fail(await p.next("toast"), "RATE_LIMITED", "At most 5 a minute");
  assert.equal(await shown, null);
  const other = p.host.toast("x");
  p.fail(await p.next("toast"), "BAD_ARGS");
  await assert.rejects(other, (e) => e.code === "BAD_ARGS");
});
