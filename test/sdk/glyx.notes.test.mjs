// node --test test/sdk/glyx.notes.test.mjs
// Notes (plugins/glyx.notes) as a mini app: its page (glyx.notes.page.mjs) runs in
// a bare VM over a small DOM, with a host whose states keep what is written (a map's entries set
// whole, as the host does) and record it, its timers recorded and fired by hand and its clock
// pinned at 2026-11-10 09:00 UTC. The 0.1 notes carried over (through the def, and through the
// real SDK), the saving (when, in which order, every moment it cannot wait, a refused write),
// delete with Undo and the purge's order, the search, the Markdown, the keys, and the card.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import vm from "node:vm";
import { readdirSync } from "node:fs";

import { read, DIR, manifest, HTML, FILES, EAGER, SCREEN, plain, settle, NOW, DAY, INDEX, TEXTS, load, noteRows, rowIds, screen } from "./glyx.notes.page.mjs";

test("Notes: the manifest makes it a mini app, a card and a screen, with its notes as three states", () => {
  assert.equal(manifest.apiVersion, 3);
  assert.equal(manifest.version, "0.8.0");
  assert.deepEqual(manifest.contributes.apps, [{ id: "notes", name: { en: "Notes", vi: "Ghi chú" }, widget: {}, screen: { entry: "index.html", route: "notes", surfaces: ["page", "window"] } }]);
  // Quick capture from the palette (WP3): the Inbox's line and the day's note, with their prefixes.
  assert.deepEqual(manifest.contributes.commands.map((c) => [c.id, c.prefix, !!c.input, !!c.input.optional]), [["capture", ["note", "ghi"], true, false], ["today", ["today", "homnay"], true, true]]);
  for (const c of manifest.contributes.commands) for (const l of ["en", "vi"]) assert.ok(c.label[l] && c.input.placeholder[l], `${c.id} ${l}`);
  assert.match(manifest.contributes.apps[0].id, /^[a-z0-9-]{1,32}$/);
  // The texts where 0.1 kept them, the index beside them, and the screen's options.
  assert.deepEqual(Object.keys(manifest.state), ["note", "notes", "prefs"]);
  assert.equal(manifest.state.note.key, "note:*");
  assert.equal(manifest.state.note.shape, undefined);
  assert.deepEqual([manifest.state.notes.shape, manifest.state.notes.kind, manifest.state.notes.key], ["map", "user", undefined]);
  assert.match(manifest.state.notes.count.en, /\{n\}/);
  // No old key is obsolete: they are the notes' texts.
  assert.equal(manifest.obsolete, undefined);
  // The shell's Open Notes replaces the large panel; the card follows the note pick chooses.
  assert.deepEqual(Object.keys(manifest.actions), ["copy", "clear"]);
  assert.equal(manifest.config.name.default, "");
  // The options say what an unnamed card shows, in pick's order: the pinned note, then 0.1's
  // "default" (what a carried-over card shows even with no entry), then the latest.
  const { Md } = load();
  const v01 = { a: { at: 9, v01: 1 } };
  assert.equal(Md.pick({ ...v01, p: { at: 1, pin: 5 } }, ""), "p");
  assert.equal(Md.pick(v01, ""), "default");
  assert.equal(Md.pick({ a: { at: 9 } }, ""), "a");
  for (const [lang, words] of [["en", ["pinned", "first", "latest"]], ["vi", ["đã ghim", "đầu tiên", "mới nhất"]]]) {
    const label = manifest.config.name.label[lang];
    const at = words.map((w) => label.indexOf(w));
    assert.ok(at.every((i, n) => i > (n ? at[n - 1] : -1)), `${lang}: ${label}`);
  }
  assert.deepEqual(manifest.presets[0].config, { name: "scratch", mono: true });
  // md.js before what uses it. The screen's files are not loaded by the page but named on main.js's
  // <script> (data-screen), in the order they ran in when every frame loaded them; nothing in
  // the screen is a part the SDK may switch off.
  const order = [...HTML.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["/_sdk/glyx-sdk.js", "md.js", "strings.js", "store.js", "main.js", "quick.js", "share.js"]);
  assert.deepEqual(order.slice(1), EAGER);
  assert.deepEqual(SCREEN, ["screen.css", "fmt.js", "editor.js", "commands.js", "panels.js", "screen.js", "send.js"]);
  assert.equal(FILES.length, 12);
  const scr = HTML.slice(HTML.indexOf('<main id="screen"'), HTML.indexOf("</main>"));
  assert.doesNotMatch(scr, /data-part|data-min-|data-fit/);
  // The card's glance rules and its old panel height stay out of a screen.
  for (const css of [HTML, read(`${DIR}screen.css`)]) {
    assert.doesNotMatch(css, /data-mode="panel"\] \.pad\{min-height/);
    assert.doesNotMatch(css, /^\s*html:is\(\[data-h/m);
  }
  // The preview is made of nodes, never HTML text.
  for (const f of FILES) assert.doesNotMatch(read(`${DIR}${f}`), /innerHTML|outerHTML|insertAdjacentHTML/, f);
});

test("Notes: 0.1's notes carry over by their names, an emptied one too, each marked as 0.1's", () => {
  const { def } = load();
  const { legacy, migrate, atOf } = def.state.notes;
  // 0.1's key rule: a card with no name (or blank) had note:default.
  assert.deepEqual(plain(legacy({ name: "" })), ["note:default", "note:scratch"]);
  assert.deepEqual(plain(legacy({})), ["note:default", "note:scratch"]);
  assert.deepEqual(plain(legacy({ name: " scratch " })), ["note:scratch", "note:default"]);
  assert.deepEqual(plain(legacy({ name: "work" })), ["note:work", "note:default", "note:scratch"]);
  const T = NOW - 5 * DAY;
  const out = migrate({ "note:default": { text: "# Hi\nx", at: T }, "note:scratch": { text: "  \n", at: T }, "note:work": { text: "ls -la" }, "note:odd": { at: T } }, 0);
  // The id is the old name, so note:<name> is the note's text as it stands. 0.1 wrote a key only
  // once typed in: an empty one was cleared, and is still its card's note.
  assert.deepEqual(plain(out), {
    default: { title: "", head: "Hi", at: T, made: T, pin: 0, v01: 1 },
    scratch: { title: "", head: "", at: T, made: T, pin: 0, v01: 1 },
    work: { title: "", head: "ls -la", at: NOW, made: NOW, pin: 0, v01: 1 },
  });
  const later = { x: { title: "", head: "", at: 1, made: 1, pin: 0 } };
  assert.equal(migrate(later, 1), later);
  assert.equal(atOf({ at: 5, made: 3 }), 3);
});

/** A page running the real SDK; the test plays the shell (as test/sdk/state.test.mjs). */
function sdkPage() {
  const calls = [];
  const waiting = [];
  const onMessage = [];
  const el = () => ({ dataset: {}, style: { setProperty() {} }, toggleAttribute() {} });
  const win = {
    console, navigator: { language: "en" },
    document: { visibilityState: "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener: (type, cb) => type === "message" && onMessage.push(cb),
    setTimeout, clearTimeout,
  };
  win.window = win;
  win.parent = {
    postMessage(msg) {
      if (typeof msg.id !== "number") return;
      calls.push(JSON.parse(JSON.stringify(msg)));
      waiting.splice(0).forEach((w) => w());
    },
  };
  vm.createContext(win);
  vm.runInContext(read("../../sdk/glyx-sdk.js"), win);
  const send = (data) => onMessage.forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance: "notes-1", frame: "card:1", mode: "card" } });
  async function next(method) {
    for (;;) {
      const i = calls.findIndex((c) => c.method === method && !c.answered);
      if (i >= 0) return Object.assign(calls[i], { answered: true });
      await new Promise((r) => waiting.push(r));
    }
  }
  return { host: win.host, calls, next, reply: (call, result) => send({ id: call.id, ok: true, result }) };
}

