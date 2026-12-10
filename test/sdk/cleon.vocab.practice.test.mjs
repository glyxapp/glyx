// node --test test/sdk/cleon.vocab.practice.test.mjs
// Vocabulary's varied exercises on the study screen (practice.js, settings.js, main.js hooks), with
// the new defaults (studyPrefs {say: true}): a new word shown first and checked two steps later,
// options picked by digit and committed once, what each answer writes (the same states and order
// as a 0.6 grade), the hint's "hard", known only through a typed answer, Undo, auto-next by
// animationend and its token, the ⋯ menu, no timers, and Classic cards as 0.6 had them.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D, read, DIR, ORDER, SCRIPTS, PARTS } from "./cleon.vocab.page.mjs";

// The varied exercises with the session's first card up (Home is cleon.vocab.home.test.mjs's).
const VARIED = { studyPrefs: { say: true, home: false } };
const study = (names) => (w) => names.includes(w[0]);
const progress = study(["known", "learning", "srs", "days"]);

async function page(opts = {}) {
  const p = load({ study: VARIED, ...opts });
  await p.start(opts.cfg);
  return p;
}
/** The digit that picks the right option of the step shown. */
const rightDigit = (p) => String(p.run("study.ex.opts.indexOf(study.ex.answer)") + 1);
const wrongDigit = (p) => String(p.run("study.ex.opts.findIndex((id) => id !== study.ex.answer)") + 1);
/** Puts word `w` (box `box`, last seen `ago` days ago, marked `mark`) next in the session and enters it. */
function upNext(p, w, box, ago, mark = "learning") {
  p.studyHandles.srs.value = { ...p.studyHandles.srs.value, [w.id]: [box, D - ago] };
  if (mark) p.w.state[mark].value = [...p.w.state[mark].value, w.id];
  p.win.__id = w.id;
  p.run("readKnown(); study.queue.splice(study.i, 0, __id); enter(); paintStudy();");
}
/** Replaces the step's exercise with one of `kind`, as drills.js builds it. */
function force(p, kind) {
  p.win.__kind = kind;
  p.run("study.ex = VocabDrills.make(__kind, cur(), VocabPractice.ctx(cur()), VocabDrills.rng(7)); study.recall = !!VocabDrills.KINDS[__kind].typed; study.focus = study.recall ? 'input' : 'stage'; paintStudy();");
  assert.ok(p.run("study.ex"), `a ${kind} can be built`);
}

test("Vocabulary practice: a new word is shown first and writes nothing; it comes back two steps later as a choice", async () => {
  const p = await page();
  const { run, writes, panel, key } = p;
  const first = run("study.queue[0]");
  assert.equal(run("study.ex.kind"), "intro");
  assert.ok(panel.querySelector(".st-card.dr-intro .st-mn"), "the meaning at once");
  assert.ok(panel.querySelector(".dr-tag").textContent.includes("New word"));
  assert.ok(panel.querySelector(".dr-tip"), "the tip, the first time");
  assert.ok(panel.querySelector(".dr-acts .btn.primary").textContent.includes("Next"));
  writes.length = 0;
  assert.ok(key(" "));
  assert.deepEqual(writes.filter(progress), [], "no mark, box or day");
  assert.equal(run("study.i"), 1);
  assert.equal(run("study.queue[3]"), first, "two steps later");
  assert.equal(run("(study.h.prefs.value.tips & 1)"), 1, "the tip is seen");
  assert.equal(run("study.h.prefs.value.say"), true, "say kept");
  // Two more Intros, then the first word's check: a choice of tier A.
  key(" ");
  key(" ");
  assert.equal(run("cur().id"), first);
  assert.ok(["meaning", "picture", "hear"].includes(run("study.ex.kind")), run("study.ex.kind"));
  assert.equal(panel.querySelectorAll(".dr-opts .dr-opt").length, 4);
  assert.ok(panel.querySelector(".st-live").textContent.includes("4 options"));
  // The right pick, then Enter: the same writes as a 0.6 Got it.
  writes.length = 0;
  assert.ok(key(rightDigit(p)));
  assert.equal(run("study.phase"), "back");
  assert.equal(run("study.result"), "right");
  assert.ok(panel.querySelector(".dr-opt.ok"));
  assert.deepEqual(writes, [], "nothing before the commit");
  assert.ok(key("Enter"));
  assert.deepEqual(writes.splice(0), [
    ["learning", "ops", [{ op: "add", values: [first] }]],
    ["srs", "patch", { [first]: [1, D] }],
    ["days", "update", { [D]: { n: 1, c: 1, a: 1, k: 0, d: 0 } }],
  ]);
  assert.equal(run("study.res[3]"), "ok");
});

