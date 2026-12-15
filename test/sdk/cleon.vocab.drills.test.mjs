// node --test test/sdk/cleon.vocab.drills.test.mjs
// Vocabulary's exercises, pure (packages/cleon.vocab/drills.js): which kind a word gets by its box,
// the same question for the same seed, the wrong options (never the same word, meaning or one
// holding the other), the gap of a sentence only on an exact match, tiles in each script, tones,
// the "hard" grade of study.js, and what an answer earns. Run on the real starter levels.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, read, DIR } from "./cleon.vocab.page.mjs";

/** The page as a card (no screen), with the Chinese and Japanese starter levels loaded too. */
function lab() {
  const p = load();
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js", "packs/ja/pack.js", "packs/ja/jlpt-n5.js"]) p.run(read(DIR + f));
  const G = p.run("GLYX_VOCAB");
  const Dr = p.run("VocabDrills");
  const W = p.run("VocabWriting");
  const levels = { en: G["en/cefr-a1"].words, zh: G["zh/hsk-1"].words, ja: G["ja/jlpt-n5"].words };
  const packs = { en: G.en, zh: G.zh, ja: G.ja };
  /** What practice.js gives choose(): the word's box and what the screen can do. */
  const ctx = (lang, over = {}) => ({
    pack: packs[lang], cfg: { reading: "shown", picture: true, ...(over.cfg || {}) }, box: 0, met: false, again: false,
    recallable: false, voice: false, listen: true, words: levels[lang],
    written: (x) => x.w, meaning: (x) => x.m.vi || x.m.en, fold: W.fold, meaningLang: "vi", ...over,
  });
  return { p, Dr, W, levels, packs, ctx, word: (lang, id) => levels[lang].find((x) => x.id === id) };
}

test("Vocabulary drills: the tier follows the box; from box 3 only typed kinds, never for Chinese or Japanese with the reading off", () => {
  const { Dr, levels, ctx } = lab();
  assert.equal(Dr.tierOf({ box: 0 }), "A");
  assert.equal(Dr.tierOf({ box: 1 }), "A");
  assert.equal(Dr.tierOf({ box: 2 }), "B");
  assert.equal(Dr.tierOf({ box: 2, met: true }), "A");
  assert.equal(Dr.tierOf({ box: 5, again: true }), "A");
  assert.equal(Dr.tierOf({ box: 3 }), "C");
  assert.equal(Dr.tierOf({ box: 6 }), "C");
  const A = new Set(Dr.TIERS.A);
  const B = new Set(Dr.TIERS.B);
  const typed = new Set(["recall", "dictation", "clozeType"]);
  for (let i = 0; i < 60; i++) {
    const e = levels.en[i * 7];
    assert.ok(A.has(Dr.choose(e, ctx("en", { box: 1 }), "", Dr.rng(i)).kind), e.id);
    assert.ok(B.has(Dr.choose(e, ctx("en", { box: 2, recallable: true }), "", Dr.rng(i)).kind), e.id);
    assert.ok(typed.has(Dr.choose(e, ctx("en", { box: 3, recallable: true }), "", Dr.rng(i)).kind), e.id);
  }
  // Chinese and Japanese with the reading off: not recallable (study.js), so never typed.
  for (const lang of ["zh", "ja"]) {
    for (let i = 0; i < 40; i++) {
      const e = levels[lang][i * 5];
      const k = Dr.choose(e, ctx(lang, { box: 4, recallable: false, cfg: { reading: "off" } }), "", Dr.rng(i)).kind;
      assert.ok(!typed.has(k), `${e.id}: ${k}`);
      assert.notEqual(k, "tone", "no tones without the reading");
    }
  }
  // The kind of the step before is avoided when another can be asked.
  const e = levels.en.find((x) => x.e && x.w === "apple");
  for (let i = 0; i < 20; i++) assert.notEqual(Dr.choose(e, ctx("en", { box: 0 }), "meaning", Dr.rng(i)).kind, "meaning");
  // A level too small for three wrong options: the 0.6 card.
  assert.equal(Dr.choose(levels.en[0], ctx("en", { words: levels.en.slice(0, 3) }), "", Dr.rng(1)).kind, "card");
});

