// Vocabulary: words to learn by level, in any language that has a pack (packs/<lang>, made by
// tools/vocab/build.mjs). A pack says how its language is written and read (VocabWriting), which
// voice reads it (VocabSpeech) and which level system it uses (CEFR, HSK, JLPT); this file is
// the same for all of them. Nothing is fetched: the words ship with the plugin and are loaded by
// <script>, as the page has no connect-src.
//
// State (manifest.state, kept by the host, docs/widget-data.md §7.2), declared with host.widget:
// `known:<pack>` and `learning:<pack>` (the words known and those being learnt, shared by every
// widget of that language; a word is in one of them or neither: new), `daily:<pack>/<level>` (the word of
// the day, so every widget and the tray agree) and `voiceHint:<pack>` (the missing-voice notice
// was dismissed); this widget's own `at:<pack>/<level>` (the word on the card, by id) and `seed`
// (its shuffle). The keys are the ones these had before states were declared, so nothing is
// copied. The SDK opens them for the language and level the options name and draws again when
// one changes; a minute tick (from the host's clock too, while the window is hidden) rolls the
// word of the day over and turns the card when it is set to.
//
// The mini app's screen (manifest.contributes.apps) opens on the route "study": a session of
// flashcards spaced by when each word was last seen (study.js has the rules), with the word list
// of the panel one tab away ("all"). Its own states, `srs:<pack>` (each word studied, its box and
// the last day seen), `days:<pack>` (the progress of each day, for the streak) and `studyPrefs`,
// are opened with host.state by the screen alone (openStudy): cards, the panel and hidden frames
// never read them, nor draw again when they change. Nor does a card load the screen's scripts and
// styles: index.html loads writing.js, speech.js, sfx.js and this file, and the rest is added
// where it is used (loadParts).
const S = window.VocabWriting;
const V = window.VocabSpeech;
const $ = (id) => document.getElementById(id);
const { el } = S;

const STR = {
  show: { en: "Click to show the meaning", vi: "Bấm để xem nghĩa" },
  known: { en: "{n} known", vi: "{n} đã thuộc" },
  learningN: { en: "{n} learning", vi: "{n} đang học" },
  allKnown: { en: "All {level} words known ✓", vi: "Đã thuộc hết {level} ✓" },
  inPack: { en: "{n} of the {total} words of {level} so far", vi: "Hiện có {n} trong {total} từ của {level}" },
  // Beside the buttons: "C2 · 3/7 ✓ · 1 ◐", the level, words known of its words, and learning.
  progress: { en: "{level} · {n}/{of} ✓", vi: "{level} · {n}/{of} ✓" },
  wordOf: { en: "Word {i} of {n}", vi: "Từ {i}/{n}" },
  upNext: { en: "Up next", vi: "Tiếp theo" },
  earlier: { en: "Earlier", vi: "Những ngày trước" },
  noWords: { en: "No words for {level} yet.", vi: "Chưa có từ cho {level}." },
  noVoice: { en: "No {lang} voice to read words aloud: add one in Windows Settings › Time & language › Speech.", vi: "Chưa có giọng đọc {lang}: thêm trong Cài đặt Windows › Thời gian và ngôn ngữ › Giọng nói." },
  dismiss: { en: "Got it", vi: "Đã hiểu" },
  review: { en: "Review known words", vi: "Ôn lại từ đã thuộc" },
  nextLevel: { en: "Next level: {level} ›", vi: "Cấp tiếp: {level} ›" },
  // The footer: the mode switch (an icon), the mode's two buttons, another word (an icon).
  toReview: { en: "Learning · click to review the words you know ({n})", vi: "Đang học · bấm để ôn lại các từ đã thuộc ({n})" },
  toLearn: { en: "Review · click to go back to learning ({n} left)", vi: "Đang ôn lại · bấm để quay lại học ({n} từ còn lại)" },
  notYet: { en: "Not yet", vi: "Chưa nhớ" },
  notYetHint: { en: "Keep it to learn: the next word", vi: "Giữ lại để học: sang từ tiếp" },
  gotIt: { en: "Got it", vi: "Nhớ rồi" },
  gotItHint: { en: "Mark it known: it moves to Review", vi: "Đánh dấu đã thuộc: từ chuyển sang Ôn lại" },
  forgot: { en: "Forgot", vi: "Quên rồi" },
  forgotHint: { en: "Back to the words to learn", vi: "Đưa về danh sách cần học" },
  stillKnow: { en: "Still know", vi: "Vẫn nhớ" },
  stillKnowHint: { en: "The next word", vi: "Sang từ tiếp" },
  reviewCount: { en: "Review · {i}/{n}", vi: "Ôn lại · {i}/{n}" },
  doneTitle: { en: "All {n} {level} words known", vi: "Đã thuộc hết {n} từ {level}" },
  doneSubNext: { en: "Review them, or go on to {next}.", vi: "Ôn lại, hoặc học tiếp {next}." },
  doneSubLast: { en: "That was the last level. Review them to keep them.", vi: "Đây là cấp cuối. Ôn lại để nhớ lâu." },
  reviewLevel: { en: "Review {level}", vi: "Ôn lại {level}" },
  nothingTitle: { en: "Nothing to review in {level} yet", vi: "Chưa có từ nào để ôn ở {level}" },
  nothingSub: { en: "Words you mark Got it while learning come here.", vi: "Từ bạn bấm Nhớ rồi khi học sẽ có ở đây." },
  learnLevelBtn: { en: "Learn {level}", vi: "Học {level}" },
  listen: { en: "Listen", vi: "Nghe" },
  listenEx: { en: "Listen to the example", vi: "Nghe câu ví dụ" },
  search: { en: "Search words, readings or meanings", vi: "Tìm từ, phiên âm hoặc nghĩa" },
  all: { en: "All", vi: "Tất cả" },
  learningTab: { en: "Learning", vi: "Đang học" },
  newTab: { en: "New", vi: "Mới" },
  knownTab: { en: "Known", vi: "Đã thuộc" },
  none: { en: "No word matches.", vi: "Không có từ nào khớp." },
  markKnown: { en: "Mark as known", vi: "Đánh dấu đã thuộc" },
  isKnown: { en: "Known ✓", vi: "Đã thuộc ✓" },
  markLearning: { en: "Mark as learning", vi: "Đánh dấu đang học" },
  isLearning: { en: "Learning ◐", vi: "Đang học ◐" },
  randomWord: { en: "Another word at random", vi: "Một từ khác bất kỳ" },
  dict: { en: "Open in a dictionary", vi: "Mở từ điển" },
  back: { en: "‹ All words", vi: "‹ Tất cả từ" },
  learnLevel: { en: "Learn this level", vi: "Học cấp này" },
  chars: { en: "Characters", vi: "Từng chữ" },
  example: { en: "Example", vi: "Ví dụ" },
  measure: { en: "Measure word", vi: "Lượng từ" },
  credits: { en: "Word lists", vi: "Nguồn danh sách từ" },
  failed: { en: "Could not load the words of {level}. Open the list again to retry.", vi: "Không tải được từ của {level}. Mở lại danh sách để thử lại." },
  packFailed: { en: "Could not load the words of this language", vi: "Không tải được bộ từ của ngôn ngữ này" },
  // A level not in the plugin, while its language's pack downloads (docs/packs.md).
  downloading: { en: "Downloading the words of {lang} ({size})…", vi: "Đang tải bộ từ {lang} ({size})…" },
  // What went wrong is the line's tooltip (waitingFor.detail), not part of the sentence.
  dlFailed: { en: "Could not download the {lang} words. Glyx will try again when you're online.", vi: "Không tải được bộ từ {lang}. Glyx sẽ thử lại khi có mạng." },
  dlWait: { en: "The words of {level} come with the {lang} pack, which downloads in a moment.", vi: "Từ của {level} có trong gói {lang}, sẽ được tải ngay." },
  // The pack cannot come: these do not wait for it.
  dlBroken: { en: "The {lang} pack on this computer could not be read. Download it again in Settings › Data & backups › Downloaded packs.", vi: "Không đọc được gói {lang} trên máy này. Hãy tải lại ở Cài đặt › Dữ liệu & sao lưu › Gói dữ liệu đã tải." },
  dlNoList: { en: "Could not read the list of downloaded packs. Restart Glyx to try again.", vi: "Không đọc được danh sách gói đã tải. Mở lại Glyx để thử lại." },
  dlNone: { en: "The words of {level} come with the {lang} pack, which this version of Glyx does not offer.", vi: "Từ của {level} có trong gói {lang}, nhưng phiên bản Glyx này không có gói đó." },
  // The study screen (drawStudy).
  studyTab: { en: "Study", vi: "Học" },
  wordsTab: { en: "Words", vi: "Danh sách từ" },
  dueN: { en: "{n} due", vi: "{n} từ đến hạn" },
  showAns: { en: "Show", vi: "Xem" },
  knewIt: { en: "Already know it", vi: "Đã biết từ này" },
  again: { en: "Again", vi: "Chưa nhớ" },
  check: { en: "Check", vi: "Kiểm tra" },
  giveUp: { en: "Show answer", vi: "Xem đáp án" },
  askWord: { en: "Which word is it?", vi: "Đây là từ nào?" },
  typeWord: { en: "Type the word", vi: "Gõ từ" },
  typePinyin: { en: "Type the pinyin (tones optional)", vi: "Gõ pinyin (không cần dấu thanh)" },
  typeKana: { en: "Type it in kana or romaji", vi: "Gõ bằng kana hoặc romaji" },
  right: { en: "Right ✓", vi: "Đúng ✓" },
  typo: { en: "Almost: mind the spelling", vi: "Gần đúng: chú ý chính tả" },
  wrong: { en: "Not quite: it is {w}", vi: "Chưa đúng: đáp án là {w}" },
  gaveUp: { en: "The answer is {w}", vi: "Đáp án là {w}" },
  cardOf: { en: "Card {i} of {n}", vi: "Thẻ {i}/{n}" },
  sessionDone: { en: "Session done", vi: "Xong phiên học" },
  doneLine: { en: "{n} reviewed · {c} right first time · {a} new · {k} learned", vi: "{n} từ đã ôn · {c} đúng ngay · {a} từ mới · {k} đã thuộc" },
  caughtUp: { en: "All caught up", vi: "Đã học hết phần hôm nay" },
  caughtSub: { en: "Nothing is due in {level} and every word of it has been started.", vi: "Không còn từ nào đến hạn ở {level}, và mọi từ đều đã bắt đầu học." },
  more: { en: "{n} more", vi: "Thêm {n} từ" },
  wordList: { en: "Word list", vi: "Danh sách từ" },
  nextWhen: { en: "Next: {n} words {when}", vi: "Tiếp theo: {n} từ, {when}" },
  // One word: English has no plural for it ("1 words"); Vietnamese needs none.
  nextWhen1: { en: "Next: 1 word {when}", vi: "Tiếp theo: 1 từ, {when}" },
  took: { en: "Took {n} min", vi: "Mất {n} phút" },
  tookLess: { en: "Took under a minute", vi: "Chưa tới một phút" },
  streakN: { en: "{n}-day streak", vi: "Chuỗi {n} ngày" },
  bestN: { en: "Best: {n} days", vi: "Dài nhất: {n} ngày" },
  keepIt: { en: "Study today to keep it", vi: "Học hôm nay để giữ chuỗi" },
  noStreak: { en: "Finish a session to start a streak", vi: "Xong một phiên học để bắt đầu chuỗi ngày" },
  today: { en: "Today", vi: "Hôm nay" },
  rightN: { en: "{n} right first time", vi: "{n} từ đúng ngay" },
  newN: { en: "{n} new", vi: "{n} từ mới" },
  learntN: { en: "{n} learned", vi: "{n} từ đã thuộc" },
  comingUp: { en: "Coming up", vi: "Sắp tới" },
  levelCounts: { en: "{k} known · {l} learning · {t} words", vi: "{k} đã thuộc · {l} đang học · {t} từ" },
  keys: { en: "Shortcuts", vi: "Phím tắt" },
  learnt: { en: "Learned ✓", vi: "Đã thuộc ✓" },
  undo: { en: "Undo", vi: "Hoàn tác" },
  // The toggle's name stays the same; aria-pressed says whether it is on (a name that changed
  // with it was read as the state twice, at times the two disagreeing).
  sayAuto: { en: "Read words aloud", vi: "Tự đọc từ" },
  sayOn: { en: "Words are read aloud when shown: click to stop", vi: "Đọc to từ khi hiện: bấm để tắt" },
  sayOff: { en: "Words are not read aloud: click to read them when shown", vi: "Không đọc to: bấm để đọc từ khi hiện" },
  trace: { en: "Trace", vi: "Tập viết" },
  clear: { en: "Clear", vi: "Xoá nét" },
  traceHint: { en: "Write it over the faint characters", vi: "Viết đè lên chữ mờ" },
  details: { en: "Details", vi: "Chi tiết" },
  backStudy: { en: "‹ Back to study", vi: "‹ Về trang học" },
  backPlay: { en: "‹ Back to games", vi: "‹ Về trò chơi" },
  loadingWords: { en: "Loading…", vi: "Đang tải…" },
  // What the host said is the line's tooltip (errNote), not part of the sentence.
  saveFailed: { en: "Could not save your progress. Try again.", vi: "Chưa lưu được tiến độ. Hãy thử lại." },
  openFailed: { en: "Could not read your progress. Try again.", vi: "Không đọc được tiến độ học. Hãy thử lại." },
  tryAgain: { en: "Try again", vi: "Thử lại" },
  // The screen's header and the parts kept to a screen reader.
  appName: { en: "Vocabulary", vi: "Từ vựng" },
  sections: { en: "Sections", vi: "Mục" },
  levelBtn: { en: "Level {level}: choose another", vi: "Cấp {level}: chọn cấp khác" },
  levels: { en: "Levels", vi: "Các cấp" },
  listenTo: { en: "Listen: {w}", vi: "Nghe: {w}" },
  openWord: { en: "Open {w}", vi: "Mở {w}" },
  streakChip: { en: "{n}-day streak", vi: "Chuỗi {n} ngày" },
};
const T = host.strings(STR);

let cfg = {};
let pack = null;
let lvl = null;
let words = [];
let byId = new Map();
let known = new Set();
let learning = new Set();
let order = [];
let atId = null;
let daily = null;
let revealed = false;
let lastMove = Date.now();
let seed = 0;
let page = 0;
let pages = 1;
const flipped = new Set();
// view: the Words tab as a list or as the word map (wordmap.js), kept while the screen is open.
const panel = { level: null, levelFor: null, query: "", filter: "all", detail: null, focused: false, route: null, view: "list" };
/** The handles of the states above, for the language and level the widget shows (host.widget). */
const st = { known: null, learning: null, daily: null, voiceHint: null, at: null, seed: null, quiz: null };
/** The level system of each language, as the options name it: the states' keys follow it. */
const SYSTEM = { en: "cefr", zh: "hsk", ja: "jlpt" };
const langOf = (c) => c.language || "en";
/** `<pack>/<system>-<level>`, as levelKey() says it once the pack is loaded. */
const levelOf = (c) => `${langOf(c)}/${SYSTEM[langOf(c)] || "cefr"}-${c[SYSTEM[langOf(c)] || "cefr"] ?? ""}`;

// ---- Loading ----

const loads = new Map();
/** A pack file, by <script>; resolves to what it put in GLYX_VOCAB[key]. */
function loadScript(src, key) {
  if (!loads.has(src)) {
    loads.set(src, new Promise((resolve, reject) => {
      if (window.GLYX_VOCAB?.[key]) return resolve(window.GLYX_VOCAB[key]);
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => (window.GLYX_VOCAB?.[key] ? resolve(window.GLYX_VOCAB[key]) : reject(new Error(`${src} has no ${key}`)));
      s.onerror = () => {
        loads.delete(src);
        reject(new Error(`Cannot load ${src}`));
      };
      document.head.append(s);
    }));
  }
  return loads.get(src);
}
// The page's other files, named on this file's <script> in index.html in the order they run:
// data-screen is the study screen, Home, Progress, Play, the Difficult words and the word page,
// with their styles (screen.css), for the app's screen and the panel (host.mode "panel");
// data-quiz the quick quiz card's (variant "quiz"). They are added only in a frame that is one
// of those, which the shell's first context says (host.mode is "card" and host.variant null
// until then), so a card on the dashboard and a hidden frame never read the screen's 340 KB.
// Everything of theirs is called through window.Vocab…?. and would be skipped in silence while
// missing: nothing of such a frame is drawn, nor its keys taken, until they are all in (partsIn).
const PARTS = Object.fromEntries(["screen", "quiz"].map((k) => [k, (document.currentScript?.dataset?.[k] || "").split(/\s+/).filter(Boolean)]));
const partsWanted = () => (host.mode === "panel" ? PARTS.screen : host.variant === "quiz" ? PARTS.quiz : []);
const partsGot = new Set();
const partLoads = new Map();
let partsDue = false; // a draw or a glance came while they were on their way

