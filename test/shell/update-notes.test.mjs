// node --test test/shell/update-notes.test.mjs
// An update's notes (update-notes.js): the release's Markdown read into headings, lists and
// paragraphs, where About & updates showed it as it is written (###, **, `).
import test from "node:test";
import assert from "node:assert/strict";
import { blocks, inline } from "../../src/update-notes.js";

test("a release's section: its headings, its items with bold and code, a link as its text", () => {
  const notes = [
    "### Fixes",
    "",
    "- **Settings**: Esc closes it after a click on its text.",
    "- The `glyx.yml` of a [second copy](https://glyx.org/docs/data-safety) is kept,",
    "  whatever was there.",
    "",
    "Thanks to everyone who wrote in.",
    "It helps.",
  ].join("\r\n");
  assert.deepEqual(blocks(notes), [
    ["h", ["Fixes"]],
    ["ul", [
      [["b", "Settings"], ": Esc closes it after a click on its text."],
      ["The ", ["code", "glyx.yml"], " of a ", "second copy", " is kept,", " ", "whatever was there."],
    ]],
    ["p", ["Thanks to everyone who wrote in.", " ", "It helps."]],
  ]);
});

test("two lists apart are two lists; marks left open stay as they are written", () => {
  assert.deepEqual(blocks("- one\n\n## Then\n* two\n+ three"), [["ul", [["one"]]], ["h", ["Then"]], ["ul", [["two"], ["three"]]]]);
  assert.deepEqual(inline("2 ** 3 and a `tick"), ["2 ** 3 and a `tick"]);
  assert.deepEqual(blocks(""), []);
  assert.deepEqual(blocks(null), []);
});

test("nothing of the notes is HTML: a tag is text", () => {
  assert.deepEqual(blocks("<img src=x onerror=alert(1)> **<b>**"), [["p", ["<img src=x onerror=alert(1)> ", ["b", "<b>"]]]]);
});
