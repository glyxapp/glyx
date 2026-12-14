// node --test test/shell/shell-edges.test.mjs
// Edge cases of the dashboard that need the whole main window to happen, checked in its source:
// "reload every frame" lets the parked cards go too, a resize before the first load does not
// throw, a card opens its panel only from a click or key while someone sees it, the cards' pages
// say where the pointer is only while a companion is drawn, the launcher's "Running" follows the
// apps opened and closed while it shows, and the icon sprite parses.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const MAIN = read("src/main.js");
/** The body of function `name` in `src`, up to the next top-level function. */
const body = (src, name) => src.slice(src.indexOf(`function ${name}(`)).split(/\n(?:async )?function /)[0];

test("reloading every frame lets the parked cards go: their pages would write to the folder that refused them", () => {
  assert.match(body(MAIN, "reloadEveryFrame"), /for \(const \[id\] of parked\.entries\(\)\) parked\.drop\(id\);/);
});

test("a resize of the dashboard before the first load reads no layout", () => {
  assert.match(MAIN, /new ResizeObserver\(\(\) => \{[\s\S]{0,200}dash\.layout\?\.pages\[dash\.pageIndex\]\?\.mode === "fit"[\s\S]{0,120}\}\)\.observe\(\$\("#dash"\)\)/);
});

// A notice above the dashboard (update bar, data bar, banner) shrinks it with no window resize:
// the page that fit the screen must be laid out again, else it scrolls its top row out of sight.
test("a page that fits the screen is laid out again when the dashboard, not the window, changes size", () => {
  assert.doesNotMatch(MAIN, /addEventListener\("resize"/);
});

test("a card opens its panel only while someone sees it, from a click or key in it", () => {
  assert.match(MAIN, /case "openPanel":[^\n]*\n\s+if \(f\.seen\(\) && m\.gesture !== false\) openPanel\(w,/);
  assert.match(read("sdk/glyx-sdk.js"), /post\(\{ type: "openPanel", route: String\(route\), params, gesture: navigator\.userActivation\?\.isActive !== false \}\)/);
});

test("a card's context says whether a companion is drawn over it, told after the companion is mounted", () => {
  assert.match(body(MAIN, "cardContext"), /companion: companionOn\(\),/);
  const load = body(MAIN, "loadNow");
  // companion.mount puts the companion (and the assistant, assistant.js) in place.
  assert.ok(load.indexOf("companion.mount(") >= 0 && load.indexOf("companion.mount(") < load.indexOf("renderPage()"), "mounted before the cards are told");
  assert.match(read("src/companion.js"), /const mount = \(layout\) => \(mountCompanion\(layout\?\.companion, env\)/);
  assert.match(read("src/companion.js"), /export const companionOn = \(\) => !!cur;/);
});

test("the launcher's Running follows the apps opened and closed while it shows", () => {
  const launcher = read("src/launcher.js");
  assert.match(launcher, /const unwatch = watchScreens\(\(\) => \{[\s\S]{0,200}grid\.replaceChildren\(\.\.\.apps\.map\(tile\)\)/);
  assert.match(body(launcher, "close"), /unwatch\(\);/);
});

test("no export is left that only its own file uses, and parked.js has no finder only its test used", () => {
  assert.doesNotMatch(read("src/gallery.js"), /export (async )?function (uninstallPlugin|compareVersions)\(/);
  assert.doesNotMatch(read("src/grid.js"), /export const pxToCells/);
  assert.doesNotMatch(read("src/companion.js"), /export function unmount\(/);
  assert.doesNotMatch(read("src/parked.js"), /byWindow/);
});

test("the main window's markup has a space between every two attributes (the icon sprite)", () => {
  for (const p of ["src/index.html", "src/screen.html"]) {
    const tags = read(p).match(/<[a-zA-Z][^<>]*>/g) || [];
    // A value's closing quote followed at once by the next attribute's name.
    const glued = tags.filter((t) => /="[^"]*"[a-zA-Z-]/.test(t));
    assert.deepEqual(glued, [], p);
  }
  assert.match(read("src/index.html"), /<symbol id="min" viewBox="0 0 24 24">/);
});

test("the companion finds the card a pointer message came from in the registry, not among every iframe", () => {
  const companion = read("src/companion.js");
  assert.match(companion, /const el = frameOf\(source\)\?\.el\?\.\(\);/);
  assert.doesNotMatch(companion, /querySelectorAll\("iframe"\)/);
});

test("the live regions are in the page before their first message, and a card's error line is an alert", () => {
  // A region made in the same turn as its first message is not read out by a screen reader.
  const html = read("src/index.html");
  assert.match(html, /<div class="toasts" aria-live="polite"><\/div>/, "the shelf of dialog.js toast()");
  assert.match(html, /<div id="live" class="sr-only" aria-live="polite"><\/div>/);
  const win = read("src/screen-window.js");
  assert.ok(win.indexOf('shelf.setAttribute("aria-live", "polite");') > 0 && win.indexOf('shelf.setAttribute("aria-live", "polite");') < win.indexOf("const ui = {"), "a screen window's shelf is made with the page");
  // As the panel's and a screen's line (panel.js, screen.js).
  assert.match(MAIN, /h\("div", \{ class: "w-err", role: "alert", hidden: true \}\)/);
});
