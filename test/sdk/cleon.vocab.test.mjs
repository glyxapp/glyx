// node --test test/sdk/cleon.vocab.test.mjs
// Vocabulary's study screen (packages/cleon.vocab, route "study"): the pure rules of study.js
// (scheduling, the session's words, requeueing, typed answers, streaks and the week ahead) and
// the screen itself, run in a bare VM over a small DOM with the real English pack: what a grade
// writes and in which order, Undo, the keys, the routes, the tabs only a screen has, no timers,
// and that cards never open the study states. The page is cleon.vocab.page.mjs's, in the 0.6 flow
// (Classic cards); cleon.vocab.practice.test.mjs drives the varied exercises.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readdirSync } from "node:fs";
import { load, plain, NOW, D, tick, read, DIR, ORDER, SCRIPTS, PARTS } from "./cleon.vocab.page.mjs";

// ---- study.js, pure ----

test("Vocabulary study: a grade moves the word between boxes, once a day", () => {
  const { run } = load();
  const { schedule, dueOf, INTERVALS, KNOWN_BOX } = run("VocabStudy");
  assert.deepEqual(plain(INTERVALS), [0, 1, 3, 7, 16, 35, 90]);
  assert.equal(KNOWN_BOX, 4);
  // A word never seen: box 1 whatever the grade, but "knew" (known before studied) goes to 5.
  assert.deepEqual(plain(schedule(null, "good", D)), [1, D]);
  assert.deepEqual(plain(schedule(undefined, "again", D)), [1, D]);
  assert.deepEqual(plain(schedule(null, "knew", D)), [5, D]);
  // Got it on a later day: one box up, to 6 at most; the same day: nothing changes.
  assert.deepEqual(plain(schedule([2, D - 3], "good", D)), [3, D]);
  assert.deepEqual(plain(schedule([6, D - 90], "good", D)), [6, D]);
  assert.deepEqual(plain(schedule([2, D], "good", D)), [2, D]);
  // Got it before the word was due (a Review round): the box stays, the day seen moves on.
  assert.deepEqual(plain(schedule([4, D - 1], "good", D)), [4, D]);
  assert.deepEqual(plain(schedule([5, D - 2], "good", D)), [5, D]);
  // Again starts it over, from any box.
  assert.deepEqual(plain(schedule([5, D - 40], "again", D)), [1, D]);
  // Due: the last day seen plus the box's interval; one never studied is due at once.
  assert.equal(dueOf([3, D - 7]), D);
  assert.equal(dueOf([1, D]), D + 1);
  assert.equal(dueOf(null), -Infinity);
  assert.equal(dueOf(["x", 3]), -Infinity);
  // A stored box out of range reads as the nearest one.
  assert.equal(dueOf([9, D]), D + 90);
});

test("Vocabulary study: a session takes the words due, then those being learnt, then up to five new ones", () => {
  const { run } = load();
  const { pick } = run("VocabStudy");
  const order = Array.from({ length: 30 }, (_, i) => `w${i}`);
  const S = (ids) => new Set(ids);
  // Nothing studied: the first five new words, in the level's order.
  assert.deepEqual(plain(pick({ order, known: S([]), learning: S([]), srs: {}, day: D })), ["w0", "w1", "w2", "w3", "w4"]);
  // Known words never studied here are left out; learning ones come before new ones.
  assert.deepEqual(plain(pick({ order, known: S(["w0", "w1"]), learning: S(["w9"]), srs: {}, day: D, size: 4 })), ["w9", "w2", "w3", "w4"]);
  // Due first, most overdue first, then the longest unseen; known ones too; not yet due ones wait.
  const srs = { w5: [1, D - 1], w6: [3, D - 10], w7: [2, D - 3], w8: [1, D], w3: [4, D - 16], w9: [4, D - 7] };
  const got = plain(pick({ order, known: S(["w3", "w9"]), learning: S(["w5", "w6", "w7", "w8"]), srs, day: D, size: 10 }));
  // w6 was due 3 days ago; w3, w7 and w5 today, the one unseen longest first.
  assert.deepEqual(got.slice(0, 4), ["w6", "w3", "w7", "w5"]);
  assert.ok(!got.includes("w9"), "known, due in 9 days");
  assert.ok(!got.includes("w8"), "seen today, due tomorrow");
  assert.equal(got.length, 9);
  // A backlog leaves two places for the words being learnt and the new ones.
  const many = Object.fromEntries(order.slice(0, 20).map((id, i) => [id, [1, D - 2 - i]]));
  const backlog = plain(pick({ order, known: S([]), learning: S([]), srs: many, day: D }));
  assert.equal(backlog.length, 10);
  assert.deepEqual(backlog.slice(8), ["w20", "w21"]);
  // Nothing new or learning: due ones fill the session.
  assert.equal(pick({ order: order.slice(0, 20), known: S([]), learning: S([]), srs: many, day: D }).length, 10);
  // Seeded: the same seed gives the same session; another round another order.
  const shuffle = run("shuffled");
  const a = plain(pick({ order, known: S([]), learning: S([]), srs: many, day: D, seed: 7, shuffle }));
  assert.deepEqual(plain(pick({ order, known: S([]), learning: S([]), srs: many, day: D, seed: 7, shuffle })), a);
  assert.deepEqual([...a].sort(), [...backlog].sort());
  assert.notDeepEqual(plain(pick({ order, known: S([]), learning: S([]), srs: many, day: D, seed: 8, shuffle })), a);
  // Review: known words, those never studied first, then the longest unseen.
  const { review } = run("VocabStudy");
  assert.deepEqual(plain(review({ order, known: S(["w1", "w2", "w3"]), srs: { w1: [5, D - 2], w2: [5, D - 9] }, size: 3 })), ["w3", "w2", "w1"]);
});