test("Vocabulary drills: the same seed gives the same question; another seed another", () => {
  const { Dr, levels, ctx } = lab();
  const e = levels.en[12];
  const a = plain(Dr.choose(e, ctx("en", { box: 2, recallable: true }), "", Dr.rng(Dr.seedOf("en/cefr-a1", D, 0, e.id, 3))));
  const b = plain(Dr.choose(e, ctx("en", { box: 2, recallable: true }), "", Dr.rng(Dr.seedOf("en/cefr-a1", D, 0, e.id, 3))));
  assert.deepEqual(a, b);
  const many = new Set();
  for (let i = 0; i < 12; i++) many.add(JSON.stringify(plain(Dr.choose(e, ctx("en", { box: 0 }), "", Dr.rng(Dr.seedOf("en/cefr-a1", D, 0, e.id, i))))));
  assert.ok(many.size > 3, "the options move with the seed");
  assert.equal(Dr.seedOf("a", 1), Dr.seedOf("a", 1));
  assert.notEqual(Dr.seedOf("a", 1), Dr.seedOf("a", 2));
});

test("Vocabulary drills: four options, never the same word or meaning, of the same part of speech where it can", () => {
  const { Dr, W, levels, ctx } = lab();
  for (const lang of ["en", "zh", "ja"]) {
    const c = ctx(lang);
    for (let i = 0; i < 50; i++) {
      const e = levels[lang][(i * 13) % levels[lang].length];
      const ex = Dr.make("meaning", e, c, Dr.rng(i));
      if (!ex) continue;
      assert.equal(ex.opts.length, 4);
      assert.equal(new Set(ex.opts).size, 4, "distinct ids");
      assert.ok(ex.opts.includes(e.id));
      const others = ex.opts.filter((id) => id !== e.id).map((id) => levels[lang].find((x) => x.id === id));
      for (const o of others) {
        assert.notEqual(o.w, e.w, `${lang} ${e.id}: same word`);
        assert.ok(!Dr.sameMeaning(c, c.meaning(o), c.meaning(e)), `${lang} ${e.id} ~ ${o.id}: ${c.meaning(o)} / ${c.meaning(e)}`);
      }
      const shown = ex.opts.map((id) => Dr.optionText(c.meaning(levels[lang].find((x) => x.id === id))).text);
      assert.equal(new Set(shown.map(W.fold)).size, 4, "no two options read the same");
      if (lang === "en" && e.p === "n") assert.ok(others.every((o) => o.p === "n"), `${e.id}: nouns beside a noun`);
    }
  }
  // Options in the answer's language only: a word with no English meaning would show Vietnamese.
  const enFirst = ctx("en", { meaning: (x) => x.m.en || x.m.vi, meaningLangOf: (x) => (x.m.en ? "en" : "vi") });
  for (let i = 0; i < 40; i++) {
    const e = levels.en[i * 17];
    const ex = Dr.make("meaning", e, enFirst, Dr.rng(i));
    if (ex) assert.equal(new Set(ex.opts.map((id) => enFirst.meaningLangOf(levels.en.find((x) => x.id === id)))).size, 1, e.id);
  }
  // "tôi" is held by "chúng tôi": a word meaning one never stands beside a word meaning the other.
  const c = ctx("zh");
  assert.ok(Dr.sameMeaning(c, "tôi", "chúng tôi; chúng ta"));
  assert.ok(!Dr.sameMeaning(c, "ăn", "bàn"), "whole words, not letters");
  // The option's text: two parts at most (no "…" for the rest, which would mark the long ones),
  // no glosses in brackets, 48 characters, the whole as its title.
  assert.deepEqual(plain(Dr.optionText("a; b; c")), { text: "a; b", title: "a; b; c" });
  assert.equal(Dr.optionText("x".repeat(60)).text.length, 48);
  assert.equal(Dr.optionText("tay, bàn tay (người); bàn chân trước (loài vật bốn chân)", 1).text, "tay, bàn tay");
  assert.equal(Dr.optionText("(đứng trước động từ)", 2).text, "(đứng trước động từ)", "a meaning all in brackets is kept");
  assert.equal(Dr.optionParts("con chim"), 1);
  assert.equal(Dr.optionParts("a; b; c"), 2);
});