/** One of them, by <script> or <link>; scripts run in the order added. */
function loadPart(src) {
  if (!partLoads.has(src)) {
    partLoads.set(src, new Promise((resolve, reject) => {
      const css = src.endsWith(".css");
      const n = document.createElement(css ? "link" : "script");
      // async off: a script added by a script runs when it arrives otherwise, in any order.
      Object.assign(n, css ? { rel: "stylesheet", href: src } : { src, async: false });
      n.onload = () => {
        partsGot.add(src);
        resolve();
      };
      // Asked for again by the next draw.
      n.onerror = () => {
        partLoads.delete(src);
        reject(new Error(`Cannot load ${src}`));
      };
      // The screen's styles go where they were while every frame loaded them: before vocab.css.
      const before = css ? document.querySelector('link[href="vocab.css"]') : null;
      if (before) before.before(n);
      else document.head.append(n);
    }));
  }
  return partLoads.get(src);
}

/** Null once this frame has the files it needs; else they are added (once), and the promise of them. */
function loadParts() {
  const need = partsWanted().filter((f) => !partsGot.has(f));
  if (!need.length) return null;
  return Promise.all(need.map(loadPart)).then(() => {
    if (!partsDue) return;
    partsDue = false;
    vocab.invalidate("parts");
  }, (e) => host.setStatus("error", e.message));
}
/** Whether they are in; when not, the page is drawn again once they are. */
function partsIn() {
  if (!loadParts()) return true;
  partsDue = true;
  return false;
}
// Asked for as soon as the shell says what the frame is, while the SDK still reads the options
// and the states and the pack loads: the first draw seldom waits. The SDK has applied the
// context by the time this runs (its listener is first).
addEventListener("message", (e) => {
  const m = e?.data;
  if (e.source === window.parent && m && m.glyx === 1 && m.event === "context") void loadParts();
});

const levelKey = (l = lvl, p = pack) => `${p.id}/${p.system}-${l.id}`;

// The plugin has each language's first level (the starter); the language's pack has them all and
// is downloaded by the host once an option names the language (docs/packs.md). The pack is read
// when it is here, the starter until then.
/** host.packs.list(), read once and again when the host says the packs changed. */
let packList = null;
/** The ids of the packs on this computer, as last listed (the pictures read it as they draw). */
let packIds = new Set();
/** Why the last host.packs.list() failed, "" when it did not. */
let listError = "";
const hasPacks = typeof host.supports === "function" && host.supports("packs");
function listPacks() {
  if (!hasPacks) return Promise.resolve(null);
  packList ||= host.packs.list().then(
    (l) => ((listError = ""), (packIds = new Set((l?.installed || []).map((i) => i.id))), l),
    (e) => ((listError = e?.message || String(e)), (packList = null), null),
  );
  return packList;
}
const packOf = (lang) => `cleon.vocab-${lang}`;

/** The words of level `l` of `p`: from its pack, or from the plugin when the level is in it. */
function loadLevel(l, p = pack) {
  if (p.from) return host.packs.read(p.from, `${p.system}-${l.id}.json`).then((d) => d.words);
  if (l.here === false) return Promise.resolve([]);
  return loadScript(`packs/${p.id}/${p.system}-${l.id}.js`, levelKey(l, p)).then((d) => d.words);
}

/** Loads the pack and level `c` names; resolves to what to show, set by `take` (loadFor). */
async function loadPack(c) {
  const lang = langOf(c);
  const list = await listPacks();
  const offer = list?.offered?.find((o) => o.id === packOf(lang)) || null;
  let p = null;
  // The pack is here but cannot be read (damaged): the starter shows, and says so.
  let broken = false;
  if (packIds.has(packOf(lang))) {
    // An older version stays readable while the new one downloads.
    p = await host.packs.read(packOf(lang), "pack.json").then((x) => ({ ...x, from: packOf(lang), offer }), () => ((broken = true), null));
  }
  if (!p) {
    try {
      p = { ...(await loadScript(`packs/${lang}/pack.js`, lang)), from: null, offer, broken, listed: !!list };
    } catch (e) {
      throw Object.assign(new Error(T("packFailed")), { cause: e });
    }
  }
  const l = p.levels.find((x) => x.id === c[p.system]) || p.levels[0];
  try {
    return { pack: p, lvl: l, words: await loadLevel(l, p) };
  } catch (e) {
    throw Object.assign(new Error(T("failed", { level: l.label })), { cause: e, pack: p, lvl: l });
  }
}

/** Why level `l` has no words yet: its language's pack is on its way, failed, or about to start. */
function waitingFor(l) {
  if (!pack || pack.from || l.here !== false) return "";
  const o = pack.offer;
  const lang = host.t(pack.name);
  // What went wrong, for the line's tooltip.
  waitingFor.detail = o?.state === "failed" ? o.error || "" : hasPacks && !pack.listed ? listError || "" : "";
  if (o?.state === "failed") return T("dlFailed", { lang });
  if (o?.state === "downloading") return T("downloading", { lang, size: `${(o.size / 1048576).toFixed(1)} MB` });
  // What does not come by itself is said, rather than "in a moment" for ever.
  if (pack.broken || o?.state === "installed") return T("dlBroken", { lang });
  if (hasPacks && !pack.listed) return T("dlNoList");
  if (!o) return T("dlNone", { level: l.label, lang });
  return T("dlWait", { level: l.label, lang });
}

if (hasPacks) {
  // A pack downloaded, failed or removed: the words are read again from where they are now.
  // Those on the page stay drawn meanwhile, and the card stays where it was (take).
  host.packs.onChange(() => {
    packList = null;
    if (loaded) loaded.stale = true;
    loading = null;
    vocab.invalidate("pack");
  });
}

// ---- Order, queue and the word shown ----

function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}
function shuffled(ids, n) {
  const out = ids.slice();
  // mulberry32
  let a = n >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function buildOrder() {
  const ids = words.map((w) => w.id);
  order = cfg.order === "shuffle" ? shuffled(ids, seed ^ hash(levelKey())) : ids;
}

/** The card in Review: the words known, their meaning hidden until clicked (`mode`). */
const inReview = () => host.variant === "card" && cfg.mode === "review";

/**
 * The words the card goes through. Learn: those not known yet (all of them without skipKnown);
 * Review: those known. Either may run out, and the card then says so and where to go next
 * (drawDone): before, Learn went round the known words once every one was known, so there was no
 * end to it, and Review did little else. The other variants keep going round all the words.
 */
function queue() {
  if (inReview()) return order.filter((id) => known.has(id));
  if (!cfg.skipKnown) return order;
  const left = order.filter((id) => !known.has(id));
  return left.length || host.variant === "card" ? left : order;
}
/** The meaning is hidden: by the option, or in Review, until the word is clicked. */
const hidden = () => (cfg.hideMeaning || inReview()) && !revealed;
const allKnown = () => words.length > 0 && words.every((w) => known.has(w.id));

/** The word on the card: the one saved, or, when it has just been marked known, the next one still to learn. */
function current() {
  if (host.variant === "daily") return byId.get(daily?.id) || null;
  const q = queue();
  if (!q.length) return null;
  if (q.includes(atId)) return byId.get(atId);
  const start = order.indexOf(atId);
  if (start >= 0) {
    for (let i = 1; i <= order.length; i++) {
      const id = order[(start + i) % order.length];
      if (q.includes(id)) return byId.get(id);
    }
  }
  return byId.get(q[0]);
}

async function move(dir) {
  const q = queue();
  const now = current();
  if (!q.length || !now) return;
  const i = q.indexOf(now.id);
  atId = q[(((i < 0 ? 0 : i) + dir) % q.length + q.length) % q.length];
  revealed = false;
  lastMove = Date.now();
  V.stop();
  draw();
  await st.at?.set(atId).catch(() => {});
}

// ---- Known words ----

// The list is shared by every widget of the language and by this widget's own panel. Each mark
// is added to or taken from the list as the host has it, so marks made at the same time on two
// pages are all kept; the page shows its own at once and others' as they come (host.widget).
/** An id as the pack has it now: words renamed by a pack update keep their marks. */
const renamed = (id) => pack?.renamed?.[id] ?? id;
function readKnown() {
  known = new Set((st.known?.value || []).map(renamed));
  learning = new Set((st.learning?.value || []).map(renamed));
}
/** The ids that mark word `id` in a list: its own, and those it had before a pack update. */
const idsOf = (id) => [id, ...Object.keys(pack?.renamed || {}).filter((old) => pack.renamed[old] === id)];
/** "known", "learning" or "new". */
const stateOf = (id) => (known.has(id) ? "known" : learning.has(id) ? "learning" : "new");

/**
 * Marks word `id` known, learning, or neither (new). A word is in one list at most: marking it
 * known takes it out of learning, and learning out of known.
 */
function setWord(id, to) {
  if (!st.known) return;
  const was = stateOf(id);
  if (to === was) return;
  // Unmarking takes out the ids the word had before a pack update too, which still mark it.
  // Shown at once: the SDK draws again with the lists as the page has them. One the host refuses
  // (a full store) is undone, and the card's error line says why (the SDK).
  // A word in both lists (two widgets marking it at once, an import) leaves both.
  if (to !== "known" && known.has(id)) st.known.ops([{ op: "remove", values: idsOf(id) }]).catch(() => {});
  if (to !== "learning" && learning.has(id)) st.learning?.ops([{ op: "remove", values: idsOf(id) }]).catch(() => {});
  if (to === "known") st.known.ops([{ op: "add", values: [id] }]).catch(() => {});
  if (to === "learning") st.learning?.ops([{ op: "add", values: [id] }]).catch(() => {});
  readKnown();
  follow();
}
const toggleKnown = (id, value = !known.has(id)) => setWord(id, value ? "known" : "new");
const toggleLearning = (id, value = !learning.has(id)) => setWord(id, value ? "learning" : "new");

/** After a mark: the card keeps its place in the list (below). */
function follow() {
  // The card keeps its place in the list: a word just marked known gives way to the next one
  // still to learn, which is then the card's word after a restart too.
  if (host.variant === "card" && host.mode !== "panel") {
    const was = current()?.id;
    if (was && was !== atId) {
      atId = was;
      lastMove = Date.now();
      V.stop();
      st.at?.set(atId).catch(() => {});
      draw();
    }
  }
}

// ---- Word of the day ----

/** Today as a day number, in the user's time zone (its formatter kept: the study screen asks often). */
let dayFormat = null;
function today() {
  if (dayFormat?.tz !== host.timeZone) dayFormat = { tz: host.timeZone, f: new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }) };
  const [y, m, d] = dayFormat.f.format(new Date()).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 864e5;
}

/** The word of the day as stored, with ids as the pack has them now. */
const dailyOf = (d) => (d ? { ...d, id: renamed(d.id), past: (d.past || []).map(([day, id]) => [day, renamed(id)]) } : null);

/**
 * The word of the day, the same on every widget of this level: in an order seeded by the level
 * (not by the widget), the first word after yesterday's still to learn. It stays for the day
 * even when it is marked known.
 */
function roll(stored, day = today()) {
  const d = dailyOf(stored);
  if (d?.day === day && byId.has(d.id)) return d;
  const ids = shuffled(words.map((w) => w.id), hash(levelKey()));
  const from = ids.indexOf(d?.id);
  let pick = null;
  for (let i = 1; i <= ids.length && !pick; i++) {
    const id = ids[(from + i + ids.length) % ids.length];
    if (!known.has(id)) pick = id;
  }
  pick ||= ids[(from + 1 + ids.length) % ids.length];
  const past = d?.id && byId.has(d.id) ? [[d.day, d.id], ...(d.past || [])].slice(0, 7) : d?.past || [];
  return { day, id: pick, past };
}

/**
 * The word of the day as stored, rolled over on the page when it is of another day, so the card
 * never shows yesterday's while the new one is saved (saveDaily).
 */
function readDaily() {
  const stored = dailyOf(st.daily?.value);
  daily = words.length && !(stored?.day === today() && byId.has(stored.id)) ? roll(st.daily?.value) : stored;
}

/**
 * Saves the word of the day rolled over, on the value as the host has it, so of two widgets
 * rolling at once one wins and the other takes its word (it comes back as a state change). Not
 * saved: shown all the same, rolled again on the next tick.
 */
let rolling = false;
async function saveDaily() {
  const stored = dailyOf(st.daily?.value);
  if (rolling || !st.daily || !words.length || (stored?.day === today() && byId.has(stored.id))) return;
  rolling = true;
  try {
    await st.daily.update((value) => roll(value));
  } catch {}
  rolling = false;
}

// ---- Drawing ----

/** Marks `node` as the word's item: the host's menu (known, details, Open, Copy) on right-click. */
function asItem(node, e) {
  node.dataset.item = e.id;
  node.dataset.itemActions = `${known.has(e.id) ? "unknown" : "known"} ${learning.has(e.id) ? "unlearning" : "learning"} detail`;
  const m = S.meaning(e.m, cfg).text;
  node.dataset.copy = [S.written(e, pack, cfg), readingUnlessWord(e), m].filter(Boolean).join(" — ");
  if (pack.dict) node.dataset.url = pack.dict.replace("{w}", encodeURIComponent(S.written(e, pack, cfg)));
  return node;
}

const picOf = (e) => (cfg.picture && e.e ? e.e : "");
/** An emoji's file in the picture packs: its code points in hex (🍎 -> 1f34e), as build.mjs names it. */
const artName = (emoji) => [...emoji].map((c) => c.codePointAt(0)).filter((c) => c !== 0xfe0f && c !== 0xfe0e).map((c) => c.toString(16)).join("-");
/**
 * Puts the word's picture in `node`: the drawn one (Fluent Emoji) when the options ask for it and
 * its pack is here, else the emoji; nothing when the word has none or pictures are off.
 */
function picInto(node, e) {
  const emoji = picOf(e);
  const style = cfg.art === "flat" || cfg.art === "color" ? cfg.art : null;
  const id = style && `cleon.vocab-art-${style}`;
  if (!emoji || !id || !packIds.has(id)) {
    node.textContent = emoji;
    return node;
  }
  const img = el("img");
  img.src = host.packs.url(id, `${style}/${artName(emoji)}.svg`);
  img.alt = emoji;
  img.draggable = false;
  Object.assign(img.style, { width: "1em", height: "1em", display: "block" });
  // Not every emoji has a drawing (flags): the emoji stands in.
  img.addEventListener("error", () => (node.textContent = emoji), { once: true });
  node.replaceChildren(img);
  return node;
}

/** Hán Việt, the Vietnamese reading of a character: in Vietnamese, whatever the app's language. */
function hvNode(text) {
  const d = el("div", "hv", text);
  d.lang = "vi";
  return d;
}

/** The card's own speakers (index.html): named for what they read. */
function sayNamed(b, label) {
  if (!b) return;
  b.setAttribute("aria-label", label);
  b.title = label;
}

function meaningInto(node, e) {
  const hide = hidden();
  const m = S.meaningNode(e.m, cfg);
  node.replaceChildren(...(hide ? [T("show")] : m.childNodes.length ? [...m.childNodes] : []));
  node.lang = hide ? host.locale : m.lang;
  node.classList.toggle("hidden", hide);
}

function drawLine(e) {
  const line = $("line");
  asItem(line, e);
  picInto(line.querySelector(".pic"), e);
  line.querySelector(".w").replaceWith(S.headword(e, pack, cfg, { ruby: false }));
  sayNamed(line.querySelector(".say"), listenTo(e));
  const rd = readingUnlessWord(e) ? S.readingNode(e, pack, cfg) : el("span", "rd");
  rd.dataset.minW = "narrow";
  line.querySelector(".rd").replaceWith(rd);
  meaningInto(line.querySelector(".mn"), e);
  line.querySelector(".pos").textContent = S.posLabel(e);
  const ex = line.querySelector(".ex1");
  ex.textContent = cfg.examples && e.x && !hidden() ? S.spokenSentence(e.x, pack, cfg) : "";
  ex.lang = S.tagOf(pack, cfg);
  line.querySelector(".meta").textContent = where();
  line.title = titleOf(e);
}

function drawTile(e) {
  const tile = $("tile");
  asItem(tile, e);
  // Ruby over a CJK word leaves no room for the picture as well.
  const tp = tile.querySelector(".pic");
  if (pack.script === "Latn") picInto(tp, e);
  else tp.textContent = "";
  tile.querySelector(".w").replaceWith(S.headword(e, pack, cfg));
  meaningInto(tile.querySelector(".mn"), e);
  tile.title = titleOf(e);
}
/** What the word's tooltip and summary may say: not the reading or meaning while the card hides them. */
function answers(e) {
  const reading = cfg.reading === "off" || (cfg.reading === "click" && !revealed) ? "" : readingUnlessWord(e);
  const meaning = hidden() ? "" : S.meaning(e.m, cfg).text;
  return { reading, meaning };
}
const titleOf = (e) => [S.written(e, pack, cfg), answers(e).reading, answers(e).meaning].filter(Boolean).join("\n");

