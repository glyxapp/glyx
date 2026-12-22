// node --test test/shell/sync-data.test.mjs
// Settings › Sync › Manage synced data (src/sync-data.js, docs/sync.md §6.2): the rows made of the
// group's spaces, what a tick changes, and what is sent for it.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

fakeDom().install();
const { LATER, allEverywhere, apart, changesOf, columns, listed, outsideText, rowsOf, tickedOn, ticksOf } = await import("../../src/sync-data.js");

const cols = [{ id: "b", name: "LAPTOP" }, { id: "c", name: "HOME" }];
const plugins = [
  { plugin: "todo", synced: true, shared: ["Lists"], each: [], here: [] },
  { plugin: "keys", synced: true, shared: [], each: ["Days"], here: [] },
  { plugin: "net", synced: true, shared: [], each: [], here: ["Devices"] },
  { plugin: "off", synced: false, shared: ["Notes"], each: [], here: [] },
];
const nameOf = (id) => id.toUpperCase();
const space = (id, held, ...members) => ({ id, name: id, held, members: members.map((m) => ({ id: m, name: m })) });
const rows = (spaces = {}, collections = {}) => rowsOf({ cols, plugins, nameOf, collections, spaces: { spaces: [], plugins: {}, collections: {}, ...spaces } });

test("names are listed as a sentence says them", () => {
  assert.deepEqual([[], ["A"], ["A", "B"], ["A", "B", "C"]].map(listed), ["", "A", "A and B", "A, B and C"]);
});

test("the columns: the other computers, or alone the ones added later", () => {
  assert.deepEqual(columns({ me: "a", devices: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "x", name: "X", removed: true }] }), [{ id: "b", name: "B" }]);
  assert.deepEqual(columns({ me: "a", devices: [{ id: "a", name: "A" }] }).map((c) => c.id), [LATER]);
});

test("a row is on the computers of its space; what counts per computer, was turned off, or is elsewhere cannot be ticked", () => {
  const all = rows();
  assert.deepEqual(all.map((r) => [r.name, r.kind, r.every]), [["TODO", "pick", true], ["KEYS", "each", true], ["OFF", "off", true]]);
  assert.equal(allEverywhere(all.slice(0, 2)), true);
  const some = rows({ spaces: [space("s", true, "a", "c")], plugins: { todo: "s" } });
  assert.deepEqual([[...some[0].now], some[0].every, apart(some)], [["c"], false, 2]);
  assert.equal(rows({ spaces: [space("s", false, "b", "c")], plugins: { todo: "s" } })[0].kind, "away");
});

test("a part goes with its widget until it is given computers of its own", () => {
  const spaces = { spaces: [space("s", true, "a")], collections: { todo: { Private: "s" } } };
  const [todo] = rows(spaces, { todo: [{ collection: "Home", synced: true }, { collection: "Private", synced: true }] });
  assert.deepEqual(todo.parts.map((p) => [p.name, p.own, [...p.now]]), [["Home", false, ["b", "c"]], ["Private", true, []]]);
  const held = ticksOf({});
  held.draft.set("todo", new Set(["b"]));
  assert.deepEqual([[...tickedOn(todo.parts[0], [todo], held)], [...tickedOn(todo.parts[1], [todo], held)]], [["b"], []]);
  // A list that is the only one is its widget's row said again.
  assert.equal(rows({}, { todo: [{ collection: "Home", synced: true }] })[0].parts.length, 0);
});

test("what is sent: the computers ticked, none for this one alone, null for every computer", () => {
  const some = rows({ spaces: [space("s", true, "a", "c")], plugins: { todo: "s" } });
  const change = (...ids) => changesOf(some, cols, { ...ticksOf({}), draft: new Map([["todo", new Set(ids)]]) })[0];
  assert.deepEqual([change("b").devices, change("b").lost, change("b").gained], [["b"], ["HOME"], ["LAPTOP"]]);
  assert.deepEqual([change().devices, change().alone], [[], true]);
  assert.equal(change("b", "c").devices, null);
});

test("data this computer is no longer given says how much, and whether it was kept", () => {
  assert.equal(outsideText({ keys: 2, kept: false }), "2 pieces of data go to other computers only. It no longer syncs here: keep this computer's copy, or delete it.");
  assert.match(outsideText({ keys: 1, kept: true }), /^1 piece of data .* Kept here, as you said/);
});
