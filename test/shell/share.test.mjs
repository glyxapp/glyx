// node --test test/shell/share.test.mjs
// What widgets and mini apps share with an assistant (src/share.js, docs/extension-kinds.md §4.5):
// the caps, the glance never over an own share, full texts only from an app that may share them,
// and only what the user allowed in Settings › Companion; the apps' own instances that run for it.
import test from "node:test";
import assert from "node:assert/strict";
import { shareStore, capTexts, sharedApps, LINES, LINE_CHARS, TEXTS, TEXT_CHARS, ALL_CHARS } from "../../src/share.js";
import { headlessWanted } from "../../src/headless.js";

const notesApp = (extra = {}) => ({ id: "@app:glyx.notes", plugin: "glyx.notes", title: "Notes", own: true, app: { src: "x" }, src: "http://plugin.localhost/glyx.notes/index.html", share: true, shareText: true, ...extra });
const layoutOf = (shareWith, extra = {}) => ({
  pages: [{ name: "Home", widgets: [{ id: "todo-1", plugin: "glyx.todo", title: "To-do", share: true }, { id: "notes-1", plugin: "glyx.notes", title: "Notes", share: false }] }],
  apps: [notesApp()],
  companion: { plugin: "glyx.assistant", share: true, shareWith },
  ...extra,
});

test("lines: at most 5 of 160 characters, text only; a glance never replaces an own share", () => {
  const s = shareStore(() => 7);
  s.set("todo-1", ["a".repeat(200), "", 2, "c", "d", "e", "f"], true);
  assert.deepEqual(s.get("todo-1"), { lines: ["a".repeat(LINE_CHARS), "2", "c", "d"], at: 7, own: true });
  assert.equal(LINES, 5);
  s.set("todo-1", ["3 overdue"], false);
  assert.deepEqual(s.get("todo-1").lines, ["a".repeat(LINE_CHARS), "2", "c", "d"], "the glance does not replace host.share");
  s.set("clock-1", ["09:00"], false);
  s.set("clock-1", ["09:01"], false);
  assert.deepEqual(s.get("clock-1").lines, ["09:01"]);
  s.set("clock-1", "not a list", true);
  assert.deepEqual(s.get("clock-1").lines, ["09:01"], "no list, no change");
  // A glance brings no texts.
  s.set("x", ["y"], false, [{ title: "t", text: "secret" }]);
  assert.equal(s.get("x").texts, undefined);
});

test("texts: at most 10, each at most 8000 characters, 24000 in all, cut in order; empty ones left out", () => {
  assert.equal(capTexts(null), null);
  assert.equal(capTexts("x"), null);
  assert.deepEqual(capTexts([]), []);
  const big = Array.from({ length: 12 }, (_, i) => ({ title: `  Note\n${i}  `, text: String(i % 10).repeat(9000) }));
  const out = capTexts(big);
  assert.deepEqual(out.map((x) => x.text.length), [TEXT_CHARS, TEXT_CHARS, ALL_CHARS - 2 * TEXT_CHARS]);
  assert.equal(out[0].title, "Note 0");
  assert.equal(out.reduce((n, x) => n + x.text.length, 0), ALL_CHARS);
  const many = capTexts(Array.from({ length: 12 }, (_, i) => ({ title: `n${i}`, text: `text ${i}` })));
  assert.equal(many.length, TEXTS);
  assert.deepEqual(many.map((x) => x.title), ["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9"]);
  assert.deepEqual(capTexts([{ title: "a", text: "  " }, { text: 5 }, null]), [{ title: "", text: "5" }]);
  assert.equal(capTexts([{ title: "x".repeat(300), text: "y" }])[0].title.length, 120);
});

test("the companion gets only what the user allowed: pages, then the apps' own instances with page null", () => {
  const s = shareStore(() => 5);
  s.set("todo-1", ["3 tasks due"], true);
  s.set("@app:glyx.notes", ["2 notes"], true, [{ title: "Plan", text: "Call Nam" }, { title: "Ideas", text: "x" }]);
  assert.deepEqual(s.list(layoutOf([])), [], "off until turned on");
  assert.deepEqual(s.list(layoutOf(["todo-1"])), [{ widget: "todo-1", name: "To-do", page: "Home", lines: ["3 tasks due"], at: 5 }]);
  assert.deepEqual(s.list(layoutOf(["todo-1", "@app:glyx.notes"])), [
    { widget: "todo-1", name: "To-do", page: "Home", lines: ["3 tasks due"], at: 5 },
    { widget: "@app:glyx.notes", name: "Notes", page: null, app: true, lines: ["2 notes"], at: 5, texts: [{ title: "Plan", text: "Call Nam" }, { title: "Ideas", text: "x" }] },
  ]);
  // An app that may not share texts gives its lines only; one whose layout says no share, nothing.
  assert.deepEqual(s.list(layoutOf(["@app:glyx.notes"], { apps: [notesApp({ shareText: false })] }))[0].texts, undefined);
  assert.deepEqual(s.list(layoutOf(["@app:glyx.notes"], { apps: [notesApp({ share: false })] })), []);
  // Gone from the layout (uninstalled): not listed.
  assert.deepEqual(s.list(layoutOf(["@app:glyx.notes"], { apps: [] })), []);
  // Unmarked everything: an empty share replaces the texts.
  s.set("@app:glyx.notes", [], true, []);
  assert.deepEqual(s.list(layoutOf(["@app:glyx.notes"]))[0].texts, []);
  s.drop("@app:glyx.notes");
  assert.deepEqual(s.list(layoutOf(["@app:glyx.notes"])), []);
  assert.deepEqual(s.list(null), []);
});