test("Notes: through the SDK, the index is made from the old keys, and later opens add what it lacks", async () => {
  const { def } = load();
  const opts = { default: {}, legacy: def.state.notes.legacy, migrate: def.state.notes.migrate };
  const row = (value, rev) => [{ name: "notes", key: "notes", storageKey: "notes", shape: "map", version: 1, value, v: 1, rev, epoch: "e1" }];
  const T = NOW - 3 * DAY;
  // Nothing stored: the card's note and the Scratchpad's are read; the cleared one is a note too.
  const p = sdkPage();
  const opened = p.host.state("notes", opts);
  p.reply(await p.next("state.load"), row(null, 0));
  p.reply(await p.next("config"), { name: "", mono: false });
  const reads = [await p.next("state.legacy"), await p.next("state.legacy")];
  assert.deepEqual(reads.map((r) => r.args.key), ["note:default", "note:scratch"]);
  p.reply(reads[0], { text: "Hello\nworld", at: T });
  p.reply(reads[1], { text: "   ", at: T });
  const cas = await p.next("state.cas");
  assert.deepEqual(cas.args.value, { default: { title: "", head: "Hello", at: T, made: T, pin: 0, v01: 1 }, scratch: { title: "", head: "", at: T, made: T, pin: 0, v01: 1 } });
  p.reply(cas, { rev: 1, epoch: "e1", value: cas.args.value });
  assert.deepEqual(plain((await opened).value), cas.args.value);

  // Stored without the Scratchpad's note: a Scratchpad card adds it, the other entries kept.
  const q = sdkPage();
  const has = { default: { title: "Mine", head: "Hello", at: T, made: T, pin: T } };
  const second = q.host.state("notes", opts);
  q.reply(await q.next("state.load"), row(has, 4));
  q.reply(await q.next("config"), { name: "scratch", mono: true });
  const r2 = [await q.next("state.legacy"), await q.next("state.legacy")];
  assert.deepEqual(r2.map((r) => r.args.key), ["note:scratch", "note:default"]);
  q.reply(r2[0], { text: "ls -la", at: T + 1 });
  q.reply(r2[1], { text: "Hello\nworld", at: T });
  const add = await q.next("state.cas");
  assert.deepEqual([add.args.rev, add.args.value], [4, { ...has, scratch: { title: "", head: "ls -la", at: T + 1, made: T + 1, pin: 0, v01: 1 } }]);
  q.reply(add, { rev: 5, epoch: "e1", value: add.args.value });
  await second;

  // An entry it has (even one deleted, its Undo running) is never brought back.
  const z = sdkPage();
  const gone = { default: { ...has.default, gone: NOW } };
  const third = z.host.state("notes", opts);
  z.reply(await z.next("state.load"), row(gone, 6));
  z.reply(await z.next("config"), { name: "" });
  z.reply(await z.next("state.legacy"), { text: "Hello", at: T });
  z.reply(await z.next("state.legacy"), null);
  assert.deepEqual(plain((await third).value), gone);
  assert.ok(!z.calls.some((c) => c.method === "state.cas"));
});

test("Notes: the first line names a note, unmarked; the search folds accents; pinned first", () => {
  const { Md } = load();
  assert.equal(Md.headOf("\n\n## **Plan** for _today_ ##\nmore"), "Plan for today");
  assert.equal(Md.headOf("```\ncode\n```"), "code");
  assert.equal(Md.headOf("- [x] [Docs](https://glyx.org) `x`"), "Docs x");
  assert.equal(Md.headOf("1. one"), "one");
  assert.equal([...Md.headOf("ừ".repeat(300))].length, 120);
  assert.equal(Md.fold("Ghi chú ĐỒ Ăn"), "ghi chu do an");
  const e = { title: "", head: "Ghi chú họp" };
  assert.ok(Md.matches(e, "", "ghi chu"));
  assert.ok(Md.matches(e, "đồ ăn ngon", "do AN"));
  assert.ok(!Md.matches(e, "đồ ăn", "do ngon"));
  assert.ok(Md.matches(e, "", "  "));
  const idx = {
    old: { at: 1, pin: 0 }, new: { at: 9, pin: 0 }, pinA: { at: 2, pin: 50 }, pinB: { at: 3, pin: 40 }, del: { at: 99, pin: 99, gone: 5 }, bad: null,
  };
  assert.deepEqual(plain(Md.order(idx)), ["pinB", "pinA", "new", "old"]);
  // A card: its named note (even gone), else the last pinned, else the last edited.
  assert.equal(Md.pick(idx, "del"), "del");
  assert.equal(Md.pick(idx, null), "pinA");
  assert.equal(Md.pick({ old: { at: 1 }, new: { at: 9 } }, null), "new");
  assert.equal(Md.pick({ x: { at: 9, gone: 1 } }, null), null);
  assert.match(Md.newId(), /^n[a-z0-9]{12,}$/);
  assert.equal(Md.nameOf({ title: "  ", head: "h" }), "h");
});

test("Notes: light Markdown as nodes; links only for http and https", () => {
  const { Md, doc } = load();
  const kinds = Md.parse("# One\n## Two\n#### Four\ntext\n- a\n  - b\n- [x] done\n3. three\n> q\n---\n```\n# not\n```").map((b) => b.type + (b.level || b.indent || b.n || ""));
  assert.deepEqual(kinds, ["h1", "h2", "h3", "p", "ul", "ul1", "task", "ol3", "quote", "hr", "code"]);
  const tokens = (s) => plain(Md.inline(s));
  assert.deepEqual(tokens("**b** and *i* and _j_ in snake_case_name `co*de*`"), [
    { t: "b", kids: [{ t: "text", s: "b" }] }, { t: "text", s: " and " }, { t: "i", kids: [{ t: "text", s: "i" }] }, { t: "text", s: " and " },
    { t: "i", kids: [{ t: "text", s: "j" }] }, { t: "text", s: " in snake_case_name " }, { t: "code", s: "co*de*" },
  ]);
  assert.deepEqual(tokens("see https://glyx.org/a."), [{ t: "text", s: "see " }, { t: "a", href: "https://glyx.org/a", kids: [{ t: "text", s: "https://glyx.org/a" }] }, { t: "text", s: "." }]);
  assert.deepEqual(tokens("[x](javascript:alert(1)) [y](file:///c)"), [{ t: "text", s: "[x](javascript:alert(1)) [y](file:///c)" }]);
  const nodes = Md.render(doc, "# Title\nline one\nline two\n\n- [ ] task\n- item\n2. two\n[site](https://glyx.org)");
  assert.deepEqual(nodes.map((n) => n.tagName), ["H1", "P", "UL", "OL", "P"]);
  assert.equal(nodes[1].children.map((n) => n.tagName).join(), "BR");
  const box = nodes[2].children[0].children[0];
  assert.deepEqual([box.tagName, box.type, box.checked, box.dataset.line], ["INPUT", "checkbox", false, "4"]);
  assert.equal(nodes[3].getAttribute("start"), "2");
  const a = nodes[4].children[0];
  assert.deepEqual([a.tagName, a.getAttribute("href"), a.textContent], ["A", "https://glyx.org", "site"]);
  // A tag in a note is its text.
  assert.equal(Md.render(doc, "<img src=x onerror=alert(1)>")[0].textContent, "<img src=x onerror=alert(1)>");
});

