// node --test test/sdk/glyx.notes-merge.test.mjs
// Notes (plugins/glyx.notes) open in more than one page at once: what is typed is never lost and
// never replaces unseen what another page stored. The merge of two texts by lines (md.js), the
// writer's compare-and-set save that uses it, the text typed while a save is out, a save that
// fails and is tried again by itself, a card and a screen that keep an unsaved text until it is
// saved, and a title being typed when the page goes. The page is glyx.notes.page.mjs's: a bare VM,
// its states kept and recorded, its timers fired by hand. Each page has a store of its own, so
// another page's write is handed over as the host's event (page.remote, or `tell` between two).
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";

import { plain, settle, NOW, DAY, INDEX, TEXTS, load, screen } from "./glyx.notes.page.mjs";

/** The page as a card, drawn and its note loaded. */
async function card(opts = {}) {
  const page = load({ mode: "card", ...opts });
  page.render();
  await settle();
  page.render(["note"]);
  return page;
}
/** Types `text` into a card's field (all of it). */
const typeCard = (page, text) => {
  page.$("pad").value = text;
  page.$("pad").handlers.input.forEach((f) => f({}));
};
/** What `from` has stored under `key` reaches `to`, as the host tells every other page. */
const tell = (from, to, key) => to.remote(key, from.stored.get(key));
const hide = (page) => page.winL.message.forEach((f) => f({ source: page.win.parent, data: { glyx: 1, event: "context", data: { visible: false } } }));

test("Notes merge: a change one side made alone is that side's, the same change by both is made once", () => {
  const { merge } = load().Md;
  const base = "one\ntwo\nthree\nfour";
  // Nothing changed, or one side only: the other's text as it is, byte for byte.
  assert.equal(merge(base, base, base), base);
  assert.equal(merge(base, "one\nTWO\nthree\nfour", base), "one\nTWO\nthree\nfour");
  assert.equal(merge(base, base, "one\ntwo\nthree\nFOUR\nfive"), "one\ntwo\nthree\nFOUR\nfive");
  assert.equal(merge(base, "", base), "");
  assert.equal(merge(base, base, ""), "");
  // Both, in different places: each line from the side that changed it, also lines next to each other.
  assert.equal(merge(base, "ONE\ntwo\nthree\nfour", "one\ntwo\nthree\nFOUR"), "ONE\ntwo\nthree\nFOUR");
  assert.equal(merge(base, "one\nTWO\nthree\nfour", "one\ntwo\nTHREE\nfour"), "one\nTWO\nTHREE\nfour");
  assert.equal(merge(base, "zero\none\ntwo\nthree\nfour", "one\ntwo\nfour"), "zero\none\ntwo\nfour");
  // The same change on both sides once.
  assert.equal(merge(base, "one\nTWO\nthree\nfour", "one\nTWO\nthree\nfour"), "one\nTWO\nthree\nfour");
  assert.equal(merge(base, `${base}\nfive`, `${base}\nfive\nsix`), `${base}\nfive\nsix`);
  assert.equal(merge(base, "one\nfour", "one\nfour"), "one\nfour");
});

test("Notes merge: both add at the end, the usual case, keeps both, mine first", () => {
  const { merge } = load().Md;
  // Typing at the bottom while a capture adds a line.
  assert.equal(merge("- a", "- a\n- typed", "- a\n- captured"), "- a\n- typed\n- captured");
  // On the last line itself, unfinished when the capture came: the line as typed, then the capture.
  assert.equal(merge("- a\nhel", "- a\nhello", "- a\nhel\n- captured"), "- a\nhello\n- captured");
  assert.equal(merge("- a\nhel", "- a\nhel\n- captured", "- a\nhello"), "- a\nhello\n- captured");
  // Several lines each, and more typed after a merge.
  assert.equal(merge("x", "x\n1\n2", "x\n3\n4"), "x\n1\n2\n3\n4");
  assert.equal(merge("x\n1\n3", "x\n1\n2\n3", "x\n1\n3\n4"), "x\n1\n2\n3\n4");
});

