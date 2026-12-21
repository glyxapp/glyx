// node --test test/sdk/cleon.typing.test.mjs
// Typing practice (packages/cleon.typing): the word lists as a test needs them; a typed word
// against the one asked for, Vietnamese as input methods type it (a letter first, its marks
// after; the tone on either vowel); what a test scores; the weak letters and the words drawn for
// them; the days in a row; and a finished test kept: its record, its day, its letters, its best.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const DIR = "packages/cleon.typing";
const json = (p, code) => JSON.parse(p.run(`JSON.stringify(${code})`));

test("the word lists: enough of each, no doubles, one word each, Vietnamese precomposed", async () => {
  const p = await mockHost(DIR);
  const lists = json(p, "TYPING_WORDS");
  assert.deepEqual(Object.keys(lists), ["en", "vi"]);
  for (const [lang, { words, lines }] of Object.entries(lists)) {
    assert.ok(words.length >= 250, `${lang}: ${words.length} words`);
    assert.equal(new Set(words).size, words.length, `${lang}: a word twice`);
    for (const w of words) {
      assert.match(w, /^\p{Ll}+$/u, `${lang}: "${w}" is lower-case letters only`);
      assert.equal(w, w.normalize("NFC"), `${lang}: "${w}" is NFC`);
    }
    assert.ok(lines.length >= 40, `${lang}: ${lines.length} lines`);
    assert.equal(new Set(lines).size, lines.length, `${lang}: a line twice`);
    for (const l of lines) {
      assert.equal(l, l.normalize("NFC").trim(), `${lang}: "${l}"`);
      assert.doesNotMatch(l, /\s\s|[^\p{L}\s.,]/u, `${lang}: "${l}" has only letters, single spaces, commas and full stops`);
      assert.match(l, /^\p{Lu}.*\.$/u, `${lang}: "${l}" starts with a capital and ends with a full stop`);
    }
  }
  // Every Vietnamese word is one syllable: a vowel in it, at most 7 letters.
  for (const w of lists.vi.words) assert.ok(w.length <= 7 && /[aeiouyăâêôơư]/.test(w.normalize("NFD").replace(/[̣̀́̃̉]/g, "").normalize("NFC")), w);
});

test("a typed word against the one asked for, as Telex and VNI get there", async () => {
  const p = await mockHost(DIR);
  const marks = (typed, target, final = false) => json(p, `Typing.marks(${JSON.stringify(typed)}, ${JSON.stringify(target)}, ${final})`);
  const same = (a, b) => p.run(`Typing.same(${JSON.stringify(a)}, ${JSON.stringify(b)})`);
  // The tone on either vowel, and a decomposed spelling, are the same word.
  assert.ok(same("hoà", "hòa") && same("thuỷ", "thủy") && same("hòa".normalize("NFD"), "hòa"));
  assert.ok(!same("hoá", "hòa") && !same("hoa", "hòa") && !same("", "a") && !same("Hòa", "hòa"));
  // "tiếng" on its way in Telex: t i e e s n g. Nothing typed so far is a mistake.
  for (const [typed, want] of [["t", "ok todo todo todo todo"], ["tie", "ok ok part todo todo"], ["tiê", "ok ok part todo todo"], ["tiế", "ok ok ok todo todo"], ["tiếng", "ok ok ok ok ok"]]) {
    assert.equal(marks(typed, "tiếng").chars.join(" "), want, typed);
  }
  // d for đ and u for ư are on their way; a mark the letter does not have is a mistake at once.
  assert.deepEqual(marks("d", "đường").chars.slice(0, 1), ["part"]);
  assert.deepEqual(marks("đu", "đường").chars.slice(0, 2), ["ok", "part"]);
  assert.deepEqual(marks("á", "anh").chars.slice(0, 1), ["bad"]);
  assert.deepEqual(marks("x", "anh").chars.slice(0, 1), ["bad"]);
  // Handed in, what is still on its way is wrong, what was not typed is missing, and what is
  // typed past the end is extra.
  assert.deepEqual(marks("tie", "tiếng", true), { chars: ["ok", "ok", "bad", "miss", "miss"], extra: [] });
  assert.deepEqual(marks("thee", "the", true), { chars: ["ok", "ok", "ok"], extra: ["e"] });
  assert.deepEqual(json(p, `Typing.score("thee", "the")`), { right: false, ok: 3, bad: 1 });
  assert.deepEqual(json(p, `Typing.score("hoà", "hòa")`), { right: true, ok: 3, bad: 0 });
});

