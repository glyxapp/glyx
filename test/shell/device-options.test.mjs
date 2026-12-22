// Options of each computer in a widget's drawer (src/device-options.js, docs/sync.md §6.4): what
// goes to glyx.yml and what stays on this computer.
import { test } from "node:test";
import assert from "node:assert/strict";

const { marked, split, keptHere } = await import("../../src/device-options.js").catch(async () => {
  // The module imports the shell's DOM helpers; the pure part is what this test needs.
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../src/device-options.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const body = src.slice(src.indexOf("const same"), src.indexOf("/**\n * The \"Only on this computer\""));
  return import(`data:text/javascript,${encodeURIComponent(body)}`);
});

test("the options a manifest keeps per computer", () => {
  assert.deepEqual(marked({ city: { type: "string", device: true }, units: { type: "enum" } }), ["city"]);
  assert.deepEqual(marked(undefined), []);
});

test("an option kept here leaves the file as it was, and only what changed here is set", () => {
  const saved = { city: "Hanoi", units: "metric" };
  // Opened and not changed: nothing to save for an option the manifest marks.
  assert.deepEqual(split({ ...saved }, saved, {}, new Set(["city"]), new Set(["city"])), { file: saved, device: null });
  // Ticked here, the value unchanged: kept here from now on.
  assert.deepEqual(split({ ...saved }, saved, {}, new Set(["city"])), { file: saved, device: { city: "Hanoi" } });
  // The city changed here: the file keeps Hanoi.
  assert.deepEqual(split({ city: "Da Nang", units: "imperial" }, saved, {}, new Set(["city"])), { file: { city: "Hanoi", units: "imperial" }, device: { city: "Da Nang" } });
  // Kept here already, as it was: nothing.
  assert.deepEqual(split({ city: "Da Nang", units: "metric" }, saved, { city: "Da Nang" }, new Set(["city"])).device, null);
  // No longer kept here: this computer's value goes, and the drawer's is the file's.
  assert.deepEqual(split({ city: "Hue", units: "metric" }, saved, { city: "Da Nang" }, new Set()), { file: { city: "Hue", units: "metric" }, device: { city: null } });
  // Kept here, with no value in the file: none written there.
  assert.deepEqual(split({ drive: "D:" }, {}, {}, new Set(["drive"])), { file: {}, device: { drive: "D:" } });
});

test("an option the manifest keeps per computer, at its default with nothing saved, is no change", () => {
  // Weather's city: `device: true` with a default, and glyx.yml has no value for it.
  const fields = { location: { type: "string", device: true, default: "Hanoi" }, units: { type: "string", default: "c" } };
  let draft = {};
  const k = keptHere({}, fields, () => [draft, {}]);
  assert.equal(k.changes(), null, "its drawer just opened: nothing to save, nothing kept here");
  draft = { location: "Hue" };
  assert.deepEqual(k.changes(), { location: "Hue" });
  // Typed back to the default: none again.
  draft = { location: "Hanoi" };
  assert.equal(k.changes(), null);
  // An option the user ticks here, at its default, is kept here at that value, as before.
  k.keys.add("units");
  assert.deepEqual(k.changes(), { units: "c" });
});

test("an option kept here and emptied stays empty here, though glyx.yml has a value for it", () => {
  const fields = { feeds: { type: "url[]" }, note: { type: "string" }, limit: { type: "number" } };
  const saved = { feeds: ["https://a.example/rss"], note: "shared", limit: 5 };
  // Kept here with values of its own; then the user clears each field.
  const own = { feeds: ["https://mine.example/rss"], note: "mine", limit: 9 };
  let draft = { feeds: ["https://mine.example/rss"], note: "mine", limit: 9 };
  const k = keptHere(own, fields, () => [draft, saved]);
  assert.equal(k.changes(), null);
  draft = {};
  // Text and a list are kept here empty; a number has no empty value and goes back to the file's.
  assert.deepEqual(k.changes(), { feeds: [], note: "", limit: null });
  // Already empty here: nothing to save.
  const emptied = keptHere({ feeds: [], note: "" }, fields, () => [{}, saved]);
  assert.equal(emptied.changes(), null);
  // The file has no value for it: emptied is let go, as before.
  assert.deepEqual(keptHere({ note: "mine" }, fields, () => [{}, {}]).changes(), { note: null });
});