test("Notes merge: the same lines changed differently keep both sides, with no marks; a deleted line the other edited stays as edited", () => {
  const { merge } = load().Md;
  assert.equal(merge("a\nb\nc", "a\nmine\nc", "a\ntheirs\nc"), "a\nmine\ntheirs\nc");
  // What the two begin or end with alike is there once.
  assert.equal(merge("a\nb\nc", "a\nnew\nmine\nc", "a\nnew\ntheirs\nc"), "a\nnew\nmine\ntheirs\nc");
  assert.equal(merge("a\nb\nc", "a\nmine\nend\nc", "a\ntheirs\nend\nc"), "a\nmine\ntheirs\nend\nc");
  // One side deletes the line the other edits: the edit stays, either way round.
  assert.equal(merge("a\nb\nc", "a\nc", "a\nb edited\nc"), "a\nb edited\nc");
  assert.equal(merge("a\nb\nc", "a\nb edited\nc", "a\nc"), "a\nb edited\nc");
  // One side clears the note while the other adds to it: what was added stays.
  assert.equal(merge("a\nb", "", "a\nb\nlate"), "late");
  assert.equal(merge("a\nb", "a\nb\nlate", ""), "late");
  // Nothing typed is ever dropped: every line either side wrote is in the result.
  const mine = "a\nmine 1\nc\nmine 2";
  const theirs = "theirs 0\na\ntheirs 1\ntheirs 2";
  const both = merge("a\nb\nc", mine, theirs).split("\n");
  for (const l of ["mine 1", "mine 2", "theirs 0", "theirs 1", "theirs 2"]) assert.ok(both.includes(l), l);
});

test("Notes merge: an empty base, CRLF beside LF, and a text with no newline at its end", () => {
  const { merge } = load().Md;
  // Nothing to start from (a new note typed in on two pages): both, mine first; the same once.
  assert.equal(merge("", "mine", "theirs"), "mine\ntheirs");
  assert.equal(merge("", "same", "same"), "same");
  assert.equal(merge("", "x\ny", "x\nz"), "x\ny\nz");
  assert.equal(merge("", "", "theirs"), "theirs");
  // A stored text with CRLF, the field's with LF (a text field gives LF): the same lines, so only
  // the real changes count, and no line is there twice.
  assert.equal(merge("a\r\nb\r\n", "a\nb\nc\n", "a\r\nb\r\nd\r\n"), "a\nb\nc\nd\r\n");
  assert.equal(merge("a\r\nb", "a\nB", "a\r\nb\r\nc"), "a\nB\nc");
  // The newline at the end is merged as a line is: the side that changed it has its way.
  assert.equal(merge("a\nb", "a\nb\n", "a\nb\nc"), "a\nb\nc\n");
  assert.equal(merge("a\nb\n", "a\nb\nmine\n", "a\nb\n- theirs"), "a\nb\nmine\n- theirs");
  assert.equal(merge("a\nb\n", "a\nb\nmine\n", "a\nb\ntheirs\n"), "a\nb\nmine\ntheirs\n");
  assert.equal(merge("a\n", "a", "a\nb\n"), "a\nb");
  // A blank line is a line like another.
  assert.equal(merge("a\n\nb", "a\n\nb\n\nmine", "top\na\n\nb"), "top\na\n\nb\n\nmine");
});

test("Notes merge: two long texts merge fast; the caret stays in the text where it was", () => {
  const { merge, moved } = load().Md;
  const lines = Array.from({ length: 4000 }, (_, i) => `line ${i}`);
  const mine = lines.map((l, i) => (i % 7 ? l : `${l} (mine)`));
  const theirs = [...lines, "theirs"];
  const from = Date.now();
  const out = merge(lines.join("\n"), mine.join("\n"), theirs.join("\n")).split("\n");
  assert.ok(Date.now() - from < 2000);
  assert.equal(out.length, 4001);
  assert.equal(out[0], "line 0 (mine)");
  assert.equal(out.at(-1), "theirs");
  // Before what changed a caret stays, after it it moves along, inside it it goes to its end.
  assert.equal(moved(3, "abcdef", "abcdef\nmore"), 3);
  assert.equal(moved(6, "abcdef", "abcdef\nmore"), 6);
  assert.equal(moved(5, "abcdef", "top\nabcdef"), 9);
  assert.equal(moved(2, "abcd", "aXd"), 2);
  assert.equal(moved(4, "abcd", "abcd"), 4);
});

