// node --test test/sdk/cleon.vocab.quizpolish.test.mjs
// Vocabulary 0.10, after review: the Quick quiz's pool (one or two marked words are topped up from
// the level), its options on a small level (never two right ones, never the same text, never cut
// in JS), its feedback (animated for the pick only, a redraw keeping the nodes and the focus), a
// new best told by a chip and a grey flame at 0; the word page's Practise (never ending the
// session it was opened from), its ladder (where Known starts), its keys, its dock's room, and
// Chinese tiles (none beside a short word, neutral otherwise); flag is "lá cờ".
import test from "node:test";
import assert from "node:assert";
import { load, plain, tick, read, DIR } from "./cleon.vocab.page.mjs";

async function quizCard({ states = {}, width = "narrow", height = "short", cfg } = {}) {
  const p = load({ mode: "card", surface: null, route: null, states, width, height });
  p.host.variant = "quiz";
  await p.start(cfg);
  const box = p.doc.getElementById("quiz");
  return { ...p, box, value: () => plain(p.w.state.quiz.value) };
}
const opts = (box) => box.querySelectorAll(".qz-opt");

async function wordPage(id, { from = "study", study = {}, states = {}, width = "narrow", cfg } = {}) {
  const route = { name: "detail", params: { id, level: "a1", from } };
  const p = load({ route, study, states, width });
  await p.start(cfg);
  await tick();
  await tick();
  return p;
}

test("Vocabulary quiz: one marked word is topped up from the level, so it is not asked every time", async () => {
  const p = await quizCard({ states: { learning: ["apple/n"] } });
  const ids = plain(p.run("VocabQuiz.pool()"));
  assert.ok(new Set(ids).size >= 6, `a pool of ${new Set(ids).size}`);
  assert.equal(ids.filter((id) => id === "apple/n").length, 2, "learning still counts twice");
  const asked = new Set();
  for (let i = 0; i < 10; i++) {
    asked.add(p.value().id);
    p.run("VocabQuiz.next()");
  }
  assert.ok(asked.size >= 3, [...asked].join(","));
  // Six marked words or more: those only.
  const six = plain(p.run(`order.filter((id) => byId.get(id).m.en).slice(10, 16)`));
  assert.equal(six.length, 6);
  const q = await quizCard({ states: { known: six } });
  assert.deepEqual(new Set(plain(q.run("VocabQuiz.pool()"))), new Set(six));
});

test("Vocabulary quiz: on a small level no two options mean the same or show the same text; too few gives no question", async () => {
  const p = await quizCard({ cfg: { language: "en", cefr: "a1", meaning: "vi" } });
  p.run(`words = [
    { id: "i/pron", w: "I", p: "pron", m: { en: "I", vi: "tôi" } },
    { id: "we/pron", w: "we", p: "pron", m: { en: "we", vi: "chúng tôi" } },
    { id: "cat/n", w: "cat", p: "n", m: { en: "cat", vi: "con mèo" } },
    { id: "kitty/n", w: "kitty", p: "n", m: { en: "kitty", vi: "con mèo" } },
    { id: "dog/n", w: "dog", p: "n", m: { en: "dog", vi: "con chó" } },
  ]; byId = new Map(words.map((x) => [x.id, x])); buildOrder()`);
  let seen = 0;
  for (let k = 0; k < 30; k++) {
    const q = plain(p.run("VocabQuiz.fresh(null)"));
    if (!q) continue;
    seen++;
    const texts = q.o.map((id) => p.run(`S.fold(S.meaning(byId.get(${JSON.stringify(id)}).m, cfg).text)`));
    assert.equal(new Set(texts).size, 3, texts.join(" | "));
    const holds = (a, b) => ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
    for (const a of texts) for (const b of texts) if (a !== b) assert.ok(!holds(a, b), `${a} / ${b}`);
  }
  assert.ok(seen > 0, "some questions");
  // Three words of which two mean the same: no question at all.
  p.run(`words = words.filter((w) => ["i/pron", "we/pron", "dog/n"].includes(w.id)); byId = new Map(words.map((x) => [x.id, x])); buildOrder()`);
  assert.equal(p.run("VocabQuiz.fresh(null)"), null);
});