test("an app the companion may read runs in a hidden frame while so; none without the permission", () => {
  assert.deepEqual(sharedApps(layoutOf(["todo-1", "@app:glyx.notes"])), ["@app:glyx.notes"]);
  assert.deepEqual(sharedApps(layoutOf(["@app:glyx.notes"], { companion: { share: false, shareWith: [] } })), []);
  assert.deepEqual(sharedApps(layoutOf(["@app:glyx.notes"], { companion: { share: true, error: "Needs setup", shareWith: ["@app:glyx.notes"] } })), []);
  assert.deepEqual(sharedApps({}), []);
  assert.deepEqual(sharedApps(null), []);
  // So it is first among the hidden frames, with no card of Notes on any page.
  const layout = { ...layoutOf(["@app:glyx.notes"]), routed: [] };
  assert.deepEqual(headlessWanted(layout, 0, [], sharedApps(layout)).map((w) => w.id), ["@app:glyx.notes"]);
  assert.deepEqual(headlessWanted({ ...layout, companion: { share: true, shareWith: [] } }, 0, [], sharedApps({ ...layout, companion: { share: true, shareWith: [] } })), []);
});

const calendarApp = (extra = {}) => ({ id: "@app:glyx.calendar", plugin: "glyx.calendar", title: "Lịch âm", own: true, app: { src: "x" }, src: "x", share: true, shareText: false, ...extra });

test("a hidden frame: host.share as allowed; the glance of an app's own instance that shares no texts (Lịch âm), listed", () => {
  const s = shareStore(() => 3);
  const layout = layoutOf(["@app:glyx.calendar", "@app:glyx.notes"], { apps: [notesApp(), calendarApp()] });
  // Lịch âm never calls host.share: its glance is its summary, and its row in Settings works.
  s.fromFrame("@app:glyx.calendar", calendarApp(), { type: "glance", text: "Rằm tháng Mười · in 3 days" });
  assert.deepEqual(s.list(layout), [{ widget: "@app:glyx.calendar", name: "Lịch âm", page: null, app: true, lines: ["Rằm tháng Mười · in 3 days"], at: 3 }]);
  s.fromFrame("@app:glyx.calendar", calendarApp(), { type: "glance", text: "" });
  assert.deepEqual(s.get("@app:glyx.calendar").lines, ["Rằm tháng Mười · in 3 days"], "an empty glance changes nothing");
  // Notes' glance names a note the user may not have marked: never kept; only its host.share is.
  s.fromFrame("@app:glyx.notes", notesApp(), { type: "glance", text: "3 Bank PINs" });
  assert.equal(s.get("@app:glyx.notes"), null);
  s.fromFrame("@app:glyx.notes", notesApp(), { type: "share", lines: ["1 note"], texts: [{ title: "Plan", text: "Call Nam" }] });
  assert.deepEqual(s.get("@app:glyx.notes").texts, [{ title: "Plan", text: "Call Nam" }]);
  // A widget off its page (no own instance) keeps its glance to itself; one with no share, all of it.
  s.fromFrame("todo-1", { id: "todo-1", share: true }, { type: "glance", text: "3 due" });
  assert.equal(s.get("todo-1"), null);
  s.fromFrame("todo-1", { id: "todo-1", share: true }, { type: "share", lines: ["3 due"], texts: [{ title: "x", text: "y" }] });
  assert.deepEqual(s.get("todo-1"), { lines: ["3 due"], at: 3, own: true });
  s.fromFrame("vocab-1", { id: "vocab-1", share: false, own: true }, { type: "share", lines: ["12 words"] });
  s.fromFrame("vocab-1", { id: "vocab-1", share: false, own: true }, { type: "glance", text: "12 words" });
  assert.equal(s.get("vocab-1"), null);
  s.fromFrame("x", null, { type: "share", lines: ["a"] });
  assert.equal(s.get("x"), null);
});

test("an app turned off, then on again: nothing it shared before is handed on until its frame shares anew", () => {
  const s = shareStore(() => 9);
  const on = layoutOf(["@app:glyx.notes"]);
  s.fromFrame("@app:glyx.notes", notesApp(), { type: "share", lines: ["2 notes"], texts: [{ title: "Plan", text: "Call Nam" }, { title: "Diary", text: "private" }] });
  assert.equal(s.list(on)[0].texts.length, 2);
  // Off: its hidden frame goes (main.js dropHeadless drops its share), so an unmark made in the
  // Notes window meanwhile is never heard; on again, the old texts must not come back.
  const off = layoutOf([]);
  assert.deepEqual(sharedApps(off), []);
  s.drop("@app:glyx.notes");
  assert.deepEqual(sharedApps(on), ["@app:glyx.notes"]);
  assert.deepEqual(s.list(on), [], "nothing until the new frame shares");
  s.fromFrame("@app:glyx.notes", notesApp(), { type: "share", lines: ["1 note"], texts: [{ title: "Plan", text: "Call Nam" }] });
  assert.deepEqual(s.list(on)[0].texts, [{ title: "Plan", text: "Call Nam" }]);
});

test("main.js: a hidden frame's share and glance go to the store; an app's own frame that goes drops its share", async () => {
  const { readFileSync } = await import("node:fs");
  const main = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8");
  const body = (name) => main.slice(main.indexOf(`function ${name}(`), main.indexOf("\n}\n", main.indexOf(`function ${name}(`)));
  assert.match(body("headlessMessage"), /case "share":[^\n]*\n\s*case "glance":[^\n]*\n\s*companion\.fromFrame\(hw\.id, hw\.cfg, m\);/);
  assert.match(body("dropHeadless"), /if \(hw\.cfg\.own\) companion\.drop\(hw\.id\);/);
});
