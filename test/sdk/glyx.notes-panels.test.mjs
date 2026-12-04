// node --test test/sdk/glyx.notes-panels.test.mjs
// The Notes 0.3 screen around its editor, in the tests' DOM (glyx.notes.page.mjs; no layout, so
// the editor is its plain textarea): the toolbar's commands go through the same writer as the
// keys (saved a moment later, one undo step each), the notes bar closes and comes back, the info
// panel fills itself in, the find bar finds and replaces, and the list's summaries are written
// with each save and filled in for older notes. The coloured layer, the menus' layout and the
// input methods are tried in the harness and by hand.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { plain, settle, NOW, DAY, INDEX, TEXTS, rowIds, noteRows, screen } from "./glyx.notes.page.mjs";

const tb = ($, cmd) => $("sc-tbar").querySelector(`[data-cmd="${cmd}"]`);
/** The caret (or a selection) in the note's field, as a click or a key there puts it: the field heard it. */
const caret = ($, a, b = a) => {
  $("sc-pad").focus();
  $("sc-pad").setSelectionRange(a, b);
  for (const f of $("sc-pad").handlers.keyup || []) f({});
};
/** Fires the screen's `type` listeners with an event that records preventDefault. */
function dispatch(page, type, target, more = {}) {
  const e = { target, prevented: false, preventDefault() { this.prevented = true; }, ...more };
  for (const cb of page.$("screen").handlers[type] || []) cb(e);
  return e;
}

test("Notes toolbar: one table makes the bar, its tooltips name the keys, and the ids the tests know stay", async () => {
  const page = await screen();
  const { $ } = page;
  assert.equal($("sc-tbar").getAttribute("role"), "toolbar");
  assert.equal(tb($, "bold").title, "Bold (Ctrl+B)");
  assert.equal(tb($, "task").title, "Checklist (Ctrl+Shift+9)");
  assert.equal(tb($, "side").id, "sc-back");
  assert.equal(tb($, "read").id, "sc-preview-btn");
  assert.equal(tb($, "pin").id, "sc-pin");
  // One tab stop: the first button; the rest are reached with the arrows.
  assert.deepEqual($("sc-tbar").querySelectorAll(".tb").filter((b) => b.tabIndex === 0).map((b) => b.dataset.cmd), ["side"]);
  // Every button has a width at which it shows; the ⋯ menu repeats those that may be hidden.
  const bar = $("sc-tbar").querySelectorAll(".tb").filter((b) => b.dataset.cmd !== "more");
  assert.ok(bar.every((b) => ["1", "2", "3", "4"].includes(b.dataset.pri)));
  const menu = $("sc-menu").querySelectorAll(".mi").map((m) => m.dataset.cmd);
  for (const b of bar.filter((x) => x.dataset.pri !== "1" && !x.classList.contains("dd"))) assert.ok(menu.includes(b.dataset.cmd), b.dataset.cmd);
  assert.ok(menu.includes("del") && $("sc-del").classList.contains("mi"));
  // Without a way to read the clipboard the menu says Ctrl+V does it.
  assert.ok($("sc-menu").textContent.includes("Paste: Ctrl+V"));
  assert.equal($("sc-pos").textContent, "Ln 2, Col 6");
  page.key("n", { ctrlKey: true });
  assert.equal($("sc-pos").textContent, "Ln 1, Col 1");
  assert.equal($("sc-count").textContent, "0 words · 1 line · 0 characters");
});

