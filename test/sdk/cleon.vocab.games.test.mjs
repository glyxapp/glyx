// node --test test/sdk/cleon.vocab.games.test.mjs
// Vocabulary's Play tab and Difficult words (0.9: games.js, play.js, difficult.js and their
// main.js hooks): the rules, pure (the pool, a Match board, a Speed question, the score, misses
// bounded and counted once a round, records only ever better); then the page: a round leaves the
// review states as they were and writes the day's g, the misses and a record once; Match by digit
// and letter, a mistake, Esc; the Speed round's clock ended by animationend, paused by a hidden
// page and by Esc, quit without a write; the study screen's Again and Got it on the Difficult
// words, and Undo; a Drill not cut off by midnight; no timers anywhere; the manifest and strings.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, read, DIR, tick, ORDER } from "./cleon.vocab.page.mjs";

const NEW = { studyPrefs: { say: true } };

async function page(opts = {}) {
  const p = load({ route: { name: "play", params: null }, ...opts, study: { ...NEW, ...(opts.study || {}) } });
  await p.start(opts.cfg);
  await tick();
  return p;
}
const G = (p) => p.run("VocabGames");
let IDS = null;
async function ids() {
  if (IDS) return IDS;
  const p = load();
  await p.start();
  IDS = p.run("words.map((x) => x.id)");
  return IDS;
}
/** A user with 30 words of their own: learning, some due, some known. */
async function studied(extra = {}) {
  const all = await ids();
  const mine = all.slice(0, 30);
  const srs = Object.fromEntries(mine.map((id, i) => [id, [1 + (i % 4), D - 1 - (i % 5)]]));
  return { states: { learning: mine.slice(0, 20), known: mine.slice(20) }, study: { srs, ...extra } };
}
const snap = (p) => JSON.stringify([p.studyHandles.srs.value, p.w.state.known.value, p.w.state.learning.value]);
const of = (p, name) => plain(p.writes.filter((w) => w[0] === name));
const rightDigit = (p) => String(p.run("VocabPlay.play.speed.q.opts.indexOf(VocabPlay.play.speed.q.answer)") + 1);
const wrongDigit = (p) => String(((p.run("VocabPlay.play.speed.q.opts.indexOf(VocabPlay.play.speed.q.answer)") + 1) % 4) + 1);
/** The Speed round's clock running out. */
const timeUp = (p) => p.panel.querySelector(".gm-time").dispatch("animationend", { animationName: "gm-time" });
function visibility(p, state) {
  p.doc.visibilityState = state;
  for (const cb of p.doc.listeners.visibilitychange || []) cb({});
}

// ---- The rules ----

test("Vocabulary games: misses are bounded, counted once a round, and leave the list at 0", async () => {
  const p = load();
  const g = G(p);
  assert.deepEqual(plain(g.missAfter(null, false, D)), [1, D]);
  assert.deepEqual(plain(g.missAfter([4, D - 3], false, D)), [5, D]);
  assert.deepEqual(plain(g.missAfter([9, D - 3], false, D)), [9, D], "at most 9");
  assert.deepEqual(plain(g.missAfter([3, D - 3], true, D)), [2, D - 3], "a right answer takes one away");
  assert.equal(g.missAfter([1, D - 3], true, D), null, "and at 0 the word leaves");
  assert.equal(g.missAfter(null, true, D), null, "a word not listed stays so");
  assert.equal(g.missAfter(["x", 3], true, D), null, "a damaged entry is none");
  assert.deepEqual(plain(g.missAfter([42, D - 1], false, D)), [9, D]);
  // A round: three misses of one word count one; right on a listed word lowers it; others change nothing.
  const seen = new Map([["a", true], ["b", false], ["c", false]]);
  assert.deepEqual(plain(g.roundPatch({ b: [2, D - 5], d: [1, D - 1] }, seen, D)), { a: [1, D], b: [1, D - 5] });
  assert.deepEqual(plain(g.roundPatch({}, new Map([["c", false]]), D)), {}, "nothing to write");
});

