// node --test test/sdk/cleon.vocab.home.test.mjs
// Vocabulary's Home, summary and Progress (home.js, progress.js, fx.js, main.js hooks), with the
// new defaults (studyPrefs {say: true}): the screen opens on Home and Enter starts; a session
// writes the same review states as without Home; the day entry's combo, typed answers and
// perfect session, and Undo; trophies counted once per session; the brand-new, caught-up and
// all-known Homes; the word of the day; the banner for earlier progress; H, Q and P; no effects
// when calm; no AudioContext until sounds are on; no timers anywhere.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, read, DIR, tick, ORDER } from "./cleon.vocab.page.mjs";

const NEW = { studyPrefs: { say: true } };

async function page(opts = {}) {
  const p = load({ ...opts, study: { ...NEW, ...(opts.study || {}) } });
  await p.start(opts.cfg);
  return p;
}
/** Every id of English A1, in the pack's order. */
let IDS = null;
async function ids() {
  if (IDS) return IDS;
  const p = load();
  await p.start();
  IDS = p.run("words.map((x) => x.id)");
  return IDS;
}
/** One step of a session answered (right unless `wrong`): Intro's Next, a pick, a typed word, Next on a back. */
function step(p, wrong = false) {
  const { run, key, panel } = p;
  if (run("study.phase") === "back") return key("Enter");
  const kind = run("study.ex ? study.ex.kind : ''");
  if (kind === "intro") return key(" ");
  if (run("!!(study.ex && study.ex.opts)")) {
    let i = run("study.ex.opts.indexOf(study.ex.answer)");
    if (wrong) i = (i + 1) % run("study.ex.opts.length");
    return key(String(i + 1));
  }
  if (run("study.recall")) {
    const input = panel.querySelector(".st-in");
    input.value = wrong ? "zzzz" : run("study.ex && study.ex.cloze ? study.ex.cloze.word : cur().w");
    return key("Enter", input);
  }
  if (kind === "tiles") return key("Escape");
  return key(" ");
}
/** Steps until the session is done (a guard against a loop). */
function play(p, wrongAt = []) {
  for (let g = 0; g < 80 && p.run("study.phase") !== "done"; g++) step(p, wrongAt.includes(g));
  assert.equal(p.run("study.phase"), "done");
}
/** Every node under `n` whose class names one starting with `prefix`. */
function withClass(n, prefix) {
  const out = [];
  const walk = (x) => {
    for (const c of x.childNodes || []) {
      if (c.nodeType !== 1) continue;
      if (c.className.split(" ").some((k) => k.startsWith(prefix))) out.push(c);
      walk(c);
    }
  };
  walk(n);
  return out;
}
/** Five learning words due at box 1, one at box 3 (asked typed), every other word known: a session of six. */
async function sixDue(extra = {}) {
  const all = await ids();
  const five = all.slice(100, 105);
  const typed = all.slice(105, 106);
  const srs = { ...Object.fromEntries(five.map((id) => [id, [1, D - 1]])), [typed[0]]: [3, D - 7] };
  return {
    states: { known: all.filter((id) => !five.includes(id) && !typed.includes(id)), learning: [...five, ...typed] },
    study: { srs, ...extra },
  };
}

test("Vocabulary home: the screen opens on Home; Enter starts the session prepared", async () => {
  const p = await page();
  const { run, panel, key, writes } = p;
  assert.equal(run("study.phase"), "home");
  assert.ok(panel.querySelector(".hm .hm-ring"), "the goal's ring");
  assert.equal(panel.querySelector(".hm-ring").getAttribute("aria-label"), "0 of 10 cards today");
  assert.ok(panel.textContent.includes("Let's begin"));
  assert.ok(panel.textContent.includes("5 new A1 words ready"));
  assert.ok(panel.textContent.includes("Start a streak"));
  assert.equal(panel.querySelector(".hm-start").textContent.replace(/↵$/, ""), "Start · 5 cards");
  assert.ok(panel.querySelector(".hm-wotd"), "the word of the day");
  // The first day's quests.
  assert.deepEqual(plain(run("VocabHome.questsToday()")), ["q.session", "q.new5", "q.combo3"]);
  assert.equal(panel.querySelectorAll(".hm-quests .hm-q").length, 3);
  assert.ok(panel.querySelector(".st-live").textContent.startsWith("Overview: 0 due, 5 new"));
  // K, X, U and the rest reach no card under Home.
  writes.length = 0;
  for (const k of ["k", "x", "u", "2", "w"]) assert.ok(key(k), k);
  assert.deepEqual(writes.filter((w) => ["srs", "days", "known", "learning"].includes(w[0])), []);
  assert.equal(run("study.phase"), "home");
  assert.ok(key("Enter"));
  assert.equal(run("study.phase"), "front");
  assert.equal(run("study.ex.kind"), "intro");
  assert.ok(!panel.querySelector(".hm"));
});