function drawCard(e) {
  const card = $("card");
  asItem(card, e);
  card.toggleAttribute("data-known", known.has(e.id));
  card.toggleAttribute("data-learning", learning.has(e.id));
  const pic = card.querySelector(".pic");
  picInto(pic, e);
  pic.hidden = !picOf(e);
  card.querySelector(".w").replaceWith(S.headword(e, pack, cfg));
  card.querySelector(".pos").textContent = S.posLabel(e);
  sayNamed(card.querySelector(".say"), listenTo(e));
  // The reading line: IPA for English. For Chinese and Japanese the ruby over the word has the
  // reading, so the line only has romaji, when asked for.
  const rd = card.querySelector(".rd");
  if (pack.script === "Latn") rd.replaceChildren(S.readingNode(e, pack, cfg));
  else rd.textContent = pack.script === "Jpan" && cfg.romanization ? e.rm || "" : "";
  rd.lang = pack.script === "Jpan" ? pack.romanLang : pack.readingLang;
  rd.hidden = !rd.textContent;
  const hv = card.querySelector(".hv");
  hv.textContent = S.hanViet(e, cfg);
  hv.hidden = !hv.textContent;
  meaningInto(card.querySelector(".mn"), e);
  const date = card.querySelector(".date");
  date.hidden = host.variant !== "daily";
  if (!date.hidden) date.textContent = new Intl.DateTimeFormat(host.locale, { weekday: "long", day: "numeric", month: "numeric", timeZone: host.timeZone }).format(new Date());
}

function drawExample(e) {
  const ex = $("ex");
  const x = e.x;
  ex.hidden = !cfg.examples || !x;
  if (ex.hidden) return;
  const s = ex.querySelector(".s span");
  s.replaceWith(S.sentence(x, e, pack, cfg));
  sayNamed(ex.querySelector(".say"), T("listenEx"));
  const sr = ex.querySelector(".sr");
  sr.textContent = pack.script === "Hani" && cfg.reading !== "off" ? x.r || "" : "";
  sr.lang = pack.readingLang;
  sr.hidden = !sr.textContent;
  const tr = ex.querySelector(".tr");
  const hide = hidden();
  const m = x.m ? S.meaning(x.m, cfg) : null;
  // No translation into the language being learnt (English meanings for the English pack).
  tr.textContent = m && !hide && S.meaningLang(cfg) !== pack.id ? m.text : "";
  tr.lang = m?.lang || "";
  tr.hidden = !tr.textContent;
}