test("Notes toolbar: a button edits through the field, saved like a key; a button press keeps the caret, not while composing", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const { $, S } = page;
  const p = $("sc-pad");
  const milk = p.value.indexOf("milk");
  caret($, milk, milk + 4);
  page.fire("click", tb($, "bold"));
  assert.equal(p.value, "# Shopping\n- **milk**\n- [ ] eggs");
  assert.deepEqual([p.selectionStart, p.selectionEnd], [milk + 2, milk + 6]);
  assert.equal(S.writer.dirty, true);
  assert.equal(page.live().at(-1), 500);
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:a").text, "# Shopping\n- **milk**\n- [ ] eggs");
  // The checklist, a heading, an indent and the date: each is the field's own change.
  caret($, 0);
  page.fire("click", tb($, "task"));
  assert.equal(p.value.split("\n")[0], "- [ ] # Shopping");
  page.key("1", { ctrlKey: true, code: "Digit1" });
  assert.equal(p.value.split("\n")[0], "# - [ ] # Shopping");
  page.key("0", { ctrlKey: true, code: "Digit0" });
  assert.equal(p.value.split("\n")[0], "- [ ] # Shopping");
  page.key("]", { ctrlKey: true, code: "BracketRight" });
  assert.equal(p.value.split("\n")[0], "  - [ ] # Shopping");
  page.key("Enter", { ctrlKey: true });
  assert.equal(p.value.split("\n")[0], "  - [x] # Shopping");
  caret($, p.value.length);
  assert.equal(page.key("F5").prevented, true);
  assert.ok(p.value.endsWith("- [ ] eggsNov 10, 2026, 9:00 AM"), p.value);
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:a").text, p.value);
  // Formatting keys belong to the note's field: in the title they do nothing.
  $("sc-title").focus();
  assert.equal(page.key("b", { ctrlKey: true }).prevented, false);
  // A press on a button leaves the focus and the selection in the field…
  assert.equal(dispatch(page, "mousedown", tb($, "italic")).prevented, true);
  // …but not while an input method composes: the field's blur commits its text first.
  dispatch(page, "compositionstart", p);
  assert.equal(dispatch(page, "mousedown", tb($, "italic")).prevented, false);
  dispatch(page, "compositionend", p);
  assert.equal(dispatch(page, "mousedown", tb($, "italic")).prevented, true);
  // A button used while the focus is elsewhere puts the caret back where it was first.
  caret($, 2, 4);
  $("sc-q").focus();
  page.fire("click", tb($, "strike"));
  assert.equal(page.doc.activeElement, p);
  assert.equal(p.value.slice(0, 12), "  ~~-~~ [x] ");
  // Read view: the formatting buttons are disabled.
  page.key("e", { ctrlKey: true });
  assert.equal(tb($, "bold").getAttribute("aria-disabled"), "true");
  assert.equal(tb($, "read").getAttribute("aria-pressed"), "true");
});

test("Notes sidebar: ✕ hides the list (kept in prefs), Ctrl+\\ and ≡ bring it back; narrow, ✕ goes to the note", async () => {
  const page = await screen({ width: 900 });
  const { $ } = page;
  assert.equal($("sc").dataset.side, "on");
  assert.equal($("sc-hide").title, "Hide the list (Ctrl+\\)");
  $("sc-q").focus();
  page.fire("click", $("sc-hide"));
  assert.equal($("sc").dataset.side, "off");
  assert.equal(page.stored.get("prefs").side, false);
  assert.equal(page.doc.activeElement, $("sc-pad"));
  assert.equal($("sc-list").inert, true);
  // The info panel docks in the room the list leaves (at 820 and over).
  assert.equal($("sc").dataset.info, "dock");
  assert.equal(tb($, "side").getAttribute("aria-pressed"), "false");
  page.key("\\", { ctrlKey: true, code: "Backslash" });
  assert.equal($("sc").dataset.side, "on");
  assert.equal(page.stored.get("prefs").side, true);
  assert.equal($("sc").dataset.info, "off");
  page.fire("click", tb($, "side"));
  assert.equal($("sc").dataset.side, "off");
  // Ctrl+Shift+F brings it back to search.
  page.key("f", { ctrlKey: true, shiftKey: true });
  assert.equal($("sc").dataset.side, "on");
  assert.equal(page.doc.activeElement, $("sc-q"));

  const closed = await screen({ width: 900, prefs: { last: null, preview: false, side: false } });
  assert.equal(closed.$("sc").dataset.side, "off");

  const narrow = await screen({ width: 420 });
  assert.equal(narrow.$("sc-hide").title, "Back to the note (Esc)");
  narrow.fire("click", narrow.$("sc-back"));
  assert.equal(narrow.$("sc").dataset.pane, "list");
  narrow.fire("click", narrow.$("sc-hide"));
  assert.equal(narrow.$("sc").dataset.pane, "note");
  assert.equal(narrow.stored.get("prefs").side, undefined);
});