test("Vocabulary home: a session writes the same review states as without Home", async () => {
  const a = await page({ study: { studyPrefs: { say: true, home: false } } });
  const b = await page();
  b.key("Enter");
  play(a, [5, 9]);
  play(b, [5, 9]);
  const srs = (p) => plain(p.writes.filter((w) => w[0] === "srs" || w[0] === "known" || w[0] === "learning"));
  assert.ok(srs(a).length >= 5);
  assert.deepEqual(srs(b), srs(a));
});

test("Vocabulary home: the day gains the best combo, typed answers and a perfect session; Undo takes them back", async () => {
  const p = await page(await sixDue());
  const { run, panel, key, studyHandles } = p;
  assert.equal(run("study.phase"), "home");
  // The words due (the Study tab's number); no "0 new" when the session has none.
  assert.ok(panel.textContent.includes("6 due"));
  assert.ok(!panel.textContent.includes("0 new"));
  key("Enter");
  // Each right the first time: the combo shows from 3.
  for (let g = 0; g < 40 && run("study.stats.n") < 3; g++) step(p);
  assert.equal(run("study.combo"), 3);
  assert.equal(panel.querySelector(".hm-combo")?.textContent, "×3");
  assert.equal(studyHandles.days.value[D].b, 3);
  for (let g = 0; g < 40 && run("study.stats.n") < 5; g++) step(p);
  // A combo of 5 is said, unless that grade learnt a word, which is said instead.
  assert.equal(run("study.note"), run("study.stats.k") && run("study.last.state") !== "known" && run("stateOf(study.last.id)") === "known" ? "Learned ✓" : "Combo ×5!");
  // The last one: the day as it was before it, to compare after Undo.
  for (let g = 0; g < 40 && !(run("study.stats.n") === 5 && run("study.phase") === "back") && !(run("study.stats.n") === 5 && run("study.recall")); g++) step(p);
  let before;
  for (let g = 0; g < 10 && run("study.phase") !== "done"; g++) {
    before = plain(studyHandles.days.value[D]);
    step(p);
  }
  assert.equal(run("study.phase"), "done");
  const day = plain(studyHandles.days.value[D]);
  assert.equal(day.n, 6);
  assert.equal(day.c, 6);
  assert.equal(day.b, 6);
  assert.equal(day.t, 1, "the word at box 3 was typed right");
  assert.equal(day.k, 1, "and so learnt");
  assert.equal(day.p, 1, "six right first time: perfect");
  assert.equal(day.d, 1);
  // Undo: the day as it was before the last grade, the combo too.
  assert.ok(key("u"));
  assert.deepEqual(plain(studyHandles.days.value[D]), before);
  assert.equal(run("study.combo"), 5);
  assert.equal(run("study.phase") === "front" || run("study.phase") === "back", true);
});

test("Vocabulary home: a session counts in trophies once, however often its end is undone and done again", async () => {
  const p = await page(await sixDue());
  const { run, panel, key, studyHandles } = p;
  key("Enter");
  play(p);
  await tick();
  const t = plain(studyHandles.trophies.value);
  assert.equal(t.sessions, 1);
  assert.equal(t.perfect, 1);
  assert.equal(t.typed, 1);
  assert.equal(t.combo, 6);
  assert.equal(t.sid, `${D}/0/${run("study.started")}`);
  assert.ok("first-session" in t.badges && "perfect" in t.badges);
  assert.deepEqual(plain(run("study.newBadges")), ["first-session", "perfect"]);
  run("paintStudy()");
  const sum = panel.querySelector(".st-done.hm-sum");
  assert.ok(sum, "the summary");
  assert.ok(sum.textContent.includes("Flawless!"));
  assert.ok(sum.textContent.includes("6/6 right first time"));
  assert.ok(sum.textContent.includes("×6 best combo"));
  assert.ok(sum.textContent.includes("1 learned"));
  assert.ok(sum.textContent.includes("New badge: First steps"));
  assert.ok(sum.textContent.includes("+1 more"));
  assert.ok(panel.querySelector(".hm-xpn").getAttribute("aria-label") > 0, "the XP earned");
  // Undo, then the last card again: the same session, counted once.
  key("u");
  for (let g = 0; g < 10 && run("study.phase") !== "done"; g++) step(p);
  await tick();
  assert.equal(studyHandles.trophies.value.sessions, 1);
  assert.equal(studyHandles.trophies.value.perfect, 1);
  // Nothing more to study today: the summary's Enter goes Home.
  assert.equal(panel.querySelector(".hm-sum .btn.primary").textContent.replace(/H$/, ""), "Home");
  run("study.finishedAt -= 1000");
  key("Enter");
  assert.ok(panel.querySelector(".hm"));
  assert.ok(panel.textContent.includes("Today's done ✓"));
});