test("Vocabulary study: a word got wrong comes back three cards later, or at the end", () => {
  const { run } = load();
  const { requeue, AGAIN_GAP, AGAIN_MAX } = run("VocabStudy");
  assert.equal(AGAIN_GAP, 3);
  assert.equal(AGAIN_MAX, 3);
  assert.deepEqual(plain(requeue(["a", "b", "c", "d", "e", "f"], 1)), ["a", "b", "c", "d", "e", "b", "f"]);
  assert.deepEqual(plain(requeue(["a", "b", "c"], 1)), ["a", "b", "c", "b"]);
  assert.deepEqual(plain(requeue(["a"], 0)), ["a", "a"]);
});

test("Vocabulary study: a typed answer is right in any of the ways the language is written", () => {
  const { run } = load();
  const { check, recallable, kana, lev } = run("VocabStudy");
  const S = run("VocabWriting");
  const fns = { fold: S.fold, written: S.written };
  const en = { id: "en", script: "Latn" };
  const zh = { id: "zh", script: "Hani" };
  const ja = { id: "ja", script: "Jpan" };
  // English: the word, any case or accent; a word of the level with the same spelling or meaning.
  const book = { id: "book/n", w: "book", m: { en: "pages bound together" } };
  assert.equal(check("Book ", book, en, {}, fns), "ok");
  assert.equal(check("", book, en, {}, fns), "");
  assert.equal(check("boko", book, en, {}, fns), "wrong", "a typo in a short word is wrong");
  const banana = { id: "banana/n", w: "banana", m: {} };
  assert.equal(check("bananna", banana, en, {}, fns), "typo");
  assert.equal(check("bannnna", banana, en, {}, fns), "wrong");
  assert.equal(check("film", { id: "movie/n", w: "movie" }, en, {}, { ...fns, same: [{ w: "film" }] }), "ok");
  // Periods and apostrophes are not needed (the hint hides them).
  assert.equal(check("Mr", { id: "mr/n", w: "Mr." }, en, {}, fns), "ok");
  assert.equal(check("pm", { id: "pm/adv", w: "p.m." }, en, {}, fns), "ok");
  assert.equal(check("p.m.", { id: "pm/adv", w: "p.m." }, en, {}, fns), "ok");
  assert.equal(check("dont", { id: "dont/v", w: "don’t" }, en, {}, fns), "ok");
  // Chinese: pinyin with or without tone marks, tone digits and spaces; ü as v; the characters.
  const xs = { w: "学生", wt: "學生", r: "xué sheng", t: "25" };
  for (const t of ["xuésheng", "xue sheng", "xue2 sheng5", "XueSheng", "学生", "學生"]) assert.equal(check(t, xs, zh, {}, fns), "ok", t);
  assert.equal(check("xuesen", xs, zh, {}, fns), "wrong");
  assert.equal(check("nv3", { w: "女", r: "nǚ", t: "3" }, zh, {}, fns), "ok");
  // Japanese: kana (either kind), romaji with long vowels written any way, the word as written.
  const tokyo = { w: "東京", r: "とうきょう", rm: "toukyou" };
  for (const t of ["とうきょう", "トウキョウ", "toukyou", "tōkyō", "Tokyo", "東京"]) assert.equal(check(t, tokyo, ja, {}, fns), "ok", t);
  assert.equal(check("kyoto", tokyo, ja, {}, fns), "wrong");
  assert.equal(kana("ｶﾀｶﾅ"), "かたかな");
  assert.equal(lev("kitten", "sitting"), 3);
  assert.equal(lev("book", "boot"), 1);
  // Asked the other way round from box 2; never for Chinese or Japanese with the reading off.
  assert.equal(recallable([1, D], en, {}), false);
  assert.equal(recallable([2, D], en, {}), true);
  assert.equal(recallable([3, D], zh, { reading: "off" }), false);
  assert.equal(recallable([3, D], ja, { reading: "click" }), true);
  assert.equal(recallable(null, en, {}), false);
});

test("Vocabulary study: the streak counts days in a row, today's still to come, and the best run", () => {
  const { run } = load();
  const { streak, best, dayEntry } = run("VocabStudy");
  const done = { d: 1, n: 3 };
  assert.deepEqual(plain(streak({}, D)), { n: 0, atRisk: false });
  // Up to yesterday: kept until midnight, at risk.
  assert.deepEqual(plain(streak({ [D - 2]: done, [D - 1]: done }, D)), { n: 2, atRisk: true });
  assert.deepEqual(plain(streak({ [D - 2]: done, [D - 1]: done, [D]: done }, D)), { n: 3, atRisk: false });
  // A session's worth graded counts without a session finished; a few cards do not.
  assert.equal(streak({ [D]: { n: 10 } }, D).n, 1);
  assert.equal(streak({ [D]: { n: 4 } }, D).n, 0);
  // A gap ends it.
  assert.equal(streak({ [D - 3]: done, [D - 1]: done }, D).n, 1);
  assert.equal(best({ [D - 20]: done, [D - 19]: done, [D - 18]: done, [D - 1]: done, x: done }), 3);
  assert.equal(best({}), 0);
  assert.deepEqual(plain(dayEntry({ [D]: { n: 2, c: 1 } }, D)), { n: 2, c: 1, a: 0, k: 0, d: 0 });
  assert.deepEqual(plain(dayEntry(null, D)), { n: 0, c: 0, a: 0, k: 0, d: 0 });
});

