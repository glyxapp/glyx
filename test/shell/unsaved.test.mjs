// node --test test/shell/unsaved.test.mjs
// The bar that says widget data is not on the disk yet (unsaved.js): shown while the host says a
// save fails (`glyx:unsaved` with why), gone when it says it is saved.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
const { watchUnsaved, unsavedText } = await import("../../src/unsaved.js");

test("the bar shows while a save fails, says why, and goes when the data is saved", () => {
  const banner = el("div", { id: "banner" });
  const dataBar = el("div", { id: "dataBar" });
  const dash = el("main", { id: "dash" });
  document.body.append(banner, dataBar, dash);
  let heard = null;
  const listen = (name, fn) => {
    assert.equal(name, "glyx:unsaved");
    heard = fn;
    return Promise.resolve(() => {});
  };
  watchUnsaved(listen, document);
  assert.equal(document.getElementById("unsavedBar"), null, "nothing until the host says so");

  const why = "D:\\Glyx\\data\\glyx.todo\\s_07.json: The process cannot access the file";
  heard({ payload: { why } });
  const bar = document.getElementById("unsavedBar");
  assert.equal(bar.hidden, false);
  assert.equal(bar.textContent, unsavedText(why));
  assert.match(bar.textContent, /not saved to the disk yet/);
  assert.equal(bar.getAttribute("role"), "alert");
  // Under the title bar's other bars, above the dashboard.
  assert.deepEqual(document.body.children.map((n) => n.id), ["banner", "dataBar", "unsavedBar", "dash"]);

  // Told again while it lasts: the same bar, with what the host says now.
  heard({ payload: { why: "disk full" } });
  assert.equal(document.body.children.filter((n) => n.id === "unsavedBar").length, 1);
  assert.match(bar.textContent, /disk full$/);

  // Saved: gone. Failing again later: back.
  heard({ payload: { why: null } });
  assert.equal(bar.hidden, true);
  heard({ payload: { why: "disk full" } });
  assert.equal(bar.hidden, false);
  // A payload that says nothing of it is "saved".
  heard({});
  assert.equal(bar.hidden, true);
});