test("Vocabulary quiz: the feedback animates for the pick only; a redraw keeps the nodes, and focus stays in the card", async () => {
  const p = await quizCard();
  const v = p.value();
  const right = v.o.indexOf(v.id);
  const before = p.box.querySelector(".qz-opts");
  p.run("draw()");
  assert.equal(p.box.querySelector(".qz-opts"), before, "the same card is not drawn again");
  // A keyboard user on an option picks it: focus goes to ›, and the card flashes once.
  opts(p.box)[right].focus();
  opts(p.box)[right].click();
  assert.ok(p.box.classList.contains("qz-flash"));
  assert.ok(p.doc.activeElement?.classList?.contains("qz-next"), "focus on ›");
  // The state's echo draws nothing again: the pop is not restarted.
  const answered = p.box.querySelector(".qz-opts");
  p.run("draw()");
  assert.equal(p.box.querySelector(".qz-opts"), answered);
  assert.ok(p.box.classList.contains("qz-flash"));
  // A resize draws again, without the flash.
  p.host.size = { w: "half", h: "short" };
  p.run("draw()");
  assert.notEqual(p.box.querySelector(".qz-opts"), answered);
  assert.equal(p.box.classList.contains("qz-flash"), false);
  // › with focus: the next question, focus on its first option.
  p.box.querySelector(".qz-next").focus();
  p.box.querySelector(".qz-next").click();
  assert.equal(p.value().a, null);
  assert.ok(p.doc.activeElement?.classList?.contains("qz-opt"), "focus on an option");
  const css = read(DIR + "vocab.css");
  assert.ok(css.includes(".qz-flash .qz-opt.bad{animation:qz-shake"));
  assert.ok(!/^\.qz-opt\.bad\{animation/m.test(css));
});

test("Vocabulary quiz: a new best of 3 or more shows a chip; the flame is grey at 0; options are not cut in JS", async () => {
  const p = await quizCard();
  assert.ok(p.box.querySelector(".qz-run").classList.contains("cold"));
  for (let i = 0; i < 3; i++) {
    const v = p.value();
    opts(p.box)[v.o.indexOf(v.id)].click();
    if (i < 2) {
      assert.equal(p.box.querySelector(".qz-newbest"), null, `run ${i + 1}`);
      p.run("VocabQuiz.next()");
    }
  }
  assert.equal(p.box.querySelector(".qz-newbest").textContent, "New best!");
  assert.equal(p.box.querySelector(".qz-run").classList.contains("cold"), false);
  p.run("VocabQuiz.next()");
  assert.equal(p.box.querySelector(".qz-newbest"), null, "gone with the next question");
  // Options as long as their senses: the card's CSS clamps them.
  assert.equal(p.run(`VocabDrills.optionText("x".repeat(60), 2, Infinity).text.length`), 60);
  assert.equal(p.run(`VocabDrills.optionText("x".repeat(60)).text.length`), 48, "elsewhere still 48");
  for (let k = 0; k < 15; k++) {
    for (const o of opts(p.box)) assert.ok(!o.querySelector(".qz-ot").textContent.endsWith("…"), o.querySelector(".qz-ot").textContent);
    p.run("VocabQuiz.next()");
  }
});

test("Vocabulary quiz: at 6x8 the example's place is kept before answering; Chinese at 6x4 shows no tile beside the word", async () => {
  const p = await quizCard({ height: "tall" });
  for (let k = 0; k < 10 && !p.run(`!!byId.get(${JSON.stringify(p.value().id)}).x`); k++) p.run("VocabQuiz.next()");
  if (p.run(`!!byId.get(${JSON.stringify(p.value().id)}).x`)) {
    const ex = p.box.querySelector(".qz-ex");
    assert.ok(ex, "the example is there");
    assert.equal(ex.style.visibility, "hidden");
    assert.equal(ex.getAttribute("aria-hidden"), "true");
    opts(p.box)[0].click();
    assert.notEqual(p.box.querySelector(".qz-ex").style.visibility, "hidden");
  }
  const zh = load({ mode: "card", surface: null, route: null, width: "narrow", height: "short" });
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) zh.run(read(DIR + f));
  zh.host.variant = "quiz";
  await zh.start({ language: "zh", hsk: "1", picture: false });
  const box = zh.doc.getElementById("quiz");
  assert.equal(box.querySelector(".wp-mono"), null);
  assert.equal(box.querySelector(".qz-pic"), null);
});