/** The footer's icons, in one stroke: the mode it is in (an open book, a repeat), another word. */
const ICONS = {
  learn: '<path d="M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0"/><path d="M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0"/><path d="M3 6v13"/><path d="M12 6v13"/><path d="M21 6v13"/>',
  review: '<path d="M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"/><path d="M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"/>',
  random: '<path d="M18 4l3 3l-3 3"/><path d="M18 20l3 -3l-3 -3"/><path d="M3 7h3a5 5 0 0 1 5 5a5 5 0 0 0 5 5h5"/><path d="M21 7h-5a4.98 4.98 0 0 0 -3 1m-4 8a4.98 4.98 0 0 1 -3 1h-3"/>',
};
function setIcon(b, name) {
  if (b.dataset.icon === name) return;
  b.dataset.icon = name;
  b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

/**
 * The footer, with a card: the mode switch and another word at random (icons, always there), and
 * between them the mode's two buttons, while there is a word. Learning: Not yet (the next word,
 * it stays to learn) and Got it (known: it leaves Learning for Review). Review: Forgot (back to
 * the words to learn) and Still know (the next word). The word of the day has Got it alone.
 */
function drawMarks(e) {
  const box = $("marks");
  box.hidden = host.variant === "grid" || (host.variant === "daily" && !e);
  if (box.hidden) return;
  const card = host.variant === "card";
  const review = inReview();
  const n = words.filter((w) => known.has(w.id)).length;
  const label = {
    no: review ? ["forgot", "forgotHint"] : ["notYet", "notYetHint"],
    yes: review ? ["stillKnow", "stillKnowHint"] : ["gotIt", "gotItHint"],
  };
  box.classList.toggle("daily", !card);
  for (const b of box.querySelectorAll("button")) {
    const mark = b.dataset.mark;
    if (mark === "mode") {
      b.hidden = !card;
      // The mode it is in; its tooltip says where a click goes.
      setIcon(b, review ? "review" : "learn");
      b.title = review ? T("toLearn", { n: words.length - n }) : T("toReview", { n });
      b.setAttribute("aria-label", b.title);
    } else if (mark === "random") {
      b.hidden = !card;
      setIcon(b, "random");
      b.disabled = queue().length < 2;
      b.title = T("randomWord");
      b.setAttribute("aria-label", b.title);
    } else {
      // The word of the day: Got it alone, lit when the word is known. Without a word the two
      // keep their room, unseen, so the icons at the ends stay where they are.
      b.hidden = !card && mark === "no";
      b.classList.toggle("unseen", !e);
      b.disabled = !e;
      b.textContent = T(label[mark][0]);
      b.title = T(label[mark][1]);
      b.setAttribute("aria-pressed", String(!card && !!e && known.has(e.id)));
    }
  }
}
$("marks").addEventListener("click", (ev) => {
  const b = ev.target instanceof Element && ev.target.closest("button[data-mark]");
  if (!b || b.disabled) return;
  const mark = b.dataset.mark;
  if (mark === "mode") return patchConfig({ mode: inReview() ? "learn" : "review" });
  const e = current();
  if (!e) return;
  if (host.variant !== "card") return toggleKnown(e.id);
  if (mark === "random") move(1 + Math.floor(Math.random() * (queue().length - 1)));
  // Learning: Got it marks it known, so it leaves the words to learn and the card goes on.
  else if (mark === "yes") inReview() ? move(1) : setWord(e.id, "known");
  // Review: Forgot takes it out of the known words, back to the ones to learn.
  else if (inReview()) setWord(e.id, "new");
  else move(1);
});

/** At 12x8: the next words to learn, or, for the word of the day, the past days' words. */
function drawNext(e) {
  const list = $("nextList");
  let ids;
  let head;
  if (host.variant === "daily") {
    ids = (daily?.past || []).map(([, id]) => id).filter((id) => byId.has(id));
    head = T("earlier");
  } else {
    const q = queue();
    const i = q.indexOf(e.id);
    ids = q.length > 1 ? Array.from({ length: Math.min(6, q.length - 1) }, (_, k) => q[(i + 1 + k) % q.length]) : [];
    head = T("upNext");
  }
  $("nextHead").textContent = head;
  list.replaceChildren(...ids.map((id) => {
    const w = byId.get(id);
    // Review hides the meanings of the words to come too.
    const li = asItem(el("li", "", S.headword(w, pack, cfg, { ruby: false }), inReview() ? null : S.meaningNode(w.m, cfg), el("small", "", readingUnlessWord(w))), w);
    li.addEventListener("click", () => host.openPanel("detail", { id }));
    return li;
  }));
  $("next").hidden = !ids.length;
}

function where() {
  if (host.variant !== "card") return lvl.label;
  const q = queue();
  const i = q.indexOf(current()?.id);
  return `${lvl.label} · ${i + 1}/${q.length}`;
}

/**
 * The footer: with a card, its buttons at the left and at the right the level with the words
 * known of it ("C2 · 3/7 ✓", the bar under them) and those being learnt; the word's place in the
 * list is the title bar's ‹ 1/7 ›. Two labels and the buttons did not fit a 6-cell card. The grid
 * keeps where it is and the counts in words. The sentences are the footer's tooltip.
 */
function drawFooter() {
  const n = words.filter((w) => known.has(w.id)).length;
  const foot = $("foot");
  const marks = host.variant !== "grid";
  foot.classList.toggle("with-marks", marks);
  foot.querySelector(".where").textContent = host.variant === "grid" ? `${lvl.label} · ${words.length}` : where();
  const count = foot.querySelector(".count");
  const l = words.filter((w) => learning.has(w.id)).length;
  const fmt = (x) => x.toLocaleString(host.locale);
  const long = [T("known", { n: fmt(n) }), l ? T("learningN", { n: fmt(l) }) : ""].filter(Boolean).join(" · ");
  const q = queue();
  const i = q.indexOf(current()?.id);
  if (inReview() && i >= 0) count.textContent = T("reviewCount", { i: fmt(i + 1), n: fmt(q.length) });
  else if (allKnown()) count.replaceChildren(el("span", "done", T("allKnown", { level: lvl.label })));
  else if (marks) count.textContent = [T("progress", { level: lvl.label, n: fmt(n), of: fmt(words.length) }), l ? `${fmt(l)} ◐` : ""].filter(Boolean).join(" · ");
  else count.textContent = long;
  foot.title = [
    marks && host.variant === "card" && i >= 0 ? T("wordOf", { i: i + 1, n: q.length }) : "",
    marks ? `${lvl.label}: ${long}` : "",
    lvl.total ? T("inPack", { n: words.length, total: lvl.total.toLocaleString(host.locale), level: lvl.label }) : "",
  ].filter(Boolean).join("\n");
  foot.querySelector(".bar i").style.width = `${words.length ? (n / words.length) * 100 : 0}%`;
}

function drawGrid() {
  const list = $("grid");
  list.replaceChildren(...words.map((w) => {
    const li = asItem(el("li", stateOf(w.id) === "new" ? "" : stateOf(w.id)), w);
    li.tabIndex = 0;
    if (flipped.has(w.id)) li.classList.add("flipped");
    const cjk = pack.script !== "Latn";
    const mn = S.meaningNode(w.m, cfg);
    if (cfg.hideMeaning && !flipped.has(w.id)) mn.classList.add("hidden");
    const say = el("button", "say", ico("speaker"));
    say.type = "button";
    say.title = T("listen");
    say.setAttribute("aria-label", listenTo(w));
    say.addEventListener("click", (ev) => {
      ev.stopPropagation();
      V.speak(S.spoken(w, pack, cfg), { pack, cfg, button: say });
    });
    li.append(...[
      !cjk && picOf(w) ? picInto(el("span", "pic emo"), w) : null,
      S.headword(w, pack, cfg, { ruby: false }),
      cfg.reading !== "off" && readingUnlessWord(w) ? S.readingNode(w, pack, cfg) : null,
      mn, say,
    ].filter(Boolean));
    if (cfg.reading === "click" && !flipped.has(w.id)) li.querySelector(".rd")?.style.setProperty("visibility", "hidden");
    li.title = titleOf(w);
    li.addEventListener("click", () => {
      if (flipped.has(w.id)) flipped.delete(w.id);
      else flipped.add(w.id);
      drawGrid();
      pageGrid();
    });
    return li;
  }));
  pageGrid();
}

/** Shows one page of tiles: as many rows as fit above the footer. */
function pageGrid() {
  const list = $("grid");
  const tiles = [...list.children];
  const first = tiles[0];
  if (!first) return;
  // Measured with one tile shown, from the bottom of the page up past the notice and footer;
  // every length from getBoundingClientRect, so a larger text size (a zoom) does not mix units.
  tiles.forEach((t) => (t.hidden = t !== first));
  const cs = getComputedStyle(list);
  const cols = Math.max(1, cs.gridTemplateColumns.split(" ").filter(Boolean).length);
  const tile = first.getBoundingClientRect();
  const scale = first.offsetHeight ? tile.height / first.offsetHeight : 1;
  const gap = (parseFloat(cs.rowGap) || 0) * scale;
  const below = (part) => (part.hidden || part.hasAttribute("data-off") ? 0 : part.getBoundingClientRect().height);
  const bottom = document.body.getBoundingClientRect().bottom - parseFloat(getComputedStyle(document.body).paddingBottom) * scale;
  const room = bottom - list.getBoundingClientRect().top - below($("notice")) - below($("foot"));
  const rows = Math.max(1, Math.floor((room + gap) / (tile.height + gap)));
  const size = cols * rows;
  pages = Math.max(1, Math.ceil(tiles.length / size));
  page = Math.min(page, pages - 1);
  tiles.forEach((t, i) => (t.hidden = i < page * size || i >= (page + 1) * size));
  host.actions.update("page", { hidden: pages < 2, text: `${page + 1}/${pages}`, first: page === 0, last: page === pages - 1 });
  host.fit();
}

function notice(...parts) {
  const n = $("notice");
  const children = parts.filter((c) => c != null);
  n.replaceChildren(...children);
  n.hidden = !children.length;
}

function button(text, onclick, cls = "btn") {
  const b = el("button", cls, text);
  b.type = "button";
  b.addEventListener("click", onclick);
  return b;
}

/**
 * The screen's line icons, in the shell's stroke (1.8, currentColor, 16 px), where emoji once
 * stood: an emoji is drawn in the system font's own colours, so the app looked like another
 * product beside the others, and a screen reader read it by its name ("speaker high volume").
 * Pictures of words, the badges' art and a card's glance keep their emoji: those are content.
 */
const GLYPHS = {
  speaker: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4.1 2-6 .5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  map: '<path d="m9 4-6 2.5v14L9 18l6 2.5 6-2.5v-14L15 6.5z"/><path d="M9 4v14M15 6.5v14"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  sprout: '<path d="M12 21v-8"/><path d="M12 13c0-4-3-6-7-6 0 4 3 6 7 6z"/><path d="M12 11c0-3.5 2.5-6 7-6 0 3.5-2.5 6-7 6z"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>',
  cards: '<rect x="3" y="7" width="13" height="14" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v12"/>',
  gamepad: '<path d="M7.5 8h9a4.5 4.5 0 0 1 4.4 5.4l-.6 3a2.5 2.5 0 0 1-4.4 1L14.5 16h-5l-1.4 1.4a2.5 2.5 0 0 1-4.4-1l-.6-3A4.5 4.5 0 0 1 7.5 8z"/><path d="M8 11v3M6.5 12.5h3"/><path d="M15.5 12h.01M17.5 13.5h.01"/>',
  puzzle: '<path d="M9 3h6v3a2 2 0 1 0 4 0V5h1a1 1 0 0 1 1 1v5h-3a2 2 0 1 0 0 4h3v5a1 1 0 0 1-1 1h-5v-3a2 2 0 1 0-4 0v3H6a1 1 0 0 1-1-1v-5h1a2 2 0 1 0 0-4H5V6a1 1 0 0 1 1-1h3z"/>',
  review: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  trophy: '<path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5a2.5 2.5 0 0 0 2.5 5M17 6h2.5a2.5 2.5 0 0 1-2.5 5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4-4L6 21"/>',
  ear: '<path d="M6 8.5a6.5 6.5 0 1 1 13 0c0 6-6 6-6 10a3.5 3.5 0 1 1-7 0"/><path d="M15 8.5a2.5 2.5 0 0 0-5 0v1a2 2 0 1 1 0 4"/>',
  bubble: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  sparkle: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 3v4M17 5h4"/>',
  bulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5A5.9 5.9 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6M10 22h4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M10 2h4"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
};
/** An icon's markup, `size` px square (16 as the shell's), drawn in the text's colour. */
const glyph = (name, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[name] || GLYPHS.target}</svg>`;
/** An icon as an element, hidden from assistive tech: the text beside it, or its button's name, says it. */
function ico(name, cls = "", size = 16) {
  const s = el("span", `ic${cls ? ` ${cls}` : ""}`);
  s.innerHTML = glyph(name, size);
  s.setAttribute("aria-hidden", "true");
  return s;
}
/**
 * A speaker button: its name says what it reads ("Listen: apple"), so a list of them is not a
 * column of the same "Listen", and the icon is not read as an emoji's name. `title` the tooltip.
 */
function sayButton(onclick, label, cls = "say", title = label) {
  const b = button("", onclick, cls);
  b.append(ico("speaker"));
  b.setAttribute("aria-label", label);
  b.title = title;
  return b;
}
/** "Listen: <word>", the name of a word's speaker. */
const listenTo = (w) => T("listenTo", { w: S.written(w, pack, cfg) });

// host.ui (docs/sdk-kit.md §2), where the host has it: a test's or an older host's page goes on without.
/** Runs `draw` and gives the focus back to the element that had it (found by id or data-key). */
const keepFocus = (root, draw) => (host.ui?.keepFocus && root ? host.ui.keepFocus(root, draw) : draw());
/** Says `text` to a screen reader once (an assertive one for an error). */
const announce = (text, opts) => host.ui?.announce?.(text, opts);

/**
 * A line saying what went wrong: the sentence says what happened and what to do, and what the
 * host said is its tooltip, for a report (a raw "QuotaExceededError" in the middle of a
 * sentence said nothing to the reader).
 */
function errNote(text, detail = "", cls = "st-err") {
  const p = el("p", cls, text);
  p.setAttribute("role", "alert");
  if (detail) p.title = detail;
  return p;
}

/**
 * Single-key shortcuts (a letter, a digit, a symbol with no Ctrl or Alt): on unless turned off
 * in the ⋯ menu (studyPrefs.keys), for whoever types by voice or has a key pressed by accident
 * (WCAG 2.1.4). Enter, Space, Esc and the arrows are not single characters and keep working.
 */
const singleKeys = () => study.h?.prefs?.value?.keys !== false;
const isCharKey = (ev) => (ev.key || "").length === 1 && ev.key !== " " && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
const isField = (t) => !!t && (t.matches?.("input, textarea, select, [contenteditable]") || !!t.isContentEditable);

/**
 * The level, as a button with a chevron that opens the list of levels (a menu): the level
 * studied changes, as the done screen's Next level does. It looked like a tab or a button while
 * it was a plain label, and the levels were only in the card's options. Opening and moving
 * through the menu redraw nothing but the menu.
 */
function levelPick() {
  const levels = pack?.levels || [];
  if (levels.length < 2) return el("span", "st-lvl", lvl.label);
  const wrap = el("span", "lv-pick");
  const b = el("button", "st-lvl lv-btn", el("span", "", lvl.label), ico("chevron", "lv-chev", 14));
  b.type = "button";
  b.id = "lv-btn";
  b.title = T("levelBtn", { level: lvl.label });
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-haspopup", "menu");
  b.setAttribute("aria-expanded", "false");
  let menu = null;
  const items = () => [...(menu?.querySelectorAll(".g-mi") || [])];
  const close = (focus) => {
    if (!menu) return;
    menu.remove();
    menu = null;
    levelMenuClose = null;
    b.setAttribute("aria-expanded", "false");
    if (focus) b.focus?.();
  };
  const open = (at = null) => {
    menu = el("div", "g-menu lv-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", T("levels"));
    for (const x of levels) {
      const on = x.id === lvl.id;
      const mi = el("button", "g-mi", el("span", "lv-mark", on ? ico("check") : ""), el("span", "", x.label));
      mi.type = "button";
      mi.tabIndex = -1;
      mi.dataset.key = `lv:${x.id}`;
      mi.setAttribute("role", "menuitemradio");
      mi.setAttribute("aria-checked", String(on));
      mi.addEventListener("click", (ev) => {
        ev.stopPropagation?.();
        close(true);
        if (!on) patchConfig({ [pack.system]: x.id });
      });
      menu.append(mi);
    }
    // The menu's keys are its own: a letter here never reaches the card under it.
    menu.addEventListener("keydown", (ev) => {
      const all = items();
      const i = all.indexOf(document.activeElement);
      const k = ev.key;
      ev.stopPropagation?.();
      if (k === "ArrowDown" || k === "ArrowUp") all[(i + (k === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
      else if (k === "Home" || k === "End") all[k === "Home" ? 0 : all.length - 1]?.focus();
      else if (k === "Escape" || k === "Tab") close(k === "Escape");
      else return;
      if (k !== "Tab") ev.preventDefault?.();
    });
    wrap.append(menu);
    levelMenuClose?.();
    levelMenuClose = () => close(false);
    b.setAttribute("aria-expanded", "true");
    const all = items();
    (at === "last" ? all.at(-1) : all.find((x) => x.getAttribute("aria-checked") === "true") || all[0])?.focus?.();
  };
  b.addEventListener("click", (ev) => {
    ev.stopPropagation?.();
    if (menu) close(false);
    else open();
  });
  b.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    if (!menu) open(ev.key === "ArrowUp" ? "last" : null);
  });
  wrap.append(b);
  return wrap;
}
/** Closes the level menu that is open, if one is (a click elsewhere). */
let levelMenuClose = null;
document.addEventListener("click", (ev) => {
  if (levelMenuClose && !ev.target?.closest?.(".lv-pick")) levelMenuClose();
});

/** The app's name, at the head of a screen (hidden where the window is narrow: the tabs need the room). */
const appTitle = () => (host.surface ? el("h1", "st-app", T("appName")) : null);

let voiceHint = false;
function drawNotice() {
  if (!words.length) return notice(waitingFor(lvl) || T("noWords", { level: lvl.label }));
  // Not on a short grid, where it would leave no room for a row of words.
  const room = host.variant !== "grid" || !["line", "short"].includes(host.size.h);
  if (V.ready && !V.voiceFor(pack, cfg) && !voiceHint && room) {
    return notice(T("noVoice", { lang: host.t(pack.voiceName) }), button(T("dismiss"), async () => {
      voiceHint = true;
      draw();
      await st.voiceHint?.set(true);
    }));
  }
  notice();
}

function updateActions(e) {
  const card = host.variant === "card";
  const grid = host.variant === "grid";
  const q = queue();
  host.actions.update("word", { hidden: !card || q.length < 2, text: e ? `${q.indexOf(e.id) + 1}/${q.length}` : "" });
  // Got it and the rest are under the card; Learning is not a step of its own any more.
  host.actions.update("known", { hidden: true, value: !!e && known.has(e.id) });
  host.actions.update("learning", { hidden: true, value: !!e && learning.has(e.id) });
  host.actions.update("reshuffle", { hidden: host.variant !== "card" || cfg.order !== "shuffle" || words.length < 2 });
  for (const sys of ["cefr", "hsk", "jlpt"]) host.actions.update(sys, { hidden: sys !== pack.system || pack.levels.length < 2 });
  if (!grid) host.actions.update("page", { hidden: true });
}

/** The tray and pills: the word and its meaning; the grid says how many are known. */
function glanceOf(e) {
  // The quick quiz (quiz.js): its word, its meaning a "?".
  if (host.variant === "quiz" && window.VocabQuiz) return window.VocabQuiz.glance();
  if (host.variant === "grid" || !e) {
    const n = words.filter((w) => known.has(w.id)).length;
    return { emoji: "📖", text: lvl.label.replace(/\s/g, "").slice(0, 4), sub: T("known", { n }), progress: words.length ? Math.round((n / words.length) * 100) : 0 };
  }
  const w = S.written(e, pack, cfg);
  const short = pack.script !== "Latn" && [...w].length <= 4;
  const cut = (s) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
  const { reading, meaning } = answers(e);
  return {
    emoji: e.e || "📖",
    text: short ? w : lvl.label.replace(/\s/g, "").slice(0, 4),
    sub: [cut([short ? "" : w, reading].filter(Boolean).join(" ")), cut(meaning)].filter(Boolean).join("\n"),
    tooltip: [w, reading, meaning, meaning && e.x ? S.spokenSentence(e.x, pack, cfg) : ""].filter(Boolean).join("\n").slice(0, 120),
  };
}

let drawnId = null;
/** The mode the card was drawn in last: a new one starts at its first word (render). */
let shownMode = null;

/** Sets options from the card (`quick` ones): the mode, the level. */
const patchConfig = (p) => host.config.patch(p).catch((err) => host.setStatus("error", err.message));

/**
 * In place of the card when its words have run out. Learn: every word of the level known, with
 * Review and the next level (none after the last). Review: no word known yet, with Learn.
 */
function drawDone(show) {
  const box = $("done");
  box.hidden = !show;
  if (!show) return;
  const at = pack.levels.findIndex((x) => x.id === lvl.id);
  const next = at >= 0 ? pack.levels[at + 1] : null;
  const btn = (text, p, cls = "btn") => button(text, () => patchConfig(p), cls);
  let parts;
  if (inReview()) {
    parts = ["◐", T("nothingTitle", { level: lvl.label }), T("nothingSub"), [btn(T("learnLevelBtn", { level: lvl.label }), { mode: "learn" }, "btn primary")]];
  } else {
    parts = ["✓", T("doneTitle", { n: words.length.toLocaleString(host.locale), level: lvl.label }),
      next ? T("doneSubNext", { next: next.label }) : T("doneSubLast"),
      [btn(T("reviewLevel", { level: lvl.label }), { mode: "review" }, next ? "btn" : "btn primary"),
        next ? btn(T("nextLevel", { level: next.label }), { [pack.system]: next.id, mode: "learn" }, "btn primary") : null]];
  }
  box.querySelector(".d-icon").textContent = parts[0];
  box.querySelector(".d-title").textContent = parts[1];
  box.querySelector(".d-sub").textContent = parts[2];
  box.querySelector(".d-acts2").replaceChildren(...parts[3].filter(Boolean));
}

function draw() {
  // Nor before the screen's or the quiz's files are in (partsIn draws again then).
  if (!pack || !partsIn()) return;
  const root = document.documentElement;
  Object.assign(root.dataset, { pack: pack.id, script: pack.script, reading: cfg.reading || "shown" });
  root.toggleAttribute("data-revealed", revealed);
  root.toggleAttribute("data-tones", pack.id === "zh" && !!cfg.toneColors);
  root.toggleAttribute("data-nopic", !cfg.picture);
  root.toggleAttribute("data-mute", !V.voiceFor(pack, cfg));
  // The study screen fills its window (index.html, html[data-route=study]); the list scrolls.
  if (host.mode === "panel") root.dataset.route = host.route?.name || "all";
  else delete root.dataset.route;
  if (host.mode === "panel") {
    return drawPanel().then(() => {
      // A tab chosen by the keyboard has the focus on the page it opened.
      const t = tabFocus && $(`tab-${tabFocus}`);
      tabFocus = null;
      t?.focus?.({ preventScroll: true });
    });
  }
  // The quick quiz (quiz.js) draws its own card in #quiz; the others hide it.
  const quiz = host.variant === "quiz" && !!window.VocabQuiz;
  $("quiz").hidden = !quiz;
  $("foot").hidden = quiz;
  if (quiz) return window.VocabQuiz.draw();
  const grid = host.variant === "grid";
  const e = grid ? null : current();
  // A new word starts hidden again, whoever moved the card on (another widget marking it known).
  if (e?.id !== drawnId) revealed = false;
  drawnId = e?.id ?? null;
  root.toggleAttribute("data-revealed", revealed);
  $("main").hidden = grid || !e;
  $("line").hidden = $("tile").hidden = grid || !e;
  $("grid").hidden = !grid;
  // The notice and footer first: the grid's page is what fits above them.
  drawNotice();
  drawFooter();
  drawMarks(grid ? null : e);
  drawDone(host.variant === "card" && !e && words.length > 0);
  if (grid) drawGrid();
  else if (e) {
    drawLine(e);
    drawTile(e);
    drawCard(e);
    drawExample(e);
    drawNext(e);
  }
  updateActions(e);
  host.fit();
  fitWords();
}

/** Long words fit their row: the font shrinks, then an ellipsis. */
function fitWords() {
  for (const w of document.querySelectorAll("#card .w, #tile .w")) if (w.offsetParent) S.fitText(w, 16);
  if (host.variant === "grid") pageGrid();
}

// ---- Panel: every word of the level, or one word at length ----

async function drawPanel() {
  const box = $("panel");
  const route = host.route || { name: "all", params: null };
  // Another route, or the detail of another word: what the panel showed before goes (a second
  // openPanel("detail") once kept the first word, as the detail was read from the route once).
  const key = `${route.name}:${route.params?.id ?? ""}`;
  // The level the list showed was chosen while another was studied (a screen kept open while the
  // done screen's Next level moved on): the list follows the studied one again.
  if (panel.levelFor !== lvl.id) panel.level = null;
  if (panel.route !== key) {
    panel.route = key;
    panel.detail = route.name === "detail" ? route.params?.id ?? null : null;
    panel.focused = false;
    study.focusKey = "";
    // A stroke traced when the screen went (D mid-stroke): its canvas is gone, so is its pointerup.
    study.drawing = false;
    if (route.params?.level) panel.level = route.params.level;
  }
  // Listen (listen.js) reads aloud on the Play tab only: another route stops it.
  if (route.name !== "play") window.VocabListen?.stop();
  // A tabpanel only under the tabs (screenTabs says so again when it draws them).
  box.removeAttribute("role");
  box.removeAttribute("aria-labelledby");
  levelMenuClose?.();
  if (route.name === "study") return studyHeld() ? undefined : drawStudy(box);
  if (route.name === "progress" && window.VocabProgress) return window.VocabProgress.draw(box);
  // The Play tab (play.js): games that never move the review states.
  if (route.name === "play" && window.VocabPlay) return window.VocabPlay.draw(box);
  const l = pack.levels.find((x) => x.id === (panel.level ?? route.params?.level ?? lvl.id)) || lvl;
  panel.level = l.id;
  panel.levelFor = lvl.id;
  let list;
  try {
    list = l.id === lvl.id ? words : await loadLevel(l);
  } catch {
    box.replaceChildren(el("p", "p-empty", T("failed", { level: l.label })));
    return;
  }
  const wait = !list.length && waitingFor(l);
  const ids = new Map(list.map((w) => [w.id, w]));
  const from = route.params?.from;
  if (panel.detail != null && ids.has(panel.detail)) return drawDetail(box, ids.get(panel.detail), l, from === "study" || from === "play" ? from : route.name === "all");

  const q = el("input", "p-q");
  q.type = "search";
  q.placeholder = T("search");
  q.setAttribute("aria-label", T("search"));
  q.value = panel.query;
  q.id = "p-q";
  // On a screen: the app's name and the tabs, then the list's own heading.
  const head = host.surface ? el("div", "st-bar g-apphead p-head", appTitle(), screenTabs("all")) : null;
  const bar = el("div", "p-bar", el("h2", "", `${host.t(pack.name)} · ${l.label}`));
  if (pack.levels.length > 1) {
    bar.append(el("div", "g-seg", ...pack.levels.map((x) => {
      const b = button(x.label, () => {
        panel.level = x.id;
        drawPanel();
      }, "");
      b.setAttribute("aria-pressed", String(x.id === l.id));
      b.dataset.key = `lvl:${x.id}`;
      return b;
    })));
  }
  const filters = el("div", "g-seg", ...[["all", "all"], ["learning", "learningTab"], ["new", "newTab"], ["known", "knownTab"]].map(([k, label]) => {
    const b = button(T(label), () => {
      panel.filter = k;
      drawPanel();
    }, "");
    b.setAttribute("aria-pressed", String(panel.filter === k));
    b.dataset.key = `f:${k}`;
    return b;
  }));
  // Difficult, on a screen (difficult.js): the words missed in games and sessions.
  if (host.surface) window.VocabDifficult?.tab(filters, panel, drawPanel);
  // List · Map, on a screen or a panel that loaded the screen's files (wordmap.js).
  const M = window.VocabMap;
  const asMap = !!M && panel.view === "map" && panel.filter !== "difficult";
  if (M) bar.append(M.toggle(drawPanel));
  bar.append(q, filters);
  if (l.id !== lvl.id) bar.append(button(T("learnLevel"), () => host.config.patch({ [pack.system]: l.id }).catch(() => {}), "btn primary"));
  const ul = el("ul", "p-list");
  const map = asMap ? M.big(list, l.label, (w) => {
    panel.detail = w.id;
    drawPanel();
  }, (f) => {
    panel.filter = f;
    drawPanel();
  }) : null;
  const fill = () => {
    if (map) return map._wmDraw?.();
    const needle = S.fold(panel.query.trim());
    if (panel.filter === "difficult" && window.VocabDifficult) return window.VocabDifficult.fill(ul, list, needle, (w) => row(w, l), wait);
    const shown = list.filter((w) => (panel.filter === "all" || panel.filter === stateOf(w.id)) && (!needle || S.searchKey(w).includes(needle)));
    ul.replaceChildren(...(shown.length ? shown.map((w) => row(w, l)) : [el("li", "p-empty", wait || T("none"))]));
  };
  q.addEventListener("input", () => {
    panel.query = q.value;
    fill();
  });
  // A filter, a level or a word's mark redraws the list: the focus stays on what had it.
  keepFocus(box, () => {
    box.replaceChildren(...[head, bar, map || ul, credits()].filter(Boolean));
    fill();
  });
  if (!panel.focused) {
    panel.focused = true;
    q.focus();
  }
}

/** The reading, unless it is the word itself (a word written in kana). */
function readingUnlessWord(w) {
  const r = S.readingText(w, pack, cfg);
  return r === S.written(w, pack, cfg) ? "" : r;
}

function row(w, l) {
  const word = S.written(w, pack, cfg);
  const tick = button("✓", (ev) => {
    ev.stopPropagation();
    toggleKnown(w.id);
  }, "tick");
  tick.setAttribute("aria-pressed", String(known.has(w.id)));
  tick.title = known.has(w.id) ? T("isKnown") : T("markKnown");
  // Each row's buttons by its word: a column of the same "Mark as known" said nothing of which.
  tick.setAttribute("aria-label", `${T("markKnown")}: ${word}`);
  tick.dataset.key = `k:${w.id}`;
  const learn = button("◐", (ev) => {
    ev.stopPropagation();
    toggleLearning(w.id);
  }, "tick learn");
  learn.setAttribute("aria-pressed", String(learning.has(w.id)));
  learn.title = learning.has(w.id) ? T("isLearning") : T("markLearning");
  learn.setAttribute("aria-label", `${T("markLearning")}: ${word}`);
  learn.dataset.key = `l:${w.id}`;
  const say = sayButton((ev) => {
    ev.stopPropagation();
    V.speak(S.spoken(w, pack, cfg), { pack, cfg, button: say });
  }, listenTo(w), "say", T("listen"));
  say.dataset.key = `s:${w.id}`;
  // The word's picture, or its first letter on a tile of its colour (wordpage.js).
  const pic = el("span", "p-pic emo");
  picInto(pic, w);
  if (!pic.childNodes.length) {
    pic.classList.remove("emo");
    pic.classList.add("mono");
    window.VocabWordPage?.tint(pic, w);
    const m = el("span", "", [...S.written(w, pack, cfg)][0] || "?");
    m.lang = S.tagOf(pack, cfg);
    pic.append(m);
  }
  pic.setAttribute("aria-hidden", "true");
  // The word is the row's button that opens it (Enter and Space, named "Open apple"); a click
  // anywhere on the row opens it too. No data-item: the panel draws no item menu.
  const open = button("", () => {}, "p-open");
  open.append(S.headword(w, pack, cfg));
  open.setAttribute("aria-label", T("openWord", { w: word }));
  open.dataset.key = `w:${w.id}`;
  const li = el("li", stateOf(w.id) === "new" ? "" : stateOf(w.id),
    pic,
    open,
    el("div", "txt", S.meaningNode(w.m, cfg), el("span", "rd", [readingUnlessWord(w), S.posLabel(w)].filter(Boolean).join(" · "))),
    el("div", "acts", window.VocabMap?.meter(w.id) || "", say, learn, tick));
  li.addEventListener("click", () => {
    panel.detail = w.id;
    drawPanel();
  });
  return li;
}

function drawDetail(box, w, l, back) {
  const say = sayButton(() => V.speak(S.spoken(w, pack, cfg), { pack, cfg, button: say }), listenTo(w), "say", T("listen"));
  const head = el("div", "", el("div", "head", S.headword(w, pack, cfg), say),
    el("div", "rd", [readingUnlessWord(w), S.posLabel(w)].filter(Boolean).join(" · ")),
    S.hanViet(w, cfg) ? hvNode(S.hanViet(w, cfg)) : null);
  const top = el("div", "d-top", picOf(w) ? picInto(el("span", "pic emo"), w) : null, head);
  const meanings = el("div", "d-mn", S.meaningNode(w.m, cfg, "mn"));
  const other = Object.entries(w.m).filter(([k]) => k !== S.meaning(w.m, cfg).lang).map(([k, v]) => {
    const p = el("div", "rd", v);
    p.lang = k;
    return p;
  });
  const parts = [];
  // Opened from the study screen: back to the card it was opened from.
  if (back === "study" || back === "play") parts.push(el("div", "p-bar", button(T(back === "play" ? "backPlay" : "backStudy"), () => host.openPanel(back), "btn link")));
  else if (back) parts.push(el("div", "p-bar", button(T("back"), () => {
    panel.detail = null;
    drawPanel();
  }, "btn link")));
  parts.push(top, meanings, ...other);
  if (w.mw) parts.push(el("div", "d-sec", el("h3", "", T("measure")), el("span", "w", w.mw)));
  const chars = pack.script === "Latn" ? [] : S.characters(w, pack, cfg);
  if (chars.length > 1 || (chars.length && chars[0][1])) {
    parts.push(el("div", "d-sec", el("h3", "", T("chars")), el("div", "d-chars", ...chars.map(([c, hv, r]) => {
      const b = el("b", "", c);
      b.lang = S.tagOf(pack, cfg);
      return el("div", "", b, r ? el("span", "", r) : null, hv && S.meaningLang(cfg) === "vi" && cfg.hanViet ? el("span", "", hv) : null);
    }))));
  }
  if (w.x) {
    const sayEx = sayButton(() => V.speak(S.spokenSentence(w.x, pack, cfg), { pack, cfg, button: sayEx, sentence: true }), T("listenEx"));
    const m = w.x.m ? S.meaning(w.x.m, cfg) : null;
    parts.push(el("blockquote", "d-sec ex", el("h3", "", T("example")), el("p", "s", sayEx, S.sentence(w.x, w, pack, cfg)),
      pack.script === "Hani" && w.x.r ? el("p", "sr", w.x.r) : null, m ? el("p", "tr", m.text) : null));
  }
  const knownBtn = button(known.has(w.id) ? T("isKnown") : T("markKnown"), () => toggleKnown(w.id), known.has(w.id) ? "btn" : "btn primary");
  knownBtn.setAttribute("aria-pressed", String(known.has(w.id)));
  const learnBtn = button(learning.has(w.id) ? T("isLearning") : T("markLearning"), () => toggleLearning(w.id), "btn");
  learnBtn.setAttribute("aria-pressed", String(learning.has(w.id)));
  const acts = el("div", "d-acts", knownBtn, learnBtn);
  if (pack.dict) acts.append(button(T("dict"), () => host.openUrl(pack.dict.replace("{w}", encodeURIComponent(S.written(w, pack, cfg)))).catch(() => {})));
  parts.push(acts, credits());
  box.replaceChildren(...parts);
  // The memory, Practise, the words sharing a character, ← → through the list (wordpage.js).
  window.VocabWordPage?.after(box, w, l, back);
}

function credits() {
  return el("div", "p-credit", `${T("credits")}: `, ...pack.credit.flatMap((c, i) => {
    const a = c.url ? Object.assign(el("a", "", c.text), { href: c.url }) : c.text;
    return i ? [" · ", a] : [a];
  }));
}

// ---- Study: the mini app's screen (route "study") ----

// A session is ten cards from the level the options name (VocabStudy.pick): the word first,
// its meaning on the back once shown, graded Again or Got it; a word got right on two days is
// asked the other way round, its meaning shown and the word typed. Everything the screen shows
// is in `study`, so any redraw (a state echo, the voices loading, the fonts) draws the same card
// again. Nothing here runs on a timer: the time a session took is two timestamps.
const Q = () => window.VocabStudy;
const study = {
  /** levelOf(cfg) of the session: another level starts another. */
  key: null, day: null, round: 0, mode: "learn",
  queue: [], i: 0,
  /** "front", "back" or "done"; `recall` when the front asks for the word from its meaning. */
  phase: "front", recall: false,
  typed: "", result: null, pre: null,
  /** Times each word was got wrong this session (requeued at most AGAIN_MAX times). */
  again: new Map(), graded: new Set(),
  stats: { n: 0, c: 0, a: 0, k: 0 }, last: null, finished: false, started: 0,
  trace: false, strokes: [], drawing: false,
  note: "", err: "", said: "",
  /** What has focus after a draw ("stage" or "input"), and the card and phase it was given for. */
  focus: "stage", focusKey: "",
  /** The day the screen was last drawn for: a screen left open overnight draws the new one (render). */
  drawnDay: null,
  /** A resize came while a stroke was traced: the screen fits again once it ends. */
  refitLater: false,
  /** The states of the language studied (openStudy). */
  h: null,
  /**
   * The step's exercise (practice.js, drills.js: its kind, options, tiles), the new words shown
   * this session, the ⋯ menu, the answer's token and time (auto-next), the step results (pills).
   */
  ex: null, met: new Set(), menu: { open: false, at: 0 }, ans: 0, answeredAt: 0, autoOff: 0, prevKind: "", res: [],
};
const onStudy = () => host.mode === "panel" && host.route?.name === "study";
/** The answer box has focus, or a stroke is being traced: a redraw would lose it. */
const studyHeld = () => onStudy() && (!!document.activeElement?.classList?.contains("st-in") || study.drawing);
/**
 * The words on the page are those of the level the options name. Not while another level loads:
 * readAll has moved `cfg` and the known/learning handles to it already, but `words`, `byId` and
 * `known` are still the level before, so a session would mix the two and a grade would mark an
 * old word in the new language's lists.
 */
const studyReady = () => !!pack && loaded?.key === levelOf(cfg);
/**
 * A redraw the user did not ask for (another window's grade, a save answered): through the SDK,
 * which draws only while the screen is seen and nothing holds it (an answer being typed, a
 * stroke being traced), rather than at once.
 */
// A refused save is also said on Play, the word list and Progress (play.js, difficult.js), where
// a game's or the Difficult list's write is made.
const laterStudy = () => (onStudy() || (host.mode === "panel" && ["play", "all", "progress"].includes(host.route?.name))) && vocab.invalidate("study");
const fmt = (n) => Number(n || 0).toLocaleString(host.locale);

/**
 * The study states of the language, opened once per language and only here: declared in the
 * manifest but not in host.widget, so a card never loads the review map (some hundred KB once a
 * level is well studied) nor draws again at each grade. Returns the promise while they open,
 * null once they are open.
 */
function openStudy() {
  const lang = langOf(cfg);
  if (study.h?.lang === lang) return study.h.ready || study.h.failed ? null : study.h.wait;
  if (study.h) for (const k of ["srs", "days", "prefs", "trophies", "misses", "best"]) study.h[k]?.close?.();
  const h = { lang, ready: false, failed: "" };
  study.h = h;
  h.wait = Promise.all([
    host.state("srs", { key: `srs:${lang}`, default: {} }),
    host.state("days", { key: `days:${lang}`, default: {} }),
    host.state("studyPrefs", { default: { say: true } }),
  ]).then(([srs, days, prefs]) => {
    if (study.h !== h) return [srs, days, prefs].forEach((x) => x.close?.());
    Object.assign(h, { srs, days, prefs, ready: true });
    // Another window studying the same language: shown between cards, never mid-card, and never
    // while the answer box has focus (a redraw replaces it, which ends an IME composition).
    for (const x of [srs, days, prefs]) x.onChange?.((v, info) => info?.by !== "self" && study.phase !== "back" && laterStudy());
    draw();
  }, (e) => {
    if (study.h !== h) return;
    h.failed = e?.message || String(e);
    draw();
  });
  // Badges and records (home.js), beside them: never what the session waits for.
  window.VocabHome?.open(h, lang);
  // The Difficult words and the games' records (difficult.js, play.js), the same way.
  window.VocabDifficult?.open(h, lang);
  window.VocabPlay?.open(h, lang);
  return h.wait;
}

/** The review map with ids as the pack has them now (a pack update renames a few). */
function srsNow() {
  const raw = study.h?.srs?.value || {};
  if (!pack?.renamed || !Object.keys(pack.renamed).length) return raw;
  const out = {};
  for (const [k, v] of Object.entries(raw)) out[renamed(k)] = v;
  return out;
}
/**
 * The days studied: what the host has, with each entry this page changed, and whose write is
 * still on its way (saveDay), as the page left it.
 */
function daysNow() {
  const days = study.h?.days?.value || {};
  const sent = study.h?.daySent;
  if (!sent?.size) return days;
  const out = { ...days };
  for (const [day, { entry }] of sent) {
    if (entry) out[day] = entry;
    else delete out[day];
  }
  return out;
}
const sayOn = () => study.h?.prefs?.value?.say !== false;

/** A write of the study states; a refused one says so above the buttons until one goes through. */
function save(handle, patch) {
  if (!handle) return;
  handle.patch(patch).then(() => {
    if (!study.err) return;
    study.err = "";
    laterStudy();
  }, showSaveError);
}
// The answer comes after the grade, maybe while the next card's answer is being typed.
function showSaveError(e) {
  study.err = T("saveFailed");
  study.errDetail = e?.message || String(e);
  laterStudy();
}
/**
 * A step of one day's entry: `step(entry)` gives the entry after it from the entry before (null:
 * none). The entry is counts, and a session in another window or a game on Play adds to the same
 * day, so the step is made on the entry the host has when the write lands (update: a compare and
 * set, docs/widget-data.md §4.4.1), never written whole from this page's copy, which would undo
 * theirs. The page shows the step on its own copy at once, as a patch would, until the host has
 * answered; a refused one says so as save() does.
 */
function saveDay(day, step) {
  const h = study.h;
  if (!h?.days) return;
  const sent = (h.daySent ||= new Map());
  const mine = { entry: step(daysNow()[day] || null) };
  sent.set(day, mine);
  // A later step of the same day shows over this one, until its own answer.
  const settle = () => sent.get(day) === mine && sent.delete(day);
  h.days.update((days) => {
    const out = { ...(days || {}) };
    const entry = step(out[day] || null);
    if (entry) out[day] = entry;
    else delete out[day];
    return out;
  }).then(() => {
    settle();
    if (!study.err) return;
    study.err = "";
    laterStudy();
  }, (e) => {
    settle();
    showSaveError(e);
  });
}

/**
 * A new session: `mode` "learn" (pick) or "review" (known words, the longest unseen first);
 * `wait`: prepared for Home (home.js), whose Start enters its first card.
 */
function startSession(mode = "learn", round = 0, wait = false, only = null) {
  const day = today();
  const srs = srsNow();
  const size = Q().SESSION;
  // A Drill (difficult.js): the words given, graded as any session's.
  const ids = mode === "drill" ? (only || []).filter((id) => byId.has(id)).slice(0, size)
    : mode === "review" ? Q().review({ order, known, srs, size })
      : Q().pick({ order, known, learning, srs, day, size, newMax: Q().NEW_MAX, seed: hash(`${levelOf(cfg)}/${day}/${round}`), shuffle: shuffled, hard: window.VocabDifficult?.ids() || [] });
  Object.assign(study, {
    // The level whose words are on the page (studyReady), not merely the one the options name.
    key: loaded?.key ?? null, day, round, mode, queue: ids.filter((id) => byId.has(id)), i: 0,
    again: new Map(), graded: new Set(), stats: { n: 0, c: 0, a: 0, k: 0, t: 0 }, last: null,
    finished: false, started: Date.now(), note: "", err: "", met: new Set(), ex: null, res: [], prevKind: "",
  });
  window.VocabHome?.started(day, wait && !!window.VocabHome);
  if (!(wait && window.VocabHome)) enter();
}

/**
 * A session under way with grades in it: starting another would drop it (the day's d, its count
 * in trophies, Undo, its summary), so Review known, Fix, a Drill and Practise wait for it (home.js,
 * play.js, difficult.js, wordpage.js). `ids`: a one-word Drill of that same word is no loss.
 */
function sessionUnderWay(ids = null) {
  if ((study.phase !== "front" && study.phase !== "back") || !study.graded?.size) return false;
  return !(ids?.length === 1 && study.mode === "drill" && study.queue.every((id) => id === ids[0]));
}

/** Shows the card at `study.i`, front up; past the last one, the session is done. */
function enter() {
  const e = byId.get(study.queue[study.i]);
  Object.assign(study, { typed: "", result: null, pre: null, trace: false, strokes: [], drawing: false });
  if (!e) {
    // When the summary came up: an Enter pressed just after (onStudyKey) is not taken as "N more".
    Object.assign(study, { phase: "done", recall: false, focus: "stage", ex: null, finishedAt: Date.now() });
    return finish();
  }
  study.phase = "front";
  // The second showing of a word got wrong is the easier way round.
  study.recall = !study.again.has(e.id) && Q().recallable(srsNow()[e.id], pack, cfg) && !!S.meaning(e.m, cfg).text;
  study.focus = study.recall ? "input" : "stage";
  // The step's exercise (practice.js): the 0.6 card with Classic cards, else one of its tier.
  study.ex = window.VocabPractice?.enter(e) ?? { kind: study.recall ? "recall" : "card", id: e.id, classic: true };
}

/** A session finished counts the day toward the streak, whatever its size. */
function finish() {
  if (study.finished || !study.graded.size) return;
  study.finished = true;
  // The end of the session's sound (sfx.js: only with Sound effects on, from the last grade's key or click).
  window.VocabSfx?.play("done");
  const day = today();
  // The session belongs to the day it ended: one ended after midnight keeps its summary and Undo
  // rather than a new day's session replacing it at once (drawStudy).
  study.day = day;
  const entry = Q().dayEntry(daysNow(), day);
  // A perfect session and the quests done (home.js) go in the same entry; then badges and records.
  const ch = window.VocabHome?.finishDay(entry) || {};
  if (!entry.d || Object.keys(ch).length) {
    const done = { ...entry, d: 1, ...ch };
    saveDay(day, (cur) => Q().dayStep(cur, entry, done));
    // Undo of the grade that ended the session takes its end back too.
    if (study.last?.day === day) study.last.dayAfter = done;
  }
  window.VocabHome?.finished(day);
}

const cur = () => (study.phase === "done" ? null : byId.get(study.queue[study.i]) || null);

/** Shows the back: from a click, Space or Show; on a recall card that is giving up (Again). */
function reveal() {
  const e = cur();
  if (!e || study.phase !== "front") return;
  if (study.recall) Object.assign(study, { result: "gaveup", pre: "again" });
  study.phase = "back";
  study.focus = "stage";
  study.note = "";
  paintStudy();
  if (sayOn()) sayStudy(false);
}

/** The typed answer, checked: the back opens with the grade it earned picked (Enter takes it). */
function submitTyped() {
  const e = cur();
  if (!e || study.phase !== "front" || !study.recall) return;
  const input = $("panel").querySelector(".st-in");
  if (input) study.typed = input.value;
  const r = Q().check(study.typed, e, pack, cfg, { fold: S.fold, written: S.written, same: sameAs(e) });
  if (!r) return;
  Object.assign(study, { result: r, pre: r === "wrong" ? "again" : "good", phase: "back", focus: "stage", note: "" });
  paintStudy();
  if (sayOn()) sayStudy(false);
}

/**
 * The other words of the level a typed English answer may be: the same spelling, or the same
 * meaning; in a dictation also one that sounds the same (heard "sun", "son" is right).
 */
function sameAs(e) {
  if (pack.script !== "Latn") return [];
  const m = S.meaning(e.m, cfg).text;
  const heard = study.ex?.kind === "dictation" && !study.ex.classic && !!window.VocabDrills;
  return words.filter((x) => x !== e && (x.w === e.w || (m && S.meaning(x.m, cfg).text === m) || (heard && window.VocabDrills.homophones(x, e))));
}

/**
 * Grades the card: "good" (Got it), "again", or "knew" (a new word known before it was studied).
 * The mark goes through setWord as everywhere (a new word becomes learning, one reaching
 * KNOWN_BOX known, a known one got wrong learning again), then the word's review state and the
 * day's progress; one step can be undone.
 */
function grade(g) {
  const e = cur();
  if (!e || !study.h?.ready || !studyReady()) return;
  // "knew" from the 0.6 card or a new word's Intro only; "hard" (a hint) from a step's back.
  const kind = study.ex?.kind;
  if (g === "knew" ? study.phase !== "front" || study.recall || stateOf(e.id) !== "new" || (kind && kind !== "intro" && kind !== "card") : study.phase !== "back") return;
  const id = e.id;
  const day = today();
  const prev = Q().valid(srsNow()[id]) ? srsNow()[id] : null;
  const was = stateOf(id);
  const days = daysNow();
  study.last = {
    id, srs: prev, state: was, day, dayEntry: days[day] ? { ...days[day] } : null, queue: study.queue.slice(), i: study.i,
    again: new Map(study.again), graded: new Set(study.graded), stats: { ...study.stats }, finished: study.finished,
    met: new Set(study.met), res: study.res.slice(), prevKind: study.ex?.prev ?? "", combo: study.combo, bestCombo: study.bestCombo,
  };
  // A choice never carries a word to known: a typed answer does (practice.js cap).
  const next = window.VocabPractice?.cap(prev, Q().schedule(prev, g, day), study.ex) ?? Q().schedule(prev, g, day);
  let to = was;
  if (g === "knew") to = "known";
  else if (g === "again") to = "learning";
  else if (g !== "hard" && next[0] >= Q().KNOWN_BOX) to = "known";
  else if (was === "new") to = "learning";
  if (to !== was) setWord(id, to);
  save(study.h.srs, { [id]: next });
  // A hint ("hard") is neither right first time nor asked again.
  const right = g === "good" || g === "knew";
  study.res[study.i] = right ? "ok" : g === "hard" ? "hard" : "bad";
  const learnt = to === "known" && was !== "known";
  // The day counts each word once, at its first grade of the day.
  const entry = Q().dayEntry(days, day);
  if (!prev || prev[1] !== day) {
    entry.n++;
    if (right) entry.c++;
  }
  if (was === "new") entry.a++;
  if (learnt) entry.k++;
  // The combo, a typed answer right, the quests (home.js: the entry's b, t, q). A word graded
  // earlier today (another session, Review known again) is a same-day repeat: it counts for neither.
  const seenToday = !!prev && prev[1] === day;
  const fx = window.VocabHome?.grading(entry, { g, day, learnt, first: !study.graded.has(id) && !seenToday, requeued: study.again.has(id) });
  // What this grade added, put on the day as the host has it (saveDay); kept for Undo to take back.
  const dayWas = study.last.dayEntry;
  study.last.dayAfter = { ...entry };
  saveDay(day, (cur) => Q().dayStep(cur, dayWas, entry));
  // A miss gathers in the Difficult words; a right answer on one listed takes one away (difficult.js).
  study.last.miss = window.VocabDifficult?.note(id, g, day, study.again.has(id)) || null;
  if (!study.graded.has(id)) {
    study.graded.add(id);
    study.stats.n++;
    if (right) study.stats.c++;
  }
  if (was === "new") study.stats.a++;
  if (learnt) study.stats.k++;
  study.note = learnt ? T("learnt") : fx?.note || "";
  if (g === "again" && (study.again.get(id) || 0) < Q().AGAIN_MAX) {
    study.again.set(id, (study.again.get(id) || 0) + 1);
    study.queue = Q().requeue(study.queue, study.i);
  }
  study.i++;
  enter();
  paintStudy();
  window.VocabHome?.celebrate(fx);
}

/** Takes the last grade back: the word's review state, its mark and the day as they were, and its card. */
function undoGrade() {
  const l = study.last;
  if (!l || !study.h?.ready || !studyReady()) return;
  study.last = null;
  save(study.h.srs, { [l.id]: l.srs ?? null });
  if (stateOf(l.id) !== l.state) setWord(l.id, l.state);
  saveDay(l.day, (cur) => undoneDay(l, cur));
  if (l.miss) window.VocabDifficult?.restore(l.id, l.miss.prev);
  Object.assign(study, { queue: l.queue, i: l.i, again: l.again, graded: l.graded, stats: l.stats, finished: l.finished, note: "", combo: l.combo, bestCombo: l.bestCombo });
  // The step as it was asked: the same exercise comes back.
  if (l.met) Object.assign(study, { met: l.met, res: l.res, prevKind: l.prevKind });
  enter();
  paintStudy();
}

/**
 * The day entry `cur` with grade `l` taken back, and the session's end when that grade ended it:
 * what they added goes (study.js dayStep), and what came since from elsewhere stays, a game
 * played on Play or in another window (its g, and a quest it completed) and another window's
 * grades. Null when nothing of the day is left.
 */
function undoneDay(l, cur) {
  const back = Q().dayStep(cur, l.dayAfter, l.dayEntry);
  // Quests done since from elsewhere: counted again, as those the entry still completes, the
  // game's among them (today's three only).
  if (back && (cur?.q | 0) > (l.dayAfter?.q | 0)) {
    const qs = l.day === today() ? window.VocabHome?.questsToday?.() || [] : [];
    const R = window.VocabRewards;
    if (R && qs.length) back.q = Math.max(l.dayEntry?.q | 0, qs.filter((id) => R.questDone(id, back)).length);
  }
  return back;
}

/** Speaks the word, or its example; never the word while its front asks for it. */
function sayStudy(sentence) {
  const e = cur();
  // A dictation's front says the word (only the word): that is its question.
  if (!e || (study.phase === "front" && study.recall && (sentence || study.ex?.kind !== "dictation"))) return false;
  const button = $("panel").querySelector(sentence ? ".st-ex .say" : ".st-say, .dr-play");
  if (sentence) return !!e.x && V.speak(S.spokenSentence(e.x, pack, cfg), { pack, cfg, button, sentence: true });
  return V.speak(S.spoken(e, pack, cfg), { pack, cfg, button });
}

function toggleSay() {
  const prefs = study.h?.prefs;
  if (!prefs) return;
  // Only this field (a patch): the ⋯ menu's choices made in another window stay as they are.
  prefs.patch({ say: !sayOn() }).then(() => {}, showSaveError);
  paintStudy();
}

function openDetail() {
  const e = cur();
  if (e) host.openPanel("detail", { id: e.id, level: lvl.id, from: "study" });
}

/** A button with its key: shown as <kbd> (not in a narrow window) and told to assistive tech. */
function keyed(b, key, label = key) {
  b.setAttribute("aria-keyshortcuts", key);
  b.append(el("kbd", "", label));
  return b;
}

/** The tabs of a screen (never of the card's panel): Study, with how many words are due, and Words. */
function screenTabs(active) {
  const tabs = el("div", "g-seg st-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", T("sections"));
  const due = study.h?.ready ? Q().forecast(srsNow(), today(), 1, words.map((w) => w.id))[0] : 0;
  for (const [name, label] of [["study", "studyTab"], ["all", "wordsTab"]]) {
    const b = button(T(label), () => name !== active && host.openPanel(name), "");
    tabAttrs(b, name, active);
    if (name === "study" && due) {
      const badge = el("span", "st-badge", fmt(due));
      badge.title = T("dueN", { n: fmt(due) });
      b.append(badge);
    }
    tabs.append(b);
  }
  // Play between them, and the tabs as icons where the window is narrow (play.js).
  window.VocabPlay?.tabs(tabs, active);
  // The ARIA tabs pattern (host.ui.tabs): one tab in the Tab order, ← → Home End move to
  // another and open it; the focus is given back to the tab once its page is drawn (draw()).
  const roving = host.ui?.tabs?.(tabs, { onSelect: (t) => ((tabFocus = t.dataset.tab), t.click()) });
  if (!roving) for (const b of tabs.children) b.tabIndex = b.dataset.tab === active ? 0 : -1;
  // The page under the tabs is their panel.
  const box = $("panel");
  box.setAttribute("role", "tabpanel");
  box.setAttribute("aria-labelledby", `tab-${active}`);
  return tabs;
}
/** A tab's ARIA: its id (the panel names it), selected or not, the panel it controls. */
function tabAttrs(b, name, active) {
  b.id = `tab-${name}`;
  b.dataset.tab = name;
  b.setAttribute("role", "tab");
  b.setAttribute("aria-selected", String(name === active));
  b.setAttribute("aria-controls", "panel");
}
/** The tab chosen by the keyboard, focused again once its page is drawn (its old node is gone). */
let tabFocus = null;

/** The row over the card: tabs, the level, the place in the session, the streak, speech, Undo. */
function studyBar() {
  const bar = el("div", "st-bar g-apphead");
  if (host.surface) bar.append(appTitle(), screenTabs("study"));
  bar.append(levelPick(), window.VocabDifficult?.chip() || "");
  const n = study.queue.length;
  if (study.phase !== "done" && n) {
    const i = Math.min(study.i + 1, n);
    const prog = el("div", "bar st-prog", el("i"));
    prog.firstChild.style.width = `${(study.i / n) * 100}%`;
    prog.setAttribute("role", "progressbar");
    prog.setAttribute("aria-valuemin", "0");
    prog.setAttribute("aria-valuemax", String(n));
    prog.setAttribute("aria-valuenow", String(study.i));
    prog.setAttribute("aria-label", T("cardOf", { i, n }));
    bar.append(el("span", "st-count", `${fmt(i)}/${fmt(n)}`), window.VocabPractice?.steps() || prog);
  } else bar.append(el("span", "st-gap"));
  if (study.note) bar.append(el("span", "st-note", study.note));
  bar.append(window.VocabHome?.comboChip() || "");
  const s = Q().streak(daysNow(), today());
  if (s.n) bar.append(streakChip(s));
  const say = button("", toggleSay, "st-icon g-icon-btn say-toggle");
  say.append(ico(sayOn() ? "speaker" : "mute"));
  say.title = sayOn() ? T("sayOn") : T("sayOff");
  say.setAttribute("aria-label", T("sayAuto"));
  say.setAttribute("aria-pressed", String(sayOn()));
  say.dataset.key = "say-toggle";
  const undo = button("", undoGrade, "st-icon g-icon-btn");
  undo.append(ico("undo"));
  undo.dataset.key = "undo";
  undo.title = singleKeys() ? `${T("undo")} (U)` : T("undo");
  undo.setAttribute("aria-label", T("undo"));
  undo.setAttribute("aria-keyshortcuts", "U");
  undo.disabled = !study.last;
  bar.append(window.VocabSettings?.button() ?? "", say, undo);
  return bar;
}

/** The streak in a bar: the flame and the days, named for a screen reader ("3-day streak"). */
function streakChip(s) {
  const chip = el("span", `st-chip${s.atRisk ? " risk" : ""}`, ico("flame"), el("span", "", fmt(s.n)));
  chip.title = [T("streakN", { n: fmt(s.n) }), s.atRisk ? T("keepIt") : ""].filter(Boolean).join("\n");
  chip.setAttribute("role", "img");
  chip.setAttribute("aria-label", T("streakChip", { n: fmt(s.n) }));
  return chip;
}

/** The word, as big as the window allows; its reading over it unless the options hide it. */
function bigWord(e, ruby) {
  const w = S.headword(e, pack, cfg, { ruby });
  w.classList.add("st-word");
  return w;
}

/** The front of the card: the word to recognise, or its meaning and a box to type the word in. */
function studyFront(e) {
  const P = window.VocabPractice;
  if (P?.owns(study.ex)) return P.front(e, study.ex);
  const card = el("div", `st-card front${study.recall ? " recall" : ""}`);
  const fresh = stateOf(e.id) === "new" && !study.again.has(e.id);
  card.append(el("div", "st-tags", P?.tag(study.ex), el("span", "pos", S.posLabel(e)), fresh ? el("span", "st-new", T("newTab")) : null));
  if (study.recall) {
    // A dictation or a sentence to type into (practice.js), else the meaning.
    const asked = P?.prompt(e, study.ex);
    if (asked) card.append(...asked);
    // The kind's chip says what to do where there is one: the question only on the 0.6 card.
    else card.append(P?.tag(study.ex) ? "" : el("div", "st-ask", T("askWord")), S.meaningNode(e.m, cfg, "mn st-mn"));
    const hv = asked ? "" : S.hanViet(e, cfg);
    if (hv) card.append(hvNode(hv));
    // English: the first letter and the length, as the meaning may fit several words.
    if (pack.script === "Latn" && !asked) card.append(el("div", "st-hint", [...e.w].map((c, i) => (i === 0 || c === " " || c === "-" ? c : "_")).join(" ")));
    const input = el("input", "st-in");
    Object.assign(input, { type: "text", value: study.typed, autocomplete: "off", spellcheck: false });
    input.setAttribute("autocapitalize", "off");
    input.lang = pack.script === "Latn" ? S.tagOf(pack, cfg) : pack.script === "Hani" ? pack.readingLang : "ja";
    input.placeholder = P?.placeholder(study.ex) || T(pack.script === "Hani" ? "typePinyin" : pack.script === "Jpan" ? "typeKana" : "typeWord");
    input.setAttribute("aria-label", input.placeholder);
    input.addEventListener("input", () => (study.typed = input.value));
    card.append(input);
    return card;
  }
  // The picture beside the word says nothing the word does not: hidden from a screen reader.
  const pic = picOf(e) ? picInto(el("div", "st-pic emo"), e) : null;
  pic?.setAttribute("aria-hidden", "true");
  const say = sayButton(() => sayStudy(false), listenTo(e), "say st-say", `${T("listen")} (S)`);
  card.append(pic || "", el("div", "st-head", bigWord(e, cfg.reading === "shown"), say));
  if (pack.script === "Latn" && cfg.reading === "shown" && e.ipa) card.append(S.readingNode(e, pack, cfg));
  // A click on the card turns it, as Space does (not one on its speaker).
  card.addEventListener("click", (ev) => !ev.target?.closest?.("button") && reveal());
  return card;
}

/** The back: the result of a typed answer, the word with its reading, meaning, example, and writing practice. */
function studyBack(e) {
  const own = study.phase === "back" && window.VocabPractice?.owns(study.ex) && window.VocabPractice.back(e, study.ex);
  if (own) return own;
  const card = el("div", "st-card back");
  // The kind's chip as on the front, so the card's head stays put when it turns.
  card.append(el("div", "st-tags", window.VocabPractice?.tag(study.ex), el("span", "pos", S.posLabel(e))));
  const shown = S.written(e, pack, cfg);
  if (study.result === "ok") card.append(el("div", "st-res ok", T("right")));
  else if (study.result === "typo") card.append(el("div", "st-res typo", T("typo")));
  else if (study.result === "wrong") card.append(el("div", "st-res wrong", el("s", "", study.typed), T("wrong", { w: shown })));
  else if (study.result === "gaveup") card.append(el("div", "st-res wrong", T("gaveUp", { w: shown })));
  const cjk = pack.script !== "Latn";
  const say = sayButton(() => sayStudy(false), listenTo(e), "say st-say", `${T("listen")} (S)`);
  if (study.trace && cjk) {
    const canvas = el("canvas", "st-trace");
    canvas.lang = S.tagOf(pack, cfg);
    canvas.setAttribute("aria-label", T("traceHint"));
    // Its pointer handlers once, here where it is made; drawStudy paints it once it has a size.
    bindTrace(canvas);
    card.append(canvas, el("div", "st-head", S.headword(e, pack, cfg, { ruby: cfg.reading !== "off" }), say));
  } else {
    const w = bigWord(e, cfg.reading !== "off");
    w.classList.add("link");
    w.title = T("details");
    w.addEventListener("click", openDetail);
    const pic = picOf(e) ? picInto(el("div", "st-pic emo"), e) : "";
    pic?.setAttribute?.("aria-hidden", "true");
    card.append(pic, el("div", "st-head", w, say));
  }
  if (cfg.reading !== "off") {
    if (pack.script === "Latn" && e.ipa) card.append(S.readingNode(e, pack, cfg));
    else if (pack.script === "Jpan" && cfg.romanization && e.rm) card.append(el("div", "rd", e.rm));
  }
  const hv = S.hanViet(e, cfg);
  if (hv) card.append(hvNode(hv));
  card.append(S.meaningNode(e.m, cfg, "mn st-mn"));
  if (cfg.examples !== false && e.x) {
    const sayEx = sayButton(() => sayStudy(true), T("listenEx"), "say", `${T("listenEx")} (E)`);
    const m = e.x.m ? S.meaning(e.x.m, cfg) : null;
    // No translation into the language being learnt (English meanings for the English pack).
    const tr = m && S.meaningLang(cfg) !== pack.id ? el("p", "tr", m.text) : null;
    if (tr) tr.lang = m.lang;
    card.append(el("blockquote", "ex st-ex", el("p", "s", sayEx, S.sentence(e.x, e, pack, cfg)),
      pack.script === "Hani" && e.x.r && cfg.reading !== "off" ? el("p", "sr", e.x.r) : null, tr));
  }
  if (study.trace && cjk) {
    const chars = S.characters(e, pack, cfg);
    if (chars.length) {
      card.append(el("div", "d-chars st-chars", ...chars.map(([c, h, r]) => {
        const b = el("b", "", c);
        b.lang = S.tagOf(pack, cfg);
        return el("div", "", b, r && cfg.reading !== "off" ? el("span", "", r) : null, h && S.meaningLang(cfg) === "vi" && cfg.hanViet ? el("span", "", h) : null);
      })));
    }
  }
  const tools = el("div", "st-tools");
  if (cjk) {
    const t = keyed(button(T("trace"), () => {
      study.trace = !study.trace;
      study.strokes = [];
      paintStudy();
    }, "btn link"), "W");
    t.setAttribute("aria-pressed", String(study.trace));
    tools.append(t);
    if (study.trace) tools.append(keyed(button(T("clear"), clearTrace, "btn link"), "C"));
  }
  tools.append(keyed(button(T("details"), openDetail, "btn link"), "D"));
  card.append(tools);
  return card;
}

function clearTrace() {
  if (!study.trace) return;
  study.strokes = [];
  const c = $("panel").querySelector(".st-trace");
  if (c) paintTrace(c, cur());
}

/** One stroke's segment from `a` to `b` (0–1 of the canvas), on a context paintTrace set up. */
function traceSeg(ctx, r, a, b) {
  ctx.beginPath();
  ctx.moveTo(a[0] * r.width, a[1] * r.height);
  ctx.lineTo(b[0] * r.width, b[1] * r.height);
  ctx.stroke();
}

/**
 * Writing practice: the word drawn faintly on a canvas, and the strokes traced over it with the
 * pointer, kept in `study.strokes` (0–1 of the canvas) so a redraw, Clear or a resize paints them
 * again (here: the bitmap sized to the canvas as it is now, then the glyph and the strokes). The
 * pointer handlers are bound once per canvas (bindTrace), so painting again never adds more.
 * Nothing is graded: the packs have no stroke data.
 */
function paintTrace(canvas, e) {
  if (!e || typeof canvas.getContext !== "function") return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const r = canvas.getBoundingClientRect();
  const dpr = globalThis.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  const cs = getComputedStyle(canvas);
  const ink = cs.color;
  const faint = getComputedStyle(document.documentElement).getPropertyValue("--faint").trim() || "#888";
  const text = S.written(e, pack, cfg);
  const px = Math.max(24, Math.min(r.height * 0.78, (r.width * 0.92) / Math.max(1, [...text].length)));
  const line = Math.max(3, px / 16);
  const seg = (a, b) => traceSeg(ctx, r, a, b);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  ctx.font = `400 ${px}px ${cs.fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = faint;
  ctx.globalAlpha = 0.5;
  ctx.fillText(text, r.width / 2, r.height / 2);
  ctx.globalAlpha = 1;
  Object.assign(ctx, { strokeStyle: ink, lineWidth: line, lineCap: "round", lineJoin: "round" });
  for (const s of study.strokes) for (let i = 1; i < s.length; i++) seg(s[i - 1], s[i]);
}

/** The pointer traces strokes over a canvas of the study screen: bound once, as it is made. */
function bindTrace(canvas) {
  let stroke = null;
  const at = (ev) => {
    const b = canvas.getBoundingClientRect();
    return [(ev.clientX - b.left) / (b.width || 1), (ev.clientY - b.top) / (b.height || 1)];
  };
  canvas.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    canvas.setPointerCapture?.(ev.pointerId);
    study.drawing = true;
    stroke = [at(ev)];
    study.strokes.push(stroke);
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!stroke) return;
    const p = at(ev);
    // The context keeps the ink, width and scale paintTrace gave it until the bitmap is sized again.
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (ctx) traceSeg(ctx, canvas.getBoundingClientRect(), stroke[stroke.length - 1], p);
    stroke.push(p);
  });
  const end = () => {
    if (!stroke) return;
    stroke = null;
    study.drawing = false;
    if (study.refitLater) refitStudy();
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("lostpointercapture", end);
}

