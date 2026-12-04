// node --test test/shell/themes.test.mjs
// The title bar's light/dark button (themes/index.js togglePreset).
import test from "node:test";
import assert from "node:assert/strict";
import { togglePreset } from "../../src/themes/index.js";

test("the light/dark button goes back to Same as Windows, and By time of day", () => {
  // Windows is dark: from "system" (dark shown) to light, then back to "system".
  let [preset, from] = togglePreset("system", "dark", null, "glyx", true);
  assert.deepEqual([preset, from], ["light", "system"]);
  [preset, from] = togglePreset(preset, "light", from, "glyx", true);
  assert.deepEqual([preset, from], ["system", null]);
  // Windows turned light meanwhile: "system" now gives light, so dark stays dark.
  assert.deepEqual(togglePreset("light", "light", "system", "glyx", false), ["dark", null]);
  // By night, "time" is dark: light, then back to "time".
  [preset, from] = togglePreset("time", "dark", null, "glyx", false, "night");
  assert.deepEqual([preset, from], ["light", "time"]);
  assert.deepEqual(togglePreset(preset, "light", from, "glyx", false, "night"), ["time", null]);
  // A fixed preset just flips.
  assert.deepEqual(togglePreset("dark", "dark", null, "glyx", true), ["light", null]);
});