test("Vocabulary games: the score's multiplier, records only ever better, the day's g whole", async () => {
  const p = load();
  const g = G(p);
  let s = null;
  for (let i = 0; i < 4; i++) s = g.speedScore(s, true);
  assert.equal(s.score, 4);
  s = g.speedScore(s, true);
  assert.equal(s.score, 6, "the 5th right in a row is worth 2");
  for (let i = 0; i < 5; i++) s = g.speedScore(s, true);
  assert.equal(s.combo, 10);
  assert.equal(s.score, 6 + 4 * 2 + 3, "the 10th is worth 3");
  s = g.speedScore(s, false);
  assert.deepEqual([s.combo, s.best, s.n, s.right], [0, 10, 11, 10]);
  // Records.
  assert.equal(g.better("speed", [12, D], [10, D - 1]), true);
  assert.equal(g.better("speed", [10, D], [10, D - 1]), false, "equal is no record");
  assert.equal(g.better("speed", [0, D], null), false, "a round of nothing is no record");
  assert.equal(g.better("match", [30000, 0, D], [20000, 1, D]), true, "fewer mistakes first");
  assert.equal(g.better("match", [25000, 1, D], [20000, 1, D]), false);
  assert.equal(g.better("match", [15000, 1, D], [20000, 1, D]), true, "then less time");
  assert.equal(g.withRecord({ "speed/cefr-a1": [20, D] }, "speed", "speed/cefr-a1", [19, D]), null);
  assert.deepEqual(plain(g.withRecord({ x: [1, 2] }, "speed", "speed/cefr-a1", [21, D])), { x: [1, 2], "speed/cefr-a1": [21, D] });
  assert.equal(g.recordKey("match", "cefr-a1", 5), "match/cefr-a1/5");
  // The day: the whole entry, one more game, nothing else changed.
  assert.deepEqual(plain(g.dayPatch({ [D]: { n: 4, c: 3, a: 1, k: 0, d: 0, b: 3 } }, D)), { n: 4, c: 3, a: 1, k: 0, d: 0, b: 3, g: 1 });
  assert.deepEqual(plain(g.dayPatch({ [D]: { n: 1, g: 2 } }, D)), { n: 1, c: 0, a: 0, k: 0, d: 0, g: 3 });
  assert.deepEqual(plain(g.dayPatch({}, D)), { n: 0, c: 0, a: 0, k: 0, d: 0, g: 1 });
  // What the badges read.
  assert.deepEqual(plain(g.feats({ "speed/cefr-a1": [23, D], "speed/cefr-a2": [9, D], "match/cefr-a1/5": [9000, 1, D] })), { speed: 23, matchPerfect: false });
  assert.deepEqual(plain(g.feats({ "match/hsk-1/6": [9000, 0, D] }, { speed: 41 })), { speed: 41, matchPerfect: true });
});

test("Vocabulary games: the pool: your words, the starter for a new user, the level, the difficult ones", async () => {
  const all = await ids();
  const p = load();
  await p.start();
  p.win.__ctx = { order: all, srs: {}, known: new Set(), learning: new Set(), day: D };
  const starter = plain(p.run("VocabGames.pool('yours', __ctx)"));
  assert.equal(starter.kind, "starter");
  assert.deepEqual(starter.ids, all.slice(0, 40));
  p.win.__ctx = { order: all, srs: { [all[500]]: [1, D] }, known: new Set([all[600]]), learning: new Set(), day: D };
  const few = plain(p.run("VocabGames.pool('yours', __ctx)"));
  assert.equal(few.kind, "starter");
  assert.equal(few.ids.length, 42, "the first 40 and the two of your own");
  p.win.__ctx = { order: all, srs: Object.fromEntries(all.slice(100, 110).map((id) => [id, [2, D - 1]])), known: new Set(), learning: new Set(), misses: { [all[3]]: [2, D] }, day: D };
  assert.deepEqual(plain(p.run("VocabGames.pool('yours', __ctx)")), { kind: "yours", ids: all.slice(100, 110) });
  assert.equal(p.run("VocabGames.pool('level', __ctx)").ids.length, all.length);
  assert.deepEqual(plain(p.run("VocabGames.pool('difficult', __ctx)")), { kind: "difficult", ids: [all[3]] });
  // Due, learning or difficult words weigh double.
  assert.equal(p.run(`VocabGames.weight(${JSON.stringify(all[3])}, __ctx)`), 2);
  assert.equal(p.run(`VocabGames.weight(${JSON.stringify(all[100])}, __ctx)`), 1, "not due until tomorrow");
});

test("Vocabulary games: pick() with no hard words is today's; with them, those due the same day come first", async () => {
  const p = load();
  const order = ["a", "b", "c", "d", "e", "f"];
  p.win.__a = { order, known: new Set(), learning: new Set(), srs: { a: [1, D - 1], b: [1, D - 1], c: [1, D - 2], d: [2, D - 1], e: [1, D - 1] }, day: D, size: 4, newMax: 0 };
  const today = plain(p.run("VocabStudy.pick(__a)"));
  assert.deepEqual(plain(p.run("VocabStudy.pick({ ...__a, hard: [] })")), today);
  // c is the most overdue: it stays first; among those due the same day e comes before a and b.
  assert.deepEqual(plain(p.run("VocabStudy.pick({ ...__a, hard: ['e'] })")), ["c", "e", "a", "b"]);
  assert.deepEqual(today, ["c", "a", "b", "e"]);
});

