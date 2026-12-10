// node --test test/sdk/cleon.gplx.test.mjs
// Driving theory (packages/cleon.gplx): the 600 questions as tools/gplx/build.py made them, a
// picture for each that says it has one; each licence's test made as letter 2262/CSGT-P5 makes
// it (so many per chapter, from its own questions, exactly one critical); a wrong critical
// question fails a test whatever the score; the card picks one of the licence's questions; a mock
// test handed in is kept, its answers counted and the test under way cleared.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const DIR = "packages/cleon.gplx";
const ROOT = new URL("../../", import.meta.url);

test("600 questions, each with one right choice among its own, and the pictures that go with them", async () => {
  const p = await mockHost(DIR);
  const qs = JSON.parse(p.run("JSON.stringify(GPLX_DATA.q)"));
  assert.equal(qs.length, 600);
  for (const [i, [text, choices, right]] of qs.entries()) {
    assert.ok(text.length > 5, `question ${i + 1} has its text`);
    assert.ok(choices.length >= 2 && choices.length <= 4 && choices.every((c) => c.length), `question ${i + 1}: ${choices.length} choices`);
    assert.ok(right >= 1 && right <= choices.length, `question ${i + 1}: right ${right}`);
  }
  const want = qs.flatMap((q, i) => (q[3] ? [`${String(i + 1).padStart(3, "0")}.webp`] : [])).sort();
  const have = readdirSync(new URL(`${DIR}/img/`, ROOT)).sort();
  assert.deepEqual(have, want, "a picture for every question that has one, and no other");
  assert.equal(want.length, 318);
  // A few as the Cục's book has them.
  assert.equal(qs[0][2], 2);
  assert.match(qs[0][1][1], /^Phần đường xe chạy/);
  assert.equal(qs[300][1].length, 4, "301's choices are laid out two to a row in the book");
  const crit = JSON.parse(p.run("JSON.stringify(GPLX_DATA.critical)"));
  assert.equal(new Set(crit).size, 60);
});

test("each licence's test: its size, so many per chapter from its own questions, one critical", async () => {
  const p = await mockHost(DIR);
  const out = JSON.parse(p.run(`JSON.stringify(Gplx.CLASSES.map((c) => {
    const runs = [];
    for (let i = 0; i < 300; i++) {
      const t = Gplx.makeTest(c);
      const per = {};
      for (const n of t) if (!c.critical.has(n)) per[Gplx.chapterOf(n)] = (per[Gplx.chapterOf(n)] || 0) + 1;
      runs.push({ n: t.length, unique: new Set(t).size, crit: t.filter((n) => c.critical.has(n)).length, inPool: t.every((n) => c.inPool.has(n)), sorted: t.every((n, j) => !j || t[j - 1] < n), per });
    }
    return { id: c.id, n: c.n, pool: c.qs.length, crit: c.critical.size, mix: c.mix, runs };
  }))`));
  const pools = { A1: [250, 20], A: [250, 20], B1: [300, 30], B: [600, 60], C1: [600, 60], C: [600, 60], D: [600, 60], E: [600, 60] };
  for (const c of out) {
    assert.deepEqual([c.pool, c.crit], pools[c.id], c.id);
    for (const r of c.runs) {
      assert.ok(r.n === c.n && r.unique === c.n && r.crit === 1 && r.inPool && r.sorted, `${c.id}: ${JSON.stringify(r)}`);
      for (const [chs, k] of c.mix) assert.equal(chs.reduce((s, ch) => s + (r.per[ch] || 0), 0), k, `${c.id}: chapters ${chs}`);
    }
  }
  // Letter 2262's tests, and Thông tư 12's minutes and pass marks.
  const shape = JSON.parse(p.run("JSON.stringify(Gplx.CLASSES.map((c) => [c.id, c.n, c.min, c.pass]))"));
  assert.deepEqual(shape, [["A1", 25, 19, 21], ["A", 25, 19, 23], ["B1", 25, 19, 23], ["B", 30, 20, 27], ["C1", 35, 22, 32], ["C", 40, 24, 36], ["D", 45, 26, 41], ["E", 45, 26, 41]]);
});

