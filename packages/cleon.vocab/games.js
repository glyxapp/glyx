// The Play tab's games, as rules (play.js draws them): which words a game plays with (the pool),
// a Match board, a Speed round's next question and its score, how a round changes the Difficult
// words (`misses:<lang>`), which result is a record, and the day's game count. Pure functions over
// the pack's words and plain values, no DOM and no clock: a round's times are timestamps play.js
// takes, its randomness rng(seedOf(...)) from drills.js, so the tests call these directly.
//
// No game moves the review states: nothing here reads a grade or returns one. A word missed in a
// game gathers in `misses` ({[id]: [n, lastDay]}, n from 1 to 9), and reaches the scheduler only
// through an ordinary Drill session of the study screen (difficult.js).
window.VocabGames = (() => {
  const STR = {
    "k.meaning": { en: "What does it mean?", vi: "Nghĩa là gì?" },
    "k.word": { en: "Which word means this?", vi: "Từ nào có nghĩa này?" },
    "k.picture": { en: "Which word is it?", vi: "Hình này là từ nào?" },
    "k.reading": { en: "How is it read?", vi: "Đọc thế nào?" },
  };
  const T = host.strings(STR);
  const D = () => window.VocabDrills;
  const Q = () => window.VocabStudy;

  /** Below this many words of your own, the games play with the level's first words (starter). */
  const MIN_YOURS = 8;
  const STARTER = 40;
  /** Highest count a word's misses reach. */
  const MISS_MAX = 9;
  /** A word comes back in a Speed round no sooner than this many questions later. */
  const GAP = 5;
  /** Game kinds a record is kept for. */
  const GAMES = ["speed", "match"];

  const int = (x) => (Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
  /**
   * The word's meaning is in the language asked (ctx.lang): one that falls back to another (an
   * English word with only a Vietnamese meaning) would stand out among the rest.
   */
  const inLang = (x, ctx) => !ctx.lang || !ctx.meaningLangOf || ctx.meaningLangOf(x) === ctx.lang;
  /** A misses entry as stored, or null: [n 1-9, day]. */
  const missOf = (v) => (Array.isArray(v) && int(v[0]) >= 1 && Number.isFinite(v[1]) ? [Math.min(MISS_MAX, int(v[0])), v[1]] : null);

  /**
   * The words a game plays with (ctx: order, srs, known, learning, misses, day): "yours" the
   * words studied, learning or known (fewer than 8: "starter", the level's first 40 and those);
   * "level" every word; "difficult" those in misses. Returns { kind, ids } with `kind` as it came
   * out ("starter" in place of "yours").
   */
  function pool(kind, ctx) {
    const order = ctx.order || [];
    const srs = ctx.srs || {};
    const has = (s, id) => !!s && (typeof s.has === "function" ? s.has(id) : Array.isArray(s) && s.includes(id));
    if (kind === "level") return { kind, ids: order.slice() };
    if (kind === "difficult") {
      const m = ctx.misses || {};
      return { kind, ids: order.filter((id) => missOf(m[id])) };
    }
    const valid = Q()?.valid || ((v) => Array.isArray(v));
    const mine = order.filter((id) => valid(srs[id]) || has(ctx.learning, id) || has(ctx.known, id));
    if (mine.length >= MIN_YOURS) return { kind: "yours", ids: mine };
    const set = new Set(order.slice(0, STARTER));
    for (const id of mine) set.add(id);
    return { kind: "starter", ids: order.filter((id) => set.has(id)) };
  }

  /** How much a word weighs when drawn: due today, learning or difficult ×2. */
  function weight(id, ctx) {
    const v = ctx.srs?.[id];
    const S = Q();
    const due = S && S.valid(v) && S.dueOf(v) <= ctx.day;
    const learning = ctx.learning && (typeof ctx.learning.has === "function" ? ctx.learning.has(id) : false);
    return due || learning || missOf(ctx.misses?.[id]) ? 2 : 1;
  }

  /** `n` of `ids` at random without repeats, each drawn by its weight (worked out once a word). */
  function sample(ids, n, rand, w = () => 1) {
    const left = ids.slice();
    const ws = left.map(w);
    let sum = ws.reduce((a, b) => a + b, 0);
    const out = [];
    while (out.length < n && left.length) {
      let r = rand() * sum;
      let k = left.length - 1;
      for (let i = 0; i < left.length; i++) if ((r -= ws[i]) < 0) {
        k = i;
        break;
      }
      out.push(left[k]);
      sum -= ws[k];
      left.splice(k, 1);
      ws.splice(k, 1);
    }
    return out;
  }

  /**
   * All of `ids` in a weighted random order, in one pass (Efraimidis-Spirakis: each word's key is
   * rand^(1/weight), highest first): one weight() a word and a sort, so a level of 3000 words
   * orders in milliseconds where drawing one at a time took seconds.
   */
  function weightedOrder(ids, rand, w = () => 1) {
    const keyed = ids.map((id) => [Math.pow(rand(), 1 / Math.max(1e-9, w(id) || 1)), id]);
    keyed.sort((a, b) => b[0] - a[0]);
    return keyed.map((x) => x[1]);
  }

  /**
   * A Match board of `n` pairs from `ids` (ctx: byId, meaning(x), reading(x), fold, by: "meaning"
   * or "reading", weight): words whose sides are all different (meanings that hold one another,
   * "tôi" and "chúng tôi", would both fit), the words in one order, their sides in another.
   * Returns { left: ids, right: ids } (fewer than n pairs when the pool is too small), or null.
   */
  function matchBoard(ids, n, rand, ctx) {
    const side = (x) => (ctx.by === "reading" ? ctx.reading(x) : ctx.meaning(x)) || "";
    const fold = (s) => (ctx.fold ? ctx.fold(s) : String(s).toLowerCase());
    const out = [];
    const seen = new Set();
    for (const id of weightedOrder(ids, rand, (x) => ctx.weight?.(x) ?? 1)) {
      if (out.length >= n) break;
      const x = ctx.byId.get(id);
      const s = x && side(x);
      if (!s || (ctx.by !== "reading" && !inLang(x, ctx))) continue;
      const key = fold(s);
      if (seen.has(key)) continue;
      // Two meanings that hold each other would both be right for either word.
      if (ctx.by !== "reading" && D() && out.some((o) => D().sameMeaning(ctx, side(ctx.byId.get(o)), s))) continue;
      // Two words written alike (homographs under two ids) cannot be told apart on the left.
      if (out.some((o) => ctx.written?.(ctx.byId.get(o)) === ctx.written?.(x))) continue;
      seen.add(key);
      out.push(id);
    }
    if (out.length < 2) return null;
    const left = D().shuffle(out, rand);
    let right = D().shuffle(out, rand);
    // Hardly any pair straight across: a board whose pairs face each other is no game.
    const across = (r) => r.filter((id, k) => id === left[k]).length;
    for (let i = 0; i < 12 && across(right) > (out.length > 3 ? 1 : 0); i++) right = D().shuffle(out, rand);
    return { left, right };
  }

  /**
   * The next Speed round question from `ids` (ctx: as drills.js distractors takes it, plus srs,
   * known, cfg, byId, weight): word → meaning by default; meaning → word for a word at box 2 or
   * more, or known; picture → word at most one time in three, for a word with a picture;
   * characters → reading one time in four in Chinese and Japanese when the reading is not off.
   * No word comes back within 5 questions (`prev`, the ids asked, last one last). Returns
   * { id, kind, opts, answer } with four options, or null when none can be built.
   */
  function speedQuestion(ids, words, ctx, rand, prev = []) {
    // A small pool keeps a shorter gap, never less than the last word (and never slice(-0),
    // which would be every id asked).
    const k = Math.min(GAP, Math.max(1, ids.length - 4));
    const recent = new Set(prev.slice(-k));
    let pool = ids.filter((id) => !recent.has(id) && ctx.byId.has(id));
    if (!pool.length) pool = ids.filter((id) => id !== prev[prev.length - 1] && ctx.byId.has(id));
    // A pool of one word: it comes again.
    if (!pool.length) pool = ids.filter((id) => ctx.byId.has(id));
    if (!pool.length) return null;
    // Words with a meaning in the language asked, while there are enough of them.
    const same = pool.filter((id) => inLang(ctx.byId.get(id), ctx));
    if (same.length >= 4 || same.length === pool.length) pool = same;
    for (let tries = 0; tries < 6 && pool.length; tries++) {
      const [id] = sample(pool, 1, rand, (x) => ctx.weight?.(x) ?? 1);
      const e = ctx.byId.get(id);
      const q = question(e, words, ctx, rand);
      if (q) return q;
      pool = pool.filter((x) => x !== id);
    }
    return null;
  }

  /** The kinds a word may be asked in a Speed round, in the order they are tried. */
  function kindsFor(e, ctx, rand) {
    const S = Q();
    const cjk = ctx.pack?.script !== "Latn";
    const box = S ? S.boxOf(ctx.srs?.[e.id]) : 0;
    const knownIt = !!ctx.known?.has?.(e.id);
    const out = [];
    const readable = cjk && ctx.cfg?.reading !== "off" && !!e.r && e.r !== (ctx.written ? ctx.written(e) : e.w);
    if (readable && rand() < 0.25) out.push("reading");
    if (ctx.cfg?.picture && e.e && rand() < 1 / 3) out.push("picture");
    if ((box >= 2 || knownIt) && rand() < 0.5) out.push("word");
    out.push("meaning");
    return out;
  }

  function question(e, words, ctx, rand) {
    if (!e) return null;
    for (const kind of kindsFor(e, ctx, rand)) {
      let others;
      if (kind === "reading") {
        // Readings to choose from: other words of the level read otherwise, no two read alike.
        const fold = (s) => (ctx.fold ? ctx.fold(s) : String(s || "").toLowerCase());
        const mine = fold(e.r);
        const seen = new Set([mine]);
        const near = words.filter((x) => x !== e && x.r && !seen.has(fold(x.r)) && Math.abs([...x.r].length - [...e.r].length) <= 1);
        others = [];
        for (const x of D().shuffle(near, rand)) {
          if (others.length >= 3) break;
          const k = fold(x.r);
          if (seen.has(k)) continue;
          seen.add(k);
          others.push(x.id);
        }
      } else others = D().distractors(e, words, 3, ctx, rand, { show: kind === "meaning" ? "meaning" : "word" });
      if (others.length < 3) continue;
      return { id: e.id, kind, opts: D().shuffle([e.id, ...others], rand), answer: e.id };
    }
    return null;
  }

  /** The multiplier a right answer earns at combo `c` (the combo after it): ×1, ×2 from 5, ×3 from 10. */
  const mult = (c) => (c >= 10 ? 3 : c >= 5 ? 2 : 1);
  /** A Speed round's state after an answer: { score, combo, best (combo), n, right }. */
  function speedScore(state, right) {
    const s = { score: 0, combo: 0, best: 0, n: 0, right: 0, ...(state || {}) };
    s.n++;
    if (!right) return { ...s, combo: 0 };
    const combo = s.combo + 1;
    return { ...s, combo, best: Math.max(s.best, combo), right: s.right + 1, score: s.score + mult(combo) };
  }

  /**
   * A word's misses after an answer: a wrong one adds one ([n + 1, day], at most 9); a right one
   * on a listed word takes one away (null at 0, the word leaves the list); a right one on a word
   * not listed changes nothing.
   */
  function missAfter(entry, right, day) {
    const m = missOf(entry);
    if (!right) return [Math.min(MISS_MAX, (m ? m[0] : 0) + 1), day];
    if (!m) return null;
    return m[0] > 1 ? [m[0] - 1, m[1]] : null;
  }

  /**
   * The misses patch of a round: `seen` maps each word asked to whether it was ever got wrong in
   * the round (several misses on one word count once; a word got wrong then right counts as
   * missed). Only the entries that change.
   */
  function roundPatch(misses, seen, day) {
    const out = {};
    for (const [id, wrong] of seen) {
      const was = missOf(misses?.[id]);
      const next = missAfter(was, !wrong, day);
      if (JSON.stringify(next) !== JSON.stringify(was)) out[id] = next;
    }
    return out;
  }

  /** Whether result `a` beats record `b` (none: any does). Speed [score, day]: higher; Match [ms, mistakes, day]: fewer mistakes, then less time. */
  function better(game, a, b) {
    if (!Array.isArray(a)) return false;
    if (!Array.isArray(b)) return game === "speed" ? int(a[0]) > 0 : true;
    if (game === "speed") return int(a[0]) > int(b[0]);
    return int(a[1]) < int(b[1]) || (int(a[1]) === int(b[1]) && int(a[0]) < int(b[0]));
  }
  /** The record's key in `best:<lang>`: "speed/<level>", "match/<level>/<pairs>". */
  const recordKey = (game, level, n) => (game === "match" ? `match/${level}/${n}` : `speed/${level}`);
  /** `best` with `value` kept under `key` when it beats what is there (a copy), or null when it does not. */
  function withRecord(best, game, key, value) {
    const b = best && typeof best === "object" && !Array.isArray(best) ? best : {};
    if (!better(game, value, b[key])) return null;
    return { ...b, [key]: value };
  }

  /** The day's entry with one more game finished, whole ({...dayEntry, g: g + add}). */
  function dayPatch(days, day, add = 1) {
    const e = Q().dayEntry(days, day);
    return { ...e, g: int(e.g) + add };
  }

  /** What the badges read of the records: the best Speed score, and whether a Match board was ever perfect. */
  function feats(best, round = null) {
    let speed = int(round?.speed);
    let perfect = !!round?.perfect;
    for (const [k, v] of Object.entries(best && typeof best === "object" ? best : {})) {
      if (!Array.isArray(v)) continue;
      if (k.startsWith("speed/")) speed = Math.max(speed, int(v[0]));
      else if (k.startsWith("match/") && int(v[1]) === 0 && Number.isFinite(v[0])) perfect = true;
    }
    return { speed, matchPerfect: perfect };
  }

  /** "12 words a minute" from `right` answers in `ms`. */
  const perMinute = (right, ms) => (ms > 0 ? Math.round((right * 60000) / ms) : 0);

  const kindLabel = (k) => (STR[`k.${k}`] ? T(`k.${k}`) : "");

  return { STR, MIN_YOURS, STARTER, MISS_MAX, GAP, GAMES, missOf, pool, weight, sample, matchBoard, speedQuestion, mult, speedScore, missAfter, roundPatch, better, recordKey, withRecord, dayPatch, feats, perMinute, kindLabel };
})();