/**
 * The window resized within its size class (no new draw comes for that): the word fits again,
 * and the trace's bitmap is sized to the canvas and painted again rather than stretched. Not
 * mid-stroke: once it ends.
 */
function refitStudy() {
  if (!onStudy()) return;
  if (study.drawing) {
    study.refitLater = true;
    return;
  }
  study.refitLater = false;
  const box = $("panel");
  for (const w of box.querySelectorAll(".st-word")) if (w.offsetParent) S.fitText(w, 24);
  const c = box.querySelector(".st-trace");
  if (c) paintTrace(c, cur());
}

/** The buttons under the card, one row: what can be done with this side of it. */
function studyActs(e) {
  if (window.VocabPractice?.owns(study.ex)) return window.VocabPractice.acts(e, study.ex);
  const acts = el("div", "st-acts");
  if (study.phase === "front" && study.recall) {
    acts.append(keyed(button(T("giveUp"), reveal), "Escape", "Esc"), keyed(button(T("check"), submitTyped, "btn primary"), "Enter", "↵"));
  } else if (study.phase === "front") {
    if (stateOf(e.id) === "new" && !study.again.has(e.id)) acts.append(keyed(button(T("knewIt"), () => grade("knew")), "X"));
    acts.append(keyed(button(T("showAns"), reveal, "btn primary"), "Space", "␣"));
  } else {
    // A typed answer picks its grade, which Enter takes; K and L still choose.
    const pre = study.pre;
    acts.append(
      keyed(button(T("again"), () => grade("again"), pre === "again" ? "btn primary" : "btn"), "L", "L"),
      keyed(button(T("gotIt"), () => grade("good"), pre === "again" ? "btn" : "btn primary"), "K", "K"),
    );
  }
  return acts;
}

