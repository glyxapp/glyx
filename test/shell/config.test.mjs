// node --test test/shell/config.test.mjs
// A widget's own option edits (host.config.patch, docs/widget-data.md §6.2) as the shell applies
// them to glyx.yml after bridge.rs checked them (config.js patchConfig).
import test from "node:test";
import assert from "node:assert/strict";
import { patchConfig } from "../../src/config.js";

test("a plain value replaces the option and leaves the others", () => {
  const before = { a: 1, b: [1, 2] };
  assert.deepEqual(patchConfig(before, { a: 2, c: "x" }), { a: 2, b: [1, 2], c: "x" });
  // The config it was given is not changed.
  assert.deepEqual(before, { a: 1, b: [1, 2] });
  assert.deepEqual(patchConfig(null, { a: 1 }), { a: 1 });
  assert.deepEqual(patchConfig({ a: 1 }, null), { a: 1 });
});

test("$append adds at the end of the list glyx.yml has, else of the default", () => {
  const ev = { date: "12-24", label: "Noel" };
  assert.deepEqual(patchConfig({ events: [{ date: "01-01", label: "Tết" }] }, { events: { $append: ev, $default: [] } }).events, [{ date: "01-01", label: "Tết" }, ev]);
  // Not in glyx.yml yet: the manifest's default list is the start.
  assert.deepEqual(patchConfig({}, { events: { $append: ev, $default: [{ date: "L 01-01", label: "Tết" }] } }).events, [{ date: "L 01-01", label: "Tết" }, ev]);
  assert.deepEqual(patchConfig({}, { events: { $append: ev } }).events, [ev]);
  // The default list is copied, not changed.
  const def = [1];
  patchConfig({}, { n: { $append: 2, $default: def } });
  assert.deepEqual(def, [1]);
});

test("$removeAt takes the item out while it is still the one expected (its fields, for an object)", () => {
  const list = [{ date: "01-01", label: "Tết", extra: 1 }, { date: "12-24", label: "Noel" }];
  assert.deepEqual(patchConfig({ events: list }, { events: { $removeAt: 0, $expect: { date: "01-01", label: "Tết" } } }).events, [{ date: "12-24", label: "Noel" }]);
  assert.deepEqual(patchConfig({ n: [1, 2, 3] }, { n: { $removeAt: 1, $expect: 2 } }).n, [1, 3]);
  assert.deepEqual(patchConfig({ n: [1, 2, 3] }, { n: { $removeAt: 2 } }).n, [1, 2]);
});

test("CONFLICT when the item moved or the index is out of the list", () => {
  const conflict = (fn) => assert.throws(fn, (e) => e.code === "CONFLICT");
  const list = [{ date: "01-01", label: "Tết" }, { date: "12-24", label: "Noel" }];
  conflict(() => patchConfig({ events: list }, { events: { $removeAt: 0, $expect: { date: "12-24", label: "Noel" } } }));
  conflict(() => patchConfig({ n: [1, 2] }, { n: { $removeAt: 0, $expect: 2 } }));
  conflict(() => patchConfig({ n: [1, 2] }, { n: { $removeAt: 2 } }));
  conflict(() => patchConfig({ n: [1, 2] }, { n: { $removeAt: -1 } }));
  conflict(() => patchConfig({ n: [1, 2] }, { n: { $removeAt: 0.5 } }));
});

test("ids the pet may read are taken: a new widget never inherits a share the user turned on for a removed one", async () => {
  const { takenIds } = await import("../../src/config.js");
  assert.deepEqual(takenIds({ widgetIds: [["a-1"], ["b-1"]], trashed: ["c-1"], config: { pet: { share: ["gone-1", "a-1", 3] } } }), ["a-1", "b-1", "c-1", "gone-1", "a-1"]);
  assert.deepEqual(takenIds({ widgetIds: [["a-1"]] }), ["a-1"]);
});

/**
 * A fake host for config.js: `settings_head` and `settings_get` answer the file's revision now,
 * `settings_apply` takes a write made against it and refuses an older one (CONFLICT). `bump(n)`
 * changes the file under the next n writes, as another save would.
 */