test("Notes: a task box ticks its own line; Enter goes on with a list and ends an empty item", () => {
  const { Md } = load();
  const text = "- [ ] a\n- [ ] b\n```\n- [ ] c\n```";
  assert.equal(Md.toggleTask(text, 1), "- [ ] a\n- [x] b\n```\n- [ ] c\n```");
  assert.equal(Md.toggleTask("  * [X] up", 0), "  * [ ] up");
  assert.equal(Md.toggleTask(text, 7), text);
  assert.equal(Md.continueList("- milk"), "- ");
  assert.equal(Md.continueList("  * [x] done"), "  * [ ] ");
  assert.equal(Md.continueList("3. three"), "4. ");
  assert.equal(Md.continueList("9) nine"), "10) ");
  assert.equal(Md.continueList("- "), "end");
  assert.equal(Md.continueList("- [ ] "), "end");
  assert.equal(Md.continueList("plain"), null);
  assert.equal(Md.continueList("**bold**"), null);
});

test("Notes: the screen opens on the latest note with the list beside it, pinned first", async () => {
  const page = await screen({ index: { ...INDEX, b: { ...INDEX.b, pin: NOW - 10 } } });
  const { $, S } = page;
  assert.equal($("screen").getAttribute("aria-busy"), "false");
  assert.deepEqual(rowIds($), ["b", "c", "a"]);
  // Nothing asked for: the first of the list, its text in the field and the caret at the end.
  assert.equal(S.view.sel, "b");
  assert.equal($("sc-pad").value, TEXTS.b);
  assert.equal($("sc-pad").selectionStart, TEXTS.b.length);
  assert.equal(page.doc.activeElement, $("sc-pad"));
  assert.equal($("sc-title").value, "Ideas");
  const row = noteRows($)[1];
  assert.equal(row.textContent, "Ghi chú họp08:59 AM");
  assert.equal(row.getAttribute("aria-selected"), "false");
  assert.equal(noteRows($)[0].getAttribute("aria-selected"), "true");
  // Grouped by when they were edited, the pinned first; the headers are no options.
  assert.deepEqual($("sc-rows").children.map((r) => r.dataset.grp ?? r.dataset.id), ["pin", "b", "today", "c", "a"]);
  assert.equal($("sc-rows").children[0].textContent, "Pinned");
  assert.equal($("sc-rows").children[0].getAttribute("role"), "presentation");
  assert.equal($("sc-pin").getAttribute("aria-pressed"), "true");
  assert.match($("sc-count").textContent, /^4 words · 2 lines · 17 characters$/);
  // Only the chosen note's text is read.
  assert.deepEqual(page.rec.opened, ["note:b"]);
});

test("Notes: the screen opens on the note the card asked for, and moves when it asks again", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  assert.equal(page.S.view.sel, "a");
  assert.equal(page.$("sc-pad").value, TEXTS.a);
  page.remote("prefs", { last: "b", preview: false });
  page.render(["state.prefs"]);
  await settle();
  assert.equal(page.S.view.sel, "b");
  assert.equal(page.$("sc-pad").value, TEXTS.b);
  // Its own choice is written for the next time, and not taken for a card's.
  page.S.select("c");
  page.render(["state.prefs"]);
  assert.equal(page.S.view.sel, "c");
  assert.equal(page.stored.get("prefs").last, "c");
});

test("Notes: typing saves a moment after the last key, every 2 s while it goes on, text then entry", async () => {
  const page = await screen();
  page.type("Ghi chú họp\nđồ ăn!");
  // The save in 500 ms; the info panel drawn again once typing has been quiet for 250.
  assert.deepEqual(page.live(), [250, 500]);
  assert.deepEqual(page.sets("c"), []);
  assert.equal(page.$("sc-saved").textContent, "Saving…");
  page.timers(500);
  await settle();
  assert.deepEqual(page.sets("c"), [{ text: "Ghi chú họp\nđồ ăn!", at: NOW }]);
  // The text is a compare-and-set: it never replaces unseen what another page stored.
  const i = page.rec.writes.findIndex(([k, op]) => k === "note:c" && op === "cas");
  // The entry is set whole: its title, made and pin kept, the first line and the time new.
  // With the list's summary of the text (0.3): the line after the head, and the time it describes.
  assert.deepEqual(page.rec.writes[i + 1], ["notes", "patch", { c: { title: "", head: "Ghi chú họp", at: NOW, made: NOW - DAY, pin: 0, snip: "đồ ăn!", sa: NOW } }]);
  assert.equal(page.S.writer.dirty, false);
  assert.match(page.$("sc-saved").textContent, /^Saved 09:00/);
  // Typing on and on: the wait shrinks so a save comes 2 s after the first unsaved key.
  const waits = [];
  for (let t = 0; t <= 2000; t += 400) {
    page.clock.now = NOW + 10_000 + t;
    page.type(`x${t}`);
    waits.push(page.live().at(-1));
  }
  assert.deepEqual(waits, [500, 500, 500, 500, 400, 0]);
  page.timers(0);
  await settle();
  assert.equal(page.sets("c").at(-1).text, "x2000");
});

test("Notes: what is typed is saved at once whenever the page may go or the note changes", async () => {
  const page = await screen();
  const { $, S, winL, doc } = page;
  const saves = (op) => page.rec.writes.filter(([k, o]) => k.startsWith("note:") && (op ? o === op : o === "cas" || o === "set")).length;
  const check = async (why, act) => {
    const before = saves();
    page.type(`${$("sc-pad").value}+`);
    await act();
    await settle();
    assert.equal(saves(), before + 1, why);
  };
  await check("the field left", () => page.fire("focusout", $("sc-pad")));
  await check("the window left", () => winL.blur.forEach((f) => f()));
  await check("minimized", () => {
    doc.visibilityState = "hidden";
    doc.listeners.visibilitychange.forEach((f) => f());
    doc.visibilityState = "visible";
  });
  // A page that closes hears no answer: the text leaves in one plain write, not a compare-and-set
  // (whose read would come back to no page), its entry with it.
  const plainSets = saves("set");
  await check("closing", () => winL.pagehide.forEach((f) => f()));
  assert.equal(saves("set"), plainSets + 1);
  assert.equal(page.rec.writes.at(-1)[0], "notes");
  assert.equal(page.S.writer.dirty, false);
  // The shell says the page is no longer seen (another tab of the dashboard): no SDK callback.
  await check("unseen", () => winL.message.forEach((f) => f({ source: page.win.parent, data: { glyx: 1, event: "context", data: { visible: false } } })));
  const other = winL.message.length;
  winL.message.forEach((f) => f({ source: {}, data: { glyx: 1, event: "context", data: { visible: false } } }));
  // store.js's, and main.js's, which adds the screen's files when the context says it is one.
  assert.equal(other, 2);
  await check("pinned", () => S.togglePin());
  await check("renamed", () => {
    $("sc-title").value = "Họp";
    S.commitTitle();
  });
  assert.deepEqual(page.entry("c").title, "Họp");
  assert.ok(page.entry("c").pin > 0);
  await check("another note", () => S.select("a"));
  assert.equal(page.stored.get("note:c").text.endsWith("+"), true);
  await check("a new note", () => S.newNote());
});

