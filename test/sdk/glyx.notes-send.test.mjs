// node --test test/sdk/glyx.notes-send.test.mjs
// A line of a note sent to To-do or Lịch âm (plugins/glyx.notes/send.js): the parsing of a task
// and of a date, then the screen's commands (Ctrl+Shift+T, Ctrl+Shift+L, the ⋯ menu, the status
// bar's action on the caret's line) through host.commands.run, its answers and refusals. The page
// is glyx.notes.page.mjs's: a bare VM, its clock at 2026-11-10 09:00 UTC.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";

import { plain, settle, NOW, DAY, load, screen, manifest } from "./glyx.notes.page.mjs";

const TODAY = "2026-11-10";

test("Notes send: the manifest may run To-do's and Lịch âm's add, and nothing else", () => {
  assert.deepEqual(manifest.permissions.commands, ["glyx.todo/add", "glyx.calendar/add"]);
});

test("Notes send: only an open task goes to To-do, its words without their marks", () => {
  const N = load({ mode: "panel" }).run("NotesSend");
  assert.equal(N.taskOf("- [ ] Gọi lại cho Nam"), "Gọi lại cho Nam");
  assert.equal(N.taskOf("  * [ ]   buy   **milk**"), "buy milk");
  assert.equal(N.taskOf("+ [ ] read [the post](https://x.test/a) and `npm test` ~~now~~ _soon_"), "read the post and npm test now soon");
  for (const no of ["- [x] done", "- [X] done", "- plain item", "plain line", "[ ] no mark", "- [ ]", "- [ ]   ", "1. [ ] numbered"]) assert.equal(N.taskOf(no), null, no);
  assert.equal([...N.taskOf(`- [ ] ${"ữ".repeat(400)}`)].length, 300);
});

test("Notes send: a date in the locale's order, its next coming without a year, its name", () => {
  const N = load({ mode: "panel" }).run("NotesSend");
  const d = (line, locale = "vi", title = "Họp tuần") => plain(N.dateOf(line, TODAY, locale, title));
  assert.equal(N.dayFirst("vi"), true);
  assert.equal(N.dayFirst("en-GB"), true);
  assert.equal(N.dayFirst("en-US"), false);
  // ISO as it is, whatever the locale; the task box and list marks are not the name.
  assert.deepEqual(d("- [ ] 2026-12-24 Noel", "en-US"), { date: "2026-12-24", label: "Noel" });
  assert.deepEqual(d("Họp với Nam ngày 24/12/2026"), { date: "2026-12-24", label: "Họp với Nam" });
  assert.deepEqual(d("Party on 12/24/2026", "en-US"), { date: "2026-12-24", label: "Party" });
  assert.deepEqual(d("- **Họp** với Nam, 24/12"), { date: "2026-12-24", label: "Họp với Nam" });
  // No year: the next one, today included, as a one-off.
  assert.deepEqual(d("Sinh nhật mẹ 5/11"), { date: "2027-11-05", label: "Sinh nhật mẹ" });
  assert.deepEqual(d("Hôm nay 10/11"), { date: "2026-11-10", label: "Hôm nay" });
  assert.deepEqual(d("leap 29/02"), { date: "2028-02-29", label: "leap" });
  // Lunar as Lịch âm writes it.
  assert.deepEqual(d("L 1-15 Rằm tháng Giêng"), { date: "L 01-15", label: "Rằm tháng Giêng" });
  assert.deepEqual(d("Giỗ ông âm 2027-03-10"), { date: "L 2027-03-10", label: "Giỗ ông" });
  // Dates that never come, and lines with none.
  for (const [line, locale] of [["31/02/2026 x", "vi"], ["2026-02-30 x", "vi"], ["24/12 x", "en-US"], ["L 13-01 x", "vi"], ["L 01-31 x", "vi"], ["no date here", "vi"], ["v1.2/3", "vi"]]) assert.equal(N.dateOf(line, TODAY, locale, "t"), null, line);
  // The name: the note's title when the line is only a date, at most 60 characters.
  assert.deepEqual(d("- 24/12"), { date: "2026-12-24", label: "Họp tuần" });
  assert.equal([...d(`${"ữ".repeat(80)} 24/12`).label].length, 60);
});