test("Vocabulary study: the week ahead counts words by the day they fall due, overdue ones today", () => {
  const { run } = load();
  const { forecast, nextDue } = run("VocabStudy");
  const srs = { a: [1, D - 5], b: [1, D], c: [2, D], d: [3, D], e: [6, D], f: "bad" };
  assert.deepEqual(plain(forecast(srs, D, 7)), [1, 1, 0, 1, 0, 0, 0]);
  assert.deepEqual(plain(forecast(srs, D, 7, ["b", "c"])), [0, 1, 0, 1, 0, 0, 0]);
  assert.deepEqual(plain(nextDue(srs, D)), { day: D + 1, n: 1 });
  assert.deepEqual(plain(nextDue({ x: [2, D], y: [2, D] }, D)), { day: D + 3, n: 2 });
  assert.equal(nextDue({}, D), null);
});

// ---- The screen ----

test("Vocabulary study: grading writes the mark, then the word's box, then the day; known at box 4; Again un-knows", async () => {
  const p = await (async () => {
    const page = load();
    await page.start();
    return page;
  })();
  const { run, writes, panel, key, doc } = p;
  // Then badges, the Difficult words and the games' records (0.8, 0.9), never what a session waits for.
  assert.deepEqual(plain(p.opened), [["srs", "srs:en"], ["days", "days:en"], ["studyPrefs", null], ["trophies", "trophies:en"], ["misses", "misses:en"], ["best", "best:en"]]);
  // A fresh session: five new words, the first one's front up.
  assert.equal(run("study.queue.length"), 5);
  assert.equal(run("study.phase"), "front");
  const first = run("study.queue[0]");
  assert.ok(panel.querySelector(".st-card.front"), "the card is drawn");
  assert.equal(panel.querySelector(".st-live").textContent, "Card 1 of 5");
  // Space shows it; K is Got it.
  assert.ok(key(" "));
  assert.equal(run("study.phase"), "back");
  assert.ok(panel.querySelector(".st-card.back .st-mn"), "the meaning is on the back");
  writes.length = 0;
  assert.ok(key("k"));
  assert.deepEqual(writes.splice(0), [
    ["learning", "ops", [{ op: "add", values: [first] }]],
    ["srs", "patch", { [first]: [1, D] }],
    ["days", "update", { [D]: { n: 1, c: 1, a: 1, k: 0, d: 0 } }],
  ]);
  assert.equal(run("study.i"), 1);
  // A learning word due at box 3 is asked from its meaning; typed right, it reaches box 4: known.
  const w = run("words[40]");
  p.studyHandles.srs.value = { ...p.studyHandles.srs.value, [w.id]: [3, D - 7] };
  p.w.state.learning.value = [...p.w.state.learning.value, w.id];
  p.win.__id = w.id;
  run("readKnown(); study.queue.splice(study.i, 0, __id); enter(); paintStudy();");
  assert.equal(run("study.recall"), true);
  const input = panel.querySelector(".st-in");
  assert.ok(input, "an answer box");
  assert.equal(doc.activeElement, input, "focused at once");
  assert.ok(run("vocab") && p.def.hold(), "held while typing");
  input.value = w.w;
  assert.ok(key("Enter", input));
  assert.equal(run("study.result"), "ok");
  assert.equal(run("study.pre"), "good");
  assert.equal(panel.querySelector(".st-live").textContent, "Right ✓");
  assert.ok(!p.def.hold(), "the box is gone");
  writes.length = 0;
  assert.ok(key("Enter"));
  assert.deepEqual(writes.splice(0), [
    ["learning", "ops", [{ op: "remove", values: [w.id] }]],
    ["known", "ops", [{ op: "add", values: [w.id] }]],
    ["srs", "patch", { [w.id]: [4, D] }],
    // t: a typed answer right the first time the word is asked (0.8, home.js).
    ["days", "update", { [D]: { n: 2, c: 2, a: 1, k: 1, d: 0, t: 1 } }],
  ]);
  assert.equal(run("study.note"), "Learned ✓");
  // A known word typed wrong: Enter takes the Again picked, and it is learning again, back in three.
  const k = run("words[41]");
  p.studyHandles.srs.value = { ...p.studyHandles.srs.value, [k.id]: [5, D - 35] };
  p.w.state.known.value = [...p.w.state.known.value, k.id];
  p.win.__id = k.id;
  run("readKnown(); study.queue.splice(study.i, 0, __id); enter(); paintStudy();");
  panel.querySelector(".st-in").value = "zzzz";
  key("Enter", panel.querySelector(".st-in"));
  assert.equal(run("study.result"), "wrong");
  assert.ok(panel.querySelector(".st-res.wrong s"), "what was typed, struck through");
  const at = run("study.i");
  writes.length = 0;
  key("Enter");
  assert.deepEqual(writes.splice(0), [
    ["known", "ops", [{ op: "remove", values: [k.id] }]],
    ["learning", "ops", [{ op: "add", values: [k.id] }]],
    ["srs", "patch", { [k.id]: [1, D] }],
    ["days", "update", { [D]: { n: 3, c: 2, a: 1, k: 1, d: 0, t: 1 } }],
    // A miss gathers in the Difficult words (0.9, difficult.js), after the day.
    ["misses", "patch", { [k.id]: [1, D] }],
  ]);
  assert.equal(run(`study.queue[${at + 4}]`), k.id, "back three cards later");
  // The second showing is the easier way round.
  run(`study.i = ${at + 4}; enter();`);
  assert.equal(run("study.recall"), false);
});