test("Notes: Esc saves, waits for the save, then closes; a window closes on its own ✕", async () => {
  const page = await screen();
  page.ctl.gated = true;
  page.type("last words");
  page.key("Escape");
  await settle();
  assert.deepEqual(page.sets("c").at(-1), { text: "last words", at: NOW });
  assert.equal(page.rec.closed, 0);
  page.release();
  await settle();
  assert.equal(page.rec.closed, 1);

  const win = await screen({ surface: "window" });
  win.type("in a window");
  win.key("Escape");
  await settle();
  assert.equal(win.rec.closed, 0);
});

test("Notes: a refused save keeps the text, says why, and goes through on Retry", async () => {
  const page = await screen();
  const { $, S } = page;
  page.ctl.failing = (key, op) => (key === "note:c" && op === "cas" ? "QUOTA_EXCEEDED" : null);
  page.type("words that do not fit");
  page.timers(500);
  await settle();
  assert.equal($("sc-pad").value, "words that do not fit");
  assert.equal(S.writer.dirty, true);
  assert.match($("sc-saved").textContent, /^Not saved: storage is full\. Delete some notes to free space\. Retry$/);
  // Another page's change does not replace what is not saved.
  page.remote("note:c", { text: "from the card", at: NOW + 1 });
  assert.equal($("sc-pad").value, "words that do not fit");
  assert.equal(S.writer.text, "words that do not fit");
  // Esc stays (and says so), then closes on the second.
  page.key("Escape");
  await settle();
  assert.equal(page.rec.closed, 0);
  assert.deepEqual(page.rec.toasts.at(-1), ["Not saved yet. Press Esc again to close anyway", null]);
  // Moving to another note keeps its writer, text and all, until it is saved.
  S.select("a");
  await settle();
  S.select("c");
  assert.equal($("sc-pad").value, "words that do not fit");
  page.ctl.failing = null;
  const retry = $("sc-saved").all().find((n) => n.dataset.retry);
  page.fire("click", retry);
  await settle();
  // The card's text was stored meanwhile: the save keeps both (both replaced the same lines:
  // this page's first, then the card's), and the field shows what is stored.
  assert.equal(page.stored.get("note:c").text, "words that do not fit\nfrom the card");
  assert.equal($("sc-pad").value, "words that do not fit\nfrom the card");
  assert.equal(page.entry("c").head, "words that do not fit");
  assert.equal(S.writer.dirty, false);
  assert.match($("sc-saved").textContent, /^Updated from another window/);
  page.timers(3000);
  assert.match($("sc-saved").textContent, /^Saved/);
});

test("Notes: delete hides the note at once, Undo brings it back, else its text goes, then its entry", async () => {
  const page = await screen();
  const { S } = page;
  let answer;
  page.ctl.toast = () => new Promise((r) => (answer = r));
  const undone = S.del();
  await settle();
  assert.equal(page.entry("c").gone, NOW);
  assert.deepEqual(page.entry("c"), { ...INDEX.c, gone: NOW });
  assert.equal(S.view.sel, "a");
  assert.ok(!page.$("sc-rows").children.some((r) => r.dataset.id === "c"));
  assert.deepEqual(page.rec.toasts.at(-1), ["Deleted Ghi chú họp", "Undo"]);
  answer(true);
  assert.equal(await undone, "undone");
  assert.deepEqual(page.entry("c"), INDEX.c);
  assert.equal(S.view.sel, "c");

  const done = S.del();
  await settle();
  const from = page.rec.writes.length;
  answer(false);
  assert.equal(await done, true);
  await settle();
  // The text first: with it gone, the carry-over of 0.1's keys has nothing to bring back.
  assert.deepEqual(page.rec.writes.slice(from).map(([k, op, v]) => [k, op, v]), [["note:c", "delete", null], ["notes", "patch", { c: null }]]);
  assert.equal(page.stored.has("note:c"), false);
  assert.equal(page.entry("c"), undefined);
  // A purge for a note no longer gone at that time (a card typed in it) does nothing.
  assert.equal(await page.St.purge("a", 123), false);
  assert.ok(!page.rec.writes.some(([k, op]) => k === "note:a" && op === "delete"));
});

test("Notes: a note deleted on a screen that closed during its Undo is purged a minute on", async () => {
  const index = { ...INDEX, d: { ...INDEX.a, gone: NOW - 61_000 }, e: { ...INDEX.a, gone: NOW - 30_000 } };
  const page = await screen({ index, texts: { ...TEXTS, d: "old", e: "recent" } });
  assert.equal(page.stored.has("note:d"), false);
  assert.equal(page.entry("d"), undefined);
  assert.equal(page.stored.get("note:e").text, "recent");
  assert.ok(page.entry("e").gone);
  assert.ok(!page.$("sc-rows").children.some((r) => r.dataset.id === "e"));
});

test("Notes: in a window of its own the screen says what it did on its line, with Undo", async () => {
  const page = await screen({ surface: "window" });
  const msg = page.$("sc-msg");
  const done = page.S.del();
  await settle();
  assert.match(msg.textContent, /^Deleted Ghi chú họp/);
  assert.deepEqual(page.rec.toasts, []);
  const undo = msg.all().find((n) => n.dataset.undo);
  assert.equal(undo.textContent, "Undo");
  page.fire("click", undo);
  assert.equal(await done, "undone");
  assert.equal(msg.textContent, "");
  assert.equal(page.entry("c").gone, undefined);
  // A message goes after about 8 s; a deletion not undone is purged then.
  const again = page.S.del();
  await settle();
  page.timers(8000);
  assert.equal(await again, true);
  assert.equal(msg.textContent, "");
});

