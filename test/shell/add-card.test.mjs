// node --test test/shell/add-card.test.mjs
// A card of a widget's own package put on a page (host.addCard, add-card.js) once the host checked
// it (perm.rs card_args): only from a gesture, one at a time; the main window brought up; asked
// whether to show the card already there; which page, then which size; saved to glyx.yml (again
// on a concurrent edit while the page is still there); a toast to show it. The dialogs are fakes.
import test from "node:test";
import assert from "node:assert/strict";
import { cardAdder } from "../../src/add-card.js";

const R = { plugin: "glyx.notes", config: { name: "n1" }, title: "Shopping" };

/**
 * The flow over a fake host: glyx.yml as `config` (with its widget ids), the user's answers as
 * `answers` ({ ask, page, gate (a promise the page question waits for), size (a function of the
 * widget, or null for Back), toast }), `fail` the
 * errors settings_apply throws first.
 */
function setup({ config, answers = {}, pageIndex = 0, fail = [], now } = {}) {
  const rec = { invoked: [], applied: [], asked: [], pages: [], sized: [], toasts: [], shown: [], notes: [] };
  let file = config ?? { pages: [{ name: "Home", widgets: [{ id: "notes-1", plugin: "glyx.notes" }] }] };
  let rev = 1;
  const settings = () => ({ rev, config: file, plugins: { "glyx.notes": { name: "Notes" } }, widgetIds: [(file.pages || []).flatMap((p) => (p.widgets || []).map((w) => w.id))], trashed: ["notes-9"] });
  const failing = [...fail];
  const invoke = async (cmd, args) => {
    rec.invoked.push(cmd === "window_action" ? `window_action ${args.action}` : cmd);
    if (cmd === "settings_get" || cmd === "settings_head") return settings();
    if (cmd === "settings_apply") {
      const e = failing.shift();
      if (e) {
        if (e.then) file = e.then;
        rev++;
        throw e;
      }
      rec.applied.push(args.ops);
      return null;
    }
    return null;
  };
  const env = { invoke, notify: (m) => rec.notes.push(m) };
  const ui = {
    ask: async (text, actions) => (rec.asked.push([text, actions.map((a) => a[0])]), answers.ask ?? null),
    choosePage: async (pages, pi, what) => {
      rec.pages.push([pages.map((p) => p.name), pi, what]);
      await answers.gate;
      return "page" in answers ? answers.page : pi;
    },
    chooseSize: async (widget, s, pi) => {
      rec.sized.push([widget, pi]);
      return "size" in answers ? answers.size && answers.size(widget) : { ...widget, cols: 6 };
    },
    toast: async (text, action) => (rec.toasts.push([text, action]), answers.toast ?? false),
  };
  const { add } = cardAdder({ invoke, env: () => env, pageIndex: () => pageIndex, show: (pi, id) => rec.shown.push([pi, id]), ui, now });
  return { add, rec };
}
const tick = () => new Promise((r) => setImmediate(r));

test("addCard: only from a click or key in the widget, and one at a time", async () => {
  const { add, rec } = setup();
  await assert.rejects(add({}, { gesture: false }, R), { code: "NO_GESTURE" });
  assert.deepEqual(rec.invoked, []);
  // While the user is choosing, a second call is refused.
  let open;
  const gate = new Promise((r) => (open = r));
  const slow = setup({ config: { pages: [{ name: "A", widgets: [] }, { name: "B", widgets: [] }] }, answers: { gate } });
  const first = slow.add({}, { gesture: true }, R);
  await tick();
  assert.equal(slow.rec.pages.length, 1);
  await assert.rejects(slow.add({}, { gesture: true }, R), { code: "BUSY" });
  open();
  assert.equal((await first).added, true);
  assert.equal(slow.rec.applied.length, 1);
  // Free again afterwards.
  assert.equal((await slow.add({}, { gesture: true }, { ...R, config: { name: "n2" } })).added, true);
});

test("addCard: one page: the main window up, its size asked, the card saved with a free id, a toast to show it", async () => {
  const { add, rec } = setup({ answers: { toast: true } });
  const r = await add({}, { gesture: true }, R);
  assert.deepEqual(r, { added: true, id: "notes-2" });
  assert.equal(rec.invoked[0], "window_action show");
  // No page to choose with only one.
  assert.deepEqual(rec.pages, []);
  assert.deepEqual(rec.sized, [[{ plugin: "glyx.notes", id: "notes-2", title: "Shopping", config: { name: "n1" } }, 0]]);
  assert.deepEqual(rec.applied, [[{ op: "insert", path: "/pages/0/widgets/-", value: { plugin: "glyx.notes", id: "notes-2", title: "Shopping", config: { name: "n1" }, cols: 6 } }]]);
  assert.deepEqual(rec.toasts, [["“Shopping” is on Home now", "Show"]]);
  await tick();
  assert.deepEqual(rec.shown, [[0, "notes-2"]]);
});