/** How long ago `ms` was, in minutes, for the Done screen. */
function took(ms) {
  const m = Math.round(ms / 60000);
  return m < 1 ? T("tookLess") : T("took", { n: fmt(m) });
}
/** "tomorrow", "in 3 days", as the locale says it. */
function whenDay(d) {
  const k = d - today();
  try {
    return new Intl.RelativeTimeFormat(host.locale, { numeric: "auto" }).format(k, "day");
  } catch {
    return `+${k}`;
  }
}
const nextLevelOf = () => {
  const at = pack.levels.findIndex((x) => x.id === lvl.id);
  return at >= 0 ? pack.levels[at + 1] || null : null;
};

/** After the last card: what was done, the streak, when words come back, and what next. */
function studyDone() {
  const box = el("div", "done-card st-done");
  const s = study.stats;
  const day = today();
  const srs = srsNow();
  const ids = words.map((w) => w.id);
  const more = Q().pick({ order, known, learning, srs, day, size: Q().SESSION, newMax: Q().NEW_MAX }).filter((id) => byId.has(id));
  const due = Q().nextDue(srs, day, ids);
  const streak = Q().streak(daysNow(), day);
  const acts = el("div", "d-acts2");
  const toList = button(T("wordList"), () => host.openPanel("all"));
  if (!s.n && !more.length) {
    // Nothing to study now: the next level, or known words again.
    const next = nextLevelOf();
    const anyKnown = words.some((w) => known.has(w.id));
    box.append(el("div", "d-icon", "✓"), el("b", "d-title", T("caughtUp")),
      el("span", "d-sub", T("caughtSub", { level: lvl.label })));
    if (anyKnown) acts.append(button(T("review"), () => (startSession("review"), paintStudy()), next ? "btn" : "btn primary"));
    if (next) acts.append(button(T("nextLevel", { level: next.label }), () => patchConfig({ [pack.system]: next.id }), "btn primary"));
    acts.append(toList);
  } else {
    box.append(...[el("div", "d-icon", "✓"), el("b", "d-title", T("sessionDone")),
      el("span", "d-sub", T("doneLine", { n: fmt(s.n), c: fmt(s.c), a: fmt(s.a), k: fmt(s.k) })),
      streak.n ? el("span", "d-sub", ico("flame"), " ", T("streakN", { n: fmt(streak.n) })) : null,
      due ? el("span", "d-sub", T(due.n === 1 ? "nextWhen1" : "nextWhen", { n: fmt(due.n), when: whenDay(due.day) })) : null,
      study.started ? el("span", "d-sub faint", took(Date.now() - study.started)) : null].filter(Boolean));
    if (more.length) acts.append(keyed(button(T("more", { n: fmt(more.length) }), () => (startSession("learn", study.round + 1), paintStudy()), "btn primary"), "Enter", "↵"));
    acts.append(toList);
  }
  box.append(acts);
  return box;
}