test("Notes: the search finds words in titles at once and in the texts once read, accents aside", async () => {
  const page = await screen();
  const { $, S } = page;
  S.select("b");
  await settle();
  const list = () => rowIds($);
  const search = async (q) => {
    $("sc-q").value = q;
    page.fire("input", $("sc-q"));
    const now = list();
    await settle();
    return [now, list()];
  };
  assert.deepEqual(await search("do an"), [[], ["c"]]);
  // Read once, the texts are searched at once.
  assert.deepEqual(await search("milk"), [["a"], ["a"]]);
  assert.deepEqual(await search("ghi chu"), [["c"], ["c"]]);
  assert.deepEqual(await search("milk eggs"), [["a"], ["a"]]);
  assert.deepEqual(await search("milk ideas"), [[], []]);
  assert.equal($("sc-none").textContent, "No note has “milk ideas”");
  // The chosen note by what is typed in it now.
  assert.deepEqual(await search("words"), [["b"], ["b"]]);
  // Each text read once (until it changes), and let go again.
  assert.deepEqual(page.rec.opened.filter((k) => k === "note:a").length, 1);
  assert.ok(page.rec.released.includes("note:a"));
  // Esc clears it, then goes back to the note.
  $("sc-q").focus();
  page.key("Escape");
  assert.equal($("sc-q").value, "");
  assert.deepEqual(list(), ["c", "a", "b"]);
  page.key("Escape");
  assert.equal(page.doc.activeElement, $("sc-pad"));
});

test("Notes: the keys make, find, move through, preview and rename notes", async () => {
  const page = await screen();
  const { $, S } = page;
  const k = page.key;
  // Next and previous, round at the ends.
  k("ArrowDown", { altKey: true });
  assert.equal(S.view.sel, "a");
  k("PageDown", { ctrlKey: true });
  assert.equal(S.view.sel, "b");
  k("ArrowDown", { altKey: true });
  assert.equal(S.view.sel, "c");
  assert.equal(k("ArrowUp", { altKey: true }).prevented, true);
  assert.equal(S.view.sel, "b");
  await settle();
  // A new note: at the top, empty; asked again while it is empty, the same one.
  const n = k("n", { ctrlKey: true });
  assert.equal(n.prevented, true);
  const id = S.view.sel;
  assert.match(id, /^n/);
  assert.deepEqual(noteRows($)[0].dataset.id, id);
  assert.equal(noteRows($)[0].textContent.startsWith("Untitled"), true);
  k("n", { altKey: true });
  assert.equal(S.view.sel, id);
  // Left empty, it goes again.
  k("ArrowDown", { altKey: true });
  await settle();
  assert.equal(page.entry(id), undefined);
  assert.notEqual(S.view.sel, id);
  // A composing key (a Vietnamese input method) is not a shortcut.
  assert.equal(k("n", { ctrlKey: true, isComposing: true }).prevented, false);
  // Ctrl+Shift+F searches the notes (Ctrl+F finds in the note: its own test).
  k("f", { ctrlKey: true, shiftKey: true });
  assert.equal(page.doc.activeElement, $("sc-q"));
  k("F2");
  assert.equal(page.doc.activeElement, $("sc-title"));
  $("sc-title").value = "  Renamed  ";
  k("Enter");
  assert.equal(page.entry(S.view.sel).title, "Renamed");
  assert.equal(page.doc.activeElement, $("sc-pad"));
  // F2 then Esc puts the title back.
  k("F2");
  $("sc-title").value = "nope";
  k("Escape");
  assert.equal($("sc-title").value, "Renamed");
  // Ctrl+E: the read view over the field (which stays, for ticks and Undo), kept for next time.
  k("e", { ctrlKey: true });
  assert.equal($("sc").dataset.view, "read");
  assert.equal($("sc-preview").hidden, false);
  assert.equal($("sc-pad").hidden, false);
  assert.equal(page.stored.get("prefs").preview, true);
  k("E", { ctrlKey: true, shiftKey: false });
  assert.equal($("sc").dataset.view, "edit");
  assert.equal($("sc-preview").hidden, true);
  // Ctrl+S saves now, without the browser's dialog.
  page.type("saved by hand");
  assert.equal(k("s", { ctrlKey: true }).prevented, true);
  await settle();
  assert.equal(page.stored.get(`note:${S.view.sel}`).text, "saved by hand");
});

test("Notes: Enter goes on with a list, Tab indents an item, Ctrl+B and Ctrl+I mark the words", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const { $, S } = page;
  const p = $("sc-pad");
  p.focus();
  p.setSelectionRange(p.value.length, p.value.length);
  page.key("Enter");
  assert.equal(p.value, "# Shopping\n- milk\n- [ ] eggs\n- [ ] ");
  assert.equal(p.selectionStart, p.value.length);
  page.key("Enter");
  assert.equal(p.value, "# Shopping\n- milk\n- [ ] eggs\n");
  assert.equal(S.writer.text, p.value);
  // Enter on a plain line is the field's own.
  p.setSelectionRange(3, 3);
  assert.equal(page.key("Enter").prevented, false);
  const milk = p.value.indexOf("milk");
  p.setSelectionRange(milk, milk);
  page.key("Tab");
  assert.equal(p.value.split("\n")[1], "  - milk");
  page.key("Tab", { shiftKey: true });
  assert.equal(p.value.split("\n")[1], "- milk");
  p.setSelectionRange(milk, milk + 4);
  page.key("b", { ctrlKey: true });
  assert.equal(p.value.split("\n")[1], "- **milk**");
  assert.deepEqual([p.selectionStart, p.selectionEnd], [milk + 2, milk + 6]);
  page.key("i", { ctrlKey: true });
  assert.equal(p.value.split("\n")[1], "- **_milk_**");
  // A composing Enter is the input method's.
  assert.equal(page.key("Enter", { isComposing: true }).prevented, false);
  assert.deepEqual(page.live().at(-1), 500);
});

test("Notes: the preview's task box ticks that line of the note", async () => {
  const page = await screen({ prefs: { last: "a", preview: true } });
  const { $, S } = page;
  assert.equal($("sc-preview").hidden, false);
  const box = $("sc-preview").all().find((n) => n.dataset.line === "2");
  assert.equal(box.checked, false);
  page.fire("change", box);
  assert.equal(S.writer.text, "# Shopping\n- milk\n- [x] eggs");
  assert.equal($("sc-pad").value, S.writer.text);
  assert.equal($("sc-preview").all().find((n) => n.dataset.line === "2").checked, true);
});

test("Notes: below 640 px one pane at a time; Esc goes back to the list", async () => {
  const page = await screen({ width: 420 });
  const { $, S } = page;
  assert.equal($("sc").dataset.pane, "note");
  page.key("Escape");
  assert.equal($("sc").dataset.pane, "list");
  assert.equal(page.rec.closed, 0);
  const row = $("sc-rows").children.find((r) => r.dataset.id === "b");
  page.fire("click", row);
  assert.equal(S.view.sel, "b");
  assert.equal($("sc").dataset.pane, "note");
  page.fire("click", $("sc-back"));
  assert.equal($("sc").dataset.pane, "list");
  page.key("Escape");
  await settle();
  assert.equal(page.rec.closed, 1);
});

