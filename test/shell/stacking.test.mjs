// node --test test/shell/stacking.test.mjs
// The shell's dialogs stack above a screen shown as a page (actions.css): with #win.screen-open,
// the size step and a widget panel (.wp-scrim/.wpanel) and the confirm and page dialogs
// (.scrim.top/.modal) all sit over .wscreen, so the screen is dimmed and a click outside a dialog
// closes it instead of landing in the screen.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../../src/actions.css", import.meta.url), "utf8");

// The z-index a rule with exactly this selector sets (the last one wins, as in the cascade).
function z(selector) {
  let found;
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((s) => s.trim());
    const v = /z-index:\s*(-?\d+)/.exec(m[2]);
    if (v && sels.includes(selector)) found = Number(v[1]);
  }
  assert.notEqual(found, undefined, `no z-index for ${selector}`);
  return found;
}

test("with a screen open, the size step and panels dim it and draw over it", () => {
  const screen = z(".wscreen");
  const scrim = z(".window.screen-open .wp-scrim");
  const box = z(".window.screen-open .wpanel");
  assert.ok(scrim > screen, "the scrim covers the screen");
  assert.ok(box > scrim, "the dialog is above its scrim");
});

test("with a screen open, the confirm and page dialogs dim it and draw over it", () => {
  const screen = z(".wscreen");
  assert.ok(z(".window.screen-open .scrim.top") > screen);
  assert.ok(z(".window.screen-open .modal") > z(".window.screen-open .scrim.top"));
});

const shell = readFileSync(new URL("../../src/shell.css", import.meta.url), "utf8");

test("the title bar hidden, what starts under it takes its room, and the bar comes down over it", () => {
  const OVER = ":is(body.fullmax,body.title-auto:not(.mode-tray,.fullscreen))";
  // !important: their top is set on the elements (dom.js underTitleBar).
  assert.ok(shell.includes(`${OVER} :is(.wscreen,.lnv,.gal,.lab,.wp-scrim){top:var(--ctl-strip,0px)!important;`));
  const bar = Number(shell.split(`${OVER} .window:is(.screen-open,.apps-open)>:is(.fs-edge,.titlebar,.winctl){z-index:`)[1]?.split("}")[0]);
  assert.ok(bar > z(".wscreen") && bar > z(".lnv"), "over an app and the grid");
  assert.ok(bar < z(".window.screen-open .scrim.top") && bar < z(".window.screen-open .appset"), "under their dialogs");
});

test("without a screen open, the size step keeps its own order", () => {
  assert.ok(z(".wpanel") > z(".wp-scrim"));
});

test("with the Mini apps grid open, Settings and the dialogs draw over it", () => {
  const grid = z(".lnv");
  assert.ok(z(".window.apps-open .appset") > grid, "Settings opened from the title bar is not hidden behind the grid");
  assert.ok(z(".window.apps-open .scrim.top") > grid);
  assert.ok(z(".window.apps-open .modal") > z(".window.apps-open .scrim.top"));
  assert.ok(z(".window.apps-open .wp-scrim") > grid);
  assert.ok(z(".window.screen-open .appset") > z(".wscreen"));
});