/** Beside the card from half wide: today, the streak, the week ahead, the level, the keys. */
function studySide() {
  const side = el("aside", "st-side");
  const day = today();
  const days = daysNow();
  const d = Q().dayEntry(days, day);
  const goal = window.VocabSettings?.goal?.() ?? Q().SESSION;
  const ring = el("div", "st-ring", `${fmt(d.n)}/${fmt(goal)}`);
  ring.style.setProperty("--p", `${Math.min(1, d.n / goal) * 100}%`);
  side.append(el("section", "", el("h3", "", T("today")), el("div", "st-today", ring,
    el("div", "st-stats", el("span", "", T("rightN", { n: fmt(d.c) })), el("span", "", T("newN", { n: fmt(d.a) })), el("span", "", T("learntN", { n: fmt(d.k) }))))));
  const s = Q().streak(days, day);
  const best = Q().best(days);
  side.append(el("section", "", el("h3", "", ico("flame"), " ", s.n ? T("streakN", { n: fmt(s.n) }) : T("noStreak")),
    s.atRisk ? el("div", "st-risk", T("keepIt")) : null, best > 1 ? el("div", "faint", T("bestN", { n: fmt(best) })) : null));
  const ids = words.map((w) => w.id);
  const ahead = Q().forecast(srsNow(), day, 7, ids);
  const top = Math.max(1, ...ahead);
  const wd = new Intl.DateTimeFormat(host.locale, { weekday: "narrow", timeZone: "UTC" });
  const bars = el("div", "st-bars", ...ahead.map((n, i) => {
    const b = el("i", n ? "" : "zero");
    b.style.height = `${Math.max(4, (n / top) * 100)}%`;
    b.title = `${fmt(n)} · ${whenDay(day + i)}`;
    return b;
  }));
  side.append(el("section", "", el("h3", "", T("comingUp")), bars, el("div", "st-days", ...ahead.map((_, i) => el("span", "", wd.format(new Date((day + i) * 864e5)))))));
  if (window.VocabMap) side.append(window.VocabMap.side());
  else {
    const k = words.filter((w) => known.has(w.id)).length;
    const l = words.filter((w) => learning.has(w.id)).length;
    side.append(el("section", "", el("h3", "", lvl.label), el("div", "st-stats", T("levelCounts", { k: fmt(k), l: fmt(l), t: fmt(words.length) }))));
  }
  // Esc gives up on a card asking for the word (onStudyKey), and goes to the word list elsewhere.
  // The done screen has its own buttons: no keys of a card.
  if (study.phase === "done") return side;
  const giving = study.phase === "front" && study.recall;
  const own = window.VocabPractice?.keys(study.ex);
  const keys = own || [["␣", T("showAns")], ["K", T("gotIt")], ["L", T("again")], ["↵", T("check")], ["S", T("listen")], ["D", T("details")], ["U", T("undo")], ["Esc", T(giving ? "giveUp" : "wordList")]];
  // Tracing: on the back, or on a new word's Intro (practice.js), where W does it.
  if (pack.script !== "Latn" && (study.phase === "back" || study.ex?.kind === "intro")) keys.splice(own ? keys.length - 3 : 5, 0, ["W", T("trace")]);
  side.append(window.VocabMap?.keys(keys, "st-keysbox") || el("section", "", el("h3", "", T("keys")), el("dl", "st-keys", ...keys.flatMap(([kk, t]) => [el("dt", "", el("kbd", "", kk)), el("dd", "", t)]))));
  return side;
}

/**
 * The parts drawn under #panel: one live line for assistive tech, kept from draw to draw so it
 * is heard ("Card 3 of 10", "Right"), and the screen itself.
 */
function studyShell(box, ...parts) {
  let live = box.querySelector(".st-live");
  let root = box.querySelector(".st");
  if (!live || !root || live.parentNode !== box || root.parentNode !== box) {
    live = el("p", "st-live");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("role", "status");
    root = el("div", "st");
    box.replaceChildren(live, root);
  }
  root.replaceChildren(...parts.filter(Boolean));
  // The word maps drawn in it (Home's card, the side column) paint once laid out.
  window.VocabMap?.after(root);
  return { live, root };
}
/** Sets the live line only when its text changes, so nothing is read out twice. */
function tell(live, text) {
  if (live.textContent !== text) live.textContent = text;
}

/** Before the words are in (the pack loading), or when they cannot be: the screen says so. */
function drawStudyLoading() {
  const box = $("panel");
  document.documentElement.dataset.route = "study";
  if (loadError) {
    // The kit's empty state: what happened, and the way on (what the loader said is the tooltip).
    const p = el("p", "", T("packFailed"));
    p.title = loadError;
    const box2 = emptyState("book", p, button(T("tryAgain"), () => ((loadError = ""), vocab.invalidate("pack")), "btn primary"));
    box2.setAttribute("role", "alert");
    return void studyShell(box, pack && lvl ? studyBarless() : null, box2);
  }
  const p = el("p", "p-empty", T("loadingWords"));
  p.setAttribute("role", "status");
  p.setAttribute("aria-busy", "true");
  studyShell(box, p);
}

/** The study screen, from `study` as it is: any number of redraws show the same thing. */
function drawStudy(box) {
  const root = document.documentElement;
  // Every draw makes the trace canvas again: a stroke on the one it replaces (W, D or Trace
  // pressed mid-stroke) never gets its pointerup, and would hold the screen from then on.
  if (study.drawing) Object.assign(study, { drawing: false, refitLater: false });
  // The options name a level whose words are not in yet: nothing of the level before is studied.
  if (!studyReady()) return drawStudyLoading();
  if (!words.length) {
    const p = el("p", "p-empty", waitingFor(lvl) || T("noWords", { level: lvl.label }));
    if (waitingFor.detail) p.title = waitingFor.detail;
    const empty = emptyState("book", p, button(T("wordList"), () => host.openPanel("all"), "btn"));
    empty.setAttribute("role", "status");
    studyShell(box, studyBarless(), empty);
    return;
  }
  if (openStudy()) {
    if (!study.key && window.VocabHome?.skeleton(box)) return;
    const p = el("p", "p-empty", T("loadingWords"));
    p.setAttribute("role", "status");
    p.setAttribute("aria-busy", "true");
    studyShell(box, p);
    return;
  }
  if (study.h.failed) {
    studyShell(box, errNote(T("openFailed"), study.h.failed), button(T("tryAgain"), () => {
      study.h = null;
      paintStudy();
    }));
    return;
  }
  // Another level, or a new day while no card of the session was graded (or it is done): on Home
  // (home.js), which waits for Start, unless the ⋯ menu turned it off.
  const wait = !!window.VocabHome?.wanted();
  if (study.key !== loaded.key) startSession("learn", 0, wait);
  // A Drill under way is not cut off by midnight: its words were chosen, not due.
  else if (study.day !== today() && (study.phase === "done" || !study.graded.size) && !(study.mode === "drill" && study.phase !== "done")) startSession("learn", 0, wait);
  if (window.VocabHome?.showing()) return window.VocabHome.draw(box);
  // A queued word the pack no longer has under that id (a pack update renamed or dropped it):
  // the session goes on with the words it still has, under their new ids.
  if (study.phase !== "done" && !cur()) {
    study.queue = study.queue.map(renamed).filter((id) => byId.has(id));
    study.i = Math.min(study.i, study.queue.length);
    enter();
  }
  study.drawnDay = today();
  const e = cur();
  window.VocabPractice?.check(e);
  root.toggleAttribute("data-revealed", study.phase !== "front" || study.ex?.kind === "intro");
  const had = box.contains?.(document.activeElement) ?? false;
  const main = el("div", "st-main");
  main.tabIndex = -1;
  // A refused write shows on the done screen too: the last one of a session counts the day.
  const err = study.err ? errNote(study.err, study.errDetail) : null;
  // Native append writes null as "null": only what there is.
  if (study.phase === "done") main.append(...[(study.mode === "drill" && window.VocabDifficult?.summary()) || window.VocabHome?.summary() || studyDone(), err].filter(Boolean));
  else main.append(...[study.phase === "front" ? studyFront(e) : studyBack(e), err, studyActs(e)].filter(Boolean));
  // The side column is only built where it shows (index.html hides it in a narrow window).
  const wide = host.size?.w === "half" || host.size?.w === "full";
  const { live } = studyShell(box, studyBar(), el("div", "st-body", main, wide ? studySide() : null), window.VocabSettings?.draw());
  const n = study.queue.length;
  const asked = e && window.VocabPractice?.owns(study.ex) ? window.VocabPractice.live(e, study.ex) : null;
  tell(live, asked || study.phase === "done" ? asked || T("sessionDone")
    : study.result === "ok" ? T("right")
      : study.result === "typo" ? T("typo")
        : study.result ? T(study.result === "gaveup" ? "gaveUp" : "wrong", { w: S.written(e, pack, cfg) })
          : T("cardOf", { i: fmt(study.i + 1), n: fmt(n) }));
  // Focus follows the card (and comes back after a redraw took the focused button away), so the
  // keys work at once; a focused button keeps Enter and Space for itself (onStudyKey).
  const fk = `${study.key}/${study.i}/${study.phase}/${study.focus}`;
  if (fk !== study.focusKey || had) {
    study.focusKey = fk;
    const input = study.focus === "input" ? box.querySelector(".st-in") : null;
    (input || main).focus?.({ preventScroll: true });
  }
  for (const w of box.querySelectorAll(".st-word")) if (w.offsetParent) S.fitText(w, 24);
  const canvas = box.querySelector(".st-trace");
  if (canvas) paintTrace(canvas, e);
  window.VocabPractice?.after(box);
  window.VocabHome?.after(box);
}
/** The kit's empty state (.g-empty.small): an icon tile, what is the matter, and the way on. */
function emptyState(icon, text, ...acts) {
  return el("div", "g-empty small", el("div", "g-empty-icon", ico(icon, "", 30)), text, acts.length ? el("div", "g-empty-actions", ...acts) : null);
}
/** The tabs alone, for a screen with no words to study yet. */
const studyBarless = () => (host.surface ? el("div", "st-bar g-apphead", appTitle(), screenTabs("study"), levelPick()) : null);