test("Notes: with no notes the screen's field makes one when typed in", async () => {
  const page = await screen({ index: {}, texts: {} });
  const { $, S } = page;
  assert.equal(S.view.sel, null);
  // Said where the first note will be typed, not in the list; the info panel and the formatting
  // are out of the way until then.
  assert.equal($("sc-none").hidden, true);
  assert.equal($("sc-first").hidden, false);
  assert.equal($("sc-first-h").textContent, "No notes yet");
  assert.equal($("sc-first-p").textContent, "Start writing to create your first note");
  assert.equal($("sc").hasAttribute("data-none"), true);
  assert.equal($("sc").dataset.info, "off");
  assert.equal($("sc-del").disabled, true);
  page.type("first thought");
  const id = S.view.sel;
  assert.match(id, /^n/);
  assert.equal($("sc-first").hidden, true);
  assert.equal($("sc").hasAttribute("data-none"), false);
  page.timers(500);
  await settle();
  // The SDK draws again for the index's change.
  page.render(["state.notes"]);
  assert.equal(page.stored.get(`note:${id}`).text, "first thought");
  assert.equal(page.entry(id).head, "first thought");
  assert.deepEqual(rowIds($), [id]);
});

test("Notes: a title typed and not committed stays with its note when the note changes", async () => {
  const page = await screen();
  const { $, S } = page;
  const k = page.key;
  const title = $("sc-title");
  // F2, a new title for c, then Alt+↓ before Enter: c is renamed, a is not.
  k("F2");
  title.value = "Meeting";
  k("ArrowDown", { altKey: true });
  assert.equal(S.view.sel, "a");
  assert.equal(page.entry("c").title, "Meeting");
  assert.equal(title.value, "");
  page.fire("focusout", title);
  assert.equal(page.entry("a").title, "");
  // With Ctrl+N: the new note gets no title, stays a fresh one, and goes again left empty.
  S.select("b");
  k("F2");
  title.value = "Plans";
  k("n", { ctrlKey: true });
  const id = S.view.sel;
  assert.notEqual(id, "b");
  page.fire("focusout", title);
  assert.equal(page.entry("b").title, "Plans");
  assert.equal(page.entry(id).title, "");
  assert.equal(S.view.fresh, id);
  // Ctrl+S saves a rename typed in the field too.
  S.select("a");
  k("F2");
  title.value = "Groceries";
  assert.equal(k("s", { ctrlKey: true }).prevented, true);
  assert.equal(page.entry("a").title, "Groceries");
});

test("Notes: a new note takes typing at once; the caret is in the note when the screen opens", async () => {
  const page = await screen();
  const { $, S } = page;
  // Opened while busy (its CSS hides it then): shown first, so the field takes the caret.
  assert.equal(page.doc.activeElement, $("sc-pad"));
  page.key("n", { ctrlKey: true });
  assert.equal($("sc-pad").readOnly, false);
  assert.equal(page.doc.activeElement, $("sc-pad"));
  page.type("quick");
  await settle();
  assert.equal($("sc-pad").value, "quick");
  assert.equal(S.writer.text, "quick");
  page.timers(500);
  await settle();
  assert.equal(page.stored.get(`note:${S.view.sel}`).text, "quick");
});

test("Notes: ↑/↓ move through the list with the focus kept on the rows, a draw included", async () => {
  const page = await screen();
  const { $, S, doc } = page;
  const k = page.key;
  $("sc-q").focus();
  k("ArrowDown");
  assert.equal(S.view.sel, "c");
  assert.equal(doc.activeElement.dataset.id, "c");
  k("ArrowDown");
  assert.equal(S.view.sel, "a");
  assert.equal(doc.activeElement.dataset.id, "a");
  k("ArrowDown");
  assert.equal(doc.activeElement.dataset.id, "b");
  // The minute's draw, and one where the order changed (another page edited a), keep it there.
  page.render(["tick"]);
  assert.equal(doc.activeElement.dataset.id, "b");
  page.remote("notes", { ...INDEX, a: { ...INDEX.a, at: NOW } });
  page.render(["state.notes"]);
  assert.deepEqual(rowIds($), ["a", "c", "b"]);
  assert.equal(doc.activeElement.dataset.id, "b");
  k("ArrowUp");
  assert.equal(S.view.sel, "c");
  assert.equal(doc.activeElement.dataset.id, "c");
  k("Enter");
  assert.equal(doc.activeElement, $("sc-pad"));
});

test("Notes: the preview keeps the focus: on its button, and on a task box once ticked", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const { $, doc } = page;
  assert.equal(doc.activeElement, $("sc-pad"));
  page.key("e", { ctrlKey: true });
  assert.equal(doc.activeElement, $("sc-preview-btn"));
  const box = () => $("sc-preview").querySelector('input[data-line="2"]');
  box().focus();
  const old = box();
  page.fire("change", old);
  assert.notEqual(box(), old);
  assert.equal(box().checked, true);
  assert.equal(doc.activeElement, box());
  page.key("e", { ctrlKey: true });
  assert.equal(doc.activeElement, $("sc-pad"));
});

test("Notes: Enter before an item's words pushes the item down as it is", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const p = page.$("sc-pad");
  p.focus();
  const at = p.value.indexOf("- milk");
  for (const c of [at, at + 1]) {
    p.setSelectionRange(c, c);
    assert.equal(page.key("Enter").prevented, false, `caret at ${c - at}`);
  }
  const task = p.value.indexOf("- [ ] eggs");
  p.setSelectionRange(task + 4, task + 4);
  assert.equal(page.key("Enter").prevented, false);
  assert.equal(p.value, TEXTS.a);
  // Past the mark it goes on with the list, as before.
  p.setSelectionRange(at + 2, at + 2);
  assert.equal(page.key("Enter").prevented, true);
  assert.equal(p.value, "# Shopping\n- \n- milk\n- [ ] eggs");
});

/** The card, drawn and its note loaded. */
async function card(opts = {}) {
  const page = load({ mode: "card", ...opts });
  page.render();
  await settle();
  page.render(["note"]);
  return page;
}

test("Notes: the card shows the note its options name, else the pinned one, else the latest", async () => {
  assert.equal((await card()).$("pad").value, TEXTS.c);
  assert.equal((await card({ index: { ...INDEX, a: { ...INDEX.a, pin: NOW } } })).$("pad").value, TEXTS.a);
  const named = await card({ config: { name: " b " } });
  assert.equal(named.$("pad").value, TEXTS.b);
  assert.deepEqual(named.rec.opened, ["note:b"]);
  const g = named.def.glance({ state: named.w.state, config: named.config });
  assert.deepEqual(plain(g), { emoji: "📝", text: "3", sub: "Ideas" });
  // Its footer, as before.
  assert.match(named.$("count").textContent, /^4 words · 2 lines$/);
});

test("Notes: the card is written in as before, and a card with no note makes one", async () => {
  const page = await card({ index: {}, texts: {} });
  const pad = page.$("pad");
  assert.equal(pad.value, "");
  assert.deepEqual(page.rec.opened, []);
  pad.focus();
  pad.value = "hello";
  pad.handlers.input.forEach((f) => f({}));
  // Held while typed in, and while what was typed is not saved.
  assert.equal(page.def.hold(), true);
  page.timers(500);
  await settle();
  const id = Object.keys(page.stored.get("notes"))[0];
  assert.match(id, /^n/);
  assert.equal(page.stored.get(`note:${id}`).text, "hello");
  pad.blur();
  assert.equal(page.def.hold(), false);
  // A change from elsewhere shows once the field rests.
  page.remote(`note:${id}`, { text: "from the screen", at: NOW + 5 });
  page.render(["note"]);
  assert.equal(pad.value, "from the screen");
  // Copy and Clear, with its Undo.
  page.actions.copy();
  await settle();
  assert.deepEqual(page.rec.clip, ["from the screen"]);
  page.ctl.toast = () => Promise.resolve(true);
  page.actions.clear();
  assert.equal(pad.value, "");
  await settle();
  assert.equal(pad.value, "from the screen");
  assert.equal(page.stored.get(`note:${id}`).text, "from the screen");
});