test("Vocabulary practice: a wrong pick is Again and comes back; a second press grades nothing; K after a wrong pick does nothing", async () => {
  const p = await page();
  const { run, writes, key, panel } = p;
  key(" ");
  key(" ");
  key(" ");
  const id = run("cur().id");
  const at = run("study.i");
  writes.length = 0;
  assert.ok(key(wrongDigit(p)));
  assert.ok(panel.querySelector(".dr-opt.bad"));
  assert.ok(panel.querySelector(".dr-res.bad").textContent.includes(run("cur().w")));
  // The same digit again, or K: swallowed, nothing graded.
  assert.ok(key(wrongDigit(p)));
  assert.ok(key("k"));
  assert.equal(run("study.phase"), "back");
  assert.deepEqual(writes, []);
  // No "I guessed" after a wrong pick, and no auto-next.
  assert.equal(panel.querySelector(".dr-next.dr-auto"), null);
  assert.ok(key("Enter"));
  assert.deepEqual(writes.splice(0), [
    ["learning", "ops", [{ op: "add", values: [id] }]],
    ["srs", "patch", { [id]: [1, D] }],
    ["days", "update", { [D]: { n: 1, c: 0, a: 1, k: 0, d: 0 } }],
    ["misses", "patch", { [id]: [1, D] }],
  ]);
  assert.equal(run(`study.queue[${at + 1 + run("Q().AGAIN_GAP")}]`), id, "back after AGAIN_GAP");
  assert.equal(run("study.res").at(-1), "bad");
  // An Enter held down after it: the next step's front swallows it.
  assert.ok(key("Enter", undefined, { repeat: true }));
  assert.equal(run("study.phase"), "front");
});

test("Vocabulary practice: pressing 2 twice grades once; L turns a right pick into Again", async () => {
  const p = await page();
  const { run, writes, key, panel } = p;
  key(" ");
  key(" ");
  key(" ");
  const id = run("cur().id");
  writes.length = 0;
  const d = rightDigit(p);
  key(d);
  key(d);
  key(d, undefined, { repeat: true });
  assert.deepEqual(writes, []);
  assert.ok(panel.querySelector(".dr-acts").textContent.includes("Just a guess"));
  assert.ok(key("l"));
  assert.deepEqual(writes.splice(0).map((w) => w.slice(0, 2)), [["learning", "ops"], ["srs", "patch"], ["days", "update"], ["misses", "patch"]]);
  assert.deepEqual(plain(p.studyHandles.days.value[D]), { n: 1, c: 0, a: 1, k: 0, d: 0 });
  assert.ok(run(`study.queue.slice(study.i).includes(${JSON.stringify(id)})`), "asked again");
});

test("Vocabulary practice: a hint makes it hard: a due word at box 3 goes down to 2 and is not known", async () => {
  const p = await page();
  const { run, writes, key, panel } = p;
  const w = run("words.find((x) => x.w === 'apple')");
  upNext(p, w, 3, 7);
  force(p, "tiles");
  assert.ok(panel.querySelector(".dr-slots") && panel.querySelectorAll(".dr-tiles .dr-tile").length === 7);
  // Letters place tiles, never run S, D, U, K or L (one not among the tiles places nothing).
  const free = [..."sdukl"].filter((c) => !run("study.ex.tiles.map((t) => t.t).join('')").includes(c));
  assert.ok(free.length);
  for (const c of free) assert.ok(key(c));
  assert.equal(run("study.ex.placed.length"), 0);
  assert.equal(run("study.phase"), "front");
  assert.deepEqual(p.host.opens, [], "D opened nothing");
  assert.ok(key("a"));
  assert.equal(run("study.ex.placed.length"), 1);
  assert.ok(key("Backspace"));
  assert.equal(run("study.ex.placed.length"), 0);
  // Five hints build it; it checks itself once full.
  for (let i = 0; i < 5; i++) key("?");
  assert.equal(run("study.phase"), "back");
  assert.equal(run("study.result"), "right");
  assert.equal(run("study.pre"), "hard");
  writes.length = 0;
  key("Enter");
  assert.deepEqual(writes.filter(progress), [
    ["srs", "patch", { [w.id]: [2, D] }],
    ["days", "update", { [D]: { n: 1, c: 0, a: 0, k: 0, d: 0 } }],
  ]);
  assert.equal(run(`stateOf(${JSON.stringify(w.id)})`), "learning");
  assert.equal(run("study.res").at(-1), "hard");
});

