// The study screen's overview (Home) and the end of a session (the summary), with what makes a
// day of study worth coming back to: the daily goal's ring, the streak's week, three quests,
// the week's XP, the combo of right answers, badges, and the word of the day. Home shows when
// the screen opens with no session in memory, or when a new day or another level would start
// one (main.js drawStudy prepares the session with the same pick() and waits); H goes there from
// a card and keeps the session. Turned off in the ⋯ menu (studyPrefs.home), the screen opens on
// the first card as in 0.6.
//
// Nothing here writes the review states: a grade stays main.js grade(), which this file only
// tells what the combo and the day's quests made of it (the day entry's b, t, q, written with
// the rest of the entry). Badges and records are the `trophies:<lang>` state, changed with
// update() (compare and set), so two windows never take one back. What Home shows is in
// `study.home` (the quests sheet, the summary's first draw), so a redraw is the same; what
// belongs to one language (its backfill run, its banner dismissed) is on that language's
// handles (`study.h`), which main.js openStudy makes anew for each.
//
// The trophies value (under 1 KB): {v: 1, badges: {id: day earned}, sessions, perfect, typed,
// combo, sid (the last session counted) and sids (the last 8: one finished again after Undo,
// while another window finished one since, is still never counted twice), retro (badges the
// progress before 0.8 earned), seen (the banner about them dismissed), quests: {day, ids} (the
// day's three, fixed the first time they were worked out that day, so a reopen or another window
// shows the same three)}.
window.VocabHome = (() => {
  const STR = {
    start: { en: "Start · {n} cards", vi: "Bắt đầu · {n} thẻ" },
    start1: { en: "Start · 1 card", vi: "Bắt đầu · 1 thẻ" },
    cont: { en: "Continue · {n} left", vi: "Tiếp tục · còn {n}" },
    dueNew: { en: "{d} due · {a} new", vi: "{d} từ đến hạn · {a} từ mới" },
    dueOnly: { en: "{d} due", vi: "{d} từ đến hạn" },
    due: { en: "due", vi: "đến hạn" },
    newW: { en: "new", vi: "từ mới" },
    todayW: { en: "today", vi: "hôm nay" },
    letsBegin: { en: "Let's begin", vi: "Bắt đầu nào" },
    newReady: { en: "{n} new {level} words ready", vi: "{n} từ mới {level} đã sẵn sàng" },
    startStreak: { en: "Start a streak", vi: "Bắt đầu chuỗi ngày" },
    doneToday: { en: "Today's done ✓", vi: "Đã xong phần hôm nay ✓" },
    allKnown: { en: "All of {level} known", vi: "Đã thuộc hết {level}" },
    quests: { en: "Quests", vi: "Nhiệm vụ" },
    questsN: { en: "Quests {d}/{n}", vi: "Nhiệm vụ {d}/{n}" },
    weekXP: { en: "{n} XP this week", vi: "{n} XP tuần này" },
    totalXP: { en: "{n} XP", vi: "{n} XP" },
    totalTitle: { en: "{n} XP in all · {w} this week", vi: "Tổng {n} XP · tuần này {w}" },
    lastWeek: { en: "Last week: {n}", vi: "Tuần trước: {n}" },
    thisWeek: { en: "This week", vi: "Tuần này" },
    progress: { en: "Progress", vi: "Tiến độ" },
    wotd: { en: "Word of the day", vi: "Từ hôm nay" },
    learnThis: { en: "Learn this word", vi: "Học từ này" },
    learningIt: { en: "Learning ◐", vi: "Đang học ◐" },
    knownIt: { en: "Known ✓", vi: "Đã thuộc ✓" },
    retro: { en: "Your progress so far earned {n} badges", vi: "Bạn đã có {n} huy hiệu từ quá trình học trước" },
    retro1: { en: "Your progress so far earned a badge", vi: "Bạn đã có 1 huy hiệu từ quá trình học trước" },
    see: { en: "See", vi: "Xem" },
    dismiss: { en: "Dismiss", vi: "Ẩn" },
    flawless: { en: "Flawless!", vi: "Hoàn hảo!" },
    great: { en: "Great session", vi: "Tuyệt lắm" },
    good: { en: "Good work", vi: "Làm tốt lắm" },
    tough: { en: "Tough one: these words come back soon", vi: "Buổi khó: các từ này sẽ sớm quay lại" },
    sessionDone: { en: "Session done", vi: "Xong phiên học" },
    watch: { en: "Words to watch", vi: "Từ cần để ý" },
    newBadge: { en: "New badge: {name}", vi: "Huy hiệu mới: {name}" },
    andMore: { en: "+{n} more", vi: "+{n} nữa" },
    comboN: { en: "Combo ×{n}!", vi: "Chuỗi đúng ×{n}!" },
    comboTitle: { en: "{n} right in a row", vi: "Đúng {n} lần liên tiếp" },
    goalMet: { en: "Goal reached!", vi: "Đạt mục tiêu!" },
    badgesFailed: { en: "Could not load your badges.", vi: "Chưa tải được huy hiệu." },
    tryAgain: { en: "Try again", vi: "Thử lại" },
    home: { en: "Home", vi: "Trang chính" },
    ring: { en: "{n} of {goal} cards today", vi: "{n}/{goal} thẻ hôm nay" },
    daysN: { en: "{n} days", vi: "{n} ngày" },
    days1: { en: "1 day", vi: "1 ngày" },
    streakN: { en: "{n}-day streak", vi: "Chuỗi {n} ngày" },
    bestN: { en: "Best: {n} days", vi: "Dài nhất: {n} ngày" },
    keepIt: { en: "Study today to keep it", vi: "Học hôm nay để giữ chuỗi" },
    cardsN: { en: "{n} cards", vi: "{n} thẻ" },
    rightFirst: { en: "{c}/{n} right first time", vi: "{c}/{n} đúng ngay" },
    bestCombo: { en: "×{n} best combo", vi: "×{n} chuỗi dài nhất" },
    learntN: { en: "{n} learned", vi: "{n} từ đã thuộc" },
    newMet: { en: "{n} new words", vi: "{n} từ mới" },
    newMet1: { en: "1 new word", vi: "1 từ mới" },
    xpGained: { en: "{n} XP earned", vi: "Nhận {n} XP" },
    more: { en: "{n} more", vi: "Thêm {n} từ" },
    wordList: { en: "Word list", vi: "Danh sách từ" },
    review: { en: "Review known", vi: "Ôn từ đã thuộc" },
    nextLevel: { en: "Next level: {level} ›", vi: "Cấp tiếp: {level} ›" },
    nextWhen: { en: "Next: {n} words {when}", vi: "Tiếp theo: {n} từ, {when}" },
    nextWhen1: { en: "Next: 1 word {when}", vi: "Tiếp theo: 1 từ, {when}" },
    details: { en: "Details", vi: "Chi tiết" },
    listen: { en: "Listen", vi: "Nghe" },
    listenEx: { en: "Listen to the example", vi: "Nghe câu ví dụ" },
    keys: { en: "Shortcuts", vi: "Phím tắt" },
    menu: { en: "Study settings", vi: "Cài đặt học" },
    badges: { en: "Badges", vi: "Huy hiệu" },
    allBadges: { en: "All badges ›", vi: "Tất cả huy hiệu ›" },
    noBadges: { en: "Your first badge comes with your first session", vi: "Huy hiệu đầu tiên đến sau phiên học đầu tiên" },
    streak: { en: "Streak", vi: "Chuỗi ngày" },
    questXP: { en: "+10 XP", vi: "+10 XP" },
    memory: { en: "Memory {b}/6", vi: "Độ nhớ {b}/6" },
    loading: { en: "Loading…", vi: "Đang tải…" },
    live: { en: "Overview: {d} due, {a} new; {n} of {goal} cards today", vi: "Tổng quan: {d} từ đến hạn, {a} từ mới; {n}/{goal} thẻ hôm nay" },
    liveDue: { en: "Overview: {d} due; {n} of {goal} cards today", vi: "Tổng quan: {d} từ đến hạn; {n}/{goal} thẻ hôm nay" },
    close: { en: "Close", vi: "Đóng" },
    dayStreak: { en: "day streak", vi: "ngày liên tiếp" },
    startK: { en: "Start", vi: "Bắt đầu" },
    ready: { en: "Ready when you are.", vi: "Bắt đầu khi bạn sẵn sàng." },
    pickUp: { en: "Pick up where you left off.", vi: "Học tiếp từ chỗ đang dừng." },
    newWords: { en: "new words", vi: "từ mới" },
    toReview: { en: "to review", vi: "cần ôn" },
    mins: { en: "minutes", vi: "phút" },
    min1: { en: "minute", vi: "phút" },
    todayH: { en: "Today", vi: "Hôm nay" },
    cardsOf: { en: "{n}/{goal} cards", vi: "{n}/{goal} thẻ" },
    goalLeft: { en: "{n} more cards to your goal", vi: "Còn {n} thẻ nữa là đạt mục tiêu" },
    goalLeft1: { en: "1 more card to your goal", vi: "Còn 1 thẻ nữa là đạt mục tiêu" },
  };
  const T = host.strings(STR);
  const R = () => window.VocabRewards;
  const Fx = () => window.VocabFx;
  const sfx = (name) => window.VocabSfx?.play(name);
  const PLAY = '<path d="M7 5v14l11-7z"/>';
  const PLAY_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="none" aria-hidden="true">${PLAY}</svg>`;

  /** What Home shows, kept across draws: the quests sheet, the banner, the summary's first draw. */
  const H = () => (study.home ||= { on: false, sheet: null, sumFor: "", badgeFor: "", quests: null, acts: null });
  const prefs = () => study.h?.prefs?.value || {};
  /** Home first, unless the ⋯ menu turned it off (studyPrefs.home). */
  const wanted = () => prefs().home !== false;
  /** Home is showing: a session prepared and not begun, or H pressed on a card or the summary. */
  const showing = () => study.phase === "home" || !!study.home?.on;
  const goal = () => (window.VocabSettings?.goal?.() ?? 10);
  const wide = () => host.size?.w === "half" || host.size?.w === "full";
  const trophies = () => study.h?.trophies?.value || null;
  /** A redraw the user did not ask for (a badge saved, another window): the study screen or Progress. */
  const later = () => (onStudy() || host.route?.name === "progress") && vocab.invalidate("study");
  const levelIds = () => words.map((w) => w.id);
  const levelDone = () => words.length > 0 && words.every((w) => known.has(w.id));
  const dateOf = (d, opts) => new Intl.DateTimeFormat(host.locale, { timeZone: "UTC", ...opts }).format(new Date(d * 864e5));

  // ---- The trophies state ----

  /** Opens `trophies:<lang>` beside the study states (main.js openStudy), never holding the session up. */
  function open(h, lang) {
    host.state("trophies", { key: `trophies:${lang}`, default: { v: 1 } }).then((t) => {
      if (study.h !== h) return t.close?.();
      h.trophies = t;
      h.tfail = "";
      t.onChange?.((v, info) => info?.by !== "self" && later());
      later();
    }, (e) => {
      if (study.h !== h) return;
      h.tfail = e?.message || String(e);
      later();
    });
  }
  /** What badges are judged on now, with `t` as the trophies value. */
  const ctxNow = (t, round = null) => R().context({ days: daysNow(), srs: srsNow(), trophies: t, levelDone: levelDone(), day: today(), best: study.h?.best?.value || null, round });
  const valueOf = (v) => ({ v: 1, ...(v && typeof v === "object" && !Array.isArray(v) ? v : {}) });

  /**
   * Once per language: the badges the progress made before 0.8 earned, stored and listed in
   * `retro` for Home's banner ("Your progress so far earned 5 badges"). A new user's list is empty.
   */
  function backfill() {
    const h = study.h;
    const t = h?.trophies;
    // Once for the language's handles: another language opens its own, and its own backfill.
    if (!t || Array.isArray(t.value?.retro) || h.backfilled) return;
    h.backfilled = true;
    t.update((v0) => {
      const v = valueOf(v0);
      if (Array.isArray(v.retro)) return v;
      const r = R().evaluate(v, ctxNow(v));
      return { ...v, badges: r.badges, retro: r.newly, seen: !r.newly.length };
    }).then(later, (e) => {
      h.tfail = e?.message || String(e);
      later();
    });
  }
  /** The banner seen: it does not come back. */
  function seeRetro() {
    const t = study.h?.trophies;
    if (!t) return;
    t.update((v) => ({ ...valueOf(v), seen: true })).then(later, () => {});
    // Gone at once, whatever the save takes (for this language: another has its own banner).
    study.h.retroSeen = true;
  }
  /** The banner for earlier progress is up: stored, not dismissed, with badges to tell. */
  function retroShown() {
    const t = trophies();
    return !!t && !study.h?.retroSeen && !t.seen && Array.isArray(t.retro) && t.retro.length > 0;
  }

  // ---- The day's quests ----

  /** Quests stored for `day` ({day, ids}), checked: three known ids, or null. */
  const storedQuests = (q, day) => (q && typeof q === "object" && q.day === day && Array.isArray(q.ids) && q.ids.length === 3
    && q.ids.every((id) => typeof id === "string" && Object.hasOwn(R().QUESTS, id)) ? q.ids.slice() : null);

  /**
   * The day's quests, the same all day: worked out from the progress as it is the first time
   * they are asked for that day, then kept in `trophies:<lang>` (quests: {day, ids}), so a
   * reopen, another level of the language or another window shows the same three, whatever
   * was studied since. What is stored wins; until then (trophies not open, or not writable),
   * the set worked out is kept in memory for the language and day. `keep` stores it: Home's
   * draw, where they are first shown, and a session's end (finished), where they first count
   * when Home is off; a grade only reads them, so its writes stay the mark, the box, the day.
   */
  function questsToday(keep = false) {
    const day = today();
    const key = `${langOf(cfg)}/${day}`;
    const h = H();
    const sh = study.h;
    const t = sh?.trophies;
    const stored = storedQuests(t?.value?.quests, day);
    if (stored) {
      h.quests = { key, ids: stored };
      return stored;
    }
    let ids = h.quests?.key === key ? h.quests.ids : null;
    if (!ids) {
      const srs = srsNow();
      const days = daysNow();
      const valid = Q().valid;
      const first = !Object.keys(days).some((d) => Number(d) < day && R().active(days[d])) && !Object.values(srs).some((v) => valid(v) && v[1] < day);
      const newLeft = order.some((id) => !known.has(id) && (!valid(srs[id]) || srs[id][1] === day));
      const typable = !(pack.script !== "Latn" && cfg.reading === "off");
      const recallable = typable && Object.values(srs).some((v) => valid(v) && (v[1] < day ? Q().boxOf(v) >= 2 : Q().boxOf(v) >= 3));
      ids = R().quests(day, langOf(cfg), { first, newLeft, recallable });
      h.quests = { key, ids };
    }
    // Stored once a day (about 60 bytes): another window may have stored its set first, which
    // is then the one shown everywhere.
    if (keep && t && sh.questsFor !== day) {
      sh.questsFor = day;
      const mine = ids;
      t.update((v) => (storedQuests(v?.quests, day) ? v : { ...valueOf(v), quests: { day, ids: mine } })).then(() => {
        const got = storedQuests(t.value?.quests, day);
        if (got && got.join() !== mine.join()) later();
      }, () => {});
    }
    return ids;
  }
  const questsDone = (entry) => questsToday().filter((id) => R().questDone(id, entry)).length;

  // ---- Hooks of main.js grade() and finish() ----

  /** A new session (main.js startSession): the combo goes on through the day's sessions, not into the next day. */
  function started(day, wait) {
    if (study.comboDay !== day) Object.assign(study, { combo: 0, comboDay: day, comboAt: 0 });
    Object.assign(study, { bestCombo: 0, newBadges: [], madeDay: false, perfect: false, xp0: R()?.dayXP(daysNow()[day]) ?? 0 });
    H().on = false;
    H().sheet = null;
    if (wait) Object.assign(study, { phase: "home", ex: null, recall: false, focus: "stage" });
  }

  /**
   * A grade, before its day entry is saved (main.js grade): the combo, the day's best combo
   * (b, once it is a combo of 3), a typed answer right the first time the word is asked (t),
   * and the quests done (q). Returns what the screen makes of it after the draw (celebrate).
   */
  function grading(entry, { g, first, requeued, learnt, day }) {
    if (study.comboDay !== day) Object.assign(study, { combo: 0, comboDay: day });
    const prev = study.combo | 0;
    study.combo = R().combo(prev, { g, first, requeued });
    study.bestCombo = Math.max(study.bestCombo | 0, study.combo);
    if (study.combo > prev) study.comboAt = Date.now();
    if (study.combo >= 3 && study.combo > (entry.b | 0)) entry.b = study.combo;
    if (g === "good" && first && !requeued && (study.result === "ok" || study.result === "typo")) {
      entry.t = (entry.t | 0) + 1;
      study.stats.t = (study.stats.t | 0) + 1;
    }
    const before = daysNow()[day];
    const q = questsDone(entry);
    if (q > (entry.q | 0)) entry.q = q;
    const milestone = study.combo > prev && (study.combo === 5 || study.combo % 10 === 0) ? study.combo : 0;
    const quest = q > (before?.q | 0);
    const met = (before?.n | 0) < goal() && (entry.n | 0) >= goal();
    return { xp: R().dayXP(entry) - R().dayXP(before), milestone, learnt, quest, met, note: milestone ? T("comboN", { n: milestone }) : met ? T("goalMet") : "" };
  }

  /** After the grade's draw: "+13" from the bar, a burst for a word learnt, the combo's notes. */
  function celebrate(fx) {
    if (!fx || !onStudy()) return;
    const box = $("panel");
    const anchor = box.querySelector(".hm-combo") || box.querySelector(".dr-steps") || box.querySelector(".st-prog") || box.querySelector(".st-lvl");
    if (fx.xp > 0) Fx()?.float(anchor, `+${fx.xp}`, "fx-xp");
    if (fx.learnt) {
      Fx()?.burst(box.querySelector(".st-note") || anchor);
      sfx("learnt");
    } else if (fx.milestone) {
      Fx()?.glow(box.querySelector(".hm-combo"), "--warn");
      sfx("combo");
    }
  }

  /**
   * The session's end, before the day is saved (main.js finish): a perfect session (5 or more
   * graded, every one right the first time) and the quests done. Returns the entry's changes.
   */
  function finishDay(entry) {
    const s = study.stats;
    const ch = {};
    // The summary says what the last card's note would ("Learnt ✓", "Combo ×10!"): not twice.
    study.note = "";
    study.finishedAt = Date.now();
    study.madeDay = !R().active(entry);
    study.perfect = study.graded.size >= 5 && s.c === s.n;
    if (study.perfect && !entry.p) ch.p = 1;
    const q = questsDone({ ...entry, d: 1, ...ch });
    if (q > (entry.q | 0)) ch.q = q;
    return ch;
  }

  /**
   * The session counted in trophies, once (its id: day, round and start), and the badges it
   * earned kept for the summary. Undo then the last card again finds the same id: nothing twice.
   */
  function finished(day) {
    const h = study.h;
    const t = h?.trophies;
    if (!t) return;
    const sid = `${day}/${study.round}/${study.started}`;
    const s = { perfect: !!study.perfect, typed: study.stats.t | 0, combo: study.bestCombo | 0 };
    // The day's quests kept with it, if Home never showed them (Home off).
    const qday = today();
    const qids = day === qday ? questsToday() : null;
    let newly = [];
    t.update((v0) => {
      const v = valueOf(v0);
      newly = [];
      // Counted already: here, or in another window that has finished one since (a page and a window).
      const counted = Array.isArray(v.sids) ? v.sids : [];
      if (v.sid === sid || counted.includes(sid)) return v;
      v.sessions = (v.sessions | 0) + 1;
      if (s.perfect) v.perfect = (v.perfect | 0) + 1;
      v.typed = (v.typed | 0) + s.typed;
      v.combo = Math.max(v.combo | 0, s.combo);
      v.sid = sid;
      v.sids = [...counted, sid].slice(-8);
      if (qids && !storedQuests(v.quests, qday)) v.quests = { day: qday, ids: qids };
      const r = R().evaluate(v, ctxNow(v));
      v.badges = r.badges;
      newly = r.newly;
      return v;
    }).then(() => {
      if (!newly.length) return;
      study.newBadges = newly;
      later();
    }, (e) => {
      h.tfail = e?.message || String(e);
      later();
    });
  }

  // ---- Parts shared by Home, the summary and Progress ----

  /** The goal's ring: `n` of `of`; once met, "✓ today" under the number (fitted after the draw: .hm-rn). */
  function ring(n, of, cls = "") {
    const met = n >= of;
    const r = el("div", `hm-ring${met ? " met" : ""}${cls ? ` ${cls}` : ""}`);
    r.style.setProperty("--hm-p", `${Math.min(1, of ? n / of : 0) * 100}%`);
    r.setAttribute("role", "img");
    r.setAttribute("aria-label", T("ring", { n: fmt(n), goal: fmt(of) }));
    r.append(el("div", "hm-ring-in", el("b", "hm-rn", `${fmt(n)}/${fmt(of)}`), el("small", "", met ? el("span", "hm-tick", "✓ ") : null, T("todayW"))));
    return r;
  }

  /** The week's days as dots: done filled, today hollow (amber while the streak waits on it), to come faded. */
  function weekDots(pop = false) {
    const day = today();
    const days = daysNow();
    const w = R().week(days, day, host.locale);
    const s = Q().streak(days, day);
    const row = el("span", "hm-dots");
    for (let i = 0; i < 7; i++) {
      const d = w.start + i;
      const e = days[d];
      const on = R().active(e);
      const cls = ["hm-dot", on ? "on" : "", d === day ? "today" : "", d === day && !on && s.atRisk ? "risk" : "", d > day ? "later" : "", d === day && on && pop ? "fx-pop" : ""];
      const dot = el("i", cls.filter(Boolean).join(" "));
      dot.title = `${dateOf(d, { weekday: "short", day: "numeric", month: "short" })} · ${T("cardsN", { n: fmt(e?.n | 0) })}`;
      row.append(dot);
    }
    row.setAttribute("aria-hidden", "true");
    return row;
  }

  /**
   * The week's days by their letter under the dots (Mon … Sun, or the locale's first day first),
   * today's in bold: the dots alone said neither which day was which nor which was today.
   */
  function dayLabels() {
    const day = today();
    const w = R().week(daysNow(), day, host.locale);
    const row = el("span", "hm-dlabels", ...[...Array(7).keys()].map((i) => el("span", w.start + i === day ? "today" : "", dateOf(w.start + i, { weekday: "narrow" }))));
    row.setAttribute("aria-hidden", "true");
    return row;
  }

  /** The 6 boxes of a word's memory as bars, filled to its box, with a mark after the 4th (known). */
  function pips(b) {
    const p = el("span", "hm-pips");
    p.title = T("memory", { b });
    p.setAttribute("role", "img");
    p.setAttribute("aria-label", p.title);
    for (let i = 1; i <= 6; i++) {
      p.append(el("i", i <= b ? "on" : ""));
      if (i === Q().KNOWN_BOX) p.append(el("b", "hm-pip-k"));
    }
    return p;
  }

  /** The word's picture, or its first letter in a round tile where it has none. */
  function picOrMono(e, cls) {
    const box = el("span", `${cls} emo sk-deco`);
    picInto(box, e);
    if (!box.childNodes.length) {
      box.classList.add("mono");
      box.classList.remove("emo");
      // The word's own colour, as on its page (wordpage.js).
      window.VocabWordPage?.tint(box, e);
      const m = el("span", "", [...S.written(e, pack, cfg)][0] || "?");
      m.lang = S.tagOf(pack, cfg);
      box.append(m);
    }
    box.setAttribute("aria-hidden", "true");
    return box;
  }

  const say = (e, b = null) => e && V.speak(S.spoken(e, pack, cfg), { pack, cfg, button: b });
  const details = (e) => e && host.openPanel("detail", { id: e.id, level: lvl.id, from: "study" });
  function sayBtn(e) {
    const b = sayButton((ev) => {
      ev?.stopPropagation?.();
      say(e, b);
    }, listenTo(e), "say hm-say", singleKeys() ? `${T("listen")} (S)` : T("listen"));
    return b;
  }

  // ---- Home ----

  /** The word of the day of the level, as the card and the tray show it (saved once a day from here too). */
  function wotd() {
    if (!words.length) return null;
    if (!daily || daily.day !== today() || !byId.has(daily.id)) readDaily();
    if (H().dailyFor !== today()) {
      H().dailyFor = today();
      saveDaily();
    }
    return byId.get(daily?.id) || null;
  }

  /** What Start would study: the session prepared, what is left of it, or the next round after a summary. */
  function pending() {
    if (study.phase === "home") return study.queue.slice();
    if (study.phase === "done") {
      const srs = srsNow();
      return Q().pick({ order, known, learning, srs, day: today(), size: Q().SESSION, newMax: Q().NEW_MAX }).filter((id) => byId.has(id));
    }
    return study.queue.slice(study.i);
  }

  /** Home's actions: Start (or Continue), Review known, the next level, worked out for the draw and the keys. */
  function actions(ids) {
    const mid = study.phase === "front" || study.phase === "back";
    const left = mid ? study.queue.length - study.i : ids.length;
    const anyKnown = words.some((w) => known.has(w.id));
    const next = nextLevelOf();
    // Mid-session (H from a card): Review known would drop it; Continue is the only way on.
    const acts = { primary: null, review: anyKnown && !sessionUnderWay() ? reviewKnown : null, next: next ? () => patchConfig({ [pack.system]: next.id }) : null, nextLabel: next ? T("nextLevel", { level: next.label }) : "" };
    if (left) {
      acts.primary = begin;
      acts.label = mid ? T("cont", { n: fmt(left) }) : left === 1 ? T("start1") : T("start", { n: fmt(left) });
    } else if (anyKnown) {
      acts.primary = reviewKnown;
      acts.label = T("review");
      acts.review = null;
    } else if (next) {
      acts.primary = acts.next;
      acts.label = acts.nextLabel;
      acts.next = null;
    }
    H().acts = acts;
    return acts;
  }
  /** Start or Continue: the session prepared begins, one under way goes on, a finished one starts the next round. */
  function begin() {
    const h = H();
    h.sheet = null;
    if (study.phase === "home") {
      h.on = false;
      study.started = Date.now();
      enter();
    } else if (study.phase === "done") startSession("learn", study.round + 1);
    else h.on = false;
    study.focusKey = "";
    paintStudy();
  }
  function reviewKnown() {
    startSession("review");
    paintStudy();
  }
  /** H: Home over the session, which stays as it is. */
  function goHome() {
    H().on = true;
    H().sheet = null;
    study.focusKey = "";
    window.VocabSpeech?.stop?.();
    paintStudy();
  }

  function bar() {
    const b = el("div", "st-bar g-apphead hm-bar");
    if (host.surface) b.append(appTitle(), screenTabs("study"));
    // No way back to the card up here: Home's primary button is already Continue (Enter).
    // On a page the keys are a small menu here, so the cards fill the window.
    b.append(levelPick(), el("span", "st-gap g-grow"), wide() ? keysPart("hm-kpop") : "", window.VocabSettings?.button() ?? "");
    return b;
  }

  /**
   * What is waiting: the words of the level due today (the Study tab's number, however many a
   * session takes), and the words of the session never reviewed (new, or marked learning).
   */
  function waiting(ids) {
    const srs = srsNow();
    return { due: Q().forecast(srs, today(), 1, levelIds())[0], neu: ids.filter((id) => !Q().valid(srs[id])).length };
  }

  /** The XP earned in all, a chip that opens Progress (P); the week's is in its tooltip. */
  function xpChip() {
    const days = daysNow();
    const xp = R().week(days, today(), host.locale);
    const all = R().total(days).xp;
    const xc = button("", () => host.openPanel("progress"), "hm-chip");
    xc.append(ico("bolt"), el("span", "", T("totalXP", { n: fmt(all) })));
    xc.setAttribute("aria-keyshortcuts", "P");
    xc.title = [T("totalTitle", { n: fmt(all), w: fmt(xp.total) }), `${T("progress")} (P)`].join("\n");
    return xc;
  }

  /** The hero of a window: the goal's ring, and beside it what is waiting, the streak's week and the two chips. */
  function hero(ids, fresh) {
    const day = today();
    const days = daysNow();
    const d = Q().dayEntry(days, day);
    const s = Q().streak(days, day);
    const { due, neu } = waiting(ids);
    const qs = questsToday();
    const done = qs.filter((id) => R().questDone(id, d)).length;
    const r = ring(d.n | 0, goal());
    const col = el("div", "hm-hcol");
    const caught = !ids.length && !(study.phase === "front" || study.phase === "back");
    if (levelDone() && caught) col.append(el("div", "hm-title", T("allKnown", { level: lvl.label })));
    else if (fresh && ids.length) col.append(el("div", "hm-title", T("letsBegin")), el("div", "hm-sub", T("newReady", { n: fmt(ids.length), level: lvl.label })));
    else if (caught) {
      col.append(el("div", "hm-title", T("doneToday")));
      const nx = Q().nextDue(srsNow(), day, levelIds());
      if (nx) col.append(el("div", "hm-sub", T(nx.n === 1 ? "nextWhen1" : "nextWhen", { n: fmt(nx.n), when: whenDay(nx.day) })));
    } else col.append(el("div", "hm-title", T(neu ? "dueNew" : "dueOnly", { d: fmt(due), a: fmt(neu) })));
    const streak = el("div", `hm-streak${s.atRisk ? " risk" : ""}`);
    // The week's dots once it has a day studied (a new week, a new user: the line says what to do).
    const week = R().week(days, day, host.locale);
    const any = [...Array(7).keys()].some((i) => R().active(days[week.start + i]));
    streak.append(ico("flame"), el("span", "hm-sn", s.n ? T(s.n === 1 ? "days1" : "daysN", { n: fmt(s.n) }) : T("startStreak")), any || s.n ? weekDots() : "");
    streak.title = [s.n ? T("streakN", { n: fmt(s.n) }) : T("startStreak"), s.atRisk ? T("keepIt") : ""].filter(Boolean).join("\n");
    col.append(streak);
    const chips = el("div", "hm-chips");
    const qc = button("", () => toggleSheet(), "hm-chip");
    qc.append(ico("target"), el("span", "", T("questsN", { d: fmt(done), n: fmt(qs.length) })));
    qc.setAttribute("aria-keyshortcuts", "Q");
    qc.title = `${T("quests")} (Q)`;
    if (done === qs.length) qc.classList.add("done");
    chips.append(qc, xpChip());
    col.append(chips);
    return el("div", "hm-hero", r, col);
  }

  /**
   * A page's focus: the day's session in large type, the date over it, its three figures (new
   * words, words to review, about how long) and one primary button, Start; Review known beside it.
   */
  function sessionPart(ids, fresh, acts) {
    const day = today();
    const mid = study.phase === "front" || study.phase === "back";
    const caught = !ids.length && !mid;
    let title = T(mid ? "pickUp" : "ready");
    let sub = "";
    if (levelDone() && caught) title = T("allKnown", { level: lvl.label });
    else if (caught) {
      title = T("doneToday");
      const nx = Q().nextDue(srsNow(), day, levelIds());
      if (nx) sub = T(nx.n === 1 ? "nextWhen1" : "nextWhen", { n: fmt(nx.n), when: whenDay(nx.day) });
    } else if (fresh && ids.length) {
      title = T("letsBegin");
      sub = T("newReady", { n: fmt(ids.length), level: lvl.label });
    }
    const s = el("section", "hm-session");
    s.append(el("div", "hm-eyebrow", dateOf(day, { weekday: "long", day: "numeric", month: "long" })), el("h2", "hm-head", title));
    if (sub) s.append(el("p", "hm-lede", sub));
    if (ids.length) {
      // The session's own words: never reviewed, and the rest; the level's due count in the tooltip.
      const { due, neu } = waiting(ids);
      // About 20 s a card, from a classic card to a word typed.
      const mins = Math.max(1, Math.round(ids.length / 3));
      const fig = (n, label, tip = "") => {
        const f = el("div", "hm-fig", el("b", "", n), el("span", "", label));
        if (tip) f.title = tip;
        return f;
      };
      s.append(el("div", "hm-figs", fig(fmt(neu), T("newWords")), fig(fmt(ids.length - neu), T("toReview"), T("dueOnly", { d: fmt(due) })), fig(`~${fmt(mins)}`, T(mins === 1 ? "min1" : "mins"))));
    }
    s.append(actsPart(acts, true));
    return s;
  }

  /**
   * A page's quiet column: the day's goal as a line, the streak and its week, the quests, the
   * word map taking the height left, the badges. Sections apart by thin lines, no cards.
   */
  function asidePart() {
    const day = today();
    const days = daysNow();
    const d = Q().dayEntry(days, day);
    const g = goal();
    const n = d.n | 0;
    const met = n >= g;
    // The goal: its line fills from where it was, as the ring of a window does (fillRing).
    const gb = el("div", `bar hm-gbar${met ? " met" : ""}`, el("i"));
    gb.style.setProperty("--hm-p", `${Math.min(1, g ? n / g : 0) * 100}%`);
    gb.setAttribute("role", "img");
    gb.setAttribute("aria-label", T("ring", { n: fmt(n), goal: fmt(g) }));
    const left = g - n;
    const goalSec = el("section", "hm-sec hm-goal", el("div", "hm-sh", el("h3", "", T("todayH")), el("b", "hm-gn", T("cardsOf", { n: fmt(n), goal: fmt(g) }))), gb,
      el("div", `hm-faint${met ? " hm-met" : ""}`, met ? el("span", "hm-tick", "✓ ") : null, met ? T("goalMet") : T(left === 1 ? "goalLeft1" : "goalLeft", { n: fmt(left) })));
    const s = Q().streak(days, day);
    const best = Q().best(days);
    const sh = el("h3", "hm-sn", ico("flame"), el("span", "", s.n ? T("streakN", { n: fmt(s.n) }) : T("startStreak")));
    sh.title = [s.n ? T("streakN", { n: fmt(s.n) }) : T("startStreak"), s.atRisk ? T("keepIt") : ""].filter(Boolean).join("\n");
    const streakSec = el("section", `hm-sec hm-streak2${s.atRisk ? " risk" : ""}`, el("div", "hm-sh", sh, xpChip()), weekDots(), dayLabels(),
      s.atRisk ? el("div", "hm-risk", T("keepIt")) : best > 1 ? el("div", "hm-faint", T("bestN", { n: fmt(best) })) : null);
    const qs = questsToday();
    const qd = qs.filter((id) => R().questDone(id, d)).length;
    const qSec = el("section", "hm-sec hm-qsec", el("div", "hm-sh", el("h3", "", ico("target"), el("span", "", T("quests"))), el("span", `hm-qn${qd === qs.length ? " done" : ""}`, `${fmt(qd)}/${fmt(qs.length)}`)), questsPart(true));
    qSec.title = `${T("quests")} (Q)`;
    return el("aside", "hm-aside", goalSec, streakSec, qSec, window.VocabMap?.card({ fit: true }) || null, badgesPart());
  }

  /** The word of the day: a strip (narrow) or a section of a page's focus. */
  function wotdPart(e, big) {
    if (!e) return null;
    const w = S.headword(e, pack, cfg, { ruby: cfg.reading === "shown" });
    w.classList.add("hm-w");
    const rd = cfg.reading === "shown" ? readingUnlessWord(e) : "";
    const m = S.meaning(e.m, cfg);
    const mn = el("span", "hm-mn", m.text);
    mn.lang = m.lang;
    if (!big) {
      const strip = el("div", "hm-wotd sk-deco");
      strip.title = `${T("wotd")} · ${T("details")} (D)`;
      const rdn = rd && pack.script === "Latn" ? el("span", "hm-rd rd", rd) : null;
      strip.append(picOrMono(e, "hm-pic"), el("span", "hm-wtext", w, rdn, mn), sayBtn(e));
      strip.addEventListener("click", (ev) => !ev.target?.closest?.("button") && details(e));
      return strip;
    }
    // Under the session, apart by a line: its date is the session's, over it.
    const card = el("section", "hm-wcard sk-deco");
    card.append(el("h3", "hm-eyebrow", T("wotd")));
    const head = el("div", "hm-whead", picOrMono(e, "hm-pic big"), el("div", "hm-wtext", el("div", "hm-wline", w, sayBtn(e)), rd ? el("span", "hm-rd rd", rd) : null, mn));
    card.append(head);
    if (cfg.examples !== false && e.x) {
      const sx = sayButton(() => V.speak(S.spokenSentence(e.x, pack, cfg), { pack, cfg, sentence: true }), T("listenEx"));
      card.append(el("blockquote", "ex hm-ex", el("p", "s", sx, S.sentence(e.x, e, pack, cfg))));
    }
    const st = stateOf(e.id);
    const learn = st === "new" ? keyed(button(T("learnThis"), () => learnIt(e), "btn"), "L") : el("span", "hm-state", T(st === "known" ? "knownIt" : "learningIt"));
    card.append(el("div", "hm-wacts", learn, keyed(button(T("details"), () => details(e), "btn link"), "D")));
    return card;
  }
  function learnIt(e) {
    if (!e || stateOf(e.id) !== "new") return;
    setWord(e.id, "learning");
    paintStudy();
  }

  /** The quests as chips (narrow), as rows with bars (a page or the sheet). */
  function questsPart(rows) {
    const entry = Q().dayEntry(daysNow(), today());
    const qs = questsToday();
    if (!rows) {
      const row = el("div", "hm-quests");
      row.setAttribute("aria-label", T("quests"));
      for (const id of qs) {
        const [have, need] = R().questProgress(id, entry);
        const done = have >= need;
        const c = el("span", `hm-q${done ? " done" : ""}`, ico(R().questIcon(id)), el("span", "", `${fmt(have)}/${fmt(need)}`), done ? el("span", "hm-qtick", "✓") : null);
        c.title = `${R().questName(id)} · ${fmt(have)}/${fmt(need)}`;
        row.append(c);
      }
      return row;
    }
    const list = el("ul", "hm-qlist");
    for (const id of qs) {
      const [have, need] = R().questProgress(id, entry);
      const done = have >= need;
      const b = el("div", "bar hm-qbar", el("i"));
      b.firstChild.style.width = `${(have / need) * 100}%`;
      list.append(el("li", `hm-qrow${done ? " done" : ""}`, ico(R().questIcon(id), "hm-qi"),
        el("div", "hm-qmain", el("div", "hm-qname", R().questName(id), el("span", "hm-qn", done ? "✓" : `${fmt(have)}/${fmt(need)}`)), b),
        el("span", "hm-qxp", T("questXP"))));
    }
    return list;
  }

  function toggleSheet(on = !H().sheet) {
    H().sheet = on ? "quests" : null;
    paintStudy();
  }
  function sheet() {
    if (H().sheet !== "quests") return null;
    const close = button("", () => toggleSheet(false), "st-icon g-icon-btn hm-x");
    close.append(ico("close"));
    close.title = `${T("close")} (Esc)`;
    close.setAttribute("aria-label", T("close"));
    const s = el("div", "hm-sheet", el("div", "hm-sheet-h", el("b", "", ico("target"), " ", T("quests")), close), questsPart(true));
    s.setAttribute("role", "dialog");
    s.setAttribute("aria-label", T("quests"));
    return s;
  }

  /** Home's banner for a user from before 0.8: the badges their progress earned. */
  function banner() {
    if (!retroShown()) return null;
    const t = trophies();
    const n = t.retro.length;
    const see = keyed(button(T("see"), () => {
      seeRetro();
      host.openPanel("progress");
    }, "btn link"), "P");
    const x = button("", seeRetro, "st-icon g-icon-btn hm-x");
    x.append(ico("close"));
    x.title = T("dismiss");
    x.setAttribute("aria-label", T("dismiss"));
    const icons = el("span", "hm-bicons emo", ...t.retro.slice(0, 3).map((id) => R().badge(id)?.emoji || ""));
    icons.setAttribute("aria-hidden", "true");
    return el("div", "hm-banner sk-deco", icons, el("span", "hm-btext", n === 1 ? T("retro1") : T("retro", { n: fmt(n) })), see, x);
  }

  function actsPart(acts, big) {
    const row = el("div", `hm-acts${big ? " big" : ""}`);
    if (acts.primary) {
      const p = keyed(button("", acts.primary, "btn primary hm-start"), "Enter", "↵");
      p.prepend(el("span", "hm-play", ""), el("span", "", acts.label));
      p.querySelector(".hm-play").innerHTML = PLAY_SVG;
      row.append(p);
    }
    if (acts.review) {
      const r = keyed(button(T("review"), acts.review, "btn"), "R");
      r.prepend(ico("review"));
      row.append(r);
    }
    if (acts.next && !acts.primary) row.append(button(acts.nextLabel, acts.next, "btn"));
    return row;
  }

  /** The keys of Home, for the side card on a page. */
  function keysPart(cls) {
    const keys = [["↵", T("startK")], ["R", T("review")], ["S", T("listen")], ["D", T("details")], ["Q", T("quests")], ["P", T("progress")], [",", T("menu")], ["Esc", T("wordList")]];
    return window.VocabMap?.keys(keys, cls) || el("section", "hm-card hm-keys", el("h3", "", T("keys")), el("dl", "st-keys", ...keys.flatMap(([k, t]) => [el("dt", "", el("kbd", "", k)), el("dd", "", t)])));
  }

  /** Badges that could not be read: said as an error, not in faint text. */
  function failLine(msg) {
    const p = errNote(T("badgesFailed"), msg);
    // Open the badges again: a refused read is often the moment's (the store busy).
    p.append(" ", button(T("tryAgain"), () => {
      const h = study.h;
      if (!h) return;
      h.tfail = "";
      open(h, h.lang || langOf(cfg));
      later();
    }, "btn link"));
    return p;
  }

  /** Recent badges (a page's side column), or why there are none. */
  function badgesPart() {
    const card = el("section", "hm-sec hm-badges");
    const all = button(T("allBadges"), () => host.openPanel("progress"), "btn link hm-all");
    card.append(el("h3", "", T("badges"), all));
    if (study.h?.tfail) return card.append(failLine(study.h.tfail)), card;
    // Until the badges earned so far are worked out (trophies opening, its backfill on its way):
    // grey tiles, not "your first badge comes…" to someone who has earned some.
    if (!Array.isArray(trophies()?.retro)) {
      const sk = el("div", "hm-brow", ...[0, 1, 2].map(() => el("div", "hm-badge", el("i", "hm-sk bc"), el("i", "hm-sk bn"))));
      sk.setAttribute("aria-busy", "true");
      sk.setAttribute("aria-label", T("loading"));
      return card.append(sk), card;
    }
    const got = Object.entries(trophies()?.badges || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (!got.length) return card.append(el("p", "hm-faint", T("noBadges"))), card;
    card.append(el("div", "hm-brow", ...got.map(([id]) => {
      const b = R().badge(id);
      const art = el("span", "hm-bc emo sk-deco", b?.emoji || "🏅");
      art.setAttribute("aria-hidden", "true");
      const tile = el("div", "hm-badge", art, el("span", "hm-bn", b?.name() || id));
      tile.title = b?.hint() || "";
      return tile;
    })));
    return card;
  }

  /** Home, drawn from `study` as it is. */
  function draw(box) {
    const root = document.documentElement;
    root.removeAttribute("data-revealed");
    Fx()?.sync();
    study.drawnDay = today();
    backfill();
    questsToday(true);
    const had = box.contains?.(document.activeElement) ?? false;
    const ids = pending();
    const fresh = !Object.keys(srsNow()).length && !Object.keys(daysNow()).length;
    const big = wide();
    const acts = actions(ids);
    const e = wotd();
    const main = el("div", `st-main hm${big ? " big" : ""}`);
    main.tabIndex = -1;
    const err = study.err ? errNote(study.err, study.errDetail) : null;
    if (!big) {
      // The word map fills the room a window leaves between the quests and Start (gone in a low one).
      main.append(...[banner(), hero(ids, fresh), wotdPart(e, false), questsPart(false), window.VocabMap?.card(), err, actsPart(acts, false)].filter(Boolean));
    } else {
      // A page: one focus, the day's session in large type with Start, the word of the day under
      // it; beside it a quiet column (asidePart). Grouped by space and thin lines, not cards
      // (screen.css .hm-page). The map takes the column's height left, its squares sized to fill
      // it, so Home fits the window; where the window is too low for that, the page scrolls.
      main.append(el("div", "hm-page", ...[banner(), err,
        el("div", "hm-split", el("div", "hm-focus", sessionPart(ids, fresh, acts), wotdPart(e, true)), asidePart())].filter(Boolean)));
    }
    const { live } = studyShell(box, bar(), el("div", "st-body", main), sheet(), window.VocabSettings?.draw());
    fillRing(box.querySelector(".hm-hero .hm-ring, .hm-gbar"));
    const d = Q().dayEntry(daysNow(), today());
    const { due, neu } = waiting(ids);
    tell(live, T(neu ? "live" : "liveDue", { d: fmt(due), a: fmt(neu), n: fmt(d.n), goal: fmt(goal()) }));
    const fk = `home/${study.key}/${study.phase}/${H().sheet || ""}`;
    if (fk !== study.focusKey || had) {
      study.focusKey = fk;
      (box.querySelector(".hm-sheet .hm-x") || main).focus?.({ preventScroll: true });
    }
    for (const w of box.querySelectorAll(".hm-w")) if (w.offsetParent) S.fitText(w, 14);
    for (const n of box.querySelectorAll(".hm-rn")) if (n.offsetParent) S.fitText(n, 11);
    window.VocabSettings?.after(box);
    return true;
  }

  /** While the study states open, the first time: Home's shape in grey (static, no shimmer). */
  function skeleton(box) {
    const p = el("p", "st-live", T("loading"));
    const blocks = el("div", "st-main hm hm-skel", el("div", "hm-hero", el("i", "hm-sk ring"), el("div", "hm-hcol", el("i", "hm-sk l1"), el("i", "hm-sk l2"), el("i", "hm-sk l3"))), el("i", "hm-sk strip"), el("i", "hm-sk btn"));
    blocks.setAttribute("aria-busy", "true");
    blocks.setAttribute("role", "status");
    blocks.setAttribute("aria-label", T("loading"));
    studyShell(box, studyBarless(), p, blocks);
    return true;
  }

  // ---- The summary ----

  /** The end of a session that graded something; null leaves main.js's "All caught up". */
  function summary() {
    const s = study.stats;
    if (!s.n) return null;
    const box = el("div", "done-card st-done hm-sum");
    const day = today();
    const srs = srsNow();
    const sid = `${study.day}/${study.round}/${study.started}`;
    const first = H().sumFor !== sid;
    H().sumFor = sid;
    const acc = s.c / s.n;
    const title = acc >= 1 ? "flawless" : acc >= 0.8 ? "great" : acc >= 0.5 ? "good" : "tough";
    const xp = Math.max(0, R().dayXP(daysNow()[study.day]) - (study.xp0 | 0));
    const xpNum = el("b", "hm-xpn");
    // Counting up for a moment after the session's end, resumed where it was by a redraw.
    if (Fx()) Fx().countUp(xpNum, xp, study.finishedAt || 0);
    else xpNum.textContent = fmt(xp);
    const xpLine = el("div", "hm-xp", ico("bolt", "", 22), el("span", "hm-xpv", "+", xpNum), el("span", "hm-xpu", "XP"));
    xpLine.setAttribute("aria-label", T("xpGained", { n: fmt(xp) }));
    const accRing = el("span", "hm-mring");
    accRing.style.setProperty("--hm-p", `${acc * 100}%`);
    // Only what the session has to show: a combo from 3 (as the chip), words learnt, or else the new ones met.
    const best = study.bestCombo | 0;
    const stats = el("div", "hm-mini",
      el("span", "hm-ms", accRing, T("rightFirst", { c: fmt(s.c), n: fmt(s.n) })),
      best >= 3 ? el("span", "hm-ms", ico(R().COMBO_ICON), T("bestCombo", { n: fmt(best) })) : null,
      s.k ? el("span", "hm-ms", el("b", "", "✓"), T("learntN", { n: fmt(s.k) }))
        : s.a ? el("span", "hm-ms", ico("sprout"), T(s.a === 1 ? "newMet1" : "newMet", { n: fmt(s.a) })) : null);
    const streak = Q().streak(daysNow(), day);
    const sline = el("div", "hm-sline", ico("flame"), el("span", "", streak.n ? T("streakN", { n: fmt(streak.n) }) : T("startStreak")), weekDots(first && study.madeDay));
    box.append(el("div", "hm-eyebrow", T("sessionDone")), el("b", `d-title hm-stitle ${title}`, T(title)), xpLine, stats, sline);
    const nb = study.newBadges || [];
    if (nb.length) {
      const b = R().badge(nb[0]);
      const shine = H().badgeFor !== sid;
      H().badgeFor = sid;
      const art = el("span", "emo hm-nbe", b?.emoji || "🏅");
      art.setAttribute("aria-hidden", "true");
      const line = el("div", `hm-newbadge sk-deco${shine ? " fx-shine" : ""}`, art, el("span", "", T("newBadge", { name: b?.name() || nb[0] })), nb.length > 1 ? el("small", "", T("andMore", { n: fmt(nb.length - 1) })) : null);
      line.title = nb.map((id) => R().badge(id)?.name() || id).join(", ");
      line.addEventListener("click", () => host.openPanel("progress"));
      box.append(line);
      if (shine) sfx("badge");
    }
    const missed = [...study.again.keys()].map((id) => byId.get(id)).filter(Boolean);
    if (missed.length) {
      const chips = el("div", "hm-watch-row", ...missed.slice(0, 6).map((w) => {
        const name = button("", () => details(w), "hm-wchip");
        const t = el("span", "", S.written(w, pack, cfg));
        t.lang = S.tagOf(pack, cfg);
        name.append(t);
        name.title = `${S.written(w, pack, cfg)}: ${S.meaning(w.m, cfg).text}`;
        const sb = sayButton(() => say(w, sb), listenTo(w), "say hm-say", T("listen"));
        return el("span", "hm-wpair", name, sb);
      }));
      box.append(el("div", "hm-watch", el("span", "hm-wlab", T("watch")), chips));
    }
    const due = Q().nextDue(srs, day, levelIds());
    if (due) box.append(el("span", "d-sub", T(due.n === 1 ? "nextWhen1" : "nextWhen", { n: fmt(due.n), when: whenDay(due.day) })));
    if (study.started) box.append(el("span", "d-sub faint", took(Date.now() - study.started)));
    const more = pending();
    const acts = el("div", "d-acts2 hm-sacts");
    if (more.length) acts.append(keyed(button(T("more", { n: fmt(more.length) }), () => (startSession("learn", study.round + 1), paintStudy()), "btn primary"), "Enter", "↵"));
    acts.append(keyed(button(T("home"), goHome, more.length ? "btn" : "btn primary"), "H"), button(T("wordList"), () => host.openPanel("all"), "btn"));
    box.append(acts);
    // A drill of the words missed, a round of a game (difficult.js), on a screen.
    if (host.surface) box.append(window.VocabDifficult?.summaryActs() || "");
    return box;
  }

  // ---- The card's extras ----

  /** The combo in the bar, from 3; hot (the flame, amber) from 10. It pops when it grows. */
  function comboChip() {
    const n = study.comboDay === today() ? study.combo | 0 : 0;
    if (n < 3 || study.phase === "done" || showing()) return null;
    const hot = n >= 10;
    const pop = Date.now() - (study.comboAt || 0) < 400;
    const chip = el("span", `hm-combo${hot ? " hot" : ""}${pop ? " pop" : ""}`, hot ? ico("flame") : null, `×${fmt(n)}`);
    chip.title = T("comboTitle", { n: fmt(n) });
    chip.setAttribute("aria-label", chip.title);
    return chip;
  }

  /**
   * The goal's ring fills from where it was the last time Home showed (a session in between):
   * its old value laid out first, so the change to the new one is the CSS transition.
   */
  function fillRing(r) {
    const now = r?.style?.["--hm-p"] ?? r?.style?.getPropertyValue?.("--hm-p");
    const was = H().ringP;
    H().ringP = now;
    if (!r || was == null || was === now || Fx()?.calm()) return;
    r.style.setProperty("--hm-p", was);
    void r.offsetWidth;
    r.style.setProperty("--hm-p", now);
  }

  /**
   * After a card's draw: its memory in the corner, and the calm mark. In a narrow window the bar
   * has no room for the combo (the Vietnamese tabs would wrap): it goes on the card, by its kind.
   */
  function after(box) {
    Fx()?.sync();
    const e = cur();
    if (!e || study.phase === "done" || showing()) return;
    const tags = box.querySelector(".st-card .st-tags");
    const chip = box.querySelector(".st-bar .hm-combo");
    if (chip && tags && !wide()) tags.append(chip);
    const v = srsNow()[e.id];
    if (!tags || !Q().valid(v) || study.ex?.kind === "intro") return;
    tags.append(pips(Q().boxOf(v)));
  }

  // ---- Keys ----

  const letterOf = (ev) => {
    const code = ev.code || "";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    return /^[a-z]$/i.test(ev.key || "") ? ev.key.toLowerCase() : null;
  };

  /**
   * Home's keys, the summary's H and P, and H on a card (not where letters place tiles or pick
   * tones). On Home every other letter is used up: none reaches a card under it. True when used.
   */
  function key(ev) {
    const k = ev.key || "";
    const letter = letterOf(ev);
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (showing()) {
      if (H().sheet && (k === "Escape" || letter === "q")) {
        if (!ev.repeat) toggleSheet(false);
        return true;
      }
      if ((k === " " || k === "Enter") && t?.closest?.("button, a")) return false;
      if (ev.repeat && k.length === 1) return true;
      const acts = H().acts || {};
      const e = byId.get(daily?.id);
      if (k === "Enter" || k === " ") {
        if (ev.repeat) return true;
        acts.primary?.();
        return true;
      }
      if (k === "Escape") return host.openPanel("all"), true;
      if (letter === "r") return acts.review?.(), true;
      if (letter === "s") return say(e, $("panel").querySelector(".hm-wotd .hm-say, .hm-wcard .hm-say")), true;
      if (letter === "d") return details(e), true;
      if (letter === "l") return learnIt(e), true;
      if (letter === "q") return toggleSheet(), true;
      if (letter === "p") {
        // The banner's See (P): seen, as its click makes it.
        if (retroShown()) seeRetro();
        return host.openPanel("progress"), true;
      }
      // U, K, L and the rest belong to a card, which is not showing.
      return k.length === 1 || letter != null;
    }
    if (study.phase === "done") {
      if (letter === "h") return !ev.repeat && goHome(), true;
      if (letter === "p") return host.openPanel("progress"), true;
      return false;
    }
    const ex = study.ex;
    const lettersPlace = study.phase === "front" && ex && !ex.classic && (ex.kind === "tiles" || ex.kind === "tone");
    if (letter === "h" && !lettersPlace && cur()) {
      if (!ev.repeat) goHome();
      return true;
    }
    return false;
  }

  return { STR, H, wanted, showing, open, started, grading, celebrate, finishDay, finished, draw, skeleton, summary, comboChip, after, key, goHome, begin, ring, weekDots, pips, questsToday, ctxNow, backfill, pending, later };
})();