test("Vocabulary games: a Match board's meanings differ; a Speed round's options are four different words, none back within 5", async () => {
  const p = await page(await studied());
  const { run } = p;
  run("window.__g = (() => { const c = { pack, cfg, order, words, byId, known, learning, srs: srsNow(), misses: {}, day: today(), written: (x) => S.written(x, pack, cfg), meaning: (x) => S.meaning(x.m, cfg).text, meaningLangOf: (x) => S.meaning(x.m, cfg).lang, reading: (x) => readingUnlessWord(x), fold: S.fold }; c.weight = (id) => VocabGames.weight(id, c); return c; })()");
  for (let s = 1; s <= 20; s++) {
    const b = plain(run(`VocabGames.matchBoard(order.slice(0, 60), 6, VocabDrills.rng(${s}), { ...__g, by: 'meaning' })`));
    assert.equal(b.left.length, 6);
    assert.deepEqual([...b.left].sort(), [...b.right].sort());
    const means = b.left.map((id) => run(`S.fold(S.meaning(byId.get(${JSON.stringify(id)}).m, cfg).text)`));
    assert.equal(new Set(means).size, 6, "no two meanings alike");
  }
  run("window.__r = VocabDrills.rng(7); window.__prev = []; window.__ids = order.slice(0, 30)");
  for (let i = 0; i < 60; i++) {
    const q = plain(run("(() => { const q = VocabGames.speedQuestion(__ids, words, __g, __r, __prev); __prev.push(q.id); return q; })()"));
    assert.equal(q.opts.length, 4);
    assert.equal(new Set(q.opts).size, 4, "four different words");
    assert.ok(q.opts.includes(q.answer));
    const shown = q.opts.map((id) => run(`(() => { const w = byId.get(${JSON.stringify(id)}); return ${JSON.stringify(q.kind)} === 'meaning' ? S.fold(S.meaning(w.m, cfg).text) : S.written(w, pack, cfg); })()`));
    assert.equal(new Set(shown).size, 4, `four different options (${q.kind})`);
    const prev = run("__prev.slice(-6, -1)");
    assert.ok(!prev.includes(q.id), "not asked in the last 5");
    assert.ok(["meaning", "word", "picture"].includes(q.kind));
  }
});

test("Vocabulary games: a Match board from a 3000-word pool is drawn at once, weighted words more often", async () => {
  const p = load();
  // A level the size of the largest packs, every word's weight worked out as play.js gctx does.
  p.run(`window.__big = (() => {
    const words = Array.from({ length: 3000 }, (_, i) => ({ id: "w" + i, w: "word" + i, m: { vi: "nghĩa " + i } }));
    const byId = new Map(words.map((x) => [x.id, x]));
    const srs = {}, learning = new Set();
    for (let i = 0; i < 3000; i += 3) srs["w" + i] = [2, ${D} - 30];
    for (let i = 1; i < 3000; i += 7) learning.add("w" + i);
    const c = { order: words.map((x) => x.id), words, byId, srs, learning, known: new Set(), misses: {}, day: ${D},
      written: (x) => x.w, meaning: (x) => x.m.vi, meaningLangOf: () => "vi", lang: "vi", fold: (s) => String(s).toLowerCase(), by: "meaning" };
    let calls = 0;
    c.weight = (id) => (calls++, VocabGames.weight(id, c));
    c.calls = () => calls;
    return c;
  })()`);
  const t0 = performance.now();
  const b = plain(p.run("VocabGames.matchBoard(__big.order, 6, VocabDrills.rng(5), __big)"));
  const ms = performance.now() - t0;
  assert.equal(b.left.length, 6);
  assert.ok(ms < 100, `drawn in ${ms.toFixed(1)} ms`);
  assert.equal(p.run("__big.calls()"), 3000, "one weight() a word");
  // Due or learning words (weight 2, about 4 in 10 of the pool) come up more often than their share.
  let heavy = 0;
  let all = 0;
  for (let s = 1; s <= 60; s++) {
    for (const id of plain(p.run(`VocabGames.matchBoard(__big.order, 6, VocabDrills.rng(${s}), __big).left`))) {
      all++;
      if (p.run(`VocabGames.weight(${JSON.stringify(id)}, __big)`) === 2) heavy++;
    }
  }
  const share = p.run("__big.order.filter((id) => VocabGames.weight(id, __big) === 2).length") / 3000;
  assert.ok(heavy / all > share + 0.08, `weighted: ${(heavy / all).toFixed(2)} of the board vs ${share.toFixed(2)} of the pool`);
  // sample() stays linear too: 3000 of 3000 in well under a second.
  const t1 = performance.now();
  assert.equal(p.run("VocabGames.sample(__big.order, 3000, VocabDrills.rng(2), (id) => VocabGames.weight(id, __big)).length"), 3000);
  assert.ok(performance.now() - t1 < 1000);
});

