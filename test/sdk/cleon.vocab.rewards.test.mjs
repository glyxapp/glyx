// node --test test/sdk/cleon.vocab.rewards.test.mjs
// Vocabulary's rewards, pure (packages/cleon.vocab/rewards.js): a day's XP (an entry from before
// 0.8 counts what it has), the combo (only a word right the first time it is asked), the week
// from the locale's first day, the day's quests (the same all day, only possible ones, the first
// day's own), every badge's rule and progress, badges kept once earned, and the heatmap.
import test from "node:test";
import assert from "node:assert";
import { load, plain, D } from "./cleon.vocab.page.mjs";

function lab() {
  const p = load();
  return { p, R: p.run("VocabRewards"), S: p.run("VocabStudy") };
}

test("Vocabulary rewards: a day's XP from its entry; an entry from before 0.8 counts what it has", () => {
  const { R } = lab();
  // 8 right first time, 2 wrong, 5 new, a session finished: about 130.
  assert.equal(R.dayXP({ n: 10, c: 8, a: 5, k: 0, d: 1 }), 80 + 6 + 25 + 20);
  assert.equal(R.dayXP({ n: 10, c: 8, a: 5, k: 0, d: 1, b: 0, t: 0, p: 0 }), 131, "the new fields at 0 change nothing");
  assert.equal(R.dayXP({}), 0);
  assert.equal(R.dayXP(null), 0);
  assert.equal(R.dayXP(undefined), 0);
  // Everything: 100 + 10 + 15 + 20 + 10 (t) + 20 (p) + 20 (b 10) + 20 (g) + 30 (q).
  assert.equal(R.dayXP({ n: 10, c: 10, a: 2, k: 1, d: 1, t: 5, p: 1, b: 10, g: 2, q: 3 }), 100 + 10 + 15 + 20 + 10 + 20 + 20 + 20 + 30);
  // Caps: typed 20, games 5, quests 3; a combo of 5 is 10, under 5 nothing; c never above n.
  assert.equal(R.dayXP({ t: 50 }), 40);
  assert.equal(R.dayXP({ g: 9 }), 50);
  assert.equal(R.dayXP({ q: 9 }), 30);
  assert.equal(R.dayXP({ b: 5 }), 10);
  assert.equal(R.dayXP({ b: 4 }), 0);
  assert.equal(R.dayXP({ n: 2, c: 5 }), 20);
  assert.equal(R.dayXP({ n: -3, c: "x", a: 1.7 }), 5, "nonsense counts as nothing");
});

test("Vocabulary rewards: the combo grows only on a word right the first time it is asked; Again ends it, Hard keeps it", () => {
  const { R } = lab();
  const good = { g: "good", first: true, requeued: false };
  assert.equal(R.combo(0, good), 1);
  assert.equal(R.combo(4, good), 5);
  assert.equal(R.combo(undefined, good), 1);
  assert.equal(R.combo(4, { ...good, g: "knew" }), 4, "known already: not a combo");
  assert.equal(R.combo(4, { ...good, requeued: true }), 4, "a word asked again");
  assert.equal(R.combo(4, { ...good, first: false }), 4, "a word seen before this session");
  assert.equal(R.combo(4, { ...good, g: "hard" }), 4, "with a hint: held");
  assert.equal(R.combo(9, { ...good, g: "again" }), 0);
});

test("Vocabulary rewards: the week starts on the locale's first day (Monday in Vietnam, Sunday in the US)", () => {
  const { R } = lab();
  // 2026-11-10 is a Tuesday.
  assert.equal(R.isoDay(D), 2);
  assert.equal(R.isoDay(0), 4, "1970-01-01 was a Thursday");
  assert.equal(R.firstDay("vi-VN"), 1);
  assert.equal(R.firstDay("vi"), 1);
  assert.equal(R.firstDay("en-US"), 7);
  assert.equal(R.weekStart(D, "vi-VN"), D - 1);
  assert.equal(R.weekStart(D, "en-US"), D - 2);
  const days = { [D]: { n: 10, c: 8, a: 5, k: 0, d: 1 }, [D - 1]: { n: 4, c: 4 }, [D - 3]: { n: 10, c: 10, d: 1 } };
  const vi = R.week(days, D, "vi-VN");
  assert.equal(vi.start, D - 1);
  assert.deepEqual(plain(vi.days), [40, 131, 0, 0, 0, 0, 0]);
  assert.equal(vi.total, 171);
  assert.equal(vi.last, 120, "Saturday's 120 was last week in Vietnam");
  const us = R.week(days, D, "en-US");
  assert.equal(us.start, D - 2);
  assert.equal(us.total, 171);
  assert.equal(us.last, 120, "and in the US too: Saturday ends the week before");
});