test("Vocabulary study: Undo puts the word, its box, its mark and the day back as they were", async () => {
  const p = load({ study: { days: { [D - 1]: { n: 10, c: 9, a: 2, k: 0, d: 1 } } } });
  await p.start();
  const { run, writes, key } = p;
  const first = run("study.queue[0]");
  key(" ");
  key("k");
  writes.length = 0;
  assert.ok(key("u"));
  assert.deepEqual(writes.splice(0), [
    ["srs", "patch", { [first]: null }],
    ["learning", "ops", [{ op: "remove", values: [first] }]],
    // Today's entry is gone again; yesterday's is as it was.
    ["days", "update", { [D - 1]: { n: 10, c: 9, a: 2, k: 0, d: 1 } }],
  ]);
  assert.equal(run("study.i"), 0);
  assert.equal(run("study.phase"), "front");
  assert.equal(run("study.stats.n"), 0);
  assert.equal(run("study.last"), null);
  // Nothing more to undo.
  key("u");
  assert.equal(writes.length, 0);
  // "I know this already" on a new word: known, box 5; and it undoes too.
  assert.ok(key("x"));
  assert.deepEqual(writes.splice(0), [
    ["known", "ops", [{ op: "add", values: [first] }]],
    ["srs", "patch", { [first]: [5, D] }],
    ["days", "update", { [D - 1]: { n: 10, c: 9, a: 2, k: 0, d: 1 }, [D]: { n: 1, c: 1, a: 1, k: 1, d: 0 } }],
  ]);
  key("u");
  assert.deepEqual(writes.splice(0).map((x) => x.slice(0, 2)), [["srs", "patch"], ["known", "ops"], ["days", "update"]]);
});

test("Vocabulary study: the last card finishes the session, which counts the day; Done offers more", async () => {
  const p = load();
  await p.start();
  const { run, writes, panel, key } = p;
  for (let i = 0; i < 5; i++) {
    key(" ");
    // A button with focus keeps Enter for itself: it is never taken as a grade.
    const btn = panel.querySelector(".st-acts .btn");
    btn.focus();
    assert.equal(key("Enter", btn), false);
    p.doc.activeElement = null;
    key(i === 2 ? "l" : "k");
  }
  // The word got wrong came back once: six cards.
  assert.equal(run("study.queue.length"), 6);
  key(" ");
  key("k");
  assert.equal(run("study.phase"), "done");
  const last = writes.filter(([n]) => n === "days").at(-1);
  // q: the first day's quests done (finish a session, learn 5 new words; 3 in a row was not).
  assert.deepEqual(last, ["days", "update", { [D]: { n: 5, c: 4, a: 5, k: 0, d: 1, q: 2 } }]);
  assert.equal(run("Q().streak(daysNow(), today()).n"), 1);
  const done = panel.querySelector(".st-done");
  assert.ok(done.textContent.includes("Session done"));
  // The 0.8 summary (home.js): its title by accuracy, and what was done.
  assert.ok(done.textContent.includes("Great session"));
  assert.ok(done.textContent.includes("4/5 right first time"));
  // None learnt: the new words met instead of "0 learned"; no combo of 3 or more, so no combo line.
  assert.ok(done.textContent.includes("5 new words"));
  assert.ok(!done.textContent.includes("0 learned"));
  assert.ok(!done.textContent.includes("best combo"));
  assert.ok(done.textContent.includes("Next: 5 words tomorrow"));
  // An Enter just after the summary came up (meant for the last card, auto-next) is held: the
  // summary stays to be read.
  assert.ok(key("Enter"));
  assert.equal(run("study.phase"), "done");
  assert.equal(run("study.round"), 0);
  // Enter a moment later: the next round, five new words.
  run("study.finishedAt -= 1000");
  assert.ok(key("Enter"));
  assert.equal(run("study.phase"), "front");
  assert.equal(run("study.round"), 1);
  assert.equal(run("study.queue.filter((id) => stateOf(id) !== 'new').length"), 0);
  // Esc: the word list.
  assert.ok(key("Escape"));
  assert.deepEqual(plain(p.host.opens.at(-1)), ["all", null]);
});

test("Vocabulary study: a session ended after midnight keeps its summary and Undo", async () => {
  const p = load();
  p.clock.now = (D + 1) * 864e5 - 5 * 60e3;
  await p.start();
  const { run, panel, key } = p;
  const n = run("study.queue.length");
  for (let i = 0; i < n - 1; i++) {
    key(" ");
    key("k");
  }
  p.clock.now = (D + 1) * 864e5 + 2 * 60e3;
  key(" ");
  key("k");
  assert.equal(run("study.phase"), "done");
  assert.ok(panel.querySelector(".st-done"), "the summary, not a new day's session");
  assert.equal(run("study.day"), D + 1);
  assert.ok(key("u"));
  assert.equal(run("study.phase"), "front");
  assert.equal(run("study.i"), n - 1);
});

test("Vocabulary study: the screen's Words tab follows the level studied", async () => {
  const p = load({ route: { name: "all", params: null } });
  await p.start();
  const { run, panel } = p;
  const [a, b] = run("pack.levels.map((x) => x.id)");
  assert.equal(run("panel.level"), a);
  // The done screen's Next level moved the level studied on while the screen stayed open.
  run(`lvl = pack.levels[1]`);
  await run("drawPanel()");
  assert.equal(run("panel.level"), b);
  assert.ok(panel.querySelector(".p-bar h2").textContent.includes(run("lvl.label")));
});

test("Vocabulary study: cards and the card's panel never open the study states", async () => {
  const card = load({ mode: "card", surface: null, route: null });
  assert.deepEqual(Object.keys(card.def.state).sort(), ["at", "daily", "known", "learning", "quiz", "seed", "voiceHint"]);
  card.run("paintStudy(); onStudyKey({ key: ' ', target: null })");
  assert.equal(card.def.hold(), false);
  assert.deepEqual(card.opened, []);
  // The card's panel, on the word list: no study states, no tabs.
  const overlay = load({ surface: null, route: { name: "all", params: null } });
  await overlay.start();
  assert.deepEqual(overlay.opened, []);
  assert.ok(overlay.panel.querySelector(".p-list"));
  assert.equal(overlay.panel.querySelector(".st-tabs"), null);
});