test("Notes info: docked when wide, a sheet when narrow (never remembered); dates, tasks, outline, tags, links", async () => {
  const narrow = await screen({ width: 420 });
  assert.equal(narrow.$("sc").dataset.info, "off");
  narrow.key("i", { altKey: true });
  assert.equal(narrow.$("sc").dataset.info, "sheet");
  assert.equal(narrow.doc.activeElement, narrow.$("sc-iclose"));
  assert.equal(narrow.stored.get("prefs").info, undefined);
  narrow.key("Escape");
  assert.equal(narrow.$("sc").dataset.info, "off");
  assert.equal(narrow.rec.closed, 0);

  const index = { ...INDEX, o: { title: "", head: "Old", at: NOW - 40 * DAY, made: NOW - 40 * DAY, pin: 0, v01: 1 }, n: { title: "", head: "intro", at: NOW - 1000, made: NOW - 2 * DAY, pin: NOW - DAY } };
  const texts = { ...TEXTS, o: "Old\nnote", n: "intro\n# Head\n- [x] done #Work\n- [ ] todo see https://glyx.org/docs\n## Sub" };
  const page = await screen({ width: 1280, index, texts, prefs: { last: "n", preview: false } });
  const { $, S } = page;
  assert.equal($("sc").dataset.info, "dock");
  const info = () => $("sc-ibody").textContent;
  // One line a date (this year's without the year), the full one in its tooltip.
  assert.match(info(), /CreatedNov 8, 09:00 AM2 days ago/);
  assert.equal($("sc-ibody").querySelector(".ir.id").title, "Sun, Nov 8, 2026, 09:00 AM");
  assert.match(info(), /PinnedSince Nov 9/);
  assert.match(info(), /1 of 2 done/);
  assert.match(info(), /Words12/);
  assert.match(info(), /#Work/);
  assert.match(info(), /glyx\.org\/docs↗/);
  // The outline: a click puts the caret at the start of that line.
  const head = $("sc-ibody").querySelector('[data-oline="1"]');
  assert.equal(head.textContent, "Head");
  page.fire("click", head);
  assert.deepEqual([$("sc-pad").selectionStart, $("sc-pad").selectionEnd], [6, 6]);
  assert.equal(page.doc.activeElement, $("sc-pad"));
  assert.ok(head.classList.contains("cur"));
  // A tag: the list searched for it.
  page.fire("click", $("sc-ibody").querySelector('[data-tag="Work"]'));
  assert.equal($("sc-q").value, "#Work");
  await settle();
  assert.deepEqual(rowIds($), ["n"]);
  // Move done to the end: one edit of the field.
  page.fire("click", $("sc-ibody").querySelector("[data-movedone]"));
  assert.equal($("sc-pad").value, "intro\n# Head\n- [ ] todo see https://glyx.org/docs\n- [x] done #Work\n## Sub");
  // Closed while docked: remembered.
  page.key("i", { altKey: true });
  assert.equal($("sc").dataset.info, "off");
  assert.equal(page.stored.get("prefs").info, false);
  const again = await screen({ width: 1280, index, texts, prefs: { last: "o", preview: false, info: false } });
  assert.equal(again.$("sc").dataset.info, "off");
  again.key("i", { altKey: true });
  // A 0.1 note's creation is only known to be no later than its first save.
  assert.match(again.$("sc-ibody").textContent, /CreatedOn or before Oct 1, 2026/);
  assert.equal(S.view.sel, "n");
});

test("Notes find: Ctrl+F finds in the note (in the list it searches the notes); count, next and previous, replace, all", async () => {
  const texts = { ...TEXTS, c: "Việt viet VIỆT\nmore viet text" };
  const page = await screen({ texts });
  const { $ } = page;
  const p = $("sc-pad");
  caret($, 0);
  assert.equal(page.key("f", { ctrlKey: true }).prevented, true);
  assert.equal($("sc-find").hidden, false);
  assert.equal(page.doc.activeElement, $("sc-fq"));
  $("sc-fq").value = "viet";
  page.fire("input", $("sc-fq"));
  page.timers(80);
  assert.equal($("sc-fcount").textContent, "1 of 4");
  page.key("Enter");
  assert.equal($("sc-fcount").textContent, "2 of 4");
  assert.deepEqual([p.selectionStart, p.selectionEnd], [5, 9]);
  page.key("Enter", { shiftKey: true });
  page.key("Enter", { shiftKey: true });
  assert.equal($("sc-fcount").textContent, "4 of 4");
  assert.deepEqual([p.selectionStart, p.selectionEnd], [20, 24]);
  page.key("F3");
  assert.equal($("sc-fcount").textContent, "1 of 4");
  // Match case and whole word, kept for next time.
  page.fire("click", $("sc-fcase"));
  assert.equal(page.stored.get("prefs").fcase, true);
  assert.equal($("sc-fcount").textContent, "1 of 2");
  page.fire("click", $("sc-fcase"));
  page.fire("click", $("sc-fword"));
  assert.equal(page.stored.get("prefs").fword, true);
  $("sc-fq").value = "vie";
  page.fire("input", $("sc-fq"));
  page.timers(80);
  assert.equal($("sc-fcount").textContent, "No results");
  page.fire("click", $("sc-fword"));
  // Replace one, then all: one change of the field each.
  page.key("h", { ctrlKey: true });
  assert.equal($("sc-frow").hidden, false);
  $("sc-fq").value = "viet";
  page.fire("input", $("sc-fq"));
  page.timers(80);
  $("sc-fr").value = "VN";
  caret($, 0);
  page.fire("click", $("sc-fone"));
  assert.equal(p.value, "VN viet VIỆT\nmore viet text");
  const before = page.rec.timers.length;
  page.fire("click", $("sc-fall"));
  assert.equal(p.value, "VN VN VN\nmore VN text");
  assert.equal(page.S.writer.text, p.value);
  assert.ok(page.rec.timers.length - before <= 3);
  // Esc closes the bar, the caret back in the note.
  $("sc-fq").focus();
  page.key("Escape");
  assert.equal($("sc-find").hidden, true);
  assert.equal(page.doc.activeElement, p);
  // In the list, Ctrl+F searches the notes, as before.
  $("sc-q").focus();
  page.key("f", { ctrlKey: true });
  assert.equal(page.doc.activeElement, $("sc-q"));
  assert.equal($("sc-find").hidden, true);
});

test("Notes list: each save writes the list's summary; older notes get theirs once read, never over a newer edit", async () => {
  const page = await screen();
  const { $, S, St } = page;
  page.type("Plan\nfirst line #Home\n- [x] a\n- [ ] b");
  page.timers(500);
  await settle();
  assert.deepEqual(page.entry("c"), { title: "", head: "Plan", at: NOW, made: NOW - DAY, pin: 0, snip: "first line #Home", tasks: [1, 2], tags: ["Home"], sa: NOW });
  page.render(["state.notes"]);
  const row = (id) => noteRows($).find((r) => r.dataset.id === id);
  assert.equal(row("c").querySelector(".sc-rsnip").textContent, "first line #Home");
  assert.equal(row("c").querySelector(".sc-rtask").textContent, "1/2");
  // Saved before 0.3: the head only, until the backfill reads the text.
  assert.equal(row("a").querySelector(".sc-rsnip").textContent, "");
  await S.backfill();
  await settle();
  page.render(["state.notes"]);
  assert.deepEqual(page.entry("a"), { ...INDEX.a, snip: "milk", tasks: [0, 1], sa: INDEX.a.at });
  assert.equal(page.entry("b").snip, "more words here");
  assert.equal(row("a").querySelector(".sc-rsnip").textContent, "milk");
  assert.equal(row("a").querySelector(".sc-rtask").textContent, "0/1");
  // A text read before its note was edited elsewhere is not summed up over the newer edit.
  const writes = page.rec.writes.length;
  await St.patchSummaries([{ id: "b", at: NOW - 5, text: "stale\nwords" }, { id: "gone", at: 1, text: "x" }]);
  assert.equal(page.rec.writes.length, writes);
  assert.equal(page.entry("b").snip, "more words here");
});

test("Notes prefs: 0.2's { last, preview } gives the defaults, and every write keeps them", async () => {
  const page = await screen({ width: 900, prefs: { last: "a", preview: false } });
  const { $ } = page;
  assert.equal($("sc").dataset.side, "on");
  assert.equal($("sc-stack").dataset.wrap, "on");
  assert.equal($("sc-stack").hasAttribute("data-ln"), false);
  assert.equal(tb($, "wrap").getAttribute("aria-pressed"), "true");
  page.key("z", { altKey: true });
  assert.equal($("sc-stack").dataset.wrap, "off");
  page.key("=", { ctrlKey: true, altKey: true, code: "Equal" });
  assert.equal($("sc-zoom").textContent, "110%");
  assert.deepEqual(plain(page.stored.get("prefs")), { last: "a", preview: false, wrap: false, zoom: 3 });
  page.fire("click", $("sc-zoom"));
  assert.equal($("sc-zoom").hidden, true);
  // AltGr (Ctrl+Alt on many layouts) types a character: never a command.
  assert.equal(page.key("=", { ctrlKey: true, altKey: true, code: "Equal", getModifierState: (k) => k === "AltGraph" }).prevented, false);
});

test("Notes menu: one heading per name, its toggles say whether they are on; the title asks for one; lines count the caret's", async () => {
  const page = await screen({ width: 420, prefs: { last: "a", preview: false } });
  const { $ } = page;
  const heads = $("sc-menu").querySelectorAll(".mh").map((h) => h.textContent);
  assert.equal(new Set(heads).size, heads.length, heads.join());
  const mi = (cmd) => $("sc-menu").querySelector(`[data-cmd="${cmd}"]`);
  for (const cmd of ["wrap", "ln", "read", "pin", "hl"]) assert.equal(mi(cmd).getAttribute("role"), "menuitemcheckbox", cmd);
  assert.equal(mi("wrap").getAttribute("aria-checked"), "true");
  assert.equal(mi("ln").getAttribute("aria-checked"), "false");
  page.key("z", { altKey: true });
  assert.equal(mi("wrap").getAttribute("aria-checked"), "false");
  // The title's hint is a prompt, not the heading again (the list row keeps the heading).
  assert.equal($("sc-title").placeholder, "Add a title");
  assert.equal(noteRows($).find((r) => r.dataset.id === "a").querySelector(".sc-rname").textContent, "Shopping");
  page.key("n", { ctrlKey: true });
  assert.match($("sc-count").textContent, /1 line/);
  // The info sheet: what is in the note first, the dates after; its dim backdrop closes it.
  page.key("i", { altKey: true });
  assert.equal($("sc").dataset.info, "sheet");
  assert.equal($("sc-ibody").children[0].querySelector("h3").textContent, "Stats");
  assert.match($("sc-ibody").textContent, /Status/);
  page.fire("click", $("sc-main"));
  assert.equal($("sc").dataset.info, "off");
});

test("Notes narrow: while the list shows, nothing edits the hidden note; an edit asked shows the note first", async () => {
  const page = await screen({ width: 420, prefs: { last: "a", preview: false } });
  const { $ } = page;
  const p = $("sc-pad");
  caret($, 2, 10);
  page.fire("click", tb($, "side"));
  assert.equal($("sc").dataset.pane, "list");
  for (const cmd of ["bold", "heading", "task"]) assert.equal(tb($, cmd).getAttribute("aria-disabled"), "true", cmd);
  page.fire("click", tb($, "bold"));
  assert.equal(p.value, TEXTS.a);
  assert.equal($("sc-q").value, "");
  // Undo goes to the note first.
  page.fire("click", tb($, "undo"));
  assert.equal($("sc").dataset.pane, "note");
  // A replace from the find bar while the list shows: into the note, which then shows.
  page.key("h", { ctrlKey: true });
  page.fire("click", tb($, "side"));
  assert.equal($("sc").dataset.pane, "list");
  $("sc-fq").value = "milk";
  page.fire("input", $("sc-fq"));
  page.timers(80);
  $("sc-fr").value = "oat";
  $("sc-fr").focus();
  page.key("Enter");
  assert.equal(p.value, "# Shopping\n- oat\n- [ ] eggs");
  assert.equal($("sc-fr").value, "oat");
  assert.equal($("sc").dataset.pane, "note");
});

test("Notes big edits: Replace all over 3,000 lines is set at once, not by insertText; Ctrl+Z and Ctrl+Y are the screen's", async () => {
  // One hit on the first line, one on the last: the edit between them is every line.
  const big = Array.from({ length: 3000 }, (_, i) => (i === 0 || i === 2999 ? "a cat" : "a dog")).join("\n");
  const page = await screen({ texts: { ...TEXTS, c: big } });
  const { $, doc, S } = page;
  const p = $("sc-pad");
  assert.ok(p.value === big);
  // The browser's insertText (it takes milliseconds a line there): types where the focus is.
  const calls = [];
  doc.execCommand = (cmd, _ui, text) => {
    calls.push([cmd, text]);
    if (cmd !== "insertText" || doc.activeElement !== p) return false;
    p.setRangeText(text, p.selectionStart, p.selectionEnd, "end");
    page.fire("input", p);
    return true;
  };
  caret($, 0);
  page.key("h", { ctrlKey: true });
  $("sc-fq").value = "cat";
  page.fire("input", $("sc-fq"));
  page.timers(80);
  $("sc-fr").value = "cow";
  const t0 = performance.now();
  page.fire("click", $("sc-fall"));
  assert.ok(performance.now() - t0 < 100, `${performance.now() - t0} ms`);
  const after = big.replaceAll("cat", "cow");
  assert.ok(p.value === after);
  assert.equal(calls.filter(([c]) => c === "insertText").length, 0);
  assert.ok(S.writer.text === after);
  assert.equal(S.writer.dirty, true);
  p.focus();
  assert.equal(page.key("z", { ctrlKey: true }).prevented, true);
  assert.ok(p.value === big);
  assert.ok(S.writer.text === big);
  assert.equal(page.key("y", { ctrlKey: true }).prevented, true);
  assert.ok(p.value === after);
  assert.equal(page.key("z", { ctrlKey: true, shiftKey: true }).prevented, false);
  // A small edit is the field's own (one native Undo step), and Ctrl+Z is the field's then.
  caret($, 0, 1);
  page.fire("click", tb($, "bold"));
  assert.deepEqual(calls.at(-1), ["insertText", "**a**"]);
  assert.equal(page.key("z", { ctrlKey: true }).prevented, false);
});

test("Notes cut and paste: the range of the moment they were asked, never text that was not copied", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const { $, host, run } = page;
  const p = $("sc-pad");
  let done = null;
  host.clipboard.write = () => new Promise((r) => (done = r));
  caret($, 0, 10);
  run('NotesCommands.run("cut")');
  // The selection moves before the clipboard answers: what was copied goes, not the new selection.
  caret($, 13, 17);
  done();
  await settle();
  assert.equal(p.value, "\n- milk\n- [ ] eggs");
  // The text changed meanwhile: nothing goes.
  caret($, 3, 7);
  run('NotesCommands.run("cut")');
  page.type("XX\n- milk\n- [ ] eggs");
  done();
  await settle();
  assert.equal(p.value, "XX\n- milk\n- [ ] eggs");
});

