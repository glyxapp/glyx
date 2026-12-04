// What a day of study earns, worked out from what was studied: XP by day and by week, the combo
// of right answers, the day's three quests, the badges (kept once earned) and the heatmap's
// buckets. Pure functions over plain values (the day entries of `days:<lang>`, the review map,
// the `trophies:<lang>` value), so the tests call them directly; home.js and progress.js draw
// them. Nothing here writes, and XP is never stored: a week's XP is its days' entries added up,
// so it can neither be lost nor inflated, and an entry from before 0.8 (no b, t, p, g or q)
// counts what it has.
window.VocabRewards = (() => {
  const STR = {
    "q.session": { en: "Finish a session", vi: "Hoàn thành một phiên học" },
    "q.new3": { en: "Learn 3 new words", vi: "Học 3 từ mới" },
    "q.right8": { en: "8 right first time", vi: "Đúng ngay 8 lần" },
    "q.combo5": { en: "Combo ×5", vi: "Chuỗi đúng ×5" },
    "q.typed5": { en: "5 typed answers right", vi: "Gõ đúng 5 từ" },
    "q.cards20": { en: "Study 20 cards", vi: "Học 20 thẻ" },
    "q.new5": { en: "Learn 5 new words", vi: "Học 5 từ mới" },
    "q.combo3": { en: "3 right in a row", vi: "Đúng 3 lần liên tiếp" },
    "q.game": { en: "Play a game", vi: "Chơi một ván" },
    "b.first-session": { en: "First steps", vi: "Bước đầu tiên" },
    "b.streak-3": { en: "On a roll", vi: "Vào guồng" },
    "b.streak-7": { en: "Week warrior", vi: "Trọn một tuần" },
    "b.streak-30": { en: "Habit formed", vi: "Thành thói quen" },
    "b.streak-100": { en: "Hundred days", vi: "Trăm ngày" },
    "b.words-10": { en: "Ten words", vi: "Mười từ" },
    "b.words-50": { en: "Fifty words", vi: "Năm mươi từ" },
    "b.words-100": { en: "Hundred words", vi: "Trăm từ" },
    "b.words-500": { en: "Five hundred", vi: "Năm trăm từ" },
    "b.words-1000": { en: "Thousand words", vi: "Nghìn từ" },
    "b.perfect": { en: "Flawless", vi: "Không sai câu nào" },
    "b.combo-10": { en: "Lightning", vi: "Tia chớp" },
    "b.combo-25": { en: "Storm", vi: "Bão từ" },
    "b.typed-50": { en: "Sharp memory", vi: "Nhớ chính xác" },
    "b.level-done": { en: "Level cleared", vi: "Xong một cấp" },
    "b.comeback": { en: "Welcome back", vi: "Chào mừng trở lại" },
    "b.match-perfect": { en: "Perfect match", vi: "Ghép không sai" },
    "b.speed-20": { en: "Quick thinker", vi: "Nhanh trí" },
    "b.speed-40": { en: "Rocket", vi: "Tên lửa" },
    // What each badge asks, for its tooltip and the locked tile.
    "h.sessions": { en: "Finish {n} session", vi: "Hoàn thành {n} phiên học" },
    "h.streak": { en: "Study {n} days in a row", vi: "Học {n} ngày liên tiếp" },
    // The review map's count (box KNOWN_BOX and over), which Progress calls "In long-term memory":
    // not the word list's "known", which also counts words marked known by hand.
    "h.words": { en: "{n} words in long-term memory", vi: "{n} từ nhớ lâu" },
    "h.perfect": { en: "A session of 5 or more with no mistake", vi: "Một phiên từ 5 thẻ không sai câu nào" },
    "h.combo": { en: "{n} right in a row", vi: "Đúng {n} lần liên tiếp" },
    "h.typed": { en: "Type {n} answers right", vi: "Gõ đúng {n} đáp án" },
    "h.level": { en: "Know every word of a level", vi: "Thuộc hết từ của một cấp" },
    "h.comeback": { en: "Study again after a week or more away", vi: "Học lại sau một tuần trở lên" },
    "h.match": { en: "Clear a Match board with no mistake", vi: "Ghép hết một bàn không sai lần nào" },
    "h.speed": { en: "Score {n} or more in a Speed round", vi: "Đạt từ {n} điểm trong một lượt Tốc độ" },
  };
  const T = host.strings(STR);
  const Q = () => window.VocabStudy;
  /** A whole number of at least 0 from a stored field, which an older entry may not have. */
  const int = (x) => (Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);

  /**
   * A day's XP: 10 a word right first time, 3 one got wrong, 5 a new word, 15 one learnt, 20 a
   * session finished, 2 a typed answer right (20 at most), 20 a perfect session, 10 or 20 for a
   * combo of 5 or 10, 10 a game (5 at most) and 10 a quest done. About 130 for a session of ten.
   */
  function dayXP(e) {
    if (!e || typeof e !== "object") return 0;
    const n = int(e.n);
    const c = Math.min(int(e.c), n);
    const b = int(e.b);
    return 10 * c + 3 * (n - c) + 5 * int(e.a) + 15 * int(e.k) + (e.d ? 20 : 0) + 2 * Math.min(int(e.t), 20)
      + (e.p ? 20 : 0) + (b >= 10 ? 20 : b >= 5 ? 10 : 0) + 10 * Math.min(int(e.g), 5) + 10 * Math.min(int(e.q), 3);
  }

  /** The day of the week of a day number, 1 Monday to 7 Sunday (day 0, 1970-01-01, was a Thursday). */
  const isoDay = (d) => ((((d + 3) % 7) + 7) % 7) + 1;
  /** The locale's first day of the week, 1 Monday to 7 Sunday: Monday for vi, Sunday for en-US. */
  function firstDay(locale) {
    try {
      const l = new Intl.Locale(locale || "en");
      const info = typeof l.getWeekInfo === "function" ? l.getWeekInfo() : l.weekInfo;
      if (info && info.firstDay >= 1 && info.firstDay <= 7) return info.firstDay;
      const region = l.maximize?.().region || l.region || "";
      return ["US", "CA", "JP", "BR", "MX", "PH", "IL", "KR", "TW", "HK", "IN", "ZA", "AU"].includes(region) ? 7 : 1;
    } catch {
      return /^en(-US)?$/i.test(locale || "") ? 7 : 1;
    }
  }
  /** The first day of the week holding `day`. */
  const weekStart = (day, locale) => day - ((isoDay(day) - firstDay(locale) + 7) % 7);

  /**
   * All the XP ever earned, and the days studied: every day of the study log added up (the log
   * keeps every day, so nothing more is stored for it).
   */
  function total(days) {
    let xp = 0;
    let n = 0;
    for (const e of Object.values(days || {})) {
      xp += dayXP(e);
      if (int(e?.n) > 0 || e?.d) n++;
    }
    return { xp, days: n };
  }

  /** This week's XP by day (from its first day), its total, and last week's total. */
  function week(days, day, locale) {
    const start = weekStart(day, locale);
    const xp = Array.from({ length: 7 }, (_, i) => dayXP(days?.[start + i]));
    let last = 0;
    for (let i = 1; i <= 7; i++) last += dayXP(days?.[start - i]);
    return { start, days: xp, total: xp.reduce((a, b) => a + b, 0), last };
  }

  /**
   * The combo after a grade `ev` ({g, first, requeued}): one more for a word right the first
   * time it is asked this session (not "knew", not a word asked again); "again" ends it; "hard"
   * (right with a hint) and the rest keep it as it is.
   */
  function combo(prev, ev) {
    const n = int(prev);
    if (ev?.g === "again") return 0;
    if (ev?.g === "good" && ev.first && !ev.requeued) return n + 1;
    return n;
  }

  /**
   * The combo's own mark (the bolt is XP's, the target the quests'): the quests, the summary and
   * Records. Icons are named here and drawn by main.js glyph() as line icons, as the other apps'
   * are; the badges keep their own emoji, which are their art.
   */
  const COMBO_ICON = "link";
  /** The quests: what is done when, and when one may be offered (ctx: {first, newLeft, recallable}). */
  const QUESTS = {
    "q.session": { icon: "flag", field: "d", need: 1, offer: () => true },
    "q.new3": { icon: "sprout", field: "a", need: 3, offer: (c) => !!c.newLeft },
    "q.right8": { icon: "checkCircle", field: "c", need: 8, offer: () => true },
    "q.combo5": { icon: COMBO_ICON, field: "b", need: 5, offer: () => true },
    "q.typed5": { icon: "keyboard", field: "t", need: 5, offer: (c) => !!c.recallable },
    "q.cards20": { icon: "cards", field: "n", need: 20, offer: () => true },
    "q.new5": { icon: "sprout", field: "a", need: 5, offer: () => false },
    "q.combo3": { icon: COMBO_ICON, field: "b", need: 3, offer: () => false },
    // A game of the Play tab finished (games.js, the entry's g).
    "q.game": { icon: "gamepad", field: "g", need: 1, offer: () => true },
  };
  const FIRST_DAY = ["q.session", "q.new5", "q.combo3"];

  /**
   * The day's three quests: "Finish a session", then two of those possible now, the same all day
   * for a language (seeded by language and day). The very first day has its own easy three.
   */
  function quests(day, lang, ctx = {}) {
    if (ctx.first) return FIRST_DAY.slice();
    const pool = Object.keys(QUESTS).filter((id) => id !== "q.session" && QUESTS[id].offer(ctx));
    const D = window.VocabDrills;
    const picked = D ? D.shuffle(pool, D.rng(D.seedOf(lang, day, "quests"))) : pool;
    return ["q.session", ...picked.slice(0, 2)];
  }
  /** What quest `id` has of what it needs in the day's entry, as [have, need]. */
  function questProgress(id, entry) {
    const q = QUESTS[id];
    if (!q) return [0, 1];
    return [Math.min(int(entry?.[q.field]), q.need), q.need];
  }
  const questDone = (id, entry) => {
    const [have, need] = questProgress(id, entry);
    return have >= need;
  };
  const questName = (id) => (STR[id] ? T(id) : id);
  const questIcon = (id) => QUESTS[id]?.icon || "target";

  /** Whether a day counted (a session finished, or a session's worth graded), as the streak reads it. */
  const active = (e) => !!e && (!!e.d || int(e.n) >= (Q()?.SESSION || 10));
  /** A day studied after 7 or more days with nothing: in the days kept. */
  function comebackIn(days) {
    const ds = Object.keys(days || {}).map(Number).filter((d) => Number.isInteger(d) && active(days[d])).sort((a, b) => a - b);
    for (let i = 1; i < ds.length; i++) if (ds[i] - ds[i - 1] - 1 >= 7) return true;
    return false;
  }

  /**
   * What the badges are judged on: the counts kept in trophies, or what the days kept show when
   * that is more (a user from before 0.8, whose sessions were never counted), the words known
   * in the review map (box KNOWN_BOX and over, those marked "I know this already" included), and
   * whether every word of the level studied is known.
   */
  function context({ days = {}, srs = {}, trophies = {}, levelDone = false, day = 0, best = null, round = null } = {}) {
    const entries = Object.values(days || {}).filter((e) => e && typeof e === "object");
    const sum = (f) => entries.reduce((a, e) => a + int(e[f]), 0);
    const max = (f) => entries.reduce((a, e) => Math.max(a, int(e[f])), 0);
    const S = Q();
    let knownN = 0;
    for (const v of Object.values(srs || {})) if (S.valid(v) && S.boxOf(v) >= S.KNOWN_BOX) knownN++;
    const t = trophies || {};
    return {
      day,
      sessions: Math.max(int(t.sessions), entries.filter((e) => e.d).length),
      best: S.best(days),
      known: knownN,
      perfect: Math.max(int(t.perfect), entries.filter((e) => e.p).length),
      combo: Math.max(int(t.combo), max("b")),
      typed: Math.max(int(t.typed), sum("t")),
      levelDone: !!levelDone,
      comeback: comebackIn(days),
      // The games' records (best:<lang>) and the round just played, which may not be saved yet.
      ...(window.VocabGames ? window.VocabGames.feats(best, round) : { speed: 0, matchPerfect: false }),
    };
  }

  const at = (field, need, hint) => ({ earned: (c) => int(c[field]) >= need, progress: (c) => [Math.min(int(c[field]), need), need], hint: () => T(hint, { n: need }) });
  const flag = (field, hint) => ({ earned: (c) => !!c[field], progress: (c) => [c[field] ? 1 : 0, 1], hint: () => T(hint) });
  /** Every badge, in the order Progress shows them. */
  const BADGES = [
    ["first-session", "🌱", at("sessions", 1, "h.sessions")],
    ["streak-3", "🔥", at("best", 3, "h.streak")],
    ["streak-7", "📅", at("best", 7, "h.streak")],
    ["streak-30", "🗓️", at("best", 30, "h.streak")],
    ["streak-100", "💯", at("best", 100, "h.streak")],
    ["words-10", "🧠", at("known", 10, "h.words")],
    ["words-50", "📗", at("known", 50, "h.words")],
    ["words-100", "📚", at("known", 100, "h.words")],
    ["words-500", "🏛️", at("known", 500, "h.words")],
    ["words-1000", "🐉", at("known", 1000, "h.words")],
    ["perfect", "🎯", at("perfect", 1, "h.perfect")],
    ["combo-10", "⚡", at("combo", 10, "h.combo")],
    ["combo-25", "🌩️", at("combo", 25, "h.combo")],
    ["typed-50", "⌨️", at("typed", 50, "h.typed")],
    ["level-done", "🏆", flag("levelDone", "h.level")],
    ["comeback", "🌤️", flag("comeback", "h.comeback")],
    ["match-perfect", "🧩", flag("matchPerfect", "h.match")],
    ["speed-20", "⏱️", at("speed", 20, "h.speed")],
    ["speed-40", "🚀", at("speed", 40, "h.speed")],
  ].map(([id, emoji, rule]) => ({ id, emoji, ...rule, name: () => T(`b.${id}`) }));
  const badge = (id) => BADGES.find((b) => b.id === id) || null;

  /**
   * The badges with those earned now added (on the day `ctx.day`), and the ones new. A badge
   * never leaves: what was stored stays, whatever the counts say now.
   */
  function evaluate(trophies, ctx) {
    const had = trophies?.badges && typeof trophies.badges === "object" ? trophies.badges : {};
    const badges = { ...had };
    const newly = [];
    for (const b of BADGES) {
      if (b.id in badges) continue;
      if (b.earned(ctx)) {
        badges[b.id] = ctx.day;
        newly.push(b.id);
      }
    }
    return { badges, newly };
  }

  /**
   * Two stored trophies values as one (two windows): the counts at their highest, the badges of
   * both (the earlier day), the banner seen once either saw it.
   */
  function merge(a, b) {
    const x = a || {};
    const y = b || {};
    const badges = { ...(y.badges || {}) };
    for (const [id, d] of Object.entries(x.badges || {})) badges[id] = id in badges ? Math.min(badges[id], d) : d;
    const out = { ...y, ...x, v: 1, badges };
    for (const f of ["sessions", "perfect", "typed", "combo"]) out[f] = Math.max(int(x[f]), int(y[f]));
    out.seen = !!(x.seen || y.seen);
    return out;
  }

  /** How a day's cards colour the heatmap: 0 none, 1 under 5, 2 under 10, 3 under 20, 4 more. */
  const bucket = (n) => (n >= 20 ? 4 : n >= 10 ? 3 : n >= 5 ? 2 : n >= 1 ? 1 : 0);
  /**
   * The heatmap: `weeks` columns of 7 days (from the locale's first day of the week), the last
   * one this week; each cell its day, cards, XP and bucket, and whether it is still to come.
   */
  function heat(days, day, weeks = 12, locale = "en") {
    const start = weekStart(day, locale) - 7 * (weeks - 1);
    const cells = [];
    for (let i = 0; i < weeks * 7; i++) {
      const d = start + i;
      const e = days?.[d];
      const n = int(e?.n);
      cells.push({ day: d, n, xp: dayXP(e), bucket: d > day ? 0 : bucket(n), future: d > day });
    }
    return { start, weeks, cells };
  }

  return { STR, dayXP, total, week, weekStart, firstDay, isoDay, combo, COMBO_ICON, QUESTS, quests, questProgress, questDone, questName, questIcon, active, comebackIn, context, BADGES, badge, evaluate, merge, bucket, heat };
})();