test("Vocabulary rewards: three quests a day, the same all day, only those possible; the first day has its own", () => {
  const { R } = lab();
  const all = { newLeft: true, recallable: true };
  const seen = new Set();
  for (let d = D - 60; d <= D; d++) {
    const q = R.quests(d, "en", all);
    assert.deepEqual(plain(R.quests(d, "en", all)), plain(q), "the same for the same day");
    assert.equal(q.length, 3);
    assert.equal(q[0], "q.session");
    assert.equal(new Set(q).size, 3);
    seen.add(q.join());
    for (const id of q) assert.ok(R.QUESTS[id] && id !== "q.new5" && id !== "q.combo3", id);
    const none = R.quests(d, "en", { newLeft: false, recallable: false });
    assert.ok(!none.includes("q.new3") && !none.includes("q.typed5"), `day ${d}: ${none}`);
  }
  assert.ok(seen.size > 3, "the days differ");
  assert.deepEqual(plain(R.quests(D, "en", { first: true })), ["q.session", "q.new5", "q.combo3"]);
  // Done against the day's entry, and how far along.
  assert.equal(R.questDone("q.right8", { c: 8 }), true);
  assert.equal(R.questDone("q.right8", { c: 7 }), false);
  assert.equal(R.questDone("q.session", { d: 1 }), true);
  assert.equal(R.questDone("q.combo5", {}), false);
  assert.deepEqual(plain(R.questProgress("q.cards20", { n: 34 })), [20, 20]);
  assert.deepEqual(plain(R.questProgress("q.typed5", { t: 2 })), [2, 5]);
  assert.deepEqual(plain(R.questProgress("q.new3", null)), [0, 3]);
  for (const id of Object.keys(R.QUESTS)) assert.ok(R.STR[id]?.en && R.STR[id]?.vi, id);
});

test("Vocabulary rewards: every badge's rule and how far along it is", () => {
  const { R } = lab();
  const zero = { day: D, sessions: 0, best: 0, known: 0, perfect: 0, combo: 0, typed: 0, levelDone: false, comeback: false };
  const need = {
    "first-session": ["sessions", 1], "streak-3": ["best", 3], "streak-7": ["best", 7], "streak-30": ["best", 30], "streak-100": ["best", 100],
    "words-10": ["known", 10], "words-50": ["known", 50], "words-100": ["known", 100], "words-500": ["known", 500], "words-1000": ["known", 1000],
    perfect: ["perfect", 1], "combo-10": ["combo", 10], "combo-25": ["combo", 25], "typed-50": ["typed", 50],
    // The games' (0.9): the best Speed score.
    "speed-20": ["speed", 20], "speed-40": ["speed", 40],
  };
  // 16 from 0.8, three from the games (0.9).
  assert.equal(R.BADGES.length, 19);
  for (const b of R.BADGES) {
    assert.equal(b.earned(zero), false, b.id);
    assert.ok(R.STR[`b.${b.id}`]?.en && R.STR[`b.${b.id}`]?.vi, b.id);
    assert.ok(b.emoji && b.name() && b.hint(), b.id);
    if (need[b.id]) {
      const [field, n] = need[b.id];
      assert.equal(b.earned({ ...zero, [field]: n - 1 }), false, `${b.id} at ${n - 1}`);
      assert.equal(b.earned({ ...zero, [field]: n }), true, `${b.id} at ${n}`);
      assert.deepEqual(plain(b.progress({ ...zero, [field]: Math.floor(n / 2) })), [Math.floor(n / 2), n]);
      assert.deepEqual(plain(b.progress({ ...zero, [field]: n * 3 })), [n, n], "never past what it needs");
    } else {
      const field = { "level-done": "levelDone", "match-perfect": "matchPerfect" }[b.id] || "comeback";
      assert.equal(b.earned({ ...zero, [field]: true }), true, b.id);
      assert.deepEqual(plain(b.progress(zero)), [0, 1]);
    }
  }
  // What Progress calls the count: not the word list's "known" (words marked by hand too).
  assert.equal(R.badge("words-10").hint(), "10 words in long-term memory");
});