test("Notes merge: two pages typing in one note both keep their text, and end with the same one", async () => {
  const win = await screen();
  const onCard = await card({ config: { name: "c" } });
  assert.equal(onCard.$("pad").value, TEXTS.c);
  // Both hold unsaved text: the screen added a line, the card rewrote the first one.
  win.type(`${TEXTS.c}\nfrom the screen`);
  typeCard(onCard, "Ghi chú họp (thứ ba)\nđồ ăn");
  // The screen saves first; the card hears of it while it still holds its own, which stays.
  win.timers(500);
  await settle();
  tell(win, onCard, "note:c");
  assert.equal(onCard.$("pad").value, "Ghi chú họp (thứ ba)\nđồ ăn");
  // The card's save finds the screen's text stored: both are in what it stores, and in its field.
  onCard.timers(500);
  await settle();
  const both = "Ghi chú họp (thứ ba)\nđồ ăn\nfrom the screen";
  assert.equal(onCard.stored.get("note:c").text, both);
  assert.equal(onCard.$("pad").value, both);
  assert.equal(onCard.St.writers.values().next().value.dirty, false);
  // The entry is made from the text stored, not from the text the card sent.
  assert.equal(onCard.entry("c").head, "Ghi chú họp (thứ ba)");
  assert.equal(onCard.entry("c").snip, "đồ ăn");
  assert.match(onCard.$("saved").textContent, /^Saved/);
  // The screen, with nothing unsaved, takes it: both show the stored text.
  tell(onCard, win, "note:c");
  assert.equal(win.$("sc-pad").value, both);
  assert.equal(win.S.writer.dirty, false);
  // Each next key goes on from it.
  win.type(`${both}!`);
  win.timers(500);
  await settle();
  assert.equal(win.stored.get("note:c").text, `${both}!`);
});

test("Notes merge: a page still running the old code writes over the note; the next save here merges with it", async () => {
  const page = await screen();
  page.type(`${TEXTS.c}\nmine`);
  // The old writer's plain set of its whole text, made from the same start.
  page.remote("note:c", { text: `first of all\n${TEXTS.c}`, at: NOW + 1 });
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:c").text, `first of all\n${TEXTS.c}\nmine`);
  assert.equal(page.$("sc-pad").value, `first of all\n${TEXTS.c}\nmine`);
});

test("Notes merge: a line captured to the Inbox while it is typed in elsewhere: both stay", async () => {
  const index = { inbox: { title: "Inbox", head: "a", at: NOW - DAY, made: NOW - DAY, pin: 0 } };
  const win = await screen({ index, texts: { inbox: "- a" } });
  const hidden = load({ mode: "headless", index, texts: { inbox: "- a" } });
  assert.equal(win.S.view.sel, "inbox");
  // Typed on the screen, not saved yet; the palette's capture runs in the hidden frame.
  win.type("- a\n- typing");
  assert.deepEqual(plain(await hidden.commands.capture({ text: "call Nam back" })), { say: "Added to Inbox" });
  tell(hidden, win, "note:inbox");
  assert.equal(win.$("sc-pad").value, "- a\n- typing");
  win.timers(500);
  await settle();
  assert.equal(win.stored.get("note:inbox").text, "- a\n- typing\n- call Nam back");
  assert.equal(win.$("sc-pad").value, "- a\n- typing\n- call Nam back");
  assert.equal(win.$("sc-saved").textContent.includes("Updated from another window"), true);
  // The other way round: the screen saved first, the capture adds to what it stored.
  win.type("- a\n- typing\n- call Nam back\n- more");
  win.timers(500);
  await settle();
  tell(win, hidden, "note:inbox");
  await hidden.commands.capture({ text: "second" });
  assert.equal(hidden.stored.get("note:inbox").text, "- a\n- typing\n- call Nam back\n- more\n- second");
  tell(hidden, win, "note:inbox");
  assert.equal(win.$("sc-pad").value, "- a\n- typing\n- call Nam back\n- more\n- second");
});