test("Vocabulary drills: the options show as many parts as the answer and the answer seldom stands out by its length", () => {
  const { Dr, levels, ctx } = lab();
  const c = ctx("en");
  const L = (s) => [...s].length;
  let odd = 0;
  let n = 0;
  for (let i = 0; i < 300; i++) {
    const e = levels.en[(i * 7) % levels.en.length];
    const ex = Dr.make("meaning", e, c, Dr.rng(i));
    if (!ex) continue;
    n++;
    const parts = Dr.optionParts(c.meaning(e));
    const texts = ex.opts.map((id) => Dr.optionText(c.meaning(levels.en.find((x) => x.id === id)), parts).text);
    for (const t of texts) assert.ok(!/[()]/.test(t) || /^\(.*\)$/.test(t), t);
    const mine = L(Dr.optionText(c.meaning(e), parts).text);
    const rest = texts.filter((_, k) => ex.opts[k] !== e.id).map(L);
    if (mine * 1.8 <= Math.min(...rest) || mine >= Math.max(...rest) * 1.8) odd++;
  }
  assert.ok(odd / n < 0.08, `the answer stood out by its length in ${odd} of ${n}`);
});

test("Vocabulary drills: listening never offers a word that sounds the same (sun, son)", () => {
  const { Dr, ctx, word } = lab();
  const sun = word("en", "sun/n");
  const c = ctx("en", { voice: true });
  for (let i = 0; i < 60; i++) {
    const ex = Dr.make("hear", sun, c, Dr.rng(i));
    assert.ok(ex && !ex.opts.includes("son/n"), `seed ${i}: ${ex?.opts}`);
  }
  for (let i = 0; i < 30; i++) assert.ok(!Dr.make("hear", word("en", "two/num"), c, Dr.rng(i)).opts.some((id) => ["to/prep", "to/part", "too/adv"].includes(id)));
  assert.ok(Dr.homophones(sun, word("en", "son/n")));
  assert.ok(!Dr.homophones(sun, word("en", "apple/n")));
});

test("Vocabulary drills: a word twice in its sentence has no gap; kana decoys in the word's script", () => {
  const { Dr, packs, levels, word, ctx } = lab();
  assert.equal(Dr.cloze(word("en", "hand/n"), packs.en, {}), null, "hand in hand");
  assert.equal(Dr.cloze({ w: "hand", x: { s: "Hand in hand." } }, packs.en, {}), null, "either case");
  assert.equal(Dr.cloze({ w: "我", x: { s: "我爱我家。" } }, packs.zh, {}, {}), null);
  assert.equal(Dr.cloze({ w: "ねこ", x: { s: "ねこはねこ。" } }, packs.ja, {}, {}), null);
  assert.ok(!Dr.eligible("cloze", word("en", "hand/n"), ctx("en")));
  const KATA = /\p{Script=Katakana}/u;
  const kata = levels.ja.filter((x) => x.r && /^[\p{Script=Katakana}ー]+$/u.test(x.r) && [...x.r].length >= 2 && [...x.r].length < 7);
  assert.ok(kata.length > 0, "a katakana word in N5");
  for (const e of kata) for (let i = 0; i < 5; i++) {
    const t = Dr.tiles(e, packs.ja, {}, levels.ja, Dr.rng(i), ctx("ja"));
    const decoys = t.tiles.map((x) => x.t).filter((x, k, all) => all.indexOf(x) === k && !t.answer.includes(x));
    for (const d of decoys) assert.ok(KATA.test(d) || d === "ー", `${e.r}: ${d}`);
  }
  const hira = levels.ja.find((x) => x.r === "ありがとう");
  for (let i = 0; i < 10; i++) {
    const t = Dr.tiles(hira, packs.ja, {}, levels.ja, Dr.rng(i), ctx("ja"));
    assert.ok(t.tiles.length > 0 && t.tiles.every((x) => !KATA.test(x.t)), `${i}: ${t.tiles.map((x) => x.t)}`);
  }
});

