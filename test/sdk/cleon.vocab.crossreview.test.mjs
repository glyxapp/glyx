// node --test test/sdk/cleon.vocab.crossreview.test.mjs
// Vocabulary, what a cross-review found (0.9): a session with grades in it is never dropped by
// Review known, Fix, a Drill or Practise; Undo keeps a game played since; a session counted in
// trophies once even when another window finished one since; a refused save said on Play and on
// the Difficult list; the Speed round's picture question told to a screen reader; Match pairs'
// focus follows its cursor.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, tick } from "./cleon.vocab.page.mjs";

const NEW = { studyPrefs: { say: true } };

async function page(opts = {}) {
  const p = load({ ...opts, study: { ...NEW, ...(opts.study || {}) } });
  await p.start(opts.cfg);
  await tick();
  return p;
}
let IDS = null;
async function ids() {
  if (IDS) return IDS;
  const p = load();
  await p.start();
  IDS = p.run("words.map((x) => x.id)");
  return IDS;
}
/** Six learning words due today, the rest of the level known. */
async function sixDue(extra = {}) {
  const all = await ids();
  const six = all.slice(100, 106);
  const srs = Object.fromEntries(six.map((id) => [id, [1, D - 1]]));
  return { states: { known: all.filter((id) => !six.includes(id)), learning: six }, study: { srs, ...extra } };
}
/** One step answered right: Intro's Next, a pick, a typed word, Next on a back. */
function step(p) {
  const { run, key, panel } = p;
  if (run("study.phase") === "back") return key("Enter");
  const kind = run("study.ex ? study.ex.kind : ''");
  if (kind === "intro") return key(" ");
  if (run("!!(study.ex && study.ex.opts)")) return key(String(run("study.ex.opts.indexOf(study.ex.answer)") + 1));
  if (run("study.recall")) {
    const input = panel.querySelector(".st-in");
    input.value = run("study.ex && study.ex.cloze ? study.ex.cloze.word : cur().w");
    return key("Enter", input);
  }
  if (kind === "tiles") return key("Escape");
  return key(" ");
}
/** Steps until one card is graded. */
function gradeOne(p) {
  for (let g = 0; g < 6 && !p.run("study.graded.size"); g++) step(p);
  assert.equal(p.run("study.graded.size"), 1);
}

test("Vocabulary cross-review: a session with a grade in it is not dropped by Review known, Fix, a Drill", async () => {
  const p = await page(await sixDue({ misses: { [(await ids())[3]]: [2, D - 1] } }));
  const { run, key, panel } = p;
  key("Enter");
  assert.equal(run("sessionUnderWay()"), false, "nothing graded yet: nothing to lose");
  gradeOne(p);
  assert.equal(run("sessionUnderWay()"), true);
  const queue = plain(run("study.queue"));
  // Home (H): Continue only, no Review known (R does nothing).
  key("h");
  run("paintStudy()");
  assert.ok(panel.textContent.includes("Continue"));
  assert.ok(!panel.querySelector(".hm-acts").textContent.includes("Review known"));
  key("r");
  assert.deepEqual(plain(run("study.queue")), queue);
  assert.equal(run("study.mode"), "learn");
  // A Drill from the word list or Play: refused, the session kept.
  assert.equal(run("VocabDifficult.drill(null, 'words')"), false);
  assert.deepEqual(plain(run("study.queue")), queue);
  // Play's Fix and Review tiles wait, and say why.
  run("host.route = { name: 'play', params: null }; VocabPlay.draw($('panel'))");
  const tiles = panel.querySelectorAll(".gm-tile");
  assert.equal(tiles[2].getAttribute("aria-disabled"), "true", "Fix");
  assert.equal(tiles[3].getAttribute("aria-disabled"), "true", "Review known");
  assert.equal(tiles[3].title, "Finish the session first");
  assert.equal(run("VocabPlay.startTile('review')"), false);
  assert.deepEqual(plain(run("study.queue")), queue);
  run("host.route = { name: 'study', params: null }; paintStudy()");
  // Graded to the end: the drill can start.
  run("VocabHome.begin()");
  for (let g = 0; g < 80 && run("study.phase") !== "done"; g++) step(p);
  assert.equal(run("study.phase"), "done");
  assert.equal(run("sessionUnderWay()"), false);
  assert.equal(run("VocabDifficult.drill(null, 'words')"), true);
});