test("Notes merge: what is typed while a save that merges is on its way is kept, on the merged text, the caret with it", async () => {
  const page = await screen();
  const { $, S } = page;
  const pad = $("sc-pad");
  page.type(`${TEXTS.c}\nmine`);
  page.remote("note:c", { text: `${TEXTS.c}\n- theirs`, at: NOW + 1 });
  // The save is sent, and finds the other page's line: the two are stored merged. Its answer waits.
  page.ctl.casGated = true;
  page.timers(500);
  await settle();
  assert.equal(S.writer.saving, true);
  assert.equal(page.stored.get("note:c").text, `${TEXTS.c}\nmine\n- theirs`);
  // Typed meanwhile, on the text the field still shows.
  page.type(`${TEXTS.c}\nmine and more`);
  assert.equal(pad.selectionStart, `${TEXTS.c}\nmine and more`.length);
  page.ctl.casGated = false;
  page.release();
  await settle();
  // The field has the merged text with what was typed since, the caret still after "more".
  assert.equal(pad.value, `${TEXTS.c}\nmine and more\n- theirs`);
  assert.equal(S.writer.text, pad.value);
  assert.deepEqual([pad.selectionStart, pad.selectionEnd], [`${TEXTS.c}\nmine and more`.length, `${TEXTS.c}\nmine and more`.length]);
  assert.equal(S.writer.dirty, true);
  // Said for a moment on the status bar, which then says it is still saving.
  assert.match($("sc-saved").textContent, /^Updated from another window/);
  page.timers(3000);
  assert.match($("sc-saved").textContent, /^Saving…/);
  // Its own save follows, and stores exactly what the field shows.
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:c").text, `${TEXTS.c}\nmine and more\n- theirs`);
  assert.equal(page.entry("c").snip, "đồ ăn");
  assert.equal(S.writer.dirty, false);
  // One save at a time: a key during a save waits for its end, then is saved.
  page.ctl.casGated = true;
  page.type("one");
  page.timers(500);
  await settle();
  page.type("one two");
  page.timers(500);
  await settle();
  assert.equal(page.sets("c").at(-1).text, "one");
  page.ctl.casGated = false;
  page.release();
  await settle();
  assert.equal(page.stored.get("note:c").text, "one two");
  assert.equal(S.writer.dirty, false);
});

test("Notes merge: a merge past the limit is not stored and not cut: the field shows it all, and says so until it is shortened", async () => {
  const long = "x".repeat(19960);
  const page = await screen({ texts: { ...TEXTS, c: long } });
  const { $, S } = page;
  page.type(`${long}\n${"m".repeat(25)}`);
  page.remote("note:c", { text: `${long}\n${"t".repeat(25)}`, at: NOW + 1 });
  page.timers(500);
  await settle();
  // The other page's text stays stored, whole; this page's field has both.
  assert.equal(page.stored.get("note:c").text, `${long}\n${"t".repeat(25)}`);
  assert.equal($("sc-pad").value, `${long}\n${"m".repeat(25)}\n${"t".repeat(25)}`);
  assert.equal($("sc-pad").value.length, 20012);
  assert.equal(S.writer.dirty, true);
  assert.equal(S.writer.failed, "TOO_LONG");
  // No timer tries it again: only the user can shorten it.
  assert.deepEqual(page.live().filter((ms) => ms >= 2000 && ms !== 3000), []);
  page.timers(3000);
  assert.match($("sc-saved").textContent, /^Not saved: over 20,000 characters, shorten the note/);
  // Leaving the field changes nothing: it is not cut, and nothing at all is written.
  const writes = page.rec.writes.length;
  page.fire("focusout", $("sc-pad"));
  page.winL.pagehide.forEach((f) => f());
  await settle();
  assert.equal(page.rec.writes.length, writes);
  assert.equal(page.stored.get("note:c").text, `${long}\n${"t".repeat(25)}`);
  assert.equal(page.stored.get("note:c").at, NOW + 1);
  assert.equal($("sc-pad").value.length, 20012);
  // Shortened, it is saved, both pages' lines in it.
  page.type(`short\n${"m".repeat(25)}\n${"t".repeat(25)}`);
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:c").text, `short\n${"m".repeat(25)}\n${"t".repeat(25)}`);
  assert.equal(S.writer.failed, null);
  assert.match($("sc-saved").textContent, /^Saved/);
});