test("Notes send: the caret's line, or each line a selection touches, outside code", () => {
  const N = load({ mode: "panel" }).run("NotesSend");
  const t = "- [ ] a\n- [x] b\n```\n- [ ] in code\n```\n- [ ] c\nplain 24/12";
  assert.deepEqual(plain(N.linesIn(t, 2, 2)), ["- [ ] a"]);
  assert.deepEqual(plain(N.linesIn(t, 0, t.length)), ["- [ ] a", "- [x] b", "- [ ] c", "plain 24/12"]);
  // A selection that ends at the start of a line leaves it out.
  assert.deepEqual(plain(N.linesIn(t, 0, 16)), ["- [ ] a", "- [x] b"]);
  assert.deepEqual(plain(N.items("todo", t, 0, t.length).list.map((i) => i.text)), ["a", "c"]);
  const many = Array.from({ length: 30 }, (_, i) => `- [ ] t${i}`).join("\n");
  const got = N.items("todo", many, 0, many.length);
  assert.equal(got.list.length, 20);
  assert.equal(got.total, 30);
  // The caret on an empty first line is on that line, not the next one.
  assert.deepEqual(plain(N.linesIn("\n- [ ] x", 0, 0)), [""]);
  assert.deepEqual(plain(N.items("todo", "\n- [ ] x", 0, 0)), { list: [], total: 0 });
  assert.deepEqual(plain(N.items("todo", "\n- [ ] x", 1, 1).list.map((i) => i.text)), ["x"]);
});

const INDEX = { p: { title: "Plan", head: "x", at: NOW - DAY, made: NOW - 2 * DAY, pin: 0 } };
const TEXT = "# Week\n- [ ] Gọi lại cho Nam\n- [x] done already\nMeet Nam 2026-12-24\n- plain";
/** The screen on note "p", the caret at the start of the line that has `at`. */
async function on(at, opts = {}) {
  const page = await screen({ index: INDEX, texts: { p: opts.text ?? TEXT }, prefs: { last: "p", preview: false }, ...opts });
  const pad = page.$("sc-pad");
  pad.focus();
  const i = pad.value.indexOf(at);
  pad.setSelectionRange(i, i);
  page.clock.now += 1000;
  return page;
}
/** The frame's own message line: [its text, its button's] (Retry, Send the rest). */
const said = (page) => {
  const m = page.$("sc-msg");
  const b = m.all().find((n) => n.dataset.undo);
  return [m.children[0]?.textContent ?? null, b?.textContent ?? null];
};
/** A click on the message line's button: a gesture in the Notes frame itself (`ua` then active). */
const use = async (page, ua) => {
  if (ua) ua.isActive = true;
  page.fire("click", page.$("sc-msg").all().find((n) => n.dataset.undo));
  await settle();
};
/** Fires the 320 ms gaps between items until none is left. */
const drain = async (page) => {
  for (let i = 0; i < 100 && page.live().includes(320); i++) {
    page.clock.now += 320;
    page.timers(320);
    await settle();
  }
};
const send = async (page, key = "T") => {
  const e = page.key(key, { ctrlKey: true, shiftKey: true });
  await settle();
  return e;
};

test("Notes send: Ctrl+Shift+T on an open task adds it to To-do and says so; the note is left as it is", async () => {
  const page = await on("Gọi");
  const { $ } = page;
  assert.equal(page.S.writer.loaded, true);
  assert.equal((await send(page)).prevented, true);
  assert.deepEqual(plain(page.rec.runs), [["glyx.todo", "add", "Gọi lại cho Nam"]]);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Added to To-do: Gọi lại cho Nam", null]);
  assert.equal($("sc-pad").value, TEXT);
  assert.equal(page.stored.get("note:p").text, TEXT);
  // The card that ran it names it.
  page.ctl.run = () => Promise.resolve({ name: "To-do", title: "Việc nhà" });
  page.clock.now += 1000;
  await send(page);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Added to Việc nhà: Gọi lại cho Nam", null]);
});