test("Vocabulary home: a session with mistakes says so kindly, lists the words to watch, and H and P from the summary", async () => {
  const p = await page();
  const { run, panel, key, host } = p;
  key("Enter");
  play(p, [3, 4, 7, 9, 11, 13]);
  run("paintStudy()");
  const sum = panel.querySelector(".hm-sum");
  assert.ok(/Tough one|Good work|Great session/.test(sum.textContent), sum.textContent.slice(0, 80));
  assert.ok(panel.querySelector(".hm-watch .hm-wchip"), "the words got wrong");
  assert.ok(sum.textContent.includes("Session done"));
  assert.ok(key("h"));
  assert.ok(panel.querySelector(".hm"), "Home");
  assert.equal(run("study.phase"), "done", "the session kept");
  assert.ok(key("p"));
  assert.deepEqual(plain(host.opens.at(-1)), ["progress", null]);
});

test("Vocabulary home: H on a card goes Home and keeps the session; Continue goes back to it; Q opens the quests", async () => {
  const p = await page();
  const { run, panel, key, writes } = p;
  key("Enter");
  key(" ");
  const at = run("study.i");
  const id = run("cur().id");
  assert.ok(key("h"));
  assert.ok(panel.querySelector(".hm"));
  assert.equal(panel.querySelector(".hm-start").textContent.replace(/↵$/, ""), `Continue · ${run("study.queue.length - study.i")} left`);
  assert.ok(key("q"));
  assert.equal(panel.querySelectorAll(".hm-sheet .hm-qrow").length, 3);
  assert.ok(key("Escape"), "Esc closes the sheet");
  assert.equal(panel.querySelector(".hm-sheet"), null);
  assert.equal(p.host.opens.length, 0, "and stays");
  writes.length = 0;
  key("Enter");
  assert.equal(run("study.i"), at);
  assert.equal(run("cur().id"), id);
  assert.ok(!panel.querySelector(".hm"));
  assert.deepEqual(writes.filter((w) => w[0] === "srs"), []);
  // Esc on a card still goes to the word list.
  key("Escape");
  assert.deepEqual(plain(p.host.opens.at(-1)), ["all", null]);
});

test("Vocabulary home: caught up, all known, and the level's states", async () => {
  const all = await ids();
  const three = all.slice(10, 13);
  const caught = await page({ states: { known: all.filter((id) => !three.includes(id)), learning: three }, study: { srs: Object.fromEntries(three.map((id) => [id, [2, D]])) } });
  assert.equal(caught.run("study.phase"), "home");
  assert.equal(caught.run("study.queue.length"), 0);
  const text = caught.panel.textContent;
  assert.ok(text.includes("Today's done ✓"), text.slice(0, 200));
  assert.ok(text.includes("Next: 3 words in 3 days"));
  assert.equal(caught.panel.querySelector(".hm-start").textContent.replace(/↵$/, ""), "Review known");
  caught.key("Enter");
  assert.equal(caught.run("study.mode"), "review");
  assert.equal(caught.run("study.phase"), "front");
  const done = await page({ states: { known: all } });
  assert.ok(done.panel.textContent.includes("All of A1 known"));
  assert.ok(done.panel.querySelector(".hm-start").textContent.includes("Review known"));
});

