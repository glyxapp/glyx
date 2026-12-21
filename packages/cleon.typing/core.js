// Typing practice's rules, with no page: how a typed word stands against the one asked for
// (Vietnamese included, whatever the input method does on the way), what a test scores, the
// words a test is made of, the letters typed wrong most, the days practised.
// Loaded after words.js; the only global is Typing.
const Typing = (() => {
  "use strict";

  /** Lengths a test may have, in seconds; languages and texts. */
  const SECS = [15, 30, 60, 120];
  const LANGS = ["vi", "en"];
  const KINDS = ["words", "lines"];
  /** Tests kept in "results"; the bests, days and letters are kept apart, so they outlast it. */
  const KEEP = 500;

  // The five tone marks of Vietnamese, as NFD has them: grave, acute, tilde, hook above, dot below.
  const TONES = /[̣̀́̃̉]/g;
  const nfc = (s) => String(s ?? "").normalize("NFC");
  const chars = (s) => Array.from(nfc(s));

  /**
   * A word with its tone taken off its vowel and put at the end: "hoà" and "hòa", "thuỷ" and
   * "thủy" give the same, as input methods differ in which vowel they mark.
   */
  function toneKey(word) {
    const d = nfc(word).normalize("NFD");
    const tones = d.match(TONES);
    return `${d.replace(TONES, "").normalize("NFC")}|${tones ? tones.join("") : ""}`;
  }

  /** Whether what was typed is the word asked for. */
  function same(typed, target) {
    const a = nfc(typed), b = nfc(target);
    return a === b || (a.length > 0 && toneKey(a) === toneKey(b));
  }

  /** A letter as its bare letter and the marks on it: "ế" is ["e", circumflex + acute], "đ" is ["d", stroke]. */
  function parts(ch) {
    const d = ch.normalize("NFD");
    const marks = new Set(d.match(/\p{M}/gu) || []);
    let bare = d.replace(/\p{M}/gu, "");
    if (bare === "đ" || bare === "Đ") {
      bare = bare === "đ" ? "d" : "D";
      marks.add("-");
    }
    return [bare, marks];
  }

  /**
   * Whether `typed` is `want` on its way: the same letter with some of its marks still to come
   * ("a" or "â" for "ấ", "d" for "đ"). Telex and VNI type a letter first and mark it after, so
   * while a word is being typed this is not a mistake yet.
   */
  function onTheWay(typed, want) {
    if (typed === want) return false;
    const [a, am] = parts(typed), [b, bm] = parts(want);
    return a === b && [...am].every((m) => bm.has(m));
  }

  /**
   * How each letter of `target` stands: "ok", "bad", and while the word is still being typed
   * "part" (on its way) or "todo"; once handed in (`final`), "miss" for a letter not typed.
   * `extra`: the letters typed past its end.
   */
  function marks(typed, target, final = false) {
    const t = chars(typed), g = chars(target);
    if (same(typed, target)) return { chars: g.map(() => "ok"), extra: [] };
    return {
      chars: g.map((ch, i) => {
        if (i >= t.length) return final ? "miss" : "todo";
        if (t[i] === ch) return "ok";
        return !final && onTheWay(t[i], ch) ? "part" : "bad";
      }),
      extra: t.slice(g.length),
    };
  }

  /** A word handed in: whether it is right, and its letters right and wrong (missing and extra are wrong). */
  function score(typed, target) {
    const m = marks(typed, target, true);
    const ok = m.chars.filter((c) => c === "ok").length;
    return { right: !m.extra.length && ok === m.chars.length, ok, bad: m.chars.length - ok + m.extra.length };
  }

  /** Words a minute, a word being five characters, as typing tests count them. */
  const perMinute = (n, ms) => (ms > 0 ? (n / 5) * (60000 / ms) : 0);

  /**
   * What a test scores. `words`: [typed, target] of each word handed in (a space ends a word);
   * `tail`: the word being typed when the time ran out; `ms`: how long it ran.
   *   wpm: the characters of the right words and the spaces after them; of the tail, what is
   *     typed, while all of it is right. A wrong word counts for nothing.
   *   raw: everything typed, right or wrong.
   *   acc: letters right out of letters typed or missed, in percent to one decimal.
   */
  function result(words, tail, ms) {
    let n = 0, raw = 0, ok = 0, bad = 0, right = 0;
    for (const [typed, target] of words) {
      const s = score(typed, target);
      ok += s.ok;
      bad += s.bad;
      raw += chars(typed).length + 1;
      if (s.right) {
        right++;
        n += chars(target).length + 1;
      }
    }
    if (tail && nfc(tail[0])) {
      const t = chars(tail[0]);
      raw += t.length;
      const m = marks(tail[0], tail[1], false);
      if (!m.extra.length && m.chars.slice(0, t.length).every((c) => c === "ok")) {
        n += t.length;
        ok += t.length;
      }
    }
    return {
      wpm: Math.round(perMinute(n, ms)),
      raw: Math.round(perMinute(raw, ms)),
      acc: ok + bad ? Math.round((ok / (ok + bad)) * 1000) / 10 : 0,
      ok, bad, right, words: words.length,
    };
  }

  // --- the letters -------------------------------------------------------------------------------

  /**
   * The letter a character is practised as: lower case, its tone off, its own mark kept (â, ơ,
   * đ are letters of the alphabet; á is a with a tone). null for what is no letter.
   */
  function keyOf(ch) {
    const k = ch.normalize("NFD").replace(TONES, "").normalize("NFC").toLowerCase();
    return /^\p{L}$/u.test(k) ? k : null;
  }

  /** Adds a handed-in word's letters to `into`: { letter: [right, wrong] }. */
  function keyTally(typed, target, into = {}) {
    const m = marks(typed, target, true);
    chars(target).forEach((ch, i) => {
      const k = keyOf(ch);
      if (!k) return;
      const e = (into[k] ||= [0, 0]);
      e[m.chars[i] === "ok" ? 0 : 1]++;
    });
    return into;
  }

  /**
   * The patch that adds a test's letters ({ letter: [right, wrong] }) to those kept
   * ({ letter: { ok, bad } }). A letter typed more than 400 times is halved first, so that
   * mistakes made long ago fade.
   */
  function keysPatch(kept, add) {
    const patch = {};
    for (const [k, [ok, bad]] of Object.entries(add)) {
      let e = kept?.[k] || { ok: 0, bad: 0 };
      if (e.ok + e.bad > 400) e = { ok: Math.round(e.ok / 2), bad: Math.round(e.bad / 2) };
      patch[k] = { ok: e.ok + ok, bad: e.bad + bad };
    }
    return patch;
  }

  /**
   * The letters typed wrong most: typed 20 times or more, wrong 5% of the time or more, worst
   * first, at most `n`. Each { key, ok, bad, rate } (rate 0..1).
   */
  function weakKeys(kept, n = 6) {
    return Object.entries(kept || {})
      .map(([key, e]) => ({ key, ok: e?.ok || 0, bad: e?.bad || 0 }))
      .filter((e) => e.ok + e.bad >= 20)
      .map((e) => Object.assign(e, { rate: e.bad / (e.ok + e.bad) }))
      .filter((e) => e.rate >= 0.05)
      .sort((a, b) => b.rate - a.rate || b.bad - a.bad || a.key.localeCompare(b.key))
      .slice(0, n);
  }

  // --- the words of a test -----------------------------------------------------------------------

  /** A random source from a seed (mulberry32), for tests; Math.random without one. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffled(list, rand) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /**
   * The words of a test, as many as asked for: `take(n)` gives the next n or a few more.
   *   "words": drawn at random, never the same twice running. With `weak` (letters), six draws
   *     in ten come from the words that hold one of them, when there are enough such words.
   *   "lines": the proverbs in a shuffled order, each one's words in theirs; all of them go by
   *     before one comes again.
   */
  function stream({ lang = "en", kind = "words", rand = Math.random, weak = [] } = {}) {
    const lists = TYPING_WORDS[lang] || TYPING_WORDS.en;
    const pool = lists.words;
    const heavy = weak.length ? pool.filter((w) => chars(w).some((ch) => weak.includes(keyOf(ch)))) : [];
    let last = null, queue = [];
    const word = () => {
      for (;;) {
        const from = heavy.length >= 8 && rand() < 0.6 ? heavy : pool;
        const w = from[Math.floor(rand() * from.length)];
        if (w !== last) return (last = w);
      }
    };
    const line = () => {
      if (!queue.length) {
        queue = shuffled(lists.lines, rand);
        // The line that ended the last round does not open this one.
        if (queue.length > 1 && queue[queue.length - 1] === last) queue.unshift(queue.pop());
      }
      return (last = queue.pop()).split(" ");
    };
    return {
      take(n) {
        const out = [];
        while (out.length < n) {
          if (kind === "lines") out.push(...line());
          else out.push(word());
        }
        return out;
      },
    };
  }

  // --- what is kept ------------------------------------------------------------------------------

  /** The test's kind as one key: "vi-words-60". */
  const modeKey = (p) => `${p.lang}-${p.kind}-${p.secs}`;

  /** The options as kept, made whole: a language by the user's when none was picked yet. */
  function prefsOf(value, locale = "en") {
    const v = value || {};
    return {
      lang: LANGS.includes(v.lang) ? v.lang : /^vi\b/i.test(locale) ? "vi" : "en",
      kind: KINDS.includes(v.kind) ? v.kind : "words",
      secs: SECS.includes(v.secs) ? v.secs : 60,
      weak: v.weak === true,
    };
  }

  /** The kind of test the card speaks of: that of the last test kept, else the one picked. */
  function lastMode(results, p) {
    const r = results?.[0];
    return r && LANGS.includes(r.lang) && KINDS.includes(r.kind) && SECS.includes(r.secs) ? { lang: r.lang, kind: r.kind, secs: r.secs } : { lang: p.lang, kind: p.kind, secs: p.secs };
  }

  /** The day of an instant in a time zone, "YYYY-MM-DD". */
  function dayOf(ms, timeZone) {
    const at = new Date(ms);
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}-${p.day}`;
    } catch {
      return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
    }
  }
  const dayBefore = (day) => {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };

  /**
   * Days in a row with a test, counted back from `today`. A day not practised yet does not end
   * it: until midnight the run that reached yesterday still stands.
   */
  function streak(days, today) {
    let d = days?.[today] ? today : dayBefore(today), n = 0;
    while (days?.[d]) {
      n++;
      d = dayBefore(d);
    }
    return n;
  }

  /**
   * What a finished test writes, from what is kept now. `res`: result(); `p`: its options; `at`:
   * when it ended (ms); `id`: the record's. Gives the record, the tests past KEEP to drop, the
   * day's entry, and `best`: the bests' entry when this is the fastest of its kind, else null
   * (`prev`: the speed it beat, null for the first of its kind), and `mine`: this computer's
   * best of its kind when it beat it (`kept.mine`, each computer's own), else null. `by`: the
   * computer it was typed on, kept with the record and a best (docs/profiles.md §6.4). A test
   * with no right word (wpm 0) is not kept: `rec` is null.
   */
  function entry(res, p, at, id, kept = {}, by = "") {
    if (!(res.wpm > 0)) return { rec: null, drop: [], day: null, dayKey: null, best: null, prev: null, mine: null };
    const rec = { id, at, wpm: res.wpm, raw: res.raw, acc: res.acc, secs: p.secs, lang: p.lang, kind: p.kind, ok: res.ok, bad: res.bad, ...(by ? { by } : {}) };
    const dayKey = dayOf(at, kept.timeZone);
    const d = kept.days?.[dayKey] || { n: 0, secs: 0, best: 0 };
    const was = kept.bests?.[modeKey(p)] || null;
    const wasMine = kept.mine?.[modeKey(p)] || null;
    return {
      rec,
      drop: (kept.results || []).slice(KEEP - 1).map((r) => r.id),
      dayKey,
      day: { n: d.n + 1, secs: d.secs + p.secs, best: Math.max(d.best || 0, rec.wpm) },
      best: !was || rec.wpm > was.wpm ? { wpm: rec.wpm, acc: rec.acc, at, ...(by ? { by } : {}) } : null,
      prev: was ? was.wpm : null,
      mine: !wasMine || rec.wpm > wasMine.wpm ? { wpm: rec.wpm, acc: rec.acc, at } : null,
    };
  }

  /**
   * The numbers the card and the Progress page show, for the kind of test `p`:
   *   best: its fastest ({ wpm, acc, at }) or null; avg, acc: the means of its last ten kept
   *   tests (null with none); last: those tests' speeds, oldest first (at most `bars`);
   *   today: tests today, of any kind; streak; tests, secs: of every day kept.
   */
  function stats({ results = [], bests = {}, days = {} } = {}, p, today, bars = 20) {
    const mine = results.filter((r) => r.lang === p.lang && r.kind === p.kind && r.secs === p.secs);
    const ten = mine.slice(0, 10);
    const mean = (f) => (ten.length ? ten.reduce((s, r) => s + f(r), 0) / ten.length : null);
    const all = Object.values(days || {});
    return {
      best: bests?.[modeKey(p)] || null,
      avg: ten.length ? Math.round(mean((r) => r.wpm)) : null,
      acc: ten.length ? Math.round(mean((r) => r.acc) * 10) / 10 : null,
      last: mine.slice(0, bars).map((r) => r.wpm).reverse(),
      today: days?.[today]?.n || 0,
      streak: streak(days, today),
      tests: all.reduce((s, d) => s + (d?.n || 0), 0),
      secs: all.reduce((s, d) => s + (d?.secs || 0), 0),
    };
  }

  return { SECS, LANGS, KINDS, KEEP, nfc, toneKey, same, onTheWay, marks, score, result, perMinute, keyOf, keyTally, keysPatch, weakKeys, rng, stream, modeKey, prefsOf, lastMode, dayOf, streak, entry, stats };
})();
