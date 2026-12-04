// node --test test/shell/commands.test.mjs
// Quick capture in the palette (src/commands.js, docs/extension-kinds.md §5): a package command
// with a `prefix` runs from one line, "note: call Nam back", with the rest as its text.
import test from "node:test";
import assert from "node:assert/strict";
import { prefixMatches, firstPrefix } from "../../src/commands.js";

const plugins = {
  "glyx.clock": { name: "Clock", contributes: { widgets: [{ id: "card" }] } },
  "glyx.notes": {
    name: "Notes",
    contributes: {
      commands: [
        { id: "capture", label: "Add to Notes inbox", prefix: ["note", "ghi"], input: { placeholder: "Text" } },
        { id: "today", label: "Today's note", prefix: ["today", "homnay"], input: { optional: true } },
        // No input: a prefix means nothing on it (plugins.rs refuses the manifest anyway).
        { id: "open", label: "Open", prefix: ["open"] },
      ],
    },
  },
  "glyx.todo": { name: "To-do", contributes: { commands: [{ id: "add", label: "Add a task", prefix: ["todo", "viec"], input: {} }] } },
};
const rows = (typed, p = plugins) => prefixMatches(typed, p).map((r) => [r.pid, r.cmd.id, r.text]);

test("a prefix and a colon, or a space, run its command with the rest as text", () => {
  assert.deepEqual(rows("note: call Nam back"), [["glyx.notes", "capture", "call Nam back"]]);
  assert.deepEqual(rows("  note:call Nam back  "), [["glyx.notes", "capture", "call Nam back"]]);
  assert.deepEqual(rows("note call Nam back"), [["glyx.notes", "capture", "call Nam back"]]);
  // Any case for the word; the text keeps its own case and accents.
  assert.deepEqual(rows("NOTE call"), [["glyx.notes", "capture", "call"]]);
  assert.deepEqual(rows("ghi: mua sữa"), [["glyx.notes", "capture", "mua sữa"]]);
  assert.deepEqual(rows("todo: Buy milk"), [["glyx.todo", "add", "Buy milk"]]);
});

test("no text, another word, or no prefix give no row", () => {
  assert.deepEqual(rows("note"), []);
  assert.deepEqual(rows("note:"), []);
  assert.deepEqual(rows("note:   "), []);
  assert.deepEqual(rows("notes app"), []);
  assert.deepEqual(rows("Go to Home"), []);
  assert.deepEqual(rows(""), []);
  assert.deepEqual(rows(": note x"), []);
  assert.deepEqual(rows("open x"), [], "a command without input has no prefix");
  assert.deepEqual(rows("note x", {}), []);
  assert.deepEqual(rows("note x", null), []);
});

test("a command whose input is optional runs from its prefix alone", () => {
  assert.deepEqual(rows("today"), [["glyx.notes", "today", ""]]);
  assert.deepEqual(rows("today:"), [["glyx.notes", "today", ""]]);
  assert.deepEqual(rows("homnay: gọi Nam"), [["glyx.notes", "today", "gọi Nam"]]);
});

test("a prefix two packages share gives a row for each", () => {
  const both = { ...plugins, "acme.jot": { name: "Jot", contributes: { commands: [{ id: "jot", label: "Jot it", prefix: ["note"], input: {} }] } } };
  assert.deepEqual(rows("note: x", both), [["glyx.notes", "capture", "x"], ["acme.jot", "jot", "x"]]);
});

test("the placeholder names the first prefix there is", () => {
  assert.equal(firstPrefix(plugins), "note");
  assert.equal(firstPrefix({ "glyx.clock": plugins["glyx.clock"] }), null);
  assert.equal(firstPrefix({}), null);
  assert.equal(firstPrefix({ a: { contributes: { commands: [{ id: "x", prefix: ["open"] }] } } }), null, "a prefix with no input is not one");
  const spend = { contributes: { commands: [{ id: "add", prefix: ["chi", "spend"], input: {} }] } };
  assert.equal(firstPrefix({ "glyx.spending": spend, ...plugins }), "note", "note before a word of one package, whatever the order of the object");
  assert.equal(firstPrefix({ "zz.other": spend, "glyx.money": { contributes: { commands: [{ id: "a", prefix: ["dt"], input: {} }] } } }), "dt", "else Glyx's own first");
});

test("a shared prefix lists the packages that ship with Glyx first, whatever the order they come in", () => {
  const jot = { name: "Jot", contributes: { commands: [{ id: "jot", label: "Add to Notes inbox", prefix: ["note"], input: {} }] } };
  const zed = { name: "Zed", contributes: { commands: [{ id: "z", label: "Z", prefix: ["note"], input: {} }] } };
  const first = { "zz.zed": zed, "acme.jot": jot, ...plugins };
  assert.deepEqual(rows("note: x", first), [["glyx.notes", "capture", "x"], ["acme.jot", "jot", "x"], ["zz.zed", "z", "x"]]);
});

test("a match says whether a colon followed the word", () => {
  assert.equal(prefixMatches("ghi: mua sữa", plugins)[0].colon, true);
  assert.equal(prefixMatches("  note :x", plugins)[0].colon, true);
  assert.equal(prefixMatches("today:", plugins)[0].colon, true);
  assert.equal(prefixMatches("ghi chú hôm nay", plugins)[0].colon, false);
  assert.equal(prefixMatches("today", plugins)[0].colon, false);
});
