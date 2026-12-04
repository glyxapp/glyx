// node --test test/sdk/glyx.notes-share.test.mjs
// What Notes lets the Assistant read (plugins/glyx.notes share.js, docs/extension-kinds.md §4.5):
// the notes the user marked "Assistant can read" (⋯, Info), shared in full from the app's own
// hidden frame only, at most the first 10 in the list's order, each cut at 8000 characters; a
// card or a screen never shares. The page is glyx.notes.page.mjs's: a bare VM, its clock at
// 2026-11-10 09:00 UTC, its states kept and recorded, its timers fired by hand.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";

import { plain, settle, NOW, DAY, INDEX, TEXTS, load, screen, manifest, read, DIR } from "./glyx.notes.page.mjs";

const marked = (ids, index = INDEX) => Object.fromEntries(Object.entries(index).map(([id, e]) => [id, ids.includes(id) ? { ...e, ai: NOW - DAY } : e]));
/** The page as the app's hidden frame (never drawn), its glance run as the SDK runs it at each change. */
const headless = (opts = {}) => {
  const page = load({ mode: "headless", ...opts });
  page.glance = () => page.def.glance({ state: page.w.state, config: page.config });
  return page;
};
/** The glance, then the share's second, then what was read. */
const share = async (page) => {
  page.glance();
  page.timers(1000);
  await settle();
  return plain(page.rec.shares.at(-1));
};

test("Notes share: the manifest says what it shares, in en and vi; the share.js file is loaded last", () => {
  for (const l of ["en", "vi"]) assert.ok(manifest.share.summary[l] && manifest.share.text[l], l);
  assert.match(manifest.share.text.en, /Assistant can read/);
  assert.match(manifest.share.text.vi, /Cho trợ lý đọc/);
  assert.match(read(`${DIR}index.html`), /<script src="share.js"><\/script>\r?\n<\/body>/);
});

test("Notes share: the hidden frame shares the marked notes in full, a second after a change, newest first", async () => {
  const page = headless({ index: marked(["a", "c"]) });
  page.glance();
  assert.deepEqual(page.rec.shares, [], "not at once");
  assert.deepEqual(page.live(), [1000]);
  // A burst of changes: one share.
  page.glance();
  assert.deepEqual(page.live(), [1000]);
  page.timers(1000);
  await settle();
  assert.deepEqual(plain(page.rec.shares), [{
    lines: ["2 notes the user lets you read, in full"],
    texts: [{ title: "Ghi chú họp", text: TEXTS.c }, { title: "Shopping", text: TEXTS.a }],
  }]);
  // Each text handle opened to read was let go.
  assert.ok(page.rec.released.includes("note:a") && page.rec.released.includes("note:c"));
  // Nothing changed: nothing more.
  page.glance();
  assert.deepEqual(page.live(), []);
  // A marked note edited elsewhere: shared again with its new text.
  page.remote("note:a", { text: "# Shopping\n- bread", at: NOW });
  page.remote("notes", { ...page.stored.get("notes"), a: { ...page.entry("a"), head: "Shopping", at: NOW } });
  const next = await share(page);
  assert.deepEqual(next.texts.map((x) => [x.title, x.text]), [["Shopping", "# Shopping\n- bread"], ["Ghi chú họp", TEXTS.c]]);
});

test("Notes share: unmarked, deleted or empty notes are not shared; unmarking all shares nothing", async () => {
  const index = marked(["a", "b", "c"]);
  index.b = { ...index.b, gone: NOW - 1000 };
  const page = headless({ index, texts: { ...TEXTS, c: "   " } });
  const first = await share(page);
  assert.deepEqual(first.texts.map((x) => x.title), ["Shopping"]);
  assert.deepEqual(first.lines, ["1 note the user lets you read, in full"]);
  const { ai, ...plainA } = page.entry("a");
  assert.ok(ai);
  page.remote("notes", { ...page.stored.get("notes"), a: plainA });
  assert.deepEqual(await share(page), { lines: [], texts: [] });
});

test("Notes share: at most the first 10 in the list's order (pinned first), each cut at 8000 characters", async () => {
  const index = {};
  const texts = {};
  for (let i = 0; i < 12; i++) {
    index[`n${i}`] = { title: `Note ${i}`, head: "", at: NOW - i * 1000, made: NOW - DAY, pin: i === 11 ? NOW : 0, ai: NOW - DAY };
    texts[`n${i}`] = `text ${i}`;
  }
  texts.n0 = "x".repeat(9000);
  const page = headless({ index, texts });
  const s = await share(page);
  assert.deepEqual(s.texts.map((x) => x.title), ["Note 11", "Note 0", "Note 1", "Note 2", "Note 3", "Note 4", "Note 5", "Note 6", "Note 7", "Note 8"]);
  assert.equal(s.texts[1].text.length, 8000);
  assert.match(s.texts[1].text, /^x+\n\[… cut here: the note goes on\]$/);
  assert.equal(page.run("NotesShare").markedCount(), 12);
});