test("Notes send: a ticked task, a plain line, the read view or a host that cannot send sends nothing", async () => {
  for (const at of ["done already", "- plain", "# Week"]) {
    const page = await on(at);
    await send(page);
    assert.deepEqual(page.rec.runs, [], at);
  }
  const read = await on("Gọi");
  read.S.setView(true);
  await send(read);
  assert.deepEqual(read.rec.runs, []);
  const old = await on("Gọi");
  delete old.host.commands.run;
  await send(old);
  assert.deepEqual(old.rec.runs, []);
  assert.equal(old.run("NotesCommands").COMMANDS.find((c) => c.id === "toTodo").enabled({ task: false }), false);
});

test("Notes send: Ctrl+Shift+L sends the line's date and name to Lịch âm", async () => {
  const page = await on("Meet");
  await send(page, "L");
  assert.deepEqual(plain(page.rec.runs), [["glyx.calendar", "add", "2026-12-24 Meet Nam"]]);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Added to Lịch âm: Meet Nam, Thu, Dec 24", null]);
  // In Vietnamese, the day's order and the words are its own.
  const vi = await on("Họp", { text: "Họp với Nam 24/12", locale: "vi-VN" });
  await send(vi, "L");
  assert.deepEqual(plain(vi.rec.runs), [["glyx.calendar", "add", "2026-12-24 Họp với Nam"]]);
  assert.match(vi.rec.toasts.at(-1)[0], /^Đã thêm vào Lịch âm: Họp với Nam, /);
  // A line with no date: Ctrl+Shift+L does nothing.
  const none = await on("Gọi");
  await send(none, "L");
  assert.deepEqual(none.rec.runs, []);
});

test("Notes send: with a selection, each open task goes, one at a time, spaced as the host takes them", async () => {
  const text = "- [ ] a\n- [x] b\n- [ ] c\nplain\n- [ ] d";
  const page = await on("- [ ] a", { text });
  page.$("sc-pad").setSelectionRange(0, text.length);
  page.key("T", { ctrlKey: true, shiftKey: true });
  await settle();
  assert.deepEqual(plain(page.rec.runs), [["glyx.todo", "add", "a"]]);
  // The next waits 320 ms after the last (perm.rs takes one every 300 ms).
  assert.deepEqual(page.live(), [320]);
  page.clock.now += 320;
  page.timers(320);
  await settle();
  page.clock.now += 320;
  page.timers(320);
  await settle();
  assert.deepEqual(plain(page.rec.runs.map((r) => r[2])), ["a", "c", "d"]);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Added 3 tasks to To-do", null]);
});

test("Notes send: each refusal says so in the user's words; Retry sends what was not sent", async () => {
  const cases = [
    ["NO_CARD", "Add a To-do card to a page first", null],
    ["NOT_INSTALLED", "To-do is not installed", null],
    ["BLOCKED", "To-do needs setting up first", null],
    ["NOT_RUN", "To-do did not start, so nothing was added", "Retry"],
    ["FAILED", "Could not add to To-do. Try again.", "Retry"],
  ];
  for (const [code, text, action] of cases) {
    const page = await on("Gọi");
    page.ctl.run = () => Promise.reject(Object.assign(new Error("The list is not open yet"), { code }));
    await send(page);
    // Retry is offered in the frame's own line, where its click is this frame's gesture; the rest is a toast.
    if (action) {
      assert.deepEqual(said(page), [text, action], code);
      assert.deepEqual(page.rec.toasts, [], code);
    } else assert.deepEqual(plain(page.rec.toasts.at(-1)), [text, null], code);
  }
  // Retry, then it goes through.
  const page = await on("Gọi");
  let n = 0;
  page.ctl.run = () => (n++ ? Promise.resolve({ name: "To-do", title: "To-do" }) : Promise.reject(Object.assign(new Error("x"), { code: "NOT_RUN" })));
  await send(page);
  page.clock.now += 1000;
  await use(page);
  assert.equal(page.rec.runs.length, 2);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Added to To-do: Gọi lại cho Nam", null]);
  // The user said no to the host's question: nothing said.
  const no = await on("Gọi");
  no.ctl.run = () => Promise.reject(Object.assign(new Error("no"), { code: "CANCELLED" }));
  await send(no);
  assert.deepEqual(no.rec.toasts, []);
  // The calendar's own reason (a date that never comes) is kept, in the message's tooltip: the
  // words say what to do.
  const cal = await on("Meet");
  cal.ctl.run = () => Promise.reject(Object.assign(new Error("There is no 2026-12-24"), { code: "FAILED" }));
  await send(cal, "L");
  assert.deepEqual(said(cal), ["Could not add to Lunar calendar. Try again.", "Retry"]);
  assert.equal(cal.$("sc-msg").children[0].title, "There is no 2026-12-24");
});