// ---- The page ----

test("Vocabulary games: the hub: Study · Play · Words, four tiles, the starter notice for a new user; no timers", async () => {
  const p = await page();
  const { panel, timers, run } = p;
  const tabs = panel.querySelector(".st-tabs");
  assert.deepEqual(tabs.children.map((b) => b.dataset.tab), ["study", "play", "all"]);
  assert.deepEqual(tabs.children.map((b) => b.getAttribute("aria-selected")), ["false", "true", "false"]);
  assert.equal(panel.querySelectorAll(".gm-tile").length, 4);
  assert.ok(panel.querySelector(".gm-note").textContent.includes("First 40 words of A1 · study to play with yours"), "short enough for one line");
  assert.ok(panel.querySelector(".gm-note").title.includes("Playing with the first 40 words of A1"), "the whole sentence in its title");
  // Nothing to fix, nothing known: those two tiles are off and say why.
  const [, , fix, review] = panel.querySelectorAll(".gm-tile");
  assert.equal(fix.getAttribute("aria-disabled"), "true");
  assert.ok(fix.textContent.includes("No difficult words yet"));
  assert.equal(review.getAttribute("aria-disabled"), "true");
  assert.ok(panel.querySelector(".gm-qline").textContent.includes("Play a game"));
  // P cycles the words used (Difficult only when there are some).
  assert.equal(run("VocabPlay.play.pool"), "yours");
  p.key("p");
  assert.equal(run("VocabPlay.play.pool"), "level");
  assert.ok(panel.querySelector(".gm-pool").textContent.includes("Whole level"));
  p.key("p");
  assert.equal(run("VocabPlay.play.pool"), "yours");
  // ] and [ go from tab to tab.
  p.key("]");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["all", null]);
  p.host.route = { name: "play", params: null };
  p.key("[");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["study", null]);
  assert.deepEqual(timers, []);
});

test("Vocabulary games: a Speed round leaves the review states as they were; days gains g; misses and the record once", async () => {
  const p = await page(await studied());
  const { run, key, panel, writes } = p;
  const before = snap(p);
  writes.length = 0;
  assert.ok(key("1"), "1 starts the Speed round");
  assert.equal(run("VocabPlay.play.view"), "speed");
  assert.ok(panel.querySelector(".gm-time"), "the clock");
  assert.equal(panel.querySelector(".gm-time").style["--gm-at"], "0ms");
  assert.equal(panel.querySelectorAll(".gm-opt").length, 4);
  // Three right, then one wrong; a held key answers nothing.
  for (let i = 0; i < 3; i++) key(rightDigit(p));
  key(rightDigit(p), undefined, { repeat: true });
  const missed = run("VocabPlay.play.speed.q.id");
  key(wrongDigit(p));
  assert.deepEqual(plain(run("VocabPlay.play.speed.st")), { score: 3, combo: 0, best: 3, n: 4, right: 3 });
  assert.ok(panel.querySelector(".gm-last.bad").textContent.includes("✗"));
  // The miss lands though the next question is already up: an impact frame over the options (fx.js flash).
  assert.equal(panel.querySelector(".fx-flash")?.style["--c"], "var(--err)");
  assert.deepEqual(writes, [], "nothing written mid-round");
  // 40 s later the clock is drawn from there.
  p.clock.now += 40000;
  run("VocabPlay.paint()");
  assert.equal(panel.querySelector(".gm-time").style["--gm-at"], "-40000ms");
  timeUp(p);
  assert.equal(run("VocabPlay.play.view"), "results");
  await tick();
  assert.equal(snap(p), before, "srs, known and learning untouched");
  assert.deepEqual(of(p, "srs").concat(of(p, "known"), of(p, "learning")), []);
  assert.deepEqual(of(p, "days"), [["days", "update", { [D]: { n: 0, c: 0, a: 0, k: 0, d: 0, g: 1 } }]]);
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [missed]: [1, D] }]]);
  assert.deepEqual(of(p, "best"), [["best", "update", { "speed/cefr-a1": [3, D] }]]);
  assert.ok(panel.querySelector(".gm-res").textContent.includes("Missed"));
  // A second, lower round: no record write. Enter plays again.
  writes.length = 0;
  key("Enter");
  assert.equal(run("VocabPlay.play.view"), "speed");
  key(rightDigit(p));
  timeUp(p);
  assert.deepEqual(of(p, "best"), [], "a lower score writes nothing");
  assert.ok(panel.querySelector(".gm-recline").textContent.includes("Record: 3"));
  assert.equal(p.studyHandles.days.value[D].g, 2);
  // A higher one: compare and set, upward (six right in a row: 1 + 1 + 1 + 1 + 2 + 2).
  key("Enter");
  for (let i = 0; i < 6; i++) key(rightDigit(p));
  timeUp(p);
  assert.deepEqual(of(p, "best"), [["best", "update", { "speed/cefr-a1": [8, D] }]]);
  assert.ok(panel.querySelector(".gm-newrec"), "New record!");
  assert.deepEqual(p.timers, []);
});