test("Vocabulary home: the word of the day is the card's; Chinese has its reading over it; L and D", async () => {
  const p = await page();
  const { run, panel, key, host } = p;
  const id = run("daily.id");
  assert.ok(id && panel.querySelector(".hm-wotd").textContent.includes(run("byId.get(daily.id).w")));
  assert.ok(key("d"));
  assert.deepEqual(plain(host.opens.at(-1)), ["detail", { id, level: "a1", from: "study" }]);
  host.route = { name: "study", params: null };
  await run("draw()");
  assert.ok(key("l"));
  assert.ok(p.w.state.learning.value.includes(id), "Learn this word: learning");
  const zh = load({ study: NEW });
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) zh.run(read(DIR + f));
  await zh.start({ language: "zh", hsk: "1", reading: "shown" });
  assert.equal(zh.run("study.phase"), "home");
  assert.ok(zh.panel.querySelector(".hm-wotd .hm-w ruby rt"), "pinyin over the characters");
  assert.equal(zh.run("VocabHome.questsToday()").length, 3);
});

test("Vocabulary home: progress made before 0.8 earns its badges once, and the banner says so until dismissed", async () => {
  const all = await ids();
  const days = {};
  for (let d = 1; d <= 9; d++) days[D - d] = { n: 12, c: 10, a: 2, k: 1, d: 1 };
  const srs = Object.fromEntries(all.slice(0, 12).map((id) => [id, [4, D - 2]]));
  const p = await page({ study: { days, srs }, states: { known: all.slice(0, 12) } });
  const { run, panel, studyHandles } = p;
  const t = plain(studyHandles.trophies.value);
  assert.deepEqual(t.retro.sort(), ["first-session", "streak-3", "streak-7", "words-10"]);
  assert.equal(t.seen, false);
  run("paintStudy()");
  const banner = panel.querySelector(".hm-banner");
  assert.ok(banner && banner.textContent.includes("Your progress so far earned 4 badges"));
  // Drawn again: not counted twice.
  run("paintStudy()");
  assert.deepEqual(Object.keys(studyHandles.trophies.value.badges).sort(), ["first-session", "streak-3", "streak-7", "words-10"]);
  banner.querySelector(".hm-x").click();
  assert.equal(studyHandles.trophies.value.seen, true);
  run("paintStudy()");
  assert.equal(panel.querySelector(".hm-banner"), null);
  // A brand-new user has no banner and an empty list.
  const fresh = await page();
  assert.deepEqual(plain(fresh.studyHandles.trophies.value.retro), []);
  assert.equal(fresh.panel.querySelector(".hm-banner"), null);
});

test("Vocabulary home: Calm, or less motion asked for, makes no effect; without matchMedia the effects run", async () => {
  const fxNodes = (p) => withClass(p.panel, "fx-");
  const calm = await page({ study: { studyPrefs: { say: true, fx: "calm" } } });
  calm.key("Enter");
  for (let g = 0; g < 8; g++) step(calm);
  assert.ok(calm.run("study.stats.n") >= 1);
  assert.deepEqual(fxNodes(calm), []);
  assert.equal(calm.doc.documentElement.hasAttribute("data-calm"), true);
  const reduce = await page();
  reduce.win.matchMedia = (q) => ({ matches: /reduce/.test(q) });
  reduce.key("Enter");
  for (let g = 0; g < 8; g++) step(reduce);
  assert.deepEqual(fxNodes(reduce), []);
  const full = await page();
  assert.equal(full.win.matchMedia, undefined);
  full.key("Enter");
  let floated = false;
  for (let g = 0; g < 12 && !floated; g++) {
    step(full);
    floated = fxNodes(full).some((n) => n.classList.contains("fx-float"));
  }
  assert.ok(floated, "+XP rises after a grade");
});

test("Vocabulary home: no AudioContext until sounds are turned on", async () => {
  const p = await page();
  let made = 0;
  p.win.AudioContext = class {
    constructor() {
      made++;
      Object.assign(this, { state: "running", currentTime: 0, destination: {} });
    }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    createOscillator() { return { type: "", frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} }; }
    resume() { return Promise.resolve(); }
    suspend() {}
    close() {}
  };
  p.key("Enter");
  play(p);
  await p.run("Promise.resolve()");
  assert.equal(made, 0, "a whole session with sounds off");
  p.studyHandles.studyPrefs.value = { say: true, sfx: true };
  assert.equal(p.run("VocabSfx.play('badge')"), true);
  assert.equal(p.run("VocabSfx.play('combo')"), true);
  assert.equal(made, 1);
});