test("Notes send: too soon is tried once more; no answer in time says to check before sending again", async () => {
  const page = await on("Gọi");
  let n = 0;
  page.ctl.run = () => (n++ ? Promise.resolve({ name: "To-do", title: "To-do" }) : Promise.reject(Object.assign(new Error("too many"), { code: "RATE_LIMITED" })));
  await send(page);
  page.clock.now += 320;
  page.timers(320);
  await settle();
  assert.equal(page.rec.runs.length, 2);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Added to To-do: Gọi lại cho Nam", null]);
  const late = await on("Gọi");
  late.ctl.run = () => Promise.resolve({ name: "To-do", title: "To-do", sent: true });
  await send(late);
  assert.match(late.rec.toasts.at(-1)[0], /^Sent to To-do, but no reply yet\. Check To-do before sending again\./);
});

test("Notes send: the first item not answered in time stops the run, with nothing offered again", async () => {
  const text = "- [ ] a\n- [ ] b";
  const page = await on("- [ ] a", { text });
  page.ctl.run = () => Promise.resolve({ name: "To-do", title: "To-do", sent: true });
  page.$("sc-pad").setSelectionRange(0, text.length);
  await send(page);
  await drain(page);
  assert.deepEqual(plain(page.rec.runs.map((r) => r[2])), ["a"]);
  assert.deepEqual(plain(page.rec.toasts), [["Sent to To-do, but no reply yet. Check To-do before sending again. (1 more not sent)", null]]);
  assert.deepEqual(said(page), [null, null]);
  // After some went through: how many, then that the next one was not answered.
  const more = "- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d";
  const two = await on("- [ ] a", { text: more });
  let n = 0;
  two.ctl.run = () => Promise.resolve({ name: "To-do", title: "To-do", sent: ++n === 3 });
  two.$("sc-pad").setSelectionRange(0, more.length);
  await send(two);
  await drain(two);
  assert.deepEqual(plain(two.rec.runs.map((r) => r[2])), ["a", "b", "c"]);
  assert.deepEqual(plain(two.rec.toasts), [["Added 2 of 4 to To-do. The next was sent, but no reply yet. Check To-do before sending again. (1 more not sent)", null]]);
});

test("Notes send: past 20, the toast says how many were left out, in en and vi", async () => {
  const many = Array.from({ length: 30 }, (_, i) => `- [ ] t${i}`).join("\n");
  const page = await on("- [ ] t0", { text: many });
  page.$("sc-pad").setSelectionRange(0, many.length);
  await send(page);
  await drain(page);
  assert.equal(page.rec.runs.length, 20);
  assert.deepEqual(plain(page.rec.toasts), [["Added 20 of 30 tasks to To-do (20 at a time)", null]]);
  const vi = await on("- [ ] t0", { text: many, locale: "vi-VN" });
  vi.$("sc-pad").setSelectionRange(0, many.length);
  await send(vi);
  await drain(vi);
  assert.deepEqual(plain(vi.rec.toasts), [["Đã thêm 20/30 việc vào To-do (mỗi lần 20)", null]]);
  // A refusal says it too.
  const no = await on("- [ ] t0", { text: many });
  no.ctl.run = () => Promise.reject(Object.assign(new Error("no"), { code: "NO_CARD" }));
  no.$("sc-pad").setSelectionRange(0, many.length);
  await send(no);
  assert.deepEqual(plain(no.rec.toasts), [["Add a To-do card to a page first (10 more not sent: 20 at a time)", null]]);
});