test("Vocabulary practice: from box 3 a word is asked typed, which alone makes it known; a choice keeps it below", async () => {
  const p = await page();
  const { run, writes, key, panel } = p;
  const w = run("words.find((x) => x.w === 'banana')");
  upNext(p, w, 3, 7);
  const kind = run("study.ex.kind");
  assert.ok(["recall", "clozeType"].includes(kind), kind);
  const input = panel.querySelector(".st-in");
  assert.ok(input && p.doc.activeElement === input);
  assert.equal(input.getAttribute("autocapitalize"), "off");
  assert.ok(panel.querySelector(".dr-tag"), "the kind's chip on the typed front too");
  input.value = "banana";
  key("Enter", input, { isComposing: true });
  assert.equal(run("study.phase"), "front", "not while composing");
  key("Enter", input);
  assert.equal(run("study.result"), "ok");
  writes.length = 0;
  key("Enter");
  assert.deepEqual(writes.filter(progress).slice(0, 3), [
    ["learning", "ops", [{ op: "remove", values: [w.id] }]],
    ["known", "ops", [{ op: "add", values: [w.id] }]],
    ["srs", "patch", { [w.id]: [4, D] }],
  ]);
  // The same from a choice: right, but the box stays at 3 and the word is not known.
  const b = run("words.find((x) => x.w === 'bird')");
  upNext(p, b, 3, 7);
  force(p, "meaning");
  key(rightDigit(p));
  writes.length = 0;
  key("Enter");
  assert.deepEqual(writes.filter(progress), [
    ["srs", "patch", { [b.id]: [3, D] }],
    // t: the typed answer right before it (0.8: the day's typed answers, home.js).
    ["days", "update", { [D]: { n: 2, c: 2, a: 0, k: 1, d: 0, t: 1 } }],
  ]);
  assert.equal(run(`stateOf(${JSON.stringify(b.id)})`), "learning");
});

test("Vocabulary practice: Undo puts the step's box and day back, and asks the same question again", async () => {
  const p = await page({ study: { ...VARIED, days: { [D - 1]: { n: 10, c: 9, a: 2, k: 0, d: 1 } } } });
  const { run, writes, key } = p;
  const w = run("words[30]");
  upNext(p, w, 1, 1);
  const before = plain(run("study.ex"));
  assert.ok(before.opts, "a choice");
  key(rightDigit(p));
  key("Enter");
  writes.length = 0;
  assert.ok(key("u"));
  assert.deepEqual(writes.filter(progress), [
    ["srs", "patch", { [w.id]: [1, D - 1] }],
    // Today's entry is gone again; yesterday's is as it was.
    ["days", "update", { [D - 1]: { n: 10, c: 9, a: 2, k: 0, d: 1 } }],
  ]);
  assert.equal(run("cur().id"), w.id);
  assert.equal(run("study.phase"), "front");
  assert.deepEqual(plain(run("study.ex")), before, "the same exercise and options");
});

test("Vocabulary practice: animationend on the moving Next commits once, and only for its own answer", async () => {
  const p = await page();
  const { run, writes, key, panel } = p;
  key(" ");
  key(" ");
  key(" ");
  key(rightDigit(p));
  const next = panel.querySelector(".dr-next.dr-auto");
  assert.ok(next, "a right answer moves on by itself");
  assert.ok(next.querySelector(".dr-fill"));
  assert.match(next.style["--dr-delay"], /^-?\d+ms$/);
  writes.length = 0;
  next.dispatch("animationend");
  assert.equal(writes.filter(progress).length, 3, "graded once");
  assert.equal(run("study.i"), 4);
  // The old button's end again (a stale token): nothing more.
  next.dispatch("animationend");
  assert.equal(writes.filter(progress).length, 3);
  // A key other than Enter stops it; the pointer on Next too.
  key(rightDigit(p));
  assert.ok(panel.querySelector(".dr-next.dr-auto"));
  key("Shift");
  assert.ok(panel.querySelector(".dr-next.dr-auto"), "a modifier alone does not");
  key("s");
  assert.equal(panel.querySelector(".dr-next.dr-auto"), null);
  assert.equal(run("study.autoOff"), run("study.ans"));
  run("paintStudy()");
  assert.equal(panel.querySelector(".dr-next.dr-auto"), null, "a redraw keeps it stopped");
});

