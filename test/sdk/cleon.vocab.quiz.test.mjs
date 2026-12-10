// node --test test/sdk/cleon.vocab.quiz.test.mjs
// Vocabulary 0.10: the Quick quiz card (quiz.js, variant "quiz") and the word page (wordpage.js,
// main.js drawDetail's hook), on cleon.vocab.page.mjs's page. The quiz never opens the study
// states, keeps its question in the widget's `quiz` state (a reload shows the same one), counts
// a run of right answers and its best, and takes 1-3, → and Enter; the word page shows the
// word's box on a ladder, starts a one-word Drill, draws a monogram where there is no picture,
// lists the Chinese words sharing a character and goes ← → through the list it came from.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, tick, read, DIR, ORDER, PARTS } from "./cleon.vocab.page.mjs";

/** A quick quiz card at `width` x `height` (6x4: narrow, short). */
async function quizCard({ states = {}, width = "narrow", height = "short", cfg } = {}) {
  const p = load({ mode: "card", surface: null, route: null, states, width, height });
  p.host.variant = "quiz";
  await p.start(cfg);
  const box = p.doc.getElementById("quiz");
  return { ...p, box, value: () => plain(p.w.state.quiz.value) };
}
const opts = (box) => box.querySelectorAll(".qz-opt");
const quizWrites = (writes) => writes.filter(([n]) => n === "quiz");

test("Vocabulary quiz: the card opens no study state; its question is saved, three options, the right one among them", async () => {
  const p = await quizCard({ states: { learning: ["apple", "book"], known: ["cat"] } });
  assert.deepEqual(p.opened, [], "no srs, days, studyPrefs, trophies, misses or best");
  const v = p.value();
  assert.ok(v && v.o.length === 3 && v.o.includes(v.id), JSON.stringify(v));
  assert.equal(new Set(v.o).size, 3);
  assert.equal(v.a, null);
  assert.equal(v.run, 0);
  assert.equal(quizWrites(p.writes).length, 1, "written once");
  assert.equal(opts(p.box).length, 3);
  assert.equal(p.box.hidden, false);
  // The card's other parts are hidden, the footer too (the quiz has its own).
  for (const id of ["main", "line", "tile", "grid", "foot"]) assert.equal(p.doc.getElementById(id).hidden, true, id);
  // A redraw shows the same question and writes nothing.
  p.run("draw()");
  assert.deepEqual(p.value(), v);
  assert.equal(quizWrites(p.writes).length, 1);
  // The tray and pills: the word with "?" for its meaning.
  const g = plain(p.def.glance({ state: p.w.state, config: p.win.__cfg }));
  assert.ok(/\?$/.test(g.sub) && g.sub.includes(p.run(`S.written(byId.get(${JSON.stringify(v.id)}), pack, cfg)`)), JSON.stringify(g));
  assert.equal(p.timers.length, 0, "no timer");
});

test("Vocabulary quiz: a right tap raises the run and the best; a wrong one resets the run and marks both", async () => {
  const p = await quizCard();
  let v = p.value();
  const right = v.o.indexOf(v.id);
  opts(p.box)[right].click();
  v = p.value();
  assert.equal(v.a, right);
  assert.equal(v.run, 1);
  assert.equal(v.top, 1);
  assert.ok(opts(p.box)[right].classList.contains("ok"));
  assert.equal(opts(p.box)[right].querySelector(".qz-mk").textContent, "✓");
  // Answered: a second tap changes nothing.
  opts(p.box)[(right + 1) % 3].click();
  assert.equal(p.value().run, 1);
  // Next, then right again: 2 in a row.
  p.box.querySelector(".qz-next").click();
  v = p.value();
  assert.equal(v.a, null);
  assert.equal(v.run, 1);
  opts(p.box)[v.o.indexOf(v.id)].click();
  assert.equal(p.value().run, 2);
  assert.equal(p.value().top, 2);
  p.box.querySelector(".qz-next").click();
  v = p.value();
  const wrong = [0, 1, 2].find((i) => v.o[i] !== v.id);
  opts(p.box)[wrong].click();
  v = p.value();
  assert.equal(v.run, 0, "a wrong answer ends the run");
  assert.equal(v.top, 2, "the best stays");
  assert.ok(opts(p.box)[wrong].classList.contains("bad"));
  assert.equal(opts(p.box)[wrong].querySelector(".qz-mk").textContent, "✗");
  assert.ok(opts(p.box)[v.o.indexOf(v.id)].classList.contains("ok"), "the right one is shown");
  assert.ok(p.box.querySelector(".qz-run").textContent.includes("best 2"));
  // No auto-advance: the answered question stays through a redraw.
  p.run("draw()");
  assert.equal(p.value().a, wrong);
  // The quiz never touches known or learning.
  assert.equal(p.writes.filter(([n]) => n !== "quiz").length, 0);
  assert.equal(p.timers.length, 0);
});