test("what a test scores: only right words count for the speed, every letter for the accuracy", async () => {
  const p = await mockHost(DIR);
  const result = (words, tail, ms) => json(p, `Typing.result(${JSON.stringify(words)}, ${JSON.stringify(tail)}, ${ms})`);
  // 50 right words of 4 letters in a minute: 250 characters with their spaces, 50 WPM.
  const fifty = Array.from({ length: 50 }, () => ["word", "word"]);
  assert.deepEqual(result(fifty, null, 60000), { wpm: 50, raw: 50, acc: 100, ok: 200, bad: 0, right: 50, words: 50 });
  // The same in 30 seconds is twice the speed.
  assert.equal(result(fifty, null, 30000).wpm, 100);
  // A wrong word counts for the raw speed and the accuracy, not the speed.
  const r = result([["the", "the"], ["teh", "the"], ["and", "and"]], null, 60000);
  assert.deepEqual([r.wpm, r.raw, r.right, r.words, r.ok, r.bad], [2, 2, 2, 3, 7, 2]);
  assert.equal(r.acc, 77.8);
  // The word being typed when the time is up counts while all of it is right.
  assert.equal(result([], ["wor", "word"], 6000).wpm, 6);
  assert.equal(result([], ["wxr", "word"], 6000).wpm, 0);
  assert.equal(result([], ["wxr", "word"], 6000).raw, 6);
  // Nothing typed, and no time: no division by nothing.
  assert.deepEqual(result([], ["", "word"], 0), { wpm: 0, raw: 0, acc: 0, ok: 0, bad: 0, right: 0, words: 0 });
  // Vietnamese: a word is its letters as shown, however many keys they took.
  assert.equal(result(Array.from({ length: 30 }, () => ["được", "được"]), null, 60000).wpm, 30);
});

test("the weak letters: counted by letter without its tone, and drawn more often", async () => {
  const p = await mockHost(DIR);
  // "ế" is practised as ê, "Đ" as đ; a comma is no letter.
  assert.deepEqual(json(p, `["ế", "Đ", "a", "ự", ",", "1"].map(Typing.keyOf)`), ["ê", "đ", "a", "ư", null, null]);
  assert.deepEqual(json(p, `Typing.keyTally("tie", "tiếng,")`), { t: [1, 0], i: [1, 0], "ê": [0, 1], n: [0, 1], g: [0, 1] });
  // Kept: added to what is there; a letter typed more than 400 times is halved first.
  assert.deepEqual(json(p, `Typing.keysPatch({ a: { ok: 10, bad: 2 }, b: { ok: 390, bad: 20 } }, { a: [3, 1], b: [1, 0], c: [0, 2] })`), { a: { ok: 13, bad: 3 }, b: { ok: 196, bad: 10 }, c: { ok: 0, bad: 2 } });
  // Weak: typed 20 times or more and wrong 5% or more, worst first.
  const weak = json(p, `Typing.weakKeys({ a: { ok: 95, bad: 5 }, "ư": { ok: 30, bad: 10 }, q: { ok: 3, bad: 3 }, e: { ok: 99, bad: 1 }, "đ": { ok: 18, bad: 2 } })`);
  assert.deepEqual(weak.map((k) => [k.key, k.rate]), [["ư", 0.25], ["đ", 0.1], ["a", 0.05]]);
  // A test for them: more than half its words hold one, against fewer than a third without.
  const share = (weak) => json(p, `(() => { const w = Typing.stream({ lang: "vi", weak: ${JSON.stringify(weak)}, rand: Typing.rng(7) }).take(600); return w.filter((x) => /[ưứừửữự]/.test(x)).length / w.length; })()`);
  assert.ok(share(["ư"]) > 0.55, `with: ${share(["ư"])}`);
  assert.ok(share([]) < 0.3, `without: ${share([])}`);
});

