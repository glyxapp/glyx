// node --test test/sdk/glyx.notes-quick.test.mjs
// Notes' commands (plugins/glyx.notes/quick.js), run as the shell runs them from the palette: in
// the app's hidden frame (nothing drawn there), or in a card. "capture" adds a line to the Inbox,
// "today" opens or adds to the day's note. The page is glyx.notes.page.mjs's: a bare VM, its
// clock at 2026-11-10 09:00 UTC, its states kept and recorded.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";

import { plain, settle, NOW, DAY, load, screen } from "./glyx.notes.page.mjs";

/** The page as the app's hidden frame: loaded, never drawn. */
const headless = (opts = {}) => load({ mode: "headless", ...opts });

test("Notes quick: a line is a list line, as the user typed it", () => {
  const { run } = headless();
  const Q = run("NotesQuick");
  assert.equal(Q.lineOf("call Nam back"), "- call Nam back");
  assert.equal(Q.lineOf("[ ] buy milk"), "- [ ] buy milk");
  assert.equal(Q.lineOf("[x] done"), "- [x] done");
  assert.equal(Q.lineOf("* starred"), "* starred");
  assert.equal(Q.lineOf("1. first"), "1. first");
  assert.equal(Q.lineOf("  mua   sữa\n\tcho mẹ  "), "- mua sữa cho mẹ");
  assert.equal(Q.lineOf("   "), "");
  assert.equal([...Q.lineOf("ữ".repeat(1500))].length, 1000);
  assert.equal(Q.join("", "- a"), "- a");
  assert.equal(Q.join("x", "- a"), "x\n- a");
  assert.equal(Q.join("x\n\n\n", "- a"), "x\n- a");
});

test("Notes quick: the first capture makes the Inbox, the next ones add after it, from the hidden frame", async () => {
  const page = headless();
  const r = await page.commands.capture({ text: "call Nam back" });
  assert.deepEqual(plain(r), { say: "Added to Inbox" });
  assert.equal(page.stored.get("note:inbox").text, "- call Nam back");
  const e = page.entry("inbox");
  assert.equal(e.title, "Inbox");
  assert.equal(e.head, "call Nam back");
  assert.equal(e.made, NOW);
  assert.equal(e.at, NOW);
  assert.equal(e.sa, NOW);
  assert.equal(e.pin, 0);
  assert.equal(e.gone, undefined);
  // The text then its entry; nothing else written (no screen, no other note).
  assert.deepEqual(page.rec.writes.map(([k, op]) => `${k} ${op}`), ["note:inbox cas", "notes patch"]);
  page.clock.now = NOW + 60e3;
  assert.deepEqual(plain(await page.commands.capture({ text: "[ ] buy milk" })), { say: "Added to Inbox" });
  assert.equal(page.stored.get("note:inbox").text, "- call Nam back\n- [ ] buy milk");
  assert.equal(page.entry("inbox").made, NOW);
  assert.equal(page.entry("inbox").at, NOW + 60e3);
  assert.deepEqual(page.entry("inbox").tasks, [0, 1]);
  // Nothing typed: nothing added.
  const none = await page.commands.capture({ text: "  " });
  assert.equal(none.ok, false);
  assert.equal(none.say, "Type what to add");
});

test("Notes quick: a line goes on a line of its own, renamed and pinned Inbox kept", async () => {
  const index = { inbox: { title: "Việc vặt", head: "a", at: NOW - DAY, made: NOW - 2 * DAY, pin: NOW - DAY } };
  for (const [text, out] of [["- a", "- a\n- b"], ["- a\n", "- a\n- b"], ["- a\n\n\n", "- a\n- b"]]) {
    const page = headless({ index, texts: { inbox: text } });
    assert.deepEqual(plain(await page.commands.capture({ text: "b" })), { say: "Added to Việc vặt" });
    assert.equal(page.stored.get("note:inbox").text, out);
    assert.equal(page.entry("inbox").title, "Việc vặt");
    assert.equal(page.entry("inbox").pin, NOW - DAY);
    assert.equal(page.entry("inbox").made, NOW - 2 * DAY);
  }
});

test("Notes quick: another page's write in between is kept (the add is tried again on it)", async () => {
  const page = headless({ index: { inbox: { title: "Inbox", head: "a", at: NOW - DAY, made: NOW - DAY, pin: 0 } }, texts: { inbox: "- a" } });
  page.ctl.casConflicts = 1;
  page.ctl.onCas = () => page.stored.set("note:inbox", { text: "- a\n- from the screen", at: NOW - 1 });
  await page.commands.capture({ text: "mine" });
  assert.equal(page.stored.get("note:inbox").text, "- a\n- from the screen\n- mine");
});