test("Vocabulary word page: Practise waits while the session it was opened from is under way", async () => {
  const p = await wordPage("apple/n");
  // Not yet graded: nothing to lose, Practise may start.
  p.run(`study.queue = ["cat/n", "apple/n", "bird/n"]; study.i = 0; study.phase = "front"; study.mode = "learn"; study.graded = new Set()`);
  await p.run("drawPanel()");
  assert.equal(p.panel.querySelector(".wp-practise").disabled, false);
  p.run(`study.i = 1; study.graded = new Set(["cat/n"])`);
  await p.run("drawPanel()");
  const b = p.panel.querySelector(".wp-practise");
  assert.equal(b.disabled, true);
  assert.equal(b.title, "Finish the session first");
  assert.equal(p.panel.querySelector(".wp-dpr").disabled, true, "in the dock too");
  p.key("p", p.doc.body);
  assert.deepEqual(plain(p.run("study.queue")), ["cat/n", "apple/n", "bird/n"], "the session is kept");
  assert.equal(p.run("study.i"), 1);
  assert.equal(p.run("study.mode"), "learn");
  // Done: Practise again.
  p.run(`study.phase = "done"`);
  await p.run("drawPanel()");
  assert.equal(p.panel.querySelector(".wp-practise").disabled, false);
});

test("Vocabulary word page: the ladder says where Known starts; K, L and S shown; the dock's room goes with the page", async () => {
  const p = await wordPage("book/n", { width: "full" });
  const k = p.panel.querySelector(".wp-dot.k");
  assert.ok(k.title.includes("Known from 4/6"), k.title);
  assert.ok(p.panel.querySelector(".wp-ends .wp-kn").textContent.includes("Known"));
  const keys = p.panel.querySelector(".d-acts").querySelectorAll("kbd").map((x) => x.textContent);
  assert.deepEqual(keys, ["P", "K", "L"]);
  assert.ok(p.panel.querySelector(".d-top .say").title.endsWith("(S)"));
  // Narrow: the dock in the panel, and no class left behind for the views after it.
  const n = await wordPage("book/n");
  assert.ok(n.panel.querySelector(".wp-dock"));
  assert.equal(n.panel.classList.contains("wp-docked"), false);
  const css = read(DIR + "vocab.css");
  assert.ok(css.includes("#panel:has(> .wp-dock){padding-bottom:40px}"));
  assert.ok(!css.includes("wp-docked"));
  assert.ok(css.includes("html:is([data-w=narrow],[data-w=mini]) .wp-cm{display:none}"));
});

test("Vocabulary word page: Chinese, no tile beside a short word, neutral tiles otherwise; 6 chips at 420x320", async () => {
  const p = load({ route: { name: "detail", params: { id: null, level: "1", from: "study" } } });
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) p.run(read(DIR + f));
  await p.start({ language: "zh", hsk: "1", picture: false });
  const one = p.run(`words.find((w) => [...w.w].length === 1 && words.filter((x) => x !== w && x.w.includes(w.w)).length >= 7).id`);
  p.host.openPanel("detail", { id: one, level: "1", from: "study" });
  await p.run("drawPanel()");
  await tick();
  assert.equal(p.panel.querySelector(".d-top .wp-mono"), null, "no tile beside the word");
  const chips = p.panel.querySelectorAll(".wp-chip").length;
  assert.ok(chips >= 1 && chips <= 6, String(chips));
  const m = p.run(`VocabWordPage.monogram(byId.get(${JSON.stringify(one)}), 56)`);
  assert.ok(m.classList.contains("wp-mono-han"));
  assert.equal(m.style["--mc"], "var(--faint)");
});

test("Vocabulary pack: flag is lá cờ", () => {
  assert.ok(read(DIR + "packs/en/cefr-a1.js").includes(`{"id":"flag/n","w":"flag","p":"n","ipa":"/ˈflæɡ/","m":{"vi":"lá cờ"}}`));
});
