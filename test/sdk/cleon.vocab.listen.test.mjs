// Vocabulary 0.11: the word map (wordmap.js) and Listen (listen.js), driven in the bare page of
// cleon.vocab.page.mjs. The page there has no voice (no speechSynthesis), so Listen's steps wait
// for their animation (.ls-wait), which a test ends by hand.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, tick } from "./cleon.vocab.page.mjs";

const NEW = { studyPrefs: { say: true } };
async function page(opts = {}) {
  const p = load({ route: { name: "play", params: null }, ...opts, study: { ...NEW, ...(opts.study || {}) } });
  await p.start(opts.cfg);
  await tick();
  return p;
}
const snap = (p) => JSON.stringify([p.studyHandles.srs.value, p.studyHandles.days.value, p.w.state.known.value, p.w.state.learning.value]);
/** A user with words of their own: 10 learning (box 1-3), 10 known (box 4-6), the rest new. */
async function user(opts = {}) {
  const p0 = load();
  await p0.start();
  const all = p0.run("words.map((x) => x.id)");
  const srs = Object.fromEntries(all.slice(0, 20).map((id, i) => [id, [i < 10 ? 1 + (i % 3) : 4 + (i % 3), D - 1]]));
  return page({ ...opts, states: { learning: all.slice(0, 10), known: all.slice(10, 20) }, study: { srs } });
}
/** Listen's current step waiting out its animation. */
const waitEnds = (p) => p.panel.querySelector(".ls-wait i").dispatch("animationend", { animationName: "ls-wait" });
const L = (p) => plain(p.run("({ i: VocabListen.L.i, step: VocabListen.L.step, on: VocabListen.L.on, done: VocabListen.L.done, paused: VocabListen.L.paused, n: VocabListen.L.ids.length })"));

test("Vocabulary map: a word's stage is its box, known never under 4, learning never over 3; counts by group", async () => {
  const p = await user();
  const all = p.run("words.map((x) => x.id)");
  const st = (id) => p.run(`VocabMap.stage(${JSON.stringify(id)})`);
  assert.deepEqual(all.slice(0, 3).map(st), [1, 2, 3], "learning in its box");
  assert.deepEqual(all.slice(10, 13).map(st), [5, 6, 4], "known in its box");
  assert.equal(st(all[50]), 0, "never studied: new");
  // Marked known with no review yet: known all the same; marked learning: box 1 at least.
  p.run(`known.add(${JSON.stringify(all[60])}); learning.add(${JSON.stringify(all[61])})`);
  assert.equal(st(all[60]), 4);
  assert.equal(st(all[61]), 1);
  const c = plain(p.run("VocabMap.counts()"));
  assert.equal(c.total, all.length);
  assert.equal(c.neu + c.learning + c.known + c.strong, c.total);
  assert.deepEqual([c.learning, c.known, c.strong], [11, 8, 3]);
});

test("Vocabulary map: the Words tab shows List · Map; the Map's legend filters; nothing is written", async () => {
  const p = await user({ route: { name: "all", params: null }, width: "full", height: "tall" });
  const before = snap(p);
  const seg = p.panel.querySelectorAll(".wm-seg button");
  assert.equal(seg.length, 2);
  assert.equal(seg[0].getAttribute("aria-pressed"), "true", "the list first");
  assert.ok(p.panel.querySelector(".p-list .p-pic"), "each row has its picture or letter");
  assert.ok(p.panel.querySelector(".p-list .wm-meter"), "and its memory");
  seg[1].click();
  await tick();
  assert.ok(p.panel.querySelector(".wm-view canvas.wm-big"), "the map in place of the list");
  assert.ok(!p.panel.querySelector(".p-list"));
  const keys = p.panel.querySelectorAll("button.wm-key");
  assert.equal(keys.length, 4);
  keys[1].click();
  await tick();
  assert.equal(p.run("panel.filter"), "learning", "Learning's key keeps the learning words");
  p.panel.querySelectorAll("button.wm-key")[1].click();
  await tick();
  assert.equal(p.run("panel.filter"), "all", "pressed again: all of them");
  assert.equal(snap(p), before);
  assert.deepEqual(p.timers, []);
});

test("Vocabulary map: Home on a page has the map's card, whose button opens the Map", async () => {
  const p = await user({ route: { name: "study", params: null }, width: "full", height: "tall" });
  const card = p.panel.querySelector(".wm-card");
  assert.ok(card, "Home's side column has the card");
  assert.ok(card.querySelector("canvas.wm-mini"));
  card.querySelector(".wm-minibtn").click();
  assert.deepEqual(plain(p.host.opens.at(-1)), ["all", null]);
  assert.equal(p.run("panel.view"), "map");
  // Keys are folded under one line now.
  assert.ok(p.panel.querySelector("details.wm-keys"));
});