/** Draws the study screen again when it is the one showing (not while hidden: the SDK draws on return). */
function paintStudy() {
  if (!onStudy() || !pack || document.visibilityState === "hidden") return;
  drawStudy($("panel"));
}

/**
 * The study screen's keys. Space shows, K / 2 Got it, L / 1 Again, Enter takes the grade a typed
 * answer picked (or starts the next session), X a new word known already, S and E speak, W and C
 * trace, D details, U undo, Esc the word list (on a card asking for the word: giving up). In the
 * answer box only Enter and Esc. On a
 * focused button Space and Enter press it, as everywhere. Returns whether the key was used.
 */
function onStudyKey(ev) {
  // Another level loading: the screen says so and has no card to act on.
  if (!studyReady()) return false;
  const t = ev.target?.nodeType === 1 ? ev.target : null;
  const key = ev.key || "";
  const inInput = !!t?.classList?.contains("st-in");
  if (inInput) {
    // A dictation's word again from the answer box, which takes the letters: Ctrl+Space, slower with Shift.
    if (ev.ctrlKey && (key === " " || ev.code === "Space") && !ev.isComposing) {
      const ex = study.ex;
      if (study.phase !== "front" || ex?.kind !== "dictation" || ex.classic) return false;
      if (!ev.repeat) window.VocabPractice?.say(ev.shiftKey);
      return true;
    }
    if (ev.ctrlKey) return false;
    if (key === "Enter" && !ev.isComposing && ev.keyCode !== 229 && !ev.repeat) return submitTyped(), true;
    if (key === "Escape" && !ev.isComposing) return reveal(), true;
    return false;
  }
  if (ev.ctrlKey) return false;
  if (t && (t.matches?.("input, textarea, select, [contenteditable]") || t.isContentEditable)) return false;
  // The ⋯ menu, then the step's own keys (practice.js: options, tiles, tones, Intro).
  if (window.VocabSettings?.key(ev)) return true;
  // Home's keys, H and P (home.js); on Home no key reaches the card under it.
  if (window.VocabHome?.key(ev)) return true;
  if (study.ex && window.VocabPractice?.key(ev, study.ex)) return true;
  if ((key === " " || key === "Enter") && t?.closest?.("button, a")) return false;
  // Letters by the key's place too, for keyboards that type other scripts (a kana layout).
  const code = ev.code || "";
  const ch = /^[a-z0-9]$/i.test(key) ? key.toLowerCase() : code.startsWith("Key") ? code.slice(3).toLowerCase() : code.startsWith("Digit") ? code.slice(5) : key;
  const graded = ["k", "l", "1", "2", "x", "Enter"].includes(ch);
  if (graded && ev.repeat) return true;
  // On a card asking for the word, Esc gives up (as its button says) wherever the focus is: a
  // click on the card or a Tab takes it out of the answer box.
  if (key === "Escape" && study.phase === "front" && study.recall && cur()) return reveal(), true;
  // A Drill's summary: Esc goes back where the drill came from, as its button says.
  if (key === "Escape" && window.VocabDifficult?.leave()) return true;
  if (key === "Escape") return host.openPanel("all"), true;
  if (ch === "u") return undoGrade(), true;
  if (study.phase === "done") {
    if (key !== "Enter") return false;
    // An Enter meant for the last card (the summary came up by itself, auto-next) is not "N more":
    // the summary stays a moment, read; a click on the button still works at once.
    if (ev.repeat || Date.now() - (study.finishedAt || 0) < 800) return true;
    const b =$("panel").querySelector(".st-done .btn.primary");
    b?.click?.();
    return !!b;
  }
  const e = cur();
  if (!e) return false;
  if (study.phase === "front") {
    if (key === " " || key === "Enter") {
      if (study.recall) $("panel").querySelector(".st-in")?.focus?.();
      else reveal();
      return true;
    }
    if (ch === "x") return grade("knew"), true;
    if (ch === "s" && !study.recall) return sayStudy(false), true;
    if (ch === "d" && !study.recall) return openDetail(), true;
    return false;
  }
  if (ch === "k" || ch === "2") return grade("good"), true;
  if (ch === "l" || ch === "1") return grade("again"), true;
  if (key === "Enter") return study.pre ? (grade(study.pre), true) : false;
  if (ch === "s") return sayStudy(false), true;
  if (ch === "e") return sayStudy(true), true;
  if (ch === "d") return openDetail(), true;
  if (ch === "w" && pack.script !== "Latn") {
    study.trace = !study.trace;
    study.strokes = [];
    paintStudy();
    return true;
  }
  if (ch === "c") return clearTrace(), true;
  return false;
}

document.addEventListener("keydown", (ev) => {
  // Ctrl+Space only for the study screen's answer box (a dictation plays again); other chords are the shell's.
  const ctrlSpace = ev.ctrlKey && (ev.key === " " || ev.code === "Space") && !!ev.target?.classList?.contains?.("st-in");
  // Used already by what has the focus (the tabs' arrows, a menu's keys).
  if (ev.defaultPrevented) return;
  if (host.mode !== "panel" || !pack || ev.altKey || (ev.ctrlKey && !ctrlSpace) || ev.metaKey) return;
  // Nothing is drawn yet while the screen's files load, and the keys below are theirs.
  if (loadParts()) return;
  // A letter, digit or symbol is never a shortcut while a text box has the focus (it is typed
  // there), nor anywhere once single-key shortcuts are off in the ⋯ menu.
  if (isCharKey(ev) && (isField(ev.target?.nodeType === 1 ? ev.target : null) || !singleKeys())) return;
  const name = host.route?.name;
  // [ and ] go from tab to tab on a screen (play.js).
  if (window.VocabPlay?.tabKey(ev)) return ev.preventDefault();
  if (name === "play") {
    if (window.VocabPlay?.key(ev)) ev.preventDefault();
    return;
  }
  if (name === "study") {
    if (onStudyKey(ev)) ev.preventDefault();
    return;
  }
  if (name === "progress") {
    if (window.VocabProgress?.key(ev)) ev.preventDefault();
    return;
  }
  // The Difficult words' Enter (Drill these) in the word list (difficult.js).
  if (host.surface && name === "all" && window.VocabDifficult?.key(ev)) return ev.preventDefault();
  // A screen's word list: Esc closes a word, then clears the search, then goes back to study.
  if (!host.surface || ev.key !== "Escape" || ev.isComposing) return;
  ev.preventDefault();
  const from = host.route?.params?.from;
  if (name === "detail") return host.openPanel(from === "study" || from === "play" ? from : "all");
  if (panel.detail != null) {
    panel.detail = null;
    drawPanel();
  } else if (panel.query) {
    panel.query = "";
    panel.focused = false;
    drawPanel();
  } else host.openPanel("study");
});
// Speech stops with the page out of sight (a minimised window, another tab of the dashboard).
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && V.stop());

// ---- Events ----

/**
 * The pack and level the options name, loaded once per change of them: `loaded` is what is on
 * the page (its `key`, `levelOf`; `stale` once the packs changed), `loading` the one on its way
 * (`n`: only the last load started is taken, so an answer read from the packs as they were
 * before does not win over a newer one). Until it is in, nothing of the level before is drawn
 * with the new options; the same level read again from a new pack draws on meanwhile.
 */
let loaded = null;
let loading = null;
let loadSeq = 0;
/** Why the pack could not be read, for the study screen, which has nothing else to show then. */
let loadError = "";
function loadFor(c) {
  const key = `${levelOf(c)}`;
  if (loaded?.key === key && !loaded.stale) return true;
  if (loading?.key === key) return loaded?.key === key;
  const n = ++loadSeq;
  loading = { key, n };
  // A failure of a load before is not this one's: the study screen says Loading meanwhile.
  loadError = "";
  loadPack(c).then(
    (got) => loading?.n === n && take(key, got),
    (e) => {
      if (loading?.n !== n) return;
      // The pack is there but not the level: its words are none, and the card says so.
      if (e.pack) take(key, { pack: e.pack, lvl: e.lvl, words: [] });
      else {
        loading = null;
        // Read again from the packs as they were: the words already drawn stay.
        if (loaded?.key === key) loaded.stale = false;
        loadError = e.message;
        if (onStudy() && !studyReady()) drawStudyLoading();
      }
      host.setStatus("error", e.message);
    },
  );
  return loaded?.key === key;
}
function take(key, got) {
  loading = null;
  loadError = "";
  const same = loaded?.key === key;
  loaded = { key };
  ({ pack, lvl, words } = got);
  byId = new Map(words.map((w) => [w.id, w]));
  atId = renamed(st.at?.value);
  // A new level starts where this widget left it, its card hidden again; the same level read
  // again (its pack downloaded, another widget's pack) stays on the page and cards it showed.
  if (!same) {
    revealed = false;
    page = 0;
    flipped.clear();
  }
  vocab.invalidate("pack");
}

/**
 * What the states and options hold now, as the drawing reads it; false while the pack and level
 * the options name are not in yet (they load then).
 */
function readAll(state, config) {
  Object.assign(st, state);
  cfg = config;
  if (!loadFor(config)) return false;
  readKnown();
  seed = st.seed?.value || 0;
  voiceHint = !!st.voiceHint?.value;
  buildOrder();
  if (host.variant === "daily") readDaily();
  return true;
}

host.setHeader({ refresh: false });

const vocab = host.widget({
  state: {
    known: { key: (c) => `known:${langOf(c)}`, default: [] },
    // The words being learnt, by language as `known` (docs/widget-data.md §7.2).
    learning: { key: (c) => `learning:${langOf(c)}`, default: [] },
    daily: { key: (c) => `daily:${levelOf(c)}`, default: null },
    voiceHint: { key: (c) => `voiceHint:${langOf(c)}`, default: false },
    at: { key: (c) => `at:${levelOf(c)}`, default: null },
    // Made once per widget and kept, so its shuffle stays the same.
    seed: { default: () => (Math.random() * 2 ** 32) >>> 0 },
    // The quick quiz's question, its run and best, on this widget (quiz.js).
    quiz: { key: (c) => `quiz:${levelOf(c)}`, default: null },
  },
  // The word of the day rolls over at midnight, and the card turns by itself when set to.
  tick: "minute",
  onTick({ runner }) {
    if (!pack || !runner) return;
    if (host.variant === "daily" && daily?.day !== today()) {
      readDaily();
      saveDaily();
      draw();
    }
    const every = { "5m": 5, "15m": 15, "1h": 60 }[cfg.rotate];
    if (host.variant === "card" && every && Date.now() - lastMove >= every * 60000 - 5000) move(1);
  },
  // The tray and pills, also from the hidden frame of a widget off its page (never the panel):
  // where the word of the day is rolled over and saved once its pack is in.
  glance({ state, config }) {
    if (!readAll(state, config)) return null;
    // The quick quiz's glance is quiz.js's: said once it is in.
    if (!partsIn()) return null;
    if (host.variant === "daily") saveDaily();
    return glanceOf(host.variant === "grid" ? null : current());
  },
  // A screen's answer box keeps its text and caret while it has focus; a trace is not cut mid-stroke.
  hold: () => host.mode === "panel" && studyHeld(),
  render({ state, config, changed }) {
    // The pack and level the options name: drawn once they are in (invalidate("pack")).
    // The study screen says so rather than keep the level before, whose words it can no longer
    // grade (studyReady); a list or a card keeps them meanwhile.
    if (!readAll(state, config)) {
      if (onStudy()) drawStudyLoading();
      return;
    }
    // New options start the card over, as they always did.
    if (changed.includes("config")) {
      atId = renamed(st.at?.value);
      // Another mode starts at its first word: Review began at the word Learn ended on, "10/10".
      if ((cfg.mode || "learn") !== shownMode && shownMode !== null && queue().length) {
        atId = queue()[0];
        st.at?.set(atId).catch(() => {});
      }
      revealed = false;
      page = 0;
      flipped.clear();
    }
    shownMode = cfg.mode || "learn";
    // A study screen left open overnight (windows are kept and reopened): the first tick of the
    // new day draws it, and drawStudy starts the day's session unless one is under way; the Today
    // ring, the streak and the due badge are today's either way. A hidden screen gets the tick
    // when it shows again (the SDK keeps it).
    if (onStudy() && study.drawnDay != null && study.drawnDay !== today()) return draw();
    // The time alone draws nothing (onTick rolls the word of the day over and turns the card).
    if (changed.every((c) => c === "now")) return;
    // The panel is not drawn again for the word of the day, the card's place or the time: the
    // list would lose its scroll.
    if (host.mode === "panel" && changed.every((c) => c === "now" || c === "state.daily" || c === "state.at" || c === "state.seed" || c === "state.quiz")) return;
    // The study screen drew its own marks already (grade); one from elsewhere shows on the next card.
    if (onStudy() && changed.every((c) => c === "now" || c.startsWith("state."))) return;
    // A new shuffle from this page's Reshuffle starts the card at its first word (the word on
    // the card is a state, so the widget's other pages follow).
    if (changed.includes("state.seed") && reshuffling) {
      reshuffling = false;
      const first = queue()[0];
      if (first && first !== atId) {
        atId = first;
        revealed = false;
        lastMove = Date.now();
        V.stop();
        st.at?.set(atId).catch(() => {});
      }
    }
    draw();
  },
});

host.actions.on("word", (dir) => move(dir === "prev" ? -1 : 1));
host.actions.on("known", () => {
  const e = current();
  if (e) toggleKnown(e.id);
});
host.actions.on("learning", () => {
  const e = current();
  if (e) toggleLearning(e.id);
});
// A new order of the words (`order: shuffle`): another seed for this widget, kept until the
// next one; the card goes to the first word of it (render).
let reshuffling = false;
host.actions.on("reshuffle", () => {
  if (!st.seed) return;
  reshuffling = true;
  st.seed.set((Math.random() * 2 ** 32) >>> 0).catch(() => {});
});
host.actions.on("page", (dir) => {
  page = Math.max(0, Math.min(pages - 1, page + (dir === "prev" ? -1 : 1)));
  pageGrid();
});
host.items.on("known", (id) => toggleKnown(id, true));
host.items.on("unknown", (id) => toggleKnown(id, false));
host.items.on("learning", (id) => toggleLearning(id, true));
host.items.on("unlearning", (id) => toggleLearning(id, false));
host.items.on("detail", (id) => host.openPanel("detail", { id, level: lvl?.id }));

// A new size class draws again (render, "size"). A wider or narrower card in the same size class
// does not, and the word's font follows --hero-size, which the SDK sets on the root from the
// card's px: the word fits again on both.
addEventListener("resize", () => host.mode !== "panel" && fitWords());
// The study screen's word and trace, once a frame however many resize events a drag sends.
let refitFrame = 0;
addEventListener("resize", () => {
  if (!onStudy() || refitFrame) return;
  refitFrame = requestAnimationFrame(() => {
    refitFrame = 0;
    refitStudy();
  });
});
new MutationObserver(() => host.mode !== "panel" && fitWords()).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
document.fonts?.ready.then(() => draw());
V.onVoices(() => draw());

// Clicks and keys inside the page: speech may only start from these.
function sayWord(button) {
  const e = current();
  if (e) V.speak(S.spoken(e, pack, cfg), { pack, cfg, button });
}
document.addEventListener("click", (ev) => {
  const t = ev.target instanceof Element ? ev.target : null;
  if (!t || !pack || host.mode === "panel") return;
  const say = t.closest(".say");
  if (say && say.closest("#ex")) {
    const e = current();
    if (e?.x) V.speak(S.spokenSentence(e.x, pack, cfg), { pack, cfg, button: say, sentence: true });
    return;
  }
  if (say && !say.closest("#grid")) return sayWord(say);
  if (t.closest(".mn.hidden") || (cfg.reading === "click" && t.closest("#card .w, #tile .w"))) {
    revealed = true;
    draw();
    return;
  }
  if (t.closest("#line, #tile")) {
    const e = current();
    if (e) host.openPanel("detail", { id: e.id, level: lvl.id });
  }
});
document.addEventListener("keydown", (ev) => {
  const item = document.activeElement?.closest?.("#card, #line, #tile");
  if (!item || !pack || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const e = current();
  if (!e) return;
  if (ev.key === " ") sayWord(item.querySelector(".say"));
  else if (ev.key === "ArrowRight" && host.variant === "card") move(1);
  else if (ev.key === "ArrowLeft" && host.variant === "card") move(-1);
  else if (ev.key.toLowerCase() === "k") toggleKnown(e.id);
  else if (ev.key.toLowerCase() === "l") toggleLearning(e.id);
  else if (ev.key === "Enter") host.openPanel("detail", { id: e.id, level: lvl.id });
  else return;
  ev.preventDefault();
});