test("Vocabulary study: the screen's word list has the Study and Words tabs; Esc goes back to study", async () => {
  const p = load({ route: { name: "all", params: null } });
  await p.start();
  const tabs = p.panel.querySelector(".st-tabs");
  assert.ok(tabs, "tabs in a screen");
  assert.equal(tabs.getAttribute("role"), "tablist");
  // Study, Play (0.9) and Words.
  assert.deepEqual(tabs.children.map((b) => b.dataset.tab), ["study", "play", "all"]);
  assert.deepEqual(tabs.children.map((b) => b.getAttribute("aria-selected")), ["false", "false", "true"]);
  // Esc clears the search first, then goes to study.
  p.run("panel.query = 'apple'");
  assert.ok(p.key("Escape"));
  assert.equal(p.run("panel.query"), "");
  assert.equal(p.host.opens.length, 0);
  p.key("Escape");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["study", null]);
  // The study route in a window has them too; with no surface (a panel) neither route does.
  await p.run("draw()");
  await tick();
  assert.ok(p.panel.querySelector(".st-bar .st-tabs"));
  const q = load({ surface: null });
  await q.start();
  assert.ok(q.panel.querySelector(".st-card"), "the study screen draws");
  assert.equal(q.panel.querySelector(".st-tabs"), null);
});

test("Vocabulary study: a second openPanel(\"detail\") shows the new word; from study it goes back there", async () => {
  const p = load();
  await p.start();
  const [a, b] = [p.run("words[3]"), p.run("words[7]")];
  p.host.route = { name: "detail", params: { id: a.id, level: "a1", from: "study" } };
  await p.run("draw()");
  assert.ok(p.panel.querySelector(".d-top").textContent.includes(a.w));
  p.host.route = { name: "detail", params: { id: b.id, level: "a1", from: "study" } };
  await p.run("draw()");
  assert.ok(p.panel.querySelector(".d-top").textContent.includes(b.w), "the second word, not the first");
  const back = p.panel.querySelector(".p-bar .btn");
  assert.equal(back.textContent, "‹ Back to study");
  back.click();
  assert.deepEqual(plain(p.host.opens.at(-1)), ["study", null]);
  // D on the card opens the word it shows, and the session is where it was.
  p.host.route = { name: "study", params: null };
  await p.run("draw()");
  const id = p.run("study.queue[0]");
  p.key("d");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["detail", { id, level: "a1", from: "study" }]);
  assert.equal(p.run("study.i"), 0);
});

test("Vocabulary study: a session sets no timer, and the side column only draws where it shows", async () => {
  const p = load({ width: "full" });
  await p.start();
  for (let i = 0; i < 5; i++) {
    p.key(" ");
    p.key("k");
  }
  assert.equal(p.run("study.phase"), "done");
  assert.deepEqual(p.timers, []);
  p.run("startSession('learn', 1); paintStudy()");
  const side = p.panel.querySelector(".st-side");
  assert.ok(side, "beside the card, full width");
  assert.ok(side.textContent.includes("5 new"));
  assert.ok(side.textContent.includes("1-day streak"));
  const narrow = load();
  await narrow.start();
  assert.equal(narrow.panel.querySelector(".st-side"), null);
});

test("Vocabulary study: the manifest declares the study states and opens the screen on study; study.js is the first script a screen adds", () => {
  const m = JSON.parse(read(DIR + "manifest.json"));
  assert.equal(m.apiVersion, 3);
  assert.deepEqual(m.contributes.apps[0].screen, { entry: "index.html", route: "study", surfaces: ["page", "window"] });
  const { srs, days, studyPrefs } = m.state;
  assert.deepEqual([srs.scope, srs.kind, srs.shape, srs.key, srs.maxAge], ["plugin", "user", "map", "srs:*", undefined]);
  assert.ok(srs.count.en.includes("{n}") && srs.count.vi.includes("{n}"));
  // The days studied are the user's history (the streak, the heatmap): backed up, never cut by age.
  assert.deepEqual([days.scope, days.kind, days.shape, days.key, days.maxAge, days.max], ["plugin", "user", "map", "days:*", undefined, undefined]);
  assert.deepEqual([studyPrefs.scope, studyPrefs.kind], ["plugin", "state"]);
  for (const s of [srs, days, studyPrefs]) assert.ok(s.label.en && s.label.vi);
  const at = (f) => ORDER.indexOf(f);
  assert.ok(at("speech.js") > 0 && at("speech.js") < at("main.js") && at("main.js") < at("study.js"));
  assert.equal(PARTS.screen.find((f) => f.endsWith(".js")), "study.js");
  // Every string of the page in English and Vietnamese.
  const { run } = load();
  for (const [k, v] of Object.entries(plain(run("STR")))) assert.ok(v.en && v.vi, k);
});

// ---- The screen as the SDK draws it (render and hold) ----