test("Vocabulary practice: the ⋯ menu switches Classic cards, sounds and listening, keeping the rest of studyPrefs", async () => {
  const p = await page();
  const { run, key, panel, writes } = p;
  const dots = panel.querySelector(".dr-dots");
  assert.ok(dots && dots.getAttribute("aria-keyshortcuts") === ",");
  assert.ok(key(","));
  const menu = panel.querySelector(".dr-menu");
  assert.ok(menu && menu.getAttribute("role") === "menu");
  // Varied, Classic, Listening, Sounds, Next by itself, Calm effects, the daily goal (a segmented line), Home first (off here), single-key shortcuts (on).
  assert.deepEqual(menu.querySelectorAll(".dr-mi").map((b) => b.getAttribute("aria-checked")), ["true", "false", "false", "false", "true", "false", null, "false", "true"]);
  // No voice here: Listening is off and says why.
  assert.equal(menu.querySelector("[data-mi=listen]").getAttribute("aria-disabled"), "true");
  assert.ok(menu.textContent.includes("No English voice on this computer"));
  // ↓ Enter: Classic cards; the step on its front is a 0.6 card at once.
  writes.length = 0;
  key("ArrowDown");
  assert.ok(key("Enter"));
  assert.deepEqual(plain(p.studyHandles.studyPrefs.value), { say: true, home: false, mix: "classic" });
  assert.equal(run("study.ex.classic"), true);
  assert.ok(panel.querySelector(".dr-menu"), "a redraw keeps it open");
  // Sounds: on (nothing plays here, WebAudio is not in the VM), then off.
  run("study.menu.at = 3");
  key(" ");
  assert.deepEqual(plain(p.studyHandles.studyPrefs.value), { say: true, home: false, mix: "classic", sfx: true });
  // A voice: Listening can be turned off.
  run("VocabSpeech.voiceFor = () => ({ name: 'x' })");
  run("study.menu.at = 2; paintStudy()");
  key("Enter");
  assert.deepEqual(plain(p.studyHandles.studyPrefs.value), { say: true, home: false, mix: "classic", sfx: true, listen: false });
  // Esc closes it and gives the focus back to ⋯; "," opens and closes.
  assert.ok(key("Escape"));
  assert.equal(panel.querySelector(".dr-menu"), null);
  assert.equal(p.doc.activeElement, panel.querySelector(".dr-dots"));
  assert.equal(p.host.opens.length, 0, "Esc did not leave for the word list");
  key(",");
  key(",");
  assert.equal(panel.querySelector(".dr-menu"), null);
  // A click outside closes it.
  key(",");
  for (const cb of p.doc.listeners.click || []) cb({ target: panel.querySelector(".st-bar") });
  assert.equal(panel.querySelector(".dr-menu"), null);
});

test("Vocabulary practice: Classic cards are the 0.6 screen", async () => {
  const p = await page({ study: { studyPrefs: { say: true, mix: "classic", home: false } } });
  const { run, panel, key, writes } = p;
  assert.equal(run("study.ex.kind"), "card");
  assert.ok(panel.querySelector(".st-card.front"));
  assert.equal(panel.querySelector(".dr-opts"), null);
  assert.equal(panel.querySelector(".dr-tag"), null);
  const first = run("study.queue[0]");
  assert.ok(!panel.textContent.includes("null"), "no picture: nothing in its place");
  key(" ");
  assert.ok(!panel.textContent.includes("null"));
  writes.length = 0;
  key("k");
  assert.deepEqual(writes.filter(progress).map((w) => w.slice(0, 2)), [["learning", "ops"], ["srs", "patch"], ["days", "update"]]);
  assert.deepEqual(writes.find((w) => w[0] === "srs")[2], { [first]: [1, D] });
});

