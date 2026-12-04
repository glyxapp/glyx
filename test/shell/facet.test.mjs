// node --test test/shell/facet.test.mjs
// Facet (src/facet.js): every built-in skin has its own look; every glyph draws in every skin, as
// the i-th of a set, dark and light, with no number lost; the mark's tiles read from its SVG and
// from the page's #logo symbol; the mark in each skin's material; and the title bar's logo
// painted for a skin and given back for Glyx.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const { GLYPHS, EMOJI_GLYPH, CATEGORY_GLYPH, TAG_GLYPH, APP_GLYPH, ICON_GLYPH, facetIcon, facetMark, markTiles, hasLook, paintLogo, glanceArgs } = await import("../../src/facet.js");

// The skins' ids, as src/themes/index.js lists them (read as text: that module needs a page).
const SKIN_IDS = [...read("../../src/themes/index.js").matchAll(/\{ id: "([a-z0-9-]+)", name: "/g)].map((m) => m[1]);
const MARK_SVG = read("../../docs/brand/glyx-mark-small.svg");

test("facet: every built-in skin has a look of its own", () => {
  assert.ok(SKIN_IDS.length >= 15, SKIN_IDS.join());
  for (const id of SKIN_IDS) assert.ok(hasLook(id), id);
  assert.equal(hasLook("cleon.dusk/dusk"), false);
});

/** Lost numbers and ids defined more than once in one drawing. */
function flaws(svg) {
  const out = [];
  if (/NaN|undefined|Infinity/.test(svg)) out.push("a number was lost");
  // A source line broken inside a template once put `" +` and a line break into the drawing,
  // which a page forgives and an <img> (the tray's icon, a pill's) does not.
  if (/\n|" \+/.test(svg)) out.push("source text in the drawing");
  if ((svg.match(/"/g) || []).length % 2) out.push("an odd number of quotes");
  const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  if (new Set(ids).size !== ids.length) out.push("an id twice");
  for (const ref of svg.matchAll(/url\(#([^)]+)\)/g)) if (!ids.includes(ref[1])) out.push(`url(#${ref[1]}) undefined`);
  return out;
}

test("facet: every glyph in every skin, as each of a set of 8, dark and light", () => {
  for (const skin of [...SKIN_IDS, "some.package/skin"]) {
    for (const g of Object.keys(GLYPHS)) {
      for (let i = 0; i < 8; i++) {
        for (const dark of [true, false]) {
          const svg = facetIcon(skin, g, i, { dark });
          assert.match(svg, /^<svg class="facet" viewBox="0 0 48 48"/, `${skin} ${g}`);
          assert.deepEqual(flaws(svg), [], `${skin} ${g} #${i}`);
        }
      }
    }
  }
  assert.throws(() => facetIcon("glyx", "nope"), /no glyph nope/);
});

test("facet: each glyph has its filled pieces and its lines", () => {
  for (const [name, g] of Object.entries(GLYPHS)) {
    assert.ok(g.fill.length >= 2, name);
    assert.ok(g.fill.every((p) => ["body", "body2", "accent", "cut"].includes(p.k)), name);
    assert.match(g.line, /^M/, name);
  }
});

test("facet: the mark's tiles from its SVG and from the page's symbol, front triangle first", () => {
  const tiles = markTiles(MARK_SVG);
  assert.equal(tiles.length, 10);
  // The front triangle sits in the middle.
  assert.ok(Math.abs(tiles[0].cx - 256) < 20 && Math.abs(tiles[0].cy - 256) < 40, JSON.stringify(tiles[0]));
  // As innerHTML gives them back: <path ...></path>.
  const fromPage = markTiles(MARK_SVG.replace(/\/>/g, "></path>"));
  assert.deepEqual(fromPage, tiles);
  // The #logo symbol of the shell is the same mark (tools/brand/build.mjs writes it).
  const page = read("../../src/index.html");
  const sym = page.slice(page.indexOf('<symbol id="logo"'), page.indexOf("</symbol>", page.indexOf('<symbol id="logo"')));
  assert.equal(markTiles(sym).length, 10);
});

test("facet: the mark in every skin's material", () => {
  const tiles = markTiles(MARK_SVG);
  for (const skin of SKIN_IDS) {
    const svg = facetMark(skin, tiles);
    assert.equal((svg.match(/<path d=/g) || []).length >= 10, true, skin);
    assert.deepEqual(flaws(svg), [], skin);
  }
  // Glyx is the brand's own colours, as written.
  assert.match(facetMark("glyx", tiles), new RegExp(`fill="${tiles[0].fill}"`));
});

test("facet: the title bar's logo is painted for a skin, kept once, and given back for Glyx", () => {
  const original = MARK_SVG.replace(/^<svg[^>]*>|<\/svg>$/g, "");
  const sym = { innerHTML: original, dataset: {} };
  const doc = { getElementById: (id) => (id === "logo" ? sym : null) };
  paintLogo("mecha", doc);
  assert.notEqual(sym.innerHTML, original);
  assert.match(sym.innerHTML, /#16181b/);
  const forge = sym.innerHTML;
  paintLogo("mecha", doc);
  assert.equal(sym.innerHTML, forge, "the same skin is not painted again");
  paintLogo("glyx", doc);
  assert.equal(sym.innerHTML, original);
  paintLogo("acme.dusk/dusk", doc);
  assert.equal(sym.innerHTML, original);
  paintLogo("ocean", { getElementById: () => null });
});

test("facet: its icons' class is styled only inside their holders, never alone (.fx, the effects layer, once stretched them)", () => {
  const css = ["../../src/shell.css", "../../src/gallery.css", "../../src/actions.css", "../../src/themes/skins.css"].map(read).join("\n");
  const selectors = [...css.matchAll(/([^{}]*)\{/g)].flatMap((m) => m[1].split(",")).map((x) => x.trim());
  const facet = selectors.filter((x) => /\.facet(?![-\w])/.test(x));
  assert.ok(facet.length >= 2, facet.join(" | "));
  for (const x of facet) assert.doesNotMatch(x, /^\.facet(?![-\w])/, x);
  // The shell's effects layer keeps its own name, which no icon takes.
  assert.ok(!facetIcon("glyx", "code").includes('class="fx"'));
});

test("facet: every emoji the glances map has its glyph; categories, tags and apps too", () => {
  for (const [e, g] of Object.entries(EMOJI_GLYPH)) assert.ok(GLYPHS[g], `${e} → ${g}`);
  for (const map of [CATEGORY_GLYPH, TAG_GLYPH, APP_GLYPH, ICON_GLYPH]) for (const [k, g] of Object.entries(map)) assert.ok(GLYPHS[g], `${k} → ${g}`);
  // The glances of the built-in widgets that Facet draws (a sample of them).
  for (const e of ["📅", "⚽", "📰", "✅", "💼", "🎮", "⏳", "🔒", "🐞", "💳"]) assert.ok(EMOJI_GLYPH[e], e);
});

test("facet: a glance's arguments: its emoji drawn in the page's skin, or left as they came", async () => {
  // No page here: as they came.
  const args = { text: "42", emoji: "⚽" };
  assert.deepEqual(await glanceArgs(args, null), args);
  assert.deepEqual(await glanceArgs({ text: "1", emoji: "🛵" }), { text: "1", emoji: "🛵" });
});