test("Notes share: a card and a screen never share", async () => {
  const card = load({ index: marked(["a"]) });
  card.render();
  await settle();
  card.def.glance({ state: card.w.state, config: card.config });
  card.timers(1000);
  await settle();
  assert.deepEqual(card.rec.shares, []);
  const page = await screen({ index: marked(["a"]) });
  page.def.glance({ state: page.w.state, config: page.config });
  page.timers(1000);
  await settle();
  assert.deepEqual(page.rec.shares, []);
});

test("Notes share: ⋯ › Assistant can read marks the note (said, the row marked ✦), and unmarks it; saving keeps the mark", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const C = page.run("NotesCommands");
  const item = () => page.$("sc-menu").querySelectorAll(".mi").find((m) => m.dataset.cmd === "ai");
  assert.equal(item().getAttribute("role"), "menuitemcheckbox");
  assert.ok(page.$("sc-menu").textContent.includes("Assistant can read"));
  C.refresh();
  assert.equal(item().getAttribute("aria-checked"), "false");
  assert.equal(C.run("ai"), true);
  await settle();
  assert.equal(page.entry("a").ai, NOW);
  assert.match(page.rec.toasts.at(-1)[0], /^The Assistant can read this note/);
  page.render(["notes"]);
  await settle();
  C.refresh();
  assert.equal(item().getAttribute("aria-checked"), "true");
  const row = page.$("sc-rows").children.find((r) => r.dataset.id === "a");
  const mark = row.querySelector(".sc-rai");
  // A line icon (no ✦ glyph), named as a picture.
  assert.equal(mark.getAttribute("role"), "img");
  assert.equal(mark.hidden, false);
  assert.equal(mark.getAttribute("aria-label"), "The Assistant can read this note");
  // Typing and saving keeps it (put builds each entry from what is stored).
  page.type("# Shopping\n- milk\n- eggs\n- bread");
  page.timers();
  await settle();
  assert.equal(page.sets("a").at(-1).text, "# Shopping\n- milk\n- eggs\n- bread");
  assert.equal(page.entry("a").ai, NOW);
  // Unmarked: said, the mark gone.
  C.run("ai");
  await settle();
  assert.equal("ai" in page.entry("a"), false);
  assert.equal(page.rec.toasts.at(-1)[0], "The Assistant no longer reads this note");
  page.render(["notes"]);
  await settle();
  assert.equal(page.$("sc-rows").children.find((r) => r.dataset.id === "a").querySelector(".sc-rai").hidden, true);
});

test("Notes share: the Info panel's switch says what it means, and past the first 10 that the note is not read", async () => {
  const index = {};
  const texts = {};
  for (let i = 0; i < 11; i++) {
    index[`n${i}`] = { title: `Note ${i}`, head: "", at: NOW - i * 1000, made: NOW - DAY, pin: 0, ...(i < 10 ? { ai: NOW - DAY } : {}) };
    texts[`n${i}`] = `text ${i}`;
  }
  const page = await screen({ index, texts, prefs: { last: "n10", preview: false, info: true }, width: 1400 });
  page.S.toggleInfo(true);
  await settle();
  const sw = () => page.$("sc-ibody").querySelector("[data-ai]");
  assert.equal(sw().getAttribute("role"), "switch");
  assert.equal(sw().getAttribute("aria-checked"), "false");
  assert.match(page.$("sc-ibody").textContent, /Only the first 10 marked notes are read/);
  // On: an 11th, after the 10 newer ones, so not read now, and said so.
  page.fire("click", sw());
  await settle();
  assert.equal(page.entry("n10").ai, NOW);
  assert.match(page.rec.toasts.at(-1)[0], /^Not read now: only the first 10 marked notes are/);
  page.render(["notes"]);
  await settle();
  assert.equal(sw().getAttribute("aria-checked"), "true");
  assert.match(page.$("sc-ibody").textContent, /Not read now/);
});

test("Notes share: the words are in Vietnamese too", async () => {
  const page = await screen({ locale: "vi-VN", prefs: { last: "a", preview: false } });
  assert.ok(page.$("sc-menu").textContent.includes("Cho trợ lý đọc"));
  const STR = page.run("STR");
  for (const k of ["cAi", "iAi", "aiMark", "aiOn", "aiOffSaid", "aiNote", "aiOver", "aiLine", "aiLine1", "aiCut"]) assert.ok(STR[k].en && STR[k].vi, k);
});
