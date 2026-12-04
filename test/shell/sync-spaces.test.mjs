// The words Settings › Sync › Spaces says before data moves to another space (src/sync-spaces.js).
import { test } from "node:test";
import assert from "node:assert/strict";

const { listed, moveText, outsideText } = await import("../../src/sync-spaces.js").catch(async () => {
  // The module imports the shell's DOM helpers; the two pure ones are what this test needs.
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../src/sync-spaces.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const body = src.slice(src.indexOf("export const listed"), src.indexOf("/**\n * The spaces' part"));
  // Their words go through src/i18n.js's t(): in English here, `{name}` filled as it fills them.
  const t = "const t = (s, v) => (v ? s.replace(/\\{(\\w+)\\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s);\n";
  return import(`data:text/javascript,${encodeURIComponent(t + body)}`);
});

test("names are listed as a sentence says them", () => {
  assert.equal(listed([]), "");
  assert.equal(listed(["A"]), "A");
  assert.equal(listed(["A", "B"]), "A and B");
  assert.equal(listed(["A", "B", "C"]), "A, B and C");
});

test("a move says who no longer gets it and asks about its copy, and back to Everything says every computer gets it", () => {
  assert.match(moveText("glyx.todo", "Personal", ["WORK-PC"]), /^Move glyx\.todo to the space "Personal"\? WORK-PC is not in it: it no longer gets it, and asks whether to keep or delete the copy it has\.$/);
  assert.match(moveText("x", "Home", ["A", "B"]), /A and B are not in it: they no longer get it, and each asks whether to keep or delete the copy they have\./);
  assert.equal(moveText("x", "Home", []), 'Move x to the space "Home"?');
  assert.match(moveText("x", null, []), /back to Everything\? Every computer of the group syncs it again\./);
});

test("data of a space this computer is not in says what and where, and whether it was kept", () => {
  assert.equal(outsideText({ name: "Personal", keys: 2, plugins: ["glyx.todo"], kept: false }),
    '2 pieces of data of glyx.todo are in the space "Personal", which this computer is not in. It no longer syncs here: keep this computer\'s copy, or delete it.');
  assert.match(outsideText({ name: "Home", keys: 1, plugins: ["a", "b"], kept: true }), /^1 piece of data of a and b is in .* Kept here, as you said/);
});