test("Vocabulary study: render draws nothing for marks or the time, holds while typing, and draws a new day's session", async () => {
  const p = load();
  await p.start();
  const { run, panel, render, clock, doc } = p;
  const card = panel.querySelector(".st-card");
  // Its own marks (drawn by grade) and the minute tick: the same nodes stay.
  assert.ok(render(["state.known"]));
  assert.ok(render(["now"]));
  assert.equal(panel.querySelector(".st-card"), card, "nothing drawn again");
  // hold: the answer box with focus, and nothing else.
  run("study.recall = true; study.focus = 'input'; paintStudy()");
  const input = panel.querySelector(".st-in");
  assert.equal(doc.activeElement, input);
  assert.equal(p.def.hold(), true);
  doc.activeElement = panel.querySelector(".st-main");
  assert.equal(p.def.hold(), false);
  run("enter(); paintStudy()");
  // Past midnight, the tick alone: the new day's session, with nothing of yesterday graded.
  clock.now = NOW + 16 * 3600e3;
  assert.ok(render(["now"]));
  assert.equal(run("study.day"), D + 1);
  assert.equal(run("study.drawnDay"), D + 1);
  assert.notEqual(panel.querySelector(".st-card"), card, "drawn again");
  // A session under way is kept over midnight, but the screen is drawn for the new day once.
  p.key(" ");
  p.key("k");
  const at = run("study.i");
  clock.now = NOW + 40 * 3600e3;
  render(["now"]);
  assert.equal(run("study.day"), D + 1, "the session goes on");
  assert.equal(run("study.i"), at);
  assert.equal(run("study.drawnDay"), D + 2);
  const again = panel.querySelector(".st-card");
  render(["now"]);
  assert.equal(panel.querySelector(".st-card"), again, "once");
});

test("Vocabulary study: another level loading shows Loading, and nothing of the level before is studied or graded", async () => {
  const p = load();
  await p.start();
  const { run, panel, render, writes, key } = p;
  key(" ");
  key("k");
  writes.length = 0;
  const a2 = { language: "en", cefr: "a2" };
  // Its pack is read in the next tasks: until then the options name a2 and the words are a1's.
  render(["config"], a2);
  assert.equal(run("levelOf(cfg)"), "en/cefr-a2");
  assert.ok(panel.textContent.includes("Loading…"));
  assert.equal(panel.querySelector(".st-card"), null);
  run("paintStudy()");
  assert.ok(key("u") === false && key("k") === false && key(" ") === false, "no key acts");
  assert.equal(run("study.key"), "en/cefr-a1", "no session keyed to a2 with a1's words");
  assert.equal(panel.querySelector(".st-card"), null);
  run("grade('good'); undoGrade()");
  assert.deepEqual(writes, [], "no mark, box or day written");
  // a2 comes with the full pack (not in the plugin): in, it has no words yet and says so.
  p.win.__cfg = a2;
  await tick();
  await tick();
  render(["pack"]);
  assert.equal(run("loaded.key"), "en/cefr-a2");
  assert.equal(panel.querySelector(".st-card"), null);
  assert.ok(!panel.textContent.includes("Loading…"));
});

test("Vocabulary study: a queued word the pack no longer has is skipped, not drawn", async () => {
  const p = load();
  await p.start();
  const { run, panel } = p;
  const [gone, next] = [run("study.queue[0]"), run("study.queue[1]")];
  p.win.__gone = gone;
  run("byId.delete(__gone); paintStudy()");
  assert.ok(panel.querySelector(".st-card.front"), "a card is drawn");
  assert.equal(run("study.queue[0]"), next);
  assert.equal(run("study.queue.includes(__gone)"), false);
  // None left: the session is done.
  run("for (const id of study.queue) byId.delete(id); paintStudy()");
  assert.equal(run("study.phase"), "done");
});

test("Vocabulary study: another window's grade is drawn by the SDK, never under the answer box", async () => {
  const p = load();
  await p.start();
  const { run, panel, render, invalid, studyHandles } = p;
  const card = panel.querySelector(".st-card");
  invalid.length = 0;
  for (const cb of studyHandles.srs.listeners) cb({}, { by: "other" });
  assert.deepEqual(plain(invalid), ["study"], "asked for, not drawn at once");
  assert.equal(panel.querySelector(".st-card"), card);
  // Its own echo asks for nothing.
  invalid.length = 0;
  for (const cb of studyHandles.days.listeners) cb({}, { by: "self" });
  assert.deepEqual(invalid, []);
  // While an answer is typed, the SDK holds the draw; once it lets go, render draws it.
  run("study.recall = true; study.focus = 'input'; paintStudy()");
  const input = panel.querySelector(".st-in");
  for (const cb of studyHandles.srs.listeners) cb({}, { by: "other" });
  assert.equal(render(["study"]), false, "held");
  assert.equal(panel.querySelector(".st-in"), input, "the box stays");
  p.doc.activeElement = null;
  assert.ok(render(["study"]));
  assert.notEqual(panel.querySelector(".st-in"), input, "drawn once let go");
});

test("Vocabulary study: Esc gives up on a card asking for the word, focus or not; one word due says so", async () => {
  const p = load();
  await p.start();
  const { run, panel, key, doc } = p;
  const w = run("words[40]");
  p.studyHandles.srs.value = { ...p.studyHandles.srs.value, [w.id]: [3, D - 7] };
  p.win.__id = w.id;
  run("study.queue.splice(study.i, 0, __id); enter(); paintStudy();");
  assert.equal(run("study.recall"), true);
  // A click on the card takes the focus out of the box.
  doc.activeElement = panel.querySelector(".st-main");
  assert.ok(key("Escape"));
  assert.equal(run("study.phase"), "back");
  assert.equal(run("study.result"), "gaveup");
  assert.equal(p.host.opens.length, 0, "the session stays");
  // The side column says what Esc does there.
  const q = load({ width: "full" });
  await q.start();
  q.win.__id = w.id;
  q.studyHandles.srs.value = { [w.id]: [3, D - 7] };
  q.run("study.queue.splice(study.i, 0, __id); enter(); paintStudy();");
  assert.ok(q.panel.querySelector(".st-keys").textContent.includes("Show answer"));
  // A session of one word: one word comes back tomorrow, in the singular.
  const r = load();
  await r.start();
  r.run("study.queue = [study.queue[0]]; enter(); paintStudy()");
  r.key(" ");
  r.key("k");
  assert.equal(r.run("study.phase"), "done");
  assert.ok(r.panel.querySelector(".st-done").textContent.includes("Next: 1 word tomorrow"));
  // A refused write shows on the done screen too (the last one counts the day).
  r.run("showSaveError(new Error('disk full'))");
  assert.ok(r.invalid.includes("study"));
  r.render(["study"]);
  const err = r.panel.querySelector(".st-err");
  assert.ok(err && err.textContent.includes("Could not save your progress") && err.title.includes("disk full"));
  assert.equal(err.getAttribute("role"), "alert");
  assert.ok(r.panel.querySelector(".st-done"));
});