test("Vocabulary rewards: what badges are judged on, from trophies and the days kept, whichever says more", () => {
  const { R } = lab();
  const days = {
    [D - 20]: { n: 10, c: 10, d: 1, p: 1, b: 12, t: 4 },
    // Eight days with nothing between: a comeback.
    [D - 11]: { n: 3, c: 3 },
    [D - 2]: { n: 10, c: 9, d: 1, t: 3 },
    [D - 1]: { n: 12, c: 9, d: 1 },
    [D]: { n: 4, c: 4 },
  };
  const srs = { a: [4, D], b: [5, D], c: [6, D - 10], d: [3, D], e: "bad", f: [1, D] };
  const ctx = R.context({ days, srs, trophies: { sessions: 2, typed: 1, combo: 3 }, day: D });
  assert.equal(ctx.sessions, 3, "three days finished a session, trophies say 2");
  assert.equal(ctx.best, 2);
  assert.equal(ctx.known, 3, "boxes 4 and up");
  assert.equal(ctx.perfect, 1);
  assert.equal(ctx.combo, 12);
  assert.equal(ctx.typed, 7);
  assert.equal(ctx.comeback, true);
  assert.equal(ctx.levelDone, false);
  assert.equal(R.comebackIn({ [D - 7]: { d: 1 }, [D]: { d: 1 } }), false, "six days away is not a week");
  assert.equal(R.comebackIn({ [D - 8]: { d: 1 }, [D]: { d: 1 } }), true);
  assert.equal(R.context({}).sessions, 0);
});

test("Vocabulary rewards: badges are only ever added; two windows' trophies merge upward", () => {
  const { R } = lab();
  const zero = { day: D, sessions: 0, best: 0, known: 0, perfect: 0, combo: 0, typed: 0, levelDone: false, comeback: false };
  const kept = R.evaluate({ badges: { "words-1000": D - 100 } }, zero);
  assert.deepEqual(plain(kept), { badges: { "words-1000": D - 100 }, newly: [] }, "a badge never leaves");
  const more = R.evaluate({ badges: { "words-1000": D - 100 } }, { ...zero, sessions: 1, best: 7 });
  assert.deepEqual(plain(more.newly), ["first-session", "streak-3", "streak-7"]);
  assert.equal(more.badges["first-session"], D);
  assert.equal(more.badges["words-1000"], D - 100);
  assert.deepEqual(plain(R.evaluate(null, zero)), { badges: {}, newly: [] });
  const m = R.merge({ sessions: 4, badges: { a: D - 3 }, seen: true, combo: 2 }, { sessions: 6, badges: { a: D - 5, b: D }, typed: 9 });
  assert.equal(m.sessions, 6);
  assert.equal(m.typed, 9);
  assert.equal(m.combo, 2);
  assert.equal(m.seen, true);
  assert.deepEqual(plain(m.badges), { a: D - 5, b: D });
});

test("Vocabulary rewards: the heatmap's twelve weeks from the week's first day, by cards a day", () => {
  const { R } = lab();
  assert.deepEqual([0, 1, 4, 5, 9, 10, 19, 20, 99].map(R.bucket), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
  const days = { [D]: { n: 12, c: 10, d: 1 }, [D - 30]: { n: 3 } };
  const h = R.heat(days, D, 12, "vi-VN");
  assert.equal(h.cells.length, 84);
  assert.equal(R.isoDay(h.start), 1, "a Monday");
  const today = h.cells.find((c) => c.day === D);
  assert.equal(today.bucket, 3);
  assert.equal(today.xp, R.dayXP(days[D]));
  assert.equal(h.cells.find((c) => c.day === D - 30).bucket, 1);
  assert.ok(h.cells.filter((c) => c.day > D).every((c) => c.future && c.bucket === 0), "the rest of this week is to come");
  assert.equal(h.cells.at(-1).day - h.cells[0].day, 83);
  assert.equal(R.isoDay(R.heat(days, D, 12, "en-US").start), 7, "a Sunday");
});
