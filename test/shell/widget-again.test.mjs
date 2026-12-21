// node --test test/shell/widget-again.test.mjs
// A widget on more than one page (docs/profiles.md §6.3): `use: <id>` places a widget of another
// page again, with a place of its own. Its id is the widget's; removing the widget moves it to
// the first place it is shown again, so what it stored stays; Add widget lists the widgets of
// the other pages, and Edit layout writes back only the place of one placed again.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();

/** glyx.yml on the fake host, at a revision each write moves on. */
const file = { rev: 1, config: {}, widgetIds: [], plugins: {} };
const applied = [];
globalThis.window = { __TAURI__: { event: { listen: async () => () => {} }, core: { invoke: async (cmd, args) => {
  if (cmd === "settings_head") return JSON.parse(JSON.stringify(file));
  if (cmd !== "settings_apply") throw new Error(`unexpected ${cmd}`);
  applied.push(args.ops);
  file.rev++;
} } } };

const { ownerOf, usesOf, removeWidget, removePage, blockedPath } = await import("../../src/config.js");
const { assignIds, dressUses, ownPlaces } = await import("../../src/layout-edit.js");
const { placeable, placeAgain, cardOn } = await import("../../src/widget-again.js");
const ENV = { invoke: (c, a) => window.__TAURI__.core.invoke(c, a), notify: () => {} };

const PAGES = [
  { name: "Work", profile: "p-o", widgets: [{ plugin: "glyx.notes", id: "notes-1", x: 0, y: 0, cols: 8, rows: 6, config: { a: 1 } }, { plugin: "glyx.clock", stack: "s" }] },
  { name: "Home", profile: "p-h", widgets: [{ use: "notes-1", x: 12, cols: 6 }, { plugin: "glyx.clock", hidden: true }] },
  { name: "Media", profile: "p-h", widgets: [{ use: "notes-1", y: 3 }] },
];
const head = () => {
  const config = { profiles: [{ id: "p-o", name: "Office", device: "OFFICE-PC" }, { id: "p-h", name: "Home", device: "HOME-PC" }], pages: structuredClone(PAGES) };
  return { rev: 1, config, widgetIds: [["notes-1", "clock-1"], ["notes-1", "clock-2"], ["notes-1"]], plugins: { "glyx.notes": { name: "Notes" }, "glyx.clock": { name: "Clock" } } };
};

test("a widget placed again has the widget's id, and takes no id from one with none written", () => {
  assert.deepEqual(assignIds([{ widgets: [{ use: "clock-1" }, { plugin: "glyx.clock" }] }]), ["clock-1", "clock-1"]);
  const s = head();
  assert.equal(ownerOf(s, "notes-1").base, "/pages/0/widgets/0");
  assert.deepEqual(usesOf(s, "notes-1").map((u) => u.base), ["/pages/1/widgets/0", "/pages/2/widgets/0"]);
});

test("removing a widget shown again moves it to the first place it is shown, with its options and id", () => {
  const s = head();
  const { ops, moved } = removeWidget(s, "notes-1", ownerOf(s, "notes-1"));
  assert.equal(moved.pi, 1);
  assert.deepEqual(ops, [
    { op: "set", path: "/pages/1/widgets/0", value: { plugin: "glyx.notes", id: "notes-1", x: 12, cols: 6, config: { a: 1 } } },
    { op: "remove", path: "/pages/0/widgets/0" },
  ]);
  // A page deleted: its widgets shown again elsewhere move there first.
  assert.deepEqual(removePage(s, 0), [
    { op: "set", path: "/pages/1/widgets/0", value: { plugin: "glyx.notes", id: "notes-1", x: 12, cols: 6, config: { a: 1 } } },
    { op: "remove", path: "/pages/0" },
  ]);
  assert.deepEqual(removePage(s, 2), [{ op: "remove", path: "/pages/2" }]);
  // Diagnostics' Remove of a widget that needs setup is of the widget, not a place it is shown again.
  assert.equal(blockedPath(s, "notes-1"), "/pages/0/widgets/0");
  // One shown nowhere else just goes.
  assert.deepEqual(removeWidget(s, "clock-1", ownerOf(s, "clock-1")).ops, [{ op: "remove", path: "/pages/0/widgets/1" }]);
});

test("the drawer of a card placed again: its place is its own, moved to another page alone", () => {
  const s = head();
  const at = ownerOf(s, "notes-1");
  const card = cardOn(s, "notes-1", at, 1);
  assert.equal(card.spot.base, "/pages/1/widgets/0");
  assert.deepEqual(card.elsewhere, ["Work", "Media"]);
  assert.deepEqual(card.again.moveTo(0, s.config.pages[0]), [{ op: "move", from: "/pages/1/widgets/0", path: "/pages/0/widgets/-" }]);
  assert.deepEqual(cardOn(s, "notes-1", at, 2).again.moveTo(0, s.config.pages[0])[0], { op: "remove", path: "/pages/2/widgets/0/y" });
  // On its own page the drawer is the widget's.
  assert.equal(cardOn(s, "notes-1", at, 0).again, null);
});

test("Add widget offers the widgets of the other pages, not turned off, not here already, with their profile", () => {
  const s = head();
  assert.deepEqual(placeable(s, 2, "HOME-PC"), [{ id: "clock-1", name: "Clock", plugin: "glyx.clock", page: "OFFICE-PC · Office › Work" }]);
  // With one profile, just the page.
  delete s.config.profiles;
  assert.deepEqual(placeable(s, 1).map((x) => [x.id, x.page]), [["clock-1", "Work"]]);
});

test("showing a widget again writes `use` with its size, and its id first when it has none", async () => {
  Object.assign(file, head());
  file.config.pages[0].widgets[1].cols = 6;
  applied.length = 0;
  assert.equal(await placeAgain(ENV, "clock-1", 2), true);
  assert.deepEqual(applied[0], [
    { op: "set", path: "/pages/0/widgets/1/id", value: "clock-1" },
    { op: "insert", path: "/pages/2/widgets/-", value: { use: "clock-1", cols: 6 } },
  ]);
});

test("Edit layout: one placed again looks like its widget while edited and is written back as its place", () => {
  const pages = structuredClone(PAGES);
  const flat = pages.flatMap((p) => p.widgets);
  assignIds(pages).forEach((id, i) => (flat[i].__id = id));
  const owners = dressUses(pages);
  assert.equal(pages[1].widgets[0].plugin, "glyx.notes");
  assert.deepEqual(pages[1].widgets[0].config, { a: 1 });
  // Untouched, it is written as it was.
  const same = structuredClone(pages);
  ownPlaces(same, owners);
  assert.deepEqual(same[1].widgets[0], { use: "notes-1", x: 12, cols: 6, __id: "notes-1" });
  // The widget removed: its first place shown again becomes it; the others still show it.
  const out = structuredClone(pages);
  out[0].widgets.shift();
  ownPlaces(out, owners);
  assert.deepEqual(out[1].widgets[0], { plugin: "glyx.notes", id: "notes-1", x: 12, cols: 6, config: { a: 1 }, __id: "notes-1" });
  assert.deepEqual(out[2].widgets[0], { use: "notes-1", y: 3, __id: "notes-1" });
});
