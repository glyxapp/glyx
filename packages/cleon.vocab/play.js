// The Play tab (route "play", between Study and Words): practice games that never move the
// review states. A hub of four tiles (a 60-second Speed round, Match pairs, Fix the difficult
// words, Review known), the games, and their results. games.js has the rules; this file draws
// them and keeps everything a game is at in `play`, so any redraw (a state echo, the voices, a
// resize) draws the same board, the same question and the same place on the clock.
//
// No timer. The Speed round's clock is a CSS animation (vocab.css gm-time, 60 s) whose
// animation-delay is minus the time played, worked out from timestamps with the paused spans
// taken off, so a redraw resumes it where it was; its animationend ends the round. It stands
// still while the page or the app is hidden (html[data-hidden]) and while the Paused overlay is
// up. Match pairs has no clock on screen: its time is its first pick to its last pair.
//
// What a round writes, once, at its end: the day's game count (days:<lang>, the entry's g, whole,
// with the quests it completes), the words missed or got right again (misses:<lang>, difficult.js),
// a record only when it is beaten (best:<lang>, compare and set), and a badge it earns (trophies).
// A round quit (Esc twice) writes nothing; a Speed round with no right answer writes its misses
// only (no game, quest or XP). Words are spoken only from a key or a click (S, 🔊).
window.VocabPlay = (() => {
  const STR = {
    playTab: { en: "Play", vi: "Chơi" },
    games: { en: "Games", vi: "Trò chơi" },
    speed: { en: "Speed round", vi: "Thi tốc độ" },
    speedSub: { en: "As many as you can in 60 s", vi: "Trả lời càng nhiều càng tốt trong 60 giây" },
    match: { en: "Match pairs", vi: "Ghép cặp" },
    matchSub: { en: "Words to meanings", vi: "Ghép từ với nghĩa" },
    matchSubR: { en: "Words to readings", vi: "Ghép từ với cách đọc" },
    fix: { en: "Fix difficult words", vi: "Luyện từ hay sai" },
    fixN: { en: "{n} words", vi: "{n} từ" },
    fix1: { en: "1 word", vi: "1 từ" },
    fixNone: { en: "No difficult words yet", vi: "Chưa có từ hay sai" },
    reviewKnown: { en: "Review known", vi: "Ôn từ đã thuộc" },
    reviewN: { en: "{n} known words", vi: "{n} từ đã thuộc" },
    reviewNone: { en: "Know a word first", vi: "Cần có từ đã thuộc" },
    tooFew: { en: "Needs a few more words", vi: "Cần thêm vài từ" },
    poolYours: { en: "Your words", vi: "Từ của bạn" },
    poolLevel: { en: "Whole level", vi: "Cả cấp" },
    poolDifficult: { en: "Difficult", vi: "Từ hay sai" },
    poolTitle: { en: "Words the games use (P): {list}", vi: "Từ dùng trong trò chơi (P): {list}" },
    starter: { en: "First 40 words of {level} · study to play with yours", vi: "40 từ đầu của {level} · học thêm để chơi với từ của bạn" },
    starterFull: { en: "Playing with the first 40 words of {level}. Study to make the games yours", vi: "Đang chơi với 40 từ đầu của {level}. Học thêm để trò chơi dùng từ của bạn" },
    today: { en: "Today:", vi: "Hôm nay:" },
    qStudy: { en: "Study", vi: "Học" },
    qGame: { en: "Play a game", vi: "Chơi một ván" },
    toFix: { en: "{n} to fix", vi: "{n} từ cần luyện lại" },
    finishFirst: { en: "Finish the session first", vi: "Học xong phiên này trước đã" },
    paused: { en: "Paused", vi: "Tạm dừng" },
    pausedSub: { en: "The clock is stopped", vi: "Đồng hồ đang dừng" },
    resume: { en: "Resume", vi: "Tiếp tục" },
    quit: { en: "Quit", vi: "Thoát" },
    newRecord: { en: "New record!", vi: "Kỷ lục mới!" },
    record: { en: "Record: {n}", vi: "Kỷ lục: {n}" },
    recordShort: { en: "Record {n}", vi: "Kỷ lục {n}" },
    noRecord: { en: "No record yet", vi: "Chưa có kỷ lục" },
    firstRecord: { en: "Your first record", vi: "Kỷ lục đầu tiên của bạn" },
    mistakes: { en: "{n} mistakes", vi: "{n} lỗi" },
    mistakes1: { en: "1 mistake", vi: "1 lỗi" },
    mistakes0: { en: "No mistakes", vi: "Không lỗi nào" },
    pairsOf: { en: "{i}/{n}", vi: "{i}/{n}" },
    perMin: { en: "{n} words a minute", vi: "{n} từ mỗi phút" },
    accuracy: { en: "{n}% right", vi: "Đúng {n}%" },
    bestCombo: { en: "×{n} best combo", vi: "×{n} chuỗi dài nhất" },
    points: { en: "points", vi: "điểm" },
    notCounted: { en: "No score: this round doesn't count", vi: "Không có điểm: lượt này không được tính" },
    playAgain: { en: "Play again", vi: "Chơi lại" },
    drillMissed: { en: "Drill missed", vi: "Luyện từ sai" },
    backGames: { en: "Back to games", vi: "Về trò chơi" },
    missed: { en: "Missed", vi: "Trả lời sai" },
    unsaved: { en: "Could not save your records.", vi: "Chưa lưu được kỷ lục." },
    tryAgain: { en: "Try again", vi: "Thử lại" },
    back: { en: "Back", vi: "Quay lại" },
    listen: { en: "Listen", vi: "Nghe" },
    byMeaning: { en: "Meaning", vi: "Nghĩa" },
    byReading: { en: "Reading", vi: "Cách đọc" },
    pairsBy: { en: "Pair words with (R)", vi: "Ghép từ với (R)" },
    records: { en: "Records", vi: "Kỷ lục" },
    rSpeed: { en: "Speed round · {level}", vi: "Thi tốc độ · {level}" },
    rMatch: { en: "Match {n} pairs · {level}", vi: "Ghép {n} cặp · {level}" },
    rGames: { en: "Games today", vi: "Ván hôm nay" },
    keys: { en: "Shortcuts", vi: "Phím tắt" },
    kStart: { en: "Start a game", vi: "Bắt đầu trò chơi" },
    kListen: { en: "Hands-free listening", vi: "Nghe rảnh tay" },
    kMove: { en: "Move, then start", vi: "Di chuyển rồi bắt đầu" },
    kPool: { en: "Words used", vi: "Từ dùng để chơi" },
    kTabs: { en: "Study · Play · Words", vi: "Học · Chơi · Danh sách" },
    kStudy: { en: "Back to study", vi: "Về trang học" },
    kPick: { en: "Pick a word, then its meaning", vi: "Chọn từ, rồi chọn nghĩa" },
    kPickR: { en: "Pick a word, then how it is read", vi: "Chọn từ, rồi chọn cách đọc" },
    kAnswer: { en: "Answer", vi: "Trả lời" },
    kPause: { en: "Pause", vi: "Tạm dừng" },
    difficult: { en: "Difficult words", vi: "Từ hay sai" },
    drillThese: { en: "Drill these ({n})", vi: "Luyện các từ này ({n})" },
    diffEmpty: { en: "Words you miss in games or sessions gather here", vi: "Từ bạn trả lời sai sẽ hiện ở đây" },
    recordOn: { en: "{n} · {date}", vi: "{n} · {date}" },
    newBadge: { en: "New badge: {name}", vi: "Huy hiệu mới: {name}" },
    liveHub: { en: "Games: Speed round, Match pairs, Fix difficult words, Review known. Keys 1 to 4", vi: "Trò chơi: Thi tốc độ, Ghép cặp, Luyện từ hay sai, Ôn từ đã thuộc. Phím 1 đến 4" },
    liveMatch: { en: "Match pairs: {i} of {n} matched, {m}", vi: "Ghép cặp: đã ghép {i}/{n}, {m}" },
    liveSpeed: { en: "{kind} {q}. Score {s}", vi: "{kind} {q}. Điểm {s}" },
    liveRes: { en: "Round over. {s}", vi: "Hết lượt. {s}" },
    timeUp: { en: "Time's up", vi: "Hết giờ" },
    cleared: { en: "Board cleared", vi: "Đã ghép xong" },
    score: { en: "Score", vi: "Điểm" },
    comboTitle: { en: "{n} right in a row: each right answer is worth {m}", vi: "Đúng {n} lần liên tiếp: mỗi câu đúng được {m} điểm" },
    right: { en: "Right", vi: "Đúng" },
    tabsTitle: { en: "{name} ([ and ] switch tabs)", vi: "{name} ([ và ] để chuyển tab)" },
    wordsTab: { en: "Words", vi: "Danh sách từ" },
    studyTab: { en: "Study", vi: "Học" },
    loading: { en: "Loading…", vi: "Đang tải…" },
    openFailed: { en: "Could not read your progress. Try again.", vi: "Không đọc được tiến độ học. Hãy thử lại." },
    packFailed: { en: "Could not load the words of this language", vi: "Không tải được bộ từ của ngôn ngữ này" },
  };
  const T = host.strings(STR);
  const G = () => window.VocabGames;
  const D = () => window.VocabDrills;
  const R = () => window.VocabRewards;
  const Fx = () => window.VocabFx;
  const sfx = (name) => window.VocabSfx?.play(name);
  const svg = (d, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  /** The tabs' icons, in one stroke: a card being studied, a game pad, a list. */
  const ICON = {
    study: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 10h8M8 14h5"/>',
    play: '<path d="M7.5 8h9a4.5 4.5 0 0 1 4.4 5.4l-.6 3a2.5 2.5 0 0 1-4.4 1L14.5 16h-5l-1.4 1.4a2.5 2.5 0 0 1-4.4-1l-.6-3A4.5 4.5 0 0 1 7.5 8z"/><path d="M8 11v3M6.5 12.5h3"/><path d="M15.5 12h.01M17.5 13.5h.01"/>',
    all: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  };
  const BACK = '<path d="M15 6l-6 6l6 6"/>';
  /** The hub's tiles, in their order and keys. */
  const TILES = [
    { id: "speed", icon: "bolt", series: 3 },
    { id: "match", icon: "puzzle", series: 4 },
    { id: "fix", icon: "target", series: 1 },
    { id: "review", icon: "review", series: 2 },
  ];
  const POOLS = ["yours", "level", "difficult"];
  const SPEED_MS = 60000;

  /** Everything the tab shows, kept across draws. */
  const play = { view: "hub", pool: "yours", at: -1, by: "meaning", match: null, speed: null, res: null, unsaved: "", focusKey: "", seq: 0 };

  const onPlay = () => host.mode === "panel" && host.route?.name === "play";
  const wide = () => host.size?.w === "half" || host.size?.w === "full";
  const cjk = () => pack.script !== "Latn";
  const levelId = () => `${pack.system}-${lvl.id}`;
  const later = () => onPlay() && vocab.invalidate("study");
  /** Draws the tab again when it is the one showing (not while hidden: the SDK draws on return). */
  const paint = () => onPlay() && !!pack && document.visibilityState !== "hidden" && (draw($("panel")), true);
  const dateOf = (d) => new Intl.DateTimeFormat(host.locale, { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(d * 864e5));
  function secs(ms) {
    const s = Math.max(0, ms) / 1000;
    try {
      return new Intl.NumberFormat(host.locale, { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(s);
    } catch {
      return `${s.toFixed(1)} s`;
    }
  }

  // ---- The records state ----

  /** Opens `best:<lang>` beside the study states (main.js openStudy); a failure never blocks a game. */
  function open(h, lang) {
    host.state("best", { key: `best:${lang}`, default: {} }).then((b) => {
      if (study.h !== h) return b.close?.();
      h.best = b;
      h.bfail = "";
      b.onChange?.((v, info) => info?.by !== "self" && later());
      later();
    }, (e) => {
      if (study.h !== h) return;
      h.bfail = e?.message || String(e);
      later();
    });
  }
  const records = () => study.h?.best?.value || {};
  const recordOf = (game, n) => records()[G().recordKey(game, levelId(), n)] || null;
  const matchPairs = () => (wide() ? 6 : 5);

  // ---- What the games read ----

  /** What games.js reads of the level and the progress. */
  function gctx() {
    const ctx = {
      pack, cfg, order, words, byId, known, learning, srs: srsNow(), misses: window.VocabDifficult?.now?.() ?? (study.h?.misses?.value || {}), day: today(),
      written: (x) => S.written(x, pack, cfg), meaning: (x) => S.meaning(x.m, cfg).text, meaningLangOf: (x) => S.meaning(x.m, cfg).lang,
      reading: (x) => readingUnlessWord(x), fold: S.fold, lang: S.meaningLang(cfg),
    };
    ctx.weight = (id) => G().weight(id, ctx);
    return ctx;
  }
  const diffIds = () => window.VocabDifficult?.ids() || [];
  /** The pool as chosen; Difficult with nothing in it is Your words. */
  function poolNow() {
    const kind = play.pool === "difficult" && !diffIds().length ? "yours" : play.pool;
    return G().pool(kind, gctx());
  }
  const poolLabel = (k) => T(k === "level" ? "poolLevel" : k === "difficult" ? "poolDifficult" : "poolYours");
  function cyclePool() {
    const can = POOLS.filter((k) => k !== "difficult" || diffIds().length);
    play.pool = can[(can.indexOf(play.pool) + 1) % can.length] || "yours";
    paint();
  }
  /** Listen's words (listen.js): the pool shuffled, the words being learnt, due or missed first. */
  function listenIds() {
    const c = gctx();
    return D().shuffle(poolNow().ids.slice(), Math.random).map((id, i) => [id, c.weight(id), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
  }
  const canByReading = () => cjk() && cfg.reading !== "off";
  const pairsBy = () => (play.by === "reading" && canByReading() ? "reading" : "meaning");

  /** Whether each tile can start, and what it says. */
  function tileInfo() {
    const p = poolNow();
    const nKnown = words.filter((w) => known.has(w.id)).length;
    const nDiff = diffIds().length;
    const enough = words.length >= 4 && p.ids.length >= 1;
    const sp = recordOf("speed");
    const mt = recordOf("match", matchPairs());
    // A study session with grades in it: Fix and Review would start another and drop it (main.js sessionUnderWay).
    const busy = sessionUnderWay();
    return {
      speed: { title: T("speed"), sub: enough ? T("speedSub") : T("tooFew"), off: !enough, rec: sp ? T("recordShort", { n: fmt(sp[0]) }) : T("noRecord"), recDay: sp?.[1] },
      match: { title: T("match"), sub: p.ids.length >= 3 && words.length >= 4 ? T(pairsBy() === "reading" ? "matchSubR" : "matchSub") : T("tooFew"), off: !(p.ids.length >= 3 && words.length >= 4), rec: mt ? T("recordShort", { n: secs(mt[0]) }) : T("noRecord"), recDay: mt?.[2] },
      fix: { title: T("fix"), sub: !nDiff ? T("fixNone") : busy ? T("finishFirst") : T(nDiff === 1 ? "fix1" : "fixN", { n: fmt(nDiff) }), off: !nDiff || busy, rec: "" },
      review: { title: T("reviewKnown"), sub: !nKnown ? T("reviewNone") : busy ? T("finishFirst") : T("reviewN", { n: fmt(nKnown) }), off: !nKnown || busy, rec: "" },
    };
  }

  // ---- Starting and leaving ----

  function startTile(id) {
    const info = tileInfo()[id];
    if (!info || info.off) return false;
    if (id === "speed") startSpeed();
    else if (id === "match") startMatch();
    else if (id === "fix") window.VocabDifficult?.drill(null, "play");
    else if (id === "review") {
      startSession("review");
      host.openPanel("study");
    }
    return true;
  }
  function toHub() {
    Object.assign(play, { view: "hub", match: null, speed: null, focusKey: "" });
    paint();
  }

  // ---- Match pairs ----

  function startMatch() {
    const n = matchPairs();
    const by = pairsBy();
    const p = poolNow();
    const rand = D().rng(D().seedOf(levelId(), Date.now(), ++play.seq, "match"));
    const ctx = { ...gctx(), by };
    let board = G().matchBoard(p.ids, n, rand, ctx);
    // A small pool: the level's first words make up the board.
    if (!board || board.left.length < n) {
      const more = [...p.ids, ...order.filter((id) => !p.ids.includes(id)).slice(0, 60)];
      const b2 = G().matchBoard(more, n, rand, ctx);
      if (b2 && (!board || b2.left.length > board.left.length)) board = b2;
    }
    if (!board || board.left.length < 3) return;
    play.match = { n: board.left.length, by, left: board.left, right: board.right, done: [], pick: null, mistakes: 0, started: 0, ended: 0, bad: null, just: null, seen: {}, cur: { side: "l", i: 0 } };
    Object.assign(play, { view: "match", res: null, focusKey: "" });
    paint();
  }

  /** A tile picked: the first of a pair waits, the second makes the pair or a mistake. */
  function pickTile(side, i) {
    const m = play.match;
    if (!m || m.ended) return;
    const id = (side === "l" ? m.left : m.right)[i];
    if (!id || m.done.includes(id)) return;
    if (!m.started) m.started = Date.now();
    m.cur = { side, i };
    if (!m.pick || m.pick.side === side) {
      m.pick = m.pick && m.pick.side === side && m.pick.id === id ? null : { side, id };
      sfx("tile");
      paint();
      return;
    }
    const l = side === "l" ? id : m.pick.id;
    const r = side === "r" ? id : m.pick.id;
    m.pick = null;
    if (l === r) {
      m.done.push(l);
      m.just = { id: l, at: Date.now() };
      if (!(l in m.seen)) m.seen[l] = false;
      sfx("right");
      if (m.done.length === m.n) return endMatch();
    } else {
      m.mistakes++;
      m.bad = { l, r, at: Date.now() };
      // The word whose meaning was not known: missed, however many times in this board.
      m.seen[l] = true;
      sfx("wrong");
    }
    paint();
  }
  function endMatch() {
    const m = play.match;
    m.ended = Date.now();
    finish("match", { ms: m.ended - m.started, mistakes: m.mistakes, n: m.n, seen: new Map(Object.entries(m.seen)) });
  }

  // ---- Speed round ----

  function startSpeed() {
    const p = poolNow();
    const sp = {
      started: Date.now(), paused: 0, pausedAt: 0, overlay: false, ids: p.ids, prev: [], st: G().speedScore(null, false), q: null, last: null,
      seen: new Map(), rand: D().rng(D().seedOf(levelId(), Date.now(), ++play.seq, "speed")), round: play.seq, done: false,
    };
    // speedScore counts an answer: none yet.
    sp.st = { score: 0, combo: 0, best: 0, n: 0, right: 0 };
    play.speed = sp;
    nextQ();
    if (!sp.q) {
      play.speed = null;
      return;
    }
    Object.assign(play, { view: "speed", res: null, focusKey: "" });
    paint();
  }
  function nextQ() {
    const sp = play.speed;
    sp.q = G().speedQuestion(sp.ids, words, gctx(), sp.rand, sp.prev);
    if (sp.q) {
      sp.prev.push(sp.q.id);
      if (sp.prev.length > 12) sp.prev.shift();
    }
  }
  /** Time played, from timestamps, the paused spans taken off. */
  const played = (sp, now = Date.now()) => Math.max(0, now - sp.started - sp.paused - (sp.pausedAt ? now - sp.pausedAt : 0));
  const stopped = (sp) => !!sp.pausedAt;
  function answerSpeed(i) {
    const sp = play.speed;
    if (!sp || sp.done || stopped(sp) || !sp.q || i < 0 || i >= sp.q.opts.length) return;
    if (played(sp) >= SPEED_MS) return endSpeed(sp.round);
    const q = sp.q;
    const right = q.opts[i] === q.answer;
    sp.st = G().speedScore(sp.st, right);
    sp.seen.set(q.id, !!sp.seen.get(q.id) || !right);
    sp.last = { id: q.id, right, picked: q.opts[i], gain: right ? G().mult(sp.st.combo) : 0, at: Date.now(), n: sp.st.n };
    sfx(right ? "right" : "wrong");
    nextQ();
    // No question can be built any more (a pool that lost its words): the round ends here.
    if (!sp.q) return endSpeed(sp.round);
    paint();
    Fx()?.flash($("panel").querySelector(".gm-opts"), right ? "--ok" : "--err");
    if (right && (sp.st.combo === 5 || sp.st.combo === 10)) {
      Fx()?.glow($("panel").querySelector(".gm-combo"), "--warn");
      sfx("combo");
    }
    if (right) Fx()?.float($("panel").querySelector(".gm-score"), `+${sp.last.gain}`, "fx-xp");
  }
  /** Esc, or the page hidden: the clock stops and the Paused overlay comes up. */
  function pause() {
    const sp = play.speed;
    if (!sp || sp.done || sp.pausedAt) return;
    sp.pausedAt = Date.now();
    sp.overlay = true;
  }
  /** The paused span counted off, the overlay down. */
  function resume0(sp) {
    sp.paused += Date.now() - sp.pausedAt;
    sp.pausedAt = 0;
    sp.overlay = false;
  }
  function resume() {
    const sp = play.speed;
    if (!sp || !sp.pausedAt) return;
    resume0(sp);
    play.focusKey = "";
    paint();
  }
  /** Quit from the overlay: nothing is written. */
  function quit() {
    play.speed = null;
    toHub();
  }
  /** The clock's animationend (`round`: the round it was drawn for). */
  function endSpeed(round) {
    const sp = play.speed;
    if (!sp || sp.done || sp.round !== round || stopped(sp)) return;
    sp.done = true;
    const ms = Math.min(SPEED_MS, played(sp));
    finish("speed", { score: sp.st.score, st: sp.st, ms, seen: sp.seen });
  }

  // ---- The end of a round ----

  /** One write of each kind, then the results. */
  function finish(game, r) {
    const h = study.h;
    const day = today();
    const days = daysNow();
    const xp0 = R().dayXP(days[day]);
    const entry = G().dayPatch(days, day);
    // A Speed round with no right answer (left alone till the time ran out, say) is not a game
    // played: no g, no quest, no XP. What it missed still counts.
    const counted = game !== "speed" || r.st?.right > 0;
    if (counted) {
      // The quests the game completes (Play a game), in the same entry.
      const qs = window.VocabHome?.questsToday() || [];
      const q = qs.filter((id) => R().questDone(id, entry)).length;
      if (q > (entry.q | 0)) entry.q = q;
      // Added to the day as the host has it then (main.js saveDay): a grade made meanwhile in
      // another window stays.
      saveDay(day, (cur) => Q().dayStep(cur, days[day] || null, entry));
    }
    const misses = window.VocabDifficult?.now?.() ?? (h?.misses?.value || {});
    window.VocabDifficult?.apply(G().roundPatch(misses, r.seen, day));
    // The study screen's Undo (main.js undoGrade) keeps what this round wrote: the day's g and q
    // (it rebuilds the entry), and the word's misses entry when the round met that word.
    if (study.last?.miss && [...r.seen].some(([id]) => id === study.last.id)) study.last.miss = null;
    const key = G().recordKey(game, levelId(), r.n);
    const value = game === "speed" ? [r.score, day] : [r.ms, r.mistakes, day];
    const prev = records()[key] || null;
    const beat = !!h?.best && G().better(game, value, prev);
    if (beat) {
      h.best.update((v) => G().withRecord(v, game, key, value) || v).then(() => {
        play.unsaved = "";
        later();
      }, (e) => {
        play.unsaved = e?.message || String(e);
        later();
      });
    }
    const missed = [...r.seen].filter(([, wrong]) => wrong).map(([id]) => id).filter((id) => byId.has(id));
    play.res = { game, ...r, seen: null, value, prev, record: beat, missed, counted, xp: counted ? Math.max(0, R().dayXP(entry) - xp0) : 0, badges: [], at: Date.now() };
    Object.assign(play, { view: "results", match: null, speed: null, focusKey: "" });
    if (beat && prev) sfx("badge");
    else sfx("done");
    if (counted) badges(game === "speed" ? { speed: r.score } : { perfect: r.mistakes === 0 });
    paint();
  }
  /** The badges a game can earn: a round tells of these only. */
  const GAME_BADGES = ["match-perfect", "speed-20", "speed-40"];
  /**
   * Badges a round earns (trophies, compare and set; only when one is new). Not before Home has
   * worked out the badges earned so far (its backfill, `retro`): those are its banner's to tell,
   * and a game is not what earned them.
   */
  function badges(round) {
    const t = study.h?.trophies;
    const ctxOf = (v) => window.VocabHome?.ctxNow(v || {}, round) ?? R().context({ days: daysNow(), srs: srsNow(), trophies: v || {}, day: today(), best: records(), round });
    if (!t || !Array.isArray(t.value?.retro) || !R().evaluate(t.value, ctxOf(t.value)).newly.some((id) => GAME_BADGES.includes(id))) return;
    let newly = [];
    const res = play.res;
    t.update((v0) => {
      const v = { v: 1, ...(v0 && typeof v0 === "object" ? v0 : {}) };
      const e = R().evaluate(v, ctxOf(v));
      newly = e.newly;
      return { ...v, badges: e.badges };
    }).then(() => {
      if (!newly.some((id) => GAME_BADGES.includes(id)) || play.res !== res) return;
      res.badges = newly.filter((id) => GAME_BADGES.includes(id));
      sfx("badge");
      later();
    }, () => {});
  }

  // ---- Drawing ----

  /** Study · Play · Words: Play between them, and icons for the tabs not shown where the window is narrow (main.js screenTabs). */
  function tabs(box, active) {
    const kids = box.children;
    const day = today();
    const entry = Q().dayEntry(daysNow(), day);
    const quest = study.h?.ready && !!window.VocabHome && window.VocabHome.questsToday().includes("q.game") && !((entry.g | 0) >= 1);
    const p = button(T("playTab"), () => active !== "play" && go("play"), "");
    tabAttrs(p, "play", active);
    if (quest && active !== "play") {
      const dot = el("i", "gm-tdot");
      dot.title = R().questName("q.game");
      p.append(dot);
    }
    const order3 = [];
    for (const b of kids) {
      if (b.dataset.tab === "all") order3.push(p);
      order3.push(b);
    }
    if (!order3.includes(p)) order3.push(p);
    for (const b of order3) {
      const name = b.dataset.tab;
      const label = b.childNodes[0]?.textContent || "";
      const rest = [...b.childNodes].slice(1);
      const ic = el("span", "st-ti");
      ic.innerHTML = svg(ICON[name] || "", 15);
      b.replaceChildren(ic, el("span", "st-tl", label), ...rest);
      b.setAttribute("aria-label", label);
      b.title = T("tabsTitle", { name: label });
      // Leaving a Speed round by its tab pauses it, as the page hidden does.
      if (name !== "play") b.addEventListener("click", () => (pause(), window.VocabListen?.stop()));
    }
    box.replaceChildren(...order3);
    box.classList.add("gm-tabs");
  }
  function go(name) {
    pause();
    window.VocabListen?.stop();
    host.openPanel(name);
  }

  /** The bar of the hub: the tabs, the words the games use (P), the streak. */
  function hubBar() {
    const bar = el("div", "st-bar g-apphead gm-bar");
    if (host.surface) bar.append(appTitle(), screenTabs("play"));
    else bar.append(el("span", "st-lvl", T("games")));
    const p = poolNow();
    const chip = button("", cyclePool, "hm-chip gm-pool");
    chip.append(el("span", "", poolLabel(p.kind === "starter" ? "yours" : p.kind)), ico("chevron", "gm-caret", 14));
    chip.title = T("poolTitle", { list: POOLS.filter((k) => k !== "difficult" || diffIds().length).map(poolLabel).join(" · ") });
    chip.setAttribute("aria-keyshortcuts", "P");
    const lv = levelPick();
    lv.classList.add("gm-lvl");
    bar.append(lv, chip, el("span", "st-gap g-grow"));
    const s = Q().streak(daysNow(), today());
    if (s.n) bar.append(streakChip(s));
    return bar;
  }

  /** "Today: ✓ Study · ◻ Play a game · 3 to fix ›" */
  function questLine() {
    const d = Q().dayEntry(daysNow(), today());
    const n = diffIds().length;
    const mark = (on, text) => el("span", `gm-qi${on ? " on" : ""}`, el("b", "", on ? "✓" : "◻"), ` ${text}`);
    const line = el("div", "gm-qline", el("span", "gm-qlab", T("today")), mark(!!d.d, T("qStudy")), el("span", "gm-qsep", "·"), mark((d.g | 0) >= 1, T("qGame")));
    if (n) {
      const fix = button(`${T("toFix", { n: fmt(n) })} ›`, () => {
        panel.filter = "difficult";
        panel.detail = null;
        host.openPanel("all");
      }, "btn link gm-qfix");
      fix.prepend(ico("target"));
      line.append(el("span", "gm-qsep", "·"), fix);
    }
    return line;
  }

  function tile(t, i, info, big) {
    const b = button("", () => startTile(t.id), `gm-tile${info.off ? " off" : ""}${play.at === i ? " at" : ""}`);
    b.style.setProperty("--gm-c", `var(--series-${t.series})`);
    const ic = el("span", "gm-ic sk-deco", ico(t.icon, "", 22));
    ic.setAttribute("aria-hidden", "true");
    b.append(ic, el("span", "gm-tt", info.title), el("span", "gm-ts", info.sub));
    if (info.rec) b.append(el("span", `gm-tr${info.recDay == null ? " nil" : ""}`, big && info.recDay != null ? T("recordOn", { n: info.rec, date: dateOf(info.recDay) }) : info.rec));
    b.append(el("kbd", "", String(i + 1)));
    b.setAttribute("aria-keyshortcuts", String(i + 1));
    if (info.off) {
      b.setAttribute("aria-disabled", "true");
      b.title = info.sub;
    }
    return b;
  }

  /** The Difficult words as chips with how often (a page), and Drill these. */
  function diffStrip() {
    const list = diffIds();
    const sec = el("section", "hm-card gm-diff");
    const head = el("h3", "", el("span", "wm-ttl", ico("target"), el("span", "", T("difficult"))));
    sec.append(head);
    if (!list.length) return sec.append(el("p", "hm-faint", T("diffEmpty"))), sec;
    const go = keyed(button(T("drillThese", { n: fmt(Math.min(list.length, Q().SESSION)) }), () => window.VocabDifficult?.drill(list, "play"), "btn primary gm-drillbtn"), "Enter", "↵");
    if (sessionUnderWay()) {
      go.setAttribute("aria-disabled", "true");
      go.title = T("finishFirst");
    }
    head.append(go);
    sec.append(el("div", "hm-watch-row gm-chips", ...list.slice(0, 12).map((id) => window.VocabDifficult.wordChip(byId.get(id), "play"))));
    return sec;
  }

  function recordsCard() {
    const sp = recordOf("speed");
    const mt = recordOf("match", matchPairs());
    const d = Q().dayEntry(daysNow(), today());
    const rec = (icon, label, value, sub) => el("div", "pg-rec", ico(icon, "pg-ri", 18), el("b", "", value), el("span", "", sub ? `${label} · ${sub}` : label));
    return el("section", "hm-card gm-recs", el("h3", "", T("records")), el("div", "pg-recs gm-reclist",
      rec("bolt", T("rSpeed", { level: lvl.label }), sp ? fmt(sp[0]) : "—", sp ? dateOf(sp[1]) : ""),
      rec("puzzle", T("rMatch", { n: fmt(matchPairs()), level: lvl.label }), mt ? secs(mt[0]) : "—", mt ? (mt[1] ? T(mt[1] === 1 ? "mistakes1" : "mistakes", { n: fmt(mt[1]) }) : T("mistakes0")) : ""),
      rec("gamepad", T("rGames"), fmt(d.g | 0))));
  }
  function keysCard(list) {
    return window.VocabMap?.keys(list) || el("section", "hm-card hm-keys", el("h3", "", T("keys")), el("dl", "st-keys", ...list.flatMap(([k, t]) => [el("dt", "", el("kbd", "", k)), el("dd", "", t)])));
  }
  const HUB_KEYS = () => [["L", T("kListen")], ["1–4", T("kStart")], ["← → ↵", T("kMove")], ["P", T("kPool")], ["[ ]", T("kTabs")], ["Esc", T("kStudy")]];

  function hub(box) {
    const big = wide();
    const info = tileInfo();
    const p = poolNow();
    const main = el("div", `st-main gm-hub${big ? " big" : ""}`);
    main.tabIndex = -1;
    const tiles = el("div", "gm-tiles", ...TILES.map((t, i) => tile(t, i, info[t.id], big)));
    const notes = [];
    if (p.kind === "starter") {
      const n = el("p", "gm-note", ico("sprout"), " ", T("starter", { level: lvl.label }));
      n.title = T("starterFull", { level: lvl.label });
      notes.push(n);
    }
    const fail = study.h?.bfail || play.unsaved;
    if (fail) {
      const line = errNote(T("unsaved"), fail, "st-err gm-err");
      notes.push(line);
      line.append(" ", button(T("tryAgain"), () => {
        play.unsaved = "";
        if (study.h?.bfail) open(study.h, study.h.lang);
        paint();
      }, "btn link"));
    }
    // A refused write of the round (the day's game, the misses: main.js save, showSaveError).
    if (study.err) notes.push(errLine());
    // Listen first (listen.js): words read aloud, hands-free.
    const listen = words.length && poolNow().ids.length ? window.VocabListen?.card(big) : null;
    if (!big) main.append(questLine(), ...notes, ...(listen ? [listen] : []), tiles);
    else {
      const col = el("div", "hm-col gm-col-main", questLine(), ...notes, listen, tiles, diffStrip());
      const side = el("div", "hm-col hm-side gm-side", recordsCard(), keysCard(HUB_KEYS()));
      main.append(el("div", "hm-grid gm-grid", col, side));
    }
    const { live } = studyShell(box, hubBar(), el("div", "st-body", main));
    tell(live, T("liveHub"));
    return main;
  }

  /** A refused write of the study states (storage full), said where it happened. */
  function errLine() {
    return errNote(study.err, study.errDetail, "st-err gm-err");
  }

  /** A word's picture, or its first letter on a tile (a monogram; always, with `mono`). */
  function picOrMono(e, cls, { mono = false } = {}) {
    const b = el("span", `${cls} emo sk-deco`);
    if (!mono) picInto(b, e);
    if (!b.childNodes.length) {
      b.classList.add("mono");
      b.classList.remove("emo");
      // The word's own colour, as on its page (wordpage.js).
      window.VocabWordPage?.tint(b, e);
      const m = el("span", "", [...S.written(e, pack, cfg)][0] || "?");
      m.lang = S.tagOf(pack, cfg);
      b.append(m);
    }
    b.setAttribute("aria-hidden", "true");
    return b;
  }

  function gameBar(title, ...rest) {
    const bar = el("div", "st-bar gm-bar gm-gbar");
    const back = button("", () => (play.view === "speed" ? (pause(), paint()) : toHub()), "st-icon gm-back");
    back.innerHTML = svg(BACK);
    back.title = `${T("back")} (Esc)`;
    back.setAttribute("aria-label", T("back"));
    back.setAttribute("aria-keyshortcuts", "Escape");
    bar.append(back, el("span", "st-lvl gm-title", title), ...rest);
    return bar;
  }

  function matchView(box) {
    const m = play.match;
    const now = Date.now();
    const big = wide();
    const rec = recordOf("match", m.n);
    const meta = el("span", "gm-meta", `${T("pairsOf", { i: fmt(m.done.length), n: fmt(m.n) })} · ${m.mistakes === 1 ? T("mistakes1") : T("mistakes", { n: fmt(m.mistakes) })}`);
    const parts = [meta, el("span", "st-gap")];
    if (canByReading()) {
      const seg = el("div", "g-seg gm-by");
      seg.title = T("pairsBy");
      for (const [k, label] of [["meaning", "byMeaning"], ["reading", "byReading"]]) {
        const b = button(T(label), () => {
          if (play.by === k) return;
          play.by = k;
          startMatch();
        }, "");
        b.setAttribute("aria-pressed", String(m.by === k));
        seg.append(b);
      }
      parts.push(seg);
    }
    parts.push(el("span", "gm-rec", rec ? T("recordShort", { n: secs(rec[0]) }) : T("noRecord")));
    const bar = gameBar(T("match"), ...parts);
    bar.classList.add("match");
    const col = (side) => {
      const ids = side === "l" ? m.left : m.right;
      const c = el("div", `gm-col ${side}`);
      c.setAttribute("role", "group");
      ids.forEach((id, i) => {
        const w = byId.get(id);
        const done = m.done.includes(id);
        const just = done && m.just?.id === id && now - m.just.at < 400 && !Fx()?.calm();
        const bad = m.bad && (side === "l" ? m.bad.l : m.bad.r) === id && now - m.bad.at < 500;
        const picked = m.pick?.side === side && m.pick.id === id;
        const cur = m.cur.side === side && m.cur.i === i;
        const b = button("", () => pickTile(side, i), `gm-mt${done ? (just ? " ok" : " gone") : ""}${bad ? " bad" : ""}${picked ? " on" : ""}${cur ? " cur" : ""}`);
        b.append(el("kbd", "", side === "l" ? String(i + 1) : "ABCDEF"[i]));
        let body;
        if (!w) body = el("span", "gm-mx", "?");
        else if (side === "l") {
          body = el("span", "gm-mx gm-mw", S.written(w, pack, cfg));
          body.lang = S.tagOf(pack, cfg);
        } else if (m.by === "reading") {
          body = el("span", "gm-mx", S.readingText(w, pack, cfg));
          body.lang = pack.readingLang || "";
        } else {
          const mm = S.meaning(w.m, cfg);
          const o = D().optionText(mm.text, 1);
          body = el("span", "gm-mx gm-mm", o.text);
          body.lang = mm.lang;
          b.title = o.title;
        }
        b.append(body);
        b.setAttribute("aria-pressed", String(picked));
        b.setAttribute("aria-keyshortcuts", side === "l" ? String(i + 1) : "ABCDEF"[i]);
        if (done) {
          b.setAttribute("aria-disabled", "true");
          b.tabIndex = -1;
          if (just) b.addEventListener("animationend", (ev) => ev.target === b && b.classList.replace?.("ok", "gone"));
        }
        c.append(b);
      });
      return c;
    };
    const board = el("div", `gm-board${big ? " big" : ""}${m.kb ? " kb" : ""}`, col("l"), col("r"));
    const hint = el("p", "gm-hint", `${T(m.by === "reading" ? "kPickR" : "kPick")} · 1–${m.left.length} · A–${"ABCDEF"[m.right.length - 1]}`);
    const main = el("div", "st-main gm-match", board, m.done.length || m.pick || m.mistakes ? null : hint);
    main.tabIndex = -1;
    const parts2 = [bar, el("div", "st-body", main)];
    const { live } = studyShell(box, ...parts2);
    tell(live, T("liveMatch", { i: fmt(m.done.length), n: fmt(m.n), m: m.mistakes === 1 ? T("mistakes1") : T("mistakes", { n: fmt(m.mistakes) }) }));
    return main;
  }

  /** The question's prompt: a picture or monogram and the word, the meaning, a big picture, or the characters. */
  function prompt(q) {
    const e = byId.get(q.id);
    const out = el("div", `gm-prompt k-${q.kind}`);
    const sayB = () => {
      const b = sayButton(() => V.speak(S.spoken(e, pack, cfg), { pack, cfg, button: b }), q.kind === "meaning" ? listenTo(e) : T("listen"), "say hm-say gm-say", singleKeys() ? `${T("listen")} (S)` : T("listen"));
      return b;
    };
    if (q.kind === "meaning") {
      const w = S.headword(e, pack, cfg, { ruby: cjk() && cfg.reading === "shown" });
      w.classList.add("gm-word");
      // The monogram, never the picture: the picture would give the meaning away (lastLine shows it after).
      out.append(el("div", "gm-pline", picOrMono(e, "gm-pic", { mono: true }), w, sayB()));
    } else if (q.kind === "word") {
      const mm = S.meaning(e.m, cfg);
      // The meaning whole, three lines at most (vocab.css).
      const t = el("div", "gm-mean", mm.text);
      t.title = mm.text;
      t.lang = mm.lang;
      out.append(t);
    } else if (q.kind === "picture") {
      out.append(picInto(el("div", "gm-bigpic emo sk-deco"), e));
    } else {
      const w = el("span", "w gm-word", S.written(e, pack, cfg));
      w.lang = S.tagOf(pack, cfg);
      out.append(w);
    }
    out.append(el("div", "gm-ask", G().kindLabel(q.kind)));
    return out;
  }
  function speedOpts(q) {
    const grid = el("div", "dr-opts gm-opts");
    grid.setAttribute("role", "group");
    const wordOpts = q.kind === "word" || q.kind === "picture";
    q.opts.forEach((id, i) => {
      const w = byId.get(id);
      const b = button("", () => answerSpeed(i), "dr-opt gm-opt");
      b.append(el("kbd", "", String(i + 1)));
      let body;
      if (!w) body = el("span", "dr-ot", "?");
      else if (wordOpts) {
        body = el("span", "dr-ot", el("span", "dr-w", S.written(w, pack, cfg)));
        body.firstChild.lang = S.tagOf(pack, cfg);
      } else if (q.kind === "reading") {
        body = el("span", "dr-ot gm-rd", S.readingText(w, pack, cfg));
        body.lang = pack.readingLang || "";
      } else {
        // The first sense of each, as Match pairs shows them: quick to scan in a 60 s round.
        const mm = S.meaning(w.m, cfg);
        body = el("span", "dr-ot", D().optionText(mm.text, 1).text);
        body.lang = mm.lang;
        b.title = mm.text;
      }
      b.append(body);
      b.setAttribute("aria-keyshortcuts", String(i + 1));
      grid.append(b);
    });
    return grid;
  }
  /** The last answer: "✓ apple" or "✗ banana — quả chuối". */
  function lastLine(sp) {
    const l = sp.last;
    const line = el("div", "gm-last");
    if (!l) return line.append(el("span", "gm-lq", T("speedSub"))), line;
    const e = byId.get(l.id);
    if (!e) return line;
    const w = el("b", "", S.written(e, pack, cfg));
    w.lang = S.tagOf(pack, cfg);
    // The word's picture, now that the answer is given.
    const pic = picInto(el("span", "gm-lpic emo sk-deco"), e);
    pic.setAttribute("aria-hidden", "true");
    if (pic.childNodes.length) w.prepend(pic);
    if (l.right) {
      line.classList.add("ok");
      line.append("✓ ", w, l.gain > 1 ? el("span", "gm-gain", ` +${l.gain}`) : "");
    } else {
      line.classList.add("bad");
      const mm = S.meaning(e.m, cfg);
      const m = el("span", "", ` — ${D().optionText(mm.text, 2).text}`);
      m.lang = mm.lang;
      line.append("✗ ", w, m);
    }
    // A fresh answer flashes its line (not on a redraw that comes later).
    if (Date.now() - l.at < 300) line.classList.add("fx-new");
    return line;
  }

  function speedView(box) {
    const sp = play.speed;
    // No question (none could be built): the round ends rather than draw nothing.
    if (!sp.q) {
      if (stopped(sp)) resume0(sp);
      endSpeed(sp.round);
      return null;
    }
    const t = played(sp);
    // The clock ran out while nothing was drawn (no animationend came): the round ends now.
    if (t >= SPEED_MS && !stopped(sp)) {
      endSpeed(sp.round);
      return null;
    }
    const score = el("b", "gm-score", fmt(sp.st.score));
    score.setAttribute("aria-label", `${T("score")}: ${fmt(sp.st.score)}`);
    const mult = G().mult(sp.st.combo);
    // The combo as a count (a link and "6") and the multiplier it earns once there is one ("×2"), never "×6".
    const combo = sp.st.combo >= 2 ? el("span", `hm-combo gm-combo${sp.st.combo >= 10 ? " hot" : ""}`, ico(sp.st.combo >= 10 ? "flame" : R().COMBO_ICON), fmt(sp.st.combo), mult >= 2 ? el("small", "", ` ×${fmt(mult)}`) : "") : null;
    if (combo) combo.title = T("comboTitle", { n: fmt(sp.st.combo), m: fmt(mult) });
    const bar = gameBar(T("speed"), el("span", "st-gap"), combo || "", score);
    // The clock: a CSS animation from where the round is (vocab.css gm-time).
    const track = el("div", "gm-track");
    const clock = el("i", `gm-time${stopped(sp) ? " paused" : ""}`);
    clock.style.setProperty("--gm-at", `${-t}ms`);
    const round = sp.round;
    clock.addEventListener("animationend", (ev) => {
      if (ev?.animationName && ev.animationName !== "gm-time") return;
      endSpeed(round);
    });
    track.append(clock);
    track.setAttribute("role", "timer");
    track.setAttribute("aria-label", `${Math.ceil((SPEED_MS - t) / 1000)} s`);
    const q = sp.q;
    const stage = el("div", "gm-stage", prompt(q), speedOpts(q), lastLine(sp));
    if (sp.overlay) {
      const res = keyed(button(T("resume"), resume, "btn primary"), "Space", "␣");
      const qt = keyed(button(T("quit"), quit, "btn"), "Escape", "Esc");
      const ov = el("div", "gm-pause", el("div", "gm-pcard", el("b", "", ico("pause"), " ", T("paused")), el("span", "", T("pausedSub")), el("div", "gm-pacts", qt, res)));
      ov.setAttribute("role", "dialog");
      ov.setAttribute("aria-label", T("paused"));
      stage.append(ov);
    }
    const main = el("div", `st-main gm-speed${stopped(sp) ? " is-paused" : ""}`, track, stage);
    main.tabIndex = -1;
    const { live } = studyShell(box, bar, el("div", "st-body", main));
    const e = byId.get(q.id);
    const text = q.kind === "word" ? S.meaning(e.m, cfg).text : q.kind === "picture" ? (e.e || "") : S.written(e, pack, cfg);
    tell(live, sp.overlay ? T("paused") : T("liveSpeed", { kind: G().kindLabel(q.kind), q: text, s: fmt(sp.st.score) }));
    return main;
  }

  function resultsView(box) {
    const r = play.res;
    const card = el("div", "done-card st-done hm-sum gm-res");
    const speed = r.game === "speed";
    const title = speed ? T("timeUp") : T("cleared");
    card.append(el("div", "hm-eyebrow", speed ? T("speed") : T("match")), el("b", "d-title hm-stitle", title));
    if (speed) {
      const n = el("b", "hm-xpn");
      if (Fx()) Fx().countUp(n, r.score, r.at);
      else n.textContent = fmt(r.score);
      card.append(el("div", "hm-xp gm-big", el("span", "hm-xpv", n), el("span", "hm-xpu", T("points"))));
    } else card.append(el("div", "hm-xp gm-big", el("span", "hm-xpv", secs(r.ms))));
    const prevBest = r.prev ? (speed ? fmt(r.prev[0]) : secs(r.prev[0])) : "";
    if (r.record && r.prev) card.append(el("div", "hm-newbadge sk-deco gm-newrec fx-shine", ico("trophy", "hm-nbe", 22), el("span", "", T("newRecord"))));
    else card.append(el("span", "d-sub gm-recline", r.record ? ico("trophy") : "", r.record ? " " : "", r.record ? T("firstRecord") : r.prev ? T("record", { n: prevBest }) : T("noRecord")));
    const stats = el("div", "hm-mini");
    if (speed) {
      const acc = r.st.n ? Math.round((r.st.right / r.st.n) * 100) : 0;
      stats.append(el("span", "hm-ms", el("b", "", "✓"), T("accuracy", { n: fmt(acc) })));
      if (r.st.best >= 2) stats.append(el("span", "hm-ms", ico(R().COMBO_ICON), T("bestCombo", { n: fmt(r.st.best) })));
      stats.append(el("span", "hm-ms", ico("timer"), T("perMin", { n: fmt(G().perMinute(r.st.right, Math.max(r.ms || SPEED_MS, 10000))) })));
    } else {
      stats.append(el("span", "hm-ms", el("b", "", r.mistakes ? "✗" : "✓"), r.mistakes ? T(r.mistakes === 1 ? "mistakes1" : "mistakes", { n: fmt(r.mistakes) }) : T("mistakes0")));
      stats.append(el("span", "hm-ms", ico("puzzle"), T("pairsOf", { i: fmt(r.n), n: fmt(r.n) })));
    }
    if (r.xp > 0) stats.append(el("span", "hm-ms", ico("bolt"), `+${fmt(r.xp)} XP`));
    else if (r.counted === false) stats.append(el("span", "hm-ms gm-nocount", T("notCounted")));
    card.append(stats);
    for (const id of r.badges.slice(0, 1)) {
      const b = R().badge(id);
      const art = el("span", "emo hm-nbe", b?.emoji || "🏅");
      art.setAttribute("aria-hidden", "true");
      card.append(el("div", "hm-newbadge sk-deco", art, el("span", "", T("newBadge", { name: b?.name() || id }))));
    }
    if (r.missed.length && window.VocabDifficult) {
      const chips = el("div", "hm-watch-row", ...r.missed.slice(0, 8).map((id) => window.VocabDifficult.wordChip(byId.get(id), "play")));
      card.append(el("div", "hm-watch", el("span", "hm-wlab", T("missed")), chips));
    }
    const fail = study.h?.bfail || play.unsaved;
    if (fail) card.append(errNote(T("unsaved"), fail));
    if (study.err) card.append(errLine());
    const acts = el("div", "d-acts2 hm-sacts");
    acts.append(keyed(button(T("playAgain"), again, "btn primary"), "Enter", "↵"));
    if (r.missed.length) acts.append(keyed(button(T("drillMissed"), drillMissed, "btn"), "D"));
    acts.append(keyed(button(T("backGames"), toHub, "btn"), "Escape", "Esc"));
    card.append(acts);
    const main = el("div", "st-main gm-results", card);
    main.tabIndex = -1;
    const { live } = studyShell(box, gameBar(speed ? T("speed") : T("match"), el("span", "st-gap")), el("div", "st-body", main));
    tell(live, T("liveRes", { s: speed ? `${fmt(r.score)} ${T("points")}` : secs(r.ms) }));
    return main;
  }
  function again() {
    const g = play.res?.game;
    if (g === "speed") startSpeed();
    else if (g === "match") startMatch();
  }
  function drillMissed() {
    const ids = play.res?.missed || [];
    if (ids.length) window.VocabDifficult?.drill(ids, "play");
  }

  /** The tab, from `play` as it is. */
  function draw(box) {
    document.documentElement.dataset.route = "play";
    if (!studyReady() || !words.length || openStudy() || study.h?.failed) {
      const msg = !studyReady() && loadError ? T("packFailed") : study.h?.failed ? T("openFailed") : !words.length && studyReady() ? waitingFor(lvl) || T("loading") : T("loading");
      const p = el("p", "p-empty", msg);
      p.setAttribute("role", "status");
      const why = !studyReady() && loadError ? loadError : study.h?.failed || (!words.length && waitingFor.detail) || "";
      if (why) p.title = why;
      studyShell(box, host.surface && pack ? el("div", "st-bar g-apphead", appTitle(), screenTabs("play")) : null, p);
      return;
    }
    Fx()?.sync();
    const had = box.contains?.(document.activeElement) ?? false;
    let main = null;
    const LS = window.VocabListen;
    if (play.view !== "listen" && LS?.L.on) LS.stop();
    if (play.view === "listen") main = LS?.draw(box) || null;
    if (play.view === "listen" && !main) play.view = "hub";
    if (play.view === "match" && play.match) main = matchView(box);
    else if (play.view === "speed" && play.speed) main = speedView(box);
    if (!main && play.view === "results" && play.res) main = resultsView(box);
    if (!main) {
      if (play.view !== "hub" && !play.res) play.view = "hub";
      if (play.view === "hub") main = hub(box);
      else return;
    }
    const mc = play.view === "match" ? play.match?.cur : null;
    const fk = `${play.view}/${play.speed?.overlay ? "o" : ""}/${play.at}/${mc ? `${mc.side}${mc.i}` : ""}`;
    if (fk !== play.focusKey || had) {
      play.focusKey = fk;
      const at = play.view === "hub" && play.at >= 0 ? box.querySelectorAll(".gm-tile")[play.at] : null;
      const res = play.speed?.overlay ? box.querySelector(".gm-pause .btn.primary") : null;
      // Match pairs: the keyboard's cursor (arrows) or the tile just pressed, so a screen reader
      // follows it and the next Tab goes on from there.
      const cur = mc ? [...box.querySelectorAll(".gm-mt.cur")].find((b) => b.getAttribute("aria-disabled") !== "true") || null : null;
      (res || at || cur || main).focus?.({ preventScroll: true });
    }
    for (const w of box.querySelectorAll(".gm-word, .gm-mw")) if (w.offsetParent) S.fitText(w, 16);
    for (const w of box.querySelectorAll(".gm-opt .dr-w")) if (w.offsetParent) S.fitText(w, 12);
  }

  // ---- Keys ----

  const digitOf = (ev) => {
    const m = /^(?:Digit|Numpad)(\d)$/.exec(ev.code || "");
    if (m) return Number(m[1]);
    return /^\d$/.test(ev.key || "") ? Number(ev.key) : null;
  };
  const letterOf = (ev) => {
    const code = ev.code || "";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    return /^[a-z]$/i.test(ev.key || "") ? ev.key.toLowerCase() : null;
  };

  /** [ and ] from tab to tab, on a screen, from anywhere but a text box. */
  function tabKey(ev) {
    if (!host.surface || host.mode !== "panel" || !pack) return false;
    const code = ev.code || "";
    const k = ev.key || "";
    const dir = code === "BracketLeft" || (!code && k === "[") ? -1 : code === "BracketRight" || (!code && k === "]") ? 1 : 0;
    if (!dir || ev.isComposing) return false;
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (t && (t.matches?.("input, textarea, select, [contenteditable]") || t.isContentEditable)) return false;
    const names = ["study", "play", "all"];
    const name = host.route?.name === "detail" || host.route?.name === "progress" ? null : host.route?.name;
    const at = names.indexOf(name);
    if (at < 0) return false;
    if (ev.repeat) return true;
    go(names[(at + dir + names.length) % names.length]);
    return true;
  }

  /** The tab's keys; true when one was used. */
  function key(ev) {
    if (!studyReady() || !study.h?.ready) return false;
    const k = ev.key || "";
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    const digit = digitOf(ev);
    const letter = letterOf(ev);
    if (t && (t.matches?.("input, textarea, select, [contenteditable]") || t.isContentEditable)) return false;
    const onButton = (k === " " || k === "Enter") && !!t?.closest?.("button, a");
    if (play.view === "speed" && play.speed) {
      const sp = play.speed;
      if (sp.overlay) {
        if (ev.repeat) return true;
        if (k === "Escape") return quit(), true;
        if (onButton) return false;
        if (k === " " || k === "Enter") return resume(), true;
        return true;
      }
      if (k === "Escape") {
        if (!ev.repeat) {
          pause();
          paint();
        }
        return true;
      }
      if (digit != null) {
        if (!ev.repeat && digit >= 1 && digit <= 4) answerSpeed(digit - 1);
        return true;
      }
      if (letter === "s") {
        const e = byId.get(sp.q?.id);
        if (!ev.repeat && e && sp.q.kind === "meaning") V.speak(S.spoken(e, pack, cfg), { pack, cfg, button: $("panel").querySelector(".gm-say") });
        return true;
      }
      return k === " " || k === "Enter";
    }
    if (play.view === "match" && play.match) {
      const m = play.match;
      if (k === "Escape") {
        if (ev.repeat) return true;
        if (m.pick) {
          m.pick = null;
          paint();
        } else toHub();
        return true;
      }
      if (ev.repeat && (digit != null || letter)) return true;
      if (digit != null) return digit >= 1 && digit <= m.left.length && pickTile("l", digit - 1), true;
      if (letter && "abcdef".includes(letter)) {
        const i = "abcdef".indexOf(letter);
        if (i < m.right.length) pickTile("r", i);
        return true;
      }
      if (letter === "r" && canByReading()) {
        play.by = pairsBy() === "reading" ? "meaning" : "reading";
        startMatch();
        return true;
      }
      const moves = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      if (moves[k]) {
        const [dx, dy] = moves[k];
        const side = dx ? (dx < 0 ? "l" : "r") : m.cur.side;
        const len = (side === "l" ? m.left : m.right).length;
        m.cur = { side, i: Math.max(0, Math.min(len - 1, m.cur.i + dy)) };
        m.kb = true;
        paint();
        return true;
      }
      if (onButton) return false;
      if (k === " " || k === "Enter") {
        if (!ev.repeat) pickTile(m.cur.side, m.cur.i);
        return true;
      }
      return false;
    }
    if (play.view === "listen" && window.VocabListen?.L.on) return window.VocabListen.key(ev);
    if (play.view === "results" && play.res) {
      if (k === "Escape") return toHub(), true;
      if (onButton) return false;
      if (ev.repeat) return true;
      if (k === "Enter" || k === " ") return again(), true;
      if (letter === "d") return drillMissed(), true;
      return false;
    }
    // The hub.
    if (k === "Escape") return go("study"), true;
    if (letter === "p") return !ev.repeat && cyclePool(), true;
    if (letter === "l") return !ev.repeat && window.VocabListen?.start(), true;
    if (digit != null) {
      if (!ev.repeat && digit >= 1 && digit <= TILES.length) startTile(TILES[digit - 1].id);
      return true;
    }
    const cols = host.size?.w === "full" ? 4 : 2;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[k];
    if (step) {
      const at = play.at < 0 ? 0 : play.at + step;
      play.at = Math.max(0, Math.min(TILES.length - 1, at));
      paint();
      return true;
    }
    if (onButton) return false;
    if (k === "Enter") {
      if (ev.repeat) return true;
      if (play.at >= 0) startTile(TILES[play.at].id);
      else if (wide() && diffIds().length) window.VocabDifficult?.drill(null, "play");
      return true;
    }
    return false;
  }

  // The page out of sight: a Speed round pauses, and shows Paused when it comes back.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (play.view === "speed") pause();
    } else if (play.view === "speed" && play.speed?.overlay) paint();
  });
  // The host hiding the app while the page stays visible (a page app behind another page, the
  // main window minimised or in the tray: context.visible false, docs/extension-kinds.md): the
  // same pause. The SDK has applied the context by the time this runs (its listener is first).
  addEventListener("message", (e) => {
    const m = e?.data;
    if (e.source !== window.parent || !m || m.glyx !== 1 || m.event !== "context") return;
    if (m.data?.visible === false) {
      if (play.view === "speed") pause();
    } else if (play.view === "speed" && play.speed?.overlay) paint();
  });

  return { STR, play, open, draw, key, tabKey, tabs, listenIds, startTile, startMatch, startSpeed, pickTile, answerSpeed, pause, resume, quit, endSpeed, finish, played, paint };
})();
