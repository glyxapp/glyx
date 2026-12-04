// node --test test/shell/skin-css.test.mjs
// A package skin's CSS in the main window (themes/index.js addUserSkins, ensureSkinCss): fetched
// again after the skins are listed again, as when the package is updated, and taken away with it.
import test from "node:test";
import assert from "node:assert/strict";
import { addUserSkins, ensureSkinCss } from "../../src/themes/index.js";

// Just the document the two need: <style>s in the head, found by data-skin-css as main.js does.
const head = [];
globalThis.document = {
  head: { append: (el) => head.push(el) },
  createElement: () => {
    const el = { dataset: {}, textContent: "", remove: () => head.splice(head.indexOf(el), 1) };
    return el;
  },
};
const shown = (id) => head.find((s) => s.dataset.skinCss === id);

test("a package skin's CSS is fetched again after an update, and goes with the package", async () => {
  const skin = { id: "cleon.dusk/dusk", plugin: "cleon.dusk", schemes: ["dark"] };
  let css = "v1";
  let calls = 0;
  const invoke = async (cmd, { skin: id }) => {
    assert.equal(cmd, "theme_css");
    assert.equal(id, skin.id);
    calls++;
    return css;
  };
  addUserSkins([skin]);
  assert.equal(await ensureSkinCss(skin.id, invoke), true);
  assert.equal(shown(skin.id).textContent, "v1");
  // Asked again while the skins stay listed: no new fetch.
  await ensureSkinCss(skin.id, invoke);
  assert.equal(calls, 1);

  // A reload with the same CSS: the style is kept, nothing to apply again.
  addUserSkins([skin]);
  assert.equal(shown(skin.id), undefined, "applyTheme is to ask again");
  assert.equal(head.length, 1, "the old CSS stays until the new one is in");
  assert.equal(await ensureSkinCss(skin.id, invoke), false);
  assert.equal(shown(skin.id).textContent, "v1");

  // The package was updated: its new CSS replaces the old.
  css = "v2";
  addUserSkins([skin]);
  assert.equal(await ensureSkinCss(skin.id, invoke), true);
  assert.equal(head.length, 1);
  assert.equal(shown(skin.id).textContent, "v2");

  // The package was removed: its CSS goes too.
  addUserSkins([]);
  assert.equal(head.length, 0);
});
