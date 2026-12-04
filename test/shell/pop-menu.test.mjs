// node --test test/shell/pop-menu.test.mjs
// The one popup menu of the main window (context-menu.js popMenu): where it goes, the row in
// focus, its keys, how it closes and where the focus goes back; and the four menus drawn with it
// (a widget's ⋯ and right-click, the page's, an item's, a tab's).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeDom } from "../support/dom.mjs";

// Every menu measures 200 × 120 here, whatever its rows.
const dom = fakeDom({ width: 800, height: 600, layout: (n) => (n.classList.contains("act-menu") ? { width: 200, height: 120 } : null) });
dom.install();
const { document, window, el } = dom;
const { popMenu, menuItem, menuPlace, showMenu, closeMenu } = await import("../../src/context-menu.js");
const { openItemMenu } = await import("../../src/item-menu.js");
const tick = () => new Promise((r) => setTimeout(r, 0));
const menus = () => document.body.querySelectorAll(".act-menu");
const placeOf = (m) => [parseFloat(m.style.left), parseFloat(m.style.top)];

test("menuPlace: at a point, above it when there is no room below, never out of the window", () => {
  const [size, win] = [[200, 120], [800, 600]];
  assert.deepEqual(menuPlace(size, win, { at: { x: 100, y: 50 } }), { left: 100, top: 50 });
  assert.deepEqual(menuPlace(size, win, { at: { x: 790, y: 50 } }), { left: 592, top: 50 });
  assert.deepEqual(menuPlace(size, win, { at: { x: -30, y: 50 } }), { left: 8, top: 50 });
  assert.deepEqual(menuPlace(size, win, { at: { x: 100, y: 500 } }), { left: 100, top: 380 });
  assert.deepEqual(menuPlace(size, win, { at: { x: 100, y: 60, }, align: "right" }), { left: 8, top: 60 });
  assert.deepEqual(menuPlace(size, win, { at: { x: 500, y: 60 }, align: "right" }), { left: 300, top: 60 });
  // No room above either: at the top edge, not above it.
  assert.deepEqual(menuPlace([200, 500], [800, 300], { at: { x: 0, y: 200 } }), { left: 8, top: 8 });
});

test("menuPlace: under its anchor, above it when there is no room; or under it with the room left", () => {
  const [size, win] = [[200, 120], [800, 600]];
  const box = (left, top) => ({ left, top, right: left + 60, bottom: top + 24 });
  assert.deepEqual(menuPlace(size, win, { box: box(300, 40) }), { left: 300, top: 68 });
  assert.deepEqual(menuPlace(size, win, { box: box(300, 40), align: "right" }), { left: 160, top: 68 });
  assert.deepEqual(menuPlace(size, win, { box: box(300, 500) }), { left: 300, top: 376 });
  // A tab's menu: always under the tab, scrolling in what is left of the window.
  assert.deepEqual(menuPlace(size, win, { box: box(700, 500), flip: false }), { left: 592, top: 528, maxHeight: 64 });
});

test("popMenu: in the window, its first row in focus, arrows move, a row closes it and runs", () => {
  const owner = el("button");
  document.body.append(owner);
  const ran = [];
  const close = popMenu([menuItem("One", () => ran.push(1)), el("div", { class: "am-sep" }), menuItem("Two", () => ran.push(2), { role: "menuitemradio", "aria-checked": "true" })],
    { at: { x: 790, y: 590 }, returnTo: owner, cls: "mine" });
  const [menu] = menus();
  assert.equal(menus().length, 1);
  assert.equal(menu.getAttribute("role"), "menu");
  assert.ok(menu.classList.contains("mine"));
  assert.deepEqual(placeOf(menu), [592, 470]);
  const [one, two] = menu.querySelectorAll("button");
  assert.equal(document.activeElement, one);
  menu.fire("keydown", { key: "ArrowDown" });
  assert.equal(document.activeElement, two, "menuKeys");
  menu.fire("keydown", { key: "ArrowDown" });
  assert.equal(document.activeElement, one, "round from the last to the first");
  two.click();
  assert.deepEqual(ran, [2]);
  assert.equal(menus().length, 0);
  assert.equal(document.activeElement, owner, "the focus was in the menu: back to its owner");
  close();
  assert.deepEqual(ran, [2], "closed twice is closed once");
  owner.remove();
});