test("Vocabulary games: the Speed round pauses while hidden and on Esc; Esc again quits and writes nothing", async () => {
  const p = await page(await studied());
  const { run, key, panel, writes } = p;
  key("1");
  key(rightDigit(p));
  p.clock.now += 10000;
  visibility(p, "hidden");
  assert.equal(run("VocabPlay.play.speed.overlay"), true);
  p.clock.now += 20000;
  visibility(p, "visible");
  assert.ok(panel.querySelector(".gm-pause"), "Paused, on return");
  assert.ok(panel.querySelector(".gm-time.paused"));
  // The clock's end while paused does nothing; neither do the answers.
  timeUp(p);
  key("1");
  assert.equal(run("VocabPlay.play.view"), "speed");
  assert.equal(run("VocabPlay.play.speed.st.n"), 1);
  // Resume has the focus (Space presses it); Space from elsewhere resumes too.
  assert.ok(p.doc.activeElement.textContent.startsWith("Resume"));
  key(" ", p.doc.body);
  assert.equal(panel.querySelector(".gm-pause"), null, "Space resumes");
  assert.equal(panel.querySelector(".gm-time").style["--gm-at"], "-10000ms", "the time away is not counted");
  // Esc: the overlay; Esc again: quit, nothing written.
  writes.length = 0;
  key("Escape");
  assert.ok(panel.querySelector(".gm-pause"));
  key("Escape");
  assert.equal(run("VocabPlay.play.view"), "hub");
  assert.ok(panel.querySelector(".gm-tiles"));
  assert.deepEqual(writes, []);
  assert.deepEqual(p.timers, []);
});

test("Vocabulary games: Match pairs by digit and letter; a wrong pair is a mistake; Esc clears, then leaves", async () => {
  const p = await page(await studied());
  const { run, key, panel, writes } = p;
  const before = snap(p);
  key("2");
  assert.equal(run("VocabPlay.play.view"), "match");
  const m = () => plain(run("VocabPlay.play.match"));
  const { left, right, n } = m();
  assert.equal(n, 5, "five pairs in a narrow window");
  assert.equal(panel.querySelectorAll(".gm-col.l .gm-mt").length, 5);
  // Esc with a pick clears it, and stays.
  key("1");
  assert.ok(panel.querySelector(".gm-mt.on"));
  key("Escape");
  assert.equal(m().pick, null);
  assert.equal(run("VocabPlay.play.view"), "match");
  // A wrong pair: the first word with a meaning that is not its own.
  const wrong = right.findIndex((id) => id !== left[0]);
  key("1");
  key("abcdef"[wrong]);
  assert.equal(m().mistakes, 1);
  assert.ok(panel.querySelector(".gm-mt.bad"));
  // Every pair, letter first for one of them.
  left.forEach((id, i) => {
    const j = right.indexOf(id);
    if (i === 2) {
      key("abcdef"[j]);
      key(String(i + 1));
    } else {
      key(String(i + 1));
      key("abcdef"[j]);
    }
  });
  assert.equal(run("VocabPlay.play.view"), "results");
  assert.equal(snap(p), before);
  assert.deepEqual(of(p, "days").map((w) => w[2][D].g), [1]);
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [left[0]]: [1, D] }]]);
  assert.deepEqual(of(p, "best"), [["best", "update", { "match/cefr-a1/5": [0, 1, D] }]]);
  assert.ok(panel.querySelector(".gm-res").textContent.includes("1 mistake"));
  // D drills the words missed: an ordinary study session of them.
  writes.length = 0;
  key("d");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["study", null]);
  assert.equal(run("study.mode"), "drill");
  assert.deepEqual(plain(run("study.queue")), [left[0]]);
  // Back on Play: Esc on the results goes to the hub, Esc on the hub to Study.
  p.host.route = { name: "play", params: null };
  run("VocabPlay.paint()");
  key("Escape");
  assert.equal(run("VocabPlay.play.view"), "hub");
  key("Escape");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["study", null]);
  assert.deepEqual(p.timers, []);
});