test("Notes merge: a save that fails is tried again by itself, later each time, until it is saved", async () => {
  const page = await screen();
  const { $, S } = page;
  const retries = () => page.live().filter((ms) => ms >= 2000 && ms !== 3000);
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "INTERNAL" : null);
  page.type("words for later");
  page.timers(500);
  await settle();
  assert.equal(S.writer.dirty, true);
  assert.match($("sc-saved").textContent, /^Not saved Retry$/);
  // 2 s, 5 s, 15 s, then every 30 s.
  for (const ms of [2000, 5000, 15000, 30000, 30000]) {
    assert.deepEqual(retries(), [ms]);
    page.timers(ms);
    await settle();
  }
  assert.equal(page.stored.get("note:c").text, TEXTS.c);
  // The host takes writes again: the next try saves, and nothing waits any more.
  page.ctl.failing = null;
  page.timers(30000);
  await settle();
  assert.equal(page.stored.get("note:c").text, "words for later");
  assert.equal(page.entry("c").head, "words for later");
  assert.equal(S.writer.dirty, false);
  assert.deepEqual(retries(), []);
  assert.match($("sc-saved").textContent, /^Saved/);
  // A failure after a save starts from 2 s again; a full store, which a try soon after cannot
  // lift, is tried every 30 s from the first.
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "TIMEOUT" : null);
  page.type("again");
  page.timers(500);
  await settle();
  assert.deepEqual(retries(), [2000]);
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "QUOTA_EXCEEDED" : null);
  page.timers(2000);
  await settle();
  assert.deepEqual(retries(), [30000]);
  assert.match($("sc-saved").textContent, /^Not saved: storage is full/);
  // An entry the host refuses is a failed save too: the text, written with it in one go, is not
  // kept either (docs/sync.md §7.10), and both are sent again.
  page.ctl.failing = (key, op) => (key === "notes" && op === "patch" ? "INTERNAL" : null);
  page.timers(30000);
  await settle();
  assert.equal(page.stored.get("note:c").text, "words for later");
  assert.equal(page.entry("c").head, "words for later");
  assert.equal(S.writer.dirty, true);
  page.ctl.failing = null;
  page.timers();
  await settle();
  assert.equal(page.entry("c").head, "again");
  assert.equal(S.writer.dirty, false);
  // A writer that is closed tries no more.
  const wr = page.St.writer("b");
  await settle();
  page.ctl.failing = () => "INTERNAL";
  wr.input("never saved");
  await wr.flush();
  assert.deepEqual(retries(), [2000]);
  wr.close();
  assert.deepEqual(retries(), []);
});