test("the words of a test: never the same twice running; every proverb before one comes again", async () => {
  const p = await mockHost(DIR);
  for (const lang of ["en", "vi"]) {
    const words = json(p, `Typing.stream({ lang: "${lang}", rand: Typing.rng(1) }).take(2000)`);
    assert.equal(words.length, 2000);
    assert.ok(words.every((w, i) => !i || words[i - 1] !== w), `${lang}: a word twice running`);
    assert.ok(new Set(words).size > 200, `${lang}: ${new Set(words).size} different words`);
    const n = json(p, `TYPING_WORDS.${lang}.lines.length`);
    const all = json(p, `TYPING_WORDS.${lang}.lines.join(" ").split(" ").length`);
    const text = json(p, `Typing.stream({ lang: "${lang}", kind: "lines", rand: Typing.rng(3) }).take(${all * 2})`).join(" ");
    const lines = text.match(/[^.]+\./g).map((l) => l.trim());
    assert.equal(new Set(lines.slice(0, n)).size, n, `${lang}: the first round has every proverb once`);
    assert.ok(lines.every((l, i) => !i || lines[i - 1] !== l), `${lang}: a proverb twice running`);
  }
  // The same seed gives the same test.
  assert.deepEqual(json(p, `Typing.stream({ rand: Typing.rng(5) }).take(20)`), json(p, `Typing.stream({ rand: Typing.rng(5) }).take(20)`));
});

test("days in a row, the day of an instant, and the options made whole", async () => {
  const p = await mockHost(DIR);
  const streak = (days, today) => p.run(`Typing.streak(${JSON.stringify(Object.fromEntries(days.map((d) => [d, { n: 1 }])))}, "${today}")`);
  assert.equal(streak([], "2026-12-15"), 0);
  assert.equal(streak(["2026-12-15"], "2026-12-15"), 1);
  assert.equal(streak(["2026-12-13", "2026-12-14", "2026-12-15"], "2026-12-15"), 3);
  // Not practised yet today: the run that reached yesterday still stands; a day missed ends it.
  assert.equal(streak(["2026-12-13", "2026-12-14"], "2026-12-15"), 2);
  assert.equal(streak(["2026-12-12", "2026-12-13"], "2026-12-15"), 0);
  // Across a month and a year.
  assert.equal(streak(["2026-12-30", "2026-12-31", "2027-01-01"], "2027-01-01"), 3);
  // 23:30 UTC is already the next day in Việt Nam.
  const at = Date.UTC(2026, 11, 15, 23, 30);
  assert.equal(p.run(`Typing.dayOf(${at}, "Asia/Ho_Chi_Minh")`), "2026-12-16");
  assert.equal(p.run(`Typing.dayOf(${at}, "UTC")`), "2026-12-15");
  assert.deepEqual(json(p, `Typing.prefsOf(null, "vi-VN")`), { lang: "vi", kind: "words", secs: 60, weak: false });
  assert.deepEqual(json(p, `Typing.prefsOf({ lang: "xx", kind: "lines", secs: 45, weak: 1 }, "en-US")`), { lang: "en", kind: "lines", secs: 60, weak: false });
});