test("Vocabulary study: Clear paints the trace again without binding its pointer once more", async () => {
  const p = load();
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) p.run(read(DIR + f));
  let segs = 0;
  const ctx = { setTransform() {}, clearRect() {}, fillText() {}, beginPath() {}, moveTo() {}, lineTo: () => segs++, stroke() {} };
  const make = p.doc.createElement;
  p.doc.createElement = (t) => Object.assign(make(t), t === "canvas" ? { getContext: () => ctx } : {});
  await p.start({ language: "zh", hsk: "1" });
  const { run, panel, key } = p;
  key(" ");
  assert.ok(key("w"));
  const canvas = panel.querySelector(".st-trace");
  assert.ok(canvas, "a canvas to trace on");
  for (let i = 0; i < 3; i++) key("c");
  assert.equal(panel.querySelector(".st-trace"), canvas, "Clear keeps the canvas");
  assert.equal(canvas.handlers.pointerdown.length, 1);
  segs = 0;
  canvas.dispatch("pointerdown", { clientX: 1, clientY: 1, pointerId: 1 });
  canvas.dispatch("pointermove", { clientX: 2, clientY: 2 });
  assert.equal(run("study.strokes.length"), 1, "one stroke, not one per Clear");
  assert.equal(segs, 1);
  assert.equal(run("study.drawing"), true);
  // A resize mid-stroke waits for it to end.
  run("refitStudy()");
  assert.equal(run("study.refitLater"), true);
  segs = 0;
  canvas.dispatch("pointerup");
  assert.equal(run("study.drawing"), false);
  assert.equal(run("study.refitLater"), false);
  assert.equal(segs, 1, "painted again with the stroke");
});

test("Vocabulary study: the trace canvas going mid-stroke never holds the screen", async () => {
  const p = load();
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) p.run(read(DIR + f));
  const ctx = { setTransform() {}, clearRect() {}, fillText() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
  const make = p.doc.createElement;
  p.doc.createElement = (t) => Object.assign(make(t), t === "canvas" ? { getContext: () => ctx } : {});
  await p.start({ language: "zh", hsk: "1" });
  const { run, panel, key } = p;
  key(" ");
  key("w");
  panel.querySelector(".st-trace").dispatch("pointerdown", { clientX: 1, clientY: 1, pointerId: 1 });
  assert.equal(p.def.hold(), true, "held mid-stroke");
  // W again: the canvas goes, and its pointerup with it.
  key("w");
  assert.equal(panel.querySelector(".st-trace"), null);
  assert.equal(run("study.drawing"), false);
  assert.equal(p.def.hold(), false);
  // D mid-stroke, then back to study: the screen draws.
  key("w");
  panel.querySelector(".st-trace").dispatch("pointerdown", { clientX: 1, clientY: 1, pointerId: 2 });
  key("d");
  run("host.openPanel('study')");
  await run("drawPanel()");
  assert.ok(panel.querySelector(".st-card"), "the study screen drew again");
});

// ---- What each frame loads ----