test("Notes quick: a capture brings a deleted Inbox back (its Undo still on)", async () => {
  const index = { inbox: { title: "Inbox", head: "old", at: NOW - DAY, made: NOW - DAY, pin: 0, gone: NOW - 5e3 } };
  const page = headless({ index, texts: { inbox: "- old" } });
  await page.commands.capture({ text: "new" });
  assert.equal(page.entry("inbox").gone, undefined);
  assert.equal(page.stored.get("note:inbox").text, "- old\n- new");
  // The deleting page's purge, its Undo run out, then leaves it: the mark it set is gone.
  assert.equal(await page.St.purge("inbox", NOW - 5e3), false);
  assert.ok(page.stored.has("note:inbox"));
});

test("Notes quick: a full Inbox, a full store or another refusal says so, and writes nothing", async () => {
  const index = { inbox: { title: "Inbox", head: "x", at: NOW - DAY, made: NOW - DAY, pin: 0 } };
  const full = headless({ index, texts: { inbox: "x".repeat(19995) } });
  const r = await full.commands.capture({ text: "one more line" });
  assert.deepEqual(plain(r), { ok: false, say: "Not added: Inbox is full (20,000 characters)" });
  assert.equal(full.stored.get("note:inbox").text.length, 19995);
  assert.equal(full.entry("inbox").at, NOW - DAY);
  for (const [code, say] of [["QUOTA_EXCEEDED", "Not saved: storage is full. Delete some notes to free space."], ["TOO_LARGE", "Not saved: storage is full. Delete some notes to free space."], ["READ_ONLY", "Not saved"]]) {
    const page = headless();
    page.ctl.failing = (key, op) => (op === "cas" ? code : null);
    assert.deepEqual(plain(await page.commands.capture({ text: "x" })), { ok: false, say });
    assert.equal(page.entry("inbox"), undefined);
  }
});

test("Notes quick: a card showing the Inbox saves what it holds first, then shows the line added", async () => {
  const index = { inbox: { title: "Inbox", head: "a", at: NOW - DAY, made: NOW - DAY, pin: 0 } };
  const page = load({ mode: "card", index, texts: { inbox: "- a" }, config: { name: "inbox" } });
  page.render();
  await settle();
  page.render(["note"]);
  const pad = page.$("pad");
  assert.equal(pad.value, "- a");
  pad.value = "- a\n- typed";
  pad.handlers.input.forEach((f) => f({}));
  const r = await page.commands.capture({ text: "captured" });
  await settle();
  assert.deepEqual(plain(r), { say: "Added to Inbox" });
  assert.equal(page.stored.get("note:inbox").text, "- a\n- typed\n- captured");
  assert.equal(pad.value, "- a\n- typed\n- captured");
  // The card's next key keeps the line.
  pad.value += "\nmore";
  pad.handlers.input.forEach((f) => f({}));
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:inbox").text, "- a\n- typed\n- captured\nmore");
});

test("Notes quick: a change that came while a save was on its way is taken after it, not saved over", async () => {
  const page = await screen();
  const { $, S } = page;
  page.ctl.gated = true;
  page.type("typed");
  page.timers(500);
  await settle();
  assert.equal(S.writer.saving, true);
  // The capture lands at the host after the save: the writer hears it while the save is out.
  page.remote("note:c", { text: "typed\n- captured", at: NOW + 1 });
  assert.equal($("sc-pad").value, "typed");
  page.release();
  await settle();
  assert.equal(S.writer.text, "typed\n- captured");
  assert.equal($("sc-pad").value, "typed\n- captured");
  page.ctl.gated = false;
  page.type("typed\n- captured\nmore");
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:c").text, "typed\n- captured\nmore");
});

test("Notes quick: today opens the day's note, made with its date, and the screen moves to it", async () => {
  const page = headless();
  const r = await page.commands.today({ text: "" });
  assert.deepEqual(plain(r), { open: true });
  const e = page.entry("day-2026-11-10");
  assert.equal(e.title, "Tuesday, November 10, 2026");
  assert.equal(e.day, "2026-11-10");
  assert.equal(e.head, "");
  assert.equal(e.at, e.made);
  assert.equal(page.stored.get("prefs").last, "day-2026-11-10");
  // The entry first, then the screen named to it.
  assert.deepEqual(page.rec.writes.map(([k]) => k), ["notes", "prefs"]);
  // Asked again: the same note, nothing made twice.
  await page.commands.today({});
  assert.equal(Object.keys(page.stored.get("notes")).filter((k) => k.startsWith("day-")).length, 1);
  // A line typed after "today:" goes into it.
  page.clock.now = NOW + 60e3;
  assert.deepEqual(plain(await page.commands.today({ text: "họp lúc 3h" })), { say: "Added to today's note" });
  assert.equal(page.stored.get("note:day-2026-11-10").text, "- họp lúc 3h");
  assert.equal(page.entry("day-2026-11-10").title, "Tuesday, November 10, 2026");
  assert.equal(page.entry("day-2026-11-10").at, NOW + 60e3);
});