test("a finished test is kept: its record first, its day, its letters, and its kind's best", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  const at = Date.UTC(2026, 11, 15, 3, 0);
  const prefs = { lang: "vi", kind: "words", secs: 60, weak: false };
  const save = async (res, when, keys = {}, pr = prefs) => {
    const out = json(p, `TypingScreen.save(${JSON.stringify(res)}, ${JSON.stringify(pr)}, ${when}, ${JSON.stringify(keys)})`);
    await p.settle();
    return out;
  };
  const res = (wpm, acc = 96.5) => ({ wpm, raw: wpm + 4, acc, ok: 300, bad: 11, right: 60, words: 63 });
  const day = p.run(`Typing.dayOf(${at}, host.timeZone)`);

  // The first of its kind is its best, with nothing beaten.
  const a = await save(res(40), at, { a: [10, 1], "ư": [4, 2] });
  assert.equal(a.prev, null);
  // Each test and a best say the computer it was typed on (host.device); this computer's own best
  // of its kind is kept apart too, for the others to show (docs/profiles.md §6.4).
  assert.deepEqual(a.best, { wpm: 40, acc: 96.5, at, by: "This computer" });
  assert.deepEqual(p.state("mine"), { "vi-words-60": { wpm: 40, acc: 96.5, at } });
  assert.equal(p.state("results")[0].by, "This computer");
  assert.deepEqual(p.state("results").map((r) => [r.wpm, r.raw, r.acc, r.secs, r.lang, r.kind, r.ok, r.bad, r.at]), [[40, 44, 96.5, 60, "vi", "words", 300, 11, at]]);
  assert.deepEqual(p.state("days"), { [day]: { n: 1, secs: 60, best: 40 } });
  assert.deepEqual(p.state("keys"), { a: { ok: 10, bad: 1 }, "ư": { ok: 4, bad: 2 } });
  assert.deepEqual(p.state("bests"), { "vi-words-60": { wpm: 40, acc: 96.5, at, by: "This computer" } });

  // A slower one is kept, first in the list, and leaves the best as it is.
  const b = await save(res(35), at + 60000, { a: [5, 0] });
  assert.equal(b.best, null);
  assert.equal(b.prev, 40);
  assert.deepEqual(p.state("results").map((r) => r.wpm), [35, 40]);
  assert.deepEqual(p.state("days"), { [day]: { n: 2, secs: 120, best: 40 } });
  assert.deepEqual(p.state("keys").a, { ok: 15, bad: 1 });
  assert.equal(p.state("bests")["vi-words-60"].wpm, 40);

  // A faster one is the new best; another kind has a best of its own.
  const c = await save(res(52), at + 120000);
  assert.deepEqual([c.prev, c.best.wpm], [40, 52]);
  await save(res(70, 99), at + 180000, {}, { lang: "en", kind: "lines", secs: 15, weak: false });
  assert.deepEqual(Object.fromEntries(Object.entries(p.state("bests")).map(([k, v]) => [k, v.wpm])), { "vi-words-60": 52, "en-lines-15": 70 });
  assert.deepEqual(p.state("days")[day], { n: 4, secs: 195, best: 70 });

  // No right word: nothing is kept.
  const none = await save({ wpm: 0, raw: 30, acc: 20, ok: 5, bad: 20, right: 0, words: 6 }, at + 240000, { a: [0, 3] });
  assert.equal(none.rec, null);
  assert.equal(p.state("results").length, 4);
  assert.deepEqual(p.state("keys").a, { ok: 15, bad: 1 });

  // What the card says of it: the kind of the last test kept, its best, its last tests oldest first.
  const s = json(p, `Typing.stats({ results: ${JSON.stringify(p.state("results"))}, bests: ${JSON.stringify(p.state("bests"))}, days: ${JSON.stringify(p.state("days"))} }, { lang: "vi", kind: "words", secs: 60 }, "${day}")`);
  assert.deepEqual([s.best.wpm, s.avg, s.acc, s.last, s.today, s.streak, s.tests, s.secs], [52, 42, 96.5, [40, 35, 52], 4, 1, 4, 195]);
  assert.deepEqual(json(p, `Typing.lastMode(${JSON.stringify(p.state("results"))}, { lang: "vi", kind: "words", secs: 60 })`), { lang: "en", kind: "lines", secs: 15 });
});

