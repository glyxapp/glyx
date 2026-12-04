// node --test test/shell/unseen-pause.test.mjs
// What stops while nobody sees a window: the main window's decoration in the tray or minimized
// (window.rs glyx:seen -> themes/effects.js data-hidden -> skins.css, shell.css), and a minimized
// screen window's app (screen.rs -> WebView2 IsVisible -> screen-window.js visibilitychange).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("the main window hears glyx:seen from window.rs and stills the decoration", () => {
  const rs = read("src-tauri/src/window.rs");
  const fx = read("src/themes/effects.js");
  assert.match(rs, /emit_to\("main", "glyx:seen"/);
  assert.match(fx, /listen\("glyx:seen"/);
  assert.match(fx, /toggleAttribute\("data-hidden", unseen\(\)\)/);
  // The weather and bursts follow the same word, not document.hidden alone.
  assert.doesNotMatch(fx.replace(/const unseen = .*\n/, ""), /!document\.hidden|\(document\.hidden \|\|/);
  assert.match(read("src/themes/skins.css"), /\[data-hidden\],\[data-rest\]\) :is\(\.deco,\.deco \*\)\{animation-play-state:paused/);
  assert.match(read("src/shell.css"), /:root\[data-hidden\] :is\([^)]*\.ibtn\.busy/);
});

test("the scenery rests when the window is left alone, and a card in alert does not", () => {
  // The app draws without a GPU: a scene that keeps moving costs a quarter of a core and up
  // (measured), so it stands still after REST_MS and moves on at the next pointer, key or scroll.
  const fx = read("src/themes/effects.js");
  const css = read("src/themes/skins.css");
  assert.match(fx, /const REST_MS = \d+;/);
  assert.match(fx, /toggleAttribute\("data-rest", on\)/);
  assert.match(fx, /weather\.fx\?\.rest\(on\)/);
  // The pointer over a card is its page's: the page's word of it counts as well.
  assert.match(fx, /e\.data\?\.type === "pointer" \|\| e\.data\?\.type === "touch"/);
  assert.match(read("sdk/glyx-sdk.js"), /post\(\{ type: "pointer", x: pointerAt\[0\], y: pointerAt\[1\] \}\)/);
  for (const line of css.split("\n").filter((l) => l.includes("[data-rest]") && !l.startsWith("/*"))) {
    assert.match(line, /\.deco|\.widget::after\{|\.window::after\{/, line.slice(0, 90));
    assert.doesNotMatch(line, /data-alert|\.widget,/, "an alert keeps its pulse");
  }
  assert.equal(css.split("\n").filter((l) => l.includes("[data-rest]") && !l.startsWith("/*")).length, 3);
});

test("the main window is never made invisible to WebView2: its hidden frames keep running", () => {
  const rs = read("src-tauri/src/window.rs");
  assert.match(rs, /fn set_low_memory[^{]*\{\s*tune_webview\(w, low, false\)/);
});

test("a screen window learns it is minimized from visibilitychange, without asking", () => {
  assert.doesNotMatch(read("src/screen-window.js"), /isMinimized/);
  assert.ok(!JSON.parse(read("src-tauri/capabilities/screen.json")).permissions.includes("core:window:allow-is-minimized"));
  assert.match(read("src-tauri/src/screen.rs"), /set_webview_seen\(&win, restored\)/);
});