test("Notes quick: the screen follows a note named before it is in its index", async () => {
  const page = await screen();
  assert.equal(page.S.view.sel, "c");
  const id = "day-2026-11-10";
  // The prefs' change heard first, the index's a draw later: the screen still moves.
  page.remote("prefs", { last: id, preview: false });
  page.render(["state.prefs"]);
  assert.equal(page.S.view.sel, "c");
  page.remote("notes", { ...page.stored.get("notes"), [id]: { title: "Tuesday, November 10, 2026", head: "", at: NOW, made: NOW, pin: 0, day: "2026-11-10" } });
  page.render(["state.notes"]);
  await settle();
  assert.equal(page.S.view.sel, id);
});

test("Notes quick: the day is the user's, in their time zone and language", async () => {
  const page = headless({ timeZone: "Asia/Ho_Chi_Minh", locale: "vi-VN" });
  page.clock.now = Date.UTC(2026, 10, 10, 20);
  assert.equal(page.run("NotesQuick.dayId()"), "day-2026-11-11");
  await page.commands.today({ text: "" });
  const e = page.entry("day-2026-11-11");
  assert.match(e.title, /11 tháng 11.*2026/);
  assert.equal(e.day, "2026-11-11");
  await page.commands.capture({ text: "x" });
  assert.equal(page.entry("inbox").title, "Ghi nhanh");
});

test("Notes quick: an earlier day's note never written in goes; one written in, or pinned, stays", async () => {
  const T = NOW - 3 * DAY;
  const index = {
    "day-2026-11-07": { title: "Saturday, November 7, 2026", head: "", at: T, made: T, pin: 0, day: "2026-11-07" },
    "day-2026-11-08": { title: "Sunday, November 8, 2026", head: "met Nam", at: T + 60e3, made: T, pin: 0, day: "2026-11-08" },
    "day-2026-11-09": { title: "Monday, November 9, 2026", head: "", at: T, made: T, pin: T, day: "2026-11-09" },
    a: { title: "", head: "", at: T, made: T, pin: 0 },
  };
  const page = headless({ index, texts: { "day-2026-11-08": "met Nam" } });
  await page.commands.today({ text: "" });
  await settle();
  const ids = Object.keys(page.stored.get("notes")).sort();
  assert.deepEqual(ids, ["a", "day-2026-11-08", "day-2026-11-09", "day-2026-11-10"]);
});

test("Notes quick: yesterday's note made by a capture of marks alone is kept (its text is read)", async () => {
  const page = headless();
  page.clock.now = NOW - DAY;
  assert.deepEqual(plain(await page.commands.today({ text: "[x]" })), { say: "Added to today's note" });
  const e = page.entry("day-2026-11-09");
  // What made the old test say "never written in": no head, and at made.
  assert.equal(e.head, "");
  assert.equal(e.at, e.made);
  page.clock.now = NOW;
  assert.deepEqual(plain(await page.commands.today({ text: "[ ]" })), { say: "Added to today's note" });
  await settle();
  await page.commands.today({ text: "" });
  await settle();
  assert.equal(page.stored.get("note:day-2026-11-09").text, "- [x]");
  assert.equal(page.entry("day-2026-11-09").gone, undefined);
  // Today's own note, also of marks alone, is not touched either.
  assert.equal(page.stored.get("note:day-2026-11-10").text, "- [ ]");
});

test("Notes quick: an earlier day's note whose index says empty but whose text is not stays", async () => {
  const T = NOW - 3 * DAY;
  // The text saved, its entry's write refused (a quota): the entry still says nothing was typed.
  const index = { "day-2026-11-07": { title: "Saturday, November 7, 2026", head: "", at: T, made: T, pin: 0, day: "2026-11-07" } };
  const page = headless({ index, texts: { "day-2026-11-07": "met Nam" } });
  await page.commands.today({ text: "" });
  await settle();
  assert.equal(page.stored.get("note:day-2026-11-07").text, "met Nam");
  assert.equal(page.entry("day-2026-11-07").gone, undefined);
});

test("Notes quick: the toolbar's Today chooses the day's note on the screen", async () => {
  const page = await screen();
  assert.equal(page.S.view.sel, "c");
  const b = page.$("sc-tbar").querySelector('[data-cmd="today"]');
  assert.equal(b.title, "Today's note (Alt+T)");
  page.fire("click", b);
  await settle();
  assert.equal(page.S.view.sel, "day-2026-11-10");
  assert.equal(page.entry("day-2026-11-10").title, "Tuesday, November 10, 2026");
  assert.equal(page.stored.get("prefs").last, "day-2026-11-10");
  // Alt+T from the note does the same, once made: nothing made twice.
  page.S.select("a");
  page.key("t", { altKey: true, target: page.$("sc-pad") });
  await settle();
  assert.equal(page.S.view.sel, "day-2026-11-10");
  assert.equal(Object.keys(page.stored.get("notes")).filter((k) => k.startsWith("day-")).length, 1);
});