test("Notes: a card's named note deleted elsewhere is read-only until Undo or its purge, then the name is a new note", async () => {
  const gone = NOW - 5;
  const index = { ...INDEX, scratch: { title: "", head: "ls", at: NOW - 10, made: NOW - DAY, pin: 0, gone } };
  const page = await card({ index, texts: { ...TEXTS, scratch: "ls" }, config: { name: "scratch", mono: true } });
  const pad = page.$("pad");
  const type = (text) => {
    pad.value = text;
    pad.handlers.input.forEach((f) => f({}));
  };
  assert.equal(pad.value, "");
  assert.equal(pad.readOnly, true);
  assert.equal(page.doc.documentElement.hasAttribute("data-mono"), true);
  // Nothing reaching the field meanwhile is saved over the deleted text, nor takes the mark off.
  type("pwd");
  page.timers(500);
  await settle();
  assert.deepEqual(page.sets("scratch"), []);
  assert.equal(page.entry("scratch").gone, gone);
  // Undone on the screen: the card has the note back, text and all, to write in.
  page.remote("notes", { ...index, scratch: { ...index.scratch, gone: undefined } });
  page.render(["state.notes"]);
  await settle();
  page.render(["note"]);
  assert.equal(pad.value, "ls");
  assert.equal(pad.readOnly, false);
  // Deleted again, and the screen closes during its Undo: the card purges it when its minute is up.
  page.remote("notes", { ...index, scratch: { ...index.scratch, gone: NOW } });
  page.render(["state.notes"]);
  assert.equal(pad.readOnly, true);
  assert.ok(page.live().includes(61_000));
  page.clock.now = NOW + 61_000;
  page.timers(61_000);
  await settle();
  assert.equal(page.stored.has("note:scratch"), false);
  assert.equal(page.entry("scratch"), undefined);
  // The purge's index change draws the card again: the name makes a new note when typed in.
  page.render(["state.notes"]);
  assert.equal(pad.readOnly, false);
  assert.equal(pad.value, "");
  type("pwd");
  page.timers(500);
  await settle();
  assert.equal(page.stored.get("note:scratch").text, "pwd");
  assert.deepEqual(page.entry("scratch"), { title: "", head: "pwd", at: NOW + 61_000, made: NOW + 61_000, pin: 0, sa: NOW + 61_000 });
});

test("Notes: a 0.1 card with no name goes on showing note “default”, not the latest one", async () => {
  const { Md } = load();
  const old = { default: { at: 1, pin: 0 }, scratch: { at: 9, pin: 0 } };
  assert.equal(Md.pick(old, null), "default");
  assert.equal(Md.pick({ ...old, x: { at: 2, pin: 5 } }, null), "x");
  assert.equal(Md.pick({ ...old, default: { at: 1, gone: 3 } }, null), "scratch");
  assert.equal(Md.pick(null, null), null);
  // The dashboard 0.1 left: a plain card and a Scratchpad. Typing in the Scratchpad leaves the
  // plain one on its own note.
  const index = { default: { title: "", head: "Mine", at: NOW - DAY, made: NOW - DAY, pin: 0 }, scratch: { title: "", head: "ls", at: NOW - 60e3, made: NOW - DAY, pin: 0 } };
  const texts = { default: "Mine", scratch: "ls" };
  const plainCard = await card({ index, texts });
  assert.equal(plainCard.$("pad").value, "Mine");
  plainCard.remote("notes", { ...index, scratch: { ...index.scratch, at: NOW } });
  plainCard.render(["state.notes"]);
  assert.equal(plainCard.$("pad").value, "Mine");
  assert.deepEqual(plainCard.rec.opened, ["note:default"]);
});

test("Notes: a 0.1 plain card whose note was cleared, or never written in, keeps note “default”, not the Scratchpad's", async () => {
  const { Md, def } = load();
  const T = NOW - 5 * DAY;
  // On an install carried over from 0.1 "default" is the plain card's, in the index or not.
  assert.equal(Md.pick({ scratch: { at: 9, v01: 1 } }, null), "default");
  assert.equal(Md.pick({ scratch: { at: 9, v01: 1 }, x: { at: 2, pin: 5 } }, null), "x");
  assert.equal(Md.pick({ scratch: { at: 9, v01: 1 }, default: { at: 1, gone: 3 } }, null), "default");
  // A fresh install's plain card shows the last edited.
  assert.equal(Md.pick({ scratch: { at: 9 } }, null), "scratch");
  for (const old of [{ "note:default": { text: "", at: T }, "note:scratch": { text: "ls", at: T } }, { "note:scratch": { text: "ls", at: T } }]) {
    const index = plain(def.state.notes.migrate(old, 0));
    const texts = Object.fromEntries(Object.entries(old).map(([k, v]) => [k.slice(5), v.text]));
    const page = await card({ index, texts });
    const pad = page.$("pad");
    assert.equal(pad.value, "");
    assert.equal(pad.readOnly, false);
    assert.deepEqual(page.rec.opened, ["note:default"]);
    assert.equal(page.def.glance({ state: page.w.state, config: page.config }).sub, "Empty note");
    // Typed in, it is the card's own note again; the Scratchpad's is left as it was.
    pad.value = "mine";
    pad.handlers.input.forEach((f) => f({}));
    page.timers(500);
    await settle();
    assert.equal(page.stored.get("note:default").text, "mine");
    assert.equal(page.entry("default").head, "mine");
    assert.equal(page.stored.get("note:scratch").text, "ls");
    assert.deepEqual(page.sets("scratch"), []);
  }
});

test("Notes: the card's field, focused but with nothing unsaved, takes another page's text at once, caret kept", async () => {
  const page = await card({ config: { name: "a" } });
  const pad = page.$("pad");
  const type = (text) => {
    pad.value = text;
    pad.handlers.input.forEach((f) => f({}));
  };
  pad.focus();
  pad.setSelectionRange(2, 4);
  // The user goes on in the Notes window: the card's window is inactive, its field keeps the focus.
  page.doc.away = true;
  assert.equal(page.def.hold(), false);
  const fromWindow = `${TEXTS.a}\n- bread from the window`;
  page.remote("note:a", { text: fromWindow, at: NOW + 5 });
  // No draw needed (one may be held): the field has the newer text, the caret where it was.
  assert.equal(pad.value, fromWindow);
  assert.deepEqual([pad.selectionStart, pad.selectionEnd], [2, 4]);
  assert.equal(page.$("glMore").textContent, "+3");
  // Back in the card, focused: the next key goes on from that text, never the old one.
  page.doc.away = false;
  assert.equal(page.def.hold(), true);
  page.remote("note:a", { text: `${fromWindow}!`, at: NOW + 6 });
  assert.equal(pad.value, `${fromWindow}!`);
  type(`${pad.value}?`);
  page.timers(500);
  await settle();
  assert.equal(page.sets("a").at(-1).text, `${fromWindow}!?`);
  // What is typed and not saved yet stays the card's.
  type(`${pad.value} more`);
  page.remote("note:a", { text: "other", at: NOW + 7 });
  assert.equal(pad.value, `${fromWindow}!? more`);
});