test("Vocabulary quiz: a reload shows the same question, answered as it was", async () => {
  const first = await quizCard();
  const v = first.value();
  opts(first.box)[v.o.indexOf(v.id)].click();
  const saved = first.value();
  const again = await quizCard({ states: { quiz: saved } });
  assert.deepEqual(again.value(), saved);
  assert.equal(quizWrites(again.writes).length, 0, "nothing written on reload");
  const texts = opts(again.box).map((b) => b.querySelector(".qz-ot").textContent);
  assert.deepEqual(texts, opts(first.box).map((b) => b.querySelector(".qz-ot").textContent));
  assert.ok(opts(again.box)[saved.a].classList.contains("ok"));
  // A stored question of words the level no longer has is replaced, the run and best kept.
  const stale = await quizCard({ states: { quiz: { id: "nope", o: ["nope", "x", "y"], a: null, run: 4, top: 7 } } });
  const n = stale.value();
  assert.ok(n.id !== "nope" && n.run === 4 && n.top === 7, JSON.stringify(n));
});

test("Vocabulary quiz: keys 1-3 answer, repeats are swallowed, → asks the next, Enter opens the word, Space says it", async () => {
  const p = await quizCard();
  let v = p.value();
  const right = v.o.indexOf(v.id);
  const wrong = [0, 1, 2].find((i) => i !== right);
  // A held key does not answer.
  assert.equal(p.key(String(wrong + 1), undefined, { repeat: true }), true);
  assert.equal(p.value().a, null);
  assert.equal(p.key("", undefined, { code: `Digit${right + 1}` }), true, "by the key's place");
  assert.equal(p.value().a, right);
  assert.equal(p.value().run, 1);
  const was = p.value().id;
  assert.equal(p.key("ArrowRight", p.doc.body), true);
  v = p.value();
  assert.equal(v.a, null);
  assert.notEqual(v.id, was, "never the same word twice in a row");
  assert.equal(p.key("Enter"), true);
  assert.deepEqual(plain(p.host.opens.at(-1)), ["detail", { id: v.id, level: "a1" }]);
  assert.equal(p.key(" "), true);
  // Other variants' keys are theirs: the card's K is not taken here.
  assert.equal(p.key("k"), false);
  assert.equal(p.timers.length, 0);
});

test("Vocabulary quiz: a level with fewer than 3 words says so; one loading says why", async () => {
  const p = await quizCard();
  p.run("words = words.slice(0, 2); byId = new Map(words.map((x) => [x.id, x])); buildOrder(); VocabQuiz.qz.cur = null; draw()");
  assert.equal(p.box.textContent.includes("Not enough words for a quiz yet"), true, p.box.textContent);
  assert.equal(opts(p.box).length, 0);
  p.run("words = []; byId = new Map(); buildOrder(); draw()");
  assert.ok(p.box.textContent.includes("No words for"));
});