test("Vocabulary cross-review: Undo keeps a game played since the grade (its g); the entry is not deleted", async () => {
  const p = await page(await sixDue());
  const { run, key, studyHandles } = p;
  key("Enter");
  gradeOne(p);
  const after = plain(studyHandles.days.value[D]);
  assert.ok(after.n >= 1);
  // A round of Play (or another window) writes the day's g into the same entry.
  run(`save(study.h.days, { [${D}]: { ...daysNow()[${D}], g: 1 } })`);
  await tick();
  key("u");
  await tick();
  const back = plain(studyHandles.days.value[D]);
  assert.ok(back, "the day's entry is not deleted");
  assert.equal(back.g, 1, "the game is kept");
  assert.equal(back.n | 0, 0, "the grade is taken back");
});

test("Vocabulary cross-review: a session counted in trophies once, though another window finished one since", async () => {
  const p = await page(await sixDue());
  const { run, key, studyHandles } = p;
  key("Enter");
  for (let g = 0; g < 80 && run("study.phase") !== "done"; g++) step(p);
  await tick();
  const sid = `${D}/0/${run("study.started")}`;
  assert.equal(studyHandles.trophies.value.sessions, 1);
  assert.deepEqual(plain(studyHandles.trophies.value.sids), [sid]);
  // Another window finishes session Y.
  studyHandles.trophies.value = { ...plain(studyHandles.trophies.value), sessions: 2, sid: "Y", sids: [sid, "Y"] };
  // Here: Undo on the summary, and the last card again.
  key("u");
  for (let g = 0; g < 10 && run("study.phase") !== "done"; g++) step(p);
  await tick();
  assert.equal(studyHandles.trophies.value.sessions, 2, "not counted a second time");
  // An Enter at once on the summary is held; a moment later it is the button's.
  key("Enter");
  assert.equal(run("study.phase"), "done");
});

test("Vocabulary cross-review: a refused save is said on Play's hub and its results", async () => {
  const p = await page({ ...(await sixDue()), route: { name: "play", params: null } });
  const { run, panel } = p;
  run("showSaveError(new Error('disk full'))");
  assert.ok(p.invalid.includes("study"), "Play is drawn again");
  run("VocabPlay.draw($('panel'))");
  assert.ok(panel.querySelector(".gm-hub .st-err").title.includes("disk full"), "what the host said, in the tooltip");
  run("VocabPlay.startSpeed()");
  run("VocabPlay.endSpeed(VocabPlay.play.speed.round)");
  run("VocabPlay.draw($('panel'))");
  assert.ok(panel.querySelector(".gm-res .st-err").title.includes("disk full"));
});

test("Vocabulary cross-review: the Speed round tells a picture question by its emoji", async () => {
  const p = await page({ ...(await sixDue()), route: { name: "play", params: null } });
  const { run, panel } = p;
  run("VocabPlay.startSpeed()");
  const e = plain(run("words.find((x) => x.e && x.w === 'apple')"));
  assert.ok(e);
  run(`VocabPlay.play.speed.q = { ...VocabPlay.play.speed.q, id: ${JSON.stringify(e.id)}, kind: "picture" }; VocabPlay.draw($('panel'))`);
  assert.ok(panel.querySelector(".st-live").textContent.includes(e.e), panel.querySelector(".st-live").textContent);
});

test("Vocabulary cross-review: Match pairs' focus follows the cursor and the tile pressed", async () => {
  const p = await page({ ...(await sixDue()), route: { name: "play", params: null } });
  const { run, panel, doc } = p;
  run("VocabPlay.startMatch()");
  assert.ok(run("!!VocabPlay.play.match"));
  run("VocabPlay.play.match.cur = { side: 'r', i: 2 }; VocabPlay.draw($('panel'))");
  const cur = panel.querySelector(".gm-mt.cur");
  assert.ok(cur);
  assert.equal(doc.activeElement, cur);
  run("VocabPlay.pickTile('l', 1)");
  run("VocabPlay.draw($('panel'))");
  assert.equal(doc.activeElement, panel.querySelector(".gm-mt.cur"));
  assert.deepEqual(plain(run("VocabPlay.play.match.cur")), { side: "l", i: 1 });
});