test("Notes: the card moving to another note while focused fills its field once loaded; Tab before that saves nothing", async () => {
  const page = await card();
  const pad = page.$("pad");
  assert.equal(pad.value, TEXTS.c);
  pad.focus();
  page.doc.away = true;
  // Note b pinned in the Notes window; the card's (held, then forced) draw follows it.
  page.remote("notes", { ...INDEX, b: { ...INDEX.b, pin: NOW } });
  page.render(["state.notes"]);
  assert.equal(pad.value, "");
  assert.equal(pad.readOnly, true);
  // Tab in the read-only field: it leaves the field as usual, nothing inserted, nothing saved.
  const tab = { key: "Tab", shiftKey: false, ctrlKey: false, altKey: false, isComposing: false, prevented: false, preventDefault() { this.prevented = true; } };
  pad.handlers.keydown.forEach((f) => f(tab));
  assert.equal(tab.prevented, false);
  assert.equal(pad.value, "");
  // b's text loads: in the field at once, with no draw (one would be held while it has the focus).
  await settle();
  assert.equal(pad.value, TEXTS.b);
  assert.equal(pad.readOnly, false);
  page.timers(500);
  await settle();
  assert.deepEqual(page.sets("b"), []);
  assert.equal(page.stored.get("note:b").text, TEXTS.b);
});

test("Notes: the card's glance opens the app on its note, saved first", async () => {
  const page = await card({ config: { name: "a" } });
  const pad = page.$("pad");
  pad.value = `${TEXTS.a}\n- bread`;
  pad.handlers.input.forEach((f) => f({}));
  page.$("gl").handlers.click.forEach((f) => f({}));
  await settle();
  assert.deepEqual(page.rec.apps, [null]);
  assert.equal(page.stored.get("prefs").last, "a");
  assert.equal(page.stored.get("note:a").text, `${TEXTS.a}\n- bread`);
  // In a screen, nothing holds the draw.
  page.host.mode = "panel";
  pad.focus();
  assert.equal(page.def.hold(), false);
});

test("Notes: the screen speaks Vietnamese", async () => {
  const page = await screen({ locale: "vi-VN" });
  assert.equal(page.$("sc-q").placeholder, "Tìm ghi chú (Ctrl+Shift+F)");
  assert.match(page.$("sc-count").textContent, /^5 từ · 2 dòng · 17 ký tự$/);
  assert.equal(page.$("sc-keys").textContent, "Phím tắt (F1)");
  assert.equal(page.$("sc-pos").textContent, "Dòng 2, Cột 6");
  assert.equal(page.$("sc-new").title, "Ghi chú mới (Ctrl+N)");
  const done = page.S.del();
  await settle();
  assert.deepEqual(page.rec.toasts.at(-1), ["Đã xoá Ghi chú họp", "Hoàn tác"]);
  await done;
});

// ---- What each frame loads ----

test("Notes: a card and the hidden frame load the card's scripts alone; a screen adds its own, in order, and draws once they are in", async () => {
  // Every script and stylesheet of the package is either loaded by index.html or named for the screen.
  const files = readdirSync(new URL(DIR, import.meta.url)).filter((f) => /\.(js|css)$/.test(f)).sort();
  assert.deepEqual([...EAGER, ...SCREEN].sort(), files);
  assert.ok(!SCREEN.some((f) => EAGER.includes(f)));
  const GLOBALS = ["NotesFmt", "NotesEditor", "NotesCommands", "NotesPanels", "NotesScreen", "NotesSend"];
  const has = (page) => GLOBALS.filter((g) => page.run(`typeof ${g}`) !== "undefined");
  // A card, and the app's hidden frame: none of the screen's files asked for, and it works.
  for (const mode of ["card", "headless"]) {
    const page = load({ mode });
    page.render();
    await settle();
    assert.deepEqual(page.rec.added, [], mode);
    assert.deepEqual(has(page), [], mode);
    assert.equal(page.S, null, mode);
    assert.equal(page.$("pad").value, TEXTS.c, mode);
    assert.ok(page.def.glance({ state: page.w.state, config: page.config }).sub, mode);
  }
  // A screen: all of them, asked for when the shell's context says so, before the first draw.
  const scr = load({ mode: "panel", surface: "page" });
  assert.deepEqual(scr.rec.added, SCREEN);
  assert.deepEqual(has(scr), GLOBALS);
  scr.render();
  await settle();
  assert.equal(scr.$("screen").getAttribute("aria-busy"), "false");
  assert.deepEqual(scr.rec.added, SCREEN, "asked for once");
  assert.ok(!scr.rec.invalid.includes("screen"), "nothing waited for them");
  // The files slow to come: a draw meanwhile draws nothing and breaks nothing, and the screen is
  // drawn when the last of them is in.
  const slow = load({ mode: "panel", surface: "page", slow: true });
  assert.deepEqual(slow.rec.added, SCREEN);
  assert.deepEqual(has(slow), []);
  slow.render();
  slow.render(["state.notes"]);
  await settle();
  assert.equal(slow.$("screen").getAttribute("aria-busy"), "true");
  assert.equal(slow.$("sc-rows").children.length, 0);
  assert.deepEqual(slow.rec.added, SCREEN, "not asked for again");
  assert.deepEqual(slow.rec.invalid, []);
  assert.deepEqual(slow.rec.status, []);
  slow.arrive();
  await settle();
  assert.deepEqual(has(slow), GLOBALS);
  assert.deepEqual(slow.rec.invalid, ["screen"]);
  slow.render(["screen"]);
  await settle();
  assert.equal(slow.$("screen").getAttribute("aria-busy"), "false");
  assert.deepEqual(rowIds(slow.$), rowIds(scr.$));
  // In before any draw: none is asked of the SDK.
  const early = load({ mode: "panel", surface: "page", slow: true });
  early.arrive();
  await settle();
  assert.deepEqual(early.rec.invalid, []);
  early.render();
  await settle();
  assert.equal(early.$("screen").getAttribute("aria-busy"), "false");
});

test("Notes: a deletion whose toast the host would not show (too many in a minute) offers its Undo on the line", async () => {
  const page = await screen();
  const msg = page.$("sc-msg");
  page.ctl.toast = async () => null;
  const done = page.S.del();
  await settle();
  // Still there to bring back: marked, not purged.
  assert.equal(page.entry("c").gone, NOW);
  assert.match(msg.textContent, /^Deleted Ghi chú họp/);
  page.fire("click", msg.all().find((n) => n.dataset.undo));
  assert.equal(await done, "undone");
  assert.equal(page.entry("c").gone, undefined);
});