test("Vocabulary drills: a tier with one kind it can ask takes another from below rather than repeat it, but tier C stays typed", () => {
  const { Dr, levels, ctx } = lab();
  // Chinese with no voice: from box 3 only recall is typed. After a recall, recall again: a choice
  // from below could not carry the word to known (practice.js cap), so it would wait 7 more days.
  let n = 0;
  for (let i = 0; i < 30; i++) {
    const e = levels.zh[(i * 11) % levels.zh.length];
    const c = ctx("zh", { box: 3, recallable: true, voice: false });
    if (!Dr.eligible("recall", e, c)) continue;
    n++;
    assert.equal(Dr.choose(e, c, "recall", Dr.rng(i)).kind, "recall", e.id);
  }
  assert.ok(n > 10, "enough Chinese words can be recalled");
  // Japanese the same way, and English with Listening off and no usable gap: recall again.
  for (let i = 0; i < 20; i++) {
    const e = levels.ja[(i * 13) % levels.ja.length];
    const c = ctx("ja", { box: 4, recallable: true, voice: false });
    if (!Dr.eligible("recall", e, c)) continue;
    assert.equal(Dr.choose(e, c, "recall", Dr.rng(i)).kind, "recall", e.id);
  }
  for (const e of levels.en.filter((x) => !x.x).slice(0, 10)) {
    const c = ctx("en", { box: 3, recallable: true, voice: false, listen: false });
    assert.equal(Dr.choose(e, c, "recall", Dr.rng(3)).kind, "recall", e.id);
  }
  // A word checked after its Intro, with no picture and no voice: "word" after "meaning".
  for (let i = 0; i < 30; i++) {
    const e = levels.zh[(i * 7) % levels.zh.length];
    const c = ctx("zh", { met: true, voice: false, cfg: { picture: false } });
    const k = Dr.choose(e, c, "meaning", Dr.rng(i)).kind;
    assert.equal(k, "word", e.id);
    assert.equal(Dr.choose(e, c, "", Dr.rng(i)).kind, "meaning", "the tier's own kind when it was not the last");
  }
});

test("Vocabulary drills: a gap only where the word is in the sentence as written", () => {
  const { Dr, packs, word } = lab();
  const en = packs.en;
  // "Monkeys love bananas." has no "banana" on its own.
  assert.equal(Dr.cloze(word("en", "banana/n"), en, {}), null);
  const apple = Dr.cloze(word("en", "apple/n"), en, {}, { meaningLang: "vi" });
  assert.deepEqual([apple.before, apple.word, apple.after], ["She eats an ", "apple", " every morning."]);
  assert.equal(apple.translation, "Sáng nào cô ấy cũng ăn một quả táo.");
  // No translation into the language being learnt.
  assert.equal(Dr.cloze(word("en", "apple/n"), en, {}, { meaningLang: "en" }).translation, "");
  // Chinese: in the characters asked for; Japanese: in the sentence, with its furigana.
  const wo = Dr.cloze(word("zh", "我们"), packs.zh, {}, {});
  assert.deepEqual([wo.before, wo.word, wo.after], ["", "我们", "是中国人。"]);
  assert.equal(Dr.cloze(word("zh", "我们"), packs.zh, { script: "traditional" }, {}).word, "我們");
  const ko = Dr.cloze(word("ja", "これ"), packs.ja, {}, {});
  assert.ok(ko && ko.f && ko.before === "" && ko.word === "これ");
});