test("popMenu: the row asked for is in focus; Esc and a click away close it, the window's listeners go", async () => {
  const owner = el("button");
  document.body.append(owner);
  let closed = 0;
  popMenu([menuItem("One", () => {}), menuItem("Two", () => {}, { role: "menuitemradio", "aria-checked": "true" })], { anchor: owner, first: "[aria-checked=true]", returnTo: () => owner, onClose: () => closed++ });
  assert.equal(document.activeElement.textContent, "Two");
  await tick();
  assert.deepEqual(window.own.map(([t]) => t).sort(), ["blur", "keydown", "pointerdown"]);
  window.fire("keydown", { key: "Escape" });
  assert.equal(menus().length, 0);
  assert.equal(closed, 1);
  assert.equal(document.activeElement, owner);
  assert.equal(window.own.length, 0);
  // A click elsewhere: closed, and the focus stays where the click put it.
  const other = el("input");
  document.body.append(other);
  popMenu([menuItem("One", () => {})], { at: { x: 0, y: 0 }, returnTo: owner });
  await tick();
  other.focus();
  window.fire("pointerdown", { target: other });
  assert.equal(menus().length, 0);
  assert.equal(document.activeElement, other);
  owner.remove();
  other.remove();
});

test("one menu at a time: a second one closes the first, whichever drew it", () => {
  const frame = el("iframe", { box: { left: 100, top: 100, width: 300, height: 200 } });
  document.body.append(frame);
  showMenu([["Add widget…", () => {}], null, ["Settings", () => {}]], 10, 10, null);
  assert.equal(menus().length, 1);
  openItemMenu({ cfg: { itemActions: { done: { label: { en: "Done" } } } } }, { item: { id: 1 }, x: 20, y: 30, url: "https://example.com" }, frame, { send() {}, open() {}, copy() {} });
  assert.equal(menus().length, 1, "the page's menu went when the item's opened");
  const menu = menus()[0];
  assert.deepEqual(placeOf(menu), [120, 130], "at the item's point in its frame");
  assert.deepEqual(menu.querySelectorAll("button").map((b) => b.textContent), ["Done", "Open", "Copy link"]);
  assert.equal(menu.querySelectorAll(".am-sep").length, 1);
  // Esc from the keyboard: back to the widget's page.
  closeMenu();
  assert.equal(document.activeElement, frame);
  assert.equal(menus().length, 0);
  frame.remove();
});

test("showMenu marks an owner that has a popup as expanded while its menu is open", () => {
  const dots = el("button", { "aria-haspopup": "menu" });
  document.body.append(dots);
  showMenu([["Open", () => {}, true], ["Remove", () => {}, "danger"]], 400, 300, dots, { rightAlign: true, cls: "lnv-menu" });
  const menu = menus()[0];
  assert.equal(dots.getAttribute("aria-expanded"), "true");
  assert.deepEqual(placeOf(menu), [200, 300], "its right edge at x");
  assert.deepEqual(menu.querySelectorAll("button").map((b) => b.className), ["am-item main", "am-item danger"]);
  closeMenu();
  assert.equal(dots.getAttribute("aria-expanded"), null);
  dots.remove();
});

test("a widget's ⋯ menu, an item's, a tab's and the page's are all popMenu's; none keeps listeners of its own", () => {
  for (const p of ["actions.js", "item-menu.js", "tab-menu.js", "context-menu.js"]) {
    const src = readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");
    assert.match(src, /popMenu\(items, /, p);
    if (p === "context-menu.js") continue;
    assert.doesNotMatch(src, /addEventListener\("(pointerdown|keydown|blur)"|menuKeys\(|menu\.offset|document\.body\.append/, `${p} draws and places no menu itself`);
  }
});