test("Vocabulary quiz: the other variants hide the quiz and show their footer again", async () => {
  const p = await quizCard();
  assert.equal(p.doc.getElementById("quiz").hidden, false);
  // The card's own drawing needs index.html's parts, which the tests' small DOM does not have:
  // the hook before it is what is checked here.
  for (const v of ["card", "daily", "grid"]) {
    p.host.variant = v;
    p.run("try { draw() } catch {}");
    assert.equal(p.doc.getElementById("quiz").hidden, true, v);
    assert.equal(p.doc.getElementById("foot").hidden, false, v);
  }
  // The card's glance is its own again.
  p.host.variant = "card";
  const g = plain(p.run("glanceOf(current())"));
  assert.ok(!/\?$/.test(g.sub || ""), JSON.stringify(g));
  const fresh = load({ mode: "card", surface: null, route: null });
  await fresh.start().catch(() => {});
  assert.equal(quizWrites(fresh.writes).length, 0, "a card never writes a quiz");
});

test("Vocabulary quiz: Chinese at 12x8, the reading hidden until answered", async () => {
  const p = load({ mode: "card", surface: null, route: null, width: "half", height: "tall" });
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) p.run(read(DIR + f));
  p.host.variant = "quiz";
  await p.start({ language: "zh", hsk: "1", reading: "click" });
  const box = p.doc.getElementById("quiz");
  assert.equal(p.doc.documentElement.hasAttribute("data-revealed"), false);
  const v = plain(p.w.state.quiz.value);
  box.querySelectorAll(".qz-opt")[v.o.indexOf(v.id)].click();
  assert.equal(p.doc.documentElement.hasAttribute("data-revealed"), true);
  assert.ok(box.querySelector(".qz-w ruby"), "the word with its pinyin");
});

test("Vocabulary quiz: the manifest declares the variant, its preset and the widget's quiz state; 0.12.0", () => {
  const m = JSON.parse(read(DIR + "manifest.json"));
  assert.equal(m.version, "0.12.0");
  const q = m.variants.quiz;
  assert.deepEqual(q.label, { en: "Quick quiz", vi: "Đố nhanh" });
  assert.ok(q.description.en && q.description.vi);
  assert.deepEqual(q.size.shapes, ["6x4", "6x8", "12x4", "12x8"]);
  assert.deepEqual(q.size.layouts, { standard: "6x8", medium: "6x4", minimal: "6x4" });
  const preset = m.presets.find((x) => x.variant === "quiz");
  assert.deepEqual(preset.config, { language: "en", cefr: "a1" });
  assert.deepEqual(preset.name, { en: "English quick quiz", vi: "Đố nhanh tiếng Anh" });
  const s = m.state.quiz;
  assert.deepEqual({ scope: s.scope, kind: s.kind, key: s.key }, { scope: "widget", kind: "state", key: "quiz:*" });
  assert.ok(s.label.en && s.label.vi);
  const at = (f) => ORDER.indexOf(f);
  assert.ok(at("difficult.js") > 0 && at("difficult.js") < at("quiz.js") && at("quiz.js") < at("wordpage.js"));
  // What a quiz card adds: the wrong options (drills.js), the quiz, the monogram (wordpage.js).
  assert.deepEqual(PARTS.quiz, ["drills.js", "quiz.js", "wordpage.js"]);
  for (const f of ["quiz.js", "wordpage.js"]) assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(read(DIR + f).replace(/\/\/.*$/gm, "")), f);
  const p = load();
  for (const mod of ["VocabQuiz", "VocabWordPage"]) {
    for (const [k, v] of Object.entries(plain(p.run(`${mod}.STR`)))) assert.ok(v.en && v.vi, `${mod}.${k}`);
  }
});

// ---- The word page ----

/** A screen on word `id`'s page, opened from `from` (the session, or the word list). */
async function wordPage(id, { from = "study", study = {}, states = {}, width = "narrow", cfg } = {}) {
  const route = from === "list" ? { name: "all", params: null } : { name: "detail", params: { id, level: "a1", from } };
  const p = load({ route, study, states, width });
  await p.start(cfg);
  if (from === "list") {
    p.run(`panel.detail = ${JSON.stringify(id)}; drawPanel()`);
    await tick();
  }
  await tick();
  await tick();
  return p;
}