test("Notes send: the caret on an empty first line sends nothing of the next", async () => {
  const page = await on("- [ ]", { text: "\n- [ ] x" });
  page.$("sc-pad").setSelectionRange(0, 0);
  await send(page);
  assert.deepEqual(page.rec.runs, []);
  page.run("NotesPanels").status.caret();
  assert.equal(page.$("sc-send").hidden, true);
});

test("Notes send: once the key press is too long ago, it stops and offers to send the rest in the frame", async () => {
  const text = "- [ ] a\n- [ ] b\n- [ ] c";
  const page = await on("- [ ] a", { text });
  const ua = { isActive: true };
  page.win.navigator = { userActivation: ua };
  page.ctl.run = () => ((ua.isActive = false), (page.clock.now += 1000), Promise.resolve({ name: "To-do", title: "To-do" }));
  page.$("sc-pad").setSelectionRange(0, text.length);
  await send(page);
  // On the dashboard too, Send the rest is in the frame's own line: a toast's click activates the main window.
  assert.deepEqual(said(page), ["Added 1 of 3 to To-do", "Send the rest"]);
  assert.deepEqual(page.rec.toasts, []);
  // Its click is this frame's gesture: b goes, then c is too late again.
  await use(page, ua);
  assert.deepEqual(plain(page.rec.runs.map((r) => r[2])), ["a", "b"]);
  assert.deepEqual(said(page), ["Added 1 of 2 to To-do", "Send the rest"]);
  await use(page, ua);
  assert.deepEqual(plain(page.rec.runs.map((r) => r[2])), ["a", "b", "c"]);
  assert.deepEqual(plain(page.rec.toasts), [["Added 3 tasks to To-do", null]]);
});

test("Notes send: a run that begins without a gesture goes on, the host asking about each item", async () => {
  const text = "- [ ] a\n- [ ] b\n- [ ] c";
  const page = await on("- [ ] a", { text });
  page.win.navigator = { userActivation: { isActive: false } };
  page.$("sc-pad").setSelectionRange(0, text.length);
  await send(page);
  await drain(page);
  assert.deepEqual(plain(page.rec.runs.map((r) => r[2])), ["a", "b", "c"]);
  assert.deepEqual(said(page), [null, null]);
  assert.deepEqual(plain(page.rec.toasts), [["Added 3 tasks to To-do", null]]);
});

test("Notes send: the caret's line shows its action in the status bar; the menu and the keys sheet have both", async () => {
  const page = await on("Gọi");
  const { $ } = page;
  const box = $("sc-send");
  page.run("NotesPanels").status.caret();
  assert.equal(box.hidden, false);
  const b = box.children[0];
  assert.equal(b.textContent, "→ To-do");
  assert.equal(b.title, "Add to To-do (Ctrl+Shift+T)");
  // A click on it sends the line.
  page.fire("click", b);
  await settle();
  assert.deepEqual(plain(page.rec.runs), [["glyx.todo", "add", "Gọi lại cho Nam"]]);
  // On the dated line, Lịch âm's; on a plain one, none.
  const pad = $("sc-pad");
  const at = pad.value.indexOf("Meet");
  pad.setSelectionRange(at, at);
  page.run("NotesPanels").status.caret();
  assert.deepEqual(box.children.map((x) => x.textContent), ["→ Lunar calendar"]);
  pad.setSelectionRange(pad.value.length, pad.value.length);
  page.run("NotesPanels").status.caret();
  assert.equal(box.hidden, true);
  const menu = $("sc-menu").querySelectorAll(".mi").map((m) => m.dataset.cmd);
  assert.ok(menu.includes("toTodo") && menu.includes("toCal"));
  page.key("F1");
  assert.ok($("sc-sheet").textContent.includes("Add to To-do") && $("sc-sheet").textContent.includes("Ctrl+Shift+L"));
});