test("Vocabulary practice: a whole varied session sets no timer and ends", async () => {
  const p = await page({ width: "full", height: "tall" });
  const { run, key, panel, timers } = p;
  for (let guard = 0; guard < 40 && run("study.phase") !== "done"; guard++) {
    const kind = run("study.ex.kind");
    if (run("study.phase") === "back") key("Enter");
    else if (kind === "intro") key(" ");
    else if (run("!!study.ex.opts")) key(rightDigit(p));
    else if (kind === "tiles") for (let i = 0; i < run("study.ex.slots"); i++) key("?");
    else if (run("study.recall")) {
      const input = panel.querySelector(".st-in");
      input.value = run("cur().w");
      key("Enter", input);
    } else key(" ");
    if (guard === 4) assert.ok(panel.querySelector(".dr-steps"), "the step pills, full width");
    // A missing part is left out, never written "null" (native append writes it).
    assert.ok(!panel.textContent.includes("null"), `step ${guard}: ${panel.textContent.slice(0, 120)}`);
  }
  assert.equal(run("study.phase"), "done");
  assert.ok(panel.querySelector(".st-done") && !panel.textContent.includes("null"), "the summary");
  assert.deepEqual(timers, []);
  assert.equal(run("study.queue.length"), 10, "five words, each shown and checked");
  assert.equal(p.studyHandles.days.value[D].d, 1);
  // The side column lists this step's keys.
  run("startSession('learn', 1); paintStudy()");
  assert.ok(panel.querySelector(".st-keys").textContent.includes("Next"));
});

test("Vocabulary practice: the new files load after study.js, in their order, sfx.js in every frame; vocab.css after the page's styles, the screen's before it", () => {
  const html = read(DIR + "index.html");
  const at = (f) => ORDER.indexOf(f);
  assert.ok(at("study.js") > 0 && at("study.js") < at("drills.js") && at("drills.js") < at("settings.js") && at("settings.js") < at("practice.js"));
  // sfx.js marks the page out of sight and stops speech then, in a card too: before main.js.
  assert.ok(SCRIPTS.indexOf("sfx.js") >= 0 && SCRIPTS.indexOf("sfx.js") < SCRIPTS.indexOf("main.js"));
  assert.ok(html.indexOf("</style>") < html.indexOf('<link rel="stylesheet" href="vocab.css">'));
  // The screen's styles are added first of its files, and put before vocab.css (main.js loadPart).
  assert.equal(PARTS.screen[0], "screen.css");
  assert.ok(read(DIR + "main.js").includes(`document.querySelector('link[href="vocab.css"]')`));
  const m = JSON.parse(read(DIR + "manifest.json"));
  // 0.7 or later (each package bumps it).
  assert.ok(m.version.split(".").map(Number)[1] >= 7, m.version);
  // No timers in the new files at all.
  for (const f of ["drills.js", "sfx.js", "settings.js", "practice.js"]) assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(read(DIR + f).replace(/\/\/.*$/gm, "")), f);
});

/** The keys the side column lists, as their kbd labels. */
const sideKeys = (p) => p.panel.querySelectorAll(".st-keys dt").map((d) => d.textContent);

test("Vocabulary practice: a dictation takes a word that sounds the same, and Ctrl+Space plays it again from the answer box", async () => {
  const p = await page();
  const { run, key, panel, writes } = p;
  run("VocabSpeech.voiceFor = () => ({ name: 'x' }); VocabSpeech.speak = () => ((window.__said = (window.__said || 0) + 1), true)");
  const sun = run("words.find((x) => x.id === 'sun/n')");
  upNext(p, sun, 3, 7);
  force(p, "dictation");
  const input = panel.querySelector(".st-in");
  assert.ok(input && p.doc.activeElement === input);
  assert.ok(input.placeholder.includes("Ctrl+Space"), input.placeholder);
  const said = run("window.__said || 0");
  assert.ok(key(" ", input, { ctrlKey: true, code: "Space" }), "Ctrl+Space is used");
  assert.equal(run("window.__said"), said + 1);
  assert.equal(run("study.phase"), "front");
  // Not on another typed step: the chord is left alone.
  input.value = "son";
  key("Enter", input);
  assert.equal(run("study.result"), "ok", "son is what was heard");
  writes.length = 0;
  key("Enter");
  assert.deepEqual(writes.filter(progress).find((w) => w[0] === "srs"), ["srs", "patch", { [sun.id]: [4, D] }]);
  // A recall of sun does not take son: the meaning was asked, not the sound.
  upNext(p, sun, 3, 7);
  force(p, "recall");
  assert.ok(!key(" ", panel.querySelector(".st-in"), { ctrlKey: true, code: "Space" }), "Ctrl+Space does nothing on a recall");
  panel.querySelector(".st-in").value = "son";
  key("Enter", panel.querySelector(".st-in"));
  assert.equal(run("study.result"), "wrong");
});