test("Notes merge: a card that moves to another note keeps the text it could not save, and saves it later", async () => {
  const page = await card();
  const pad = page.$("pad");
  assert.equal(pad.value, TEXTS.c);
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "INTERNAL" : null);
  typeCard(page, `${TEXTS.c}\nnot saved yet`);
  page.timers(500);
  await settle();
  assert.match(page.$("saved").textContent, /^Not saved$/);
  // Note b is pinned elsewhere, and the card's draw (held 30 s at most) follows it.
  page.remote("notes", { ...INDEX, b: { ...INDEX.b, pin: NOW } });
  page.render(["state.notes"]);
  await settle();
  assert.equal(pad.value, TEXTS.b);
  // c's writer lives on with its text, and goes on trying.
  assert.equal(page.St.writers.size, 2);
  assert.ok(!page.rec.released.includes("note:c"));
  assert.equal(page.stored.get("note:c").text, TEXTS.c);
  assert.ok(page.live().some((ms) => ms === 5000));
  // The footer is b's: nothing of c's saving shows on it.
  assert.doesNotMatch(page.$("saved").textContent, /Not saved/);
  page.ctl.failing = null;
  page.timers(5000);
  await settle();
  assert.equal(page.stored.get("note:c").text, `${TEXTS.c}\nnot saved yet`);
  assert.equal(page.entry("c").snip, "đồ ăn");
  // Saved, it is let go: no writer is left behind.
  assert.equal(page.St.writers.size, 1);
  assert.ok(page.rec.released.includes("note:c"));
  assert.equal(pad.value, TEXTS.b);

  // Shown again before it is saved, the note has its unsaved text back, and saves it.
  const back = await card();
  back.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "INTERNAL" : null);
  typeCard(back, "typed, then away and back");
  back.timers(500);
  await settle();
  back.remote("notes", { ...INDEX, b: { ...INDEX.b, pin: NOW } });
  back.render(["state.notes"]);
  await settle();
  back.remote("notes", INDEX);
  back.render(["state.notes"]);
  assert.equal(back.$("pad").value, "typed, then away and back");
  assert.equal(back.def.hold(), true);
  await settle();
  // b's writer, with nothing unsaved, was closed at once.
  assert.equal(back.St.writers.size, 1);
  assert.ok(back.rec.released.includes("note:b"));
  back.ctl.failing = null;
  back.timers();
  await settle();
  assert.equal(back.stored.get("note:c").text, "typed, then away and back");
  assert.equal(back.St.writers.size, 1);
  assert.match(back.$("saved").textContent, /^Saved/);

  // The same for a named note deleted elsewhere and brought back by its Undo: the card, read-only
  // meanwhile, has the unsaved text again.
  const named = await card({ config: { name: "a" } });
  named.ctl.failing = (key, op) => (key === "note:a" && op === "cas" ? "INTERNAL" : null);
  typeCard(named, "typed before the delete");
  named.timers(500);
  await settle();
  named.remote("notes", { ...INDEX, a: { ...INDEX.a, gone: NOW } });
  named.render(["state.notes"]);
  await settle();
  assert.equal(named.$("pad").readOnly, true);
  assert.equal(named.St.writers.size, 1);
  named.remote("notes", INDEX);
  named.render(["state.notes"]);
  assert.equal(named.$("pad").value, "typed before the delete");
  assert.equal(named.$("pad").readOnly, false);
  assert.equal(named.St.writers.size, 1);
});

test("Notes merge: the screen keeps a note left unsaved the same way, and lets its writer go once saved", async () => {
  const page = await screen();
  const { $, S } = page;
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "INTERNAL" : null);
  page.type("left unsaved");
  S.select("a");
  await settle();
  assert.equal(S.view.unsaved.size, 1);
  // Its row's dot says so, and goes when the text is saved.
  const dot = () => $("sc-rows").children.find((r) => r.dataset.id === "c").querySelector(".sc-rdot").dataset.state;
  assert.equal(dot(), "err");
  assert.equal(page.stored.get("note:c").text, TEXTS.c);
  page.ctl.failing = null;
  page.timers(2000);
  await settle();
  assert.equal(page.stored.get("note:c").text, "left unsaved");
  assert.equal(S.view.unsaved.size, 0);
  assert.equal(page.St.writers.size, 1);
  assert.ok(page.rec.released.includes("note:c"));
  assert.equal(dot(), "");
  // Chosen again while its save is still out: the same writer, so nothing typed since is lost.
  page.ctl.casGated = true;
  S.select("c");
  await settle();
  page.type("left unsaved, twice");
  S.select("a");
  S.select("c");
  page.type("left unsaved, twice, and typed on");
  page.ctl.casGated = false;
  page.release();
  await settle();
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:c").text, "left unsaved, twice, and typed on");
  assert.equal($("sc-pad").value, "left unsaved, twice, and typed on");
});

test("Notes merge: a note deleted with a text that could not be saved is not brought back by that text; Undo saves it", async () => {
  const page = await screen();
  const { $, S } = page;
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "QUOTA_EXCEEDED" : null);
  page.type("could not be saved");
  page.timers(500);
  await settle();
  let answer;
  page.ctl.toast = () => new Promise((r) => (answer = r));
  const undone = S.del();
  await settle();
  assert.equal(page.entry("c").gone, NOW);
  // Room is made, and the page's tries and its blur come: the note stays deleted while Undo is on.
  page.ctl.failing = null;
  page.timers(30000);
  page.winL.blur.forEach((f) => f());
  await settle();
  assert.equal(page.entry("c").gone, NOW);
  assert.equal(page.stored.get("note:c").text, TEXTS.c);
  answer(true);
  assert.equal(await undone, "undone");
  await settle();
  assert.equal(page.entry("c").gone, undefined);
  assert.equal(S.view.sel, "c");
  assert.equal($("sc-pad").value, "could not be saved");
  assert.equal(page.stored.get("note:c").text, "could not be saved");
  // Deleted for good, the text goes with the note, and its writer.
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "QUOTA_EXCEEDED" : null);
  page.type("nor this");
  page.timers(500);
  await settle();
  const done = S.del();
  await settle();
  page.ctl.failing = null;
  answer(false);
  assert.equal(await done, true);
  page.timers();
  await settle();
  assert.equal(page.stored.has("note:c"), false);
  assert.equal(page.entry("c"), undefined);
  assert.equal(S.view.unsaved.size, 0);
});

