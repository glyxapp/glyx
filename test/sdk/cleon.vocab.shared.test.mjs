// node --test test/sdk/cleon.vocab.shared.test.mjs
// Vocabulary in two frames at once (the screen on the page and in its own window, a screen and
// Play): the day's entry and the study screen's options are one value each on the host
// (test/support/shared-state.mjs), and each page writes before it has heard of the other's
// write. The day keeps both pages' grades, a game and a session's end; Undo takes back its own
// grade only; an option changed here keeps the one changed there, and so do the tips seen.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, tick } from "./cleon.vocab.page.mjs";
import { sharedState } from "../support/shared-state.mjs";

// The 0.6 flow (a card, Space, K), as the page's own tests use it; VARIED starts on an Intro.
const CLASSIC = { say: true, mix: "classic", home: false };
const VARIED = { say: true, home: false };

/** Two pages with the days studied and the options on one host; `opts` are each page's own. */
async function two(prefs = CLASSIC, opts = [{}, {}]) {
  const shared = { days: sharedState({}, { shape: "map" }), studyPrefs: sharedState(prefs) };
  const pages = opts.map((o) => load({ ...o, shared }));
  for (const p of pages) {
    await p.start();
    await tick();
  }
  return { shared, pages };
}
/** The card shown graded "Got it". */
const good = (p) => (p.key(" "), p.key("k"));
const dayOf = (p) => plain(p.run("daysNow()")[D] ?? null);

test("Vocabulary shared: a day's step is put on the entry the host has: counts add, marks only go up, an Undo takes back its own", () => {
  const { run } = load();
  const step = (...a) => plain(run("Q().dayStep")(...a));
  const zero = { n: 0, c: 0, a: 0, k: 0, d: 0 };
  // The page's own copy is the host's: the step's result as it is.
  assert.deepEqual(step(null, null, { ...zero, n: 1, c: 1, a: 1 }), { ...zero, n: 1, c: 1, a: 1 });
  assert.deepEqual(step({ ...zero, n: 1, c: 1 }, { ...zero, n: 1, c: 1 }, { ...zero, n: 2, c: 1, b: 3, t: 1 }), { ...zero, n: 2, c: 1, b: 3, t: 1 });
  // Another window graded three and played a game meanwhile: its counts stay, this step's are added.
  const theirs = { n: 4, c: 3, a: 2, k: 1, d: 0, g: 1, b: 4, q: 1 };
  assert.deepEqual(step(theirs, { ...zero, n: 1, c: 1 }, { ...zero, n: 2, c: 2, k: 1, b: 3, t: 1 }), { n: 5, c: 4, a: 2, k: 2, d: 0, g: 1, b: 4, q: 1, t: 1 });
  // A session's end and a better combo go up, never down.
  assert.deepEqual(step(theirs, zero, { ...zero, d: 1, p: 1, q: 2, b: 6 }), { ...theirs, d: 1, p: 1, q: 2, b: 6 });
  assert.deepEqual(step({ ...theirs, d: 1, b: 9 }, zero, { ...zero, d: 1, b: 6 }), { ...theirs, d: 1, b: 9 });
  // Undo: the counts go back by what the grade added; a mark goes back when nothing raised it since.
  const after = { n: 3, c: 3, a: 1, k: 1, d: 1, b: 3, t: 1, p: 1, q: 1 };
  const before = { n: 2, c: 2, a: 1, k: 0, d: 0 };
  assert.deepEqual(step(after, after, before), before);
  assert.deepEqual(step({ ...after, n: 5, c: 4, g: 2, b: 7 }, after, before), { n: 4, c: 3, a: 1, k: 0, d: 0, g: 2, b: 7 });
  // The Undo of the day's first grade leaves no entry, unless something else is in it by then.
  assert.equal(run("Q().dayStep")({ ...zero, n: 1, c: 1, a: 1 }, { ...zero, n: 1, c: 1, a: 1 }, null), null);
  assert.deepEqual(step({ ...zero, n: 1, c: 1, a: 1, g: 1 }, { ...zero, n: 1, c: 1, a: 1 }, null), { ...zero, g: 1 });
  // A count never goes under 0, whatever the other window undid.
  assert.deepEqual(step(null, { ...zero, n: 1, c: 1 }, zero), zero);
});

test("Vocabulary shared: two screens grading at the same moment both count in the day; Undo takes back its own grade", async () => {
  const { shared, pages: [a, b] } = await two();
  // The window is one card ahead, so the two grade different words.
  b.run("study.i = 1; enter(); paintStudy()");
  assert.notEqual(a.run("cur().id"), b.run("cur().id"));
  good(a);
  good(b);
  // Each shows its own grade at once, before the host has answered.
  assert.deepEqual(dayOf(a), { n: 1, c: 1, a: 1, k: 0, d: 0 });
  assert.deepEqual(dayOf(b), { n: 1, c: 1, a: 1, k: 0, d: 0 });
  await tick();
  assert.deepEqual(shared.days.value[D], { n: 2, c: 2, a: 2, k: 0, d: 0 }, "neither grade undoes the other");
  // The page whose write came last has the host's answer; the other hears of it.
  assert.equal(dayOf(b).n, 2);
  a.studyHandles.days.hear();
  assert.equal(dayOf(a).n, 2);
  // Undo in the window: its grade goes, the page's stays.
  assert.ok(b.key("u"));
  assert.deepEqual(dayOf(b), { n: 1, c: 1, a: 1, k: 0, d: 0 });
  await tick();
  assert.deepEqual(shared.days.value[D], { n: 1, c: 1, a: 1, k: 0, d: 0 });
  // Undo on the page, which has not heard of that: the day's last grade goes, and the entry with it.
  assert.ok(a.key("u"));
  await tick();
  assert.deepEqual(shared.days.value, {});
  assert.deepEqual([a.run("study.err"), b.run("study.err")], ["", ""]);
});