test("Vocabulary games: Again in a session adds a miss once, Undo takes it back, Got it on a listed word lowers it", async () => {
  const p = load({});
  await p.start();
  await tick();
  const { run, key, writes, studyHandles } = p;
  const first = run("study.queue[0]");
  key(" ");
  writes.length = 0;
  key("l");
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [first]: [1, D] }]]);
  key("u");
  assert.deepEqual(of(p, "misses").at(-1), ["misses", "patch", { [first]: null }]);
  assert.deepEqual(plain(studyHandles.misses.value), {});
  // Listed already (missed in a game two days ago): Got it lowers it.
  studyHandles.misses.value = { [first]: [3, D - 2] };
  writes.length = 0;
  key(" ");
  key("k");
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [first]: [2, D - 2] }]]);
  // The same word missed twice in one session counts once.
  const second = run("cur().id");
  writes.length = 0;
  key(" ");
  key("l");
  run(`study.i = study.queue.indexOf(${JSON.stringify(second)}, study.i); enter(); paintStudy()`);
  key(" ");
  key("l");
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [second]: [1, D] }]]);
});

test("Vocabulary games: Difficult words in the word list; Drill these starts a Drill that midnight does not cut off", async () => {
  const all = await ids();
  const misses = { [all[5]]: [1, D - 1], [all[9]]: [4, D - 2], [all[2]]: [4, D - 1] };
  const p = load({ route: { name: "all", params: null }, study: { misses } });
  await p.start();
  await tick();
  await p.run("draw()");
  const { run, panel, key } = p;
  const tab = panel.querySelector(".gm-dtab");
  assert.ok(tab && tab.textContent.includes("(3)"));
  tab.click();
  const rows = panel.querySelectorAll(".p-list li.gm-drow");
  assert.equal(rows.length, 3);
  // The most missed first, then the most recent.
  assert.deepEqual(rows.map((li) => li.querySelector(".gm-x").textContent), ["×4", "×4", "×1"]);
  assert.ok(rows[0].textContent.includes(run(`byId.get(${JSON.stringify(all[2])}).w`)));
  // Forget, then Undo.
  rows[2].querySelector(".gm-forget").click();
  assert.equal(all[5] in p.studyHandles.misses.value, false);
  assert.ok(panel.querySelector(".gm-undo"));
  panel.querySelector(".gm-undo .btn").click();
  assert.deepEqual(plain(p.studyHandles.misses.value[all[5]]), [1, D - 1]);
  // Enter: Drill these.
  key("Enter", panel.querySelector(".p-q"));
  assert.deepEqual(plain(p.host.opens.at(-1)), ["study", null]);
  assert.equal(run("study.mode"), "drill");
  assert.deepEqual(plain(run("study.queue")).sort(), [all[2], all[5], all[9]].sort());
  p.host.route = { name: "study", params: null };
  run("paintStudy()");
  assert.ok(panel.querySelector(".gm-drill"), "the Drill chip");
  // Past midnight, nothing graded yet: the Drill stays.
  p.clock.now += 864e5;
  run("paintStudy()");
  assert.equal(run("study.mode"), "drill");
  assert.equal(run("study.queue.length"), 3);
  // Done: how it went, and the way back.
  run("study.day = today()");
  for (let i = 0; i < 3; i++) {
    key(" ");
    key("k");
  }
  assert.equal(run("study.phase"), "done");
  assert.ok(panel.querySelector(".gm-dsum").textContent.includes("Drill done · 3 of 3 right first time"));
  // What it earned, as the other summaries show it, and Esc shown on the way back.
  assert.ok(/\+\d+ XP/.test(panel.querySelector(".gm-dsum .hm-mini").textContent), "the drill's XP");
  const back = [...panel.querySelectorAll(".gm-dsum .btn")].find((b) => b.textContent.includes("Back to Difficult"));
  assert.ok(back && back.textContent.includes("Esc"), "Esc on the way back");
  run("panel.filter = 'all'");
  key("Escape");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["all", null]);
  assert.equal(run("panel.filter"), "difficult", "Esc goes back to Difficult, as the button");
  assert.deepEqual(p.timers, []);
});

