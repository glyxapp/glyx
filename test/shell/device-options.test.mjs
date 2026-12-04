// Options of each computer in a widget's drawer (src/device-options.js, docs/sync.md §6.4): what
// goes to glyx.yml and what stays on this computer.
import { test } from "node:test";
import assert from "node:assert/strict";

const { marked, split } = await import("../../src/device-options.js").catch(async () => {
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