test("Vocabulary home: Progress draws the week, twelve weeks, every badge and the records; arrows move in the heatmap; Esc goes back", async () => {
  const p = await page({ study: { days: { [D]: { n: 12, c: 10, a: 2, k: 1, d: 1 }, [D - 9]: { n: 4, c: 4 } } }, width: "full", height: "tall" });
  const { run, panel, key, host } = p;
  host.route = { name: "progress", params: null };
  await run("draw()");
  assert.ok(panel.querySelector(".pg-bar .pg-back"));
  assert.equal(panel.querySelectorAll(".pg-heat i").length, 84);
  assert.ok(panel.querySelector(".pg-heat i.today.b3"), "today: 12 cards");
  assert.equal(panel.querySelectorAll(".pg-badge").length, run("VocabRewards.BADGES.length"));
  assert.ok(panel.querySelector(".pg-records").textContent.includes("Best streak"));
  assert.ok(panel.querySelector(".pg-level").textContent.includes("/1,164") || panel.querySelector(".pg-level").textContent.includes("/1164"));
  const heat = panel.querySelector(".pg-heat");
  heat.focus();
  const at = run("VocabProgress.pg.at");
  assert.ok(key("ArrowLeft", heat));
  assert.equal(run("VocabProgress.pg.at"), at - 7);
  assert.ok(panel.querySelector(".pg-live").textContent.includes("cards"), "the live line reads the cell");
  assert.ok(key("ArrowRight", panel.querySelector(".pg-heat")));
  assert.ok(key("ArrowRight", panel.querySelector(".pg-heat")));
  assert.equal(run("VocabProgress.pg.at"), at, "not into days to come");
  assert.ok(key("Escape"));
  assert.deepEqual(plain(host.opens.at(-1)), ["study", null]);
  // Nothing studied: the heatmap says what it is for.
  const fresh = await page();
  fresh.host.route = { name: "progress", params: null };
  await fresh.run("draw()");
  assert.ok(fresh.panel.textContent.includes("Days you study light up here"));
});

test("Vocabulary home: Home, a session, the summary and Progress set no timer; the new files have none", async () => {
  const p = await page({ width: "full", height: "tall" });
  p.key("Enter");
  play(p, [6]);
  await tick();
  p.run("paintStudy()");
  p.key("h");
  p.key("p");
  await p.run("draw()");
  assert.ok(p.panel.querySelector(".pg-heat"));
  assert.deepEqual(p.timers, []);
  for (const f of ["rewards.js", "fx.js", "home.js", "progress.js"]) assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(read(DIR + f).replace(/\/\/.*$/gm, "")), f);
});

test("Vocabulary home: the goal, Calm effects and Home first are in the ⋯ menu, keeping the rest of studyPrefs", async () => {
  const p = await page();
  const { run, key, panel, studyHandles } = p;
  key(",");
  const goal = panel.querySelector("[data-mi=goal]");
  assert.ok(goal && goal.querySelectorAll(".dr-seg button").length === 4);
  run(`study.menu.at = ${run("VocabSettings.items().findIndex((x) => x.id === 'goal')")}; paintStudy()`);
  key("ArrowRight");
  assert.deepEqual(plain(studyHandles.studyPrefs.value), { say: true, goal: 20 });
  key("Enter");
  assert.equal(studyHandles.studyPrefs.value.goal, 30);
  run(`study.menu.at = ${run("VocabSettings.items().findIndex((x) => x.id === 'home')")}; paintStudy()`);
  key("Enter");
  assert.equal(studyHandles.studyPrefs.value.home, false);
  key("Escape");
  run("paintStudy()");
  assert.equal(panel.querySelector(".hm-ring").getAttribute("aria-label"), "0 of 30 cards today", "the ring follows the goal");
});

test("Vocabulary home: the manifest declares trophies; 0.8.0; the new files load after practice.js, in their order; every string in both languages", async () => {
  const m = JSON.parse(read(DIR + "manifest.json"));
  assert.ok(m.version.split(".").map(Number)[1] >= 8, m.version);
  const t = m.state.trophies;
  assert.deepEqual({ scope: t.scope, kind: t.kind, key: t.key }, { scope: "plugin", kind: "user", key: "trophies:*" });
  assert.ok(t.label.en && t.label.vi);
  assert.equal(t.maxAge, undefined);
  assert.equal(t.shape, undefined, "a value");
  const at = (f) => ORDER.indexOf(f);
  assert.ok(at("practice.js") > 0 && at("practice.js") < at("rewards.js") && at("rewards.js") < at("fx.js") && at("fx.js") < at("home.js") && at("home.js") < at("progress.js"));
  const p = load();
  for (const mod of ["VocabHome", "VocabProgress", "VocabRewards", "VocabSettings"]) {
    for (const [k, v] of Object.entries(plain(p.run(`${mod}.STR`)))) assert.ok(v.en && v.vi, `${mod}.${k}`);
  }
});

