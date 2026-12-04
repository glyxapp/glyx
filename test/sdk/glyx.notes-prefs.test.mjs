// node --test test/sdk/glyx.notes-prefs.test.mjs
// Notes' options (plugins/glyx.notes/store.js setPrefs), written by two pages at the same moment:
// the card names the note the screen opens (last) while the screen keeps its own choices (the
// sidebar, the zoom). store.js runs alone in a bare VM for each page, its `prefs` a handle on one
// state of a fake host (test/support/shared-state.mjs), and neither page has heard of the other's
// write when it makes its own.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { sharedState } from "../support/shared-state.mjs";

const STORE = readFileSync(new URL("../../plugins/glyx.notes/store.js", import.meta.url), "utf8");
const settled = () => new Promise((r) => setTimeout(r, 0));

/** A page's Store, with `prefs` as its options handle; `logs` is what it sent to the host's log. */
function page(prefs) {
  const logs = [];
  const win = {
    console, Intl, Date, Promise, setTimeout, clearTimeout,
    addEventListener() {}, document: { addEventListener() {}, visibilityState: "visible" }, parent: {},
    host: { locale: "en", timeZone: "UTC", log: (...a) => logs.push(a) },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(STORE, win, { filename: "store.js" });
  const store = vm.runInContext("Store", win);
  store.bind({ prefs });
  return { store, logs };
}

test("Notes options: a field set by the card and one set by the screen at the same moment are both kept", async () => {
  const shared = sharedState({ last: "a", preview: false, zoom: 3 });
  const card = page(shared.handle());
  const screen = page(shared.handle());
  card.store.setPrefs({ last: "b" });
  screen.store.setPrefs({ side: false });
  await settled();
  assert.deepEqual(shared.value, { last: "b", preview: false, zoom: 3, side: false });
  // Only the fields given went to the host, never the page's copy of the rest.
  assert.deepEqual(shared.writes, [["patch", { last: "b" }], ["patch", { side: false }]]);
  // Each page shows its own change.
  assert.equal(card.store.prefs().last, "b");
  assert.equal(screen.store.prefs().side, false);
});

test("Notes options: a write the host refused changes nothing, is not thrown, and goes to the log", async () => {
  const shared = sharedState({ last: "a", preview: false });
  const { store, logs } = page(shared.handle());
  shared.refuse = "QUOTA_EXCEEDED";
  await store.setPrefs({ last: "b" });
  assert.deepEqual(shared.value, { last: "a", preview: false });
  assert.deepEqual(logs, [["warn", "notes options not saved", "QUOTA_EXCEEDED"]]);
  // Before the options are open there is nothing to write to, and nothing is thrown.
  const closed = page(null);
  assert.equal(closed.store.setPrefs({ last: "b" }), undefined);
});