test("Vocabulary word page: the memory ladder shows the box from srs, when it comes back, and the misses", async () => {
  const p = await wordPage("apple/n", { study: { srs: { "apple/n": [3, D - 1] }, misses: { "apple/n": [2, D] } } });
  const ladder = p.panel.querySelector(".wp-ladder");
  assert.ok(ladder, "the ladder");
  const dots = ladder.querySelectorAll(".wp-dot");
  assert.equal(dots.length, 7);
  assert.deepEqual(dots.map((d) => d.classList.contains("on")), [true, true, true, true, false, false, false]);
  assert.deepEqual(dots.map((d) => d.classList.contains("cur")), [false, false, false, true, false, false, false]);
  // Box 3 waits 7 days: seen yesterday, back in 6 days.
  assert.ok(p.panel.querySelector(".wp-next").textContent.startsWith("Next review: in 6 days"), p.panel.querySelector(".wp-next").textContent);
  assert.ok(p.panel.querySelector(".wp-miss").textContent.includes("Missed 2× recently"));
  // A word never studied says so.
  const fresh = await wordPage("book/n");
  assert.equal(fresh.panel.querySelector(".wp-next").textContent, "Not studied yet");
  assert.equal(fresh.panel.querySelectorAll(".wp-dot.on").length, 0);
  // A card's panel opens no study state: no ladder.
  const card = load({ surface: null, route: { name: "detail", params: { id: "apple/n", level: "a1" } } });
  await card.start();
  assert.equal(card.panel.querySelector(".wp-ladder"), null);
  assert.deepEqual(card.opened, []);
  assert.equal(card.panel.querySelector(".wp-practise"), null, "Practise is a screen's");
});

test("Vocabulary word page: Practise starts a one-word Drill, and its summary goes back to the word", async () => {
  const p = await wordPage("apple/n");
  const b = p.panel.querySelector(".wp-practise");
  assert.ok(b && !b.disabled);
  assert.ok(b.classList.contains("primary"));
  b.click();
  assert.equal(p.run("study.mode"), "drill");
  assert.deepEqual(plain(p.run("study.queue")), ["apple/n"]);
  assert.equal(p.host.route.name, "study");
  // Graded as any session's (the 0.6 card here); its summary goes back to the word.
  await p.run("drawPanel()");
  p.key(" ", p.doc.body);
  p.key("k", p.doc.body);
  assert.equal(p.run("study.phase"), "done");
  assert.equal(p.writes.filter(([n]) => n === "srs").length, 1, "one grade");
  const backTo = p.panel.querySelectorAll(".hm-sacts button, .d-acts2 button").find((x) => x.textContent.startsWith("Back to the word"));
  assert.ok(backTo, p.panel.textContent);
  backTo.click();
  assert.deepEqual(plain(p.host.route), { name: "detail", params: { id: "apple/n", level: "a1" } });
  // P does the same from the page.
  const q = await wordPage("book/n");
  assert.equal(q.key("p", q.doc.body), true);
  assert.deepEqual(plain(q.run("study.queue")), ["book/n"]);
  assert.equal(q.run("study.drillFrom"), "word");
  assert.equal(q.writes.filter(([n]) => n === "srs").length, 0, "nothing graded yet");
});

test("Vocabulary word page: a monogram in place of a missing picture; the word's colour; none when there is a picture", async () => {
  const p = await wordPage("borrow/v");
  const has = p.run("byId.get('borrow/v').e");
  assert.ok(!has, "borrow has no emoji");
  const m = p.panel.querySelector(".d-top .wp-mono");
  assert.ok(m);
  assert.equal(m.textContent, "B");
  assert.ok(/^var\(--series-[1-6]\)$/.test(m.style["--mc"]), m.style["--mc"]);
  assert.equal(m.style["--ms"], "56px", "56 px in a narrow window");
  const wide = await wordPage("borrow/v", { width: "full" });
  assert.equal(wide.panel.querySelector(".d-top .wp-mono").style["--ms"], "120px");
  const pic = p.run("words.find((w) => w.e).id");
  const q = await wordPage(pic, { cfg: { language: "en", cefr: "a1", picture: true } });
  assert.equal(q.panel.querySelector(".d-top .wp-mono"), null);
  assert.ok(q.panel.querySelector(".d-top .pic"));
  // Pictures off: the monogram again.
  const off = await wordPage(pic, { cfg: { language: "en", cefr: "a1", picture: false } });
  assert.equal(off.panel.querySelector(".d-top .pic"), null);
  assert.ok(off.panel.querySelector(".d-top .wp-mono"));
});