test("Vocabulary shared: a session ending in one window while the other grades keeps that grade and the session's end", async () => {
  const { shared, pages: [a, b] } = await two();
  b.run("study.i = 1; enter(); paintStudy()");
  good(b);
  // The page goes through its whole session without hearing of it.
  for (let g = 0; g < 40 && a.run("study.phase") !== "done"; g++) good(a);
  assert.equal(a.run("study.phase"), "done");
  const mine = a.run("study.stats.n");
  assert.ok(mine >= 5);
  // The summary's count at once, from the page's own copy.
  assert.deepEqual([dayOf(a).n, dayOf(a).d], [mine, 1]);
  await tick();
  const day = shared.days.value[D];
  assert.deepEqual([day.n, day.c, day.d], [mine + 1, mine + 1, 1], "the window's grade and the session's end");
  // Undo of the last card on the summary: its grade and the end go, the window's grade stays.
  assert.ok(a.key("u"));
  await tick();
  assert.deepEqual([shared.days.value[D].n, shared.days.value[D].d], [mine, 0]);
});

test("Vocabulary shared: a game finished on Play while a screen grades leaves both in the day", async () => {
  const first = load();
  await first.start();
  const mine = first.run("words.map((x) => x.id)").slice(0, 30);
  // Play needs words of the user's own: 30, learning or known.
  const srs = Object.fromEntries(mine.map((id, i) => [id, [1 + (i % 4), D - 1 - (i % 5)]]));
  const player = { route: { name: "play", params: null }, states: { learning: mine.slice(0, 20), known: mine.slice(20) }, study: { srs } };
  const { shared, pages: [a, b] } = await two(CLASSIC, [player, {}]);
  // A Speed round with one right answer, to its end.
  assert.ok(a.key("1"));
  a.key(String(a.run("VocabPlay.play.speed.q.opts.indexOf(VocabPlay.play.speed.q.answer)") + 1));
  good(b);
  a.panel.querySelector(".gm-time").dispatch("animationend", { animationName: "gm-time" });
  assert.equal(a.run("VocabPlay.play.view"), "results");
  await tick();
  const day = shared.days.value[D];
  assert.deepEqual([day.g, day.n, day.c, day.a], [1, 1, 1, 1], "the game and the grade");
});

test("Vocabulary shared: the speaker turned off here and a ⋯ choice made there at the same moment are both kept", async () => {
  const { shared, pages: [a, b] } = await two();
  a.run("toggleSay()");
  b.run("VocabSettings.toggle('sfx')");
  // Each shows its own at once.
  assert.equal(a.run("sayOn()"), false);
  assert.equal(b.studyHandles.studyPrefs.value.sfx, true);
  await tick();
  assert.deepEqual(shared.studyPrefs.value, { say: false, mix: "classic", home: false, sfx: true });
  // The daily goal there, the speaker back on here.
  b.run("VocabSettings.toggle('goal')");
  a.run("toggleSay()");
  await tick();
  assert.deepEqual(shared.studyPrefs.value, { say: true, mix: "classic", home: false, sfx: true, goal: 20 });
});

test("Vocabulary shared: a tip seen here while the other tip is seen there: both stay seen, and this one is not shown again meanwhile", async () => {
  const { shared, pages: [a, b] } = await two(VARIED);
  assert.equal(a.run("study.ex.kind"), "intro");
  assert.ok(a.panel.querySelector(".dr-tip"), "the Intro's tip, the first time");
  // There: a word built from tiles, its first letter placed (the tiles' tip, bit 2).
  b.run("study.ex = VocabDrills.make('tiles', cur(), VocabPractice.ctx(cur()), VocabDrills.rng(7)); study.recall = false; study.focus = 'stage'; paintStudy();");
  assert.ok(b.key(b.run("study.ex.answer[0]")));
  // Here: the Intro's Next (bit 1), then the next Intro, drawn before the host has answered.
  assert.ok(a.key(" "));
  assert.equal(a.run("study.ex.kind"), "intro");
  assert.equal(a.panel.querySelector(".dr-tip"), null, "not shown a second time");
  await tick();
  assert.equal(shared.studyPrefs.value.tips, 3, "both tips are seen");
  assert.deepEqual({ ...shared.studyPrefs.value, tips: 0 }, { ...VARIED, tips: 0 }, "and nothing else changed");
  // A tip the host did not take is shown again.
  const refused = await two(VARIED);
  refused.shared.studyPrefs.refuse = "QUOTA_EXCEEDED";
  const c = refused.pages[0];
  assert.ok(c.key(" "));
  assert.equal(c.panel.querySelector(".dr-tip"), null);
  await tick();
  c.run("paintStudy()");
  assert.ok(c.panel.querySelector(".dr-tip"), "its save was refused: it is still to be seen");
  // The sentence says it was not saved; what the host said is its tooltip.
  assert.ok(c.run("study.errDetail").includes("QUOTA_EXCEEDED"));
});