test("Vocabulary: a card loads the card's scripts alone, a quiz card the quiz's too, a screen all of them, and nothing of theirs is drawn before they are in", async () => {
  // Every script and stylesheet of the package is loaded by index.html or named for the screen.
  const files = readdirSync(new URL(DIR, import.meta.url)).filter((f) => /\.(js|css)$/.test(f)).sort();
  assert.deepEqual([...SCRIPTS, "vocab.css", ...PARTS.screen].sort(), files);
  assert.deepEqual(SCRIPTS, ["writing.js", "speech.js", "sfx.js", "main.js"]);
  assert.ok(PARTS.quiz.every((f) => PARTS.screen.includes(f)) && !PARTS.screen.some((f) => SCRIPTS.includes(f)));
  assert.equal(ORDER.length, 19);
  const globals = (p) => Object.keys(p.win).filter((k) => /^Vocab[A-Z]/.test(k)).sort();
  const EAGER = ["VocabSfx", "VocabSpeech", "VocabWriting"];
  const QUIZ = ["VocabDrills", "VocabQuiz", "VocabWordPage"];
  const cfg = { language: "en", cefr: "a1" };
  const glance = (p) => plain(p.def.glance({ state: p.w.state, config: cfg }) ?? null);

  // A card (the tests' DOM has not all of its parts, so its draw stops short): nothing added.
  for (const mode of ["card", "headless"]) {
    const card = load({ mode, surface: null, route: null });
    await card.start().catch(() => {});
    assert.deepEqual(card.added, [], mode);
    assert.deepEqual(globals(card), EAGER, mode);
    assert.ok(glance(card).sub, mode);
    assert.deepEqual(plain(card.invalid), [], mode);
  }

  // A quick quiz card: the quiz's three, once the shell says the variant.
  const quiz = load({ mode: "card", surface: null, route: null, width: "half", height: "short" });
  assert.deepEqual(quiz.added, []);
  quiz.host.variant = "quiz";
  await quiz.start();
  assert.deepEqual(quiz.added, PARTS.quiz);
  assert.deepEqual(globals(quiz), [...QUIZ, ...EAGER].sort());
  assert.equal(quiz.doc.getElementById("quiz").querySelectorAll(".qz-opt").length, 3);

  // A screen (and the panel): all of them, styles first, asked for by the context, before any draw.
  const scr = load();
  assert.deepEqual(scr.added, PARTS.screen);
  assert.equal(globals(scr).length, 18);
  await scr.start();
  assert.ok(scr.panel.querySelector(".st-card"));
  assert.deepEqual(scr.added, PARTS.screen, "asked for once");
  assert.ok(!scr.invalid.includes("parts"), "nothing waited for them");

  // The screen's files slow to come: no draw, no key taken, no error; drawn once the last is in.
  const slow = load({ slow: true });
  assert.deepEqual(slow.added, PARTS.screen);
  assert.deepEqual(globals(slow), EAGER);
  await slow.start();
  assert.equal(slow.panel.children.length, 0);
  assert.equal(slow.key("]"), false);
  assert.equal(slow.render(["size"]), true);
  assert.equal(slow.panel.children.length, 0);
  assert.deepEqual(plain(slow.invalid), []);
  assert.deepEqual(slow.added, PARTS.screen, "not asked for again");
  slow.arrive();
  await tick();
  assert.equal(globals(slow).length, 18);
  assert.deepEqual(plain(slow.invalid), ["parts"]);
  slow.render(["parts"]);
  await tick();
  await tick();
  assert.ok(slow.panel.querySelector(".st-card"));
  assert.equal(slow.key("]"), true);

  // In before any draw: none is asked of the SDK.
  const early = load({ slow: true });
  early.arrive();
  await tick();
  assert.deepEqual(plain(early.invalid), []);

  // A quiz card whose files are slow: no glance and no card until they are in.
  const q = load({ mode: "card", surface: null, route: null, width: "half", height: "short", slow: true });
  q.host.variant = "quiz";
  await q.start();
  assert.deepEqual(q.added, PARTS.quiz);
  assert.equal(glance(q), null);
  assert.equal(q.doc.getElementById("quiz").querySelectorAll(".qz-opt").length, 0);
  q.arrive();
  await tick();
  assert.deepEqual(plain(q.invalid), ["parts"]);
  q.render(["parts"]);
  await tick();
  assert.equal(q.doc.getElementById("quiz").querySelectorAll(".qz-opt").length, 3);
  assert.match(glance(q).sub, /\?$/);
});

test("Vocabulary 0.12: the tabs name their panel; the level is a menu; speakers say what they read; single keys can be turned off", async () => {
  const p = load({ route: { name: "all", params: null } });
  await p.start();
  // ARIA tabs: ids, the panel they control, no aria-pressed beside aria-selected; the page is their panel.
  const tabs = p.panel.querySelector(".st-tabs");
  assert.deepEqual(tabs.children.map((b) => b.id), ["tab-study", "tab-play", "tab-all"]);
  assert.ok(tabs.children.every((b) => b.getAttribute("aria-controls") === "panel" && !b.hasAttribute("aria-pressed")));
  assert.deepEqual(tabs.children.map((b) => b.tabIndex), [-1, -1, 0], "one tab in the Tab order");
  assert.equal(p.panel.getAttribute("role"), "tabpanel");
  assert.equal(p.panel.getAttribute("aria-labelledby"), "tab-all");
  // The app's name heads the screen.
  assert.equal(p.panel.querySelector("h1.st-app").textContent, "Vocabulary");
  // A row's speaker and marks are named by its word, and the word is the button that opens it.
  const li = p.panel.querySelector(".p-list li");
  const word = li.querySelector(".p-open");
  assert.ok(word.getAttribute("aria-label").startsWith("Open "));
  const w = word.getAttribute("aria-label").slice(5);
  assert.equal(li.querySelector(".say").getAttribute("aria-label"), `Listen: ${w}`);
  assert.equal(li.querySelectorAll(".tick").find((b) => !b.classList.contains("learn")).getAttribute("aria-label"), `Mark as known: ${w}`);
  // The study screen: the level is a button that opens the levels as a menu; one picked is studied.
  const s = load();
  await s.start();
  const lv = s.panel.querySelector(".lv-btn");
  assert.equal(lv.getAttribute("aria-haspopup"), "menu");
  lv.click();
  const items = s.panel.querySelectorAll(".lv-menu [role=menuitemradio]");
  assert.ok(items.length > 1);
  assert.equal(items[0].getAttribute("aria-checked"), "true");
  assert.equal(lv.getAttribute("aria-expanded"), "true");
  // A click on the level again closes it (one picked asks the host for that level: host.config.patch).
  lv.click();
  assert.equal(s.panel.querySelector(".lv-menu"), null);
  assert.equal(lv.getAttribute("aria-expanded"), "false");
  // The speech toggle keeps its name; aria-pressed says whether it is on.
  const say = s.panel.querySelector(".say-toggle");
  assert.equal(say.getAttribute("aria-label"), "Read words aloud");
  // Single-key shortcuts: D opens the word, until the ⋯ menu turns them off; Space still shows the answer.
  assert.ok(s.key("d", s.doc.body));
  assert.equal(s.host.opens.at(-1)[0], "detail");
  s.host.route = { name: "study", params: null };
  const n = s.host.opens.length;
  await s.run("study.h.prefs.patch({ keys: false })");
  await tick();
  assert.equal(s.run("singleKeys()"), false);
  assert.equal(s.key("d", s.doc.body), false);
  assert.equal(s.host.opens.length, n, "nothing opened");
  assert.ok(s.key(" ", s.doc.body), "Space is not a single character: it still works");
  // Never in a text box, whatever the setting.
  await s.run("study.h.prefs.patch({ keys: true })");
  await tick();
  const box = s.doc.createElement("input");
  assert.equal(s.key("d", box), false);
});