test("Vocabulary home: Review known twice on one day: the second round adds nothing to the combo, the day's best combo, typed answers or trophies", async () => {
  const all = await ids();
  const six = all.slice(0, 6);
  // Six known words, not due (box 5, a day ago): Review known asks the same six every time.
  const p = await page({ states: { known: six }, study: { srs: Object.fromEntries(six.map((id) => [id, [5, D - 1]])) } });
  const { run, key, studyHandles } = p;
  const round = async () => {
    assert.equal(run("study.phase === 'home' || !!(study.home && study.home.on)"), true, "Home");
    assert.ok(key("r"));
    assert.equal(run("study.mode"), "review");
    play(p);
    await tick();
  };
  await round();
  const combo = run("study.combo");
  const day = plain(studyHandles.days.value[D]);
  const typed = studyHandles.trophies.value.typed | 0;
  assert.ok(combo >= 3, `the first round built a combo (${combo})`);
  assert.ok(key("h"));
  await round();
  assert.equal(run("study.combo"), combo, "same-day repeats do not grow the combo");
  const again = plain(studyHandles.days.value[D]);
  assert.equal(again.b, day.b);
  assert.equal(again.t | 0, day.t | 0);
  assert.equal(again.n, day.n, "the day counts each word once");
  assert.equal(studyHandles.trophies.value.typed | 0, typed);
});

test("Vocabulary home: the day's quests are stored the first time and stay after a session changes what is left and the screen reopens", async () => {
  const all = await ids();
  const twenty = all.slice(0, 20);
  // No new word left this morning (every unknown word has a review state), none recallable yet.
  const p = await page({ states: { known: all.slice(20), learning: twenty }, study: { srs: Object.fromEntries(twenty.map((id) => [id, [1, D - 1]])) } });
  const { run, key, studyHandles } = p;
  const morning = plain(run("VocabHome.questsToday()"));
  assert.deepEqual(plain(studyHandles.trophies.value.quests), { day: D, ids: morning }, "kept in trophies at Home's draw");
  assert.ok(!morning.includes("q.new3"), "no new words to learn this morning");
  key("Enter");
  play(p);
  await tick();
  // Worked out again now, the set could differ (words studied today count as new again).
  const now = plain(run(`(() => {
    const keep = study.h.trophies.value;
    study.h.trophies.value = { ...keep, quests: null };
    study.home.quests = null;
    const ids = VocabHome.questsToday();
    study.h.trophies.value = keep;
    return ids;
  })()`));
  assert.equal(now.length, 3);
  assert.notDeepEqual(now, morning, "worked out again, Learn 3 new words would come in");
  // A reopen: what Home kept in memory is gone; the stored set is shown.
  run("study.home = null");
  assert.deepEqual(plain(run("VocabHome.questsToday()")), morning);
  run("paintStudy()");
  assert.deepEqual(plain(run("VocabHome.questsToday()")), morning);
  // A set stored by another window wins over the one in memory.
  studyHandles.trophies.value = { ...studyHandles.trophies.value, quests: { day: D, ids: ["q.session", "q.cards20", "q.right8"] } };
  assert.deepEqual(plain(run("VocabHome.questsToday()")), ["q.session", "q.cards20", "q.right8"]);
  // Damaged or yesterday's: worked out again.
  studyHandles.trophies.value = { ...studyHandles.trophies.value, quests: { day: D - 1, ids: ["q.session", "q.cards20", "q.right8"] } };
  run("study.home = null; study.h.questsFor = null");
  assert.equal(run("VocabHome.questsToday()").length, 3);
});

test("Vocabulary home: with Home off, a session's end keeps the day's quests", async () => {
  const p = await page({ study: { studyPrefs: { say: true, home: false } } });
  const { run, studyHandles } = p;
  assert.equal(run("study.phase"), "front");
  assert.equal(studyHandles.trophies.value.quests, undefined, "a grade only reads them");
  play(p);
  await tick();
  assert.deepEqual(plain(studyHandles.trophies.value.quests), { day: D, ids: ["q.session", "q.new5", "q.combo3"] });
});