test("Notes store: summaries stay small, stop at a refused write, and a large index gets none", async () => {
  const page = await screen();
  const { St, ctl } = page;
  ctl.failing = (key, op) => (key === "notes" && op === "patch" ? "QUOTA_EXCEEDED" : null);
  assert.equal(await St.patchSummaries([{ id: "a", at: INDEX.a.at, text: "x\ny" }]), false);
  ctl.failing = null;
  const n = page.rec.writes.length;
  assert.equal(await St.patchSummaries([{ id: "a", at: INDEX.a.at, text: "x\ny" }]), false);
  assert.equal(page.rec.writes.length, n);

  const index = { ...INDEX };
  // Past 150 KB (in few entries: the tests' states copy the index at each read).
  for (let i = 0; i < 100; i++) index[`n${i}`] = { title: "", head: "y".repeat(1600), at: NOW - 2 * DAY, made: NOW - 3 * DAY, pin: 0 };
  const large = await screen({ index });
  assert.equal(large.St.big(), true);
  large.type("Plan\nfirst line #Home");
  large.timers(500);
  await settle();
  const e = large.entry("c");
  assert.equal(e.head, "Plan");
  assert.equal(e.snip, undefined);
  assert.equal(e.sa, undefined);
  await large.S.backfill();
  assert.equal(large.entry("a").snip, undefined);
});
