// node --test test/shell/context-menu.test.mjs
// What a right-click in the main window is for (context-menu.js menuTarget): the webview's own
// editing menu where text is typed or selected, a widget's menu on its card, the page's on the
// dashboard's free space and the title bar, nothing on a button, a menu or a dialog.
import test from "node:test";
import assert from "node:assert";
import { menuTarget, EDITABLE } from "../../src/context-menu.js";

/** An element whose closest(sel) is itself for the selectors in `matches`. */
const el = (...matches) => ({ closest: (sel) => (matches.includes(sel) ? {} : null) });

test("where text is typed or selected, the webview's own menu", () => {
  assert.equal(menuTarget(el(EDITABLE)), "native");
  assert.equal(menuTarget(el("#dash .widget[data-id]"), true), "native");
});

test("a widget's card, its title row and its buttons too, gets the widget's menu", () => {
  assert.equal(menuTarget(el("#dash .widget[data-id]", "button, a, [role=button], [role=tab], [role=menuitem]", "#dash, .titlebar")), "card");
});

test("the dashboard's free space and the title bar get the page's menu; a button there nothing", () => {
  assert.equal(menuTarget(el("#dash, .titlebar")), "page");
  assert.equal(menuTarget(el("#dash, .titlebar", "button, a, [role=button], [role=tab], [role=menuitem]")), "none");
});

test("a menu, a dialog, anything else: nothing", () => {
  assert.equal(menuTarget(el(".act-menu", "#dash, .titlebar")), "none");
  assert.equal(menuTarget(el()), "none");
  assert.equal(menuTarget(null), "none");
});

test("one menu is open at a time, whichever module drew it, and a closed menu leaves no listener", async () => {
  const { holdMenu, closeMenu } = await import("../../src/context-menu.js");
  // The window's listeners, as addEventListener keeps them.
  const listeners = [];
  globalThis.addEventListener = (type, f) => listeners.push([type, f]);
  globalThis.removeEventListener = (type, f) => {
    const i = listeners.findIndex(([t, g]) => t === type && g === f);
    if (i >= 0) listeners.splice(i, 1);
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const menu = (name) => ({ name, contains: () => false });
  const closed = [];
  // Opened and closed before its listeners were set: none are ever set.
  const a = holdMenu(menu("a"), () => closed.push("a"));
  a();
  await tick();
  assert.equal(listeners.length, 0);
  // A second menu (an item's over a widget's ⋯) closes the first, which takes its listeners away.
  holdMenu(menu("b"), () => closed.push("b"));
  await tick();
  assert.equal(listeners.length, 3, "pointerdown, keydown and blur");
  holdMenu(menu("c"), () => closed.push("c"));
  await tick();
  assert.deepEqual(closed, ["a", "b"]);
  assert.equal(listeners.length, 3, "only the open menu's");
  // A click away closes it, once.
  listeners.find(([t]) => t === "pointerdown")[1]({ type: "pointerdown", target: {} });
  assert.deepEqual(closed, ["a", "b", "c"]);
  assert.equal(listeners.length, 0);
  closeMenu();
  assert.deepEqual(closed, ["a", "b", "c"]);
  // Esc closes it too; a key that is not Esc does not.
  holdMenu(menu("d"), () => closed.push("d"));
  await tick();
  const key = listeners.find(([t]) => t === "keydown")[1];
  key({ type: "keydown", key: "a" });
  assert.equal(closed.at(-1), "c");
  // The Esc that closes it goes no further: what is under the menu (Focus, a panel, the
  // assistant's drawer) does not close on the same key.
  const stopped = [];
  key({ type: "keydown", key: "Escape", preventDefault: () => stopped.push("default"), stopPropagation: () => stopped.push("on") });
  assert.equal(closed.at(-1), "d");
  assert.deepEqual(stopped, ["default", "on"]);
  assert.equal(listeners.length, 0);
  // Esc at once, before the next turn (a busy page handles keys ahead of timers): it closes the
  // menu all the same, and the listeners of the next turn are never set.
  holdMenu(menu("e"), () => closed.push("e"));
  assert.deepEqual(listeners.map(([t]) => t), ["keydown"], "Esc is heard from the first moment");
  listeners[0][1]({ type: "keydown", key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(closed.at(-1), "e");
  await tick();
  assert.equal(listeners.length, 0);
  // The widget's ⋯ menu, an item's and a tab's (through popMenu, pop-menu.test.mjs) and the
  // pet's all go through it.
  const { readFileSync } = await import("node:fs");
  for (const p of ["actions.js", "item-menu.js", "tab-menu.js", "pet.js"]) {
    const src = readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");
    assert.match(src, /holdMenu\(box, |popMenu\(items, /, p);
    assert.doesNotMatch(src, /addEventListener\("pointerdown", (away|function away)/, p);
  }
});