test("Vocabulary drills: tiles for English letters, Chinese characters and Japanese kana; tones per syllable", () => {
  const { Dr, levels, packs, word, ctx } = lab();
  const apple = word("en", "apple/n");
  const t = Dr.tiles(apple, packs.en, {}, levels.en, Dr.rng(3));
  assert.equal(t.slots, 5);
  assert.deepEqual(plain(t.answer), ["a", "p", "p", "l", "e"]);
  assert.equal(t.tiles.length, 7, "two decoys");
  assert.deepEqual(t.tiles.map((x) => x.t).sort().join(""), [...t.tiles.map((x) => x.t)].sort().join(""));
  for (const c of t.answer) assert.ok(t.tiles.some((x) => x.t === c));
  const wm = Dr.tiles(word("zh", "我们"), packs.zh, {}, levels.zh, Dr.rng(3), ctx("zh"));
  assert.deepEqual(plain(wm.answer), ["我", "们"]);
  assert.equal(wm.tiles.length, 4);
  const ja = levels.ja.find((x) => x.r === "ありがとう");
  const jt = Dr.tiles(ja, packs.ja, {}, levels.ja, Dr.rng(3), ctx("ja"));
  assert.deepEqual(plain(jt.answer), [..."ありがとう"]);
  // Seven kana and more: two by two.
  assert.deepEqual(plain(Dr.tiles({ ...ja, r: "おはようございます" }, packs.ja, {}, levels.ja, Dr.rng(3), ctx("ja")).answer), ["おは", "よう", "ござ", "いま", "す"]);
  assert.ok(Dr.eligible("tiles", apple, ctx("en")));
  assert.ok(!Dr.eligible("tiles", { ...apple, w: "ice cream" }, ctx("en")), "letters only");
  assert.ok(!Dr.eligible("tiles", ja, ctx("ja", { cfg: { reading: "off" } })), "no kana tiles without the reading");
  assert.deepEqual(plain(Dr.tones(word("zh", "我们"))), [3, 5]);
  assert.equal(Dr.tones({ t: "" }), null);
  assert.ok(Dr.eligible("tone", word("zh", "我们"), ctx("zh")));
  assert.ok(!Dr.eligible("tone", word("zh", "我们"), ctx("zh", { cfg: { reading: "off" } })));
  // An answer: the option's index, the tiles or tones placed.
  assert.equal(Dr.outcome({ kind: "tiles", answer: ["a", "b"] }, ["a", "b"]), "right");
  assert.equal(Dr.outcome({ kind: "tone", tones: [3, 5] }, [3, 4]), "wrong");
  assert.equal(Dr.outcome({ kind: "meaning", opts: ["x", "y"], answer: "y" }, 1), "right");
});

test("Vocabulary drills: an answer's grade, and \"hard\" lowers a due word one box without reaching known", () => {
  const { p, Dr } = lab();
  assert.equal(Dr.gradeOf("wrong"), "again");
  assert.equal(Dr.gradeOf("gaveup"), "again");
  assert.equal(Dr.gradeOf("right"), "good");
  assert.equal(Dr.gradeOf("ok"), "good");
  assert.equal(Dr.gradeOf("typo"), "good");
  assert.equal(Dr.gradeOf("right", true), "hard");
  assert.equal(Dr.gradeOf("wrong", true), "again");
  const { schedule, KNOWN_BOX } = p.run("VocabStudy");
  // Due at box 3: down to 2. Not due: the box stays. Never below 1; a word never seen: box 1.
  assert.deepEqual(plain(schedule([3, D - 7], "hard", D)), [2, D]);
  assert.deepEqual(plain(schedule([3, D - 2], "hard", D)), [3, D]);
  assert.deepEqual(plain(schedule([1, D - 1], "hard", D)), [1, D]);
  assert.deepEqual(plain(schedule(null, "hard", D)), [1, D]);
  for (let box = 0; box < KNOWN_BOX; box++) for (const ago of [0, 1, 5, 40]) assert.ok(schedule([box, D - ago], "hard", D)[0] < KNOWN_BOX);
});

test("Vocabulary drills: every string in English and Vietnamese", () => {
  const { p } = lab();
  for (const mod of ["VocabDrills", "VocabSettings", "VocabPractice"]) {
    for (const [k, v] of Object.entries(plain(p.run(`${mod}.STR`)))) assert.ok(v.en && v.vi, `${mod}.${k}`);
  }
  for (const k of Object.keys(plain(p.run("VocabDrills.KINDS")))) if (k !== "card") assert.ok(p.run(`VocabDrills.STR`)[k], k);
});