test("Vocabulary practice: the side lists only the keys that act on the step; the done screen none", async () => {
  const p = await page({ width: "full", height: "tall" });
  const { run, key } = p;
  const apple = run("words.find((x) => x.id === 'apple/n')");
  upNext(p, apple, 2, 7);
  force(p, "tiles");
  let ks = sideKeys(p);
  assert.ok(ks.includes("A–Z") && !ks.includes("U") && !ks.includes("↵"), ks.join(" "));
  force(p, "cloze");
  ks = sideKeys(p);
  assert.ok(ks.includes("1–4") && ks.includes("U") && !ks.includes("S") && !ks.includes("D"), ks.join(" "));
  force(p, "meaning");
  ks = sideKeys(p);
  assert.ok(ks.includes("S") && ks.includes("D"), ks.join(" "));
  key(rightDigit(p));
  ks = sideKeys(p);
  assert.ok(ks.includes("↵") && ks.includes("L") && ks.includes("S"), `back: ${ks.join(" ")}`);
  run("study.phase = 'done'; study.ex = null; paintStudy()");
  assert.equal(p.panel.querySelector(".st-keys"), null);
});

test("Vocabulary practice: a wrong build shows what was placed under each wrong slot; the next slot to fill is marked", async () => {
  const p = await page();
  const { run, panel } = p;
  const apple = run("words.find((x) => x.id === 'apple/n')");
  upNext(p, apple, 2, 7);
  force(p, "tiles");
  const slots = panel.querySelectorAll(".dr-slot");
  assert.ok(slots[0].classList.contains("now") && !slots[1].classList.contains("now"));
  run(`(() => {
    const ex = study.ex;
    const used = [];
    for (const c of "elppa") { const k = ex.tiles.findIndex((t, j) => t.t === c && !used.includes(j)); used.push(k); }
    ex.placed = used;
    VocabPractice.answer(used.map((k) => ex.tiles[k].t));
  })()`);
  assert.equal(run("study.result"), "wrong");
  const back = panel.querySelectorAll(".dr-slot");
  assert.deepEqual(back.map((s) => s.querySelector(".dr-st").textContent), ["a", "p", "p", "l", "e"], "the word");
  assert.deepEqual(back.map((s) => s.querySelector(".dr-was")?.textContent ?? ""), ["e", "l", "", "p", "a"], "what was placed, where wrong");
  assert.ok(back[2].classList.contains("ok") && back[0].classList.contains("bad"));
});

test("Vocabulary practice: a wrong pick names the word only; the typed front asks once and its back keeps the chip", async () => {
  const p = await page();
  const { run, key, panel } = p;
  const bird = run("words.find((x) => x.id === 'bird/n')");
  upNext(p, bird, 1, 3);
  force(p, "meaning");
  key(wrongDigit(p));
  const res = panel.querySelector(".dr-res");
  assert.equal(res.textContent, "✗ It is bird");
  const m = run("S.meaning(cur().m, cfg).text");
  assert.equal(res.title, `bird: ${m}`, "the meaning in its title");
  assert.equal(panel.querySelector(".st-live").textContent, `✗ It is bird: ${m}`, "and in the live line");
  const banana = run("words.find((x) => x.id === 'banana/n')");
  upNext(p, banana, 3, 7);
  force(p, "recall");
  assert.ok(panel.querySelector(".dr-tag"), "the chip says what to do");
  assert.equal(panel.querySelector(".st-ask"), null, "and the question is not asked again");
  const input = panel.querySelector(".st-in");
  input.value = "banana";
  key("Enter", input);
  assert.ok(panel.querySelector(".st-card.back .dr-tag"), "the back keeps the chip");
});

test("Vocabulary practice: the end of a session plays its sound once", async () => {
  const p = await page();
  const { run, key, panel } = p;
  run("VocabSfx.play = (n) => ((window.__sfx = (window.__sfx || []).concat(n)), true)");
  for (let guard = 0; guard < 40 && run("study.phase") !== "done"; guard++) {
    const kind = run("study.ex.kind");
    if (run("study.phase") === "back") key("Enter");
    else if (kind === "intro") key(" ");
    else if (run("!!study.ex.opts")) key(rightDigit(p));
    else if (kind === "tiles") for (let i = 0; i < run("study.ex.slots"); i++) key("?");
    else if (run("study.recall")) {
      const input = panel.querySelector(".st-in");
      input.value = run("cur().w");
      key("Enter", input);
    } else key(" ");
  }
  assert.equal(run("study.phase"), "done");
  assert.deepEqual(run("window.__sfx").filter((n) => n === "done"), ["done"]);
});
