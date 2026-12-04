// The study screen's rules, apart from its drawing (main.js drawStudy): which words a session
// takes, when a word comes back, whether a typed answer is right, and the day's progress and
// streak. Pure functions over plain values, so the tests call them directly and the page keeps
// no timers: everything here is worked out from day numbers (days since 1970-01-01 in the
// user's time zone, main.js today()) when a session starts or a card is graded.
//
// A word's review state is `[box, lastDay]` (the `srs:<lang>` map, one entry per word studied,
// small because the host stamps every entry and counts it against the plugin's 16 MB). Box 0 is
// never stored; each box waits INTERVALS[box] days after the last day it was seen.
window.VocabStudy = (() => {
  /** Days a word waits in each box before it is due again. */
  const INTERVALS = [0, 1, 3, 7, 16, 35, 90];
  /** From this box on a word is marked known (main.js grade): it was got right on 4 separate days. */
  const KNOWN_BOX = 4;
  /** Cards in a session, and new words at most among them. */
  const SESSION = 10;
  const NEW_MAX = 5;
  /** A word got wrong comes back this many cards later, at most this many times a session. */
  const AGAIN_GAP = 3;
  const AGAIN_MAX = 3;

  const valid = (v) => Array.isArray(v) && Number.isInteger(v[0]) && Number.isFinite(v[1]);
  const boxOf = (v) => (valid(v) ? Math.max(0, Math.min(INTERVALS.length - 1, v[0])) : 0);
  /** The day the word is due again; -Infinity for one never studied. */
  const dueOf = (v) => (valid(v) ? v[1] + INTERVALS[boxOf(v)] : -Infinity);

  /**
   * The state after a grade: "again" (not remembered) starts over at box 1, "good" moves up one
   * box once the word was due (a right answer before that, the same day or in a Review round,
   * proves nothing new: the box stays, the day it was last seen moves on), "knew" (known before
   * it was ever studied) goes straight to box 5, "hard" (right, but with a hint) goes down one
   * box once due (never below 1) and otherwise keeps it, so it never reaches KNOWN_BOX.
   */
  function schedule(v, grade, day) {
    if (grade === "again") return [1, day];
    if (grade === "knew") return [5, day];
    if (!valid(v)) return [1, day];
    if (grade === "hard") return v[1] < day && dueOf(v) <= day ? [Math.max(1, boxOf(v) - 1), day] : [boxOf(v), Math.max(v[1], day)];
    if (v[1] < day && dueOf(v) <= day) return [Math.min(boxOf(v) + 1, INTERVALS.length - 1), day];
    return [boxOf(v), Math.max(v[1], day)];
  }

  /**
   * The words of a session, from the level's `order`: first those due (most overdue first, then
   * the longest unseen), known ones included, so known words keep being checked; then those
   * marked learning but never studied here; then new ones, at most `newMax`. Due words leave two
   * places for the others while there are any, so a backlog never stops new words for good.
   * `shuffle(ids, seed)` mixes them (main.js shuffled, seeded by level, day and round, so the
   * same session comes back after a redraw). `hard` (the Difficult words, games.js) sort first
   * among those due on the same day, a tie-break only: without it the session is the same.
   */
  function pick({ order, known, learning, srs = {}, day, size = SESSION, newMax = NEW_MAX, seed = 0, shuffle = null, hard = [] }) {
    const due = [];
    const learn = [];
    const fresh = [];
    for (const id of order) {
      const v = srs[id];
      if (valid(v)) {
        if (dueOf(v) <= day) due.push(id);
      } else if (learning.has(id)) learn.push(id);
      else if (!known.has(id)) fresh.push(id);
    }
    const firstly = new Set(hard || []);
    const rank = (id) => (firstly.has(id) ? 0 : 1);
    due.sort((a, b) => dueOf(srs[a]) - dueOf(srs[b]) || rank(a) - rank(b) || srs[a][1] - srs[b][1]);
    const others = learn.length + Math.min(fresh.length, newMax);
    const cap = others ? Math.max(size - Math.min(2, others), 0) : size;
    const out = due.slice(0, cap);
    for (const id of learn) if (out.length < size) out.push(id);
    for (const id of fresh.slice(0, newMax)) if (out.length < size) out.push(id);
    // Room left (few new and learning words): more of those due.
    for (const id of due.slice(cap)) if (out.length < size) out.push(id);
    return shuffle ? shuffle(out, seed) : out;
  }

  /** A round of known words: those never studied here first, then the longest unseen. */
  function review({ order, known, srs = {}, size = SESSION }) {
    const ids = order.filter((id) => known.has(id));
    const last = (id) => (valid(srs[id]) ? srs[id][1] : -Infinity);
    return ids.map((id, i) => [id, i]).sort((a, b) => last(a[0]) - last(b[0]) || a[1] - b[1]).slice(0, size).map((x) => x[0]);
  }

  /** The queue with the card at `i` shown again AGAIN_GAP cards later (or at the end). */
  function requeue(queue, i, gap = AGAIN_GAP) {
    const out = queue.slice();
    out.splice(Math.min(i + 1 + gap, out.length), 0, queue[i]);
    return out;
  }

  /**
   * Whether the word is asked the other way round (its meaning shown, the word typed): once it
   * has been got right on two days, and never for Chinese or Japanese with the reading off, as
   * typing hanzi or kanji needs an input method a learner may not have.
   */
  const recallable = (v, pack, cfg) => boxOf(v) >= 2 && !(pack.script !== "Latn" && cfg.reading === "off");

  /** Katakana as hiragana, full width, no spaces: カタカナ and かたかな are the same answer. */
  const kana = (s) => (s || "").normalize("NFKC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s　・]/g, "");
  /** Romaji with long vowels written any way (tōkyō, toukyou, tookyoo) read alike. */
  const romaji = (s, fold) => fold(s).replace(/[\s'’-]/g, "").replace(/ou|oo/g, "o").replace(/uu/g, "u").replace(/aa/g, "a").replace(/ii/g, "i").replace(/ee|ei/g, "e");
  /** Pinyin without tone marks or tone digits, spaces or apostrophes; ü typed as v or u. */
  const pinyin = (s, fold) => fold(s).replace(/[\s\d'’:·-]/g, "").replace(/v/g, "u");

  /** Edit distance, stopping once it passes `max`. */
  function lev(a, b, max = 2) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let low = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        low = Math.min(low, cur[j]);
      }
      if (low > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  /**
   * A typed answer to word `e`: "ok", "typo" (one letter off a word of five or more, English
   * only) or "wrong"; "" for nothing typed. English takes the word, or any word of the level
   * with the same spelling or the same meaning (`same`); Chinese the pinyin with or without tones
   * and spaces, or the characters; Japanese the kana (hiragana or katakana), romaji, or the word
   * as written. `fold` and `written` are VocabWriting's.
   */
  function check(typed, e, pack, cfg, { fold, written, same = [] }) {
    const raw = (typed || "").trim();
    if (!raw) return "";
    if (pack.script === "Hani") {
      if (raw === written(e, pack, cfg) || raw === e.w || (e.wt && raw === e.wt)) return "ok";
      return pinyin(raw, fold) && pinyin(raw, fold) === pinyin(e.r || "", fold) ? "ok" : "wrong";
    }
    if (pack.script === "Jpan") {
      if (raw === e.w || (e.r && kana(raw) === kana(e.r))) return "ok";
      return e.rm && romaji(raw, fold) === romaji(e.rm, fold) ? "ok" : "wrong";
    }
    // Periods and apostrophes do not count ("Mr" is Mr., "dont" is don't): the hint hides them.
    const norm = (s) => fold(s).replace(/[.'’]/g, "").replace(/\s+/g, " ").trim();
    const t = norm(raw);
    const targets = [...new Set([e, ...same].map((x) => norm(x.w)))];
    if (targets.includes(t)) return "ok";
    return targets.some((w) => w.length >= 5 && lev(t, w, 1) === 1) ? "typo" : "wrong";
  }

  /** A day counts toward the streak once a session was finished or a session's worth was graded. */
  const active = (d) => !!d && (!!d.d || (d.n || 0) >= SESSION);
  /**
   * Days in a row ending today, or yesterday while today has nothing yet: `atRisk` then, as the
   * streak ends at midnight unless today counts too.
   */
  function streak(days, day) {
    const map = days || {};
    const today = active(map[day]);
    let n = 0;
    for (let d = today ? day : day - 1; active(map[d]); d--) n++;
    return { n, atRisk: !today && n > 0 };
  }
  /** The longest run of days ever. */
  function best(days) {
    const ds = Object.keys(days || {}).map(Number).filter((d) => Number.isInteger(d) && active(days[d])).sort((a, b) => a - b);
    let top = 0;
    let run = 0;
    for (let i = 0; i < ds.length; i++) {
      run = i && ds[i] === ds[i - 1] + 1 ? run + 1 : 1;
      top = Math.max(top, run);
    }
    return top;
  }
  /** How many of `ids` (all when null) fall due on each of the next `n` days, today holding those overdue. */
  function forecast(srs, day, n = 7, ids = null) {
    const out = Array(n).fill(0);
    for (const id of ids || Object.keys(srs || {})) {
      const v = srs?.[id];
      if (!valid(v)) continue;
      const k = Math.max(0, dueOf(v) - day);
      if (k < n) out[k]++;
    }
    return out;
  }
  /** The next day after `day` something falls due, and how many then; null when nothing is studied. */
  function nextDue(srs, day, ids = null) {
    let at = Infinity;
    let n = 0;
    for (const id of ids || Object.keys(srs || {})) {
      const v = srs?.[id];
      if (!valid(v)) continue;
      const d = dueOf(v);
      if (d <= day) continue;
      if (d < at) [at, n] = [d, 1];
      else if (d === at) n++;
    }
    return n ? { day: at, n } : null;
  }
  /** The day's progress as stored, or nothing done: n graded, c right first time, a new, k learnt, d a session finished. */
  const dayEntry = (days, day) => ({ n: 0, c: 0, a: 0, k: 0, d: 0, ...(days?.[day] || {}) });
  // What a day's entry counts up: cards graded, right first time, new words, words learnt, typed
  // answers right (home.js's t) and games finished (games.js's g). Its other fields are marks.
  const DAY_COUNTS = ["n", "c", "a", "k", "t", "g"];
  /**
   * The day's entry `cur` with a step this page made on its own copy of it, from entry `from` to
   * entry `to` (either may be null: no entry). `cur` is the entry as the host has it when the
   * step is written (main.js saveDay): another window's grades or a game may be in it, which the
   * page's copy written whole would undo. A count moves by as much as the step moved it. A mark
   * (d a session finished, p a perfect one, b the best combo, q the quests done) goes up to the
   * step's, and back down (an Undo) only when nothing raised it since. Null when nothing of the
   * day is left (the Undo of its first grade).
   */
  function dayStep(cur, from, to) {
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const out = { ...(cur || {}) };
    for (const f of new Set([...Object.keys(from || {}), ...Object.keys(to || {})])) {
      const [x, y, was] = [num(from?.[f]), num(to?.[f]), num(out[f])];
      if (DAY_COUNTS.includes(f)) out[f] = Math.max(0, was + y - x);
      else if (y > x) out[f] = Math.max(was, y);
      else if (y < x && was <= x) out[f] = y;
      // A field the step ends without is not left behind at 0.
      if (!out[f] && !(to && f in to)) delete out[f];
    }
    return to || Object.values(out).some(Boolean) ? dayEntry({ out }, "out") : null;
  }

  return { INTERVALS, KNOWN_BOX, SESSION, NEW_MAX, AGAIN_GAP, AGAIN_MAX, valid, boxOf, dueOf, schedule, pick, review, requeue, recallable, check, kana, lev, streak, best, forecast, nextDue, dayEntry, dayStep };
})();