test("Vocabulary home: P on the banner opens Progress and dismisses it, as See does", async () => {
  const all = await ids();
  const days = {};
  for (let d = 1; d <= 9; d++) days[D - d] = { n: 12, c: 10, a: 2, k: 1, d: 1 };
  const p = await page({ study: { days } });
  const { run, panel, key, host, studyHandles } = p;
  run("paintStudy()");
  assert.ok(panel.querySelector(".hm-banner"));
  assert.ok(key("p"));
  assert.deepEqual(plain(host.opens.at(-1)), ["progress", null]);
  assert.equal(studyHandles.trophies.value.seen, true);
  host.route = { name: "study", params: null };
  run("paintStudy()");
  assert.equal(panel.querySelector(".hm-banner"), null);
  assert.ok(all.length);
});

test("Vocabulary home: another language opened on the same screen gets its own backfill and banner", async () => {
  const days = {};
  for (let d = 1; d <= 9; d++) days[D - d] = { n: 12, c: 10, a: 2, k: 1, d: 1 };
  const p = await page({ study: { days } });
  const { run, panel, studyHandles } = p;
  run("paintStudy()");
  assert.ok(panel.querySelector(".hm-banner"), "English: the banner");
  panel.querySelector(".hm-banner .hm-x").click();
  run("paintStudy()");
  assert.equal(panel.querySelector(".hm-banner"), null);
  const en = studyHandles.trophies;
  for (const f of ["packs/zh/pack.js", "packs/zh/hsk-1.js"]) run(read(DIR + f));
  await p.start({ language: "zh", hsk: "1" });
  assert.notEqual(studyHandles.trophies, en, "trophies:zh opened");
  assert.ok(Array.isArray(studyHandles.trophies.value.retro) && studyHandles.trophies.value.retro.length, "Chinese backfilled too");
  run("paintStudy()");
  assert.ok(panel.querySelector(".hm-banner"), "and its banner shows, though English's was dismissed");
});

test("Vocabulary home: a page's Badges card waits for the backfill rather than saying there are none", async () => {
  const days = {};
  for (let d = 1; d <= 9; d++) days[D - d] = { n: 12, c: 10, a: 2, k: 1, d: 1 };
  const p = await page({ study: { days }, width: "full", height: "tall" });
  const { run, panel, studyHandles } = p;
  // Trophies open, its backfill not landed yet.
  studyHandles.trophies.value = { v: 1 };
  run("study.h.backfilled = true; paintStudy()");
  const card = panel.querySelector(".hm-badges");
  assert.ok(card.querySelector("[aria-busy]"), "grey tiles");
  assert.ok(!card.textContent.includes("Your first badge"));
  run("study.h.backfilled = false; paintStudy()");
  assert.ok(panel.querySelectorAll(".hm-badges .hm-badge .hm-bc").length > 0, "the badges, once worked out");
});

test("Vocabulary home: Progress with no words yet, or no pack, still has ‹ Study; Records says no combo below 3; weekday labels are short names", async () => {
  const p = await page({ study: { days: { [D]: { n: 4, c: 4, b: 2 } } } });
  const { run, panel, host } = p;
  host.route = { name: "progress", params: null };
  await run("draw()");
  const recs = panel.querySelector(".pg-records").textContent;
  assert.ok(recs.includes("—") && !recs.includes("×2"), "a best combo of 2 is no combo");
  assert.ok(recs.includes("In long-term memory"));
  const wd = panel.querySelector(".pg-wd").childNodes.map((n) => n.textContent);
  assert.deepEqual(wd.map((t) => t.length > 1 || t === ""), [true, true, true, true, true, true, true]);
  assert.equal(wd.filter(Boolean).length, 3);
  run("words = []");
  await run("VocabProgress.draw($('panel'))");
  assert.ok(panel.querySelector(".pg-bar .pg-back"), "a way back while the level's words are on their way");
  run("loaded = null; loadError = 'x'");
  await run("VocabProgress.draw($('panel'))");
  assert.ok(panel.querySelector(".pg-back"));
  assert.ok(panel.textContent.includes("Could not load the words of this language"));
  assert.ok(panel.textContent.includes("Try again"));
});