test("a wrong critical question fails a test whatever the score; too few right fails it too", async () => {
  const p = await mockHost(DIR);
  const grade = (picks) => JSON.parse(p.run(`(() => {
    const c = Gplx.cls("B");
    const qs = [19, ...Array.from({ length: 29 }, (_, i) => 301 + i)];
    const picks = Object.fromEntries(qs.map((n) => [n, Gplx.question(n).right]));
    Object.assign(picks, ${JSON.stringify(picks)});
    return JSON.stringify(Gplx.grade(c, qs, picks));
  })()`));
  const right19 = p.run("Gplx.question(19).right");
  const wrong19 = right19 === 1 ? 2 : 1;
  assert.deepEqual([grade({}).right, grade({}).pass], [30, true]);
  const crit = grade({ 19: wrong19 });
  assert.deepEqual([crit.right, crit.criticalOk, crit.pass], [29, false, false], "29 of 30 but the critical one wrong");
  const few = grade({ 301: 9, 302: 9, 303: 9, 304: null });
  assert.deepEqual([few.right, few.criticalOk, few.pass], [26, true, false], "26 right, one unanswered: under 27");
  // Only a licence's own critical questions count: 34 is one of the 60, not one of A's 20.
  assert.equal(p.run("Gplx.isCritical(Gplx.cls('A'), 34)"), false);
  assert.equal(p.run("Gplx.isCritical(Gplx.cls('B'), 34)"), true);
});

test("search finds words with or without Vietnamese marks, and a number is that question", async () => {
  const p = await mockHost(DIR);
  const hits = (cls, text) => JSON.parse(p.run(`JSON.stringify(Gplx.search(Gplx.cls(${JSON.stringify(cls)}), ${JSON.stringify(text)}))`));
  const marked = hits("B", "xe ưu tiên");
  assert.ok(marked.length > 5);
  assert.deepEqual(hits("B", "xe uu tien"), marked);
  assert.deepEqual(hits("B", "264"), [264]);
  assert.deepEqual(hits("A", "264"), [], "264 is not one of A's 250");
});

test("the card shows one of the licence's questions, and its glance says how much is learnt", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  await p.settle();
  const card = p.state("card");
  assert.ok(card && card.n >= 1 && card.n <= 600 && card.pick === null, JSON.stringify(card));
  // The glance as a screen reader names the card: the share learnt, of how many, the licence.
  const glance = p.posts.filter((m) => m.type === "glance").pop();
  assert.equal(glance?.text, "0% trên 600 câu đã thuộc · hạng B");
  assert.ok(!p.posts.some((m) => m.type === "status" && m.status === "error"), "no error");
});

test("a mock test handed in is kept, its answers counted, the test under way cleared", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  const qs = JSON.parse(p.run(`JSON.stringify(Gplx.makeTest(Gplx.cls("B"), (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })()))`));
  const rights = JSON.parse(p.run(`JSON.stringify(${JSON.stringify(qs)}.map((n) => Gplx.question(n).right))`));
  const picks = Object.fromEntries(qs.map((n, i) => [n, rights[i]]));
  const crit = p.run(`${JSON.stringify(qs)}.find((n) => Gplx.cls("B").critical.has(n))`);
  delete picks[qs.find((n) => n !== crit)]; // one not answered
  const exam = await p.host.state("exam");
  await exam.set({ cls: "B", qs, picks, start: Date.now() - 60e3, ends: Date.now() + 19 * 60e3 });
  await p.settle();
  await p.run("GplxScreen.handIn(true)");
  await p.settle();
  const kept = p.state("exams");
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].cls, kept[0].right, kept[0].total, kept[0].pass, kept[0].criticalOk], ["B", 29, 30, true, true]);
  assert.ok(kept[0].secs >= 59 && kept[0].secs <= 62, `time taken ${kept[0].secs}`);
  assert.equal(p.state("exam"), null, "no test under way");
  const answers = p.state("answers");
  assert.equal(Object.keys(answers).length, 29, "the answered ones counted, not the one left");
  assert.ok(Object.values(answers).every((a) => a.ok === true && a.c === 1 && a.w === 0));
});

test("the app's name in both languages, and a description that keeps its keywords apart", () => {
  const manifest = JSON.parse(readFileSync(new URL(`${DIR}/manifest.json`, ROOT), "utf8"));
  assert.deepEqual(manifest.contributes.apps[0].name, { en: "Driving theory", vi: "Ôn thi GPLX" });
  assert.match(manifest.description, /Keywords: [^]*\.$/);
  assert.doesNotMatch(manifest.description, /licence/, "American spelling, as the shell's");
});