test("Vocabulary games: a word renamed by a pack update is listed once, by its new id, and a miss clears the old key", async () => {
  const all = await ids();
  const [neu, other] = [all[3], all[7]];
  const misses = { "old-id": [5, D - 3], [other]: [2, D - 1] };
  const p = load({ route: { name: "all", params: null }, study: { misses } });
  await p.start();
  await tick();
  const { run } = p;
  run(`pack.renamed = { "old-id": ${JSON.stringify(neu)} }`);
  assert.deepEqual(plain(run("VocabDifficult.ids()")), [neu, other]);
  assert.deepEqual(plain(run(`VocabDifficult.entry(${JSON.stringify(neu)})`)), [5, D - 3], "the old key's entry");
  // A miss under the new id: the old key goes, the word stays one row.
  p.writes.length = 0;
  run(`VocabDifficult.apply({ [${JSON.stringify(neu)}]: VocabGames.missAfter(VocabDifficult.entry(${JSON.stringify(neu)}), false, ${D}) })`);
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [neu]: [6, D], "old-id": null }]]);
  assert.deepEqual(plain(run("VocabDifficult.ids()")), [neu, other]);
  // Both keys there (written before this fix): one row, the higher entry.
  p.studyHandles.misses.value = { "old-id": [5, D - 3], [neu]: [1, D] };
  assert.deepEqual(plain(run("VocabDifficult.ids()")), [neu]);
  assert.deepEqual(plain(run(`VocabDifficult.entry(${JSON.stringify(neu)})`)), [5, D - 3]);
  assert.deepEqual(plain(run("VocabGames.pool('difficult', { order, misses: VocabDifficult.now() }).ids")), [neu]);
});

test("Vocabulary games: a Speed round over one word asks it every time and ends with a result", async () => {
  const all = await ids();
  const base = await studied();
  const p = await page({ ...base, study: { ...base.study, misses: { [all[4]]: [2, D - 1] } } });
  const { run, key, panel } = p;
  run("window.__g = (() => { const c = { pack, cfg, order, words, byId, known, learning, srs: srsNow(), misses: {}, day: today(), written: (x) => S.written(x, pack, cfg), meaning: (x) => S.meaning(x.m, cfg).text, meaningLangOf: (x) => S.meaning(x.m, cfg).lang, reading: (x) => readingUnlessWord(x), fold: S.fold }; c.weight = (id) => VocabGames.weight(id, c); return c; })()");
  run(`window.__r = VocabDrills.rng(3); window.__prev = []; window.__one = [${JSON.stringify(all[4])}]`);
  for (let i = 0; i < 20; i++) {
    const q = plain(run("(() => { const q = VocabGames.speedQuestion(__one, words, __g, __r, __prev); if (q) __prev.push(q.id); return q; })()"));
    assert.ok(q, `a question every time (${i})`);
    assert.equal(q.answer, all[4]);
  }
  // Two words: they take turns.
  run(`window.__two = [${JSON.stringify(all[4])}, ${JSON.stringify(all[5])}]; window.__prev = []`);
  const asked = [];
  for (let i = 0; i < 6; i++) asked.push(run("(() => { const q = VocabGames.speedQuestion(__two, words, __g, __r, __prev); __prev.push(q.id); return q.id; })()"));
  for (let i = 1; i < asked.length; i++) assert.notEqual(asked[i], asked[i - 1], "not the same word twice in a row");
  // The page: the Difficult pool of one word plays to the end.
  run("VocabPlay.play.pool = 'difficult'; VocabPlay.paint()");
  key("1");
  assert.equal(run("VocabPlay.play.view"), "speed");
  for (let i = 0; i < 5; i++) key(rightDigit(p));
  assert.equal(run("VocabPlay.play.speed.st.right"), 5);
  assert.ok(panel.querySelector(".gm-opt"), "still a question on screen");
  timeUp(p);
  assert.equal(run("VocabPlay.play.view"), "results");
  // A round whose questions run out ends rather than throw.
  key("Enter");
  run("VocabPlay.play.speed.q = null");
  assert.doesNotThrow(() => run("VocabPlay.paint()"));
  assert.equal(run("VocabPlay.play.view"), "results");
});