test("addCard: several pages: the user picks one (the page shown first); closing it adds nothing", async () => {
  const config = { pages: [{ name: "Home", widgets: [] }, { name: "Work" }] };
  const picked = setup({ config, pageIndex: 1, answers: { page: 1 } });
  assert.deepEqual(await picked.add({}, { gesture: true }, { ...R, title: null, config: {} }), { added: true, id: "notes-1" });
  assert.deepEqual(picked.rec.pages, [[["Home", "Work"], 1, "Notes"]]);
  // A page with no widgets yet gets its list; no title and no options: none written.
  assert.deepEqual(picked.rec.applied, [[{ op: "set", path: "/pages/1/widgets", value: [{ plugin: "glyx.notes", id: "notes-1", cols: 6 }] }]]);
  assert.deepEqual(picked.rec.toasts, [["“Notes” is on Work now", "Show"]]);
  const closed = setup({ config, answers: { page: null } });
  assert.deepEqual(await closed.add({}, { gesture: true }, R), { added: false });
  assert.deepEqual(closed.rec.sized, []);
  assert.ok(!closed.rec.invoked.includes("settings_apply"));
  // Back from the size: nothing saved.
  const back = setup({ answers: { size: null } });
  assert.deepEqual(await back.add({}, { gesture: true }, R), { added: false });
  assert.ok(!back.rec.invoked.includes("settings_apply"));
});

test("addCard: a card of it already there: Show it, Add another or Cancel", async () => {
  const config = { pages: [{ name: "Home", widgets: [] }, { name: "Work", widgets: [{ id: "notes-1", plugin: "glyx.notes", config: { name: "n1" } }] }] };
  const show = setup({ config, answers: { ask: "show" } });
  assert.deepEqual(await show.add({}, { gesture: true }, R), { added: false, existing: "notes-1" });
  assert.deepEqual(show.rec.asked, [["“Shopping” is on Work already.", ["Show it", "Add another", "Cancel"]]]);
  assert.deepEqual(show.rec.shown, [[1, "notes-1"]]);
  assert.deepEqual(show.rec.pages, []);
  const cancel = setup({ config, answers: { ask: null } });
  assert.deepEqual(await cancel.add({}, { gesture: true }, R), { added: false, existing: "notes-1" });
  assert.deepEqual(cancel.rec.shown, []);
  const another = setup({ config, answers: { ask: "add" } });
  assert.deepEqual(await another.add({}, { gesture: true }, R), { added: true, id: "notes-2" });
});

test("addCard: glyx.yml changed meanwhile: saved again with an id free then, unless its page went", async () => {
  const later = { pages: [{ name: "Home", widgets: [{ id: "notes-1", plugin: "glyx.notes" }, { id: "notes-2", plugin: "glyx.notes" }] }] };
  const moved = setup({ fail: [{ code: "CONFLICT", message: "changed", then: later }] });
  assert.deepEqual(await moved.add({}, { gesture: true }, R), { added: true, id: "notes-3" });
  assert.equal(moved.rec.applied[0][0].value.id, "notes-3");
  assert.equal(moved.rec.applied[0][0].path, "/pages/0/widgets/-");
  const gone = setup({ fail: [{ code: "CONFLICT", message: "changed", then: { pages: [{ name: "Other", widgets: [] }] } }] });
  assert.deepEqual(await gone.add({}, { gesture: true }, R), { added: false });
  assert.deepEqual(gone.rec.applied, []);
  assert.match(gone.rec.notes[0], /pages changed/);
  // No page at all: said, nothing asked.
  const none = setup({ config: { pages: [] } });
  assert.deepEqual(await none.add({}, { gesture: true }, R), { added: false });
  assert.deepEqual(none.rec.sized, []);
  assert.match(none.rec.notes[0], /add a page first/);
});

test("addCard: a frame nobody sees is refused, whatever gesture it says", async () => {
  const { add, rec } = setup();
  // A card run off its page, an app's own instance: no real click, so no dialog over the user's app.
  await assert.rejects(add({ headless: true }, { gesture: true }, R, true), { code: "NO_GESTURE" });
  assert.deepEqual(rec.invoked, []);
});

test("addCard: right after the user went back, the package waits before it may ask again", async () => {
  let t = 1000;
  const answers = { size: null };
  const { add, rec } = setup({ answers, now: () => t });
  assert.deepEqual(await add({}, { gesture: true }, R), { added: false });
  assert.equal(rec.invoked.filter((x) => x === "window_action show").length, 1);
  // Asked again at once (a loop, or a forged gesture): refused, Glyx not raised again.
  t += 2000;
  await assert.rejects(add({}, { gesture: true }, R), { code: "BUSY", message: /a moment ago/ });
  assert.equal(rec.invoked.filter((x) => x === "window_action show").length, 1);
  // Some seconds later it may ask again; added, it is free at once.
  t += 9000;
  answers.size = (w) => ({ ...w, cols: 6 });
  assert.equal((await add({}, { gesture: true }, R)).added, true);
  assert.equal((await add({}, { gesture: true }, { ...R, config: { name: "n2" } })).added, true);
});
