// node --test test/shell/sync-look.test.mjs
// Settings › Sync › Earlier versions › Look (sync-look.js): an old value readable. A single value
// as text; a list or a map as rows by each item's most telling text; the host's text cut at 400
// characters still read as far as it goes; the raw text one click away, as text, never markup.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { clip, readCut, telling, readable, lookNode } = await import("../../src/sync-look.js");

test("a single value: a text as itself, a number or a yes/no as a person reads it", () => {
  assert.deepEqual(readable({ text: "Buy milk\nand bread", count: null }), { kind: "one", text: "Buy milk\nand bread" });
  assert.deepEqual(readable({ text: "true", count: null }), { kind: "one", text: "yes" });
  assert.deepEqual(readable({ text: "1234.5", count: null }), { kind: "one", text: (1234.5).toLocaleString() });
  // A text the host cut at 400 characters says so.
  assert.equal(readable({ text: "x".repeat(400), count: null }).text, `${"x".repeat(400)}…`);
  assert.deepEqual(readable({ text: "", count: null, gone: true }), { kind: "gone" });
});

test("a list: one row per item, by its title, text, name or label; a done item is ticked", () => {
  const list = [{ id: "a1b2c3d4e5f6a7b8", text: "Call the bank", done: true }, { id: "x", title: "Plan", text: "not this" }, { name: "Ana" }, "plain", 42];
  const r = readable({ text: JSON.stringify(list), count: list.length });
  assert.equal(r.kind, "rows");
  assert.deepEqual(r.rows, ["✓ Call the bank", "Plan", "Ana", "plain", (42).toLocaleString()]);
  assert.equal(r.more, 0);
});

test("a map: an item with nothing telling is summed up on one line, after its key", () => {
  const days = { "2001-01-01": { f: 5, i: 0, o: 12, w: 1, x: 2 }, "2001-01-02": { label: "Holiday" }, theme: "dark" };
  const r = readable({ text: JSON.stringify(days), count: 3 });
  assert.deepEqual(r.rows, [`2001-01-01: f 5, i 0, o ${(12).toLocaleString()}, w 1, …`, "Holiday", "theme: dark"]);
  // An id is not telling; a text that reads as words is.
  assert.equal(telling({ id: "0f3c9a2e-77aa-4c1b-9d0e-1234567890ab", city: "Hanoi" }), "Hanoi");
  assert.equal(telling({ id: "0f3c9a2e-77aa-4c1b-9d0e", at: "2001-01-01T10:00:00Z", where: "Home office" }), "Home office");
  assert.equal(telling({ n: 3 }), null);
});

test("JSON cut at 400 characters is read as far as it goes, and the rest is counted", () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ id: i, text: `Task number ${i}` }));
  const text = JSON.stringify(list).slice(0, 400);
  assert.throws(() => JSON.parse(text));
  const r = readable({ text, count: 30 });
  assert.equal(r.kind, "rows");
  assert.ok(r.rows.length >= 10 && r.rows.length < 30, r.rows.length);
  assert.deepEqual(r.rows.slice(0, 2), ["Task number 0", "Task number 1"]);
  assert.equal(r.more, 30 - r.rows.length);
  // Cut in a string: kept as far as it goes. Cut in a number, a key or a word: left out.
  assert.deepEqual(readCut('[{"text":"Hel'), [{ text: "Hel" }]);
  assert.deepEqual(readCut('[1,2,3'), [1, 2]);
  assert.deepEqual(readCut('{"a":1,"bc'), { a: 1 });
  assert.deepEqual(readCut('[true,fal'), [true]);
  assert.deepEqual(readCut('{"a":"x\\n\\u00e9'), { a: "x\né" });
  assert.equal(readCut("not json"), undefined);
});

test("a row is one line, and a long one is cut with an ellipsis", () => {
  assert.equal(clip("a\n  b\tc"), "a b c");
  const long = clip("word ".repeat(60));
  assert.ok(long.length <= 120 && long.endsWith("…"), long);
  const many = Array.from({ length: 80 }, (_, i) => `item ${i}`);
  const r = readable({ text: JSON.stringify(many), count: 80 });
  assert.equal(r.rows.length, 50);
  assert.equal(r.more, 30);
});

test("Look's node: rows as text, and Show raw reveals the host's text as it was", () => {
  const text = JSON.stringify([{ text: "<img src=x onerror=alert(1)>" }]);
  const node = lookNode({ text, count: 1 });
  const rows = node.querySelectorAll(".sync-look-rows li");
  assert.deepEqual(rows.map((li) => li.textContent), ["<img src=x onerror=alert(1)>"]);
  assert.equal(rows[0].children.length, 0, "the data is a text node, not markup");
  const raw = node.querySelector(".sync-look-raw");
  assert.equal(raw.hidden, true);
  assert.equal(raw.textContent, `1 entry. ${text}`);
  const toggle = node.querySelector("button");
  toggle.click();
  assert.equal(raw.hidden, false);
  assert.equal(toggle.textContent, "Hide raw");
  toggle.click();
  assert.equal(raw.hidden, true);
  // A value deleted then, and a single value.
  assert.equal(lookNode({ gone: true }).textContent, "It was deleted then.");
  assert.equal(lookNode({ text: "Hello", count: null }).querySelector(".sync-look-one").textContent, "Hello");
  // More than shown: said.
  const cut = lookNode({ text: JSON.stringify(Array.from({ length: 60 }, (_, i) => i)), count: 60 });
  assert.equal(cut.querySelector(".sync-look-more").textContent, "and 10 more");
});
