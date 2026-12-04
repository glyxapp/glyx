// node --test test/sdk/glyx.todo.test.mjs
// To-do's "Add a task" (plugins/glyx.todo/main.js): its page runs in a bare VM with a host that
// records what it is asked. The command answers how it went (docs/extension-kinds.md §5): done
// once the host saved the task, failed with no text or when the host refused the write, so a
// package that ran it (host.commands.run) hears so. The add bar gives the text of a task the host
// refused back, to try again.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const DIR = "../../plugins/glyx.todo/";
const manifest = JSON.parse(read(`${DIR}manifest.json`));

/** The page with a host whose list writes go through, or are refused with `refuse` (a code). */
function load({ refuse = null } = {}) {
  const rec = { commands: {}, ops: [], drops: [], keys: [] };
  const el = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, addEventListener: (type, fn) => type === "keydown" && rec.keys.push(fn), children: [] });
  const host = {
    locale: "en", timeZone: "UTC", size: {},
    t: (s) => (typeof s === "string" ? s : s.en),
    items: { on() {} },
    commands: { on: (id, cb) => (rec.commands[id] = cb) },
    onDrop: (cb) => rec.drops.push(cb),
    actions: { on() {} },
    setHeader() {},
    widget: () => ({
      state: {
        items: {
          ops: (ops) => (rec.ops.push(JSON.parse(JSON.stringify(ops))), refuse ? Promise.reject(Object.assign(new Error(refuse), { code: refuse })) : Promise.resolve({ rev: 2 })),
        },
      },
    }),
  };
  const doc = { getElementById: el, querySelector: () => null, querySelectorAll: () => [], activeElement: null, documentElement: el() };
  const win = { host, document: doc, console, Intl, Date, Math, Promise, CSS: { escape: String }, getComputedStyle: () => ({}), addEventListener() {} };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read(`${DIR}main.js`), win, { filename: "main.js" });
  return rec;
}

test("To-do: Add a task takes text, so another package may run it", () => {
  const add = manifest.contributes.commands.find((c) => c.id === "add");
  assert.ok(add && add.input, "a command with input");
});

test("To-do: Add a task is done once the host saved it", async () => {
  const rec = load();
  const r = await rec.commands.add({ text: "  Call Nam back  " });
  // An object, not undefined, so the SDK merges nothing in and says it is done.
  assert.deepEqual(JSON.parse(JSON.stringify(r)), {});
  assert.equal(rec.ops.length, 1);
  const [op] = rec.ops[0];
  assert.equal(op.op, "insert");
  assert.equal(op.at, "end");
  assert.equal(op.item.text, "Call Nam back");
  assert.equal(op.item.done, false);
  // At most 300 characters.
  await rec.commands.add({ text: "x".repeat(400) });
  assert.equal(rec.ops[1][0].item.text.length, 300);
});

test("To-do: Add a task fails with no text, and when the host refused the write", async () => {
  const rec = load();
  assert.equal(rec.commands.add({ text: "   " }), false);
  assert.equal(rec.ops.length, 0);
  const full = load({ refuse: "QUOTA_EXCEEDED" });
  await assert.rejects(full.commands.add({ text: "Buy milk" }), { code: "QUOTA_EXCEEDED" });
  // The add bar and a drop let a refused write go (the SDK says it on the card): nothing thrown.
  full.drops[0]({ value: "\n  Dropped  \nsecond" });
  full.keys[0]({ key: "Enter", isComposing: false, target: { value: "Typed" } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(full.ops.slice(1).map((o) => o[0].item.text), ["Dropped", "Typed"]);
});

test("To-do: a task the host did not save comes back to the add bar, unless something was typed since", async () => {
  const settled = () => new Promise((r) => setTimeout(r, 0));
  const enter = (rec, box) => rec.keys[0]({ key: "Enter", isComposing: false, target: box });
  // Saved: the bar is empty for the next task.
  const ok = load();
  const saved = { value: "Call Nam back" };
  enter(ok, saved);
  assert.equal(saved.value, "");
  await settled();
  assert.equal(saved.value, "");
  assert.equal(ok.ops.length, 1);
  // Refused (the store is full): what was typed is there again, to try once more.
  const full = load({ refuse: "QUOTA_EXCEEDED" });
  const lost = { value: "  Buy milk " };
  enter(full, lost);
  assert.equal(lost.value, "", "cleared at once, as when it is saved");
  await settled();
  assert.equal(lost.value, "Buy milk");
  // Refused after the next task was started: that one is not written over.
  const next = { value: "Water the plants" };
  enter(full, next);
  next.value = "Pay";
  await settled();
  assert.equal(next.value, "Pay");
});
