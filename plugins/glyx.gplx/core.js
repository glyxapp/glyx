// Driving theory (Ôn thi GPLX): the questions, the licences and their tests, and what has been
// learnt, without a page. Loaded after data.js (GPLX_DATA) and before screen.js and main.js; the
// only global is Gplx.
//
// The questions are the 600 of the Cục Cảnh sát giao thông (2025). A licence's test draws from
// all 600, or for A1, A and B1 from 250 or 300 of them (letter 2262/CSGT-P5, Phụ lục I and II),
// so many per chapter, and exactly one of the licence's critical questions ("điểm liệt"): a wrong
// answer to it fails the test whatever the score. The minutes and the pass mark are those of
// Thông tư 12/2025/TT-BCA (Phụ lục II, III, IV mục A).
//
// What has been learnt is the state "answers", a map of question number to
// { ok: the last answer was right, c: times right, w: times wrong }.
const Gplx = (() => {
  "use strict";
  const D = GPLX_DATA;
  const ALL = Array.from({ length: 600 }, (_, i) => i + 1);
  const CRITICAL = new Set(D.critical);

  // Chapters of a test, as letter 2262 counts them: I, II, III, IV, V, VI; motorcycles take one
  // from III or IV together. Besides these, one critical question.
  const MOTO = [[[1], 8], [[2], 1], [[3, 4], 1], [[5], 8], [[6], 6]];
  const mix = (i, iii, iv, v, vi) => [[[1], i], [[2], 1], [[3], iii], [[4], iv], [[5], v], [[6], vi]];
  // `tag` and `short` for the licence's tile, `icon` one of view.js's; `what` said in full.
  const CLASSES = [
    { id: "A1", tag: "A1", icon: "moto", short: { vi: "Xe máy ≤ 125 cm³", en: "Up to 125 cc" }, name: "A1", pool: "A", n: 25, min: 19, pass: 21, mix: MOTO, what: { vi: "Mô tô hai bánh đến 125 cm³ hoặc 11 kW", en: "Motorcycles up to 125 cc or 11 kW" } },
    { id: "A", tag: "A", icon: "moto", short: { vi: "Mô tô > 125 cm³", en: "Over 125 cc" }, name: "A", pool: "A", n: 25, min: 19, pass: 23, mix: MOTO, what: { vi: "Mô tô hai bánh trên 125 cm³ hoặc 11 kW", en: "Motorcycles over 125 cc or 11 kW" } },
    { id: "B1", tag: "B1", icon: "trike", short: { vi: "Mô tô 3 bánh", en: "Three-wheelers" }, name: "B1", pool: "B1", n: 25, min: 19, pass: 23, mix: MOTO, what: { vi: "Mô tô ba bánh", en: "Three-wheeled motorcycles" } },
    { id: "B", tag: "B", icon: "car", short: { vi: "Ô tô ≤ 8 chỗ", en: "Cars, vans" }, name: "B", pool: null, n: 30, min: 20, pass: 27, mix: mix(8, 1, 1, 9, 9), what: { vi: "Ô tô đến 8 chỗ, xe tải đến 3,5 tấn", en: "Cars up to 8 seats, trucks up to 3.5 t" } },
    { id: "C1", tag: "C1", icon: "truck", short: { vi: "Tải 3,5–7,5 t", en: "Trucks to 7.5 t" }, name: "C1", pool: null, n: 35, min: 22, pass: 32, mix: mix(10, 2, 1, 10, 10), what: { vi: "Xe tải 3,5 đến 7,5 tấn", en: "Trucks of 3.5 to 7.5 t" } },
    { id: "C", tag: "C", icon: "lorry", short: { vi: "Tải > 7,5 t", en: "Trucks over 7.5 t" }, name: "C", pool: null, n: 40, min: 24, pass: 36, mix: mix(10, 2, 1, 14, 11), what: { vi: "Xe tải trên 7,5 tấn", en: "Trucks over 7.5 t" } },
    { id: "D", tag: "D", icon: "bus", short: { vi: "Xe khách", en: "Buses" }, name: "D1, D2, D", pool: null, n: 45, min: 26, pass: 41, mix: mix(10, 2, 1, 16, 14), what: { vi: "Xe chở người trên 8 chỗ", en: "Passenger vehicles over 8 seats" } },
    // Letter 2262 gives these the test of D; Thông tư 12 gives them its minutes and pass mark too.
    { id: "E", tag: "E", icon: "trailer", short: { vi: "Kéo rơ moóc", en: "With a trailer" }, name: "BE, C1E, CE, D1E, D2E, DE", pool: null, n: 45, min: 26, pass: 41, mix: mix(10, 2, 1, 16, 14), what: { vi: "Kéo rơ moóc trên 750 kg", en: "Towing a trailer over 750 kg" } },
  ];
  /** The licences in two rows, as the tiles show them. */
  const GROUPS = [["moto", ["A1", "A", "B1"]], ["cars", ["B", "C1", "C", "D", "E"]]];
  const BY_ID = Object.fromEntries(CLASSES.map((c) => [c.id, c]));
  for (const c of CLASSES) {
    const [pool, crit] = c.pool ? D.pools[c.pool] : [ALL, D.critical];
    c.qs = pool.slice();
    c.critical = new Set(crit);
    c.inPool = new Set(pool);
    if (c.mix.reduce((s, [, k]) => s + k, 1) !== c.n) throw new Error(`class ${c.id}: the mix does not add to ${c.n}`);
  }
  const cls = (id) => BY_ID[id] || BY_ID.B;

  const chapterOf = (n) => D.chapters.findIndex(([, a, b]) => n >= a && n <= b) + 1;
  /** Question n: { n, text, choices, right (1-based), img: { src, w, h } | null, chapter }. */
  function question(n) {
    const q = D.q[n - 1];
    if (!q) return null;
    return { n, text: q[0], choices: q[1], right: q[2], img: q[3] ? { src: `img/${String(n).padStart(3, "0")}.webp`, w: q[3][0], h: q[3][1] } : null, chapter: chapterOf(n) };
  }
  const chapters = () => D.chapters.map(([title, a, b], i) => ({ i: i + 1, title, from: a, to: b }));
  const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

  /** Whether question n is critical for licence c (A1, A and B1 have their own 20 and 30 of the 60). */
  const isCritical = (c, n) => c.critical.has(n);

  // --- sets to study ---------------------------------------------------------------------------

  /** The question numbers of a set, within the licence's questions: chapter 1-6, or a name. */
  function set(c, name, answers = {}, marked = []) {
    const qs = c.qs;
    if (/^ch[1-6]$/.test(name)) {
      const ch = D.chapters[Number(name[2]) - 1];
      return qs.filter((n) => n >= ch[1] && n <= ch[2]);
    }
    switch (name) {
      case "critical": return qs.filter((n) => c.critical.has(n));
      case "wrong": return qs.filter((n) => answers[n] && answers[n].ok === false);
      case "new": return qs.filter((n) => !answers[n]);
      case "marked": { const m = new Set(marked.map(Number)); return qs.filter((n) => m.has(n)); }
      case "pictures": return qs.filter((n) => D.q[n - 1][3]);
      default: return qs.slice();
    }
  }

  /** How a set stands: { total, done, right, wrong }. */
  function tally(qs, answers = {}) {
    let done = 0, right = 0;
    for (const n of qs) {
      const a = answers[n];
      if (!a) continue;
      done++;
      if (a.ok) right++;
    }
    return { total: qs.length, done, right, wrong: done - right };
  }

  /** The entry of `answers` after answering question n. */
  function answered(prev, ok) {
    const p = prev || {};
    return { ok: !!ok, c: (p.c || 0) + (ok ? 1 : 0), w: (p.w || 0) + (ok ? 0 : 1) };
  }

  // --- tests -----------------------------------------------------------------------------------

  /** `k` of `list` at random (all of them when it has fewer), by `rand` (0..1). */
  function pick(list, k, rand) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, k);
  }

  /**
   * A test for licence c, as the Cục's software makes one: so many questions of each chapter
   * from the licence's own, none of them critical, and one critical question; in the order of
   * the book.
   */
  function makeTest(c, rand = Math.random) {
    const plain = c.qs.filter((n) => !c.critical.has(n));
    const out = pick([...c.critical], 1, rand);
    for (const [chs, k] of c.mix) {
      const from = plain.filter((n) => chs.includes(chapterOf(n)));
      out.push(...pick(from, k, rand));
    }
    return out.sort((a, b) => a - b);
  }

  /**
   * How a test went: { right, total, criticalOk, pass, wrong: [n] }. A question not answered is
   * wrong; a wrong critical one fails it whatever the score.
   */
  function grade(c, qs, picks) {
    let right = 0, criticalOk = true;
    const wrong = [];
    for (const n of qs) {
      const ok = picks[n] === D.q[n - 1][2];
      if (ok) right++;
      else {
        wrong.push(n);
        if (c.critical.has(n)) criticalOk = false;
      }
    }
    return { right, total: qs.length, criticalOk, pass: criticalOk && right >= c.pass, wrong };
  }

  // --- the card's question ---------------------------------------------------------------------

  /**
   * A question for the card: one answered wrong last time half the time, else one not done yet,
   * else any; never `not` (the one shown).
   */
  function next(c, answers = {}, not = 0, rand = Math.random) {
    const qs = c.qs.filter((n) => n !== not);
    const wrong = qs.filter((n) => answers[n] && answers[n].ok === false);
    const fresh = qs.filter((n) => !answers[n]);
    const from = wrong.length && (rand() < 0.5 || !fresh.length) ? wrong : fresh.length ? fresh : qs;
    return from[Math.floor(rand() * from.length)];
  }

  // --- search ----------------------------------------------------------------------------------

  const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
  let folded = null;
  /**
   * The licence's questions that hold every word typed, with or without the marks of Vietnamese
   * ("xe uu tien" finds "xe ưu tiên"), in the question or a choice; a number alone is that question.
   */
  function search(c, text) {
    const t = String(text || "").trim();
    if (!t) return [];
    if (/^\d{1,3}$/.test(t)) return c.inPool.has(Number(t)) ? [Number(t)] : [];
    folded ||= D.q.map((q) => fold(`${q[0]} ${q[1].join(" ")}`));
    const words = fold(t).split(/\s+/).filter(Boolean);
    return c.qs.filter((n) => words.every((w) => folded[n - 1].includes(w)));
  }

  return { CLASSES, GROUPS, cls, question, chapters, chapterOf, ROMAN, CRITICAL, isCritical, set, tally, answered, makeTest, grade, next, search, pick };
})();