function host({ rev = 1, config = {} } = {}) {
  const rec = { invoked: [], applied: [], notes: [] };
  let racing = 0;
  const env = {
    notify: (m) => rec.notes.push(m),
    async invoke(cmd, args) {
      rec.invoked.push(cmd);
      if (cmd === "settings_head") return { rev, config };
      if (cmd === "settings_get") return { rev, config, plugins: {}, secrets: {} };
      if (cmd !== "settings_apply") throw new Error(`unexpected ${cmd}`);
      if (racing > 0) (racing--, rev++);
      if (args.rev !== rev) throw { code: "CONFLICT", message: "glyx.yml changed on disk" };
      rec.applied.push(args);
      rev++;
    },
  };
  return { env, rec, bump: (n = 1) => (racing = n) };
}

test("readHead asks for the head only; a failure is said and gives null", async () => {
  const { readHead } = await import("../../src/config.js");
  const h = host({ rev: 7 });
  assert.equal((await readHead(h.env)).rev, 7);
  assert.deepEqual(h.rec.invoked, ["settings_head"]);
  const notes = [];
  assert.equal(await readHead({ invoke: async () => { throw new Error("locked"); }, notify: (m) => notes.push(m) }), null);
  assert.deepEqual(notes, ["Cannot read glyx.yml: locked"]);
});

test("edit reads the head, builds the patches from it and writes them at its revision", async () => {
  const { edit } = await import("../../src/config.js");
  const h = host({ rev: 3, config: { pages: [{ name: "Home" }] } });
  const seen = [];
  const ok = await edit(h.env, (s) => (seen.push(s.rev), [{ op: "set", path: "/pages/0/name", value: `${s.config.pages[0].name}!` }]), { quick: true });
  assert.equal(ok, true);
  assert.deepEqual(seen, [3]);
  assert.deepEqual(h.rec.invoked, ["settings_head", "settings_apply"]);
  assert.deepEqual(h.rec.applied, [{ rev: 3, ops: [{ op: "set", path: "/pages/0/name", value: "Home!" }], dropComments: null, quick: true }]);
});

test("edit: no patches is done already, null or false is not done, and neither writes", async () => {
  const { edit } = await import("../../src/config.js");
  for (const [built, want] of [[[], true], [null, false], [false, false]]) {
    const h = host();
    assert.equal(await edit(h.env, async () => built), want);
    assert.deepEqual(h.rec.invoked, ["settings_head"]);
    assert.deepEqual(h.rec.notes, []);
  }
});

test("edit builds again on the file as it is after a CONFLICT, twice at most", async () => {
  const { edit } = await import("../../src/config.js");
  const once = host({ rev: 1 });
  once.bump(1);
  const revs = [];
  assert.equal(await edit(once.env, (s) => (revs.push(s.rev), [{ op: "set", path: "/x", value: s.rev }])), true);
  assert.deepEqual(revs, [1, 2]);
  assert.deepEqual(once.rec.applied.map((a) => [a.rev, a.ops[0].value]), [[2, 2]]);
  assert.deepEqual(once.rec.notes, []);
  // Still changing under the third write: said as the host says it, and not saved.
  const thrice = host({ rev: 1 });
  thrice.bump(3);
  assert.equal(await edit(thrice.env, (s) => [{ op: "set", path: "/x", value: s.rev }]), false);
  assert.equal(thrice.rec.invoked.filter((c) => c === "settings_apply").length, 3);
  assert.deepEqual(thrice.rec.notes, ["glyx.yml changed on disk"]);
});

test("edit: what the patches would change went with the other save: said (null), or left to build (false)", async () => {
  const { edit } = await import("../../src/config.js");
  for (const [gone, notes] of [[null, 1], [false, 0]]) {
    const h = host({ rev: 1 });
    h.bump(1);
    assert.equal(await edit(h.env, (s) => (s.rev === 1 ? [{ op: "remove", path: "/x" }] : gone)), false);
    assert.equal(h.rec.notes.length, notes);
    assert.deepEqual(h.rec.applied, []);
  }
});