test("Vocabulary games: a Speed round with no right answer is not counted; the record line never invents one", async () => {
  const p = await page(await studied());
  const { run, key, panel, writes } = p;
  // Left alone until the time is up.
  writes.length = 0;
  key("1");
  timeUp(p);
  assert.equal(run("VocabPlay.play.view"), "results");
  await tick();
  assert.deepEqual(of(p, "days"), [], "no game, no quest, no XP");
  assert.deepEqual(of(p, "misses"), []);
  assert.deepEqual(of(p, "best"), []);
  const res = panel.querySelector(".gm-res").textContent;
  assert.ok(res.includes("No score: this round doesn't count"));
  assert.ok(!res.includes("XP"));
  assert.ok(panel.querySelector(".gm-recline").textContent.includes("No record yet"), "not 'Record: 0'");
  // Only wrong answers: the misses still count, the game does not.
  key("Enter");
  const missed = run("VocabPlay.play.speed.q.id");
  key(wrongDigit(p));
  timeUp(p);
  await tick();
  assert.deepEqual(of(p, "days"), []);
  assert.deepEqual(of(p, "misses"), [["misses", "patch", { [missed]: [1, D] }]]);
});

test("Vocabulary games: the Speed round pauses when the host hides the app; meaning questions show no picture; the combo reads as a count", async () => {
  const p = await page(await studied());
  const { run, key, panel, win } = p;
  const post = (data) => { for (const cb of win.listeners.message || []) cb({ source: undefined, data: { glyx: 1, event: "context", data } }); };
  key("1");
  key(rightDigit(p));
  post({ mode: "panel", visible: false });
  assert.ok(run("VocabPlay.play.speed.pausedAt") > 0, "paused");
  assert.ok(p.doc.documentElement.hasAttribute("data-hidden"), "the CSS clock stills");
  post({ mode: "panel", visible: true });
  assert.equal(p.doc.documentElement.hasAttribute("data-hidden"), false);
  assert.ok(panel.querySelector(".gm-pause"), "Paused, on return");
  key(" ", p.doc.body);
  // A meaning question: the monogram, never the word's picture.
  for (let i = 0; i < 40 && run("VocabPlay.play.speed.q.kind") !== "meaning"; i++) key(rightDigit(p));
  assert.equal(run("VocabPlay.play.speed.q.kind"), "meaning");
  assert.ok(panel.querySelector(".gm-pic.mono"), "a monogram");
  // The combo: a count, and the multiplier once it is one.
  run("Object.assign(VocabPlay.play.speed.st, { combo: 6 }); VocabPlay.paint()");
  const chip = panel.querySelector(".gm-combo").textContent;
  assert.ok(chip.includes("6") && chip.includes("×2") && !chip.includes("×6"), chip);
  run("Object.assign(VocabPlay.play.speed.st, { combo: 3 }); VocabPlay.paint()");
  assert.ok(!panel.querySelector(".gm-combo").textContent.includes("×"), "no ×1");
  assert.deepEqual(p.timers, []);
});

test("Vocabulary games: the manifest declares misses and best; 0.9.0; the files' order; no timers; every string in both languages", async () => {
  const m = JSON.parse(read(DIR + "manifest.json"));
  // 0.9.0 brought the games; later versions keep them.
  assert.ok(m.version.split(".").map(Number)[1] >= 9, m.version);
  const { misses, best } = m.state;
  assert.deepEqual({ scope: misses.scope, kind: misses.kind, shape: misses.shape, key: misses.key, maxAge: misses.maxAge, max: misses.max }, { scope: "plugin", kind: "state", shape: "map", key: "misses:*", maxAge: "120d", max: 400 });
  assert.deepEqual({ scope: best.scope, kind: best.kind, shape: best.shape, key: best.key }, { scope: "plugin", kind: "user", shape: "map", key: "best:*" });
  assert.equal(best.maxAge, undefined, "records never expire");
  for (const s of [misses, best]) assert.ok(s.label.en && s.label.vi && s.count.en && s.count.vi);
  const at = (f) => ORDER.indexOf(f);
  assert.ok(at("progress.js") > 0 && at("progress.js") < at("games.js") && at("games.js") < at("play.js") && at("play.js") < at("difficult.js"));
  for (const f of ["games.js", "play.js", "difficult.js"]) assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(read(DIR + f).replace(/\/\/.*$/gm, "")), f);
  // The clock keeps going under reduced motion and Calm, a second at a time.
  const css = read(DIR + "screen.css");
  assert.ok(css.includes('[class*="gm-"]:not(.gm-time)') && css.includes("steps(60)"));
  const p = load();
  for (const mod of ["VocabGames", "VocabPlay", "VocabDifficult", "VocabRewards"]) {
    for (const [k, v] of Object.entries(plain(p.run(`${mod}.STR`)))) assert.ok(v.en && v.vi, `${mod}.${k}`);
  }
  assert.ok(p.run("VocabRewards.QUESTS['q.game'] && VocabRewards.badge('speed-40') && VocabRewards.badge('match-perfect')"));
});