test("Notes merge: a page that closes sends its text at once, merged with what it last heard was stored", async () => {
  const page = await screen();
  page.type(`${TEXTS.c}\nlast words`);
  page.remote("note:c", { text: `${TEXTS.c}\n- from the card`, at: NOW + 1 });
  const before = page.rec.writes.length;
  page.winL.pagehide.forEach((f) => f());
  // Both writes left before the listener returned: no answer is waited for.
  assert.deepEqual(page.rec.writes.slice(before).map(([k, op]) => `${k} ${op}`), ["note:c set", "notes patch"]);
  assert.equal(page.stored.get("note:c").text, `${TEXTS.c}\nlast words\n- from the card`);
  assert.equal(page.entry("c").at, NOW);
  // Also while a save was on its way: the text as it is now leaves too.
  const busy = await screen();
  busy.ctl.casGated = true;
  busy.type("first");
  busy.timers(500);
  await settle();
  busy.type("first, then more");
  busy.winL.pagehide.forEach((f) => f());
  assert.equal(busy.stored.get("note:c").text, "first, then more");
  // The page lived on after all (it was only hidden): its writer is as the last save left it.
  busy.ctl.casGated = false;
  busy.release();
  await settle();
  assert.equal(busy.S.writer.dirty, false);
  assert.equal(busy.S.writer.saving, false);
  assert.equal(busy.$("sc-pad").value, "first, then more");
  assert.equal(busy.stored.get("note:c").text, "first, then more");
  assert.equal(busy.entry("c").head, "first, then more");
});

test("Notes merge: a title being typed is committed when the page is hidden or closes; Esc still takes it back", async () => {
  for (const leave of [(p) => p.winL.pagehide.forEach((f) => f()), hide, (p) => p.winL.blur.forEach((f) => f())]) {
    const page = await screen();
    const title = page.$("sc-title");
    page.key("F2");
    assert.equal(page.doc.activeElement, title);
    title.value = "Meeting notes";
    leave(page);
    await settle();
    assert.equal(page.entry("c").title, "Meeting notes");
    // Once: the field's own focusout then finds nothing to commit.
    const writes = page.rec.writes.length;
    page.fire("focusout", title);
    assert.equal(page.rec.writes.length, writes);
  }
  // Esc on the dashboard closes the screen: a title in the field is committed first; in the
  // field itself Esc takes the typing back, and nothing is committed after it.
  const page = await screen();
  const title = page.$("sc-title");
  page.key("F2");
  title.value = "Kept";
  await page.S.close();
  assert.equal(page.entry("c").title, "Kept");
  title.value = "Dropped";
  page.key("Escape");
  assert.equal(title.value, "Kept");
  page.winL.pagehide.forEach((f) => f());
  await settle();
  assert.equal(page.entry("c").title, "Kept");
});

test("Notes merge: a note's text and its entry are one write, made over another page's text when it meets one", async () => {
  const page = await screen();
  page.type("one write");
  page.timers(500);
  await settle();
  assert.ok(page.rec.together >= 1, "sent with host.states.write");
  assert.equal(page.stored.get("note:c").text, "one write");
  assert.equal(page.entry("c").head, "one write");
  // Another page wrote first, twice: read again and made over theirs, still one write each time.
  const before = page.rec.together;
  page.ctl.casConflicts = 2;
  page.type("one write, again");
  page.timers(500);
  await settle();
  assert.equal(page.rec.together - before, 3);
  assert.equal(page.stored.get("note:c").text, "one write, again");
  assert.equal(page.entry("c").head, "one write, again");
});