test("edit: `full` reads everything, `from` is used in place of the first read", async () => {
  const { edit } = await import("../../src/config.js");
  const full = host();
  await edit(full.env, (s) => (assert.ok(s.plugins), []), { full: true });
  assert.deepEqual(full.rec.invoked, ["settings_get"]);
  // A dialog was open on an older snapshot: its write conflicts, and the head is read then.
  const h = host({ rev: 5 });
  const revs = [];
  assert.equal(await edit(h.env, (s) => (revs.push(s.rev), [{ op: "set", path: "/x", value: 1 }]), { from: { rev: 4, config: {} } }), true);
  assert.deepEqual(revs, [4, 5]);
  assert.deepEqual(h.rec.invoked, ["settings_apply", "settings_head", "settings_apply"]);
});

test("commit: a CONFLICT without retry is said; with one, the head is read and the patches moved once", async () => {
  const { commit } = await import("../../src/config.js");
  const plain = host({ rev: 2 });
  assert.equal(await commit(plain.env, 1, [{ op: "set", path: "/x", value: 1 }], null), false);
  assert.deepEqual(plain.rec.notes, ["glyx.yml changed on disk"]);
  const h = host({ rev: 2 });
  assert.equal(await commit(h.env, 1, [{ op: "set", path: "/x", value: 1 }], (fresh, ops) => (assert.equal(fresh.rev, 2), ops)), true);
  assert.deepEqual(h.rec.invoked, ["settings_apply", "settings_head", "settings_apply"]);
  assert.deepEqual(h.rec.applied.map((a) => a.rev), [2]);
});

/** A host whose glyx.yml is `file`: a save lands when `land()` is called, a layout_get answers with what the file held when it was asked. */
function slowHost(file) {
  const waiting = [];
  const env = { notify: () => {}, invoke: async (cmd, args) => {
    if (cmd === "settings_head") return { rev: "r", config: {} };
    assert.equal(cmd, "settings_apply");
    await new Promise((r) => waiting.push(r));
    for (const o of args.patches ?? args.ops) file.window[o.path.split("/").pop()] = o.value;
    return { rev: "r" };
  } };
  return { env, land: async () => (waiting.shift()(), await tick()), get: async () => structuredClone(file) };
}
const tick = () => new Promise((r) => setTimeout(r, 1));

test("appSaves: a layout read while a save is under way has the value being saved, not the file's older one", async () => {
  const { appSaves } = await import("../../src/config.js");
  const file = { window: { autoHideTitle: true, mode: "normal" } };
  const host = slowHost(file);
  const app = appSaves(() => host.env);
  const saving = app.save("/window/autoHideTitle", false);
  await tick();
  assert.deepEqual((await app.read(host.get)).window, { autoHideTitle: false, mode: "normal" });
  // Read before the save, answered after it is done: still the new value.
  let answer;
  const late = app.read(() => { const old = structuredClone(file); return new Promise((r) => (answer = () => r(old))); });
  await host.land();
  assert.equal(await saving, true);
  answer();
  assert.equal((await late).window.autoHideTitle, false);
  // Saved: what the file says from then on, a change from elsewhere too.
  file.window.autoHideTitle = true;
  assert.equal((await app.read(host.get)).window.autoHideTitle, true);
});

test("appSaves: a save begun during a read counts; of two for one key the later stands until it is saved; a refused one is let go", async () => {
  const { appSaves } = await import("../../src/config.js");
  const file = { window: { autoHideTitle: false } };
  const host = slowHost(file);
  const app = appSaves(() => host.env);
  let answer;
  const read = app.read(() => new Promise((r) => (answer = () => r({ window: { autoHideTitle: false } }))));
  const first = app.save("/window/autoHideTitle", true);
  await tick();
  answer();
  assert.equal((await read).window.autoHideTitle, true);
  const second = app.save("/window/autoHideTitle", false);
  await tick();
  await host.land();
  await first;
  assert.equal(file.window.autoHideTitle, true, "only the first is in the file");
  assert.equal((await app.read(host.get)).window.autoHideTitle, false);
  await host.land();
  await second;
  const refused = appSaves(() => ({ notify: () => {}, invoke: async (cmd) => { if (cmd === "settings_head") return { rev: "r" }; throw { code: "IO", message: "read-only" }; } }));
  await refused.save("/window/autoHideTitle", true).catch(() => {});
  assert.equal((await refused.read(host.get)).window.autoHideTitle, false);
});