test("past 500 tests the oldest go, and the card's glance says the best", async () => {
  const at = Date.UTC(2026, 11, 15, 3, 0);
  const results = Array.from({ length: 500 }, (_, i) => ({ id: `r${i}`, at: at - i * 1000, wpm: 30, raw: 32, acc: 95, secs: 60, lang: "en", kind: "words", ok: 100, bad: 5 }));
  const store = { results, bests: { "en-words-60": { wpm: 30, acc: 95, at } }, days: { "2026-12-15": { n: 500, secs: 30000, best: 30 } } };
  const entry = await mockHost(DIR, { mode: "panel" });
  const e = JSON.parse(entry.run(`JSON.stringify(Typing.entry({ wpm: 61, raw: 63, acc: 98, ok: 1, bad: 0 }, { lang: "en", kind: "words", secs: 60 }, ${at + 1000}, "new", { results: ${JSON.stringify(results)}, bests: ${JSON.stringify(store.bests)}, days: ${JSON.stringify(store.days)}, timeZone: "UTC" }))`));
  assert.deepEqual(e.drop, ["r499"]);
  assert.deepEqual([e.prev, e.best.wpm, e.dayKey, e.day], [30, 61, "2026-12-15", { n: 501, secs: 30060, best: 61 }]);

  // The card with no test yet: an invitation, and a glance that says so.
  const card = await mockHost(DIR, { locale: "vi-VN" });
  assert.match(card.run(`document.getElementById("root").textContent`), /Bạn gõ nhanh cỡ nào\?.*Luyện gõ/);
  assert.equal(card.posts.filter((m) => m.type === "glance").pop()?.text, "– Chưa có bài nào");

  // With tests kept: the best of the kind taken last, the mean of its last ten, today's count.
  const rec = (v) => ({ value: v, rev: 1, epoch: "dev", v: 1 });
  const now = Date.now();
  const today = entry.run(`Typing.dayOf(${now}, "UTC")`);
  const some = [52, 48, 44].map((wpm, i) => ({ id: `t${i}`, at: now - i * 60000, wpm, raw: wpm + 3, acc: 96, secs: 30, lang: "vi", kind: "lines", ok: 100, bad: 4 }));
  const full = await mockHost(DIR, { locale: "vi-VN", store: { states: { results: rec(some), bests: rec({ "vi-lines-30": { wpm: 58, acc: 97, at: now - 86400000 } }), days: rec({ [today]: { n: 3, secs: 90, best: 52 } }) } } });
  const text = full.run(`document.getElementById("root").textContent`);
  assert.match(text, /58WPM/);
  assert.match(text, /4810 bài96%chính xác/);
  assert.match(text, /Kỷ lục · Tiếng Việt, tục ngữ, 30 giây/);
  assert.equal(full.posts.filter((m) => m.type === "glance").pop()?.text, "58 WPM, kỷ lục của bạn");
});

test("Progress with another computer: each one's best of each kind, and which computer typed each recent test (docs/profiles.md §6.4)", async () => {
  const rec = (v, devices) => ({ value: v, rev: 1, epoch: "dev", v: 1, ...(devices ? { devices } : {}) });
  const now = Date.now();
  const kind = { secs: 30, lang: "en", kind: "words", ok: 100, bad: 4, acc: 96 };
  const tests = [{ id: "a", at: now, wpm: 55, raw: 58, by: "This computer", ...kind }, { id: "b", at: now - 60000, wpm: 61, raw: 63, by: "OFFICE", ...kind }];
  const p = await mockHost(DIR, { mode: "panel", route: { name: "progress", params: {} }, store: { states: {
    results: rec(tests),
    bests: rec({ "en-words-30": { wpm: 61, acc: 96, at: now - 60000, by: "OFFICE" } }),
    mine: rec({ "en-words-30": { wpm: 55, acc: 96, at: now } }, [{ id: "o", name: "OFFICE", value: { "en-words-30": { wpm: 61, acc: 96, at: now - 60000 } } }]),
    prefs: rec({ lang: "en", kind: "words", secs: 30 }),
    days: rec({ "2026-12-21": { n: 2, secs: 60, best: 61 } }),
  } } });
  await p.settle();
  const text = p.run(`document.getElementById("root").textContent`);
  assert.match(text, /Each computer/);
  assert.match(text, /THIS-PC 55 · OFFICE 61/);
  assert.match(text, /Computer/);
});