test("Vocabulary listen: L on Play starts 20 words; each step waits, then word, meaning, example, gap, the next", async () => {
  const p = await user();
  const before = snap(p);
  assert.ok(p.panel.querySelector(".ls-card"), "Play has Listen's card");
  p.key("l");
  await tick();
  assert.deepEqual(L(p), { i: 0, step: "word", on: true, done: false, paused: false, n: 20 });
  assert.ok(p.panel.querySelector(".ls-stage"));
  assert.ok(!p.panel.querySelector(".ls-mean.in"), "the meaning comes after the word");
  waitEnds(p);
  assert.equal(L(p).step, "mean");
  assert.ok(p.panel.querySelector(".ls-mean.in"));
  const hasEx = p.run("!!byId.get(VocabListen.L.ids[0]).x");
  waitEnds(p);
  if (hasEx) {
    assert.equal(L(p).step, "ex");
    assert.ok(p.panel.querySelector(".ls-ex"));
    waitEnds(p);
  }
  assert.equal(L(p).step, "gap");
  waitEnds(p);
  assert.deepEqual([L(p).i, L(p).step], [1, "word"]);
  // An animation of a step gone by moves nothing.
  const stale = p.panel.querySelector(".ls-wait i");
  p.key("ArrowRight");
  stale.dispatch("animationend", { animationName: "ls-wait" });
  assert.deepEqual([L(p).i, L(p).step], [2, "word"]);
  p.key("ArrowLeft");
  assert.equal(L(p).i, 1);
  assert.equal(snap(p), before, "listening writes nothing");
  assert.deepEqual(p.timers, [], "and sets no timer");
});

test("Vocabulary listen: Space pauses and goes on; the end says how many; Esc goes back to the games", async () => {
  const p = await user();
  p.key("l");
  p.key(" ");
  assert.equal(L(p).paused, true);
  assert.ok(!p.panel.querySelector(".ls-wait"), "paused: nothing waits");
  p.key(" ");
  assert.equal(L(p).paused, false);
  // To the last word, then through it.
  for (let i = 0; i < 25; i++) p.key("ArrowRight");
  assert.equal(L(p).i, 19);
  for (let i = 0; i < 6 && !L(p).done; i++) waitEnds(p);
  assert.equal(L(p).done, true);
  assert.ok(p.panel.querySelector(".ls-done"));
  assert.equal(p.panel.querySelectorAll(".ls-heard .hm-wchip").length, 20);
  p.key("Escape");
  await tick();
  assert.equal(L(p).on, false);
  assert.equal(p.run("VocabPlay.play.view"), "hub");
  assert.ok(p.panel.querySelector(".gm-tile"));
});

test("Vocabulary listen: L on a new word puts it in Learning, once; another tab stops the round", async () => {
  const p = await page();
  p.run("VocabListen.start(words.slice(100, 103).map((x) => x.id))");
  const id = p.run("VocabListen.L.ids[0]");
  p.key("l");
  await tick();
  assert.ok(p.w.state.learning.value.includes(id), "learning now");
  const n = p.writes.length;
  p.key("l");
  assert.equal(p.writes.length, n, "a second L writes nothing");
  // Another tab (Words, from a word's chip or the shell): the round stops.
  p.host.openPanel("all");
  await p.run("drawPanel()");
  assert.equal(L(p).on, false);
});

test("Vocabulary XP: the total adds every day of the log; Home's chip shows it, Progress has it with the days studied", async () => {
  const days = { [D - 40]: { n: 10, c: 8, a: 5, k: 1, d: 1 }, [D - 1]: { n: 12, c: 12, d: 1, p: 1 }, [D]: { n: 0, g: 2 }, x: null };
  const p = await page({ route: { name: "study", params: null }, width: "full", height: "tall", study: { days } });
  const R = (code) => plain(p.run(`VocabRewards.${code}`));
  const one = R(`dayXP(${JSON.stringify(days[D - 40])})`) + R(`dayXP(${JSON.stringify(days[D - 1])})`) + R(`dayXP(${JSON.stringify(days[D])})`);
  assert.deepEqual(R(`total(${JSON.stringify(days)})`), { xp: one, days: 2 }, "a day of games only is XP, not a day studied");
  assert.deepEqual(R("total(null)"), { xp: 0, days: 0 });
  const chip = p.panel.querySelectorAll(".hm-chip").find((c) => (c.getAttribute("aria-keyshortcuts") || "") === "P");
  assert.ok(chip.textContent.includes(`${one.toLocaleString("en")} XP`), "the hero's chip is the total");
  p.host.openPanel("progress");
  await p.run("drawPanel()");
  const recs = p.panel.querySelector(".pg-records").textContent;
  assert.ok(recs.includes("XP in all") && recs.includes(one.toLocaleString("en")));
  assert.ok(recs.includes("Days studied"));
});
