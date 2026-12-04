// node --test test/shell/status-text.test.mjs
// The words of a card's error line (status-text.js), shared by the dashboard and the Widget lab.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { timeOf, errorText } from "../../src/status-text.js";

test("an error with no older data is its message; with none, Error", () => {
  assert.equal(errorText("No network", null, "en"), "No network");
  assert.equal(errorText("", null, "en"), "Error");
  assert.equal(errorText(undefined, 0, "en"), "Error");
});

test("an error over older data says when that data is from: the time today, the day too before", () => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 5).getTime();
  assert.equal(timeOf(today, "en-GB"), "14:05");
  assert.equal(errorText("No network.  ", today, "en-GB"), "No network. Showing the data of 14:05");
  assert.equal(errorText(null, today, "en-GB"), "Error. Showing the data of 14:05");
  const old = new Date(2020, 10, 3, 9, 30).getTime();
  assert.match(timeOf(old, "en-GB"), /^3 Nov,? 09:30$/);
});

test("the dashboard and the lab word it with the one copy", () => {
  const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");
  for (const p of ["main.js", "lab.js"]) {
    assert.match(read(p), /import \{[^}]*errorText[^}]*\} from "\.\/status-text\.js";/, p);
    assert.doesNotMatch(read(p), /Showing the data of/, `${p} has no copy of the words`);
  }
});