test("Vocabulary word page: Chinese words sharing a character, up to 8, each opening that word", async () => {
  const p = load({ route: { name: "detail", params: { id: null, level: "1", from: "study" } } });
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) p.run(read(DIR + f));
  const id = await (async () => {
    await p.start({ language: "zh", hsk: "1" });
    // A word with a character many others have.
    return p.run(`words.find((w) => [...w.w].length === 1 && words.filter((x) => x !== w && x.w.includes(w.w)).length >= 3).id`);
  })();
  p.host.openPanel("detail", { id, level: "1", from: "study" });
  await p.run("drawPanel()");
  await tick();
  const sec = p.panel.querySelector(".wp-share");
  assert.ok(sec, "the section");
  const chips = sec.querySelectorAll(".wp-chip");
  assert.ok(chips.length >= 3 && chips.length <= 8, String(chips.length));
  const ch = p.run(`byId.get(${JSON.stringify(id)}).w`);
  for (const c of chips) assert.ok(c.querySelector(".wp-cw").textContent.includes(ch), c.textContent);
  chips[0].click();
  assert.equal(p.host.route.name, "detail");
  assert.notEqual(p.host.route.params.id, id);
  // English has no such section.
  const en = await wordPage("apple/n");
  assert.equal(en.panel.querySelector(".wp-share"), null);
});

test("Vocabulary word page: ← and → go through the list it was opened from, shown as i/n", async () => {
  // The word list on Learning: the three words in the level's order.
  const p = await wordPage("book/n", { from: "list", states: { learning: ["apple/n", "book/n", "cat/n"] } });
  p.run(`panel.filter = "learning"; drawPanel()`);
  const ids = p.run(`order.filter((id) => learning.has(id))`);
  p.run(`panel.detail = ${JSON.stringify(ids[1])}; drawPanel()`);
  assert.equal(p.panel.querySelector(".wp-at").textContent, "2/3");
  assert.equal(p.key("ArrowRight", p.doc.body), true);
  assert.equal(p.run("panel.detail"), ids[2]);
  assert.equal(p.panel.querySelector(".wp-at").textContent, "3/3");
  assert.equal(p.panel.querySelectorAll(".wp-nav button")[1].disabled, true, "the last one");
  p.key("ArrowLeft", p.doc.body);
  p.key("ArrowLeft", p.doc.body);
  assert.equal(p.run("panel.detail"), ids[0]);
  // Marked known, the word leaves Learning but the arrows keep the list it was opened from.
  p.run(`toggleKnown(${JSON.stringify(ids[0])}); drawPanel()`);
  assert.equal(p.panel.querySelector(".wp-at").textContent, "1/3");
  // From a session: its words.
  const s = await wordPage("apple/n", { states: {} });
  s.run(`study.queue = ["cat/n", "apple/n", "bird/n"]`);
  await s.run("drawPanel()");
  assert.equal(s.panel.querySelector(".wp-at").textContent, "2/3");
  s.key("ArrowRight", s.doc.body);
  assert.deepEqual(plain(s.host.route), { name: "detail", params: { id: "bird/n", level: "a1", from: "study" } });
  // 420x320: the bar at the bottom with Practise, ✓, ◐ and 🔊.
  const dock = s.panel.querySelector(".wp-dock");
  assert.ok(dock);
  assert.equal(dock.querySelectorAll("button").length, 4);
  assert.equal(s.timers.length, 0);
});
